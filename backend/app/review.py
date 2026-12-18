from typing import Literal

from pydantic import BaseModel, Field, model_validator

from .extraction import Instrument

ASSESSMENT_SHA256 = "d0d49083d3a79c12e8d55f895803d77796d3e990769d1bd0a0458d117b9d29fb"

# Measured visually on the assessment sheet, as fractions of it.
DEMO_BOXES = [
    ("PIT-30101", (0.70276, 0.27116, 0.71947, 0.29461)),
    ("LT-30111", (0.80513, 0.36198, 0.82171, 0.38581)),
    ("LG-30113", (0.80513, 0.40926, 0.82171, 0.43289)),
    ("LT-30112", (0.80513, 0.45635, 0.82171, 0.48017)),
    ("FT-30141", (0.87395, 0.24100, 0.89066, 0.26445)),
]


def demo_detections(regions: list[list[float]]) -> dict:
    """The boxes under every area that shows them whole, as an analysis would report them."""
    detections = {}
    for number, (left, top, right, bottom) in enumerate(regions, 1):
        inside = [
            {"tag": tag, "bbox": list(box)} for tag, box in DEMO_BOXES
            if box[0] >= left and box[1] >= top and box[2] <= right and box[3] <= bottom
        ]
        if inside:
            detections[number] = inside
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
