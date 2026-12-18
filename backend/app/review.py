from typing import Literal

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


class LineParts(BaseModel):
    """A pipe line number split up (frontend/src/lines.ts does the splitting)."""
    size: str = Field(default="", max_length=80)
    fluid: str = Field(default="", max_length=80)
    area: str = Field(default="", max_length=80)
    number: str = Field(default="", max_length=80)
    spec: str = Field(default="", max_length=80)


class ReviewRow(Instrument):
    # Pipe lines and equipment are reviewed like instruments, in lists of their own.
    kind: Literal["line", "equipment"] | None = None
    parts: LineParts | None = None
    description: str = Field(default="", max_length=300)
    nozzles: str = Field(default="", max_length=4000)
    # Engineers may add an instrument they can't point to yet; it stays unlocated.
    bbox: tuple[float, float, float, float] | None = None
    original_tag: str = Field(min_length=1, max_length=80)
    page: int = Field(ge=1, le=10)
    regions: list[int] = Field(default_factory=list, max_length=100)
    status: Literal["pending", "approved", "rejected"]
    source: Literal["demo", "live", "manual"]
    in_table: bool | None = None  # only printed in a table here: not a symbol, not counted
    details_edited: bool = False  # the engineer corrected mounting, connection or notes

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
    dismissed: list[str] = Field(default_factory=list, max_length=2000)  # drawing checks the engineer closed
    # Undo and redo stacks of row changes, kept with the review so they survive a refresh.
    undo: list[dict] = Field(default_factory=list, max_length=200)
    redo: list[dict] = Field(default_factory=list, max_length=200)
