import type { LineParts } from "./lines";

export type Box = [number, number, number, number];
/** The drawn shape, which says where an instrument is mounted (see mounting in tags.ts). */
export type SymbolShape = "circle" | "circle_line" | "circle_in_square" | "diamond_in_square" | "diamond" | "valve" | "other";
/** Absent in reviews saved before these were read. */
export type Details = { symbol?: SymbolShape | null; connected_to?: string; note?: string };
export type Detection = { tag: string; bbox: Box } & Details;
/** A nozzle list (or similar) row that names an instrument. */
export type TableEntry = { item: string; tag: string; text: string; table: string; bbox: Box };
/** A pipe line number, or a piece of equipment by its tag, as found in one place. */
export type ListedItem = { tag: string; bbox: Box; description?: string; place?: "drawn" | "table" };
export type Kind = "line" | "equipment";
export type ReviewRow = {
  id: string;
  /** Pipes and equipment are reviewed like instruments, in lists of their own. Absent: an instrument. */
  kind?: Kind | null;
  /** The engineer's own split of a line number, when the automatic one was wrong. */
  parts?: LineParts | null;
  /** Equipment: name, and nozzles once the engineer edited them. */
  description?: string;
  nozzles?: string;
  tag: string;
  /** Null for an instrument the engineer added without marking it on the drawing. */
  bbox: Box | null;
  original_tag: string;
  page: number;
  regions: number[];
  status: "pending" | "approved" | "rejected";
  source: "demo" | "live" | "manual";
  /** The engineer corrected mounting, connection or notes; they win over what was read. */
  details_edited?: boolean;
  /** The tag is only printed in a table here, so it isn't a symbol and isn't counted.
   * Set from the tables that were read; false means the engineer said it is a symbol. */
  in_table?: boolean | null;
} & Details;

export type LocatedRow = ReviewRow & { bbox: Box };
/** A location that counts as an instrument on the drawing. */
export const counted = (row: ReviewRow) => !row.in_table && row.status !== "rejected";
export const located = (row: ReviewRow): row is LocatedRow => row.bbox !== null;

function normalizedTag(tag: string) {
  return tag.toUpperCase().replace(/[\s-]/g, "");
}

const area = (box: Box) => (box[2] - box[0]) * (box[3] - box[1]);

function intersection(a: Box, b: Box) {
  const width = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const height = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return width * height;
}

function overlap(a: Box, b: Box) {
  const shared = intersection(a, b);
  return shared / (area(a) + area(b) - shared);
}

/**
 * Two boxes for one symbol: they mostly overlap, or one sits inside the other
 * (one area boxed only the tag text, another the whole valve with its label).
 */
function sameSymbol(a: Box, b: Box) {
  return overlap(a, b) >= 0.5 || intersection(a, b) >= 0.7 * Math.min(area(a), area(b));
}

export type Place = { page: number; bbox: Box };

/** Symbols the analysis saw but could not read, once each. A place with a row on it has been read or marked since. */
export function unreadablePlaces(found: Place[], rows: ReviewRow[]): Place[] {
  const centreIn = (a: Box, b: Box) => {
    const x = (a[0] + a[2]) / 2, y = (a[1] + a[3]) / 2;
    return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  };
  const same = (a: Box, b: Box) => sameSymbol(a, b) || centreIn(a, b) || centreIn(b, a);
  const read = rows.filter((row): row is LocatedRow => !row.kind && located(row) && row.status !== "rejected");
  return found.reduce<Place[]>((places, item) =>
    [...places, ...read].some((other) => other.page === item.page && same(other.bbox, item.bbox)) ? places : [...places, item], []);
}

/** The same text read twice: its box is thin, so a small shift leaves no overlap at all. */
function sameText(a: Box, b: Box, slack = 0.006) {
  return Math.max(a[0], b[0]) - Math.min(a[2], b[2]) < slack && Math.max(a[1], b[1]) - Math.min(a[3], b[3]) < slack;
}

/**
 * Add the pipe lines or equipment one area read. The same text at the same place is one location. A
 * line number that is part of another at that place was cut by the edge of its area: the full one stays.
 */
