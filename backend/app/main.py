import json
import os
from hashlib import sha256
from pathlib import Path
from uuid import UUID, uuid4

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles

from .drawings import (
    MAX_PAGES, VIEW_MAX, InvalidDrawing, describe_page, normalize_image, open_drawing, render, render_detail,
    render_view,
)
from . import analysis
from .extraction import GatewayError, extract_instruments, gateway_settings
from .review import ASSESSMENT_SHA256, ExportRequest, demo_detections, make_workbook

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / "backend" / ".env")
DATA = Path(os.environ.get("CORTEKZ_DATA", ROOT / "backend" / "data"))
MAX_BYTES = 20 * 1024 * 1024

app = FastAPI(title="Cortekz Drawing Workspace")


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/drawings", status_code=201)
def upload(file: UploadFile):
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Choose a drawing of 20 MB or less.")

    kind = next((kind for signature, kind in (
        (b"%PDF-", "pdf"), (b"\x89PNG\r\n\x1a\n", "png"), (b"\xff\xd8\xff", "jpeg"),
    ) if data.startswith(signature)), None)
    if kind is None:
        raise HTTPException(415, "Choose a PDF, PNG, or JPEG drawing.")

    drawing_id = uuid4()
    folder = DATA / str(drawing_id)
    try:
        pdf = data if kind == "pdf" else normalize_image(data, kind)
        with open_drawing(pdf) as document:
            if not 1 <= len(document) <= MAX_PAGES:
                raise InvalidDrawing(f"Choose a drawing with 1 to {MAX_PAGES} pages.")
            pages = [describe_page(page) for page in document]
            first_page = render(document[0])
        folder.mkdir(parents=True)
        (folder / "drawing.pdf").write_bytes(pdf)
        (folder / "first-page.png").write_bytes(first_page)
        result = {
            "id": str(drawing_id), "name": file.filename, "pages": pages,
            "demo_available": sha256(pdf).hexdigest() == ASSESSMENT_SHA256,
        }
        (folder / "metadata.json").write_text(json.dumps(result), encoding="utf-8")
        return result
    except InvalidDrawing as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        if folder.is_dir() and not (folder / "metadata.json").is_file():
            for path in folder.iterdir():
                path.unlink()
            folder.rmdir()


@app.get("/api/drawings/{drawing_id}/pages/{number}/preview")
def preview(drawing_id: UUID, number: int):
    return drawing_image(drawing_id, number)


@app.get("/api/drawings/{drawing_id}/pages/{number}/detail")
def detail(drawing_id: UUID, number: int):
    folder, _ = drawing_region(drawing_id, number, None)
    cached = folder / f"page-{number}-detail.png"
    if not cached.is_file():
        with open_drawing(folder / "drawing.pdf") as document:
            cached.write_bytes(render_detail(document[number - 1]))
    return Response(cached.read_bytes(), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/drawings/{drawing_id}/pages/{number}/view")
def view(
    drawing_id: UUID, number: int,
    left: float = Query(ge=0, le=1), top: float = Query(ge=0, le=1),
    right: float = Query(ge=0, le=1), bottom: float = Query(ge=0, le=1),
    width: int = Query(ge=16, le=VIEW_MAX),
):
    """Sharp render of the visible part of a sheet, for deep zoom."""
    if right - left < 0.001 or bottom - top < 0.001:
        raise HTTPException(422, "The view area is too small.")
    folder, _ = drawing_region(drawing_id, number, None)
    with open_drawing(folder / "drawing.pdf") as document:
        image = render_view(document[number - 1], (left, top, right, bottom), width)
    return Response(image, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/drawings/{drawing_id}/pages/{number}/regions/{region_number}")
def crop(drawing_id: UUID, number: int, region_number: int):
    return drawing_image(drawing_id, number, region_number)


@app.post("/api/drawings/{drawing_id}/pages/{number}/regions/{region_number}/extract")
def extract_region(drawing_id: UUID, number: int, region_number: int):
    folder, region = drawing_region(drawing_id, number, region_number)
    try:
        settings = gateway_settings()
        with open_drawing(folder / "drawing.pdf") as document:
            image = render(document[number - 1], region)
        return extract_instruments(image, region, settings)
    except GatewayError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


def drawing_metadata(drawing_id: UUID):
    folder = DATA / str(drawing_id)
    metadata = folder / "metadata.json"
    if not metadata.is_file():
        raise HTTPException(404, "Drawing not found.")
    return folder, json.loads(metadata.read_text(encoding="utf-8"))


@app.post("/api/drawings/{drawing_id}/analysis", status_code=202)
def analyze(drawing_id: UUID, retry: UUID | None = None):
    folder, metadata = drawing_metadata(drawing_id)
    return analysis.start(drawing_id, folder, metadata["pages"], retry)


@app.get("/api/drawings/{drawing_id}/analysis/{run_id}")
def analysis_status(drawing_id: UUID, run_id: UUID):
    return analysis.snapshot(drawing_id, run_id)


@app.post("/api/drawings/{drawing_id}/analysis/{run_id}/cancel")
def cancel_analysis(drawing_id: UUID, run_id: UUID):
    return analysis.cancel(drawing_id, run_id)


@app.post("/api/drawings/{drawing_id}/analysis/{run_id}/pause")
def pause_analysis(drawing_id: UUID, run_id: UUID):
    return analysis.pause(drawing_id, run_id)


@app.post("/api/drawings/{drawing_id}/analysis/{run_id}/resume")
def resume_analysis(drawing_id: UUID, run_id: UUID):
    return analysis.resume(drawing_id, run_id)


@app.get("/api/drawings/{drawing_id}/demo")
def demo(drawing_id: UUID):
    _, metadata = drawing_metadata(drawing_id)
    if not metadata.get("demo_available"):
        raise HTTPException(404, "Demo results are available for the original assessment PDF.")
    return demo_detections(metadata["pages"][0]["regions"])


@app.post("/api/drawings/{drawing_id}/export")
def export(drawing_id: UUID, request: ExportRequest):
    _, metadata = drawing_metadata(drawing_id)
    pages = metadata["pages"]
    for row in request.rows:
        if row.page > len(pages) or any(
            region < 1 or region > len(pages[row.page - 1]["regions"]) for region in row.regions
        ):
            raise HTTPException(422, "A review row refers to a missing sheet or region.")
    return Response(
        make_workbook(request.rows),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="instruments.xlsx"'},
    )


def drawing_region(drawing_id: UUID, number: int, region_number: int | None):
    folder, metadata = drawing_metadata(drawing_id)
    pages = metadata["pages"]
    if not 1 <= number <= len(pages):
        raise HTTPException(404, "Page not found.")

    region = None
    if region_number is not None:
        regions = pages[number - 1]["regions"]
        if not 1 <= region_number <= len(regions):
            raise HTTPException(404, "Region not found.")
        region = regions[region_number - 1]
    return folder, region


def drawing_image(drawing_id: UUID, number: int, region_number: int | None = None):
    folder, region = drawing_region(drawing_id, number, region_number)
    if number == 1 and region is None:
        image = (folder / "first-page.png").read_bytes()
    else:
        with open_drawing(folder / "drawing.pdf") as document:
            image = render(document[number - 1], region)
    return Response(image, media_type="image/png")


dist = ROOT / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
