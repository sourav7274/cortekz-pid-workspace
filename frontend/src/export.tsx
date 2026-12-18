import { useEffect, useId, useState, type ReactNode } from "react";
import { Modal } from "./AnalysisPanel";
import { normalizedTag } from "./instruments";
import type { ReviewRow } from "./review";

export type Status = ReviewRow["status"];
export type ExportOptions = {
  statuses: Status[];
  pages: number[] | null; // null: every sheet
  occurrences: boolean;
  summary: boolean;
  coordinates: boolean;
  images: boolean;
  checks: boolean;
  lines: boolean;
  equipment: boolean;
};

const DEFAULTS: ExportOptions = {
  statuses: ["approved", "pending"], pages: null, occurrences: true, summary: true, coordinates: true, images: false, checks: true, lines: true, equipment: true,
};
const STORAGE = "cortekz-export";
const STATUS_TEXT: Record<Status, { label: string; hint: string }> = {
  approved: { label: "Approved", hint: "Checked by an engineer" },
  pending: { label: "Pending", hint: "Not reviewed yet" },
  rejected: { label: "Rejected", hint: "Marked as wrong" },
};

/** Workbook choices are remembered; which sheets of this drawing to include is not. */
function remembered(): ExportOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? "null");
    if (saved && Array.isArray(saved.statuses) && saved.statuses.length) {
      return { ...DEFAULTS, ...saved, pages: null, statuses: saved.statuses.filter((status: string) => status in STATUS_TEXT) };
    }
  } catch { /* storage unavailable or invalid */ }
  return DEFAULTS;
}

/** Without the extension; the dialog shows the file type separately. */
export function exportFileName(drawingName: string) {
  const base = drawingName.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");
  return base ? `${base}-instruments` : "instruments";
}

function Check({ checked, disabled, onChange, children, hint }: {
  checked: boolean; disabled?: boolean; onChange?: (checked: boolean) => void; children: ReactNode; hint?: ReactNode;
}) {
  return (
    <label className={`flex items-start gap-2.5 rounded-md px-2 py-1.5 ${disabled ? "opacity-70" : "cursor-pointer hover:bg-canvas"}`}>
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={checked} disabled={disabled}
        onChange={(event) => onChange?.(event.target.checked)} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{children}</span>
        {hint && <span className="block text-xs text-body">{hint}</span>}
      </span>
    </label>
  );
}