export function mergeListed(rows: ReviewRow[], items: ListedItem[], kind: Kind, page: number, region: number): ReviewRow[] {
  const merged = [...rows];
  for (const item of items) {
    const tag = normalizedTag(item.tag);
    let partial = -1, skip = false;
    const match = merged.findIndex((row, index) => {
      if (row.kind !== kind || row.page !== page || !row.bbox || !sameText(row.bbox, item.bbox)) return false;
      const other = normalizedTag(row.original_tag);
      if (other === tag) return true;
      if (kind === "line" && sameSymbol(row.bbox, item.bbox)) {
        if (other.includes(tag)) skip = true;
        else if (tag.includes(other) && row.status === "pending" && row.tag === row.original_tag) partial = index;
      }
      return false;
    });
    if (match !== -1) {
      const row = merged[match];
      const description = row.details_edited ? row.description : row.description || item.description;
      if (!row.regions.includes(region) || (description || "") !== (row.description || "")) {
        merged[match] = { ...row, description, regions: [...new Set([...row.regions, region])].sort((a, b) => a - b) };
      }
    } else if (skip) {
      continue;
    } else if (partial !== -1) {
      merged[partial] = { ...merged[partial], tag: item.tag, original_tag: item.tag, bbox: item.bbox, regions: [region] };
    } else {
      merged.push({
        id: `live-${page}-${region}-${randomId()}`, kind, tag: item.tag, original_tag: item.tag, bbox: item.bbox, page,
        regions: [region], source: "live", status: "pending", description: item.description || "", in_table: item.place === "table" ? true : undefined,
      });
    }
  }
  return merged;
}

/** Combine two reads of one symbol. A signal line across a plain bubble can pass for a divider,
 * so any read without the line wins. */
function mergeDetails(row: ReviewRow, next: Details): Details {
  if (row.details_edited) return {};
  const vague = !row.symbol || row.symbol === "other" || row.symbol === "circle_line";
  return {
    symbol: vague && next.symbol && next.symbol !== "other" ? next.symbol : row.symbol,
    connected_to: row.connected_to || next.connected_to,
    note: row.note || next.note,
  };
}

/**
 * An interlock is a plain diamond. "I-30101" read off a diamond in a square is another tag whose
 * letters were cut by the edge of the area, so a different reading with the same number wins.
 */
const cutInterlock = (item: Detection | ReviewRow) => /^I-?\d+$/i.test(item.tag) && item.symbol === "diamond_in_square";
const sameNumber = (a: string, b: string) => normalizedTag(a) !== normalizedTag(b) && a.replace(/\D/g, "") === b.replace(/\D/g, "");

/** The box runs up to a side of its area, so part of the symbol may lie beyond it. */
function atEdge(box: Box, view: Box) {
  const x = (view[2] - view[0]) * 0.015, y = (view[3] - view[1]) * 0.015;
  return box[0] - view[0] < x || box[1] - view[1] < y || view[2] - box[2] < x || view[3] - box[3] < y;
}
const holds = (view: Box, box: Box) => view[0] <= box[0] && view[1] <= box[1] && view[2] >= box[2] && view[3] >= box[3];

/** The gap between two boxes is no more than the smaller of them. */
function beside(a: Box, b: Box) {
  return Math.max(a[0], b[0]) - Math.min(a[2], b[2]) <= Math.min(a[2] - a[0], b[2] - b[0]) &&
    Math.max(a[1], b[1]) - Math.min(a[3], b[3]) <= Math.min(a[3] - a[1], b[3] - b[1]);
}

/**
 * A valve and its printed tag are apart, so an area edge can cut the valve off and leave the tag: that area
 * boxes the text, its neighbour the valve. It is one symbol when an area that had both places in view
 * reported the tag only once, and the other box runs into the edge of its own area.
 */
function cutView(row: ReviewRow, detection: Detection, others: Detection[], page: number, region: number, areas: ReadArea[]) {
  if (!row.bbox || row.regions.includes(region) || !beside(row.bbox, detection.bbox)) return undefined;
  const box = row.bbox, tag = normalizedTag(detection.tag);
  const here = areas.find((area) => area.page === page && area.region === region)?.bbox;
  const views = areas.filter((area) => area.page === page && row.regions.includes(area.region)).map((area) => area.bbox);
  if (!here || !views.length) return undefined;
  if (atEdge(detection.bbox, here) && views.some((view) => holds(view, detection.bbox) && !atEdge(box, view))) return "new" as const;
  // Rejecting a stray box on the text must not hide the symbol itself.
  if (row.status !== "rejected" && !atEdge(detection.bbox, here) && holds(here, box) && views.every((view) => atEdge(box, view)) &&
    !others.some((other) => other !== detection && normalizedTag(other.tag) === tag && sameSymbol(other.bbox, box))) return "row" as const;
  return undefined;
}

