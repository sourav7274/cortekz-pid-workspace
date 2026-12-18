"""Local history in SQLite: drawings, the engineer's review and analysis runs.

Drawing files stay in their folders under the data directory; the database keeps
what is needed to list, reopen and de-duplicate them.
"""
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

SCHEMA = """
CREATE TABLE IF NOT EXISTS drawings (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    page_count INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    opened_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS drawings_sha256 ON drawings (sha256);
CREATE TABLE IF NOT EXISTS reviews (
    drawing_id TEXT PRIMARY KEY REFERENCES drawings (id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    drawing_id TEXT NOT NULL REFERENCES drawings (id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_drawing ON runs (drawing_id, updated_at);
"""

INTERRUPTED = "The server stopped during this analysis. Retry the unfinished areas."


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.lock = Lock()
        with closing(self.connect()) as db:
            db.executescript(SCHEMA)
        self.interrupt_unfinished_runs()

    def connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("PRAGMA journal_mode = WAL")
        return db

    def execute(self, sql: str, args=()):
        with self.lock, closing(self.connect()) as db:
            return db.execute(sql, args).fetchall()

    # Drawings ---------------------------------------------------------------

    def add_drawing(self, drawing_id: str, name: str, sha256: str, page_count: int):
        stamp = now()
        self.execute(
            "INSERT INTO drawings (id, name, sha256, page_count, created_at, opened_at) VALUES (?, ?, ?, ?, ?, ?)",
            (drawing_id, name, sha256, page_count, stamp, stamp),
        )

    def has_drawing(self, drawing_id: str) -> bool:
        return bool(self.execute("SELECT 1 FROM drawings WHERE id = ?", (drawing_id,)))

    def touch(self, drawing_id: str):
        self.execute("UPDATE drawings SET opened_at = ? WHERE id = ?", (now(), drawing_id))

    def delete_drawing(self, drawing_id: str):
        self.execute("DELETE FROM drawings WHERE id = ?", (drawing_id,))

    def summaries(self, where: str = "", args=(), limit: int = 50) -> list[dict]:
        rows = self.execute(
            f"""SELECT d.*, r.state AS review, r.updated_at AS reviewed_at,
                       (SELECT state FROM runs WHERE drawing_id = d.id ORDER BY updated_at DESC LIMIT 1) AS run
                FROM drawings d LEFT JOIN reviews r ON r.drawing_id = d.id
                {where} ORDER BY d.opened_at DESC LIMIT ?""",
            (*args, limit),
        )
        return [summary(row) for row in rows]

    def recent(self, limit: int = 30) -> list[dict]:
        return self.summaries(limit=limit)

    def duplicates(self, sha256: str) -> list[dict]:
        return self.summaries("WHERE d.sha256 = ?", (sha256,))

    # Review -----------------------------------------------------------------

    def save_review(self, drawing_id: str, state: dict) -> str:
        stamp = now()
        self.execute(
            """INSERT INTO reviews (drawing_id, state, updated_at) VALUES (?, ?, ?)
               ON CONFLICT (drawing_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at""",
            (drawing_id, json.dumps(state), stamp),
        )
        return stamp

    def load_review(self, drawing_id: str) -> dict | None:
        rows = self.execute("SELECT state, updated_at FROM reviews WHERE drawing_id = ?", (drawing_id,))
        if not rows:
            return None
        return {**json.loads(rows[0]["state"]), "updated_at": rows[0]["updated_at"]}

    # Analysis runs ----------------------------------------------------------

    def save_run(self, state: dict):
        self.execute(
            """INSERT INTO runs (id, drawing_id, state, updated_at) VALUES (?, ?, ?, ?)
               ON CONFLICT (id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at""",
            (state["id"], state["drawing_id"], json.dumps(state), now()),
        )

    def load_run(self, run_id: str) -> dict | None:
        rows = self.execute("SELECT state FROM runs WHERE id = ?", (run_id,))
        return json.loads(rows[0]["state"]) if rows else None

    def latest_run(self, drawing_id: str) -> dict | None:
        rows = self.execute(
            "SELECT state FROM runs WHERE drawing_id = ? ORDER BY updated_at DESC LIMIT 1", (drawing_id,),
        )
        return json.loads(rows[0]["state"]) if rows else None

    def interrupt_unfinished_runs(self):
        """A run that was active when the server stopped can't continue; mark it partial."""
        for row in self.execute("SELECT state FROM runs"):
            state = json.loads(row["state"])
            if state.get("status") in {"running", "paused"}:
                state.update(status="partial", error=state.get("error") or INTERRUPTED)
                self.save_run(state)


def summary(row: sqlite3.Row) -> dict:
    review = json.loads(row["review"]) if row["review"] else {}
    # Tags that are only printed in a table are not instruments on the drawing.
    # Pipe lines and equipment have lists of their own and are left out of these totals too.
    rows = [item for item in review.get("rows", []) if not item.get("in_table") and not item.get("kind")]
    counts = {"pending": 0, "approved": 0, "rejected": 0}
    for item in rows:
        if item.get("status") in counts:
            counts[item["status"]] += 1
    # Counted like the register header: everything the engineer has not rejected.
    live = [item for item in rows if item.get("status") != "rejected"]
    tags = {str(item.get("tag", "")).upper().replace("-", "").replace(" ", "") for item in live}
    run = json.loads(row["run"]) if row["run"] else None
    return {
        "id": row["id"],
        "name": row["name"],
        "pages": row["page_count"],
        "created_at": row["created_at"],
        "opened_at": row["opened_at"],
        "reviewed_at": row["reviewed_at"],
        "occurrences": len(live),
        "unique": len(tags - {""}),
        "counts": counts,
        "analysis": run and {
            "status": run["status"],
            "areas": len(run["tiles"]),
            "done": sum(tile["status"] in {"completed", "skipped"} for tile in run["tiles"]),
        },
    }
