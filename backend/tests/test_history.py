import importlib
import json
import os
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest import mock
from uuid import UUID, uuid4

import pymupdf
from fastapi import HTTPException, UploadFile

from app import analysis
from app.review import ReviewState
from app.store import INTERRUPTED, Store


def sample_pdf(text="P&ID") -> bytes:
    with pymupdf.open() as document:
        page = document.new_page(width=1191, height=842)
        page.insert_text((100, 100), text)
        return document.tobytes()


def row(tag="LT-30111", status="pending", **extra):
    return {"id": f"live-1-1-{tag}", "tag": tag, "original_tag": tag, "bbox": [0.1, 0.1, 0.2, 0.2],
            "page": 1, "regions": [1], "status": status, "source": "live", **extra}


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.folder.name) / "history.db")

    def tearDown(self):
        self.folder.cleanup()

    def test_summary_counts_review_and_latest_run(self):
        self.store.add_drawing("a", "sheet.pdf", "hash-a", 1)
        self.store.save_review("a", {"rows": [row(), row("PT-1", "approved"), row("PT-2", "rejected"), {**row("PT-3"), "in_table": True}], "ingested": []})
        self.store.save_run({"id": "r1", "drawing_id": "a", "status": "completed",
                             "tiles": [{"status": "completed"}, {"status": "skipped"}]})
        [item] = self.store.recent()
        self.assertEqual(item["name"], "sheet.pdf")
        self.assertEqual(item["counts"], {"pending": 1, "approved": 1, "rejected": 1})
        self.assertEqual((item["unique"], item["occurrences"]), (2, 2))  # same rule as the register header
        self.assertEqual(item["analysis"], {"status": "completed", "areas": 2, "done": 2})

    def test_duplicates_match_on_content_hash(self):
        self.store.add_drawing("a", "one.pdf", "same", 1)
        self.store.add_drawing("b", "renamed.pdf", "same", 1)
        self.store.add_drawing("c", "other.pdf", "different", 1)
        self.assertEqual({item["id"] for item in self.store.duplicates("same")}, {"a", "b"})

    def test_runs_active_at_shutdown_become_partial(self):
        self.store.add_drawing("a", "sheet.pdf", "h", 1)
        self.store.save_run({"id": "r1", "drawing_id": "a", "status": "running", "tiles": [], "error": None})
        reopened = Store(self.store.path)
        self.assertEqual(reopened.load_run("r1")["status"], "partial")
        self.assertEqual(reopened.load_run("r1")["error"], INTERRUPTED)

    def test_delete_removes_review_and_runs(self):
        self.store.add_drawing("a", "sheet.pdf", "h", 1)
        self.store.save_review("a", {"rows": [], "ingested": []})
        self.store.save_run({"id": "r1", "drawing_id": "a", "status": "completed", "tiles": []})
        self.store.delete_drawing("a")
        self.assertIsNone(self.store.load_review("a"))
        self.assertIsNone(self.store.load_run("r1"))


class HistoryApiTests(unittest.TestCase):
    """Calls the route functions directly against a temporary data folder."""

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        with mock.patch.dict(os.environ, {"CORTEKZ_DATA": self.folder.name}):
            import app.main
            self.main = importlib.reload(app.main)
        self.addCleanup(setattr, analysis, "store", None)
        self.addCleanup(analysis.runs.clear)

    def tearDown(self):
        self.folder.cleanup()

    def upload(self, data: bytes, name="sheet.pdf", duplicate="check"):
        return self.main.upload(UploadFile(BytesIO(data), filename=name), duplicate)

    def test_same_file_twice_reports_the_earlier_upload(self):
        data = sample_pdf()
        first = self.upload(data)
        second = self.upload(data, name="copy.pdf")
        self.assertEqual(second.status_code, 409)
        body = json.loads(second.body)
        self.assertEqual([item["id"] for item in body["duplicates"]], [first["id"]])
        # Analyze anyway: a separate copy with its own history.
        third = self.upload(data, name="copy.pdf", duplicate="allow")
        self.assertNotEqual(third["id"], first["id"])
        self.assertEqual(len(self.main.recent_drawings()), 2)

    def test_different_file_is_not_a_duplicate(self):
        self.upload(sample_pdf("one"))
        self.assertIn("id", self.upload(sample_pdf("two")))

    def test_review_is_saved_and_restored_with_the_session(self):
        drawing = self.upload(sample_pdf())
        drawing_id = UUID(drawing["id"])
        state = ReviewState(rows=[row(), row("PT-1", "approved")], ingested=["1-1"], run_id="r1")
        self.main.save_review(drawing_id, state)
        session = self.main.session(drawing_id)
        self.assertEqual(session["drawing"]["id"], drawing["id"])
        self.assertEqual([item["tag"] for item in session["review"]["rows"]], ["LT-30111", "PT-1"])
        self.assertEqual(session["review"]["rows"][0]["id"], "live-1-1-LT-30111")
        self.assertEqual(session["review"]["ingested"], ["1-1"])
        self.assertIsNone(session["analysis"])

    def test_latest_run_comes_back_from_history(self):
        drawing = self.upload(sample_pdf())
        state = {"id": str(uuid4()), "drawing_id": drawing["id"], "status": "partial",
                 "tiles": [{"page": 1, "region": 1, "bbox": [0, 0, 1, 1], "status": "failed", "error": "x"}],
                 "error": None}
        self.main.history.save_run(state)
        analysis.runs.clear()  # as after a restart
        session = self.main.session(UUID(drawing["id"]))
        self.assertEqual(session["analysis"]["id"], state["id"])
        # The stored run can still be polled and retried.
        self.assertEqual(analysis.snapshot(drawing["id"], UUID(state["id"]))["status"], "partial")

    def test_delete_removes_files_and_history(self):
        drawing = self.upload(sample_pdf())
        self.main.delete_drawing(UUID(drawing["id"]))
        self.assertFalse((Path(self.folder.name) / drawing["id"]).exists())
        self.assertEqual(self.main.recent_drawings(), [])
        with self.assertRaises(HTTPException):
            self.main.session(UUID(drawing["id"]))

    def test_delete_refused_while_analysis_runs(self):
        drawing = self.upload(sample_pdf())
        with mock.patch.object(analysis, "latest", return_value={"status": "running"}):
            with self.assertRaises(HTTPException) as caught:
                self.main.delete_drawing(UUID(drawing["id"]))
        self.assertEqual(caught.exception.status_code, 409)

    def test_drawings_from_before_history_join_it_when_opened(self):
        drawing = self.upload(sample_pdf())
        self.main.history.delete_drawing(drawing["id"])  # files remain, as for an old upload
        self.main.session(UUID(drawing["id"]))
        self.assertEqual([item["id"] for item in self.main.recent_drawings()], [drawing["id"]])


if __name__ == "__main__":
    unittest.main()
