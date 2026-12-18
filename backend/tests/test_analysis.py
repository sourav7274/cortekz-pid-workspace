"""Offline tests for whole-drawing analysis. The gateway is faked; no API credits are used."""
import json
import tempfile
import time
import unittest
from pathlib import Path
from threading import Event, Lock
from unittest import mock
from uuid import uuid4

import pymupdf

from app import analysis
from app.drawings import OVERLAP, TILE_SIZE, describe_page, tile_starts
from app.extraction import GatewayError, parse_lists, parse_reply


def make_drawing(folder: Path) -> list:
    """A wide sheet with ink across its left half and a blank right half."""
    with pymupdf.open() as document:
        page = document.new_page(width=1700, height=1100)
        for x in range(30, 800, 90):
            for y in range(30, 1080, 90):
                page.draw_circle(pymupdf.Point(x + 20, y + 20), 15, color=(0, 0, 0), width=1)
        document.save(folder / "drawing.pdf")
        return [describe_page(document[0])]


def wait_until_done(drawing_id, run_id, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        state = analysis.snapshot(drawing_id, run_id)
        if state["status"] in {"completed", "partial", "cancelled"}:
            return state
        time.sleep(0.02)
    raise AssertionError("Analysis did not finish in time.")


def found(tag="PIT-30101"):
    return {"instruments": [{"tag": tag, "bbox": [0.1, 0.1, 0.2, 0.2]}], "usage": {"input_tokens": 10, "output_tokens": 5}, "dropped": 0}


class AreaTests(unittest.TestCase):
    def test_areas_cover_the_sheet_and_share_enough(self):
        for length in (900, 1400, 1401, 3368, 4764, 5369, 7600):
            starts = tile_starts(length)
            self.assertEqual(starts[0], 0)
            self.assertGreaterEqual(starts[-1] + TILE_SIZE, length)
            for a, b in zip(starts, starts[1:]):
                self.assertGreaterEqual(a + TILE_SIZE - b, OVERLAP)
        self.assertEqual(len(tile_starts(7600)) * len(tile_starts(5369)), 35)  # the assessment sheet


class ParseReplyTests(unittest.TestCase):
    def test_plain_json(self):
        items, dropped = parse_reply('{"instruments":[{"tag":"LT-1","bbox":[0.1,0.1,0.2,0.2]}]}')
        self.assertEqual([i.tag for i in items], ["LT-1"])
        self.assertEqual(dropped, 0)

    def test_lines_equipment_and_nozzles(self):
        box = [0.1, 0.1, 0.2, 0.2]
        reply = {"instruments": [], "lines": [{"tag": tag, "bbox": box} for tag in (
                     '3"-PT-20-30102-BC01', 'TBA-VF-20-30106-AC01', '4"-VQ-5069', "HYSYS-PID-20HA301", "20-PIT-1001", '3/4"')],
                 "equipment": [{"tag": "20VA301", "bbox": box, "description": "HP SEPARATOR", "place": "table"}, {"tag": "BAFFLE", "bbox": box}],
                 "nozzles": [{"tag": "N1", "bbox": box, "equipment": "20VA301", "size": '28"', "service": "INLET"}, {"tag": "N2"}]}
        lists = parse_lists(json.dumps(reply))
        self.assertEqual([item.tag for item in lists["lines"]], ['3"-PT-20-30102-BC01', 'TBA-VF-20-30106-AC01', '4"-VQ-5069'])
        self.assertEqual([(item.tag, item.place) for item in lists["equipment"]], [("20VA301", "table")])
        self.assertEqual([item.service for item in lists["nozzles"]], ["INLET"])
        # A reply without the lists still gives its instruments.
        self.assertEqual(parse_lists('{"instruments":[]}'), {"lines": [], "equipment": [], "nozzles": [], "unreadable": []})

    def test_unreadable_symbols_keep_only_a_place(self):
        lists = parse_lists('{"instruments":[],"unreadable":[{"bbox":[0.1,0.1,0.2,0.2]},{"bbox":[0.3]}]}')
        self.assertEqual([item.bbox for item in lists["unreadable"]], [(0.1, 0.1, 0.2, 0.2)])

    def test_prose_and_code_fence_around_json(self):
        text = 'The symbols are:\n- ZSL → circle\n```json\n{"instruments":[{"tag":"ZSL-30104","bbox":[0.05,0.7,0.14,0.8]}]}\n```'
        items, _ = parse_reply(text)
        self.assertEqual(items[0].tag, "ZSL-30104")

    def test_small_overshoot_is_clamped(self):
        items, dropped = parse_reply('{"instruments":[{"tag":"FI-1","bbox":[0.2,0.9,0.3,1.02]}]}')
        self.assertEqual(dropped, 0)
        self.assertEqual(items[0].bbox[3], 1.0)

    def test_bad_entries_are_dropped_not_fatal(self):
        text = ('{"instruments":[{"tag":"OK-1","bbox":[0.1,0.1,0.2,0.2]},'
                '{"tag":"","bbox":[0.1,0.1,0.2,0.2]},{"tag":"EMPTY","bbox":[0.3,0.3,0.3,0.4]},'
                '{"tag":"FAR","bbox":[0.1,0.1,1.9,0.2]},{"tag":"SHORT","bbox":[0.1]}]}')
        items, dropped = parse_reply(text)
        self.assertEqual([i.tag for i in items], ["OK-1"])
        self.assertEqual(dropped, 4)

    def test_no_json_raises(self):
        with self.assertRaises(ValueError):
            parse_reply("No instruments are visible in this crop.")


class AnalysisRunTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.pages = make_drawing(self.folder)
        self.drawing_id = uuid4()
        self.calls = []
        self.calls_lock = Lock()
        patches = [
            mock.patch.object(analysis, "gateway_settings", return_value=("https://gateway", "key", "model")),
            mock.patch.object(analysis, "gateway_budget", return_value={"spend": 1.0, "max_budget": 20.0}),
            mock.patch.object(analysis, "RETRY_DELAY", 0.01),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def fake(self, behaviour):
        def extract(image, box, settings):
            with self.calls_lock:
                self.calls.append(tuple(box))
                count = len(self.calls)
            return behaviour(box, count)
        return mock.patch.object(analysis, "extract_instruments", side_effect=extract)

    def start(self, retry=None):
        return analysis.start(self.drawing_id, self.folder, self.pages, retry)

    def test_blank_areas_are_skipped_and_run_completes(self):
        with self.fake(lambda box, n: found()):
            state = wait_until_done(self.drawing_id, uuid_of(self.start()))
        statuses = [tile["status"] for tile in state["tiles"]]
        self.assertEqual(state["status"], "completed")
        self.assertIn("skipped", statuses)
        self.assertEqual(statuses.count("completed"), len(self.calls))
        self.assertLess(len(self.calls), len(statuses))

    def test_temporary_failure_is_retried(self):
        def flaky(box, n):
            if n == 1:
                raise GatewayError(502, "timeout", retryable=True)
            return found()
        with self.fake(flaky):
            state = wait_until_done(self.drawing_id, uuid_of(self.start()))
        self.assertEqual(state["status"], "completed")
        self.assertEqual(state["attempts"], len(self.calls))

    def test_persistent_failure_marks_area_and_retry_reprocesses_only_it(self):
        bad = {}
        def failing_first_area(box, n):
            bad.setdefault("box", tuple(box))
            if tuple(box) == bad["box"]:
                raise GatewayError(502, "invalid reply", retryable=True)
            return found()
        with self.fake(failing_first_area):
            first = wait_until_done(self.drawing_id, uuid_of(self.start()))
        failed = [t for t in first["tiles"] if t["status"] == "failed"]
        self.assertEqual(first["status"], "partial")
        self.assertEqual(len(failed), 1)
        self.assertEqual(self.calls.count(bad["box"]), analysis.ATTEMPTS)

        self.calls.clear()
        with self.fake(lambda box, n: found("LT-30111")):
            second = wait_until_done(self.drawing_id, uuid_of(self.start(retry=uuid_of(first))))
        self.assertEqual(second["status"], "completed")
        self.assertEqual(self.calls, [bad["box"]])
        # Earlier successful results are carried over untouched.
        kept = [t for t in second["tiles"] if t["status"] == "completed" and tuple(t["bbox"]) != bad["box"]]
        self.assertTrue(all(t["result"]["instruments"][0]["tag"] == "PIT-30101" for t in kept))

    def test_auth_error_stops_run_without_retries(self):
        def denied(box, n):
            raise GatewayError(502, "The gateway rejected the API key.", stop_run=True)
        with self.fake(denied):
            state = wait_until_done(self.drawing_id, uuid_of(self.start()))
        self.assertEqual(state["status"], "partial")
        self.assertIn("rejected", state["error"])
        self.assertLessEqual(len(self.calls), int(analysis.os.getenv("CORTEKZ_ANALYSIS_WORKERS", "3")))
        self.assertIn("pending", [t["status"] for t in state["tiles"]])

    def test_cancel_stops_immediately_and_ignores_requests_in_flight(self):
        release = Event()
        first = Event()
        def slow(box, n):
            if n > analysis_workers():
                return found()
            first.set() if n == analysis_workers() else None
            release.wait(5)
            return found()
        with self.fake(slow):
            run = self.start()
            self.assertTrue(first.wait(3))
            started = time.monotonic()
            cancelled = analysis.cancel(self.drawing_id, uuid_of(run))
            self.assertEqual(cancelled["status"], "cancelled")
            # The run is over at once, without waiting for the blocked requests.
            state = wait_until_cancelled(self.drawing_id, uuid_of(run))
            self.assertLess(time.monotonic() - started, 1)
            self.assertEqual(analysis.active, {})
            in_flight = len(self.calls)
            release.set()
            time.sleep(0.3)
            state = analysis.snapshot(self.drawing_id, uuid_of(run))
        self.assertEqual(state["status"], "cancelled")
        self.assertEqual(len(self.calls), in_flight)
        self.assertFalse(any(t["status"] == "completed" for t in state["tiles"]))

    def test_pause_sends_no_new_requests_until_resumed(self):
        gate = Event()
        def gated(box, n):
            gate.wait(5)
            return found()
        with self.fake(gated):
            run = self.start()
            time.sleep(0.2)
            paused = analysis.pause(self.drawing_id, uuid_of(run))
            self.assertEqual(paused["status"], "paused")
            gate.set()  # let requests already sent finish
            time.sleep(0.4)
            sent_while_paused = len(self.calls)
            time.sleep(0.4)
            self.assertEqual(len(self.calls), sent_while_paused)
            state = analysis.snapshot(self.drawing_id, uuid_of(run))
            self.assertEqual(state["status"], "paused")
            self.assertTrue(any(t["status"] == "completed" for t in state["tiles"]))
            self.assertEqual(analysis.resume(self.drawing_id, uuid_of(run))["status"], "running")
            final = wait_until_done(self.drawing_id, uuid_of(run))
        self.assertEqual(final["status"], "completed")
        self.assertGreater(len(self.calls), sent_while_paused)

    def test_cancel_while_paused(self):
        with self.fake(lambda box, n: (time.sleep(0.05), found())[1]):
            run = self.start()
            analysis.pause(self.drawing_id, uuid_of(run))
            state = analysis.cancel(self.drawing_id, uuid_of(run))
        self.assertEqual(state["status"], "cancelled")
        self.assertEqual(analysis.active, {})

    def test_only_one_run_at_a_time(self):
        release = Event()
        with self.fake(lambda box, n: (release.wait(5), found())[1]):
            run = self.start()
            with self.assertRaises(analysis.HTTPException) as caught:
                self.start()
            self.assertEqual(caught.exception.status_code, 409)
            release.set()
            wait_until_done(self.drawing_id, uuid_of(run))

    def test_request_cap_stops_run(self):
        with mock.patch.dict(analysis.os.environ, {"CORTEKZ_ANALYSIS_MAX_REQUESTS": "1", "CORTEKZ_ANALYSIS_WORKERS": "1"}):
            with self.fake(lambda box, n: found()):
                state = wait_until_done(self.drawing_id, uuid_of(self.start()))
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(state["status"], "partial")
        self.assertIn("request limit", state["error"])

    def test_exhausted_budget_refuses_to_start_requests(self):
        with mock.patch.object(analysis, "gateway_budget", return_value={"spend": 20.0, "max_budget": 20.0}):
            with self.fake(lambda box, n: found()):
                state = wait_until_done(self.drawing_id, uuid_of(self.start()))
        self.assertEqual(self.calls, [])
        self.assertIn("budget", state["error"])


def analysis_workers():
    return int(analysis.os.getenv("CORTEKZ_ANALYSIS_WORKERS", "3"))


def wait_until_cancelled(drawing_id, run_id, timeout=2):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not analysis.active:
            return analysis.snapshot(drawing_id, run_id)
        time.sleep(0.01)
    raise AssertionError("Cancelled run is still active.")


def uuid_of(state):
    from uuid import UUID
    return UUID(state["id"])


if __name__ == "__main__":
    unittest.main()
