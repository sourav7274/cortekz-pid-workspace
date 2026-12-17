# Cortekz Drawing Workspace

Upload a P&ID and analyze all sheets with the Cortekz gateway. Locate, correct, approve, or reject the results before exporting an Excel list.

## Start

With Docker running, execute `docker compose up --build` from the repository root and visit http://127.0.0.1:8000. Docker stores uploaded drawings in a named local volume.

### Run locally

Use Node 22.12+ and 64-bit Python 3.12. With Python 3.12 available through the Windows launcher, run these commands from the repository root.

```powershell
py -3.12 -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
backend/.venv/Scripts/python.exe -m uvicorn backend.app.main:app
```

After setup, if your terminal is already inside `backend/`, start the app with:

```bash
./.venv/Scripts/python.exe -m uvicorn app.main:app
```

Open http://127.0.0.1:8000. The module path is relative to your working directory.

While developing, append `--reload` so FastAPI picks up Python changes. If extraction returns HTTP 405 after a code update, stop the old server and restart it. The extraction POST should appear in `/docs` on the running server.

For frontend development, run `npm.cmd --prefix frontend run dev` in a second terminal. Vite proxies requests to FastAPI on port 8000.

## Layout

- `frontend/` contains React, TypeScript, Vite and Tailwind CSS.
- `backend/app/` contains the FastAPI routes and PyMuPDF processing.
- `backend/data/` stores uploaded files, previews and `cortekz.db`, the SQLite history of drawings, reviews and analysis runs. It is Git-ignored. Set `CORTEKZ_DATA` to use another folder.
- `stress-tests/` is the optional local PID2Graph sample folder. It is Git-ignored. See [PID2Graph](https://zenodo.org/records/14803338) for the source dataset.

## Try a drawing

Upload the assessment PDF or a PDF, PNG or JPEG of up to 20 MB. PDF uploads support up to 10 pages. The API returns normalized coordinates as `[left, top, right, bottom]` measured from the top-left of the displayed sheet. Use `/docs` for the API contract.

## Analyze a drawing

Copy `backend/.env.example` to `backend/.env` and enter the gateway base URL and key from the assessment email. Leave off `/v1/messages` from the URL. Use the model ID from the email if it differs from the example. Restart FastAPI or recreate the Compose service after changing the file. The key is loaded on the server and `backend/.env` is Git-ignored.

Click **Analyze drawing** after uploading. The app checks all sheets, skips completely white areas, and adds detections to the review list as requests finish. Select a tag to verify its source. Partial runs preserve usable results and offer a retry for failed and unprocessed areas. Stop pauses the run while you confirm; confirming ends it at once and ignores requests already sent.

Analysis diagnostics show completed request token usage and gateway spending when available. Set `CORTEKZ_ANALYSIS_WORKERS` and `CORTEKZ_ANALYSIS_MAX_REQUESTS` to adjust concurrency and the per-run request cap. The gateway enforces the actual monetary budget. Run the backend with one server worker. Runs are saved to the local history as areas finish. A run that was active when the server stopped is marked partial, and its unfinished areas can be retried.

## Correct the results

- **Mark a missing instrument:** press **A** (or the mark tool), drag a box around the symbol and type its tag. An existing tag gains a location without becoming a second ID; a new tag creates an instrument under its prefix. The tool stays on so several symbols can be marked in a row, and offers the last tag. Space + drag pans; Esc finishes.
- **Add location:** in a tag's row, starts marking with that tag.
- **Add instrument:** adds a tag without a location. It's flagged **Unlocated** in the register and the workbook until you use **Mark on drawing** in its row.
- **Undo:** every review action can be undone with the Undo button, the notification's Undo, or Ctrl+Z (redo: Ctrl+Shift+Z or Ctrl+Y). **Undo all** reverts every change after a warning; Redo brings them back one at a time. The history is saved with the review.
- Rows you add are labelled **Added by you** and exported with the source **Engineer**. They can be deleted; detections are rejected instead.
- **Tag hints:** each letter code is spelled out from a built-in ISA-style dictionary (PAHH: pressure alarm high-high). **Check tag** marks an unknown letter code or unusual tag format. **Conflict** marks a symbol that overlapping areas read as two different tags. The register header shows how many there are; **next ›** jumps to each one, where **Keep** picks the right reading and rejects the other in one undoable step. Hovering the symbol shows both readings.

## Export to Excel

**Export Excel…** opens a dialog that shows how many instrument IDs and occurrences will be exported as you choose:

- **Rows:** approved, pending and rejected. The default is everything except rejected; pending rows are flagged.
- **Sheets** of a multi-sheet drawing.
- **Workbook:** the **Instruments** list (one row per ID with its description, occurrence, marked and unlocated counts, sheets, review counts, source and any tag check) is always included. **Occurrences** lists every location, optionally with **box coordinates** and **symbol images** cropped from the drawing as evidence. **Summary** gives totals by type, status and source, and the analysis coverage.

Your choices are remembered for the next export; the file name starts from the drawing name each time.

## History

The start screen and the **Recent** menu list earlier drawings with their review progress and analysis status. Uploading a file with the same contents as an earlier upload, detected by SHA-256, offers to open the earlier results or upload it again as a separate copy. Removing a drawing from history deletes its files, review and runs from this computer.

## Run tests

Run `backend/.venv/Scripts/python.exe -m unittest discover -s backend/tests -t backend` from the repository root. The tests fake the gateway and use no API credits. They cover reply parsing, skipped blank areas, retries, failed-area reruns, pause and cancellation, request caps, budget checks, sharp view rendering, local history, duplicate uploads and saved reviews.

## Measure accuracy

`backend/benchmark/reference-assessment.json` holds 74 hand-checked instrument locations on the assessment drawing. Save a run's JSON (`GET /api/drawings/{id}/analysis/{run_id}`) and run `python -m benchmark.score run.json` from `backend/` to get recall, precision, misses, misreads and false positives. The current prompt scores recall 0.986 and precision 0.973 (Phase 1 prompt: 0.919 and 0.944).

## Review and export offline

Upload the original assessment `P&ID.pdf` and click **Load offline example**. The example uses manually entered tags and boxes from Regions 12 and 13. Eight detections merge into five review rows. These rows are labeled **Offline example** in the workspace and **Manual demo fixture** in Excel.

Click a tag to see its location. Edit a tag to correct it, approve a row to mark it checked, or reject it to leave it out of the export. Review edits are saved to the local history as you work. The open drawing is kept in the URL, so a refresh reopens it with its review and latest analysis.

The app merges detections when the normalized tag and sheet match and the boxes overlap sufficiently, whichever source found them. It keeps separate rows for the same tag at different locations.
