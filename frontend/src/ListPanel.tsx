import { useState } from "react";
import { normalizedTag, statusCounts, type TagGroup } from "./instruments";
import { PARTS, fuller, groupListed, parseLine, partsOf, type LineParts } from "./lines";
import type { Update } from "./ResultsDrawer";
import { weak, type Kind, type ReviewRow } from "./review";

function Status({ rows }: { rows: ReviewRow[] }) {
  const counts = statusCounts(rows);
  return (
    <span className="flex flex-wrap gap-1">
      {counts.pending > 0 && <span className="pill bg-amber-500/12 text-amber-700 dark:text-amber-300">{counts.pending} pending</span>}
      {counts.approved > 0 && <span className="pill bg-success/10 text-success">{counts.approved} approved</span>}
      {counts.rejected > 0 && <span className="pill bg-danger/10 text-danger">{counts.rejected} rejected</span>}
    </span>
  );
}

type Edit = { key: string; label: string; ids: string[]; tag: string; parts: LineParts; touched: boolean; description: string; nozzles: string; before: string };
const content = (edit: Omit<Edit, "before">) => JSON.stringify([edit.tag, edit.parts, edit.description, edit.nozzles]);

/** The line list and the equipment list: one row per pipe or item, with its places on the drawing below it. */
export function ListPanel({
  kind, rows, query, side, selectedKey, focusedId, expanded, odd, disputed, agreement, nozzles, empty,
  onToggle, onSelectTag, onSelectRow, onUpdate, onDelete, onPlace, onMessage,
}: {
  kind: Kind;
  rows: ReviewRow[];
  query: string;
  side: boolean;
  selectedKey?: string;
  focusedId?: string;
  expanded: Set<string>;
  /** What looks wrong, by normalized tag. */
  odd: Map<string, string[]>;
  disputed: Map<string, ReviewRow[]>;
  agreement: (row: ReviewRow) => { seen: number; of: number } | null;
  nozzles: (row: ReviewRow) => string;
  empty: string;
  onToggle: (key: string) => void;
  onSelectTag: (tag: TagGroup) => void;
  onSelectRow: (row: ReviewRow) => void;
  onUpdate: (ids: string[], update: Update) => void;
  onDelete: (ids: string[]) => void;
  onPlace: (row: ReviewRow) => void;
  onMessage: (title: string, detail: string, action?: { label: string; onClick: () => void }) => void;
}) {
  const [edit, setEdit] = useState<Edit>();
  const line = kind === "line";
  const groups = groupListed(rows, kind, query);
  const pending = groups.flatMap((group) => group.occurrences).filter((row) => row.status === "pending");
  // Columns in the wide layout: text, details, places, review, actions.
  const details = line ? PARTS.length : 2;
  const width = side ? 4 : details + 4;

  function startEdit(key: string, label: string, items: ReviewRow[]) {
    const next = {
      key, label, ids: items.map((row) => row.id), tag: items[0].tag, parts: partsOf(items[0]), touched: Boolean(items[0].parts),
      description: fuller(items.map((row) => row.description)), nozzles: fuller(items.map(nozzles)),
    };
    const ready: Edit = { ...next, before: content(next) };
    if (!edit || content(edit) === edit.before) { setEdit(ready); return; }
    onMessage(`Unsaved changes to ${edit.label}`, `Save or cancel them before editing ${label}.`, { label: "Discard changes", onClick: () => setEdit(ready) });
  }

  function save() {
    if (!edit) return;
    const tag = edit.tag.trim();
    if (!tag) return;
    // Only pending rows change, and they stay pending: approving is a separate step.
    const open = rows.filter((row) => edit.ids.includes(row.id) && row.status === "pending");
    if (open.length && content(edit) !== edit.before) {
      const own = JSON.stringify(edit.parts) !== JSON.stringify(parseLine(tag));
      onUpdate(open.map((row) => row.id), {
        ...(open.some((row) => row.tag !== tag) ? { tag } : {}),
        ...(line ? { parts: own ? edit.parts : null } : { description: edit.description.trim(), nozzles: edit.nozzles.trim() }),
        details_edited: true,
      });
    }
    setEdit(undefined);
  }

  const form = edit && (
    <form className="flex flex-wrap items-end gap-1.5 px-2 py-1" onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => { event.preventDefault(); save(); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setEdit(undefined); } }}>
      <label className="block min-w-52 flex-1 text-[11px] text-body">{line ? "Line number" : "Tag"}
        <input autoFocus className="control h-7 w-full px-2 py-0 font-mono text-xs text-ink" maxLength={80} required value={edit.tag}
          onChange={(event) => setEdit({ ...edit, tag: event.target.value, parts: edit.touched ? edit.parts : parseLine(event.target.value) })} />
      </label>
      {line ? PARTS.map(({ key, label }) => (
        <label key={key} className="block w-20 text-[11px] text-body">{label}
          <input className="control h-7 w-full px-2 py-0 font-mono text-xs text-ink" maxLength={40} value={edit.parts[key]}
            onChange={(event) => setEdit({ ...edit, touched: true, parts: { ...edit.parts, [key]: event.target.value } })} />
        </label>
      )) : <>
        <label className="block min-w-52 flex-1 text-[11px] text-body">Description
          <input className="control h-7 w-full px-2 py-0 text-xs text-ink" maxLength={300} value={edit.description}
            onChange={(event) => setEdit({ ...edit, description: event.target.value })} />
        </label>
        <label className="block basis-full text-[11px] text-body">Nozzles, separated by semicolons
          <textarea className="control min-h-16 w-full px-2 py-1 text-xs text-ink" maxLength={4000} value={edit.nozzles}
            onChange={(event) => setEdit({ ...edit, nozzles: event.target.value })} />
        </label>
      </>}
      <button className="mini-button" type="submit" disabled={!edit.tag.trim()}>Save</button>
      <button className="mini-button" type="button" onClick={() => setEdit(undefined)}>Cancel</button>
    </form>
  );

  function actions(key: string, label: string, items: ReviewRow[]) {
    const live = items.filter((row) => row.status !== "rejected");
    const open = items.filter((row) => row.status === "pending");
    const every = items.length > 1 ? " all" : "";
    const button = (text: string, icon: string, onClick: () => void, extra = "") => (
      <button className={`mini-button ${side ? "w-7 px-0" : ""} ${extra}`} onClick={onClick} aria-label={`${text} ${label}`} title={side ? text : undefined}>
        {side ? <span aria-hidden="true">{icon}</span> : text}
      </button>
    );
    const own = live.every((row) => row.source === "manual");
    const ids = live.map((row) => row.id);
    return (
      <span className={`row-actions flex justify-end ${side ? "gap-0" : "gap-1"}`} onClick={(event) => event.stopPropagation()}>
        {!live.length ? button("Restore", "↺", () => onUpdate(items.map((row) => row.id), { status: "pending" })) : <>
          {items.length === 1 && !items[0].bbox && button("Mark on drawing", "⌖", () => onPlace(items[0]), "text-accent")}
          {open.length > 0 && button(`Approve${every}`, "✓", () => onUpdate(open.map((row) => row.id), { status: "approved" }), "text-success")}
          {open.length > 0 ? button("Edit", "✎", () => startEdit(key, label, open)) : (
            <button className={`mini-button cursor-not-allowed opacity-40 ${side ? "w-7 px-0" : ""}`} aria-disabled="true" aria-label={`Edit ${label}`}
              title={own ? "Approved. Move it back to pending to edit it." : "Approved. Reject it first to edit it."}
              onClick={() => own
                ? onMessage(`${label} is approved`, "Move it back to pending to edit it, then approve it again.",
                  { label: "Move to pending", onClick: () => onUpdate(ids, { status: "pending" }) })
                : onMessage(`${label} is approved`, "To change it, reject it, then restore it. It becomes pending, so you can edit it and approve it again.",
                  { label: "Reject", onClick: () => onUpdate(ids, { status: "rejected" }) })}>
              {side ? <span aria-hidden="true">✎</span> : "Edit"}
            </button>
          )}
          {own && items.length === 1
            ? button("Delete", "⌫", () => onDelete(ids), "text-danger")
            : button(`Reject${live.length > 1 ? " all" : ""}`, "✕", () => onUpdate(ids, { status: "rejected" }), "text-danger")}
        </>}
      </span>
    );
  }

  if (!rows.length) return <p className="p-6 text-sm text-body">{empty}</p>;
  if (!groups.length) return <p className="p-6 text-sm text-body">Nothing matches “{query}”.</p>;
  const amber = "bg-amber-500/12 text-amber-700 dark:text-amber-300";
  return (
    <>
      {pending.length > 0 && (
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2 text-xs text-body">
          <span>{pending.length} {pending.length === 1 ? "place is" : "places are"} waiting for review{query && " in this search"}.</span>
          <button className="mini-button text-success" onClick={() => onUpdate(pending.map((row) => row.id), { status: "approved" })}>✓ Approve all {pending.length}</button>
        </div>
      )}
      <table className={`w-full border-collapse text-left text-sm ${side ? "table-fixed" : ""}`} aria-label={line ? "Line list" : "Equipment list"}>
        <thead className="sticky top-0 z-[1] bg-surface text-xs text-body shadow-[0_1px_0_var(--color-line)]">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">{line ? "Line number" : "Equipment"} / location</th>
            {!side && (line ? PARTS.map(({ key, label }) => <th key={key} scope="col" className="px-3 py-2 font-medium">{label}</th>)
              : <><th scope="col" className="px-3 py-2 font-medium">Description</th><th scope="col" className="px-3 py-2 font-medium">Nozzles</th></>)}
            <th scope="col" className={`${side ? "w-16 px-2" : "w-20 px-3"} py-2 text-right font-medium`}>Places</th>
            <th scope="col" className={`${side ? "w-26" : "w-44"} px-3 py-2 font-medium`}>Review</th>
            <th scope="col" className={`${side ? "w-24" : "w-52"} px-4 py-2`}><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {groups.flatMap((group) => {
            const key = `tag:${group.key}`;
            const open = expanded.has(key);
            const editing = edit?.key === key;
            const live = group.occurrences.filter((row) => row.status !== "rejected");
            const used = live.length ? live : group.occurrences;
            const parts = partsOf(used[0]);
            const description = fuller(used.map((row) => row.description));
            const nozzle = line ? "" : fuller(used.map(nozzles));
            const nozzleList = nozzle.split(/;\s*/).filter(Boolean);
            const problems = live.length ? odd.get(group.key) : undefined;
            const once = live.some((row) => row.status === "pending" && weak(agreement(row)));
            const doubts = [...new Set(live.flatMap((row) => disputed.get(row.id) ?? []).map((row) => row.tag))];
            const facts = line ? PARTS.filter((part) => parts[part.key]).map((part) => `${part.label} ${parts[part.key]}`).join(" · ")
              : [description, nozzleList.length && `${nozzleList.length} ${nozzleList.length === 1 ? "nozzle" : "nozzles"}`].filter(Boolean).join(" · ");
            return [
              <tr key={key} data-reveal={key} className={`register-row cursor-pointer border-b border-line ${selectedKey === group.key ? "bg-accent/10" : "hover:bg-canvas"}`}
                onClick={() => onSelectTag(group)}>
                <td className="px-2 py-1.5" colSpan={editing ? width : undefined}>
                  {editing ? form : <>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <button className="grid size-6 shrink-0 place-items-center rounded text-body hover:bg-canvas" aria-expanded={open}
                        aria-label={`${open ? "Hide" : "Show"} locations of ${group.tag}`} onClick={(event) => { event.stopPropagation(); onToggle(key); }}>
                        <span className={`inline-block text-[10px] transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true">▶</span>
                      </button>
                      <span className={`font-mono font-medium ${live.length ? "text-accent" : "text-body line-through"}`}>{group.tag}</span>
                      {problems && <span className={`pill ${amber}`} title={`${problems.join("; ")}. Check it against the drawing.`}>Check number</span>}
                      {once && <span className={`pill ${amber}`} title="Only some of the areas that show this text reported it. Check it against the drawing.">Seen once</span>}
                      {doubts.length > 0 && <span className="pill bg-red-500/12 text-red-700 dark:text-red-300" title="Overlapping areas read this differently. Reject the wrong one.">Also read as {doubts.join(", ")}</span>}
                    </span>
                    {side && facts && <span className="mt-0.5 block pl-7 text-xs leading-snug text-body">{facts}</span>}
                    {problems && <span className="mt-0.5 block pl-7 text-xs text-amber-700 dark:text-amber-300">{problems.join("; ")}</span>}
                  </>}
                </td>
                {!editing && <>
                  {!side && (line ? PARTS.map((part) => <td key={part.key} className="px-3 py-1.5 font-mono text-xs">{parts[part.key] || <span className="text-body">—</span>}</td>)
                    : <><td className="px-3 py-1.5 text-xs">{description}</td><td className="max-w-96 truncate px-3 py-1.5 text-xs" title={nozzle || undefined}>{nozzle}</td></>)}
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">{live.length}</td>
                  <td className="px-3 py-1.5"><Status rows={group.occurrences} /></td>
                  <td className={side ? "px-2 py-1.5" : "px-4 py-1.5"}>{actions(key, group.tag, group.occurrences)}</td>
                </>}
              </tr>,
              ...(!open ? [] : [
                ...group.occurrences.map((row, index) => {
                  const seen = agreement(row);
                  const rowEditing = edit?.key === row.id;
                  return (
                    <tr key={row.id} data-reveal={row.id} className={`register-row cursor-pointer border-b border-line text-xs ${focusedId === row.id ? "bg-accent/15" : "hover:bg-canvas"}`}
                      onClick={() => onSelectRow(row)}>
                      <td className="py-1.5 pr-2 pl-9" colSpan={rowEditing ? width : width - 2}>
                        {rowEditing ? form : (
                          <span className="flex flex-wrap items-center gap-2">
                            <span className={row.status === "rejected" ? "text-body line-through" : ""}>{row.in_table ? "Data table" : `Location ${index + 1}`}</span>
                            <span className="text-body">Sheet {row.page}</span>
                            <span className="pill bg-canvas text-body">{row.source === "manual" ? "Added by you" : "AI"}</span>
                            {seen && seen.of > 1 && <span className={`pill ${weak(seen) ? amber : "bg-success/10 text-success"}`}>{weak(seen) ? "" : "✓ "}Seen {seen.seen} of {seen.of}</span>}
                            {!row.bbox && <span className={`pill ${amber}`}>Unlocated</span>}
                            {row.tag !== row.original_tag && <span className="text-body">read as <span className="font-mono">{row.original_tag}</span></span>}
                          </span>
                        )}
                      </td>
                      {!rowEditing && <>
                        <td className="px-3 py-1.5"><Status rows={[row]} /></td>
                        <td className={side ? "px-2 py-1.5" : "px-4 py-1.5"}>{group.occurrences.length > 1 && actions(row.id, row.tag, [row])}</td>
                      </>}
                    </tr>
                  );
                }),
                ...(nozzleList.length ? [
                  <tr key={`${key}:nozzles`} className="border-b border-line text-xs">
                    <td className="py-2 pr-4 pl-9" colSpan={width}>
                      <span className="font-medium">Nozzles</span>
                      <ul className={`mt-1 gap-x-6 ${side ? "columns-2" : "columns-4"}`}>{nozzleList.map((item) => <li key={item} className="break-inside-avoid py-0.5">{item}</li>)}</ul>
                    </td>
                  </tr>,
                ] : []),
              ]),
            ];
          })}
        </tbody>
      </table>
    </>
  );
}
