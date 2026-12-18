import type { ReviewRow } from "./review";
import { tagLetters } from "./tags";

export type ColorMode = "type" | "status";
export type Category = { key: string; label: string; color: string };

// Highlight colours are drawn over the drawing, which stays white in both themes.
const TYPES: Record<string, Category> = {
  pressure: { key: "pressure", label: "Pressure", color: "#2563eb" },
  level: { key: "level", label: "Level", color: "#0d9488" },
  temperature: { key: "temperature", label: "Temperature", color: "#ea580c" },
  flow: { key: "flow", label: "Flow", color: "#9333ea" },
  position: { key: "position", label: "Position", color: "#db2777" },
  valve: { key: "valve", label: "Valve", color: "#a16207" },
  interlock: { key: "interlock", label: "Interlock", color: "#475569" },
  other: { key: "other", label: "Other", color: "#0891b2" },
  line: { key: "line", label: "Pipe lines", color: "#0369a1" },
  equipment: { key: "equipment", label: "Equipment", color: "#be123c" },
};

const STATUSES: Record<ReviewRow["status"], Category> = {
  pending: { key: "pending", label: "Pending", color: "#d97706" },
  approved: { key: "approved", label: "Approved", color: "#16a34a" },
  rejected: { key: "rejected", label: "Rejected", color: "#dc2626" },
};

export const TYPE_ORDER = Object.keys(TYPES);
export const STATUS_ORDER = Object.keys(STATUSES);

export function normalizedTag(tag: string) {
  return tag.toUpperCase().replace(/[\s-]/g, "");
}

export function tagPrefix(tag: string) {
  return tagLetters(tag) || "Other";
}

/** A rough measured-variable reading of the prefix. The full tag dictionary comes later. */
export function typeOf(tag: string): Category {
  const prefix = tagPrefix(tag);
  if (prefix === "I") return TYPES.interlock;
  if (prefix.length >= 2 && prefix.endsWith("V")) return TYPES.valve;
  const first = { P: "pressure", L: "level", T: "temperature", F: "flow", Z: "position" }[prefix[0]];
  return TYPES[first ?? "other"];
}

export function categoryOf(row: ReviewRow, mode: ColorMode): Category {
  return mode === "type" ? (row.kind ? TYPES[row.kind] : typeOf(row.tag)) : STATUSES[row.status];
}

export function categoryList(mode: ColorMode) {
  return mode === "type" ? TYPE_ORDER.map((key) => TYPES[key]) : STATUS_ORDER.map((key) => STATUSES[key as ReviewRow["status"]]);
}

export type TagGroup = { key: string; tag: string; occurrences: ReviewRow[] };
export type PrefixGroup = { key: string; prefix: string; type: Category; tags: TagGroup[]; occurrences: number };

const collator = new Intl.Collator(undefined, { numeric: true });

/** Sheet order, top to bottom then left to right; unlocated entries last. */
function byPosition(a: ReviewRow, b: ReviewRow) {
  if (a.page !== b.page) return a.page - b.page;
  if (!a.bbox || !b.bbox) return (a.bbox ? 0 : 1) - (b.bbox ? 0 : 1);
  return a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0];
}

/** Group occurrences by prefix, then by tag. Rows that differ only in spacing or hyphens share a tag. */
export function groupRows(rows: ReviewRow[], query = ""): PrefixGroup[] {
  const needle = normalizedTag(query);
  const groups = new Map<string, PrefixGroup>();
  for (const row of rows) {
    const key = normalizedTag(row.tag);
    if (needle && !key.includes(needle)) continue;
    const prefix = tagPrefix(row.tag);
    let group = groups.get(prefix);
    if (!group) {
      group = { key: prefix, prefix, type: typeOf(row.tag), tags: [], occurrences: 0 };
      groups.set(prefix, group);
    }
    let tag = group.tags.find((item) => item.key === key);
    if (!tag) {
      tag = { key, tag: row.tag, occurrences: [] };
      group.tags.push(tag);
    }
    tag.occurrences.push(row);
    group.occurrences += 1;
  }
  const typeRank = (group: PrefixGroup) => TYPE_ORDER.indexOf(group.type.key);
  return [...groups.values()]
    .map((group) => ({
      ...group,
      tags: group.tags
        .map((tag) => ({ ...tag, occurrences: [...tag.occurrences].sort(byPosition) }))
        .sort((a, b) => collator.compare(a.tag, b.tag)),
    }))
    .sort((a, b) => typeRank(a) - typeRank(b) || collator.compare(a.prefix, b.prefix));
}

export function statusCounts(rows: ReviewRow[]) {
  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const row of rows) counts[row.status] += 1;
  return counts;
}
