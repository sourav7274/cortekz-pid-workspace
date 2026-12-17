import json
import logging
import os
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from copy import deepcopy
from pathlib import Path
from threading import Event, Lock, Thread
from time import monotonic
from urllib.error import URLError
from urllib.request import Request, build_opener
from uuid import uuid4

from fastapi import HTTPException

from .drawings import open_drawing, render_pixmap
from .extraction import GatewayError, NoRedirect, extract_instruments, gateway_settings

log = logging.getLogger(__name__)
lock = Lock()
save_lock = Lock()
runs: dict = {}
active: dict = {}
store = None  # app.store.Store, set by the app; runs then survive a refresh or restart
white_pixels = bytes([255]) * 256
ATTEMPTS = 3
RETRY_DELAY = 1.0


def gateway_budget(settings):
    url, key, _ = settings
    try:
        request = Request(url.rstrip("/") + "/key/info", headers={"Authorization": "Bearer " + key})
        with build_opener(NoRedirect()).open(request, timeout=5) as response:
            info = json.load(response)["info"]
        return {name: info[name] for name in ("spend", "max_budget") if type(info.get(name)) in (int, float)}
    except (URLError, OSError, ValueError, TypeError, KeyError, AttributeError):
        return {}


class Control:
    """Signals shared by the run's dispatcher and its request threads."""

    def __init__(self):
        self.stop = Event()      # stop sending requests (errors, limits, cancel)
        self.cancelled = False   # cancel: finish now and ignore requests in flight
        self.resume = Event()    # cleared while paused
        self.resume.set()

    def wait_while_paused(self):
        while not self.resume.wait(0.1):
            if self.stop.is_set():
                return


def save(state):
    """Write the run to local history. Copy under the lock, write outside it."""
    if store is None:
        return
    # One save at a time, so an older snapshot never lands after a newer one.
    with save_lock:
        with lock:
            copy = deepcopy(state)
        try:
            store.save_run(copy)
        except Exception:
            log.exception("Could not save analysis run")


def latest(drawing_id):
    """The newest run for a drawing: the live one if it is in memory, else from history."""
    with lock:
        candidates = [state for state in runs.values() if state["drawing_id"] == str(drawing_id)]
        live = next((deepcopy(runs[run_id]) for run_id in active if runs[run_id]["drawing_id"] == str(drawing_id)), None)
    if live:
        return live
    stored = store.latest_run(str(drawing_id)) if store else None
    return stored or (deepcopy(candidates[-1]) if candidates else None)


def start(drawing_id, folder: Path, pages: list, retry_id=None):
    try:
        settings = gateway_settings()
    except GatewayError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    with lock:
        if active:
            raise HTTPException(409, "An analysis is already running.")
        if retry_id:
            previous = get_run(drawing_id, retry_id)
            tiles = deepcopy(previous["tiles"])
            for tile in tiles:
                if tile["status"] in {"failed", "pending"}:
                    tile.update(status="pending", error=None)
        else:
            tiles = [
                {"page": page["number"], "region": i, "bbox": box, "status": "pending"}
                for page in pages for i, box in enumerate(page["regions"], 1)
            ]
        run_id = uuid4()
        state = {
            "id": str(run_id), "drawing_id": str(drawing_id), "status": "running",
            "tiles": tiles, "elapsed_seconds": 0, "model": settings[2],
            "budget": {}, "attempts": 0, "error": None,
        }
        control = Control()
        runs[run_id] = state
        active[run_id] = control
        Thread(target=process, args=(run_id, folder, settings, control), daemon=True).start()
        result = deepcopy(state)
    save(state)
    return result


def get_run(drawing_id, run_id):
    state = runs.get(run_id)
    if state is None and store is not None:
        state = store.load_run(str(run_id))
        if state is not None:
            runs[run_id] = state
    if state is None or state["drawing_id"] != str(drawing_id):
        raise HTTPException(404, "Analysis not found.")
    return state


def snapshot(drawing_id, run_id):
    with lock:
        return deepcopy(get_run(drawing_id, run_id))


def cancel(drawing_id, run_id):
    """Stop at once. Requests already sent are abandoned and their results ignored."""
    with lock:
        state = get_run(drawing_id, run_id)
        control = active.pop(run_id, None)
        if control:
            control.cancelled = True
            control.stop.set()
            control.resume.set()
            state["status"] = "cancelled"
        result = deepcopy(state)
    save(state)
    return result


