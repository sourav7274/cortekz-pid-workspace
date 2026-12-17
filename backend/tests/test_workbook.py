import unittest
from io import BytesIO
from zipfile import ZipFile

import pymupdf
from openpyxl import load_workbook

from app.review import ReviewRow
from app.workbook import ExportOptions, instrument_type, make_workbook


def row(tag, status="approved", page=1, bbox=(0.1, 0.1, 0.12, 0.13), source="live", **extra):
    return ReviewRow(tag=tag, original_tag=extra.pop("original_tag", tag), bbox=bbox, page=page,
                     regions=[] if source == "manual" else [1], status=status, source=source, **extra)


ROWS = [
    row("LT-30111", bbox=(0.5, 0.4, 0.52, 0.43)),
    row("LT-30111", status="pending", bbox=(0.5, 0.2, 0.52, 0.23)),
    row("LT-30111", source="manual", bbox=None),
    row("PIT-30101", status="pending"),
    row("I-30102", status="rejected"),
    row("PT-9", page=2),
]


def sheets(data: bytes):
    workbook = load_workbook(BytesIO(data))
    return {sheet.title: [tuple(line) for line in sheet.values] for sheet in workbook.worksheets}, workbook


class WorkbookTests(unittest.TestCase):
    def test_default_is_all_but_rejected_with_one_row_per_id(self):
        tables, _ = sheets(make_workbook(ROWS))
        self.assertEqual(list(tables), ["Instruments", "Occurrences", "Summary"])
        header, *body = tables["Instruments"]
        self.assertEqual(header, ("Tag", "Type", "Description", "Occurrences", "Marked", "Unlocated", "Sheets", "Approved", "Pending", "Found by", "Tag check"))
        by_tag = {line[0]: line for line in body}
        self.assertNotIn("I-30102", by_tag)
        self.assertEqual(by_tag["LT-30111"][1:7], ("Level", "Level transmitter", 3, 2, 1, "1"))
        self.assertEqual(by_tag["LT-30111"][7:11], (2, 1, "Claude, Engineer", None))
        self.assertEqual(by_tag["Total"][1:4], ("3 IDs", None, 5))

    def test_occurrences_are_numbered_in_sheet_order(self):
        tables, _ = sheets(make_workbook(ROWS))
        lines = [line for line in tables["Occurrences"][1:] if line[0] == "LT-30111"]
        self.assertEqual([line[2] for line in lines], ["1 of 3", "2 of 3", "3 of 3"])
        self.assertEqual(lines[0][10], 0.2)  # top of the sheet first
        self.assertEqual(lines[2][4], "Unlocated")
        self.assertEqual(lines[2][9:13], (None, None, None, None))
        self.assertEqual(lines[2][6], "Engineer")

    def test_status_and_sheet_choices(self):
        options = ExportOptions(statuses=["rejected"], occurrences=False, summary=False)
        tables, _ = sheets(make_workbook(ROWS, options))
        self.assertEqual(list(tables), ["Instruments"])
        self.assertEqual([line[0] for line in tables["Instruments"][1:-1]], ["I-30102"])
        self.assertEqual(tables["Instruments"][0][7], "Rejected")
        only_sheet_two = ExportOptions(pages=[2])
        tables, _ = sheets(make_workbook(ROWS, only_sheet_two))
        self.assertEqual([line[0] for line in tables["Instruments"][1:-1]], ["PT-9"])

    def test_coordinates_can_be_left_out(self):
        tables, _ = sheets(make_workbook(ROWS, ExportOptions(coordinates=False)))
        self.assertNotIn("Left", tables["Occurrences"][0])

    def test_summary_counts(self):
        context = {"name": "HP Separator.pdf", "pages": 2, "analysis": {
            "status": "partial", "model": "claude-sonnet-5-5",
            "tiles": [{"status": "completed"}, {"status": "failed"}]}}
        tables, _ = sheets(make_workbook(ROWS, context=context))
        summary = {line[0]: line[1] for line in tables["Summary"] if line and line[0]}
        self.assertEqual(tables["Summary"][0][0], "HP Separator.pdf")
        self.assertEqual(summary["Unique instrument IDs"], 3)
        self.assertEqual(summary["Occurrences"], 5)
        self.assertEqual(summary["Unlocated occurrences"], 1)
        self.assertEqual(summary["Review statuses included"], "Pending, Approved")
        self.assertEqual(summary["Analysis"], "Partial · 1 of 2 areas")
        self.assertEqual(summary["Level"], 1)  # by type, in IDs

    def test_symbol_images_for_marked_occurrences(self):
        with pymupdf.open() as document:
            for _ in range(2):
                document.new_page(width=1191, height=842).draw_circle((600, 400), 20)
            data = make_workbook(ROWS, ExportOptions(images=True), document)
        # openpyxl reads images back only with Pillow, so look inside the file.
        with ZipFile(BytesIO(data)) as archive:
            media = [name for name in archive.namelist() if name.startswith("xl/media/")]
            self.assertTrue(all(archive.read(name).startswith(b"\x89PNG") for name in media))
        self.assertEqual(len(media), 4)  # five occurrences, one unlocated
        _, workbook = sheets(data)
        self.assertEqual(workbook["Occurrences"]["N1"].value, "Symbol")

    def test_types_match_the_workspace(self):
        self.assertEqual([instrument_type(tag) for tag in ("PIT-1", "LV-2", "I-3", "AIT-4", "ZSH-5")],
                         ["Pressure", "Valve", "Interlock", "Other", "Position"])


if __name__ == "__main__":
    unittest.main()
