# Cortekz P&ID workspace: one-page note

## How it works

1. **Upload.** PyMuPDF renders each PDF page (or image) and splits the sheet into overlapping 1400 px tiles. The overlap is 180 px, so a symbol cut by one tile edge is whole in the next. Blank tiles are skipped. The assessment sheet gives 35 tiles.
2. **Read.** Each tile goes to `claude-sonnet-5-5` through the gateway, three requests at a time. A structured-output JSON schema fixes the reply shape. The prompt says what counts as an instrument on a P&ID: ISA bubbles, interlock diamonds (`I-<loop>`), and tagged valves such as SDV, LV and PSV. It also says what does not count: nozzle tables, notes, the title block, line numbers and equipment codes. Each result is a tag plus a box in tile coordinates, mapped back onto the sheet. Failed tiles are retried, then marked on the sheet for a re-run. Runs can be paused or stopped and are saved as tiles finish.
3. **Merge.** Detections of the same tag from overlapping tiles are merged into one location when their boxes overlap. The register groups locations under one tag ID. Two different tags read on the same symbol are flagged as a **Conflict** for the engineer to resolve.
4. **Review.** Every row has a box on the drawing. Clicking a row zooms to the symbol at full resolution, and clicking a symbol selects its row, so each row can be checked in seconds. The engineer can approve, reject, edit the tag, or mark a missing symbol by dragging a box. Every change can be undone, and the review autosaves to local SQLite.
5. **Hints.** A built-in ISA-5.1 letter-code dictionary spells out each tag (PAHH: pressure alarm high-high). It flags codes it can't parse as **Check tag**.
6. **Export.** The Excel file has the instrument list (one row per tag), the occurrences with optional box coordinates and cropped symbol images as evidence, and a summary.

## What I had to learn, and where

- **Reading a P&ID:** instrument bubbles and what their shapes mean (field, DCS, PLC/SIS), interlock diamonds, valve symbols, and the line-number format (size–fluid–area–sequence–spec). I learned these from ISA-5.1 summaries and from the assessment drawing's own nozzle table and notes.
- **ISA-5.1 tag letters:** the first letter is the measured variable, the following letters are functions, and H/L/HH/LL are alarm levels. I encoded these in `backend/app/tags.py`.
- **What the model gets wrong:** found by running it and checking by hand, not by assuming.
  - It reads table text as instruments.
  - It drops the "I" on interlock diamonds, returning only the number.
  - It misses tags printed beside valves rather than inside a bubble.

  Each fix in the prompt was measured against a hand-checked reference list of 74 instrument locations (`backend/benchmark/`).
- **The gateway:** forced `tool_choice` is rejected, but `output_config.format` JSON schema works. Without it, about 1 in 4 tiles returned prose before the JSON.
- **Test drawings:** public P&IDs from the PID2Graph dataset (Zenodo 14803338).

## Results on the assessment drawing

| | First prompt | Current prompt |
|---|---|---|
| Recall | 0.919 | 0.986 (73 of 74) |
| Precision | 0.944 | 0.973 |
| False entries | 3 nozzle-table rows | 0 |

A full run takes about 3 minutes and costs about $0.24 per sheet. Total spend so far is under $2 of the $20 budget.

## Output I would not trust

- **Untagged valves are not listed.** Isolation, check, vent/drain and locked-open or locked-closed valves have no tag. Only tagged valves (SDV, LV, PSV and so on) are in the list.
- **Interlock diamonds are the weakest symbol.** They are small, and their tag is just "I" over a number. In the last run one tile read I-30112 as LSHH-30112 and LSLL-30112. Where two tiles disagree, the app flags a Conflict. Where only one tile read it, the misread appears as an extra location of a real tag. That kind of error is silent.
- **The benchmark is one drawing.** The 74-location reference started from the model's own detections, which I then corrected by hand. A symbol both the model and I missed would not be counted. Other drawing styles, especially scans and dense sheets, are not yet scored.
- **Boxes are approximate.** They are good enough to find the symbol, not to measure it.
- **Descriptions are generic.** They come from ISA-5.1, not the project's legend, so a company-specific letter code may be described wrongly or flagged as Check tag.
- **Tags printed only in tables or notes are excluded on purpose.** An instrument that appears only in the nozzle list will not be in the register.
