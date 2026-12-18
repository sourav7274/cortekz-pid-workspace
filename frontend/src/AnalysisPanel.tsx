import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Nozzle } from "./lines";
import type { Box, Detection, ListedItem, TableEntry } from "./review";

export type AnalysisTile = {
  page: number;
  region: number;
  bbox: Box;
  status: "pending" | "completed" | "skipped" | "failed";
  error?: string;
  result?: { instruments: Detection[]; table_entries?: TableEntry[]; lines?: ListedItem[]; equipment?: ListedItem[]; nozzles?: Omit<Nozzle, "page">[]; unreadable?: { bbox: Box }[]; dropped?: number; usage: { input_tokens?: number; output_tokens?: number } };
};

export type Analysis = {
  id: string;
  status: "running" | "paused" | "partial" | "completed" | "cancelled";
  tiles: AnalysisTile[];
  elapsed_seconds: number;
  attempts: number;
  model: string;
  error?: string;
  budget: { max_budget?: number; spend?: number };
  gateway_spend_change?: number;
};

export function analysisActive(run?: Analysis) {
  return run?.status === "running" || run?.status === "paused";
}

export function analysisProgress(run: Analysis) {
  const done = run.tiles.filter((tile) => tile.status !== "pending").length;
  return { done, total: run.tiles.length, percent: run.tiles.length ? Math.round(done / run.tiles.length * 100) : 0 };
}

export function failedTiles(run?: Analysis) {
  return run?.tiles.filter((tile) => tile.status === "failed") ?? [];
}

/** A modal dialog. Escape and a click on the backdrop call onClose. */
export function Modal({ open, labelledBy, onClose, children, width = 420 }: {
  open: boolean;
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={labelledBy}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="p-5" style={{ width: `min(92vw, ${width}px)` }}>{children}</div>
    </dialog>
  );
}

export function ConfirmDialog({ open, title, children, confirm, cancel, danger, onConfirm, onCancel }: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirm: string;
  cancel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  return (
    <Modal open={open} labelledBy={id} onClose={onCancel}>
      <h2 id={id} className="text-base font-semibold">{title}</h2>
      <div className="mt-2 space-y-2 text-sm text-body">{children}</div>
      <div className="mt-5 flex justify-end gap-2">
        <button autoFocus className="control" onClick={onCancel}>{cancel}</button>
        <button className={danger ? "danger-button" : "primary"} onClick={onConfirm}>{confirm}</button>
      </div>
    </Modal>
  );
}

const labels: Record<Analysis["status"], string> = {
  running: "Analyzing drawing",
  paused: "Analysis paused",
  partial: "Partial analysis",
  completed: "Analysis complete",
  cancelled: "Analysis stopped",
};

export function AnalysisCard({ run, found, unreadable, disabled, onStop, onRetry, onShowFailed, onShowUnreadable, onDismiss }: {
  run: Analysis;
  found: number;
  /** Symbols too blurred to read, when there are enough to call the scan poor. */
  unreadable: number;
  disabled: boolean;
  onStop: () => void;
  onRetry: () => void;
  onShowFailed: () => void;
  onShowUnreadable: () => void;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(true);
  const { done, total, percent } = analysisProgress(run);
  const failed = failedTiles(run);
  const unfinished = run.tiles.filter((tile) => tile.status === "pending" || tile.status === "failed").length;
  const active = analysisActive(run);
  const input = run.tiles.reduce((sum, tile) => sum + (tile.result?.usage.input_tokens ?? 0), 0);
  const output = run.tiles.reduce((sum, tile) => sum + (tile.result?.usage.output_tokens ?? 0), 0);
  const dropped = run.tiles.reduce((sum, tile) => sum + (tile.result?.dropped ?? 0), 0);
  const tone = run.status === "completed" ? "text-success" : run.status === "partial" || run.error ? "text-danger" : "text-ink";

  if (!open) {
    return (
      <button className="floating-panel feedback-in flex items-center gap-2 px-3 py-2 text-xs font-medium" onClick={() => setOpen(true)} aria-label="Show analysis details">
        {active ? <span className="spinner text-accent" aria-hidden="true" /> : <span className={tone} aria-hidden="true">{run.status === "completed" ? "✓" : "!"}</span>}
        <span>{active ? `${percent}%` : labels[run.status]}</span>
      </button>
    );
  }

  return (
    <section className="floating-panel feedback-in w-[min(88vw,320px)] p-4" aria-label="Drawing analysis">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className={`text-sm font-semibold ${tone}`} role="status">{labels[run.status]}</p>
          <p className="mt-0.5 text-xs text-body">{done} of {total} areas · {found} detections · {run.elapsed_seconds}s</p>
        </div>
        <div className="flex gap-0.5">
          <button className="tool-button size-7 text-xs" aria-label="Minimize analysis details" title="Minimize" onClick={() => setOpen(false)}>–</button>
          {!active && <button className="tool-button size-7 text-sm" aria-label="Close analysis details" title="Close" onClick={onDismiss}>×</button>}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <progress className="upload-progress flex-1" aria-label="Drawing analysis progress" max={total} value={done} />
        <span className="w-9 text-right font-mono text-xs text-body">{percent}%</span>
      </div>
      {run.error && <p className="mt-3 text-xs text-danger" role="alert">{run.error}</p>}
      {failed.length > 0 && (
        <button className="mt-3 w-full rounded-md bg-danger/8 px-3 py-2 text-left text-xs text-danger hover:bg-danger/12" onClick={onShowFailed}>
          {failed.length} {failed.length === 1 ? "area" : "areas"} failed · <span className="underline">Show on drawing</span>
        </button>
      )}
      {unreadable > 0 && (
        <div className="mt-3 rounded-md bg-danger/8 px-3 py-2 text-xs text-danger" role="alert">
          <p className="font-semibold">Poor scan</p>
          <p className="mt-0.5">{unreadable} symbols are too blurred to read, and tags that were read may have wrong digits. Check every tag against the drawing, or upload a sharper copy.</p>
          <button className="mt-1 underline" onClick={onShowUnreadable}>Show unreadable symbols</button>
        </div>
      )}
      {run.status === "cancelled" && unfinished > 0 && <p className="mt-3 text-xs text-body">{unfinished} areas were not analyzed. Results so far are kept.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {active && <button className="control px-3 py-1.5 text-xs" disabled={disabled} onClick={onStop}>Stop analysis</button>}
        {!active && unfinished > 0 && <button className="primary px-3 py-1.5 text-xs" disabled={disabled} onClick={onRetry}>Retry {unfinished} unfinished {unfinished === 1 ? "area" : "areas"}</button>}
      </div>
      <details className="mt-3 text-xs text-body">
        <summary className="cursor-pointer font-medium text-ink">Diagnostics</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>Model</dt><dd className="font-mono">{run.model}</dd>
          <dt>Requests</dt><dd className="font-mono">{run.attempts}</dd>
          <dt>Tokens</dt><dd className="font-mono">{input.toLocaleString()} in · {output.toLocaleString()} out</dd>
          {run.gateway_spend_change !== undefined && <><dt>This run</dt><dd className="font-mono">${run.gateway_spend_change.toFixed(4)}</dd></>}
          {run.budget.spend !== undefined && <><dt>Key spend</dt><dd className="font-mono">${run.budget.spend.toFixed(4)}{run.budget.max_budget !== undefined ? ` of $${run.budget.max_budget.toFixed(2)}` : ""}</dd></>}
        </dl>
        {dropped > 0 && <p className="mt-2">{dropped} malformed {dropped === 1 ? "detection was" : "detections were"} discarded.</p>}
      </details>
    </section>
  );
}