export function mergeDetections(
  rows: ReviewRow[], detections: Detection[], page: number, region: number, source: ReviewRow["source"], areas: ReadArea[] = [],
): ReviewRow[] {
  const merged = [...rows];
  for (const detection of detections) {
    const tag = normalizedTag(detection.tag);
    // The same symbol seen twice (overlapping areas, or the offline example and
    // a live run) is one location, whichever source found it first.
    const match = merged.findIndex((row) =>
      !row.kind && row.page === page && row.bbox !== null && normalizedTag(row.original_tag) === tag &&
      sameSymbol(row.bbox, detection.bbox),
    );
    if (match === -1 && areas.length) {
      let cut: "new" | "row" | undefined;
      const half = merged.findIndex((row) => !row.kind && row.page === page && normalizedTag(row.original_tag) === tag &&
        (cut = cutView(row, detection, detections, page, region, areas)) !== undefined);
      if (half !== -1) {
        const row = withDetails(merged[half], detection);
        // The whole symbol's box wins, unless the engineer already decided on this row.
        const bbox = cut === "row" && row.status === "pending" ? detection.bbox : row.bbox;
        merged[half] = { ...row, bbox, regions: [...new Set([...row.regions, region])].sort((a, b) => a - b) };
        continue;
      }
    }
    const rival = match === -1 ? merged.findIndex((row) => !row.kind && row.page === page && row.bbox !== null &&
      sameSymbol(row.bbox, detection.bbox) && sameNumber(row.original_tag, detection.tag) && cutInterlock(row) !== cutInterlock(detection)) : -1;
    if (rival !== -1 && cutInterlock(detection)) continue;
    if (rival !== -1 && merged[rival].status === "pending" && merged[rival].tag === merged[rival].original_tag) {
      merged[rival] = { ...merged[rival], ...detection, original_tag: detection.tag, regions: [region] };
    } else if (match === -1) {
      merged.push({
        ...detection, id: `${source}-${page}-${region}-${randomId()}`,
        original_tag: detection.tag, page, regions: [region], source, status: "pending",
      });
    } else {
      const row = merged[match];
      // A live detection confirms an offline-example row; review state is kept.
      // An engineer's own mark stays theirs.
      const confirmed = source === "live" && row.source === "demo" ? "live" : row.source;
      // Details are taken even from an area seen before: a later analysis may read more than an earlier one.
      const detailed = withDetails(row, detection);
      if (!row.regions.includes(region) || confirmed !== row.source) {
        merged[match] = { ...detailed, source: confirmed, regions: [...new Set([...row.regions, region])].sort((a, b) => a - b) };
      } else {
        merged[match] = detailed;
      }
    }
  }
  return merged;
}

/** The row with any details it lacked; the same object when there is nothing to add. */
function withDetails(row: ReviewRow, next: Details): ReviewRow {
  const details = mergeDetails(row, next);
  const changed = (Object.keys(details) as (keyof Details)[]).some((key) => (details[key] || "") !== (row[key] || ""));
  return changed ? { ...row, ...details } : row;
}

/** Fill in details a saved review lacks from the analysis it was made with. Never adds a row. */
export function fillDetails(rows: ReviewRow[], detections: Detection[], page: number): ReviewRow[] {
  return rows.map((row) => {
    if (row.kind || row.page !== page || !located(row)) return row;
    return detections.reduce<ReviewRow>((filled, detection) =>
      normalizedTag(detection.tag) === normalizedTag(row.original_tag) && sameSymbol(row.bbox, detection.bbox)
        ? withDetails(filled, detection) : filled, row);
  });
}

/**
 * Rows that another row reads differently at the same place: overlapping areas
 * disagreed about a symbol, so the engineer should check which tag is right.
 * A box inside another counts too, unless one area reported both: it saw two symbols.
 */
export function conflicts(rows: ReviewRow[]): Map<string, ReviewRow[]> {
  const live = rows.filter((row): row is LocatedRow => located(row) && row.status !== "rejected");
  const found = new Map<string, ReviewRow[]>();
  for (const row of live) {
    const others = live.filter((other) =>
      other.page === row.page && normalizedTag(other.tag) !== normalizedTag(row.tag) &&
      (overlap(other.bbox, row.bbox) >= 0.5 ||
        (sameSymbol(other.bbox, row.bbox) && !other.regions.some((region) => row.regions.includes(region)))),
    );
    if (others.length) found.set(row.id, others);
  }
  return found;
}

/** Areas whose reading finished, per sheet. */
export type ReadArea = { page: number; region: number; bbox: Box };

/**
 * How many areas reported a symbol, out of those that had all of it in view. Two areas
 * reading the same tag is a second opinion; one of two is a reason to look.
 */
