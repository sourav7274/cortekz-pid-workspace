import unittest
from io import BytesIO

from openpyxl import load_workbook
from pydantic import ValidationError

from app.review import ReviewRow, ReviewState, make_workbook


def row(**changes):
    base = {"tag": "LT-30111", "original_tag": "LT-30111", "bbox": [0.1, 0.1, 0.2, 0.2], "page": 1,
            "regions": [12], "status": "pending", "source": "live"}
    return {**base, **changes}


class ManualRowTests(unittest.TestCase):
    def test_engineer_rows_may_be_unlocated(self):
        item = ReviewRow(**row(source="manual", bbox=None, regions=[]))
        self.assertIsNone(item.bbox)

    def test_detections_need_a_location_and_source_areas(self):
        with self.assertRaises(ValidationError):
            ReviewRow(**row(bbox=None))
        with self.assertRaises(ValidationError):
            ReviewRow(**row(source="demo", regions=[]))

    def test_marked_engineer_rows_keep_their_box(self):
        item = ReviewRow(**row(source="manual", regions=[], bbox=[0.3, 0.3, 0.32, 0.33]))
        self.assertEqual(item.bbox, (0.3, 0.3, 0.32, 0.33))

    def test_saved_review_carries_undo_history(self):
        change = {"label": "Approved LT-30111", "before": {"a": None}, "after": {"a": row()}}
        state = ReviewState(rows=[{**row(), "id": "a"}], undo=[change], redo=[])
        self.assertEqual(state.model_dump()["undo"][0]["label"], "Approved LT-30111")


class WorkbookTests(unittest.TestCase):
    def test_unlocated_and_engineer_rows_are_labelled(self):
        rows = [
            ReviewRow(**row(status="approved")),
            ReviewRow(**row(tag="LT-30199", original_tag="LT-30199", source="manual", bbox=None, regions=[], status="approved")),
            ReviewRow(**row(tag="PT-1", original_tag="PT-1", status="rejected")),
        ]
        sheet = load_workbook(BytesIO(make_workbook(rows))).active
        values = list(sheet.values)
        header = values[0]
        self.assertEqual(header[:7], ("Tag", "Original tag", "Sheet", "Location", "Regions", "Review status", "Source"))
        by_tag = {line[0]: line for line in values[1:]}
        self.assertNotIn("PT-1", by_tag)  # rejected rows are left out
        self.assertEqual(by_tag["LT-30111"][3], "Marked")
        self.assertEqual(by_tag["LT-30199"][3], "Unlocated")
        self.assertEqual(by_tag["LT-30199"][6], "Engineer")
        self.assertEqual(by_tag["LT-30199"][7:], (None, None, None, None))


if __name__ == "__main__":
    unittest.main()
