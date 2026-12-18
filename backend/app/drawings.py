from math import ceil
from pathlib import Path

import pymupdf

TILE_SIZE = 1400
# The least two neighbouring areas share. Long line numbers must fit, or no area shows them whole.
OVERLAP = 360
PREVIEW_SIZE = 2400
DETAIL_SIZE = 6000
MAX_PAGES = 10


class InvalidDrawing(ValueError):
    pass


def open_drawing(source: Path | bytes) -> pymupdf.Document:
    try:
        drawing = (
            pymupdf.open(stream=source, filetype="pdf")
            if isinstance(source, bytes) else pymupdf.open(source)
        )
        if drawing.needs_pass or not drawing.is_pdf:
            drawing.close()
            raise InvalidDrawing("The PDF must be readable without a password.")
        return drawing
    except (pymupdf.FileDataError, pymupdf.EmptyFileError) as exc:
        raise InvalidDrawing("The file could not be read as a drawing.") from exc


def normalize_image(payload: bytes, kind: str) -> bytes:
    try:
        with pymupdf.open(stream=payload, filetype=kind) as image:
            return image.convert_to_pdf()
    except (pymupdf.FileDataError, RuntimeError, ValueError) as exc:
        raise InvalidDrawing("The image could not be read.") from exc


def tile_starts(length: int) -> list[int]:
    """Spread the areas evenly, so no thin strip is left over at the far edge."""
    room = length - TILE_SIZE
    if room <= 0:
        return [0]
    steps = ceil(room / (TILE_SIZE - OVERLAP))
    return [round(room * step / steps) for step in range(steps + 1)]


def describe_page(page: pymupdf.Page) -> dict:
    bounds = page.rect
    longest = max(bounds.width, bounds.height)
    if not longest or min(bounds.width, bounds.height) <= 0:
        raise InvalidDrawing("A page has invalid dimensions.")
    scale = min(4, 7600 / longest)
    width = max(1, round(bounds.width * scale))
    height = max(1, round(bounds.height * scale))
    regions = []
    for y in tile_starts(height):
        for x in tile_starts(width):
            regions.append([
                x / width, y / height,
                min(x + TILE_SIZE, width) / width,
                min(y + TILE_SIZE, height) / height,
            ])
    return {
        "number": page.number + 1,
        "width": bounds.width,
        "height": bounds.height,
        "has_embedded_text": bool(page.get_text("text").strip()),
        "regions": regions,
    }


def render_detail(page: pymupdf.Page) -> bytes:
    """Full page at high resolution for the magnifier and deep zoom."""
    scale = DETAIL_SIZE / max(page.rect.width, page.rect.height)
    return page.get_pixmap(matrix=pymupdf.Matrix(scale, scale)).tobytes("png")


VIEW_MAX = 4096


def render_view(page: pymupdf.Page, box: tuple[float, float, float, float], width: int) -> bytes:
    """Just the visible part of the sheet, rendered from the PDF at screen resolution."""
    left, top, right, bottom = box
    bounds = page.rect
    clip = pymupdf.Rect(
        left * bounds.width, top * bounds.height, right * bounds.width, bottom * bounds.height,
    )
    scale = width / clip.width
    if clip.height * scale > VIEW_MAX:
        scale = VIEW_MAX / clip.height
    return page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=clip).tobytes("png")


def render(page: pymupdf.Page, region: list[float] | None = None) -> bytes:
    return render_pixmap(page, region).tobytes("png")


def render_pixmap(page: pymupdf.Page, region: list[float] | None = None) -> pymupdf.Pixmap:
    bounds = page.rect
    target = PREVIEW_SIZE
    if region is not None:
        x0, y0, x1, y1 = region
        bounds = pymupdf.Rect(
            x0 * bounds.width, y0 * bounds.height,
            x1 * bounds.width, y1 * bounds.height,
        )
        target = TILE_SIZE
    scale = target / max(bounds.width, bounds.height)
    return page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=bounds)
