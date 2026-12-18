import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { groupRows, normalizedTag, statusCounts, type PrefixGroup, type TagGroup } from "./instruments";
import { counted, weak, type ReviewRow, type SymbolShape } from "./review";
import { MOUNTING, checkTag, describeCode, loopOf, mounting } from "./tags";

export type Selection = { kind: "group"; key: string } | { kind: "tag"; key: string };
export type Update = Partial<Pick<ReviewRow, "tag" | "status" | "parts" | "description" | "nozzles" | "symbol" | "connected_to" | "note" | "details_edited" | "in_table">>;
export type View = "instruments" | "lines" | "equipment" | "checks";
const VIEWS: { key: View; label: string; title: string }[] = [
  { key: "instruments", label: "Instruments", title: "Instruments" }, { key: "lines", label: "Lines", title: "Pipe lines" },
  { key: "equipment", label: "Equipment", title: "Equipment" }, { key: "checks", label: "Checks", title: "Drawing checks" },
];
type Edit = { key: string; ids: string[]; value: string; label: string; details?: { symbol: SymbolShape | ""; connected_to: string; note: string }; before?: string };

const MOUNTS: SymbolShape[] = ["circle", "circle_line", "circle_in_square", "diamond_in_square", "diamond"];
/** The mounting choice a row's shape stands for; a valve is field-mounted like a plain bubble. */
const mountChoice = (row?: ReviewRow): SymbolShape | "" => {
  const place = row && mounting(row.symbol, row.tag, row.details_edited);
  return MOUNTS.find((shape) => MOUNTING[shape] === place) ?? "";
};
const distinct = (values: (string | undefined)[]) => [...new Set(values.filter(Boolean))].join("; ");

export const DRAWER_HEADER = 52;

export type UndoControls = {
  undo?: string; // label of the change undo would revert
  redo?: string;
  count: number;
  onUndo: () => void;
  onRedo: () => void;
  onUndoAll: () => void;
};
/** Width of the side panel when it is minimized to a strip. */
export const SIDE_STRIP = 44;
export type Layout = "bottom" | "side";

/** Places where readings disagree; each pair is counted once. */
function conflictCount(disputed: Map<string, ReviewRow[]>) {
  const pairs = new Set<string>();
  for (const [id, others] of disputed) for (const other of others) pairs.add([id, other.id].sort().join("|"));
  return pairs.size;
}

/** Review hints from the tag dictionary and from disagreeing reads. */
function TagFlags({ tag, disputed, short, single }: { tag: string; disputed: boolean; short?: string; single: boolean }) {
  const problem = checkTag(tag) ?? short;
  return (
    <>
      {problem && <span className="pill bg-amber-500/12 text-amber-700 dark:text-amber-300" title={`${problem}. Check the tag against the drawing.`}>Check tag</span>}
      {disputed && <span className="pill bg-red-500/12 text-red-700 dark:text-red-300" title="Another reading exists at the same place. Open the locations to compare.">Conflict</span>}
      {single && <span className="pill bg-amber-500/12 text-amber-700 dark:text-amber-300" title="Only some of the areas that show this symbol reported it. Check it against the drawing.">Seen once</span>}
    </>
  );
}

function StatusSummary({ rows }: { rows: ReviewRow[] }) {
  const counts = statusCounts(rows);
  return (
    <span className="flex flex-wrap gap-1">
      {counts.pending > 0 && <span className="pill bg-amber-500/12 text-amber-700 dark:text-amber-300">{counts.pending} pending</span>}
      {counts.approved > 0 && <span className="pill bg-success/10 text-success">{counts.approved} approved</span>}
      {counts.rejected > 0 && <span className="pill bg-danger/10 text-danger">{counts.rejected} rejected</span>}
    </span>
  );
}

