# Cortekz product decisions

Discussion notes, 17 December 2026. These are plans unless marked implemented.

## Workflow

- Use the available screen for the drawing, with floating tools and a resizable review drawer. Keep independent zoom and add a magnifier. Preserve the original PDF.
- Validate uploads locally. Start whole-drawing processing only on **Analyze**. Keep numbered crops internal to preprocessing and diagnostics.
- Show a detection overview with category colors, visibility filters and an independent hover toggle enabled by default. Support selection in both directions between rows and drawing locations.
- Use a single expandable table by type, instrument ID and location. Show occurrence counts and let users highlight all matches for an ID. Search instrument IDs only. Keep distinct tags, drawing occurrences and physical quantities separate.
- Switch coloring between instrument type and review status. Save the local tag-prefix dictionary for after initial trials. Respect project-specific legends and flag unknown types. **Dictionary implemented in Phase 6** (`backend/app/tags.py`, mirrored in `frontend/src/tags.ts`: ISA-style letter codes read as plain English, unusual or unknown codes flagged **Check tag**). Project-specific legend parsing is still open.
- Process one document at a time. Use SQLite for local history and show recent drawings. Detect identical uploads by content hash. Offer to reopen existing results, cancel, or analyze anyway. Preserve earlier work. **Implemented in Phase 2** (`backend/app/store.py`; review autosaves, the open drawing is in the URL hash; legacy upload folders join history when reopened; mocked UI test runs use a temporary `CORTEKZ_DATA`).
- After bounded retries, mark failed areas on the sheet, show partial coverage and offer retry failed areas or rerun all.
- Support individual undo via button and keyboard. Undo all requires an explicit button and warning confirmation. **Implemented in Phase 4** (row-level change patches in `review.ts`, so undo never removes detections that arrived later; stacks saved with the review, max 200).
- Allow manual entries without coordinates and flag them as unlocated in the UI and workbook. **Implemented in Phase 4.**
- Provide an Excel export dialog with sheet and evidence options. Allow a choice of records, defaulting to all except rejected. Keep identifier and count information prominent. **Implemented in Phase 5** (`backend/app/workbook.py`; symbol images embedded without Pillow via a small openpyxl `Image` subclass, capped at 600 per export).

- No wasted side space and no unnecessary page scrolling: the workspace fills the viewport; only panels scroll internally.
- Browser tab title reflects analysis state while the user is in another tab, e.g. `(42%) Analyzing`, `(1) Error`, `Analysis complete`.
- Cancel analysis asks for confirmation in a dialog before stopping.
- Do not commit or push. Build and test each phase, report what to check; the user tests, pushes and says when to continue.

## Manual corrections in priority order

1. Case A (**implemented in Phase 4**). Add a missing location to an existing instrument by marking it on the drawing. Recompute occurrences without duplicating a unique tag.
2. Case B (**implemented in Phase 4**; type comes from the tag prefix, a custom type list waits for the tag dictionary). Create a missing instrument, including a new type if needed. Support marking multiple instances and entering distinct tags.
3. Case C. Defer **Find similar symbols** until A and B work. Require engineer review before adding suggestions. Test thoroughly on unseen sheets, dense areas, scans, varied scales and rotations, visually similar symbols with different tags, and tile boundaries. Measure misses, false matches and duplicates separately from tag-reading errors. Compare shape or template matching, OCR and targeted vision as experiments.

## Current baseline

The app already stores normalized sheet boxes in review rows, highlights selected rows, merges overlapping same-tag detections, and exports XLSX. The offline fixture uses hand-checked boxes. Live gateway accuracy and cost, persistence across refresh, full-sheet orchestration and the planned workspace interactions still need work.

## Phase 1 benchmark (17 December 2026, assessment drawing, claude-sonnet-5-5)

