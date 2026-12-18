// Pipe line numbers and equipment: splitting, merging details and what looks odd. Plain rules, no AI.
import { normalizedTag, type TagGroup } from "./instruments";
import type { Box, ReviewRow } from "./review";

export type LineParts = { size: string; fluid: string; area: string; number: string; spec: string };
export const PARTS: { key: keyof LineParts; label: string }[] = [
  { key: "size", label: "Size" }, { key: "fluid", label: "Fluid" }, { key: "area", label: "Area" },
  { key: "number", label: "Number" }, { key: "spec", label: "Spec" },
];
/** Size or number the drawing leaves open. */
const OPEN = /^(TBA|TBC|TBD|HOLD|X{2,}|\?+)$/;

/**
 * Split a line number such as 6"-PG-20-1001-A1B. Projects order the parts differently, so each part
 * is found by its shape: an inch mark for size, letters for fluid, the longest number for the line.
 * Anything after the spec (insulation, tracing) stays with the spec.
 */
export function parseLine(text: string): LineParts {
  const parts: LineParts = { size: "", fluid: "", area: "", number: "", spec: "" };
  let rest = text.trim().toUpperCase().replace(/[”“″]|''/g, '"');
  // A size such as 1-1/2" contains a hyphen of its own.
  const mixed = /^(\d+-\d+\/\d+"?)-/.exec(rest);
  if (mixed) { parts.size = mixed[1]; rest = rest.slice(mixed[0].length); }
  let items = rest.split(/\s*-\s*|\s+/).filter(Boolean);
  if (!parts.size) {
    const marked = items.findIndex((item) => /"$|^DN\d+$|^\d+(\.\d+)?MM$|^\d+\/\d+$/.test(item));
    const first = items[0] ?? "", second = items[1] ?? "";
    // No inch mark: a first part followed by a letter code is the size, or a placeholder for it.
    const at = marked >= 0 ? marked : OPEN.test(first) || (/^(\d+(\.\d+)?|[A-Z]+)$/.test(first) && /^[A-Z]{1,5}(\d{3,}\w*)?$/.test(second)) ? 0 : -1;
    if (at >= 0) { parts.size = items[at]; items = items.filter((_, index) => index !== at); }
  }
  // Fluid and number written together: PG1001.
  items = items.flatMap((item, index) => {
    const joined = index < 2 && /^([A-Z]{1,5})(\d{3,}[A-Z]?\d*)$/.exec(item);
    return joined ? [joined[1], joined[2]] : [item];
  });
  const fluid = items.findIndex((item) => /^[A-Z]{1,5}$/.test(item) && !OPEN.test(item));
  if (fluid >= 0) { parts.fluid = items[fluid]; items.splice(fluid, 1); }
  const digits = (item: string) => /^\d+[A-Z]?\d*[A-Z]?$/.test(item) ? item.replace(/\D/g, "").length : 0;
  // The spec can be all digits too, so look for the number in the first places only.
  const ahead = items.slice(0, 2).map(digits);
  const at = ahead.length && Math.max(...ahead) >= 2 ? ahead.indexOf(Math.max(...ahead)) : items.findIndex((item) => OPEN.test(item));
  if (at >= 0) {
    parts.number = items[at];
    parts.area = items.slice(0, at).join("-");
    parts.spec = items.slice(at + 1).join("-");
  } else {
    parts.spec = items.join("-");
  }
  return parts;
}

/** The engineer's split when they corrected it, else the one read from the text. */
export const partsOf = (row: ReviewRow): LineParts => row.parts ?? parseLine(row.tag);

/** The value that at least 60% of the lines share, when there are enough lines to tell. */
function usual(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const [value, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  return values.length >= 4 && count >= values.length * 0.6 ? value : undefined;
}

/** What looks wrong with each line number compared with the others on the drawing, by normalized number. */
export function oddLines(rows: ReviewRow[]): Map<string, string[]> {
  const lines = [...new Map(rows.map((row) => [normalizedTag(row.tag), row])).values()]
    .map((row) => ({ key: normalizedTag(row.tag), parts: partsOf(row) }));
  const found = new Map<string, string[]>();
  const add = (key: string, text: string) => found.set(key, [...(found.get(key) ?? []), text]);
  const specs = new Set(lines.map((line) => line.parts.spec));
  for (const { key } of PARTS) {
    const usually = usual(lines.map((line) => String(Boolean(line.parts[key])))) === "true";
    // Two parts make no line number, whatever the others look like.
    const needed = usually || key === "number";
    if (needed) for (const line of lines) if (!line.parts[key]) add(line.key, `${key === "number" ? "line number" : key} is missing`);
  }
  const placeholder = usual(lines.map((line) => line.parts.size).filter(Boolean));
  const length = usual(lines.map((line) => String(line.parts.number.length)));
  for (const { key, parts } of lines) {
    if (/^[A-Z]+$/.test(parts.size) && !OPEN.test(parts.size) && parts.size !== placeholder) add(key, `size reads “${parts.size}”`);
    const longer = parts.spec && [...specs].find((spec) => spec !== parts.spec && spec.startsWith(parts.spec) && /\w/.test(spec[parts.spec.length]));
    if (longer) add(key, `spec “${parts.spec}” may be ${longer} cut short`);
    if (length && parts.number && !OPEN.test(parts.number) && String(parts.number.length) !== length) {
      add(key, `number ${parts.number} has ${parts.number.length} characters, the others ${length}`);
    }
  }
  return found;
}

/** TBA and the like: the drawing leaves this part open. */
export const isOpen = (value: string) => OPEN.test(value);

// Equipment ----------------------------------------------------------------

export type Nozzle = { tag: string; equipment: string; size: string; service: string; bbox: Box; page: number };

/** Where an item is listed twice ("HP SEPARATOR" and "HP SEPARATOR (3-phase)"), the fuller text is enough. */
export function fuller(values: (string | undefined)[]): string {
  const all = [...new Set(values.map((value) => value?.trim() ?? "").filter(Boolean))];
  return all.filter((value) => !all.some((other) => other !== value && other.toUpperCase().includes(value.toUpperCase()))).join("; ");
}

const base = (id: string) => /^[A-Z]+\d+/.exec(normalizedTag(id))?.[0] ?? normalizedTag(id);


/** Nozzles per equipment tag. One without a printed owner belongs to the only equipment on its sheet, if there is one. */
export function nozzlesByEquipment(nozzles: Nozzle[], equipment: ReviewRow[]): Map<string, { listed: Nozzle[]; drawn: Nozzle[] }> {
  const found = new Map<string, { listed: Nozzle[]; drawn: Nozzle[] }>();
  for (const nozzle of nozzles) {
    let owner = normalizedTag(nozzle.equipment);
    if (!owner) {
      const here = new Set(equipment.filter((row) => row.page === nozzle.page && row.status !== "rejected").map((row) => normalizedTag(row.original_tag)));
      if (here.size !== 1) continue;
      [owner] = here;
    }
    const entry = found.get(owner) ?? { listed: [], drawn: [] };
    found.set(owner, entry);
    const list = nozzle.size || nozzle.service ? entry.listed : entry.drawn;
    if (!list.some((other) => normalizedTag(other.tag) === normalizedTag(nozzle.tag))) list.push(nozzle);
  }
  return found;
}

/** Nozzles drawn on the equipment that its nozzle list doesn't mention. */
export const unlistedNozzles = ({ listed, drawn }: { listed: Nozzle[]; drawn: Nozzle[] }) =>
  listed.length ? drawn.filter((nozzle) => !listed.some((other) => base(other.tag) === base(nozzle.tag))) : [];

/** Nozzles as one text: the nozzle list with sizes and services, or the labels that are drawn. */
export function nozzleText(entry?: { listed: Nozzle[]; drawn: Nozzle[] }): string {
  if (!entry) return "";
  return [...entry.listed, ...(entry.listed.length ? unlistedNozzles(entry) : entry.drawn)]
    .sort((a, b) => byText.compare(a.tag, b.tag))
    .map((nozzle) => [nozzle.tag, nozzle.size, nozzle.service].filter(Boolean).join(" ")).join("; ");
}

const byText = new Intl.Collator(undefined, { numeric: true });

/** One entry per line number or equipment tag, drawn places before data tables. Lines are in order of their own number, not size. */
export function groupListed(rows: ReviewRow[], kind: "line" | "equipment", query = ""): TagGroup[] {
  const needle = normalizedTag(query);
  const found = new Map<string, TagGroup>();
  for (const row of rows) {
    const key = normalizedTag(row.tag);
    if (needle && !key.includes(needle) && !normalizedTag(row.description ?? "").includes(needle)) continue;
    const entry = found.get(key) ?? { key, tag: row.tag, occurrences: [] };
    found.set(key, entry);
    entry.occurrences.push(row);
  }
  const place = (row: ReviewRow) => [Number(Boolean(row.in_table)), row.page, row.bbox?.[1] ?? 2, row.bbox?.[0] ?? 2];
  for (const entry of found.values()) {
    entry.occurrences.sort((a, b) => {
      const x = place(a), y = place(b);
      return x.map((value, index) => value - y[index]).find(Boolean) ?? 0;
    });
  }
  const number = (entry: TagGroup) => kind === "line" ? partsOf(entry.occurrences[0]).number : "";
  return [...found.values()].sort((a, b) => byText.compare(number(a), number(b)) || byText.compare(a.tag, b.tag));
}