function Chevron({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <button className="grid size-6 shrink-0 place-items-center rounded text-body hover:bg-canvas" aria-expanded={open} aria-label={label}
      onClick={(event) => { event.stopPropagation(); onClick(); }}>
      <span className={`inline-block text-[10px] transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true">▶</span>
    </button>
  );
}

export function ResultsDrawer({
  rows, selection, focusedId, expanded, onToggle, onExpandAll, size, onResize, maxSize, layout, searchRef,
  onSelectGroup, onSelectTag, onSelectOccurrence, onUpdate, onDelete, onAddLocation, onPlace, onAddUnlocated, history, empty,
  disputed, onResolve, onNextConflict, agreement, short, attention, connection, view, onView, checkCount, checks, onMessage, listed, list,
}: {
  rows: ReviewRow[];
  /** Pipe lines and equipment, which have lists of their own. */
  listed: { lines: ReviewRow[]; equipment: ReviewRow[] };
  list: (view: "lines" | "equipment", query: string) => ReactNode;
  selection?: Selection;
  focusedId?: string;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  onExpandAll: (keys: string[] | null) => void;
  /** Height at the bottom, width at the side. */
  size: number;
  onResize: (size: number) => void;
  maxSize: number;
  layout: Layout;
  searchRef: RefObject<HTMLInputElement | null>;
  onSelectGroup: (group: PrefixGroup) => void;
  onSelectTag: (tag: TagGroup) => void;
  onSelectOccurrence: (tag: TagGroup, row: ReviewRow) => void;
  onUpdate: (ids: string[], update: Update) => void;
  /** Remove rows the engineer added. Detections are rejected instead. */
  onDelete: (ids: string[]) => void;
  onAddLocation: (tag: TagGroup) => void;
  onPlace: (row: ReviewRow) => void;
  onAddUnlocated: () => void;
  history: UndoControls;
  empty: ReactNode;
  /** Rows that another row reads differently at the same place, with those rows. */
  disputed: Map<string, ReviewRow[]>;
  /** Keep one reading of a disputed symbol and reject the others. */
  onResolve: (keep: ReviewRow, reject: ReviewRow[]) => void;
  onNextConflict: () => void;
  /** How many areas reported a symbol, of those that had it in view. */
  agreement: (row: ReviewRow) => { seen: number; of: number } | null;
  /** Tags whose number looks cut short, by normalized tag. */
  short: Map<string, string>;
  /** Rows worth a second look, with the reasons. */
  attention: Map<string, string[]>;
  connection: (row: ReviewRow) => string;
  view: View;
  onView: (view: View) => void;
  checkCount: number;
  checks: ReactNode;
  /** Tell the engineer why something can't be done, with a way forward. */
  onMessage: (title: string, detail: string, action?: { label: string; onClick: () => void }) => void;
}) {
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState<Edit>();
  const [onlyAttention, setOnlyAttention] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const resize = useRef<{ start: number; size: number }>(undefined);
  const side = layout === "side";
  const minSize = side ? SIDE_STRIP : DRAWER_HEADER;
  const attentionRows = onlyAttention ? rows.filter((row) => attention.has(row.id)) : rows;
  const groups = groupRows(attentionRows, query);
  const filtered = Boolean(query) || onlyAttention;
  const tags = groups.reduce((sum, group) => sum + group.tags.length, 0);
  const counts = statusCounts(rows.filter((row) => !row.in_table));
  const countOf = (items: ReviewRow[]) => items.filter(counted).length;
  const collapsed = size <= minSize + 4;
  const restored = Math.min(Math.max(side ? 420 : 280, maxSize * 0.4), maxSize);
  const maximized = size >= maxSize - 2;
  const toggle = () => onResize(collapsed ? restored : minSize);

  // Bring a row selected on the drawing into view.
  const revealKey = focusedId ?? (selection ? `${selection.kind}:${selection.key}` : undefined);
  useEffect(() => {
    if (!revealKey) return;
    const frame = requestAnimationFrame(() => {
      body.current?.querySelector(`[data-reveal="${CSS.escape(revealKey)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [revealKey]);

  // The last row needing a look was handled: go back to the full list.
  useEffect(() => { if (!attention.size) setOnlyAttention(false); }, [attention.size]);

  function editor(key: string, ids: string[]) {
    if (edit?.key !== key) return null;
    const details = edit.details;
    const setDetails = (change: Partial<NonNullable<Edit["details"]>>) => details && setEdit({ ...edit, details: { ...details, ...change } });
    return (
      <form className="flex flex-wrap items-center gap-1.5" onClick={(event) => event.stopPropagation()} onSubmit={(event) => {
        event.preventDefault();
        const tag = edit.value.trim();
        if (!tag) return;
        const changed = details && JSON.stringify(details) !== edit.before;
        // Only pending rows change, and they stay pending: approving is a separate step.
        const open = rows.filter((row) => ids.includes(row.id) && row.status === "pending");
        const renamed = open.some((row) => row.tag !== tag);
        if (open.length && (renamed || changed)) onUpdate(open.map((row) => row.id), {
          ...(renamed ? { tag } : {}),
          ...(changed ? { symbol: details.symbol || null, connected_to: details.connected_to.trim(), note: details.note.trim(), details_edited: true } : {}),
        });
        setEdit(undefined);
      }}>
        <input autoFocus className="control h-7 w-36 px-2 py-0 font-mono text-xs" aria-label="Corrected tag" maxLength={80} required
          value={edit.value} onChange={(event) => setEdit({ ...edit, value: event.target.value })}
          onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setEdit(undefined); } }} />
        {details && <>
          <select className="control h-7 px-1.5 py-0 text-xs" aria-label="Mounted" value={details.symbol} onChange={(event) => setDetails({ symbol: event.target.value as SymbolShape | "" })}>
            <option value="">Mounting unknown</option>
            {MOUNTS.map((shape) => <option key={shape} value={shape}>{MOUNTING[shape]}</option>)}
          </select>
          <input className="control h-7 w-44 px-2 py-0 text-xs" aria-label="Connected to" placeholder="Connected to" maxLength={200}
            value={details.connected_to} onChange={(event) => setDetails({ connected_to: event.target.value })} />
          <input className="control h-7 w-44 px-2 py-0 text-xs" aria-label="Notes" placeholder="Notes" maxLength={500}
            value={details.note} onChange={(event) => setDetails({ note: event.target.value })} />
        </>}
        <button className="mini-button" type="submit" disabled={!edit.value.trim()}>Save</button>
        <button className="mini-button" type="button" onClick={() => setEdit(undefined)}>Cancel</button>
      </form>
    );
  }

  /** Open the edit form, replacing one left open elsewhere unless it has unsaved changes. */
  function startEdit(next: Edit) {
    const dirty = edit && (edit.value !== edit.label || (edit.details && JSON.stringify(edit.details) !== edit.before));
    if (!dirty) { setEdit(next); return; }
    onMessage(`Unsaved changes to ${edit.label}`, `Save or cancel them before editing ${next.label}.`,
      { label: "Discard changes", onClick: () => setEdit(next) });
  }

  function actions(key: string, label: string, all: ReviewRow[], tag?: TagGroup) {
    const location = !tag && key === all[0]?.id ? all[0] : undefined;
    const items = location ? all : all.filter((row) => !row.in_table);
    if (!items.length) return null;
    const live = items.filter((row) => row.status !== "rejected");
    const pending = items.filter((row) => row.status === "pending");
    if (edit?.key === key) return editor(key, edit.ids);
    const every = items.length > 1 ? " all" : "";
    const single = !tag && items.length === 1 ? items[0] : undefined;
    // The side panel is narrow, so actions become icon buttons there.
    const button = (text: string, icon: string, onClick: () => void, extra = "", disabled = false) => (
      <button className={`mini-button ${side ? "w-7 px-0" : ""} ${extra}`} disabled={disabled} onClick={onClick}
        aria-label={`${text} ${label}`} title={side ? text : undefined}>
        {side ? <span aria-hidden="true">{icon}</span> : text}
      </button>
    );
    // Approved rows are locked. The button still answers a click, to say how to change one.
    const locked = (name: string, approved: ReviewRow[]) => {
      const ids = approved.map((row) => row.id);
      const own = approved.every((row) => row.source === "manual");
      return (
        <button className={`mini-button cursor-not-allowed opacity-40 ${side ? "w-7 px-0" : ""}`} aria-disabled="true" aria-label={`Edit ${name}`}
          title={own ? "Approved. Move it back to pending to edit it." : "Approved. Reject it first to edit it."}
          onClick={() => own
            ? onMessage(`${name} is approved`, "Move it back to pending to edit it, then approve it again.",
              { label: "Move to pending", onClick: () => onUpdate(ids, { status: "pending" }) })
            : onMessage(`${name} is approved`, "To change it, reject it, then restore it. It becomes pending, so you can edit it and approve it again.",
              { label: "Reject", onClick: () => onUpdate(ids, { status: "rejected" }) })}>
          {side ? <span aria-hidden="true">✎</span> : "Edit"}
        </button>
      );
    };
    return (
      <span className={`row-actions flex justify-end ${side ? "gap-0" : "gap-1"}`} onClick={(event) => event.stopPropagation()}>
        {location?.in_table ? (
          button("Count as a symbol", "↺", () => onUpdate([location.id], { in_table: false }))
        ) : live.length === 0 ? (
          button("Restore", "↺", () => onUpdate(items.map((row) => row.id), { status: "pending" }))
        ) : (
          <>
            {tag && button("Add location", "+", () => onAddLocation(tag))}
            {single?.bbox === null && button("Mark on drawing", "⌖", () => onPlace(single), "text-accent")}
            {location?.bbox && button("Only in a table", "▤", () => onUpdate([location.id], { in_table: true }))}
            {pending.length > 0 && button(`Approve${every}`, "✓", () => onUpdate(pending.map((row) => row.id), { status: "approved" }), "text-success")}
            {(location || tag) && (pending.length > 0 ? button("Edit", "✎", () => {
              const details = {
                symbol: mountChoice(pending.find((row) => row.symbol)), connected_to: distinct(pending.map(connection)), note: distinct(pending.map((row) => row.note)),
              };
              startEdit({ key, ids: pending.map((row) => row.id), value: label, label, details, before: JSON.stringify(details) });
            }) : locked(label, live))}
            {single?.source === "manual"
              ? button("Delete", "⌫", () => onDelete([single.id]), "text-danger")
              : button(`Reject${live.length > 1 ? " all" : ""}`, "✕", () => onUpdate(live.map((row) => row.id), { status: "rejected" }), "text-danger")}
          </>
        )}
      </span>
    );
  }

  /** Mounting, connection and notes, over the locations that count. */
  function facts(items: ReviewRow[]) {
    const live = items.filter(counted);
    const used = live.length ? live : items;
    return {
      mounted: distinct(used.map((row) => mounting(row.symbol, row.tag, row.details_edited))),
      connected: distinct(used.map(connection)),
      note: distinct(used.map((row) => row.note)),
    };
  }
  const factCells = (items?: ReviewRow[]) => {
    if (side) return null;
    const value = items && facts(items);
    return (["mounted", "connected", "note"] as const).map((key) => (
      <td key={key} className="max-w-52 truncate px-3 py-1.5 text-xs" title={value?.[key] || undefined}>{value?.[key]}</td>
    ));
  };
  const factLine = (items: ReviewRow[]) => {
    const { mounted, connected, note } = facts(items);
    const text = [mounted, connected, note].filter(Boolean).join(" · ");
    return side && text ? <span className="mt-0.5 block text-xs leading-snug text-body">{text}</span> : null;
  };

  const handle = (
    <div className={`drawer-handle absolute z-10 ${side ? "inset-y-0 -left-1.5 w-3 cursor-col-resize" : "inset-x-0 -top-1.5 h-3 cursor-row-resize"}`}
      role="separator" aria-orientation={side ? "vertical" : "horizontal"}
      aria-label="Resize instrument register" aria-valuenow={Math.round(size)} aria-valuemin={minSize} aria-valuemax={Math.round(maxSize)} tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        resize.current = { start: side ? event.clientX : event.clientY, size };
      }}
      onPointerMove={(event) => {
        if (!resize.current) return;
        const delta = resize.current.start - (side ? event.clientX : event.clientY);
        onResize(Math.min(maxSize, Math.max(minSize, resize.current.size + delta)));
      }}
      onPointerUp={() => { resize.current = undefined; }}
      onDoubleClick={toggle}
      onKeyDown={(event) => {
        const grow = side ? "ArrowLeft" : "ArrowUp";
        const shrink = side ? "ArrowRight" : "ArrowDown";
        if (event.key === grow) onResize(Math.min(maxSize, size + 40));
        else if (event.key === shrink) onResize(Math.max(minSize, size - 40));
        else return;
        event.preventDefault();
      }}>
      <span className={`block rounded-full bg-line ${side ? "absolute top-1/2 left-1 h-10 w-1 -translate-y-1/2" : "mx-auto mt-1 h-1 w-10"}`} />
    </div>
  );

  const shown = view === "lines" || view === "equipment" ? listed[view] : undefined;
  const live = shown?.filter((row) => row.status !== "rejected") ?? [];
  const unique = (items: ReviewRow[]) => new Set(items.map((row) => normalizedTag(row.tag))).size;
  const listKeys = [...new Set(shown?.map((row) => `tag:${normalizedTag(row.tag)}`))];
  const openListed = live.filter((row) => row.status === "pending").length;
  const tabCount = (key: View) => key === "checks" ? checkCount
    : unique(key === "instruments" ? rows.filter(counted) : listed[key].filter((row) => row.status !== "rejected"));
  const summary = view === "checks" ? null : shown ? (
    <span className="text-xs text-body">
      {unique(live)} unique · {live.length} {live.length === 1 ? "place" : "places"}
      {openListed > 0 && ` · ${openListed} pending`}
    </span>
  ) : (
    <span className="text-xs text-body">
      {new Set(rows.filter(counted).map((row) => normalizedTag(row.tag))).size} unique · {countOf(rows)} occurrences
      {counts.pending > 0 && ` · ${counts.pending} pending`}
    </span>
  );

  // Side panel minimized to a strip.
  if (side && collapsed) {
    return (
      <section className="relative flex shrink-0 flex-col items-center border-l border-line bg-surface py-2" style={{ width: size }} aria-label="Instrument register">
        {handle}
        <button className="tool-button size-8" title="Show register" aria-label="Show register" onClick={toggle}>‹</button>
        <button className="mt-2 flex flex-1 items-start justify-center text-sm font-semibold [writing-mode:vertical-rl]" onClick={toggle} aria-expanded={false}>
          Instruments · {countOf(rows)}
        </button>
      </section>
    );
  }

  return (
    <section className={`relative flex shrink-0 flex-col bg-surface ${side ? "border-l border-line" : "border-t border-line"}`}
      style={side ? { width: size } : { height: size }} aria-label="Instrument register">
      {handle}

      <header className={`flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 ${side ? "py-2" : ""}`} style={{ minHeight: DRAWER_HEADER }}>
        <button className="flex items-baseline gap-2 text-left" onClick={toggle} aria-expanded={!collapsed}>
          <h2 className="text-sm font-semibold">{VIEWS.find((item) => item.key === view)!.title}</h2>
          {summary}
        </button>
        <div className="flex rounded-md bg-canvas p-0.5 text-xs" role="group" aria-label="Register view">
          {VIEWS.map(({ key: item, label }) => (
            <button key={item} className={`rounded px-2 py-1 font-medium ${view === item ? "bg-surface shadow-sm" : "text-body"}`} aria-pressed={view === item}
              onClick={() => { onView(item); if (collapsed) onResize(restored); }}>
              {label}{tabCount(item) > 0 && <span className="ml-1 font-mono tabular-nums">{tabCount(item)}</span>}
            </button>
          ))}
        </div>
        {view === "instruments" && attention.size > 0 && (
          <button className={`pill font-medium ${onlyAttention ? "bg-amber-500 text-black" : "bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"}`}
            aria-pressed={onlyAttention} title="Show only rows with a conflict, an unusual tag, or a symbol that one area missed"
            onClick={() => setOnlyAttention(!onlyAttention)}>
            Needs a look · {attention.size}{onlyAttention && " ×"}
          </button>
        )}
        {view === "instruments" && !attention.size && rows.length > 0 && (
          <span className="pill bg-canvas text-body" title="The app found no conflicts, unusual tags or symbols that an area missed. Pending rows still need your approval.">
            ✓ No doubtful reads
          </span>
        )}
        {!shown && disputed.size > 0 && (
          <button className="pill bg-red-500/12 font-medium text-red-700 hover:bg-red-500/20 dark:text-red-300"
            title="Symbols that overlapping areas read as different tags. Show the next one." onClick={onNextConflict}>
            {conflictCount(disputed)} {conflictCount(disputed) === 1 ? "conflict" : "conflicts"} · next ›
          </button>
        )}
        <label hidden={view === "checks"} className={`relative min-w-40 flex-1 ${side ? "order-last basis-full" : "ml-auto sm:max-w-72"}`}>
          <span className="sr-only">Search instrument IDs</span>
          <input ref={searchRef} className="control h-8 w-full py-0 pr-14 font-mono text-xs" placeholder={view === "lines" ? "Search line number…" : view === "equipment" ? "Search tag or name…" : "Search ID…"} value={query}
            onFocus={() => { if (collapsed) onResize(restored); }}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { setQuery(""); event.currentTarget.blur(); } }} />
          <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-line px-1 font-mono text-[10px] text-body">Ctrl K</kbd>
        </label>
        <div className={`flex items-center gap-0.5 ${side ? "ml-auto" : ""}`}>
          <button className="mini-button" title="Undo (Ctrl+Z)" aria-label={history.undo ? `Undo: ${history.undo}` : "Undo"} disabled={!history.undo} onClick={history.onUndo}>
            <span aria-hidden="true">↶</span>{side ? "" : " Undo"}
          </button>
          <button className="mini-button" title="Redo (Ctrl+Shift+Z)" aria-label={history.redo ? `Redo: ${history.redo}` : "Redo"} disabled={!history.redo} onClick={history.onRedo}>
            <span aria-hidden="true">↷</span>{side ? "" : " Redo"}
          </button>
          <button className="mini-button text-danger" disabled={history.count < 2} title="Undo every change in this review" onClick={history.onUndoAll}>Undo all</button>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <button className="mini-button" title={`Add ${view === "lines" ? "a pipe line" : view === "equipment" ? "equipment" : "an instrument"} without marking it`} onClick={onAddUnlocated}>+ Add{side ? "" : view === "lines" ? " line" : view === "equipment" ? " equipment" : " instrument"}</button>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <button className="mini-button" disabled={view === "checks" || !(shown ? listKeys : groups).length} onClick={() => onExpandAll(shown ? listKeys : groups.map((group) => `group:${group.key}`))}>Expand all</button>
          <button className="mini-button" disabled={!expanded.size} onClick={() => onExpandAll(null)}>Collapse all</button>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <button className="tool-button" title={collapsed ? "Show register" : "Minimize register"} aria-label={collapsed ? "Show register" : "Minimize register"}
            onClick={toggle}>{side ? "›" : collapsed ? "▴" : "▾"}</button>
          <button className="tool-button" title={maximized ? "Restore size" : "Maximize register"} aria-label={maximized ? "Restore size" : "Maximize register"}
            onClick={() => onResize(maximized ? restored : maxSize)}>{maximized ? "❐" : "□"}</button>
        </div>
      </header>

      {!collapsed && (
        <div ref={body} className="min-h-0 flex-1 overflow-auto overscroll-contain border-t border-line">
          {view === "checks" ? checks : view !== "instruments" ? list(view, query) : rows.length === 0 ? empty : groups.length === 0 ? (
            <p className="p-6 text-sm text-body">No instrument IDs match “{query}”.</p>
          ) : (
            <table className={`w-full border-collapse text-left text-sm ${side ? "table-fixed" : ""}`}>
              <thead className="sticky top-0 z-[1] bg-surface text-xs text-body shadow-[0_1px_0_var(--color-line)]">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Type / ID / location</th>
                  {!side && <>
                    <th scope="col" className="w-20 px-3 py-2 font-medium">Loop</th>
                    <th scope="col" className="px-3 py-2 font-medium">Mounted</th>
                    <th scope="col" className="px-3 py-2 font-medium">Connected to</th>
                    <th scope="col" className="px-3 py-2 font-medium">Notes</th>
                    <th scope="col" className="w-24 px-3 py-2 text-right font-medium">Unique IDs</th>
                  </>}
                  <th scope="col" className={`${side ? "w-14" : "w-28"} px-3 py-2 text-right font-medium`}>{side ? "Occ." : "Occurrences"}</th>
                  <th scope="col" className={`${side ? "w-26" : "w-56"} px-3 py-2 font-medium`}>Review</th>
                  <th scope="col" className={`${side ? "w-34" : "w-64"} px-4 py-2 text-right font-medium`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => {
                  const groupKey = `group:${group.key}`;
                  const groupOpen = expanded.has(groupKey) || filtered;
                  const groupRowsList = group.tags.flatMap((tag) => tag.occurrences);
                  const groupSelected = selection?.kind === "group" && selection.key === group.key;
                  return [
                    <tr key={groupKey} data-reveal={groupKey}
                      className={`register-row cursor-pointer border-b border-line ${groupSelected ? "bg-accent/10" : "hover:bg-canvas"}`}
                      onClick={() => onSelectGroup(group)}>
                      <td className="px-2 py-1.5">
                        <span className="flex items-center gap-1.5">
                          <Chevron open={groupOpen} label={`${groupOpen ? "Collapse" : "Expand"} ${group.prefix}`} onClick={() => onToggle(groupKey)} />
                          <span className="size-2.5 shrink-0 rounded-full" style={{ background: group.type.color }} aria-hidden="true" />
                          <span className="font-mono font-semibold">{group.prefix}</span>
                          <span className="min-w-0 truncate text-xs text-body" title={`${describeCode(group.prefix) ?? "Unknown letter code"} · ${group.type.label}`}>
                            {describeCode(group.prefix) ?? group.type.label}{side && ` · ${group.tags.length} ID${group.tags.length === 1 ? "" : "s"}`}
                          </span>
                        </span>
                      </td>
                      {!side && <td colSpan={4} />}
                      {!side && <td className="px-3 py-1.5 text-right font-mono tabular-nums">{group.tags.length}</td>}
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{countOf(groupRowsList)}</td>
                      <td className="px-3 py-1.5"><StatusSummary rows={groupRowsList.filter((row) => !row.in_table)} /></td>
                      <td className={side ? "px-2 py-1.5" : "px-4 py-1.5"}>{actions(groupKey, group.prefix, groupRowsList)}</td>
                    </tr>,
                    ...(!groupOpen ? [] : group.tags.flatMap((tag) => {
                      const tagKey = `tag:${tag.key}`;
                      const tagOpen = expanded.has(tagKey);
                      const tagSelected = selection?.kind === "tag" && selection.key === tag.key;
                      return [
                        <tr key={tagKey} data-reveal={tagKey}
                          className={`register-row cursor-pointer border-b border-line ${tagSelected ? "bg-accent/10" : "hover:bg-canvas"}`}
                          onClick={() => onSelectTag(tag)}>
                          <td className="py-1.5 pr-2 pl-9">
                            <span className="flex items-center gap-1.5">
                              <Chevron open={tagOpen} label={`${tagOpen ? "Hide" : "Show"} locations of ${tag.tag}`} onClick={() => onToggle(tagKey)} />
                              {edit?.key === tagKey ? editor(tagKey, edit.ids)
                                : <span className={`font-mono font-medium ${tag.occurrences.every((row) => row.status === "rejected") ? "text-body line-through" : "text-accent"}`}>{tag.tag}</span>}
                              {edit?.key !== tagKey && <TagFlags tag={tag.tag} disputed={tag.occurrences.some((row) => disputed.has(row.id))}
                                short={short.get(tag.key)} single={tag.occurrences.some((row) => !row.in_table && row.status === "pending" && weak(agreement(row)))} />}
                            </span>
                            {edit?.key !== tagKey && <span className="block pl-7">{factLine(tag.occurrences)}</span>}
                          </td>
                          {!side && <td className="px-3 py-1.5 font-mono text-xs">{loopOf(tag.tag)}</td>}
                          {factCells(tag.occurrences)}
                          {!side && <td className="px-3 py-1.5" />}
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">{countOf(tag.occurrences)}</td>
                          <td className="px-3 py-1.5"><StatusSummary rows={tag.occurrences.filter((row) => !row.in_table)} /></td>
                          <td className={side ? "px-2 py-1.5" : "px-4 py-1.5"}>{edit?.key === tagKey ? null : actions(tagKey, tag.tag, tag.occurrences, tag)}</td>
                        </tr>,
                        ...(!tagOpen ? [] : [...tag.occurrences].sort((a, b) => Number(Boolean(a.in_table)) - Number(Boolean(b.in_table))).map((row, index) => {
                          const rowKey = row.id;
                          const focused = focusedId === row.id;
                          return (
                            <tr key={rowKey} data-reveal={rowKey}
                              className={`register-row cursor-pointer border-b border-line text-xs ${focused ? "bg-accent/15" : "hover:bg-canvas"}`}
                              onClick={() => onSelectOccurrence(tag, row)}>
                              <td className="py-1.5 pr-2 pl-[4.75rem]">
                                {edit?.key === rowKey ? editor(rowKey, [row.id]) : (
                                  <span className="flex flex-wrap items-center gap-2">
                                    <span className={row.status === "rejected" ? "text-body line-through" : ""}>{row.in_table ? "In a table" : `Location ${index + 1}`}</span>
                                    <span className="text-body">Sheet {row.page}</span>
                                    <span className="pill bg-canvas text-body">{row.source === "demo" ? "Offline example" : row.source === "manual" ? "Added by you" : "AI"}</span>
                                    {(() => {
                                      const value = agreement(row);
                                      if (row.in_table || !value || value.of < 2) return null;
                                      const doubt = weak(value);
                                      return (
                                        <span className={`pill ${doubt ? "bg-amber-500/12 text-amber-700 dark:text-amber-300" : "bg-success/10 text-success"}`}
                                          title={doubt ? `${value.of} overlapping areas show this symbol but only ${value.seen} reported it.` : `${value.seen} of ${value.of} overlapping areas read this tag separately.`}>
                                          {doubt ? "" : "✓ "}Seen {value.seen} of {value.of}
                                        </span>
                                      );
                                    })()}
                                    {!row.bbox && <span className="pill bg-amber-500/12 text-amber-700 dark:text-amber-300" title="Not marked on the drawing">Unlocated</span>}
                                    {row.tag !== row.original_tag && <span className="text-body">read as <span className="font-mono">{row.original_tag}</span></span>}
                                    {disputed.has(row.id) && (() => {
                                      const others = disputed.get(row.id)!;
                                      return (
                                        <span className="flex flex-wrap items-center gap-1.5 rounded-md bg-red-500/8 px-1.5 py-1 text-red-700 dark:text-red-300"
                                          onClick={(event) => event.stopPropagation()}>
                                          <span title="An overlapping area read this symbol differently.">Also read as{" "}
                                            <span className="font-mono">{[...new Set(others.map((other) => other.tag))].join(", ")}</span></span>
                                          <button className="mini-button border border-line bg-surface" title={`Keep ${row.tag} and reject the other reading`}
                                            onClick={() => onResolve(row, others)}>Keep <span className="font-mono">{row.tag}</span></button>
                                          {others.map((other) => (
                                            <button key={other.id} className="mini-button border border-line bg-surface" title={`Keep ${other.tag} and reject ${row.tag}`}
                                              onClick={() => onResolve(other, [row, ...others.filter((item) => item.id !== other.id)])}>
                                              Keep <span className="font-mono">{other.tag}</span>
                                            </button>
                                          ))}
                                        </span>
                                      );
                                    })()}
                                  </span>
                                )}
                                {edit?.key !== rowKey && !row.in_table && tag.occurrences.length > 1 && factLine([row])}
                              </td>
                              {!side && <td />}
                              {factCells(!row.in_table && tag.occurrences.length > 1 ? [row] : undefined)}
                              {!side && <td className="px-3 py-1.5" />}
                              <td className="px-3 py-1.5" />
                              <td className="px-3 py-1.5">{row.in_table ? <span className="pill bg-canvas text-body" title="The tag is printed in a table here. It is not a symbol, so it is not counted or exported.">Not counted</span> : <StatusSummary rows={[row]} />}</td>
                              <td className={side ? "px-2 py-1.5" : "px-4 py-1.5"}>{edit?.key === rowKey ? null : actions(rowKey, row.tag, [row])}</td>
                            </tr>
                          );
                        })),
                      ];
                    })),
                  ];
                })}
              </tbody>
              <tfoot className="sticky bottom-0 bg-surface text-xs shadow-[0_-1px_0_var(--color-line)]">
                <tr>
                  <td className="px-4 py-2 font-medium">Total{filtered && " (filtered)"}</td>
                  {!side && <td colSpan={4} />}
                  {!side && <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{tags}</td>}
                  <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{groups.reduce((sum, group) => sum + countOf(group.tags.flatMap((tag) => tag.occurrences)), 0)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
