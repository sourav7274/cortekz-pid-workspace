"""The Excel export: instruments and their occurrences, pipe lines, equipment, drawing checks and a summary."""
import re
from collections import Counter
from datetime import datetime
from io import BytesIO
from typing import Literal

import pymupdf
from openpyxl import Workbook
from openpyxl.drawing.image import Image
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet
from pydantic import BaseModel, Field, field_validator

from .review import SOURCES, LineParts, ReviewRow
from .tags import check, describe, letters, loop, mounting

Status = Literal["pending", "approved", "rejected"]
STATUS_LABELS = {"approved": "Approved", "pending": "Pending", "rejected": "Rejected"}
MAX_IMAGES = 600
IMAGE_HEIGHT = 56  # displayed pixels; rendered at twice that for sharpness
HEADER = Font(bold=True)
HEADER_FILL = PatternFill("solid", fgColor="F2F2F2")
TITLE = Font(bold=True, size=14)


class ExportOptions(BaseModel):
    statuses: list[Status] = Field(default_factory=lambda: ["pending", "approved"], min_length=1, max_length=3)
    pages: list[int] | None = Field(default=None, max_length=10)  # None: every sheet
    occurrences: bool = True   # sheet with one row per location
    summary: bool = True       # sheet with totals and analysis coverage
    coordinates: bool = True   # normalized boxes on the occurrences sheet
    images: bool = False       # a picture of each marked symbol
    lines: bool = True         # sheet with the pipe lines, when there are any
    equipment: bool = True     # sheet with the equipment, when there is any
    checks: bool = True        # sheet with the drawing checks, when there are any

    @field_validator("statuses")
    @classmethod
    def unique_statuses(cls, statuses):
        return list(dict.fromkeys(statuses))


class ExportRow(ReviewRow):
    attention: str = Field(default="", max_length=500)  # why the workspace asks for a second look


class CheckLine(BaseModel):
    """A drawing check as shown in the workspace (frontend/src/checks.ts finds them)."""
    severity: Literal["problem", "check", "info"]
    title: str = Field(max_length=200)
    text: str = Field(max_length=2000)
    tags: list[str] = Field(default_factory=list, max_length=5000)
    dismissed: bool = False


class ExportRequest(BaseModel):
    rows: list[ExportRow] = Field(max_length=5000)
    checks: list[CheckLine] = Field(default_factory=list, max_length=5000)
    options: ExportOptions = Field(default_factory=ExportOptions)


# Same rough reading of the tag prefix as the workspace (instruments.ts).
TYPES = {"P": "Pressure", "L": "Level", "T": "Temperature", "F": "Flow", "Z": "Position"}
TYPE_ORDER = ["Pressure", "Level", "Temperature", "Flow", "Position", "Valve", "Interlock", "Other"]


def normalized(tag: str) -> str:
    return re.sub(r"[\s-]", "", tag.upper())


def prefix(tag: str) -> str:
    return letters(tag) or "Other"


def instrument_type(tag: str) -> str:
    code = prefix(tag)
    if code == "I":
        return "Interlock"
    if len(code) >= 2 and code.endswith("V"):
        return "Valve"
    return TYPES.get(code[0], "Other")


def natural_key(text: str):
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", text.upper())]


def selected(rows: list[ReviewRow], options: ExportOptions, kind: str | None = None) -> list[ReviewRow]:
    """Rows of one list. Equipment named in a data table belongs to its list; an instrument there does not."""
    pages = set(options.pages) if options.pages else None
    return [row for row in rows if row.kind == kind and (kind or not row.in_table) and row.status in options.statuses and (pages is None or row.page in pages)]


def position(row: ReviewRow):
    return (row.page, row.bbox is None, *(row.bbox[1::-1] if row.bbox else (0, 0)))


def grouped(rows: list[ReviewRow]) -> list[tuple[str, list[ReviewRow]]]:
    """Occurrences per instrument, in register order: by type, then tag."""
    groups: dict[str, list[ReviewRow]] = {}
    for row in rows:
        groups.setdefault(normalized(row.tag), []).append(row)
    ordered = sorted(groups.values(), key=lambda items: (
        TYPE_ORDER.index(instrument_type(items[0].tag)), natural_key(prefix(items[0].tag)), natural_key(items[0].tag)))
    return [(items[0].tag, sorted(items, key=position)) for items in ordered]


