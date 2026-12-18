# Cortekz Drawing Workspace

Upload a P&ID and let Claude list its tagged instruments and valves, pipe lines and equipment. Check each row against the drawing, correct or reject what's wrong, see likely drawing mistakes, and export the lists to Excel.

How it works and what not to trust: see [NOTE.md](NOTE.md).

## Quick start

Run these from the repository root. The app opens at http://127.0.0.1:8000. Press Ctrl+C to stop it.

### 1. First time: set up and run

Checks for Python and Node.js, creates `backend/.venv`, installs the Python and npm packages, builds the frontend, creates `backend/.env` from `backend/.env.example` if it is missing, then starts the app. Add the gateway key to `backend/.env` (see below) to enable analysis.

```powershell
# Windows (cmd or PowerShell)
.\setup.cmd
```

```bash
# macOS, Linux or Git Bash
./setup.sh
```

**Needs:** 64-bit Python 3.11–3.14 (3.12 is tested) and Node.js 22.12 or newer.

Running it again is safe: steps that are already done are skipped. Use it again after pulling changes, so new packages are installed and the frontend is rebuilt.

### 2. After setup: run only

Starts the app straight away, without checking or installing anything.

```powershell
# Windows (also opens the browser)
.\run.cmd
```

```bash
# macOS, Linux or Git Bash
./run.sh
```

### 3. Or with Docker

Needs only Docker; no Python or Node.js. Builds everything into one image and starts it.

```bash
docker compose up --build
```

Then open http://localhost:8000. Drawings and reviews are kept in the `drawings` volume. `docker compose down -v` deletes them.

### Options

|                          | Set up and run                                         | Run only                              |
| ------------------------ | ------------------------------------------------------ | ------------------------------------- |
| Another port             | `.\setup.cmd -Port 8010`, `./setup.sh --port 8010` | `.\run.cmd 8010`, `./run.sh 8010` |
| Don't open the browser   | `-NoBrowser`, `--no-browser`                       |                                       |
| Set up only, don't start | `-Check`, `--check`                                |                                       |

If the app is already running on the port, `setup` opens it and exits.

### Add the gateway key

Setup creates `backend/.env` from `backend/.env.example` if it is missing. Upload, review and export work without a key. For analysis, add the values from the assessment email to `backend/.env`:

```ini
ANTHROPIC_BASE_URL=https://...        # without /v1/messages
ANTHROPIC_API_KEY=...
ANTHROPIC_MODEL=claude-sonnet-5-5
```

Restart the app after changing the file (Docker: run `docker compose up --build` again; it reads `backend/.env` if it exists). The key stays on the server. `backend/.env` is Git-ignored and is never sent to the browser.

### Manual setup

For when you prefer to run each step yourself. Windows paths are shown; on macOS and Linux use `backend/.venv/bin/python` and `npm`.

```powershell
py -3.12 -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
backend/.venv/Scripts/python.exe -m uvicorn backend.app.main:app
```

While developing, append `--reload` to the last command, and run `npm.cmd --prefix frontend run dev` in a second terminal. Vite proxies API requests to port 8000. Restart the server after backend changes. A stale server can answer new routes with HTTP 405.

## Layout