def pause(drawing_id, run_id):
    """Send no new requests until resumed. Requests in flight still finish."""
    with lock:
        state = get_run(drawing_id, run_id)
        control = active.get(run_id)
        if control and state["status"] == "running":
            control.resume.clear()
            state["status"] = "paused"
        result = deepcopy(state)
    save(state)
    return result


def resume(drawing_id, run_id):
    with lock:
        state = get_run(drawing_id, run_id)
        control = active.get(run_id)
        if control and state["status"] == "paused":
            control.resume.set()
            state["status"] = "running"
        result = deepcopy(state)
    save(state)
    return result


def process(run_id, folder, settings, control):
    state = runs[run_id]
    stop = control.stop
    started = monotonic()
    pool = None
    before = {}
    try:
        workers = max(1, min(8, int(os.getenv("CORTEKZ_ANALYSIS_WORKERS", "3"))))
        limit = max(1, int(os.getenv("CORTEKZ_ANALYSIS_MAX_REQUESTS", "400")))
        before = gateway_budget(settings)
        with lock:
            state["budget"] = before
        if before.get("max_budget", 0) > 0 and before.get("spend", 0) >= before["max_budget"]:
            raise GatewayError(402, "The gateway has no remaining budget.")

        def analyze(image, box):
            for attempt in range(ATTEMPTS):
                control.wait_while_paused()
                with lock:
                    if stop.is_set():
                        return {}
                    if state["attempts"] >= limit:
                        raise GatewayError(429, "This run reached its request limit.", stop_run=True)
                    state["attempts"] += 1
                try:
                    return extract_instruments(image, box, settings)
                except GatewayError as exc:
                    if exc.stop_run:
                        with lock:
                            state["error"] = str(exc)
                            stop.set()
                    if not exc.retryable or attempt == ATTEMPTS - 1:
                        raise
                    if stop.wait(RETRY_DELAY * 2 ** attempt):
                        return {}

        pool = ThreadPoolExecutor(workers)
        with open_drawing(folder / "drawing.pdf") as document:
            pending = iter(tile for tile in state["tiles"] if tile["status"] == "pending")
            futures = {}
            exhausted = False
            while not control.cancelled and (futures or (not exhausted and not stop.is_set())):
                while (not exhausted and not stop.is_set() and control.resume.is_set()
                       and len(futures) < workers):
                    tile = next(pending, None)
                    if tile is None:
                        exhausted = True
                        break
                    box = tile["bbox"]
                    pixmap = render_pixmap(document[tile["page"] - 1], box)
                    # Skip only completely white crops.
                    if not pixmap.samples.translate(white_pixels, b"\xff"):
                        with lock:
                            tile["status"] = "skipped"
                        continue
                    future = pool.submit(analyze, pixmap.tobytes("png"), box)
                    futures[future] = tile
                # A short timeout keeps cancel and pause responsive.
                finished, _ = wait(futures, timeout=0.1, return_when=FIRST_COMPLETED)
                for future in finished:
                    tile = futures.pop(future)
                    with lock:
                        if control.cancelled:
                            break
                        try:
                            result = future.result()
                            if result:
                                tile.update(status="completed", result=result, error=None)
                        except GatewayError as exc:
                            tile.update(status="failed", error=str(exc))
                            if exc.stop_run:
                                state["error"] = str(exc)
                                stop.set()
                        state["elapsed_seconds"] = round(monotonic() - started)
                if finished and not control.cancelled:
                    save(state)
        if not control.cancelled:
            after = gateway_budget(settings)
            with lock:
                state["budget"] = after or before
                if "spend" in before and "spend" in after:
                    state["gateway_spend_change"] = round(after["spend"] - before["spend"], 6)
    except GatewayError as exc:
        with lock:
            state["error"] = str(exc)
    except Exception:
        log.exception("Drawing analysis failed")
        with lock:
            state["error"] = "Analysis ended unexpectedly. You can retry unfinished areas."
    finally:
        if pool:
            pool.shutdown(wait=False, cancel_futures=True)
        with lock:
            if not control.cancelled:
                complete = all(tile["status"] in {"completed", "skipped"} for tile in state["tiles"])
                state["status"] = "completed" if complete else "partial"
            state["elapsed_seconds"] = round(monotonic() - started)
            active.pop(run_id, None)
        save(state)