class Png(Image):
    """openpyxl wants Pillow only to read the size and bytes, which PyMuPDF already gives us."""

    def __init__(self, data: bytes, width: int, height: int):
        self.ref = BytesIO(data)
        self.width, self.height = width, height
        self.format = "png"

    def _data(self):
        return self.ref.getvalue()


def symbol_image(page: pymupdf.Page, box) -> Png:
    left, top, right, bottom = box
    width, height = page.rect.width, page.rect.height
    pad = max(right - left, bottom - top) * 0.35
    clip = pymupdf.Rect(
        max(0, left - pad) * width, max(0, top - pad) * height,
        min(1, right + pad) * width, min(1, bottom + pad) * height,
    )
    scale = IMAGE_HEIGHT * 2 / clip.height
    pixmap = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=clip)
    return Png(pixmap.tobytes("png"), round(pixmap.width / 2), round(pixmap.height / 2))


def style_header(sheet: Worksheet, row: int, widths: list[int]):
    for column, width in enumerate(widths, 1):
        cell = sheet.cell(row, column)
        cell.font = HEADER
        cell.fill = HEADER_FILL
        sheet.column_dimensions[get_column_letter(column)].width = width
    sheet.freeze_panes = f"B{row + 1}"  # a string: asking for the cell would create the row


def text(sheet: Worksheet, *columns: int):
    """Keep tags as text so Excel never reads them as numbers or dates."""
    for column in columns:
        sheet.cell(sheet.max_row, column).data_type = "s"


def joined(values) -> str:
    """Distinct non-empty values in order, for a cell that covers several locations."""
    return "; ".join(dict.fromkeys(value for value in values if value))


def row_mounting(row: ReviewRow) -> str:
    return mounting(row.symbol, row.tag, exact=row.details_edited)


def instrument_sheet(sheet: Worksheet, groups, statuses: list[str]):
    sheet.title = "Instruments"
    columns = ["Tag", "Loop", "Type", "Description", "Mounted", "Connected to", "Notes", "Occurrences", "Marked", "Unlocated", "Sheets",
               *(STATUS_LABELS[status] for status in ("approved", "pending", "rejected") if status in statuses),
               "Found by", "Tag check"]
    sheet.append(columns)
    style_header(sheet, 1, [18, 10, 14, 32, 22, 28, 24, 13, 10, 11, 10, *([11] * (len(columns) - 13)), 26, 22])
    for tag, items in groups:
        counts = Counter(row.status for row in items)
        sources = sorted({SOURCES[row.source] for row in items})
        sheet.append([
            tag, loop(tag), instrument_type(tag), describe(letters(tag)) or "",
            joined(map(row_mounting, items)), joined(row.connected_to for row in items), joined(row.note for row in items),
            len(items), sum(row.bbox is not None for row in items),
            sum(row.bbox is None for row in items), ", ".join(str(page) for page in sorted({row.page for row in items})),
            *(counts[status] for status in ("approved", "pending", "rejected") if status in statuses), ", ".join(sources),
            check(tag) or "",
        ])
        text(sheet, 1, 2, 6, 7)
    total = sheet.max_row + 1
    sheet.append(["Total", f"{len(groups)} {'ID' if len(groups) == 1 else 'IDs'}", *([None] * 5), sum(len(items) for _, items in groups)])
    for cell in sheet[total]:
        cell.font = HEADER
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(columns))}{max(1, total - 1)}"


