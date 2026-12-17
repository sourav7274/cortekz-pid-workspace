import { useId, useState } from "react";
import { Modal } from "./AnalysisPanel";
import { normalizedTag, tagPrefix, typeOf } from "./instruments";
import type { ReviewRow } from "./review";

const MAX_TAG = 80;

/** What saving a tag will do: add a location to an existing instrument, or create a new one. */
export function tagOutcome(tag: string, rows: ReviewRow[]) {
  const key = normalizedTag(tag);
  if (!key) return undefined;
  const existing = rows.filter((row) => normalizedTag(row.tag) === key);
  if (existing.length) {
    return { existing: true, text: `Adds location ${existing.length + 1} to ${existing[0].tag}` };
  }
  const prefix = tagPrefix(tag);
  return { existing: false, text: `New instrument · listed under ${prefix} (${typeOf(tag).label})` };
}

function TagField({ id, value, onChange, rows, autoFocus }: {
  id: string; value: string; onChange: (value: string) => void; rows: ReviewRow[]; autoFocus?: boolean;
}) {
  const listId = `${id}-tags`;
  const tags = [...new Map(rows.map((row) => [normalizedTag(row.tag), row.tag])).values()].sort();
  const outcome = tagOutcome(value, rows);
  return (
    <>
      <input id={id} autoFocus={autoFocus} className="control h-9 w-full font-mono text-sm" list={listId} maxLength={MAX_TAG}
        placeholder="e.g. LT-30111" autoComplete="off" spellCheck={false} value={value}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onChange(event.target.value)} />
      <datalist id={listId}>{tags.map((tag) => <option key={tag} value={tag} />)}</datalist>
      <p className={`mt-1.5 min-h-4 text-xs ${outcome?.existing ? "text-accent" : "text-body"}`} aria-live="polite">
        {outcome?.text ?? "Type the tag shown in the symbol."}
      </p>
    </>
  );
}

/** Shown beside a box just marked on the drawing. */
export function MarkForm({ rows, initialTag, page, onSave, onCancel }: {
  rows: ReviewRow[];
  initialTag: string;
  page: number;
  onSave: (tag: string) => void;
  onCancel: () => void;
}) {
  const [tag, setTag] = useState(initialTag);
  const id = useId();
  return (
    <form className="floating-panel feedback-in p-3" aria-label="Tag for the marked symbol"
      onSubmit={(event) => { event.preventDefault(); if (tag.trim()) onSave(tag.trim()); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium">Instrument tag <span className="font-normal text-body">· sheet {page}</span></label>
      <TagField id={id} value={tag} onChange={setTag} rows={rows} autoFocus />
      <div className="mt-2 flex justify-end gap-1.5">
        <button type="button" className="mini-button" onClick={onCancel}>Cancel <kbd className="ml-1 text-[10px] text-body">Esc</kbd></button>
        <button type="submit" className="primary h-8 py-0 text-xs" disabled={!tag.trim()}>Add <kbd className="ml-1 text-[10px] opacity-70">Enter</kbd></button>
      </div>
    </form>
  );
}

/** Add an instrument that can't be pointed to on the drawing yet. */
export function AddUnlocatedDialog({ open, rows, pages, defaultPage, onSave, onClose }: {
  open: boolean;
  rows: ReviewRow[];
  pages: number[];
  defaultPage: number;
  onSave: (tag: string, page: number) => void;
  onClose: () => void;
}) {
  const [tag, setTag] = useState("");
  const [page, setPage] = useState(defaultPage);
  const id = useId();
  const close = () => { setTag(""); onClose(); };
  return (
    <Modal open={open} labelledBy={`${id}-title`} onClose={close}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!tag.trim()) return;
        onSave(tag.trim(), page);
        setTag("");
      }}>
        <h2 id={`${id}-title`} className="text-base font-semibold">Add an instrument without a location</h2>
        <p className="mt-1 text-sm text-body">Use this for an instrument you know is on the sheet but can't point to yet. It's listed as unlocated, and exported that way, until you mark it on the drawing.</p>
        <label htmlFor={`${id}-tag`} className="mt-4 mb-1.5 block text-xs font-medium">Instrument tag</label>
        {open && <TagField id={`${id}-tag`} value={tag} onChange={setTag} rows={rows} autoFocus />}
        {pages.length > 1 && (
          <>
            <label htmlFor={`${id}-page`} className="mt-3 mb-1.5 block text-xs font-medium">Sheet</label>
            <select id={`${id}-page`} className="control h-9 w-full py-0" value={page} onChange={(event) => setPage(Number(event.target.value))}>
              {pages.map((number) => <option key={number} value={number}>Sheet {number}</option>)}
            </select>
          </>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="control" onClick={close}>Cancel</button>
          <button type="submit" className="primary" disabled={!tag.trim()}>Add instrument</button>
        </div>
      </form>
    </Modal>
  );
}
