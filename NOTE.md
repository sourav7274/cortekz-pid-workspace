# Cortekz P&ID workspace: one-page note

## How it works

1. **Upload.** PyMuPDF renders each PDF page (or image) and splits the sheet into overlapping 1400 px tiles. The overlap is at least 360 px, so a symbol or a long line number cut by one tile edge is whole in the next. Blank tiles are skipped. The assessment sheet gives 35 tiles.
2. **Read.** Each tile goes to `claude-sonnet-5-5` through the gateway, three requests at a time. A structured-output JSON schema fixes the reply shape. The prompt says what counts as an instrument on a P&ID: ISA bubbles, interlock diamonds (`I-<loop>`), and tagged valves such as SDV, LV and PSV. It also says what does not count: nozzle tables, notes, the title block, line numbers and equipment codes. Each result is a tag plus a box in tile coordinates, mapped back onto the sheet. Failed tiles are retried, then marked on the sheet for a re-run. Runs can be paused or stopped and are saved as tiles finish.
3. **Merge.** Detections of the same tag from overlapping tiles are merged into one location when their boxes overlap. The register groups locations under one tag ID. Two different tags read on the same symbol are flagged as a **Conflict** for the engineer to resolve.
4. **Review.** Every row has a box on the drawing. Clicking a row zooms to the symbol at full resolution, and clicking a symbol selects its row, so each row can be checked in seconds. The engineer can approve, reject, edit the tag, or mark a missing symbol by dragging a box. Every change can be undone, and the review autosaves to local SQLite.
5. **Point at the doubt.** Symbols in overlapping areas are read twice, so the app shows "Seen 2 of 2" or "1 of 2". **Needs a look** lists only conflicts, odd tags and single reads. **Checks** compares the list with itself and with the nozzle table to find likely drawing mistakes, using plain rules based on ISA-5.1 and loop logic.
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

## Results

| | First prompt | Current prompt (two runs) |
|---|---|---|
| Assessment drawing, recall | 68 of 74 | 74 of 74, both runs |
| Assessment drawing, precision | 0.944 | 1.0 and 0.987 |
| Two other realistic P&IDs, instruments located | not run | 21 of 22 and 39 of 39 |

The other P&IDs (OPEN100, image only) are scored by location; I read their tags by eye. One full run takes about 30-60 seconds with six parallel requests, longer with the default three, and costs about $0.20-0.35. Total spend so far is about $4.70 of $20.

## Output I would not trust

- **Untagged valves are not listed.** Isolation, check, vent/drain and locked-open or locked-closed valves have no tag. Only tagged valves (SDV, LV, PSV and so on) are in the list.
- **Interlock diamonds are the weakest symbol.** A signal line is often drawn over the "I", so only the number shows. The app adds the "I" from the shape. One of two runs still read an SY symbol as I-30112; the app flagged it as a Conflict because an overlapping area disagreed. A symbol only one area can see gets no such second opinion.
- **"Connected to" is the weakest column.** Nozzles taken from the nozzle list are solid. A line number beside a valve can be the wrong pipe where lines cross, and is often left blank.
- **Drawing checks are questions, not verdicts.** They compare symbols on this sheet only. On the assessment drawing they point out that BDV-30104 has no solenoid relay while the other three shutdown valves do. That may be deliberate.
- **The prompt was tuned on the assessment drawing**, and its 74-location reference started from the model's own detections, corrected by hand. Something we both missed would not be counted.
- **Boxes are approximate.** They are good enough to find the symbol, not to measure it.
- **Descriptions are generic.** They come from ISA-5.1, not the project's legend, so a company-specific letter code may be described wrongly or flagged as Check tag.
- **Tags printed only in tables or notes are excluded on purpose.** An instrument that appears only in the nozzle list will not be in the register.