export function agreement(row: ReviewRow, areas: ReadArea[]): { seen: number; of: number } | null {
  if (!row.bbox || row.source === "manual") return null;
  const [left, top, right, bottom] = row.bbox;
  const could = areas.filter((area) => area.page === row.page &&
    (row.regions.includes(area.region) ||
      (area.bbox[0] <= left && area.bbox[1] <= top && area.bbox[2] >= right && area.bbox[3] >= bottom)));
  return could.length ? { seen: could.filter((area) => row.regions.includes(area.region)).length, of: could.length } : null;
}

export const weak = (value: { seen: number; of: number } | null) => value !== null && value.of > 1 && value.seen * 2 <= value.of;

/** Mark locations that sit on a table row naming the same tag, unless the engineer decided. Same array if none. */
export function markTableRows(rows: ReviewRow[], entries: (TableEntry & { page: number })[]): ReviewRow[] {
  const onTable = (row: ReviewRow) => {
    if (row.kind || !row.bbox || row.source === "manual" || typeof row.in_table === "boolean") return false;
    const x = (row.bbox[0] + row.bbox[2]) / 2, y = (row.bbox[1] + row.bbox[3]) / 2;
    return entries.some(({ page, tag, bbox }) => page === row.page && normalizedTag(tag) === normalizedTag(row.original_tag) &&
      x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3]);
  };
  return rows.some(onTable) ? rows.map((row) => onTable(row) ? { ...row, in_table: true } : row) : rows;
}

// Undo ------------------------------------------------------------------------

/**
 * One engineer action, stored as the rows it touched before and after (null: absent).
 * Undo and redo patch only those rows, so detections that arrive from a running
 * analysis in the meantime are kept.
 */
export type Change = { label: string; before: Record<string, ReviewRow | null>; after: Record<string, ReviewRow | null> };

export function diffRows(label: string, previous: ReviewRow[], next: ReviewRow[]): Change | undefined {
  const old = new Map(previous.map((row) => [row.id, row]));
  const now = new Map(next.map((row) => [row.id, row]));
  const before: Change["before"] = {};
  const after: Change["after"] = {};
  for (const [id, row] of now) {
    if (old.get(id) !== row) { before[id] = old.get(id) ?? null; after[id] = row; }
  }
  for (const [id, row] of old) {
    if (!now.has(id)) { before[id] = row; after[id] = null; }
  }
  return Object.keys(after).length ? { label, before, after } : undefined;
}

/** Apply one side of a change. Areas merged into a row since then are kept. */
export function applyChange(rows: ReviewRow[], side: Change["before"]): ReviewRow[] {
  const result: ReviewRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!(row.id in side)) { result.push(row); continue; }
    seen.add(row.id);
    const target = side[row.id];
    if (target) result.push({ ...target, regions: [...new Set([...target.regions, ...row.regions])].sort((a, b) => a - b) });
  }
  for (const [id, target] of Object.entries(side)) {
    if (target && !seen.has(id)) result.push(target);
  }
  return result;
}

const randomId = () => typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const newRowId = () => `manual-${randomId()}`;

/**
 * Earlier versions could give two rows the same id after a second analysis, so one click changed
 * both and the canvas lost track of their boxes. Give such rows their own ids, here and in the
 * undo history, and drop exact copies.
 */
export function repairIds(rows: ReviewRow[], past: Change[], future: Change[]) {
  const keeper = new Map<string, ReviewRow>();
  const shared = new Set<string>();
  const taken = new Set(rows.map((row) => row.id));
  const renamed = (id: string, row: ReviewRow) => `${id}~${normalizedTag(row.original_tag)}`;
  const fixed = rows.flatMap((row) => {
    const first = keeper.get(row.id);
    if (!first) { keeper.set(row.id, row); return [row]; }
    shared.add(row.id);
    if (normalizedTag(first.original_tag) === normalizedTag(row.original_tag) && first.page === row.page &&
      first.bbox && row.bbox && sameSymbol(first.bbox, row.bbox)) return [];
    let id = renamed(row.id, row);
    while (taken.has(id)) id += "~";
    taken.add(id);
    return [{ ...row, id }];
  });
  if (!shared.size) return { rows, past, future };
  const side = (rowsById: Change["before"], other: Change["before"]): Change["before"] =>
    Object.fromEntries(Object.entries(rowsById).map(([id, value]) => {
      const row = value ?? other[id];
      if (!shared.has(id) || !row || normalizedTag(row.original_tag) === normalizedTag(keeper.get(id)!.original_tag)) return [id, value];
      const next = renamed(id, row);
      return [next, value && { ...value, id: next }];
    }));
  const repair = (changes: Change[]) => changes.map((change) =>
    ({ ...change, before: side(change.before, change.after), after: side(change.after, change.before) }));
  return { rows: fixed, past: repair(past), future: repair(future) };
}
