import { useEffect, useId, useRef, useState } from "react";
import { Modal, type Analysis } from "./AnalysisPanel";
import { Spinner } from "./feedback";
import type { Change, ReviewRow } from "./review";
import type { Drawing } from "./upload";

export type DrawingSummary = {
  id: string;
  name: string;
  pages: number;
  created_at: string;
  opened_at: string;
  reviewed_at: string | null;
  occurrences: number;
  unique: number;
  counts: { pending: number; approved: number; rejected: number };
  analysis: { status: Analysis["status"]; areas: number; done: number } | null;
};

export type SavedReview = {
  rows: ReviewRow[]; ingested: string[]; run_id: string | null; updated_at?: string;
  undo?: Change[]; redo?: Change[]; dismissed?: string[];
};
export type Session = { drawing: Drawing; review: SavedReview | null; analysis: Analysis | null };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : "The server could not complete the request. Try again.");
  return body as T;
}

export const fetchRecent = () => request<DrawingSummary[]>("/api/drawings");
export const fetchSession = (id: string) => request<Session>(`/api/drawings/${encodeURIComponent(id)}/session`);
export const removeDrawing = (id: string) => request<void>(`/api/drawings/${encodeURIComponent(id)}`, { method: "DELETE" });
export const saveReview = (id: string, body: string, keepalive = false) => request<{ saved_at: string }>(
  `/api/drawings/${encodeURIComponent(id)}/review`,
  { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive },
);

/** The open drawing lives in the URL, so a refresh or a bookmark reopens it. */
const HASH = /^#\/drawings\/([0-9a-f-]{36})$/i;
export const drawingFromUrl = () => HASH.exec(location.hash)?.[1];
export function setDrawingUrl(id?: string) {
  const hash = id ? `#/drawings/${id}` : "";
  if (location.hash !== hash) history.replaceState(null, "", hash || location.pathname + location.search);
}

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export function when(iso: string) {
  const date = new Date(iso);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `Today ${time.format(date)}`;
  if (days === 1) return `Yesterday ${time.format(date)}`;
  return day.format(date);
}

const statusText: Record<Analysis["status"], string> = {
  running: "Analyzing", paused: "Paused", partial: "Partly analyzed", completed: "Analyzed", cancelled: "Stopped",
};

export function describe(item: DrawingSummary) {
  const parts = [`${item.pages} ${item.pages === 1 ? "sheet" : "sheets"}`];
  if (reviewable(item)) parts.push(`${item.unique} IDs`, `${item.counts.approved + item.counts.rejected} of ${reviewable(item)} reviewed`);
  parts.push(item.analysis ? statusText[item.analysis.status] : "Not analyzed");
  return parts.join(" · ");
}

function FileIcon() {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-md border border-line bg-canvas text-body" aria-hidden="true">
      <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />
      </svg>
    </span>
  );
}

