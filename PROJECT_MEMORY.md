# Cortekz product decisions

Discussion notes, 17 December 2026. These are plans unless marked implemented.

## Workflow

- Use the available screen for the drawing, with floating tools and a resizable review drawer. Keep independent zoom and add a magnifier. Preserve the original PDF.
- Validate uploads locally. Start whole-drawing processing only on **Analyze**. Keep numbered crops internal to preprocessing and diagnostics.
- Show a detection overview with category colors, visibility filters and an independent hover toggle enabled by default. Support selection in both directions between rows and drawing locations.
- Use a single expandable table by type, instrument ID and location. Show occurrence counts and let users highlight all matches for an ID. Search instrument IDs only. Keep distinct tags, drawing occurrences and physical quantities separate.
- Switch coloring between instrument type and review status. Save the local tag-prefix dictionary for after initial trials. Respect project-specific legends and flag unknown types.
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
- Nozzle-table false positives (PIT-30101, PIT-30102, PG-30105 read from the nozzle list at about x=0.08, y=0.92) show up as a genuine second "location"; Phase 6 prompt fix should remove them.
