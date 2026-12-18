import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnalysisCard, ConfirmDialog, analysisActive, analysisProgress, failedTiles, type Analysis, type AnalysisTile } from "./AnalysisPanel";
import { Canvas, type CanvasBox, type FocusRequest, type Tool } from "./Canvas";
import { Spinner, Toast, type Notice } from "./feedback";
import { categoryList, categoryOf, groupRows, normalizedTag, tagPrefix, type ColorMode, type PrefixGroup, type TagGroup } from "./instruments";
import { DRAWER_HEADER, ResultsDrawer, SIDE_STRIP, type Layout, type Selection, type Update, type View } from "./ResultsDrawer";
import { ChecksPanel } from "./ChecksPanel";
import { ListPanel } from "./ListPanel";
import { nozzleText, nozzlesByEquipment, oddLines, partsOf } from "./lines";
import { connectionOf, cutOffTags, drawingChecks, listChecks, POOR_SCAN, uniqueEntries, unreadableCheck, type Finding } from "./checks";
import { checkTag } from "./tags";
import { AddUnlocatedDialog, MarkForm, tagOutcome } from "./manual";
import { ExportDialog, type ExportOptions } from "./export";
import {
  agreement, applyChange, conflicts, diffRows, fillDetails, located, markTableRows, mergeDetections, mergeListed, newRowId, repairIds, weak, type Box, type Change, type Detection, type Kind, type ReviewRow,
  unreadablePlaces,
} from "./review";
import { DuplicateUpload, uploadDrawing, validateDrawing, type Drawing, type UploadProgress } from "./upload";
import {
  DuplicateDialog, RecentMenu, StartScreen, drawingFromUrl, fetchRecent, fetchSession, removeDrawing, saveReview, setDrawingUrl,
  type DrawingSummary, type Session,
} from "./history";

type Theme = "light" | "dark";
type Confirm = { kind: "stop" } | { kind: "reanalyze" } | { kind: "remove"; item: DrawingSummary } | { kind: "undoAll" };
/** A box marked on the drawing, waiting for its tag. */
type Draft = { box: Box; page: number };
const UNDO_LIMIT = 200;
const KINDS: Partial<Record<View, Kind>> = { lines: "line", equipment: "equipment" };
const viewOf = (row: ReviewRow): View => row.kind === "line" ? "lines" : row.kind === "equipment" ? "equipment" : "instruments";
const ofKind = (rows: ReviewRow[], kind?: Kind) => rows.filter((row) => (row.kind ?? undefined) === kind);
type SaveState = "idle" | "saving" | "saved" | "error";

function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    if (value && (allowed as readonly string[]).includes(value)) return value as T;
  } catch { /* storage unavailable */ }
  return fallback;
}

function remember(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}

function initialTheme(): Theme {
  const fallback = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  return stored("cortekz-theme", ["light", "dark"] as const, fallback);
}