export function RecentList({ items, currentId, onOpen, onRemove, disabled }: {
  items: DrawingSummary[];
  currentId?: string;
  onOpen: (item: DrawingSummary) => void;
  onRemove?: (item: DrawingSummary) => void;
  disabled?: boolean;
}) {
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => {
        const current = item.id === currentId;
        return (
          <li key={item.id} className={`group flex items-center gap-1 ${current ? "bg-accent/8" : "hover:bg-canvas"}`}>
            <button className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left disabled:opacity-60" disabled={disabled || current}
              onClick={() => onOpen(item)} aria-current={current || undefined}>
              <FileIcon />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="truncate text-sm font-medium" title={item.name}>{item.name}</span>
                  {current && <span className="pill shrink-0 bg-accent/10 text-accent">Open</span>}
                </span>
                <span className="block truncate text-xs text-body">{describe(item)}</span>
              </span>
              <span className="shrink-0 text-xs text-body tabular-nums" title={`Uploaded ${new Date(item.created_at).toLocaleString()}`}>
                {when(item.reviewed_at && item.reviewed_at > item.opened_at ? item.reviewed_at : item.opened_at)}
              </span>
            </button>
            {onRemove && (
              <button className="tool-button mr-1.5 size-7 text-body opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-danger"
                aria-label={`Remove ${item.name} from history`} title="Remove from history" disabled={disabled}
                onClick={() => onRemove(item)}>×</button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Top-bar menu for switching to another drawing from history. */
export function RecentMenu({ currentId, disabled, onOpen, onRemove, refresh }: {
  currentId?: string;
  disabled?: boolean;
  onOpen: (item: DrawingSummary) => void;
  onRemove: (item: DrawingSummary) => void;
  refresh: number;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<DrawingSummary[]>();
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    let live = true;
    setError("");
    fetchRecent().then((list) => { if (live) setItems(list); }).catch((reason: Error) => { if (live) setError(reason.message); });
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      live = false;
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, refresh]);

  return (
    <div ref={root} className="relative">
      <button className="control inline-flex h-8 items-center gap-1.5 py-0 text-xs" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <svg className="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
          <path d="M12 7v5l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9z" />
        </svg>
        Recent
      </button>
      {open && (
        <div id={id} className="floating-panel feedback-in absolute top-10 right-0 z-30 w-[min(92vw,440px)] overflow-hidden" role="region" aria-label="Recent drawings">
          <p className="border-b border-line px-3 py-2 text-xs font-medium text-body">Recent drawings</p>
          <div className="max-h-[min(60vh,420px)] overflow-auto overscroll-contain">
            {error ? <p role="alert" className="p-4 text-sm text-danger">{error}</p>
              : !items ? <p className="flex items-center gap-2 p-4 text-sm text-body"><Spinner /> Loading…</p>
                : !items.length ? <p className="p-4 text-sm text-body">No drawings yet.</p>
                  : <RecentList items={items} currentId={currentId} disabled={disabled}
                    onOpen={(item) => { setOpen(false); onOpen(item); }} onRemove={(item) => { setOpen(false); onRemove(item); }} />}
          </div>
        </div>
      )}
    </div>
  );
}

export function DuplicateDialog({ file, matches, onOpen, onUploadAnyway, onCancel }: {
  file?: File;
  matches: DrawingSummary[];
  onOpen: (item: DrawingSummary) => void;
  onUploadAnyway: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const many = matches.length > 1;
  return (
    <Modal open={Boolean(file)} labelledBy={id} onClose={onCancel} width={520}>
      <h2 id={id} className="text-base font-semibold">This drawing is already in your history</h2>
      <p className="mt-2 text-sm text-body">
        <span className="font-medium text-ink">{file?.name}</span> has the same contents as {many ? `${matches.length} earlier uploads` : "an earlier upload"}.
        Open {many ? "one" : "it"} to continue where you left off, or upload it again as a separate copy with its own review.
      </p>
      <div className="mt-4 overflow-hidden rounded-lg border border-line">
        <RecentList items={matches} onOpen={onOpen} />
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button className="control" onClick={onCancel}>Cancel</button>
        <button className="control" onClick={onUploadAnyway}>Upload as new copy</button>
        <button autoFocus className="primary" onClick={() => onOpen(matches[0])}>Open {many ? "latest" : "existing"} results</button>
      </div>
    </Modal>
  );
}

const analysisPill: Record<Analysis["status"] | "none", { label: string; className: string }> = {
  none: { label: "Not analyzed", className: "bg-canvas text-body" },
  running: { label: "Analyzing", className: "bg-accent/10 text-accent" },
  paused: { label: "Paused", className: "bg-amber-500/12 text-amber-700 dark:text-amber-300" },
  partial: { label: "Partly analyzed", className: "bg-amber-500/12 text-amber-700 dark:text-amber-300" },
  completed: { label: "Analyzed", className: "bg-success/10 text-success" },
  cancelled: { label: "Stopped", className: "bg-canvas text-body" },
};

/** Everything the engineer has to decide on; rejected rows are decided but not counted as occurrences. */
const reviewable = ({ counts }: DrawingSummary) => counts.pending + counts.approved + counts.rejected;

function ReviewProgress({ item }: { item: DrawingSummary }) {
  const total = reviewable(item);
  if (!total) return <span className="text-xs text-body">—</span>;
  const { approved, rejected } = item.counts;
  const done = approved + rejected;
  const percent = (value: number) => `${value / total * 100}%`;
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="text-xs tabular-nums">
        {done === total ? "All reviewed" : `${done} of ${total} reviewed`}
      </span>
      <span className="flex h-1.5 w-full max-w-32 overflow-hidden rounded-full bg-canvas" aria-hidden="true">
        <span className="bg-success" style={{ width: percent(approved) }} />
        <span className="bg-danger/70" style={{ width: percent(rejected) }} />
      </span>
    </span>
  );
}

/** Home: upload a drawing, or pick up an earlier one. */
export function StartScreen({ recent, uploading, dragging, canUpload, onChoose, onOpen, onRemove }: {
  recent?: DrawingSummary[];
  uploading: boolean;
  dragging: boolean;
  canUpload: boolean;
  onChoose: () => void;
  onOpen: (item: DrawingSummary) => void;
  onRemove: (item: DrawingSummary) => void;
}) {
  const [query, setQuery] = useState("");
  const items = recent ?? [];
  const shown = items.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const hasHistory = items.length > 0;
  const upload = (
    <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />
    </svg>
  );

  if (!hasHistory) {
    return (
      <div className="grid flex-1 place-items-center p-6">
        <div className={`drop-area grid w-full max-w-xl place-items-center rounded-2xl border border-dashed px-6 py-14 text-center ${dragging ? "border-accent bg-accent/8" : "border-line bg-surface"}`}>
          <span className="mb-4 grid size-12 place-items-center rounded-xl border border-line bg-canvas text-body">{upload}</span>
          <h1 className="text-xl font-semibold tracking-tight">{uploading ? "Getting your drawing ready" : dragging ? "Drop to upload" : "Open a P&ID drawing"}</h1>
          <p className="mt-1 text-sm text-body">Drop a PDF, PNG or JPEG up to 20 MB anywhere on this page.</p>
          <button className="primary mt-5" disabled={!canUpload} onClick={onChoose}>Choose file</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 justify-center overflow-hidden px-6 pt-8 pb-6">
      <div className="flex min-h-0 w-full max-w-5xl flex-col gap-5">
        <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Drawings</h1>
            <p className="mt-1 text-sm text-body">Upload a P&ID to detect its instruments, or continue reviewing an earlier one.</p>
          </div>
        </div>

        <div className={`drop-area flex shrink-0 flex-wrap items-center gap-4 rounded-xl border border-dashed px-5 py-4 ${dragging ? "border-accent bg-accent/8" : "border-line bg-surface"}`}>
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-canvas text-body">{upload}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{uploading ? "Getting your drawing ready…" : dragging ? "Drop to upload" : "Upload a drawing"}</p>
            <p className="text-xs text-body">Drop a PDF, PNG or JPEG up to 20 MB anywhere on this page. Files you uploaded before are recognized.</p>
          </div>
          <button className="primary" disabled={!canUpload} onClick={onChoose}>Choose file</button>
        </div>

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface" aria-label="Recent drawings">
          <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Recent drawings</h2>
            <span className="text-xs text-body">{items.length}</span>
            <label className="ml-auto w-full max-w-64">
              <span className="sr-only">Filter drawings by name</span>
              <input className="control h-8 w-full py-0 text-xs" placeholder="Filter by name…" value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} />
            </label>
          </header>
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
            {shown.length === 0 ? (
              <p className="p-6 text-sm text-body">No drawings match “{query}”.</p>
            ) : (
              <table className="w-full border-collapse text-left text-sm">
                <thead className="sticky top-0 z-[1] bg-surface text-xs text-body shadow-[0_1px_0_var(--color-line)]">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">Drawing</th>
                    <th scope="col" className="w-32 px-3 py-2 font-medium">Instruments</th>
                    <th scope="col" className="w-44 px-3 py-2 font-medium">Review</th>
                    <th scope="col" className="w-36 px-3 py-2 font-medium">Analysis</th>
                    <th scope="col" className="w-36 px-3 py-2 font-medium">Last opened</th>
                    <th scope="col" className="w-12 px-2 py-2"><span className="sr-only">Remove</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((item) => {
                    const pill = analysisPill[item.analysis?.status ?? "none"];
                    const opened = item.reviewed_at && item.reviewed_at > item.opened_at ? item.reviewed_at : item.opened_at;
                    return (
                      <tr key={item.id} className="group cursor-pointer border-b border-line last:border-b-0 hover:bg-canvas" onClick={() => onOpen(item)}>
                        <td className="px-4 py-2.5">
                          <button className="flex min-w-0 items-center gap-3 text-left" onClick={(event) => { event.stopPropagation(); onOpen(item); }}>
                            <FileIcon />
                            <span className="min-w-0">
                              <span className="block truncate font-medium group-hover:text-accent" title={item.name}>{item.name}</span>
                              <span className="block text-xs text-body">
                                {item.pages} {item.pages === 1 ? "sheet" : "sheets"} · uploaded {when(item.created_at)}
                              </span>
                            </span>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {reviewable(item) ? <>
                            <span className="block font-medium tabular-nums">{item.unique} IDs</span>
                            <span className="text-body tabular-nums">{item.occurrences} occurrences</span>
                          </> : <span className="text-body">—</span>}
                        </td>
                        <td className="px-3 py-2.5"><ReviewProgress item={item} /></td>
                        <td className="px-3 py-2.5">
                          <span className={`pill ${pill.className}`}>{pill.label}</span>
                          {item.analysis?.status === "partial" && (
                            <span className="mt-0.5 block text-xs text-body tabular-nums">{item.analysis.done} of {item.analysis.areas} areas</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-body tabular-nums" title={new Date(opened).toLocaleString()}>{when(opened)}</td>
                        <td className="px-2 py-2.5 text-right">
                          <button className="tool-button size-7 text-body opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-danger"
                            aria-label={`Remove ${item.name} from history`} title="Remove from history"
                            onClick={(event) => { event.stopPropagation(); onRemove(item); }}>×</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