- First live full run: 10 of 35 areas failed because Claude sometimes wrote prose before the JSON. Fixed with structured outputs (`output_config.format` JSON schema; forced `tool_choice` is rejected on Sonnet 5.5), a tolerant parser, per-entry validation and retryable parse failures.
- After the fix: 35 of 35 areas completed, 0 failures, 0 dropped entries, 170 s with 3 workers, 89,614 input / 4,265 output tokens, gateway spend change $0.22. 65 unique tags.
- Visual check: every circular instrument bubble boxed correctly. Misses: about 5 of 13 interlock diamonds (`I-<loop>`), one read as a bare `30102`; tagged valves SDV-30101 and SDV-30112 (SDV-30122, LV-30111, LV-30121 caught).
- False positives: tag references in the nozzle table text (3 of 10 rows this run). These inflate occurrence counts.
- Phase 6 inputs: tell the prompt to ignore tags in tables, notes and legends; define interlocks and tagged valves as in scope; filter bare-number tags. Re-run the full benchmark after each prompt change (~$0.22).
- Valves for later (user, 17 December 2026; note only, not built yet): the detector finds the bubble instruments well; untagged/tagged valve symbols on the lines (control valves, PSV, SDV, manual valves) are mostly missed. Add valve coverage in a later phase for better marks.
- Nozzle-table false positives (PIT-30101, PIT-30102, PG-30105 read from the nozzle list at about x=0.08, y=0.92) show up as a genuine second "location"; Phase 6 prompt fix should remove them. Reviews that still hold such rows are handled by `in_table` on the row: set automatically when a box sits on a read table entry with the same tag (`markTableRows`), switchable by the engineer, and left out of counts, checks, history totals and the export.

## Phase 6 benchmark (17 December 2026, assessment drawing, claude-sonnet-5-5)

