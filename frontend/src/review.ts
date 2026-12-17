export type Box = [number, number, number, number];
export type Detection = { tag: string; bbox: Box };
export type ReviewRow = {
  id: string;
  tag: string;
  /** Null for an instrument the engineer added without marking it on the drawing. */
  bbox: Box | null;
  original_tag: string;
  page: number;
  regions: number[];
  status: "pending" | "approved" | "rejected";
  source: "demo" | "live" | "manual";
};

export type LocatedRow = ReviewRow & { bbox: Box };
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

export function mergeDetections(
  rows: ReviewRow[], detections: Detection[], page: number, region: number, source: ReviewRow["source"],
): ReviewRow[] {
  const merged = [...rows];
  for (const detection of detections) {
    const tag = normalizedTag(detection.tag);
    // The same symbol seen twice (overlapping areas, or the offline example and
    // a live run) is one location, whichever source found it first.
    const match = merged.findIndex((row) =>
      row.page === page && row.bbox !== null && normalizedTag(row.original_tag) === tag &&
      sameSymbol(row.bbox, detection.bbox),
    );
    if (match === -1) {
      merged.push({
        ...detection, id: `${source}-${page}-${region}-${merged.length}`,
        original_tag: detection.tag, page, regions: [region], source, status: "pending",
      });
    } else {
      const row = merged[match];
      // A live detection confirms an offline-example row; review state is kept.
      // An engineer's own mark stays theirs.
      const confirmed = source === "live" && row.source === "demo" ? "live" : row.source;
      if (!row.regions.includes(region) || confirmed !== row.source) {
        merged[match] = { ...row, source: confirmed, regions: [...new Set([...row.regions, region])].sort((a, b) => a - b) };
      }
    }
  }
  return merged;
}

/**
 * Rows that another row reads differently at the same place: overlapping areas
 * disagreed about a symbol, so the engineer should check which tag is right.
 */
export function conflicts(rows: ReviewRow[]): Map<string, ReviewRow[]> {
  const live = rows.filter((row): row is LocatedRow => located(row) && row.status !== "rejected");
  const found = new Map<string, ReviewRow[]>();
  for (const row of live) {
    const others = live.filter((other) =>
      other.page === row.page && normalizedTag(other.tag) !== normalizedTag(row.tag) && overlap(other.bbox, row.bbox) >= 0.5,
    );
    if (others.length) found.set(row.id, others);
  }
  return found;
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

export function newRowId() {
  const random = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `manual-${random}`;
}