def occurrence_sheet(sheet: Worksheet, groups, options: ExportOptions, document: pymupdf.Document | None):
    columns = ["Tag", "Type", "Location", "Sheet", "On drawing", "Review status", "Source", "Original tag", "Analysis areas",
               "Mounted", "Connected to", "Notes", "Needs a look"]
    widths = [18, 14, 11, 8, 11, 14, 20, 18, 14, 22, 28, 24, 36]
    if options.coordinates:
        columns += ["Left", "Top", "Right", "Bottom"]
        widths += [9, 9, 9, 9]
    image_column = None
    if options.images:
        columns.append("Symbol")
        widths.append(16)
        image_column = len(columns)
    sheet.append(columns)
    style_header(sheet, 1, widths)
    images = 0
    for tag, items in groups:
        for index, row in enumerate(items, 1):
            values = [
                tag, instrument_type(tag), f"{index} of {len(items)}", row.page,
                "Marked" if row.bbox else "Unlocated", STATUS_LABELS[row.status], SOURCES[row.source],
                row.original_tag, ", ".join(map(str, row.regions)) or None,
                row_mounting(row), row.connected_to, row.note, getattr(row, "attention", ""),
            ]
            if options.coordinates:
                values += [round(value, 5) for value in row.bbox] if row.bbox else [None] * 4
            sheet.append(values)
            text(sheet, 1, 8, 11, 12, 13)
            if image_column and document is not None and row.bbox and images < MAX_IMAGES:
                image = symbol_image(document[row.page - 1], row.bbox)
                sheet.add_image(image, f"{get_column_letter(image_column)}{sheet.max_row}")
                sheet.row_dimensions[sheet.max_row].height = image.height * 0.75 + 6
                images += 1
            for cell in sheet[sheet.max_row]:
                cell.alignment = Alignment(vertical="center")
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(columns))}{max(1, sheet.max_row)}"
    return images


def whereabouts(items: list[ReviewRow]) -> str:
    """Where to look on the drawing, in words: "Sheet 1: 14% across, 47% down"."""
    places = []
    for row in items:
        if row.bbox:
            across, down = (row.bbox[0] + row.bbox[2]) / 2, (row.bbox[1] + row.bbox[3]) / 2
            places.append(f"Sheet {row.page}: {across:.0%} across, {down:.0%} down" + (" (data table)" if row.in_table else ""))
        else:
            places.append(f"Sheet {row.page}: not marked")
    return "; ".join(places)


def listed(rows: list[ReviewRow]) -> list[tuple[str, list[ReviewRow]]]:
    """Places per line number or equipment tag, drawn ones first."""
    groups: dict[str, list[ReviewRow]] = {}
    for row in rows:
        groups.setdefault(normalized(row.tag), []).append(row)
    return [(items[0].tag, sorted(items, key=lambda row: (bool(row.in_table), position(row)))) for items in groups.values()]


def list_sheet(sheet: Worksheet, groups, statuses: list[str], columns: list[tuple[str, int]], details):
    """A line or equipment list: the tag, its details, then where it is and how far the review got."""
    shown = [status for status in ("approved", "pending", "rejected") if status in statuses]
    sheet.append([*(name for name, _ in columns), "Places", "Where on the drawing", *(STATUS_LABELS[status] for status in shown), "Found by"])
    style_header(sheet, 1, [*(width for _, width in columns), 9, 44, *([11] * len(shown)), 20])
    for tag, items in groups:
        counts = Counter(row.status for row in items)
        sheet.append([tag, *details(items), len(items), whereabouts(items), *(counts[status] for status in shown),
                      ", ".join(sorted({SOURCES[row.source] for row in items}))])
        text(sheet, *range(1, len(columns) + 1), len(columns) + 2)
        for cell in sheet[sheet.max_row]:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
    sheet.auto_filter.ref = f"A1:{get_column_letter(sheet.max_column)}{sheet.max_row}"


def line_sheet(sheet: Worksheet, rows: list[ReviewRow], statuses: list[str]):
    def details(items):
        parts = items[0].parts or LineParts()
        return [parts.size, parts.fluid, parts.area, parts.number, parts.spec, joined(getattr(row, "attention", "") for row in items)]
    groups = sorted(listed(rows), key=lambda group: (natural_key((group[1][0].parts or LineParts()).number), natural_key(group[0])))
    list_sheet(sheet, groups, statuses, [("Line number", 32), ("Size", 9), ("Fluid", 9), ("Area", 9), ("Number", 12), ("Spec", 14), ("Needs a look", 34)], details)


def equipment_sheet(sheet: Worksheet, rows: list[ReviewRow], statuses: list[str]):
    def details(items):
        names = list(dict.fromkeys(row.description for row in items if row.description))
        # "HP SEPARATOR" adds nothing next to "HP SEPARATOR (3-phase)".
        names = [name for name in names if not any(name != other and name.upper() in other.upper() for other in names)]
        return ["; ".join(names), joined(row.nozzles for row in items).replace("; ", "\n")]
    list_sheet(sheet, sorted(listed(rows), key=lambda group: natural_key(group[0])), statuses,
               [("Equipment", 18), ("Description", 34), ("Nozzles", 44)], details)