export function ExportDialog({ open, rows, lines, equipment, findings, pages, drawingName, busy, onExport, onClose }: {
  open: boolean;
  rows: ReviewRow[];
  lines: ReviewRow[];
  equipment: ReviewRow[];
  findings: number;
  pages: number[];
  drawingName: string;
  busy: boolean;
  onExport: (options: ExportOptions, fileName: string) => void;
  onClose: () => void;
}) {
  const [options, setOptions] = useState(remembered);
  const [fileName, setFileName] = useState(() => exportFileName(drawingName));
  const id = useId();

  // Fresh choices each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setOptions(remembered());
    setFileName(exportFileName(drawingName));
  }, [open, drawingName]);

  const set = (change: Partial<ExportOptions>) => setOptions((current) => ({ ...current, ...change }));
  const inPages = rows.filter((row) => !options.pages || options.pages.includes(row.page));
  const counts = { approved: 0, pending: 0, rejected: 0 };
  for (const row of inPages) counts[row.status] += 1;
  const chosen = inPages.filter((row) => options.statuses.includes(row.status));
  const ids = new Set(chosen.map((row) => normalizedTag(row.tag))).size;
  const listCount = (items: ReviewRow[]) => new Set(items.filter((row) => options.statuses.includes(row.status) &&
    (!options.pages || options.pages.includes(row.page))).map((row) => normalizedTag(row.tag))).size;
  const lineCount = listCount(lines), equipmentCount = listCount(equipment);
  const something = chosen.length > 0 || (options.lines && lineCount > 0) || (options.equipment && equipmentCount > 0);
  const unlocated = chosen.filter((row) => !row.bbox).length;
  const marked = chosen.length - unlocated;
  const pendingIncluded = options.statuses.includes("pending") && counts.pending > 0;
  const base = fileName.trim().replace(/(\.xlsx)+$/i, "").trim(); // in case the extension was typed as well
  const name = `${base}.xlsx`;

  function toggleStatus(status: Status, on: boolean) {
    set({ statuses: on ? [...options.statuses, status] : options.statuses.filter((item) => item !== status) });
  }

  function togglePage(number: number, on: boolean) {
    const current = options.pages ?? pages;
    const next = on ? [...new Set([...current, number])].sort((a, b) => a - b) : current.filter((item) => item !== number);
    set({ pages: next.length === pages.length ? null : next });
  }

  return (
    <Modal open={open} labelledBy={`${id}-title`} onClose={onClose} width={760}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!something || busy || !base) return;
        try { localStorage.setItem(STORAGE, JSON.stringify({ ...options, pages: null })); } catch { /* storage unavailable */ }
        onExport(options, name);
      }}>
        <h2 id={`${id}-title`} className="text-base font-semibold">Export to Excel</h2>

        <div className="mt-3 flex items-baseline gap-4 rounded-lg border border-line bg-canvas px-4 py-3" aria-live="polite">
          <span><span className="text-2xl font-semibold tabular-nums">{ids}</span> <span className="text-sm text-body">{ids === 1 ? "instrument ID" : "instrument IDs"}</span></span>
          <span><span className="text-2xl font-semibold tabular-nums">{chosen.length}</span> <span className="text-sm text-body">{chosen.length === 1 ? "occurrence" : "occurrences"}</span></span>
          {unlocated > 0 && <span className="ml-auto text-xs text-body">{unlocated} unlocated</span>}
        </div>

        <fieldset className="mt-4">
          <legend className="mb-1 text-xs font-medium text-body">Include rows that are</legend>
          <div className="grid grid-cols-3 gap-1">
            {(["approved", "pending", "rejected"] as const).map((status) => (
              <Check key={status} checked={options.statuses.includes(status)} onChange={(on) => toggleStatus(status, on)}
                disabled={options.statuses.length === 1 && options.statuses.includes(status)}
                hint={`${counts[status]} · ${STATUS_TEXT[status].hint}`}>
                {STATUS_TEXT[status].label}
              </Check>
            ))}
          </div>
          {pendingIncluded && (
            <p className="mt-1 px-2 text-xs text-amber-700 dark:text-amber-300">{counts.pending} {counts.pending === 1 ? "occurrence is" : "occurrences are"} not reviewed yet. They're marked Pending in the workbook.</p>
          )}
        </fieldset>

        {pages.length > 1 && (
          <fieldset className="mt-3">
            <legend className="mb-1 text-xs font-medium text-body">Sheets</legend>
            <div className="flex flex-wrap gap-1">
              {pages.map((number) => {
                const on = !options.pages || options.pages.includes(number);
                const only = (options.pages?.length ?? pages.length) === 1 && on;
                return (
                  <Check key={number} checked={on} disabled={only} onChange={(value) => togglePage(number, value)}>Sheet {number}</Check>
                );
              })}
            </div>
          </fieldset>
        )}

        <fieldset className="mt-3">
          <legend className="mb-1 text-xs font-medium text-body">Workbook</legend>
          <Check checked disabled hint="One row per ID: loop, mounting, connection, notes, count and review status">Instrument list</Check>
          <Check checked={options.occurrences} onChange={(on) => set({ occurrences: on })} hint="One row per location on the drawing">Occurrences</Check>
          <div className={`ml-7 ${options.occurrences ? "" : "pointer-events-none opacity-50"}`} aria-disabled={!options.occurrences}>
            <Check checked={options.coordinates && options.occurrences} disabled={!options.occurrences} onChange={(on) => set({ coordinates: on })}
              hint="Normalized left, top, right and bottom of each box">Box coordinates</Check>
            <Check checked={options.images && options.occurrences} disabled={!options.occurrences || marked === 0} onChange={(on) => set({ images: on })}
              hint={`A picture of each marked symbol as evidence${marked ? ` · ${marked} ${marked === 1 ? "image" : "images"}, larger file` : ""}`}>Symbol images</Check>
          </div>
          <Check checked={options.lines && lineCount > 0} disabled={!lineCount} onChange={(on) => set({ lines: on })}
            hint={lineCount ? `${lineCount} ${lineCount === 1 ? "line" : "lines"}: size, fluid, area, number, spec and where each is printed` : "No pipe lines match these choices"}>Line list</Check>
          <Check checked={options.equipment && equipmentCount > 0} disabled={!equipmentCount} onChange={(on) => set({ equipment: on })}
            hint={equipmentCount ? `${equipmentCount} ${equipmentCount === 1 ? "item" : "items"}: description, nozzles and where each is drawn` : "No equipment matches these choices"}>Equipment list</Check>
          <Check checked={options.checks && findings > 0} disabled={!findings} onChange={(on) => set({ checks: on })}
            hint={findings ? `${findings} ${findings === 1 ? "finding" : "findings"}, with dismissed ones marked` : "Nothing found on this drawing"}>Drawing checks</Check>
          <Check checked={options.summary} onChange={(on) => set({ summary: on })} hint="Totals by type, status and source, and analysis coverage">Summary</Check>
        </fieldset>

        <div className="mt-4 flex gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor={`${id}-name`} className="mb-1.5 block text-xs font-medium text-body">File name</label>
            <input id={`${id}-name`} className="control h-9 w-full font-mono text-sm" value={fileName} maxLength={120}
              onChange={(event) => setFileName(event.target.value)} />
          </div>
          <div className="w-40 shrink-0">
            <label htmlFor={`${id}-type`} className="mb-1.5 block text-xs font-medium text-body">File type</label>
            <select id={`${id}-type`} className="control h-9 w-full cursor-not-allowed py-0 text-sm opacity-60" disabled value="xlsx" title="Excel is the only file type for now">
              <option value="xlsx">Excel (.xlsx)</option>
            </select>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          {!something && <p className="mr-auto text-xs text-danger" role="alert">No rows match these choices.</p>}
          <button type="button" className="control" onClick={onClose}>Cancel</button>
          <button type="submit" autoFocus className="primary" disabled={!something || busy || !base}>
            {busy ? "Preparing…" : "Export workbook"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