- Reference list: `backend/benchmark/reference-assessment.json`, 74 hand-checked instrument locations (Phase 1 detections minus the nozzle-table rows and the bare `30102`, plus the six misses found by eye). Score a saved run with `python -m benchmark.score <run.json>` from `backend/`.
- Baseline (Phase 1 prompt): 68 of 74 matched, recall 0.919, precision 0.944; 6 missed (4 interlock diamonds, SDV-30101, SDV-30112), 3 nozzle-table false positives, 1 bare number.
- Phase 6 prompt (symbol types spelled out, tables/notes/legends/title block excluded, interlock and tagged valves in scope, generic examples so the drawing isn't leaked into the prompt) plus a bare-number filter on replies: 73 of 74 matched, recall 0.986, precision 0.973, 0 false positives, 35/35 areas, 174 s, 101,654 input / 4,024 output tokens (about $0.24).
- Remaining error: one area read the two I-30112 diamonds next to LSHH/LSLL-30112 as LSHH-30112 and LSLL-30112 while the overlapping area read them correctly. The register now flags such pairs as **Conflict** / "Also read as" so the engineer rejects the wrong reading.
- Same-tag boxes now also merge when one sits mostly inside the other (one area boxed only the valve label, another the whole valve): fixed a duplicate LV-30121 location.
- Lesson: the reply filter must not live on the shared `Instrument` model; `ReviewRow` inherits it, and saved reviews with odd tags would fail to save.
- Conflict workflow (user request, 17 December 2026): header "N conflicts · next ›" steps through disputed locations; **Keep <tag>** rejects the other reading (one undo step). Known gap: a misread with no second reading (LSLL-30112 read on the I-30112 diamond beside the real LSLL) is not a conflict and stays a silent duplicate location.
- Deep-zoom memory and "boxes painted solid" glitch (user report): boxes were an SVG inside the CSS-scaled sheet, so Chrome rasterized a layer tens of thousands of pixels wide. Boxes now draw in a viewport-sized SVG; focus zoom is animated in JS (rAF) so both layers move together; the 6000 px detail render is loaded only for the magnifier. Headless measurement at 1000% zoom: about 870 MB → 600 MB for the tab, flat while hovering.
- Trails of highlight boxes while moving (user report): two rows shared an id, because ids ended in the row count, which shrinks when a second analysis replaces pending rows. React then left stale boxes behind, and one click changed both rows. Ids are now random; `repairIds` in `review.ts` fixes saved reviews and their undo history on open.


## Deliverables (started 17 December 2026)

- One command: `setup.cmd` (wraps `setup.ps1` with ExecutionPolicy Bypass) and `setup.sh`. They find 64-bit Python 3.11–3.14 (skipping the WindowsApps stub and 32-bit installs), create the venv, and install packages only when the lockfile hash changes. The stamps are shared by both scripts (lowercase SHA-256 in `.venv/.requirements.sha256` and `node_modules/.package-lock.sha256`). They rebuild dist when sources are newer, create `.env` from the example, check the port, start uvicorn, wait for health and open the browser. `run.cmd` / `run.sh` start without checks.
- Verified from a clean `git clone` on Windows (setup.cmd, setup.sh in Git Bash, run.cmd, run.sh) and with `docker compose up --build` (no `.env` needed to boot). Not run on real macOS/Linux.
- `NOTE.md` is the one-page note. Update its results table and "would not trust" list as phases land (other drawings, line/equipment/valve lists).
- Recording: the user records it later.

## Phase 7: details, agreement, drawing checks (18 December 2026)

- One request per area now returns symbol shape, connected_to and note per instrument, plus `table_entries` (nozzle list rows that name an instrument). Input about 135,600 tokens, output about 7,500, $0.21-0.34 per assessment run.
- Assessment drawing: 74 of 74 in two runs. OPEN100 sheets: 21-22 of 22 and 39 of 39. Old prompt on synthetic sheets: all valves, 21 of 33 and 26 of 29 "instruments"; most misses on pid269 are STA boxes without a number. pid227 and open6 are still unseen; keep them for the final check.
- Lesson: the I-30112 misses were not the model's fault alone. A signal line is drawn exactly over the "I". Telling the prompt so, and adding "I-" in code when the shape is a plain diamond, fixed it.
- `circle_line` is unreliable when a signal line crosses a bubble, so T/E/G/valve and position codes always count as field-mounted unless the engineer says otherwise.
- Conflicts also use containment now, unless one area reported both boxes (then it saw two symbols).
- Placeholders such as FCV-XXX are kept. Checks live only in `frontend/src/checks.ts`; the export request carries them to Excel.

## Phase 8: line list and equipment list (18 December 2026)

- Same request per area: the prompt and schema also ask for `lines`, `equipment` and `nozzles`. No separate pass; about $0.35 a run on the assessment sheet.
- Lines and equipment are review rows with `kind` "line" or "equipment" (absent: instrument), so undo, saving and review rules are shared. Instrument totals, checks and history leave them out.
- `frontend/src/lines.ts` splits line numbers, finds odd ones and collects nozzles; `ListPanel.tsx` shows both lists; `listChecks` in `checks.ts` adds the checks. An engineer's own split is kept in `parts`.
- The same text at the same place merges even without box overlap (thin boxes). A line number contained in a longer one at that place was cut and is dropped.
- An `I-` tag read off a diamond in a square is a cut SY tag: another reading with the same number wins (`cutInterlock`, mirrored in `benchmark/score.py`).
- Results: assessment sheet 17 of 17 line numbers and 24 places, compared by eye by Claude, with TBA-VF-20-30122's spec read as "B" in both runs (flagged); 22 nozzles; instruments still 74 of 74 twice. Synthetic sheet pid269: 30 of 30 line numbers.
- The 14" oil outlet (N4) on the assessment drawing has no line number printed.

## Real scans: wider overlap and poor-scan warning (18 December 2026)

- Areas are now spread evenly with at least 360 px overlap (was 180 plus a thin leftover strip). The assessment sheet still has 35 areas; an A3 scan has 15 (was 12). Drawings uploaded earlier keep their stored areas; upload again to use the new ones.
- The prompt and schema also ask for `unreadable`: boxes of symbols whose tag can't be read. `unreadablePlaces` (review.ts) drops those another area read or the engineer marked; the rest are a Checks group. Five or more (`POOR_SCAN`) show the Poor scan warning.
- One run each: assessment 74 of 74, precision 1.0, 17 line numbers (one read "BA" for "TBA", flagged by the checks), 0 unreadable. Clean scan (PID.pdf p18): 30 of 30 tags and 6 of 6 line numbers (was 3 of 6), 0 unreadable. Blurry scan (p24): about 58 of 98 tags (was 48 and 39, by-eye key), more wrong tags (17, was 4 to 6), 22 unreadable places, warning shown.
- More zoom does not help a blurry scan: digits were misread (6812 as 9812) and correct tags fell to 29. Keep the 4x cap.
- Known gap: bubbles without numbers give an empty list. Fixed: a run that finishes while no tab is open is now added to the register on reopening (`takeNew` in App.tsx, by area, so reviewed rows are kept).