function Icon({ path, className = "size-4" }: { path: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

const icons = {
  hand: "M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0",
  lens: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.35-4.35M11 8v6M8 11h6",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M9.9 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6",
  pointer: "M4 4l7 17 2.5-7.5L21 11 4 4z",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  panelBottom: "M4 4h16v16H4zM4 15h16",
  panelSide: "M4 4h16v16H4zM15 4v16",
  sparkle: "M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3z",
  mark: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 9v6M9 12h6",
};

function ToolButton({ active, label, shortcut, onClick, children }: {
  active?: boolean; label: string; shortcut?: string; onClick: () => void; children: ReactNode;
}) {
  return (
    <button className={`tool-button size-9 ${active ? "bg-accent/12 text-accent hover:bg-accent/15" : ""}`}
      aria-pressed={active} aria-label={label} title={shortcut ? `${label} (${shortcut})` : label} onClick={onClick}>
      {children}
    </button>
  );
}

/** Merge what the given areas read into the register. */
function addDetections(rows: ReviewRow[], tiles: AnalysisTile[], all: AnalysisTile[]) {
  return tiles.reduce((merged, { result, page, region }) => {
    const withLines = mergeListed(mergeDetections(merged, result!.instruments, page, region, "live", all), result!.lines ?? [], "line", page, region);
    return mergeListed(withLines, result!.equipment ?? [], "equipment", page, region);
  }, rows);
}

export function App() {
  const input = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const ingested = useRef(new Set<string>());
  const cancelledRun = useRef<string>(undefined);
  const [theme, setTheme] = useState(initialTheme);
  const [drawing, setDrawing] = useState<Drawing>();
  const [pageIndex, setPageIndex] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress>();
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState("");
  const [run, setRun] = useState<Analysis>();
  const [cardHidden, setCardHidden] = useState(false);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [tool, setTool] = useState<Tool>("pan");
  const [lensZoom, setLensZoom] = useState(3);
  const [showBoxes, setShowBoxes] = useState(true);
  const [hover, setHover] = useState(true);
  const [colorMode, setColorMode] = useState<ColorMode>(() => stored("cortekz-colors", ["type", "status"] as const, "type"));
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [legendOpen, setLegendOpen] = useState(true);
  const [selection, setSelection] = useState<Selection>();
  const [focusedId, setFocusedId] = useState<string>();
  const [focus, setFocus] = useState<FocusRequest>();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [workspaceSize, setWorkspaceSize] = useState({ w: 0, h: 0 });
  const [drawerHeight, setDrawerHeight] = useState<number>();
  const [drawerWidth, setDrawerWidth] = useState<number>();
  const [layout, setLayout] = useState<Layout>(() => stored("cortekz-layout", ["bottom", "side"] as const, "side"));
  const [confirm, setConfirm] = useState<Confirm>();
  const [duplicate, setDuplicate] = useState<{ file: File; matches: DrawingSummary[] }>();
  const [recent, setRecent] = useState<DrawingSummary[]>();
  const [recentVersion, setRecentVersion] = useState(0);
  const [opening, setOpening] = useState(() => drawingFromUrl() ?? "");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const pendingSave = useRef<{ id: string; body: string }>(undefined);
  const saveTimer = useRef<number>(undefined);
  const skipSave = useRef(false);
  const inFlight = useRef<string>(undefined); // drawing being opened
  const [past, setPast] = useState<Change[]>([]);
  const [future, setFuture] = useState<Change[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const [markTag, setMarkTag] = useState(""); // tag offered for the next mark
  const [placing, setPlacing] = useState<ReviewRow>(); // unlocated row being marked
  const [addOpen, setAddOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [view, setView] = useState<View>("instruments");
  const [dismissed, setDismissed] = useState<Set<string>>(new Set()); // drawing checks the engineer closed
  const [finding, setFinding] = useState<Finding>(); // the check being shown on the drawing
  /** Pipe lines or equipment when that list is on screen. Highlights, marking and adding follow it. */
  const kind = KINDS[view];
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // Read by undo and redo, which can run from a toast rendered earlier.
  const history = useRef({ past, future });
  history.current = { past, future };

  const uploading = Boolean(uploadProgress);
  const runActive = analysisActive(run);
  const canUpload = !uploading && !busy && !runActive;
  const page = drawing?.pages[pageIndex];
  const pageUrl = drawing && page ? `/api/drawings/${drawing.id}/pages/${page.number}` : "";
  const analysisUrl = drawing ? `/api/drawings/${drawing.id}/analysis` : "";
  const dismissNotice = useCallback(() => setNotice(undefined), []);
  const viewSrc = useCallback((box: Box, width: number) => {
    const [left, top, right, bottom] = box.map((value) => value.toFixed(4));
    return `${pageUrl}/view?left=${left}&top=${top}&right=${right}&bottom=${bottom}&width=${width}`;
  }, [pageUrl]);
  // The register sits below the drawing or beside it; the drawing always keeps some room.
  const side = layout === "side";
  const maxDrawer = side ? Math.max(SIDE_STRIP, workspaceSize.w - 360) : Math.max(DRAWER_HEADER, workspaceSize.h - 96);
  const drawer = side
    ? Math.min(drawerWidth ?? Math.min(560, Math.max(400, Math.round(workspaceSize.w * 0.34))), maxDrawer)
    : Math.min(drawerHeight ?? Math.round(workspaceSize.h * 0.36), maxDrawer);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  useLayoutEffect(() => {
    const element = workspace.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWorkspaceSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // History ------------------------------------------------------------------

  // Write the latest review now. Called on a timer, before switching drawings and on page hide.
  const flushSave = useCallback(async (keepalive = false) => {
    window.clearTimeout(saveTimer.current);
    const pending = pendingSave.current;
    if (!pending) return;
    pendingSave.current = undefined;
    try {
      await saveReview(pending.id, pending.body, keepalive && pending.body.length < 60_000);
      if (!pendingSave.current) setSaveState("saved");
    } catch {
      // Keep the newest unsaved state and try again shortly.
      pendingSave.current ??= pending;
      setSaveState("error");
      saveTimer.current = window.setTimeout(() => void flushSave(), 4000);
    }
  }, []);

  // Save the review shortly after every change, so nothing is lost on refresh.
  useEffect(() => {
    if (!drawing) return;
    if (skipSave.current) { skipSave.current = false; return; }
    pendingSave.current = {
      id: drawing.id,
      body: JSON.stringify({ rows, ingested: [...ingested.current], run_id: run?.id ?? null, undo: past, redo: future, dismissed: [...dismissed] }),
    };
    setSaveState("saving");
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flushSave(), 600);
    // Saved on row changes only; the run id rides along.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, past, future, dismissed, drawing, flushSave]);

  useEffect(() => {
    const onHide = () => { void flushSave(true); };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [flushSave]);

  // The start screen lists recent drawings.
  useEffect(() => {
    if (drawing || opening) return;
    let live = true;
    fetchRecent().then((list) => { if (live) setRecent(list); }).catch(() => { if (live) setRecent([]); });
    return () => { live = false; };
  }, [drawing, opening, recentVersion]);

  /** Areas whose results are not in the register yet. Each is handed out once. */
  function takeNew(tiles: AnalysisTile[]) {
    return tiles.filter((tile) => {
      const key = `${tile.page}-${tile.region}`;
      if (!tile.result || ingested.current.has(key)) return false;
      ingested.current.add(key);
      return true;
    });
  }

  function adoptSession(session: Session) {
    skipSave.current = true;
    setDrawing(session.drawing);
    setPageIndex(0);
    setImageFailed(false);
    const saved = repairIds(session.review?.rows ?? [], session.review?.undo ?? [], session.review?.redo ?? []);
    const tiles = session.analysis?.tiles ?? [];
    // Areas that finished while no tab was open are stored with the run but not in the review yet.
    ingested.current = new Set(session.review?.ingested ?? []);
    const missed = takeNew(tiles);
    if (missed.length) skipSave.current = false;
    const restored = addDetections(tiles.reduce(
      (filled, tile) => tile.result ? fillDetails(filled, tile.result.instruments, tile.page) : filled, saved.rows), missed, tiles);
    setRows(restored);
    setPast(saved.past);
    setFuture(saved.future);
    setDismissed(new Set(session.review?.dismissed ?? []));
    setFinding(undefined);
    setView("instruments");
    resetMarking();
    cancelledRun.current = undefined;
    setRun(session.analysis ?? undefined);
    setCardHidden(false);
    setSelection(undefined);
    setFocusedId(undefined);
    setExpanded(new Set());
    setHidden(new Set());
    setSaveState(session.review ? "saved" : "idle");
    setDrawingUrl(session.drawing.id);
    return { count: restored.length, added: missed.length > 0 };
  }

  async function openDrawing(id: string, quiet = false) {
    inFlight.current = id;
    setOpening(id);
    await flushSave();
    try {
      const session = await fetchSession(id);
      const { count, added } = adoptSession(session);
      if (added && !analysisActive(session.analysis ?? undefined)) {
        setNotice({ kind: "success", title: "Analysis results added", detail: "The analysis finished while this drawing was closed." });
      } else if (!quiet) {
        setNotice({ kind: "success", title: `Opened ${session.drawing.name}`, detail: count ? `${count} saved ${count === 1 ? "occurrence" : "occurrences"} restored.` : "No review saved yet." });
      }
    } catch (reason) {
      setDrawingUrl(drawing?.id);
      showError("Drawing could not be opened", reason, "It may have been removed. Choose another drawing.");
      setRecentVersion((value) => value + 1);
    } finally {
      inFlight.current = undefined;
      setOpening("");
    }
  }

  // Reopen the drawing in the URL after a refresh, and follow links pasted into this tab.
  const openFromUrl = useRef<(quiet: boolean) => void>(undefined);
  openFromUrl.current = (quiet) => {
    const id = drawingFromUrl();
    if (id && id !== drawing?.id && id !== inFlight.current) void openDrawing(id, quiet);
  };
  useEffect(() => {
    openFromUrl.current?.(true);
    const onHash = () => openFromUrl.current?.(false);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Edits and undo -----------------------------------------------------------

  /** Apply an engineer's change to the rows and record it for undo. */
  function commit(label: string, update: (rows: ReviewRow[]) => ReviewRow[], notice?: { title?: string; detail?: string }) {
    const change = diffRows(label, rowsRef.current, update(rowsRef.current));
    if (!change) return;
    rowsRef.current = applyChange(rowsRef.current, change.after);
    setRows((current) => applyChange(current, change.after));
    history.current = { past: [...history.current.past, change].slice(-UNDO_LIMIT), future: [] };
    setPast(history.current.past);
    setFuture([]);
    setNotice({ kind: "success", title: notice?.title ?? label, detail: notice?.detail, action: { label: "Undo", onClick: undo } });
  }

  function undo() {
    const change = history.current.past.at(-1);
    if (!change) return;
    history.current = { past: history.current.past.slice(0, -1), future: [...history.current.future, change].slice(-UNDO_LIMIT) };
    setRows((current) => applyChange(current, change.before));
    setPast(history.current.past);
    setFuture(history.current.future);
    setNotice({ kind: "success", title: `Undid: ${change.label}`, action: { label: "Redo", onClick: redo } });
  }

  function redo() {
    const change = history.current.future.at(-1);
    if (!change) return;
    history.current = { past: [...history.current.past, change].slice(-UNDO_LIMIT), future: history.current.future.slice(0, -1) };
    setRows((current) => applyChange(current, change.after));
    setPast(history.current.past);
    setFuture(history.current.future);
    setNotice({ kind: "success", title: `Redid: ${change.label}`, action: { label: "Undo", onClick: undo } });
  }

  function undoAll() {
    setConfirm(undefined);
    const changes = history.current.past;
    if (!changes.length) return;
    history.current = { past: [], future: [...history.current.future, ...[...changes].reverse()].slice(-UNDO_LIMIT) };
    setRows((current) => changes.reduceRight((rowsNow, change) => applyChange(rowsNow, change.before), current));
    setPast([]);
    setFuture(history.current.future);
    setNotice({ kind: "success", title: `Undid ${changes.length} changes`, detail: "Redo brings them back one at a time." });
  }

  function resetMarking() {
    setDraft(undefined);
    setPlacing(undefined);
    setMarkTag("");
    setTool((current) => current === "mark" ? "pan" : current);
  }

  function startMarking(tag = "") {
    setPlacing(undefined);
    setDraft(undefined);
    setMarkTag(tag);
    setTool("mark");
  }

  function selectAdded(row: ReviewRow) {
    const key = normalizedTag(row.tag);
    setView(viewOf(row));
    setSelection({ kind: "tag", key });
    setFocusedId(row.id);
    expand(`group:${tagPrefix(row.tag)}`, `tag:${key}`);
  }

  // A box was drawn with the mark tool.
  function marked(box: Box) {
    if (!page) return;
    if (placing) {
      const row = placing;
      commit(`Marked ${row.tag} on sheet ${page.number}`, (current) =>
        current.map((item) => item.id === row.id ? { ...item, bbox: box, page: page.number } : item));
      selectAdded(row);
      resetMarking();
      return;
    }
    setDraft({ box, page: page.number });
  }

  function addMarked(tag: string) {
    if (!draft) return;
    const peers = ofKind(rowsRef.current, kind);
    const outcome = tagOutcome(tag, peers, kind);
    const existing = peers.find((row) => normalizedTag(row.tag) === normalizedTag(tag));
    const row: ReviewRow = {
      id: newRowId(), kind, tag: existing?.tag ?? tag, original_tag: tag, bbox: draft.box, page: draft.page,
      regions: [], status: "approved", source: "manual",
    };
    commit(outcome?.existing ? `Added a location to ${row.tag}` : `Added ${row.tag}`, (current) => [...current, row],
      { detail: "Mark another, or press Esc to finish." });
    selectAdded(row);
    setMarkTag(row.tag);
    setDraft(undefined);
  }

  function addUnlocated(tag: string, pageNumber: number) {
    const existing = ofKind(rowsRef.current, kind).find((row) => normalizedTag(row.tag) === normalizedTag(tag));
    const row: ReviewRow = {
      id: newRowId(), kind, tag: existing?.tag ?? tag, original_tag: tag, bbox: null, page: pageNumber,
      regions: [], status: "approved", source: "manual",
    };
    commit(`Added ${row.tag} without a location`, (current) => [...current, row],
      { detail: "Use Mark on drawing in its row when you find it." });
    selectAdded(row);
    setAddOpen(false);
  }

  // Back to the start screen. The review is saved first; a running analysis keeps going
  // on the server and is picked up again when the drawing is reopened.
  async function goHome() {
    if (!drawing) return;
    await flushSave();
    setDrawing(undefined);
    setRows([]);
    setPast([]);
    setFuture([]);
    resetMarking();
    setRun(undefined);
    ingested.current = new Set();
    setSelection(undefined);
    setFocusedId(undefined);
    setTool("pan");
    setSaveState("idle");
    setNotice(undefined);
    setDrawingUrl();
    setRecentVersion((value) => value + 1);
  }

  async function confirmRemove(item: DrawingSummary) {
    setConfirm(undefined);
    try {
      await removeDrawing(item.id);
      if (drawing?.id === item.id) {
        pendingSave.current = undefined;
        window.clearTimeout(saveTimer.current);
        setDrawing(undefined);
        setRows([]);
        setRun(undefined);
        setDrawingUrl();
      }
      setRecentVersion((value) => value + 1);
      setNotice({ kind: "success", title: "Removed from history", detail: item.name });
    } catch (reason) {
      showError("Could not remove the drawing", reason, "Try again.");
    }
  }

  // Show analysis progress in the browser tab so it can be followed from another tab.
  // A finished run (complete, errors, stopped) shows only if it finished while the
  // tab was in the background, and clears once the engineer is back.
  const [finishedAway, setFinishedAway] = useState(false);
  const runStatus = run?.status;
  const lastStatus = useRef(runStatus);
  useEffect(() => {
    const was = lastStatus.current;
    lastStatus.current = runStatus;
    const active = (status?: string) => status === "running" || status === "paused" || status === "stopping";
    if (active(was) && !active(runStatus) && document.hidden) setFinishedAway(true);
    if (active(runStatus)) setFinishedAway(false);
  }, [runStatus]);
  useEffect(() => {
    const back = () => { if (!document.hidden) setFinishedAway(false); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  useEffect(() => {
    let title = drawing ? `${drawing.name} · Cortekz` : "Cortekz · Drawing workspace";
    if (run) {
      const failures = failedTiles(run).length || (run.error ? 1 : 0);
      const { percent } = analysisProgress(run);
      if (run.status === "running") title = `(${percent}%) Analyzing · Cortekz`;
      else if (run.status === "paused") title = `(${percent}%) Paused · Cortekz`;
      else if (!finishedAway) { /* seen already: plain title */ }
      else if (failures) title = `(${failures}) ${failures === 1 ? "Error" : "Errors"} · Cortekz`;
      else if (run.status === "completed") title = "✓ Analysis complete · Cortekz";
      else if (run.status === "cancelled") title = "Analysis stopped · Cortekz";
    }
    document.title = title;
  }, [drawing, run, finishedAway]);

  // Poll the running analysis and merge new detections as they arrive.
  const runId = run?.id;
  useEffect(() => {
    if (!runActive || !runId) return;
    let disposed = false;
    let timer: number;
    const controller = new AbortController();

    async function poll() {
      try {
        const response = await fetch(`${analysisUrl}/${runId}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not refresh analysis status.");
        const next: Analysis = await response.json();
        if (disposed || cancelledRun.current === next.id) return;
        const fresh = takeNew(next.tiles);
        if (fresh.length) setRows((current) => addDetections(current, fresh, next.tiles));
        setRun((current) => current?.status === "cancelled" ? current : next);
        if (!analysisActive(next)) {
          const failures = failedTiles(next).length;
          setNotice(next.status === "completed"
            ? { kind: "success", title: "Analysis complete", detail: "Review the detections in the register." }
            : { kind: "error", title: "Analysis finished with problems", detail: next.error ?? `${failures} ${failures === 1 ? "area" : "areas"} failed. Retry them from the analysis panel.` });
          return;
        }
      } catch {
        if (disposed) return;
        setNotice({ kind: "error", title: "Analysis updates unavailable", detail: "Retrying the connection to the server." });
      }
      timer = window.setTimeout(poll, 1200);
    }

    void poll();
    return () => {
      disposed = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [analysisUrl, runActive, runId]);

  function showError(title: string, reason: unknown, fallback: string) {
    setNotice({ kind: "error", title, detail: reason instanceof Error ? reason.message : fallback });
  }

  async function post(url: string) {
    const response = await fetch(url, { method: "POST" });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(typeof body?.detail === "string" ? body.detail : "The request failed. Try again.");
    return body as Analysis;
  }

  async function startAnalysis(retry?: string) {
    if (!drawing || busy) return;
    setBusy("analysis");
    try {
      const body = await post(retry ? `${analysisUrl}?retry=${encodeURIComponent(retry)}` : analysisUrl);
      if (!retry) {
        // Replace unreviewed AI detections; keep anything the engineer approved, corrected or rejected.
        ingested.current.clear();
        setRows((current) => current.filter((row) => row.source !== "live" || row.status !== "pending" || row.tag !== row.original_tag || row.details_edited || row.in_table === false));
      }
      cancelledRun.current = undefined;
      setRun(body);
      setCardHidden(false);
    } catch (reason) {
      showError("Analysis could not start", reason, "Try again.");
    } finally {
      setBusy("");
    }
  }

  // Pause and resume replies only change the status. Polling ingests results, so a run that
  // finished in the meantime still delivers its last detections.
  function adoptStatus(body: Analysis) {
    if (!analysisActive(body)) return;
    setRun((current) => current && current.id === body.id && analysisActive(current) ? { ...current, status: body.status } : current);
  }

  // Stopping pauses the run first, so nothing new is sent while the engineer decides.
  async function requestStop() {
    if (!run) return;
    setConfirm({ kind: "stop" });
    try {
      adoptStatus(await post(`${analysisUrl}/${run.id}/pause`));
    } catch { /* the run may have just finished */ }
  }

  async function resolveStop(stop: boolean) {
    setConfirm(undefined);
    if (!run) return;
    try {
      if (stop) {
        cancelledRun.current = run.id;
        const body = await post(`${analysisUrl}/${run.id}/cancel`);
        setRun(body);
        setNotice({ kind: "success", title: "Analysis stopped", detail: "Results found so far are kept." });
      } else {
        adoptStatus(await post(`${analysisUrl}/${run.id}/resume`));
      }
    } catch (reason) {
      showError(stop ? "Could not stop the analysis" : "Could not resume the analysis", reason, "Try again.");
    }
  }

  async function loadDemo() {
    if (!drawing || busy) return;
    setBusy("demo");
    try {
      const response = await fetch(`/api/drawings/${drawing.id}/demo`);
      if (!response.ok) throw new Error("The offline example could not be loaded. Try uploading the assessment PDF again.");
      const detections: Record<string, Detection[]> = await response.json();
      commit("Loaded the offline example", (current) => Object.entries(detections).reduce(
        (merged, [region, items]) => mergeDetections(merged, items, 1, Number(region), "demo"), current,
      ), { title: "Offline example loaded", detail: "These tags were entered by hand for testing." });
      setPageIndex(0);
    } catch (reason) {
      showError("Example could not be loaded", reason, "Try again.");
    } finally {
      setBusy("");
    }
  }

  async function exportWorkbook(options: ExportOptions, fileName: string) {
    if (!drawing || busy) return;
    setBusy("export");
    try {
      const response = await fetch(`/api/drawings/${drawing.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Send what the register shows: resolved connections, the reasons for a second look and the checks.
        body: JSON.stringify({
          rows: [
            ...symbols.map((row) => ({ ...row, connected_to: connection(row), attention: (attention.get(row.id) ?? []).join("; ") })),
            ...lines.map((row) => ({ ...row, parts: partsOf(row), attention: (oddLine.get(normalizedTag(row.tag)) ?? []).join("; ") })),
            ...equipment.map((row) => ({ ...row, nozzles: nozzlesOf(row) })),
          ],
          options,
          checks: checkGroups.flatMap((group) => group.findings.map((item) => ({
            severity: group.severity, title: group.title, text: item.text, tags: item.tags, dismissed: dismissed.has(item.id),
          }))),
        }),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("spreadsheetml")) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.detail === "string" ? body.detail : "The server did not return a workbook. Try again.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setExportOpen(false);
      setNotice({ kind: "success", title: "Excel download started", detail: link.download });
    } catch (reason) {
      showError("Excel export failed", reason, "Check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  function chooseFile(file: File) {
    if (input.current) input.current.value = "";
    if (!canUpload) return;
    // The current review is saved as it changes, so opening another file loses nothing.
    void upload(file);
  }

  async function upload(file: File, mode: "check" | "allow" = "check") {
    const invalid = validateDrawing(file);
    if (invalid) {
      showError("File could not be uploaded", new Error(invalid), invalid);
      return;
    }
    setUploadProgress({ name: file.name, percent: null, preparing: false });
    try {
      const uploaded = await uploadDrawing(file, setUploadProgress, mode);
      await flushSave();
      adoptSession({ drawing: uploaded, review: null, analysis: null });
      setNotice({ kind: "success", title: "Drawing ready", detail: `${uploaded.name} · ${uploaded.pages.length} ${uploaded.pages.length === 1 ? "sheet" : "sheets"}` });
    } catch (reason) {
      if (reason instanceof DuplicateUpload) setDuplicate({ file, matches: reason.duplicates });
      else showError("Upload failed", reason, "Choose a drawing and try again.");
    } finally {
      setUploadProgress(undefined);
    }
  }

  // Selection --------------------------------------------------------------

  const instruments = useMemo(() => ofKind(rows), [rows]);
  const lines = useMemo(() => ofKind(rows, "line"), [rows]);
  const equipment = useMemo(() => ofKind(rows, "equipment"), [rows]);
  const listed = kind === "line" ? lines : kind === "equipment" ? equipment : instruments;
  const selectedRows = useMemo(() => {
    if (!selection) return [];
    return listed.filter((row) => selection.kind === "group" ? tagPrefix(row.tag) === selection.key : normalizedTag(row.tag) === selection.key);
  }, [listed, selection]);
  const ordered = useMemo(() => groupRows(selectedRows.filter((row) => row.kind || !row.in_table)).flatMap((group) => group.tags.flatMap((tag) => tag.occurrences)), [selectedRows]);
  const selectedIds = useMemo(() => new Set([...selectedRows.map((row) => row.id), ...(finding?.rows ?? [])]), [selectedRows, finding]);
  const disputed = useMemo(() => conflicts(instruments), [instruments]);
  const disputedLines = useMemo(() => conflicts(lines), [lines]);
  // Disputed locations in register order, for "next conflict".
  const disputedOrder = useMemo(() => groupRows(instruments).flatMap((group) => group.tags.flatMap((tag) => tag.occurrences))
    .filter((row) => disputed.has(row.id)), [instruments, disputed]);

  // Second opinions and drawing checks. All computed here from the results; no extra requests.
  const readAreas = useMemo(() => (run?.tiles ?? []).filter((tile) => tile.status === "completed"), [run]);
  const agreed = useCallback((row: ReviewRow) => agreement(row, readAreas), [readAreas]);
  const tableEntries = useMemo(() => uniqueEntries((run?.tiles ?? []).flatMap((tile) =>
    (tile.result?.table_entries ?? []).map((entry) => ({ ...entry, page: tile.page })))), [run]);
  // Tags printed in a table are not symbols, so they don't count as locations.
  useEffect(() => { setRows((current) => markTableRows(current, tableEntries)); }, [rows, tableEntries]);
  const symbols = useMemo(() => instruments.filter((row) => !row.in_table), [instruments]);
  const nozzles = useMemo(() => nozzlesByEquipment((run?.tiles ?? []).flatMap((tile) =>
    (tile.result?.nozzles ?? []).map((item) => ({ ...item, page: tile.page }))), equipment), [run, equipment]);
  const nozzlesOf = (row: ReviewRow) => row.details_edited ? row.nozzles ?? "" : nozzleText(nozzles.get(normalizedTag(row.original_tag)));
  const oddLine = useMemo(() => oddLines(lines.filter((row) => row.status !== "rejected")), [lines]);
  const noLists = Boolean(run?.tiles.some((tile) => tile.result && !tile.result.lines)); // analyzed before pipes and equipment were read
  const connection = useCallback((row: ReviewRow) => connectionOf(row, tableEntries), [tableEntries]);
  const short = useMemo(() => cutOffTags([...new Map(instruments.filter((row) => row.status !== "rejected")
    .map((row) => [normalizedTag(row.tag), row.tag])).values()]), [instruments]);
  const attention = useMemo(() => {
    const found = new Map<string, string[]>();
    for (const row of symbols) {
      const reasons: string[] = [];
      if (disputed.has(row.id)) reasons.push(`Also read as ${[...new Set(disputed.get(row.id)!.map((other) => other.tag))].join(", ")}`);
      if (row.status === "pending") {
        const tagProblem = checkTag(row.tag) ?? short.get(normalizedTag(row.tag));
        if (tagProblem) reasons.push(tagProblem);
        const seen = agreed(row);
        if (seen && weak(seen)) reasons.push(`Seen by ${seen.seen} of ${seen.of} areas`);
      }
      if (reasons.length) found.set(row.id, reasons);
    }
    return found;
  }, [symbols, disputed, short, agreed]);
  const unreadable = useMemo(() => unreadablePlaces((run?.tiles ?? []).flatMap((tile) =>
    (tile.result?.unreadable ?? []).map(({ bbox }) => ({ page: tile.page, bbox }))), rows), [run, rows]);
  const poorScan = !runActive && unreadable.length >= POOR_SCAN;
  const checkGroups = useMemo(() => {
    if (!rows.length && !unreadable.length) return [];
    const rank = { problem: 0, check: 1, info: 2 };
    return [...unreadableCheck(unreadable), ...drawingChecks(instruments, tableEntries), ...listChecks(rows, nozzles)].sort((a, b) => rank[a.severity] - rank[b.severity]);
  }, [rows, instruments, tableEntries, nozzles, unreadable]);
  const checkTotal = checkGroups.reduce((sum, group) => sum + group.findings.length, 0);
  const openChecks = checkGroups.reduce((sum, group) => sum + group.findings.filter((item) => !dismissed.has(item.id)).length, 0);
  const unread = (run?.tiles ?? []).filter((tile) => tile.status === "pending" || tile.status === "failed").length;
  const checksCaveat = !run ? undefined
    : runActive ? "The analysis is still running, so some findings may clear up."
      : unread ? `${unread} ${unread === 1 ? "area was" : "areas were"} not read, so something listed as missing may be there.`
        : poorScan ? "Poor scan: many tags are too blurred to read, and those that were read may have wrong digits. Check every tag against the drawing."
        : run.tiles.some((tile) => tile.result && !tile.result.table_entries) ? "This analysis is from an older version that didn't read tables or symbol shapes. Analyze again for the full checks."
          : undefined;

  function showFinding(item: Finding) {
    if (!drawing) return;
    const items = rows.filter((row) => item.rows.includes(row.id)).filter(located);
    setSelection(undefined);
    setFocusedId(undefined);
    setFinding(item);
    const number = item.place?.page ?? items[0]?.page;
    if (number === undefined) return;
    if (number !== page?.number) setPageIndex(drawing.pages.findIndex((entry) => entry.number === number));
    setFocus({ boxes: [...items.filter((row) => row.page === number).map((row) => row.bbox), ...(item.place ? [item.place.bbox] : [])], key: Date.now() });
  }

  function clearSelection() {
    setFinding(undefined);
    setSelection(undefined);
    setFocusedId(undefined);
  }

  function focusOn(all: ReviewRow[]) {
    const places = all.filter(located);
    const drawn = places.filter((row) => !row.in_table);
    const items = drawn.length ? drawn : places;
    if (!drawing || !items.length) return;
    const onPage = items.filter((row) => row.page === page?.number);
    const target = onPage.length ? onPage : items.filter((row) => row.page === items[0].page);
    if (!onPage.length) setPageIndex(drawing.pages.findIndex((item) => item.number === items[0].page));
    setFocus({ boxes: target.map((row) => row.bbox), key: Date.now() });
  }

  function expand(...keys: string[]) {
    setExpanded((current) => new Set([...current, ...keys]));
  }

  function selectGroup(group: PrefixGroup) {
    const same = selection?.kind === "group" && selection.key === group.key;
    if (same) { clearSelection(); return; }
    setFinding(undefined);
    setSelection({ kind: "group", key: group.key });
    setFocusedId(undefined);
    expand(`group:${group.key}`);
    focusOn(group.tags.flatMap((tag) => tag.occurrences));
  }

  function selectTag(tag: TagGroup) {
    const same = selection?.kind === "tag" && selection.key === tag.key && !focusedId;
    if (same) { clearSelection(); return; }
    setFinding(undefined);
    setSelection({ kind: "tag", key: tag.key });
    setFocusedId(undefined);
    focusOn(tag.occurrences);
  }

  // Selecting from the table (or stepping) moves the view; clicking a symbol on
  // the drawing only selects it, so the engineer keeps their place.
  function selectOccurrence(row: ReviewRow, move = true) {
    const key = normalizedTag(row.tag);
    setFinding(undefined);
    setView(viewOf(row));
    setSelection({ kind: "tag", key });
    setFocusedId(row.id);
    expand(`group:${tagPrefix(row.tag)}`, `tag:${key}`);
    if (move) focusOn([row]);
  }

  function step(delta: number) {
    if (!ordered.length) return;
    const index = ordered.findIndex((row) => row.id === focusedId);
    const next = ordered[(index + delta + ordered.length) % ordered.length];
    selectOccurrence(next);
  }

  // Register actions ---------------------------------------------------------

  function toggleRow(key: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  function tell(title: string, detail: string, action?: { label: string; onClick: () => void }) {
    setNotice({ kind: "info", title, detail, action: action && { label: action.label, onClick: () => { setNotice(undefined); action.onClick(); } } });
  }

  function updateRows(ids: string[], update: Update) {
    const set = new Set(ids);
    const touched = rowsRef.current.filter((row) => set.has(row.id));
    if (!touched.length) return;
    const names = new Set(touched.map((row) => normalizedTag(row.tag))).size;
    const { tag: first, kind: rowKind } = touched[0];
    const tag = names > 1 && rowKind ? `${names} ${rowKind === "line" ? "pipe lines" : "equipment items"}` : first;
    const many = ids.length > 1 ? ` (${ids.length} locations)` : "";
    const renamed = update.tag && touched.some((row) => row.tag !== update.tag);
    const label = renamed ? `Renamed ${tag} to ${update.tag}${many}`
      : update.in_table !== undefined ? (update.in_table ? `Marked ${tag} as table text${many}` : `Counted ${tag} as a symbol${many}`)
      : update.details_edited ? `Updated details of ${tag}${many}`
      : `${update.status === "rejected" ? "Rejected" : update.status === "approved" ? "Approved" : "Restored"} ${tag}${many}`;
    commit(label, (current) => current.map((row) => set.has(row.id) ? { ...row, ...update } : row));
    if (update.tag) setSelection({ kind: "tag", key: normalizedTag(update.tag) });
  }

  function deleteRows(ids: string[]) {
    const set = new Set(ids);
    const tag = rowsRef.current.find((row) => set.has(row.id))?.tag ?? "";
    commit(`Deleted a location of ${tag}`, (current) => current.filter((row) => !set.has(row.id)));
    if (focusedId && set.has(focusedId)) setFocusedId(undefined);
  }

  function placeRow(row: ReviewRow) {
    startMarking(row.tag);
    setPlacing(row);
    setPageIndex(Math.max(0, drawing?.pages.findIndex((item) => item.number === row.page) ?? 0));
  }

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        search.current?.focus();
        search.current?.select();
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      const dialogOpen = document.querySelector("dialog[open]");
      // Undo and redo the review; text fields keep their own undo.
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !typing && !dialogOpen && drawing) {
        const key = event.key.toLowerCase();
        if (key === "z" || key === "y") {
          event.preventDefault();
          if (key === "y" || event.shiftKey) redo(); else undo();
        }
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || dialogOpen || typing || !drawing) return;
      const key = event.key.toLowerCase();
      if (key === "m") { resetMarking(); setTool((current) => current === "magnify" ? "pan" : "magnify"); }
      else if (key === "a") { if (tool === "mark") resetMarking(); else startMarking(); }
      else if (key === "v") { resetMarking(); setTool("pan"); }
      else if (key === "h") setShowBoxes((current) => !current);
      else if (key === "escape") {
        if (draft) setDraft(undefined);
        else if (tool === "mark") resetMarking();
        else if (tool === "magnify") setTool("pan");
        else clearSelection();
      }
      else if (key === "arrowright" && ordered.length > 1) step(1);
      else if (key === "arrowleft" && ordered.length > 1) step(-1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Canvas content -----------------------------------------------------------

  // Each list highlights its own rows, so the drawing stays readable. A finding may point at any of them.
  const pageRows = rows.filter(located).filter((row) => row.page === page?.number &&
    ((row.kind ?? undefined) === kind || Boolean(finding?.rows.includes(row.id))));
  const categories = categoryList(colorMode);
  const counts = new Map<string, number>();
  for (const row of pageRows) {
    if ((row.in_table && !row.kind) || (colorMode === "type" && row.status === "rejected")) continue;
    const key = categoryOf(row, colorMode).key;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const boxes: CanvasBox[] = pageRows
    .filter((row) => row.in_table && !row.kind ? row.id === focusedId : selectedIds.has(row.id) || ((colorMode === "status" || row.status !== "rejected") && !hidden.has(categoryOf(row, colorMode).key)))
    .map((row) => ({
      id: row.id, bbox: row.bbox,
      label: disputed.has(row.id) ? `${row.tag} · also read as ${[...new Set(disputed.get(row.id)!.map((other) => other.tag))].join(", ")}` : row.tag,
      color: categoryOf(row, colorMode).color,
      state: selectedIds.has(row.id) ? "selected" : selection || finding ? "dim" : "normal",
    }));
  if (finding?.place && finding.place.page === page?.number) {
    boxes.push({ id: "finding", bbox: finding.place.bbox, label: finding.text, color: "#dc2626", state: "selected" });
  }
  const failed: Box[] = failedTiles(run).filter((tile) => tile.page === page?.number).map((tile) => tile.bbox);
  const detections = instruments.filter((row) => row.source === "live").length;
  const focusedIndex = ordered.findIndex((row) => row.id === focusedId);

  const analyzeLabel = runActive ? "Analyzing…" : run || rows.some((row) => row.source === "live") ? "Analyze again" : "Analyze drawing";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = canUpload ? "copy" : "none";
        if (canUpload) setDragging(true);
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!canUpload) return;
        if (event.dataTransfer.files.length !== 1) {
          showError("Choose one drawing", undefined, "Drop one PDF, PNG, or JPEG at a time.");
          return;
        }
        chooseFile(event.dataTransfer.files[0]);
      }}>
      <input ref={input} hidden type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) chooseFile(file);
      }} />

      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
        <button className="-ml-1 flex shrink-0 items-center gap-2 rounded-md px-1 py-0.5 hover:bg-canvas disabled:hover:bg-transparent"
          aria-label="Home: recent drawings" title="Home" disabled={uploading || (!drawing && !opening)} onClick={() => void goHome()}>
          <span className="grid size-7 place-items-center rounded-md bg-action text-xs font-semibold text-action-text" aria-hidden="true">C</span>
          <span className="hidden font-semibold tracking-tight sm:inline">Cortekz</span>
        </button>
        {drawing && <>
          <span className="text-body" aria-hidden="true">/</span>
          <span className="min-w-0 truncate text-sm font-medium" title={drawing.name}>{drawing.name}</span>
          {saveState !== "idle" && (
            <span className={`shrink-0 text-xs ${saveState === "error" ? "text-danger" : "text-body"}`} role="status"
              title={saveState === "error" ? "The review could not be saved. Retrying." : "Your review is saved on this computer as you work."}>
              {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Not saved · retrying"}
            </span>
          )}
          {drawing.pages.length > 1 && (
            <select className="control h-8 py-0 text-xs" aria-label="Sheet" value={pageIndex} onChange={(event) => {
              setPageIndex(Number(event.target.value));
              setImageFailed(false);
            }}>
              {drawing.pages.map((item, index) => <option key={item.number} value={index}>Sheet {item.number} of {drawing.pages.length}</option>)}
            </select>
          )}
          {run && cardHidden && (
            <button className="pill ml-1 bg-canvas text-body hover:text-ink" onClick={() => setCardHidden(false)}>
              {runActive ? `${analysisProgress(run).percent}% analyzed` : run.status === "completed" ? "Analysis complete" : "Analysis needs attention"}
            </button>
          )}
        </>}
        <div className="ml-auto flex items-center gap-1.5">
          {drawing && <RecentMenu currentId={drawing.id} disabled={Boolean(opening) || uploading} refresh={recentVersion}
            onOpen={(item) => void openDrawing(item.id)} onRemove={(item) => setConfirm({ kind: "remove", item })} />}
          {drawing && <>
            <button className="control inline-flex h-8 items-center gap-1.5 py-0 text-xs" disabled={!canUpload} onClick={() => input.current?.click()}>
              <Icon path={icons.upload} className="size-3.5" />{uploading ? "Preparing…" : "Upload"}
            </button>
            <button className="control inline-flex h-8 items-center gap-1.5 py-0 text-xs" disabled={!rows.length || Boolean(busy) || runActive}
              onClick={() => setExportOpen(true)}>
              {busy === "export" ? <Spinner /> : <Icon path={icons.download} className="size-3.5" />}Export Excel…
            </button>
            <button className="primary inline-flex h-8 items-center gap-1.5 py-0 text-xs" disabled={Boolean(busy) || runActive || uploading}
              onClick={() => run || rows.some((row) => row.source === "live") ? setConfirm({ kind: "reanalyze" }) : void startAnalysis()}>
              {busy === "analysis" || runActive ? <Spinner /> : <Icon path={icons.sparkle} className="size-3.5" />}{analyzeLabel}
            </button>
          </>}
          {drawing && (
            <button className="tool-button size-8" aria-label={side ? "Move register below the drawing" : "Move register beside the drawing"}
              title={side ? "Register below" : "Register beside"}
              onClick={() => {
                const next = side ? "bottom" : "side";
                setLayout(next);
                remember("cortekz-layout", next);
              }}>
              <Icon path={side ? icons.panelBottom : icons.panelSide} />
            </button>
          )}
          <button className="tool-button size-8" aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"} title="Toggle theme"
            onClick={() => {
              const next = theme === "light" ? "dark" : "light";
              setTheme(next);
              remember("cortekz-theme", next);
            }}>
            <Icon path={theme === "light" ? icons.moon : icons.sun} />
          </button>
        </div>
      </header>

      <main ref={workspace} className={`flex min-h-0 flex-1 ${side ? "flex-row" : "flex-col"}`}>
        {drawing && page ? <>
          <div className="relative min-h-0 min-w-0 flex-1 bg-workspace">
            {imageFailed ? (
              <p role="alert" className="grid h-full place-items-center text-sm text-body">The sheet could not be loaded. Try uploading the drawing again.</p>
            ) : (
              <Canvas key={pageUrl} src={`${pageUrl}/preview`} detailSrc={`${pageUrl}/detail`} viewSrc={viewSrc} boxes={boxes} failed={failed}
                showBoxes={showBoxes} hover={hover} tool={tool} lensZoom={lensZoom} focus={focus}
                draft={draft?.page === page.number ? draft.box : undefined} onMark={marked}
                draftForm={draft && <MarkForm key={draft.box.join()} rows={listed} kind={kind} initialTag={markTag} page={draft.page}
                  onSave={addMarked} onCancel={() => setDraft(undefined)} />}
                onBoxClick={(id) => { const row = rows.find((item) => item.id === id); if (row) selectOccurrence(row, false); }}
                onBackgroundClick={clearSelection} onError={() => setImageFailed(true)}>

                <div className="floating-panel absolute top-3 left-3 z-10 flex flex-col gap-0.5 p-1" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
                  <ToolButton active={tool === "pan"} label="Select and pan" shortcut="V" onClick={() => { resetMarking(); setTool("pan"); }}><Icon path={icons.hand} /></ToolButton>
                  <ToolButton active={tool === "magnify"} label="Magnifier" shortcut="M" onClick={() => { resetMarking(); setTool(tool === "magnify" ? "pan" : "magnify"); }}><Icon path={icons.lens} /></ToolButton>
                  <ToolButton active={tool === "mark"} label={`Mark ${kind === "line" ? "a missing line number" : kind ? "missing equipment" : "a missing instrument"}`} shortcut="A" onClick={() => tool === "mark" ? resetMarking() : startMarking()}><Icon path={icons.mark} /></ToolButton>
                  {tool === "magnify" && (
                    <div className="flex flex-col gap-0.5 border-t border-line pt-0.5" role="group" aria-label="Magnification">
                      {[2, 3, 5].map((value) => (
                        <button key={value} className={`tool-button size-9 font-mono text-xs ${lensZoom === value ? "text-accent" : ""}`} aria-pressed={lensZoom === value}
                          onClick={() => setLensZoom(value)}>{value}×</button>
                      ))}
                    </div>
                  )}
                  <span className="my-0.5 h-px bg-line" aria-hidden="true" />
                  <ToolButton active={showBoxes} label={showBoxes ? "Hide all highlights" : "Show all highlights"} shortcut="H" onClick={() => setShowBoxes(!showBoxes)}>
                    <Icon path={showBoxes ? icons.eye : icons.eyeOff} />
                  </ToolButton>
                  <ToolButton active={hover} label={hover ? "Turn off hover highlight" : "Turn on hover highlight"} onClick={() => setHover(!hover)}><Icon path={icons.pointer} /></ToolButton>
                </div>

                {pageRows.length > 0 && (
                  <div className="floating-panel absolute bottom-4 left-3 z-10 w-56 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex rounded-md bg-canvas p-0.5" role="group" aria-label="Color highlights by">
                        {(["type", "status"] as const).map((mode) => (
                          <button key={mode} className={`rounded px-2 py-1 font-medium ${colorMode === mode ? "bg-surface shadow-sm" : "text-body"}`} aria-pressed={colorMode === mode}
                            onClick={() => { setColorMode(mode); setHidden(new Set()); remember("cortekz-colors", mode); }}>
                            {mode === "type" ? "Type" : "Status"}
                          </button>
                        ))}
                      </div>
                      <button className="tool-button size-6 text-xs" aria-expanded={legendOpen} aria-label={legendOpen ? "Hide legend" : "Show legend"} onClick={() => setLegendOpen(!legendOpen)}>
                        {legendOpen ? "▾" : "▴"}
                      </button>
                    </div>
                    {legendOpen && <>
                      <ul className="mt-2 space-y-0.5" aria-label="Show categories">
                        {categories.filter((category) => counts.has(category.key)).map((category) => {
                          const visible = !hidden.has(category.key);
                          return (
                            <li key={category.key}>
                              <button className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-canvas ${visible ? "" : "text-body opacity-60"}`} aria-pressed={visible}
                                onClick={() => setHidden((current) => {
                                  const next = new Set(current);
                                  if (visible) next.add(category.key); else next.delete(category.key);
                                  return next;
                                })}>
                                <span className="size-2.5 shrink-0 rounded-sm border" style={{ background: visible ? category.color : "transparent", borderColor: category.color }} aria-hidden="true" />
                                <span className="flex-1">{category.label}</span>
                                <span className="font-mono text-body">{counts.get(category.key)}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      <div className="mt-1.5 flex gap-1 border-t border-line pt-1.5">
                        <button className="mini-button flex-1" onClick={() => setHidden(new Set())}>Show all</button>
                        <button className="mini-button flex-1" onClick={() => setHidden(new Set(categories.map((category) => category.key)))}>Hide all</button>
                      </div>
                    </>}
                  </div>
                )}

                {selection && ordered.length > 0 && (
                  <div className="floating-panel feedback-in absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 p-1 text-xs">
                    <span className="px-2 font-mono font-semibold">{selection.kind === "group" ? `${selection.key} · all` : ordered[0].tag}</span>
                    {ordered.length > 1 && <>
                      <button className="tool-button size-7" aria-label="Previous location" title="Previous location (←)" onClick={() => step(-1)}>‹</button>
                      <span className="min-w-24 text-center text-body">{focusedIndex >= 0 ? `Location ${focusedIndex + 1} of ${ordered.length}` : `${ordered.length} locations`}</span>
                      <button className="tool-button size-7" aria-label="Next location" title="Next location (→)" onClick={() => step(1)}>›</button>
                    </>}
                    <button className="tool-button size-7" aria-label="Show all locations" title="Fit all locations" onClick={() => { setFocusedId(undefined); focusOn(ordered); }}>⤢</button>
                    <button className="tool-button size-7" aria-label="Clear selection" title="Clear selection (Esc)" onClick={clearSelection}>×</button>
                  </div>
                )}

                {tool === "mark" && !draft && (
                  <div className="floating-panel feedback-in absolute bottom-16 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 px-3 py-2 text-xs" role="status">
                    <span>
                      {placing ? <>Draw a box around <span className="font-mono font-semibold">{placing.tag}</span></>
                        : markTag ? <>Draw a box around another <span className="font-mono font-semibold">{markTag}</span> or any missing symbol</>
                          : kind === "line" ? "Draw a box around a missing line number" : kind ? "Draw a box around missing equipment" : "Draw a box around a missing symbol"}
                      <span className="text-body"> · Space + drag to pan · Esc to finish</span>
                    </span>
                    <button className="mini-button" onClick={resetMarking}>Done</button>
                  </div>
                )}

                {run && !cardHidden && (
                  <div className="absolute top-3 right-3 z-10">
                    <AnalysisCard run={run} found={detections} unreadable={poorScan ? unreadable.length : 0} disabled={Boolean(busy)}
                      onShowUnreadable={() => {
                        if (kind) { resetMarking(); clearSelection(); }
                        setView("checks");
                        // Open the register if it was minimized.
                        if (side) setDrawerWidth((size) => size !== undefined && size <= SIDE_STRIP + 4 ? undefined : size);
                        else setDrawerHeight((size) => size !== undefined && size <= DRAWER_HEADER + 4 ? undefined : size);
                        setFinding(undefined);
                        const places = unreadable.filter((item) => item.page === page.number);
                        const shown = places.length ? places : unreadable.filter((item) => item.page === unreadable[0].page);
                        if (shown[0].page !== page.number) setPageIndex(drawing.pages.findIndex((item) => item.number === shown[0].page));
                        setFocus({ boxes: shown.map((item) => item.bbox), key: Date.now() });
                      }}
                      onStop={() => void requestStop()}
                      onRetry={() => void startAnalysis(run.id)}
                      onShowFailed={() => {
                        const tiles = failedTiles(run);
                        if (!tiles.length) return;
                        if (tiles[0].page !== page.number) setPageIndex(drawing.pages.findIndex((item) => item.number === tiles[0].page));
                        setFocus({ boxes: tiles.filter((tile) => tile.page === tiles[0].page).map((tile) => tile.bbox), key: Date.now() });
                      }}
                      onDismiss={() => setCardHidden(true)} />
                  </div>
                )}
              </Canvas>
            )}
          </div>

          <ResultsDrawer rows={instruments} listed={{ lines, equipment }} selection={selection} focusedId={focusedId} expanded={expanded}
            onToggle={toggleRow}
            onExpandAll={(keys) => setExpanded(new Set(keys ?? []))}
            size={drawer} maxSize={maxDrawer} layout={layout} searchRef={search}
            onResize={(size) => { if (side) setDrawerWidth(size); else setDrawerHeight(size); }}
            onSelectGroup={selectGroup} onSelectTag={selectTag}
            onSelectOccurrence={(_, row) => selectOccurrence(row)}
            onUpdate={updateRows} onDelete={deleteRows}
            onAddLocation={(tag) => { selectTag(tag); startMarking(tag.tag); }}
            onPlace={placeRow}
            onAddUnlocated={() => setAddOpen(true)}
            disputed={disputed} agreement={agreed} short={short} attention={attention} connection={connection}
            onMessage={tell}
            list={(which, query) => (
              <ListPanel key={which} kind={which === "lines" ? "line" : "equipment"} rows={listed} query={query} side={side}
                selectedKey={selection?.kind === "tag" ? selection.key : undefined} focusedId={focusedId} expanded={expanded}
                odd={which === "lines" ? oddLine : new Map()} disputed={disputedLines} agreement={agreed} nozzles={nozzlesOf}
                onToggle={toggleRow} onSelectTag={selectTag} onSelectRow={(row) => selectOccurrence(row)}
                onUpdate={updateRows} onDelete={deleteRows} onPlace={placeRow} onMessage={tell}
                empty={runActive ? `${which === "lines" ? "Line numbers" : "Equipment tags"} appear here as each area finishes.`
                  : noLists ? "This drawing was analyzed before pipe lines and equipment were read. Click Analyze again to fill this list. Instruments you approved, edited or rejected are kept."
                    : run ? `No ${which === "lines" ? "line numbers" : "equipment tags"} were found. Use the mark tool to add one.`
                      : `Analyze the drawing to list its ${which === "lines" ? "pipe lines" : "equipment"}.`} />
            )}
            view={view} onView={(next) => {
              if (KINDS[next] !== kind) { resetMarking(); clearSelection(); }
              setView(next);
              setFinding(undefined);
            }} checkCount={openChecks}
            checks={<ChecksPanel groups={checkGroups} dismissed={dismissed} activeId={finding?.id} partial={checksCaveat}
              empty={rows.length ? "No problems found by the built-in checks." : "Analyze the drawing first. Checks compare the instruments with each other and with the drawing's tables."}
              onShow={showFinding}
              onDismiss={(id, dismiss) => setDismissed((current) => {
                const next = new Set(current);
                if (dismiss) next.add(id); else next.delete(id);
                return next;
              })} />}
            onResolve={(keep, reject) => {
              const set = new Set(reject.map((row) => row.id));
              const dropped = [...new Set(reject.map((row) => row.tag))].join(", ");
              commit(`Kept ${keep.tag}, rejected ${dropped}`, (current) => current.map((row) => set.has(row.id) ? { ...row, status: "rejected" } : row));
              selectOccurrence(keep, false);
            }}
            onNextConflict={() => {
              const list = disputedOrder;
              if (!list.length) return;
              const index = list.findIndex((row) => row.id === focusedId);
              selectOccurrence(list[(index + 1) % list.length]);
            }}
            history={{
              undo: past.at(-1)?.label, redo: future.at(-1)?.label, count: past.length,
              onUndo: undo, onRedo: redo, onUndoAll: () => setConfirm({ kind: "undoAll" }),
            }}
            empty={
              <div className="flex flex-wrap items-center gap-3 p-6 text-sm text-body">
                <p>{runActive ? "Detections appear here as each area finishes." : "Click Analyze drawing to detect instruments on every sheet."}</p>
                {drawing.demo_available && !rows.length && !runActive && (
                  <button className="control text-xs" disabled={Boolean(busy)} onClick={() => void loadDemo()}>{busy === "demo" ? "Loading…" : "Load offline example"}</button>
                )}
              </div>
            } />
        </> : (
          opening ? (
            <p className="m-auto flex items-center gap-2 text-sm text-body" role="status"><Spinner /> Opening drawing…</p>
          ) : (
            <StartScreen recent={recent} uploading={uploading} dragging={dragging} canUpload={canUpload}
              onChoose={() => input.current?.click()} onOpen={(item) => void openDrawing(item.id)}
              onRemove={(item) => setConfirm({ kind: "remove", item })} />
          )
        )}
      </main>

      {dragging && drawing && (
        <div className="pointer-events-none fixed inset-0 z-30 grid place-items-center bg-accent/10 backdrop-blur-[1px]">
          <p className="floating-panel px-5 py-3 text-sm font-medium">Drop to open a new drawing</p>
        </div>
      )}

      {uploadProgress && (
        <div className="floating-panel feedback-in fixed top-16 left-1/2 z-30 flex w-[min(92vw,380px)] -translate-x-1/2 items-center gap-3 px-4 py-3" aria-busy="true">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent/10 text-accent"><Spinner /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{uploadProgress.name}</p>
            <p className="mt-0.5 text-xs text-body" role="status">{uploadProgress.preparing ? "Preparing sheets…" : "Uploading drawing…"}</p>
            <progress className="upload-progress mt-2" aria-label="Upload progress" max={100} value={uploadProgress.percent ?? undefined} />
          </div>
        </div>
      )}

      <ConfirmDialog open={confirm?.kind === "stop"} title="Stop the analysis?" confirm="Stop analysis" cancel="Keep analyzing" danger
        onConfirm={() => void resolveStop(true)} onCancel={() => void resolveStop(false)}>
        <p>The analysis is paused while you decide.</p>
        <p>Stopping ends it now. Detections found so far are kept, and you can retry the remaining areas later.</p>
      </ConfirmDialog>
      <ConfirmDialog open={confirm?.kind === "reanalyze"} title="Analyze the drawing again?" confirm="Analyze again" cancel="Cancel"
        onConfirm={() => { setConfirm(undefined); void startAnalysis(); }} onCancel={() => setConfirm(undefined)}>
        <p>Every area is sent to Claude again, which uses API credits.</p>
        <p>Unreviewed AI detections are replaced. Rows you approved, corrected or rejected are kept.</p>
      </ConfirmDialog>
      <ConfirmDialog open={confirm?.kind === "remove"} title="Remove this drawing from history?" confirm="Remove" cancel="Cancel" danger
        onConfirm={() => { if (confirm?.kind === "remove") void confirmRemove(confirm.item); }} onCancel={() => setConfirm(undefined)}>
        <p><span className="font-medium text-ink">{confirm?.kind === "remove" ? confirm.item.name : ""}</span> and its review and analysis results are deleted from this computer.</p>
        <p>This can't be undone. Export to Excel first if you need the results.</p>
      </ConfirmDialog>
      <ConfirmDialog open={confirm?.kind === "undoAll"} title={`Undo all ${past.length} changes?`} confirm="Undo all" cancel="Cancel" danger
        onConfirm={undoAll} onCancel={() => setConfirm(undefined)}>
        <p>Every approval, rejection, correction and added instrument in this review is reverted, back to the detections as they arrived.</p>
        <p>You can bring changes back one at a time with Redo.</p>
      </ConfirmDialog>
      {drawing && (
        <ExportDialog open={exportOpen} rows={symbols} lines={lines} equipment={equipment} findings={checkTotal} pages={drawing.pages.map((item) => item.number)} drawingName={drawing.name}
          busy={busy === "export"} onExport={(options, fileName) => void exportWorkbook(options, fileName)} onClose={() => setExportOpen(false)} />
      )}
      {drawing && (
        <AddUnlocatedDialog open={addOpen} rows={listed} kind={kind} pages={drawing.pages.map((item) => item.number)} defaultPage={page?.number ?? 1}
          onSave={addUnlocated} onClose={() => setAddOpen(false)} />
      )}
      <DuplicateDialog file={duplicate?.file} matches={duplicate?.matches ?? []}
        onOpen={(item) => { setDuplicate(undefined); void openDrawing(item.id); }}
        onUploadAnyway={() => { const file = duplicate?.file; setDuplicate(undefined); if (file) void upload(file, "allow"); }}
        onCancel={() => setDuplicate(undefined)} />

      <Toast notice={notice} onDismiss={dismissNotice} bottom={drawing && !side ? drawer + 16 : undefined} right={drawing && side ? drawer + 16 : undefined} />
    </div>
  );
}
