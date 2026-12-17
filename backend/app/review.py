from io import BytesIO
from typing import Literal

from openpyxl import Workbook
from openpyxl.styles import Font
from pydantic import BaseModel, Field, model_validator

from .extraction import Instrument

ASSESSMENT_SHA256 = "d0d49083d3a79c12e8d55f895803d77796d3e990769d1bd0a0458d117b9d29fb"

# Boxes measured visually on the rendered 1400 × 1401 pixel crops.
DEMO_BOXES = {
    12: [
        ("PIT-30101", (461, 236, 588, 362)),
        ("LT-30111", (1239, 724, 1365, 852)),
        ("LG-30113", (1239, 978, 1365, 1105)),
        ("LT-30112", (1239, 1231, 1365, 1359)),
    ],
    13: [
        ("LT-30111", (19, 724, 146, 852)),
        ("LG-30113", (19, 978, 146, 1105)),
        ("LT-30112", (19, 1231, 146, 1359)),
        ("FT-30141", (542, 74, 669, 200)),
    ],
}


def demo_detections(regions: list[list[float]]) -> dict:
    detections = {}
    for number, boxes in DEMO_BOXES.items():
        left, top, right, bottom = regions[number - 1]
        detections[number] = [
            {"tag": tag, "bbox": [
                left + x0 / 1400 * (right - left),
                top + y0 / 1401 * (bottom - top),
                left + x1 / 1400 * (right - left),
                top + y1 / 1401 * (bottom - top),
            ]}
            for tag, (x0, y0, x1, y1) in boxes
        ]
    return detections


SOURCES = {"live": "Claude", "demo": "Manual demo fixture", "manual": "Engineer"}


class ReviewRow(Instrument):
    # Engineers may add an instrument they can't point to yet; it stays unlocated.
    bbox: tuple[float, float, float, float] | None = None
    original_tag: str = Field(min_length=1, max_length=80)
    page: int = Field(ge=1, le=10)
    regions: list[int] = Field(default_factory=list, max_length=100)
    status: Literal["pending", "approved", "rejected"]
    source: Literal["demo", "live", "manual"]

    @model_validator(mode="after")
    def check_origin(self):
        if self.source != "manual" and (self.bbox is None or not self.regions):
            raise ValueError("Detected rows need a location and the areas they came from.")
        return self


class SavedRow(ReviewRow):
    id: str = Field(min_length=1, max_length=120)


class ReviewState(BaseModel):
    """What the workspace saves as the engineer works: rows, and which analysis
    areas have already been merged into them."""
    rows: list[SavedRow] = Field(max_length=5000)
    ingested: list[str] = Field(default_factory=list, max_length=5000)
    run_id: str | None = Field(default=None, max_length=64)
    # Undo and redo stacks of row changes, kept with the review so they survive a refresh.
    undo: list[dict] = Field(default_factory=list, max_length=200)
    redo: list[dict] = Field(default_factory=list, max_length=200)


class ExportRequest(BaseModel):
    rows: list[ReviewRow] = Field(max_length=5000)


def make_workbook(rows: list[ReviewRow]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Instruments"
    sheet.append(["Tag", "Original tag", "Sheet", "Location", "Regions", "Review status", "Source",
                  "Left", "Top", "Right", "Bottom"])
    for item in rows:
        if item.status == "rejected":
            continue
        sheet.append([item.tag, item.original_tag, item.page,
                      "Marked" if item.bbox else "Unlocated",
                      ", ".join(map(str, item.regions)), item.status,
                      SOURCES[item.source], *(item.bbox or (None,) * 4)])
        for column in (1, 2):
            sheet.cell(sheet.max_row, column).data_type = "s"
    sheet.freeze_panes = "B2"
    sheet.auto_filter.ref = sheet.dimensions
    for cell in sheet[1]:
        cell.font = Font(bold=True)
        sheet.column_dimensions[cell.column_letter].width = 22
    stream = BytesIO()
    workbook.save(stream)
    return stream.getvalue()
