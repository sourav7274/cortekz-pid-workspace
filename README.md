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
- `backend/data/` stores uploaded files and previews during local runs. It is Git-ignored.
- `stress-tests/` is the optional local PID2Graph sample folder. It is Git-ignored. See [PID2Graph](https://zenodo.org/records/14803338) for the source dataset.

## Try a drawing

Upload the assessment PDF or a PDF, PNG or JPEG of up to 20 MB. PDF uploads support up to 10 pages. The API returns normalized coordinates as `[left, top, right, bottom]` measured from the top-left of the displayed sheet. Use `/docs` for the API contract.

## Analyze a drawing

Copy `backend/.env.example` to `backend/.env` and enter the gateway base URL and key from the assessment email. Leave off `/v1/messages` from the URL. Use the model ID from the email if it differs from the example. Restart FastAPI or recreate the Compose service after changing the file. The key is loaded on the server and `backend/.env` is Git-ignored.

Click **Analyze drawing** after uploading. The app checks all sheets, skips completely white areas, and adds detections to the review list as requests finish. Select a tag to verify its source. Partial runs preserve usable results and offer a retry for failed and unprocessed areas. Cancel stops new requests and lets requests already sent finish.

Analysis diagnostics show completed request token usage and gateway spending when available. Set `CORTEKZ_ANALYSIS_WORKERS` and `CORTEKZ_ANALYSIS_MAX_REQUESTS` to adjust concurrency and the per-run request cap. The gateway enforces the actual monetary budget. Run the backend with one server worker. Analysis state is currently in memory and review state lives in the browser session.

## Run tests

Run `backend/.venv/Scripts/python.exe -m unittest discover -s backend/tests -t backend` from the repository root. The tests fake the gateway and use no API credits. They cover reply parsing, skipped blank areas, retries, failed-area reruns, cancellation, request caps and budget checks.

## Review and export offline

Upload the original assessment `P&ID.pdf` and click **Load offline example**. The example uses manually entered tags and boxes from Regions 12 and 13. Eight detections merge into five review rows. These rows are labeled **Offline example** in the workspace and **Manual demo fixture** in Excel.

Click a tag to see its location. Edit a tag to correct it, approve a row to mark it checked, or reject it to exclude it from the export. The workbook includes pending and approved rows with their status, original tag, source, and normalized sheet coordinates. Review edits remain in the current browser session, so export before refreshing.

The app merges detections when the normalized tag, sheet, and source match and the source boxes overlap sufficiently. It keeps separate rows for the same tag at different locations.