- `setup.cmd`, `setup.ps1`, `setup.sh`: set up and run. `run.cmd`, `run.sh`: run only.
- `NOTE.md`: the one-page note (how it works, what was learned, what not to trust).
- `frontend/` contains React, TypeScript, Vite and Tailwind CSS.
- `backend/app/` contains the FastAPI routes and PyMuPDF processing.
- `backend/data/` stores uploaded files, previews and `cortekz.db`, the SQLite history of drawings, reviews and analysis runs. It is Git-ignored. Set `CORTEKZ_DATA` to use another folder.
- `stress-tests/` is the optional local PID2Graph sample folder. It is Git-ignored. See [PID2Graph](https://zenodo.org/records/14803338) for the source dataset.

## Try a drawing

Upload the assessment PDF or a PDF, PNG or JPEG of up to 20 MB. PDF uploads support up to 10 pages. The API returns normalized coordinates as `[left, top, right, bottom]` measured from the top-left of the displayed sheet. Use `/docs` for the API contract.

## Analyze a drawing

Add the gateway key first (see [Add the gateway key](#add-the-gateway-key)). Use the model ID from the email if it differs from the example.

Click **Analyze drawing** after uploading. The app checks all sheets, skips completely white areas, and adds detections to the review list as requests finish. Select a tag to verify its source. Partial runs preserve usable results and offer a retry for failed and unprocessed areas. Stop pauses the run while you confirm; confirming ends it at once and ignores requests already sent.

Analysis diagnostics show completed request token usage and gateway spending when available. Set `CORTEKZ_ANALYSIS_WORKERS` and `CORTEKZ_ANALYSIS_MAX_REQUESTS` to adjust concurrency and the per-run request cap. The gateway enforces the actual monetary budget. Run the backend with one server worker. Runs are saved to the local history as areas finish. A run that was active when the server stopped is marked partial, and its unfinished areas can be retried.

## Correct the results

- **Mark a missing instrument:** press **A** (or the mark tool), drag a box around the symbol and type its tag. An existing tag gains a location without becoming a second ID; a new tag creates an instrument under its prefix. The tool stays on so several symbols can be marked in a row, and offers the last tag. Space + drag pans; Esc finishes.
- **Add location:** in a tag's row, starts marking with that tag.
- **Add instrument:** adds a tag without a location. It's flagged **Unlocated** in the register and the workbook until you use **Mark on drawing** in its row.
- **Undo:** every review action can be undone with the Undo button, the notification's Undo, or Ctrl+Z (redo: Ctrl+Shift+Z or Ctrl+Y). **Undo all** reverts every change after a warning; Redo brings them back one at a time. The history is saved with the review.
- Rows you add are labelled **Added by you** and exported with the source **Engineer**. They can be deleted; detections are rejected instead.
- **Tag hints:** each letter code is spelled out from a built-in ISA-style dictionary (PAHH: pressure alarm high-high). **Check tag** marks an unknown letter code or unusual tag format. **Conflict** marks a symbol that overlapping areas read as two different tags. The register header shows how many there are; **next ›** jumps to each one, where **Keep** picks the right reading and rejects the other in one undoable step. Hovering the symbol shows both readings.
- **Details:** each instrument shows its loop, where it is mounted (read from the symbol shape), what it is connected to (from the nozzle list when it names the instrument, otherwise followed along the line) and notes such as FC/FO or a set point. **Edit** corrects them.
- **Pending, then approved:** only pending rows can be edited, and they stay pending until you approve them. An approved row is locked: to change it, reject it, restore it (it becomes pending), edit it and approve it again.
- **Seen 2 of 2 / Seen 1 of 2:** symbols where analysis areas overlap are read twice. Two matching reads are a second opinion; one of two is a reason to look.
- **Only in a table:** a tag printed in the nozzle list is not a symbol, so the app labels that place **In a table** and leaves it out of the counts, the checks and the export. Open a tag's locations to set this yourself (▤), or to count the place as a symbol again (↺). Rejected locations are not counted either.
- **Needs a look** shows only the doubtful rows: conflicts, unusual or cut-short tags, and symbols one area missed.

## Pipe lines and equipment

The same analysis fills two more lists, each with its own tab next to **Instruments**:

- **Lines:** one row per pipe line number, split into size, fluid, area, number and spec. The split is done by plain rules in `frontend/src/lines.ts`, so it follows your edits; you can also correct a single part.
- **Equipment:** one row per tag, with its description and nozzles. Sizes and services come from the nozzle list when the drawing has one.

Both work like the instrument list: click a row to see its places, then approve, edit, reject or restore it. The highlights, the mark tool and **+ Add** follow the open tab. A drawing analyzed before these lists existed needs **Analyze again**; reviewed rows are kept.

## Drawing checks

The **Checks** view lists likely mistakes. Click one to see the place; **Dismiss** is saved with the review. They are plain rules in `frontend/src/checks.ts` and use no API credits:

- Symbols too blurred to read. Claude lists them instead of guessing, and five or more bring up a **Poor scan** warning: tags that were read may then have wrong digits too, so check each one against the drawing.
- An instrument named in the nozzle list but not found on the drawing, or drawn at a different nozzle. If you rejected it yourself, the check says so.
- Alarms, switches or controllers without a transmitter in their loop, controllers without a valve, interlocks without a trigger.
- A shutdown or blowdown valve missing a part its siblings have, or with an unexpected fail position.
- Tags that look cut short, one symbol boxed twice, repeated tags, and numbers or set points still marked XXX or TBA.

A finding is a question for the engineer, not proof of an error.

## Export to Excel

**Export Excel…** opens a dialog that shows how many instrument IDs and occurrences will be exported as you choose:

- **Rows:** approved, pending and rejected. The default is everything except rejected; pending rows are flagged.
- **Sheets** of a multi-sheet drawing.
- **Lists:** **Lines** and **Equipment** sheets, one row per pipe or item, with where to find each on the drawing.
- **Workbook:** the **Instruments** list (one row per ID with its loop, description, mounting, connection, notes, occurrence, marked and unlocated counts, sheets, review counts, source and any tag check) is always included. **Occurrences** lists every location, optionally with **box coordinates** and **symbol images** cropped from the drawing as evidence. **Drawing checks** lists the findings, with dismissed ones marked. **Summary** gives totals by type, status and source, and the analysis coverage.

Your choices are remembered for the next export; the file name starts from the drawing name each time. The file type is fixed to Excel (`.xlsx`) for now.

## History

The start screen and the **Recent** menu list earlier drawings with their review progress and analysis status. Uploading a file with the same contents as an earlier upload, detected by SHA-256, offers to open the earlier results or upload it again as a separate copy. Removing a drawing from history deletes its files, review and runs from this computer.

## Run tests

Run `backend/.venv/Scripts/python.exe -m unittest discover -s backend/tests -t backend` from the repository root. The tests fake the gateway and use no API credits. They cover reply parsing, skipped blank areas, retries, failed-area reruns, pause and cancellation, request caps, budget checks, sharp view rendering, local history, duplicate uploads and saved reviews.

## Measure accuracy

`backend/benchmark/reference-assessment.json` holds 74 hand-checked instrument locations on the assessment drawing. Save a run's JSON (`GET /api/drawings/{id}/analysis/{run_id}`) and run `python -m benchmark.score run.json` from `backend/` to get recall, precision, misses, misreads and false positives. Two runs of the current prompt found all 74 (recall 1.0, precision 1.0 and 0.987). The first prompt scored 0.919 and 0.944.

## Review and export offline

Upload the original assessment `P&ID.pdf` and click **Load offline example**. The example uses five tags and boxes entered by hand, so it needs no key. These rows are labeled **Offline example** in the workspace and **Manual demo fixture** in Excel.

Click a tag to see its location. Edit a pending tag to correct it, approve a row to mark it checked and lock it, or reject it to leave it out of the export. Review edits are saved to the local history as you work. The open drawing is kept in the URL, so a refresh reopens it with its review and latest analysis.

The app merges detections when the normalized tag and sheet match and the boxes overlap sufficiently, whichever source found them. It keeps separate rows for the same tag at different locations.
