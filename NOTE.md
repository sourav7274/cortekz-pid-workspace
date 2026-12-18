# Cortekz P&ID workspace

This is a web app that turns a P&ID into an instrument list an engineer can trust. You upload a PDF, PNG or JPEG, Claude reads the drawing, the engineer checks the result against the drawing in the browser, and the approved list is exported to Excel.

## How it works

```mermaid
flowchart LR
    A[Upload P&ID] --> B[Split into<br/>overlapping areas]
    B --> C[Claude reads<br/>each area]
    C --> D[Join into<br/>one list]
    D --> E[Engineer reviews<br/>on the drawing]
    E --> F[Export to Excel]
```

Claude returns instruments, tagged valves, pipe line numbers, equipment and nozzles, each with its position. The areas overlap so that a symbol cut at one edge is normally whole in the next. A symbol seen in two areas is counted once.

Every row is linked to its place on the drawing, so the engineer can check each one:

```mermaid
flowchart LR
    R[Row in the list] <--> S[Symbol on<br/>the drawing]
    S --> Q{Correct?}
    Q -->|Yes| Y[Approve]
    Q -->|Wrong details| W[Edit, then approve]
    Q -->|Not an instrument| X[Reject]
```

Missed symbols can be marked by hand, every step can be undone, and work is saved automatically. The app points to tags read in two ways, tags that look cut short and symbols too blurred to read. Separate checks, using plain rules and no AI, look for likely mistakes such as a controller without a valve.

On the assessment drawing the app finds all 74 instrument locations and all 17 pipe line numbers. A run takes about one minute and costs about 50 cents.

## What I had to learn, and where

I learned what the symbols, tag letters and line numbers on a P&ID mean from summaries of the ISA-5.1 standard and from the drawing's own tables and notes. I learned where the model goes wrong by running it on the assessment drawing and on scanned P&IDs from other plants, and comparing the results with the drawings.

## Output I would not trust

Blurry scans need a full manual check. Tags can be missed, and digits can be wrong. The app warns about a poor scan and shows the symbols it could not read.

A tag cut at the edge of an area can sometimes appear as an extra, shorter row. The app flags most of these.

The "connected to" column is reliable when it comes from the nozzle table. When it is read from a nearby pipe, it can be the wrong pipe.

Valves without a tag, and instrument bubbles without a number, are not listed. The equipment list has had the least testing. The checks are questions for the engineer, not conclusions.

The app was tuned on the assessment drawing, so expect lower accuracy on a new one. Every row should be reviewed before it is used.