SEVERITIES = {"problem": "Problem", "check": "Check", "info": "Info"}


def check_sheet(sheet: Worksheet, checks: list[CheckLine]):
    sheet.append(["Level", "Check", "Finding", "Tags", "Status"])
    style_header(sheet, 1, [11, 36, 70, 40, 12])
    for line in checks:
        sheet.append([SEVERITIES[line.severity], line.title, line.text, ", ".join(line.tags), "Dismissed" if line.dismissed else "Open"])
        text(sheet, 3, 4)
        for cell in sheet[sheet.max_row]:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
    sheet.auto_filter.ref = f"A1:E{sheet.max_row}"


def summary_sheet(sheet: Worksheet, rows: list[ReviewRow], groups, options: ExportOptions, context: dict, images: int, totals: list[tuple[str, int]]):
    sheet.column_dimensions["A"].width = 26
    sheet.column_dimensions["B"].width = 40
    sheet.append([context.get("name") or "Drawing"])
    sheet["A1"].font = TITLE
    pages = options.pages or list(range(1, context.get("pages", 1) + 1))
    details = [
        ("Exported", context.get("exported") or datetime.now().strftime("%Y-%m-%d %H:%M")),
        ("Sheets included", ", ".join(map(str, pages))),
        ("Review statuses included", ", ".join(STATUS_LABELS[status] for status in options.statuses)),
        ("Unique instrument IDs", len(groups)),
        ("Occurrences", len(rows)),
        ("Unlocated occurrences", sum(row.bbox is None for row in rows)),
        *totals,
    ]
    if options.images:
        details.append(("Symbol images", images))
    run = context.get("analysis")
    if run:
        done = sum(tile["status"] in {"completed", "skipped"} for tile in run["tiles"])
        details += [
            ("Analysis", f"{run['status'].capitalize()} · {done} of {len(run['tiles'])} areas"),
            ("Model", run.get("model") or ""),
        ]
    sheet.append([])
    for label, value in details:
        sheet.append([label, value])
        sheet.cell(sheet.max_row, 1).font = HEADER

    def table(title: str, counts: Counter, order: list[str]):
        sheet.append([])
        sheet.append([title, "IDs" if title == "By type" else "Occurrences"])
        for cell in sheet[sheet.max_row]:
            cell.font = HEADER
            cell.fill = HEADER_FILL
        for key in order:
            if counts[key]:
                sheet.append([key, counts[key]])

    table("By type", Counter(instrument_type(tag) for tag, _ in groups), TYPE_ORDER)
    table("By review status", Counter(STATUS_LABELS[row.status] for row in rows), list(STATUS_LABELS.values()))
    table("By source", Counter(SOURCES[row.source] for row in rows), list(SOURCES.values()))


def make_workbook(rows: list[ReviewRow], options: ExportOptions | None = None,
                  document: pymupdf.Document | None = None, context: dict | None = None,
                  checks: list[CheckLine] | None = None) -> bytes:
    options = options or ExportOptions()
    context = context or {}
    chosen = selected(rows, options)
    groups = grouped(chosen)
    workbook = Workbook()
    instrument_sheet(workbook.active, groups, options.statuses)
    images = 0
    if options.occurrences:
        images = occurrence_sheet(workbook.create_sheet("Occurrences"), groups, options, document)
    totals = []
    for wanted, kind, title, fill in ((options.lines, "line", "Lines", line_sheet), (options.equipment, "equipment", "Equipment", equipment_sheet)):
        items = selected(rows, options, kind)
        if wanted and items:
            fill(workbook.create_sheet(title), items, options.statuses)
            totals.append(("Pipe lines" if kind == "line" else "Equipment items", len(listed(items))))
    if options.checks and checks:
        check_sheet(workbook.create_sheet("Drawing checks"), checks)
    if options.summary:
        summary_sheet(workbook.create_sheet("Summary"), chosen, groups, options, context, images, totals)
    stream = BytesIO()
    workbook.save(stream)
    return stream.getvalue()
