import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { groupRows, statusCounts, type PrefixGroup, type TagGroup } from "./instruments";
import type { ReviewRow } from "./review";

export type Selection = { kind: "group"; key: string } | { kind: "tag"; key: string };
type Update = Partial<Pick<ReviewRow, "tag" | "status">>;

export const DRAWER_HEADER = 52;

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
  rows, selection, focusedId, expanded, onToggle, onExpandAll, height, onResize, maxHeight, searchRef,
  onSelectGroup, onSelectTag, onSelectOccurrence, onUpdate, empty,
}: {
  rows: ReviewRow[];
  selection?: Selection;
  focusedId?: string;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  onExpandAll: (keys: string[] | null) => void;
  height: number;
  onResize: (height: number) => void;
  maxHeight: number;
  searchRef: RefObject<HTMLInputElement | null>;
  onSelectGroup: (group: PrefixGroup) => void;
  onSelectTag: (tag: TagGroup) => void;
  onSelectOccurrence: (tag: TagGroup, row: ReviewRow) => void;
  onUpdate: (ids: string[], update: Update) => void;
  empty: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState<{ key: string; ids: string[]; value: string }>();
  const body = useRef<HTMLDivElement>(null);
  const resize = useRef<{ start: number; height: number }>(undefined);
  const groups = groupRows(rows, query);
  const tags = groups.reduce((sum, group) => sum + group.tags.length, 0);
  const counts = statusCounts(rows);
  const collapsed = height <= DRAWER_HEADER + 4;
  const restored = Math.min(Math.max(280, maxHeight * 0.4), maxHeight);

  // Bring a row selected on the drawing into view.
  const revealKey = focusedId ?? (selection ? `${selection.kind}:${selection.key}` : undefined);
  useEffect(() => {
    if (!revealKey) return;
    const frame = requestAnimationFrame(() => {
      body.current?.querySelector(`[data-reveal="${CSS.escape(revealKey)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [revealKey]);

  function editor(key: string, ids: string[]) {
    if (edit?.key !== key) return null;
    return (
      <form className="flex items-center gap-1.5" onClick={(event) => event.stopPropagation()} onSubmit={(event) => {
        event.preventDefault();
        const tag = edit.value.trim();
        if (!tag) return;
        onUpdate(ids, { tag, status: "approved" });
        setEdit(undefined);
      }}>
        <input autoFocus className="control h-7 w-36 px-2 py-0 font-mono text-xs" aria-label="Corrected tag" maxLength={80} required
          value={edit.value} onChange={(event) => setEdit({ ...edit, value: event.target.value })}
          onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setEdit(undefined); } }} />
        <button className="mini-button" type="submit" disabled={!edit.value.trim()}>Save</button>
        <button className="mini-button" type="button" onClick={() => setEdit(undefined)}>Cancel</button>
      </form>
    );
  }

  function actions(key: string, label: string, items: ReviewRow[]) {
    const live = items.filter((row) => row.status !== "rejected");
    const pending = items.filter((row) => row.status === "pending");
    if (edit?.key === key) return editor(key, live.map((row) => row.id));
    return (
      <span className="row-actions flex justify-end gap-1" onClick={(event) => event.stopPropagation()}>
        {live.length === 0 ? (
          <button className="mini-button" onClick={() => onUpdate(items.map((row) => row.id), { status: "pending" })}>Restore</button>
        ) : (
          <>
            {pending.length > 0 && <button className="mini-button" onClick={() => onUpdate(pending.map((row) => row.id), { status: "approved" })}>
              Approve{items.length > 1 ? " all" : ""}
            </button>}
            <button className="mini-button" disabled={Boolean(edit)} onClick={() => setEdit({ key, ids: live.map((row) => row.id), value: label })}>Edit</button>
            <button className="mini-button text-danger" onClick={() => onUpdate(live.map((row) => row.id), { status: "rejected" })}>
              Reject{live.length > 1 ? " all" : ""}
            </button>
          </>
        )}
      </span>
    );
  }

  return (
    <section className="relative flex shrink-0 flex-col border-t border-line bg-surface" style={{ height }} aria-label="Instrument register">
      <div className="drawer-handle absolute -top-1.5 inset-x-0 z-10 h-3 cursor-row-resize" role="separator" aria-orientation="horizontal"
        aria-label="Resize instrument register" aria-valuenow={Math.round(height)} aria-valuemin={DRAWER_HEADER} aria-valuemax={Math.round(maxHeight)} tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          resize.current = { start: event.clientY, height };
        }}
        onPointerMove={(event) => {
          if (!resize.current) return;
          onResize(Math.min(maxHeight, Math.max(DRAWER_HEADER, resize.current.height + resize.current.start - event.clientY)));
        }}
        onPointerUp={() => { resize.current = undefined; }}
        onDoubleClick={() => onResize(collapsed ? restored : DRAWER_HEADER)}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") onResize(Math.min(maxHeight, height + 40));
          else if (event.key === "ArrowDown") onResize(Math.max(DRAWER_HEADER, height - 40));
          else return;
          event.preventDefault();
        }}>
        <span className="mx-auto mt-1 block h-1 w-10 rounded-full bg-line" />
      </div>

      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4" style={{ minHeight: DRAWER_HEADER }}>
        <button className="flex items-baseline gap-2 text-left" onClick={() => onResize(collapsed ? restored : DRAWER_HEADER)} aria-expanded={!collapsed}>
          <h2 className="text-sm font-semibold">Instruments</h2>
          <span className="text-xs text-body">
            {new Set(rows.map((row) => row.tag.toUpperCase().replace(/[\s-]/g, ""))).size} unique · {rows.length} occurrences
            {counts.pending > 0 && ` · ${counts.pending} pending`}
          </span>
        </button>
        <label className="relative ml-auto min-w-40 flex-1 sm:max-w-72">
          <span className="sr-only">Search instrument IDs</span>
          <input ref={searchRef} className="control h-8 w-full py-0 pr-14 font-mono text-xs" placeholder="Search ID…" value={query}
            onFocus={() => { if (collapsed) onResize(restored); }}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { setQuery(""); event.currentTarget.blur(); } }} />
          <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-line px-1 font-mono text-[10px] text-body">Ctrl K</kbd>
        </label>
        <div className="flex items-center gap-0.5">
          <button className="mini-button" disabled={!groups.length} onClick={() => onExpandAll(groups.map((group) => `group:${group.key}`))}>Expand all</button>
          <button className="mini-button" disabled={!expanded.size} onClick={() => onExpandAll(null)}>Collapse all</button>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <button className="tool-button" title={collapsed ? "Show register" : "Minimize register"} aria-label={collapsed ? "Show register" : "Minimize register"}
            onClick={() => onResize(collapsed ? restored : DRAWER_HEADER)}>{collapsed ? "▴" : "▾"}</button>
          <button className="tool-button" title={height >= maxHeight - 2 ? "Restore size" : "Maximize register"} aria-label={height >= maxHeight - 2 ? "Restore size" : "Maximize register"}
            onClick={() => onResize(height >= maxHeight - 2 ? restored : maxHeight)}>{height >= maxHeight - 2 ? "❐" : "□"}</button>
        </div>
      </header>

      {!collapsed && (
        <div ref={body} className="min-h-0 flex-1 overflow-auto overscroll-contain border-t border-line">
          {rows.length === 0 ? empty : groups.length === 0 ? (
            <p className="p-6 text-sm text-body">No instrument IDs match “{query}”.</p>
          ) : (
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 z-[1] bg-surface text-xs text-body shadow-[0_1px_0_var(--color-line)]">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Type / ID / location</th>
                  <th scope="col" className="w-28 px-3 py-2 text-right font-medium">Unique IDs</th>
                  <th scope="col" className="w-28 px-3 py-2 text-right font-medium">Occurrences</th>
                  <th scope="col" className="w-56 px-3 py-2 font-medium">Review</th>
                  <th scope="col" className="w-64 px-4 py-2 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => {
                  const groupKey = `group:${group.key}`;
                  const groupOpen = expanded.has(groupKey) || Boolean(query);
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
                          <span className="text-xs text-body">{group.type.label}</span>
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{group.tags.length}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{group.occurrences}</td>
                      <td className="px-3 py-1.5"><StatusSummary rows={groupRowsList} /></td>
                      <td className="px-4 py-1.5">{actions(groupKey, group.prefix, groupRowsList)}</td>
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
                              {edit?.key === tagKey ? editor(tagKey, tag.occurrences.filter((row) => row.status !== "rejected").map((row) => row.id))
                                : <span className={`font-mono font-medium ${tag.occurrences.every((row) => row.status === "rejected") ? "text-body line-through" : "text-accent"}`}>{tag.tag}</span>}
                            </span>
                          </td>
                          <td className="px-3 py-1.5" />
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">{tag.occurrences.length}</td>
                          <td className="px-3 py-1.5"><StatusSummary rows={tag.occurrences} /></td>
                          <td className="px-4 py-1.5">{edit?.key === tagKey ? null : actions(tagKey, tag.tag, tag.occurrences)}</td>
                        </tr>,
                        ...(!tagOpen ? [] : tag.occurrences.map((row, index) => {
                          const rowKey = row.id;
                          const focused = focusedId === row.id;
                          return (
                            <tr key={rowKey} data-reveal={rowKey}
                              className={`register-row cursor-pointer border-b border-line text-xs ${focused ? "bg-accent/15" : "hover:bg-canvas"}`}
                              onClick={() => onSelectOccurrence(tag, row)}>
                              <td className="py-1.5 pr-2 pl-[4.75rem]">
                                {edit?.key === rowKey ? editor(rowKey, [row.id]) : (
                                  <span className="flex flex-wrap items-center gap-2">
                                    <span className={row.status === "rejected" ? "text-body line-through" : ""}>Location {index + 1}</span>
                                    <span className="text-body">Sheet {row.page}</span>
                                    <span className="pill bg-canvas text-body">{row.source === "demo" ? "Offline example" : "AI"}</span>
                                    {row.tag !== row.original_tag && <span className="text-body">read as <span className="font-mono">{row.original_tag}</span></span>}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-1.5" />
                              <td className="px-3 py-1.5" />
                              <td className="px-3 py-1.5"><StatusSummary rows={[row]} /></td>
                              <td className="px-4 py-1.5">{edit?.key === rowKey ? null : actions(rowKey, row.tag, [row])}</td>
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
                  <td className="px-4 py-2 font-medium">Total{query && " (filtered)"}</td>
                  <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{tags}</td>
                  <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{groups.reduce((sum, group) => sum + group.occurrences, 0)}</td>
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
