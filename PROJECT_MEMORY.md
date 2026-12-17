# Cortekz product decisions

Discussion notes, 17 December 2026. These are plans unless marked implemented.

## Workflow

- Use the available screen for the drawing, with floating tools and a resizable review drawer. Keep independent zoom and add a magnifier. Preserve the original PDF.
- Validate uploads locally. Start whole-drawing processing only on **Analyze**. Keep numbered crops internal to preprocessing and diagnostics.
- Show a detection overview with category colors, visibility filters and an independent hover toggle enabled by default. Support selection in both directions between rows and drawing locations.
- Use a single expandable table by type, instrument ID and location. Show occurrence counts and let users highlight all matches for an ID. Search instrument IDs only. Keep distinct tags, drawing occurrences and physical quantities separate.
- Switch coloring between instrument type and review status. Save the local tag-prefix dictionary for after initial trials. Respect project-specific legends and flag unknown types.
- Process one document at a time. Use SQLite for local history and show recent drawings. Detect identical uploads by content hash. Offer to reopen existing results, cancel, or analyze anyway. Preserve earlier work.
- After bounded retries, mark failed areas on the sheet, show partial coverage and offer retry failed areas or rerun all.
- Support individual undo via button and keyboard. Undo all requires an explicit button and warning confirmation.
- Allow manual entries without coordinates and flag them as unlocated in the UI and workbook.
- Provide an Excel export dialog with sheet and evidence options. Allow a choice of records, defaulting to all except rejected. Keep identifier and count information prominent.

## Manual corrections in priority order

1. Case A. Add a missing location to an existing instrument by marking it on the drawing. Recompute occurrences without duplicating a unique tag.
2. Case B. Create a missing instrument, including a new type if needed. Support marking multiple instances and entering distinct tags.
3. Case C. Defer **Find similar symbols** until A and B work. Require engineer review before adding suggestions. Test thoroughly on unseen sheets, dense areas, scans, varied scales and rotations, visually similar symbols with different tags, and tile boundaries. Measure misses, false matches and duplicates separately from tag-reading errors. Compare shape or template matching, OCR and targeted vision as experiments.

## Current baseline

The app already stores normalized sheet boxes in review rows, highlights selected rows, merges overlapping same-tag detections, and exports XLSX. The offline fixture uses hand-checked boxes. Live gateway accuracy and cost, persistence across refresh, full-sheet orchestration and the planned workspace interactions still need work.
