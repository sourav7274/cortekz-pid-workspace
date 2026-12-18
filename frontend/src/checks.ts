// Drawing checks: likely mistakes found by comparing the register with itself and with
// the drawing's tables. Plain rules, no AI. Each finding points at a place on the sheet.
import { groupRows, normalizedTag } from "./instruments";
import { counted, located, type Box, type Place, type ReviewRow, type TableEntry } from "./review";
import { groupListed, isOpen, oddLines, partsOf, unlistedNozzles, type Nozzle } from "./lines";
import { checkTag, isPlaceholder, loopOf, tagLetters } from "./tags";

export type Severity = "problem" | "check" | "info";
export type Finding = {
  /** Stable across re-computation, so a dismissed finding stays dismissed. */
  id: string;
  text: string;
  tags: string[];
  /** Rows to select, or a place on the sheet when nothing in the register matches. */
  rows: string[];
  place?: { page: number; bbox: Box };
};
export type CheckGroup = { key: string; title: string; why: string; severity: Severity; findings: Finding[] };
export type PlacedEntry = TableEntry & { page: number };

/** One entry per table row: overlapping areas read the same row twice. Keep the read with the heading. */
export function uniqueEntries(entries: PlacedEntry[]): PlacedEntry[] {
  const found = new Map<string, PlacedEntry>();
  for (const entry of entries) {
    const key = `${entry.page}|${normalizedTag(entry.item)}|${normalizedTag(entry.tag)}`;
    const old = found.get(key);
    if (!old || (!old.table && entry.table)) found.set(key, entry);
  }
  return [...found.values()];
}

/** "NOZZLES 20VA301" names the equipment the nozzles belong to. */
export function tableEquipment(heading: string): string {
  return heading.toUpperCase().match(/[A-Z0-9][A-Z0-9-]{2,}/g)?.find((word) => /\d/.test(word) && /[A-Z]/.test(word)) ?? "";
}

/** What an instrument is attached to: the engineer's entry, then the nozzle list, then what was read off the line. */
export function connectionOf(row: ReviewRow, entries: PlacedEntry[]): string {
  if (row.details_edited) return row.connected_to ?? "";
  const entry = entries.find((item) => normalizedTag(item.tag) === normalizedTag(row.tag));
  if (!entry?.item) return row.connected_to ?? "";
  const nozzle = /NOZZLE/i.test(entry.table) ? `nozzle ${entry.item}` : entry.item;
  return [tableEquipment(entry.table), nozzle].filter(Boolean).join(" ");
}

/** Tags whose number looks cut short: another tag continues it, or nearly all others are longer. */
export function cutOffTags(tags: string[]): Map<string, string> {
  const found = new Map<string, string>();
  const parts = tags.map((tag) => ({ tag, code: tagLetters(tag), number: loopOf(tag) })).filter((item) => /^\d+$/.test(item.number));
  const lengths = new Map<number, number>();
  for (const { number } of parts) lengths.set(number.length, (lengths.get(number.length) ?? 0) + 1);
  const [usual, count] = [...lengths].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const uniform = parts.length >= 10 && count >= parts.length * 0.8;
  for (const { tag, code, number } of parts) {
    const longer = parts.find((other) => other.code === code && other.number.length > number.length && other.number.startsWith(number));
    if (longer) found.set(normalizedTag(tag), `May be ${longer.tag} cut short`);
    // A code whose tags share a shorter number has its own numbering.
    else if (uniform && number.length < usual && parts.filter((other) => other.code === code && other.number.length === number.length).length < 2) found.set(normalizedTag(tag), `Number is shorter than the usual ${usual} digits`);
  }
  return found;
}

const SERVICE: [RegExp, string][] = [[/PRESSURE/i, "P"], [/TEMPERATURE/i, "T"], [/LEVEL/i, "L"], [/FLOW/i, "F"]];
const PROCESS = new Set(["P", "L", "T", "F"]);
const isValve = (code: string) => code.length > 1 && code.endsWith("V");
const isShutoff = (code: string) => /^(SDV|BDV|ESDV|XV)$/.test(code);

/** Two boxes of one tag almost touching: probably one wide symbol read in two halves. */
function sideBySide(a: Box, b: Box) {
  const gapX = Math.max(a[0], b[0]) - Math.min(a[2], b[2]);
  const gapY = Math.max(a[1], b[1]) - Math.min(a[3], b[3]);
  const width = Math.min(a[2] - a[0], b[2] - b[0]);
  const height = Math.min(a[3] - a[1], b[3] - b[1]);
  return gapX < width * 0.25 && gapY < height * 0.25;
}

export function drawingChecks(all: ReviewRow[], read: PlacedEntry[]): CheckGroup[] {
  const rows = all.filter(counted);
  // Table rows the engineer pointed out count as table entries too.
  const entries = [...read, ...all.filter(located).filter((row) => row.in_table && row.status !== "rejected" &&
    !read.some((entry) => normalizedTag(entry.tag) === normalizedTag(row.tag)))
    .map((row) => ({ item: "", tag: row.tag, text: "", table: "", page: row.page, bbox: row.bbox }))];
  const tags = groupRows(rows).flatMap((group) => group.tags.map((tag) => ({
    tag: tag.tag, key: tag.key, code: group.prefix, loop: loopOf(tag.tag), rows: tag.occurrences,
  })));
  const byKey = new Map(tags.map((item) => [item.key, item]));
  const byLoop = new Map<string, typeof tags>();
  for (const item of tags) if (item.loop) byLoop.set(item.loop, [...(byLoop.get(item.loop) ?? []), item]);

  // Instruments the engineer rejected: a gap they explain should say so.
  const rejected = groupRows(all.filter((row) => row.status === "rejected" && !row.in_table))
    .flatMap((group) => group.tags.map((tag) => ({ tag: tag.tag, key: tag.key, code: group.prefix, loop: loopOf(tag.tag), rows: tag.occurrences })))
    .filter((item) => !byKey.has(item.key));
  const youRejected = (loop: string, match: (code: string) => boolean) => {
    const names = rejected.filter((item) => item.loop === loop && match(item.code)).map((item) => item.tag);
    return names.length ? ` You rejected ${names.join(", ")}.` : "";
  };

  const groups: CheckGroup[] = [];
  const group = (key: string, severity: Severity, title: string, why: string) => {
    const value: CheckGroup = { key, severity, title, why, findings: [] };
    groups.push(value);
    return (id: string, text: string, items: typeof tags, place?: Finding["place"]) =>
      value.findings.push({ id: `${key}:${id}`, text, tags: items.map((item) => item.tag), rows: items.flatMap((item) => item.rows.map((row) => row.id)), place });
  };

  // Tables against the drawing.
  const missing = group("table-missing", "problem", "In a table but not on the drawing",
    "A table names an instrument that isn't in the register. Either the drawing is missing it or the analysis did.");
  const dropped = group("table-rejected", "check", "In a table, but you rejected it",
    "A table on the drawing names this instrument. If you rejected it by mistake, restore it in the list.");
  const nozzle = group("table-nozzle", "check", "Table and drawing disagree",
    "The table gives a different nozzle or service from what is drawn.");
  const tagItems = new Map<string, Set<string>>();
  for (const entry of entries) {
    const key = normalizedTag(entry.tag);
    const item = byKey.get(key);
    const place = { page: entry.page, bbox: entry.bbox };
    const label = entry.item ? `${entry.item} lists ${entry.tag}` : `The table lists ${entry.tag}`;
    const refused = item ? undefined : rejected.find((other) => other.key === key);
    if (refused) { dropped(`${entry.item}|${key}`, `${label}, but you rejected it.`, [refused]); continue; }
    if (!item) { missing(`${entry.item}|${key}`, `${label}, but it isn't in the register.`, [], place); continue; }
    tagItems.set(key, (tagItems.get(key) ?? new Set()).add(entry.item));
    const service = SERVICE.find(([pattern]) => pattern.test(entry.text))?.[1];
    if (service && PROCESS.has(item.code[0]) && service !== item.code[0]) {
      nozzle(`service|${entry.item}|${key}`, `${label} under “${entry.text}”, but ${item.code} measures something else.`, [item], place);
    }
    const drawn = item.rows.map((row) => row.connected_to ?? "").find((value) => /^(?!MW|MH)[A-Z]{1,2}\d{1,3}(?![\w-]*\d{3})/.test(value)); // a manway is never an instrument's nozzle
    if (entry.item && drawn) {
      const a = normalizedTag(drawn), b = normalizedTag(entry.item);
      if (!a.startsWith(b) && !b.startsWith(a)) nozzle(`item|${entry.item}|${key}`, `${label}, but it is drawn at ${drawn}.`, [item], place);
    }
  }
  for (const [key, items] of tagItems) {
    if (items.size > 1) nozzle(`twice|${key}`, `${byKey.get(key)!.tag} is listed more than once: ${[...items].join(", ")}.`, [byKey.get(key)!]);
  }

  // Loops.
  const noSensor = group("loop-sensor", "check", "Loop without a measurement",
    "An alarm, controller or system switch needs a transmitter or element with the same loop number.");
  const noValve = group("loop-valve", "check", "Controller without a valve",
    "A controller normally acts on a control valve in its loop. It may also drive a pump or another sheet.");
  const noTrip = group("interlock", "check", "Interlock without a trigger",
    "An interlock needs something that trips it: a switch or alarm with the same number.");
  for (const [loop, items] of byLoop) {
    for (const variable of new Set(items.map((item) => item.code[0]))) {
      if (!PROCESS.has(variable)) continue;
      const family = items.filter((item) => item.code[0] === variable && !isValve(item.code));
      const system = (item: typeof items[number]) => item.rows.some((row) => row.symbol === "circle_in_square" || row.symbol === "diamond_in_square");
      const dependent = family.filter((item) => /C$/.test(item.code) || (system(item) && !/[TEG]$/.test(item.code)));
      const sensors = items.filter((item) => item.code[0] === variable && (/[TE]$/.test(item.code) ||
        (!/C$/.test(item.code) && item.rows.some((row) => row.symbol === "circle"))));
      if (dependent.length && !sensors.length) {
        noSensor(`${variable}${loop}`, `${dependent.map((item) => item.tag).join(", ")}: no ${variable}T-${loop} or ${variable}IT-${loop} on this drawing.${youRejected(loop, (code) => code[0] === variable && /[TE]$/.test(code))}`, dependent);
      }
      const controllers = family.filter((item) => /C$/.test(item.code));
      if (controllers.length && !items.some((item) => isValve(item.code) && item.code[0] === variable)) {
        noValve(`${variable}${loop}`, `${controllers.map((item) => item.tag).join(", ")} has no ${variable}V-${loop} or ${variable}CV-${loop}.${youRejected(loop, (code) => isValve(code) && code[0] === variable)}`, controllers);
      }
    }
    const interlock = items.find((item) => item.code === "I");
    if (interlock && !items.some((item) => item.code !== "I" && /S|A/.test(item.code.slice(1)))) {
      noTrip(loop, `${interlock.tag} has no switch or alarm numbered ${loop}.${youRejected(loop, (code) => code !== "I" && /S|A/.test(code.slice(1)))}`, [interlock]);
    }
  }
  const shutoff = group("shutoff", "check", "Shutdown valve missing a part",
    "Compared with the other shutdown and blowdown valves on this drawing.");
  const valves = tags.filter((item) => isShutoff(item.code) && item.loop);
  const parts: [string, RegExp][] = [["open/closed position switches (ZSH/ZSL)", /^ZS/], ["solenoid relay (SY)", /^(SY|XY|SV)$/]];
  for (const [name, pattern] of parts) {
    const has = (item: typeof tags[number]) => (byLoop.get(item.loop) ?? []).some((other) => pattern.test(other.code));
    const without = valves.filter((item) => !has(item));
    if (without.length * 2 < valves.length) {
      for (const item of without) shutoff(`${pattern.source}|${item.key}`, `${item.tag} has no ${name}; the other ${valves.length - without.length} do.${youRejected(item.loop, (code) => pattern.test(code))}`, [item]);
    }
  }

  const fails = group("fail-position", "problem", "Unexpected fail position",
    "On loss of power or air a shutdown valve normally closes (FC) and a blowdown valve opens (FO).");
  for (const item of valves) {
    const expected = item.code === "BDV" ? "FO" : item.code === "SDV" || item.code === "ESDV" ? "FC" : "";
    const drawn = item.rows.map((row) => /\b(FC|FO)\b/.exec(row.note ?? "")?.[1]).find(Boolean);
    if (expected && drawn && drawn !== expected) fails(item.key, `${item.tag} is marked ${drawn}; ${expected} is usual.`, [item]);
  }

  // Tags.
  const short = group("tag-cut", "check", "Tag may be cut short", "Usually a symbol at the edge of an analysis area.");
  const cut = cutOffTags(tags.map((item) => item.tag));
  for (const item of tags) if (cut.has(item.key)) short(item.key, `${item.tag}: ${cut.get(item.key)!.replace(/^./, (letter) => letter.toLowerCase())}.`, [item]);
  const halves = group("tag-halves", "check", "One symbol boxed twice?", "Two boxes of the same tag almost touch, so the count may be one too high.");
  const repeated = group("tag-repeat", "info", "Same tag in several places",
    "A tag normally names one device. Repeats can be deliberate (interlocks are left out here).");
  for (const item of tags) {
    const places = item.rows.filter(located);
    if (places.length < 2) continue;
    const touching = places.some((a, i) => places.slice(i + 1).some((b) => a.page === b.page && sideBySide(a.bbox, b.bbox)));
    if (touching) halves(item.key, `${item.tag} has two boxes side by side.`, [item]);
    else if (item.code !== "I" && !isPlaceholder(item.tag)) repeated(item.key, `${item.tag} is drawn ${places.length} times.`, [item]);
  }
  const open = group("open", "info", "Still open on the drawing", "Numbers and set points the drawing leaves to be decided.");
  for (const item of tags) {
    if (isPlaceholder(item.tag)) open(`number|${item.key}`, `${item.tag} has no number yet${item.rows.length > 1 ? ` (${item.rows.length} places)` : ""}.`, [item]);
    const note = item.rows.map((row) => row.note ?? "").find((value) => /\b(TBA|TBC|TBD|HOLD)\b/i.test(value));
    if (note) open(`note|${item.key}`, `${item.tag}: “${note}”.`, [item]);
  }
  const unknown = tags.filter((item) => !isPlaceholder(item.tag) && checkTag(item.tag));
  const odd = group("tag-odd", "info", "Letter codes not in the dictionary",
    "Not standard ISA letters. Check them against the project's legend.");
  for (const code of new Set(unknown.map((item) => item.code))) {
    const items = unknown.filter((item) => item.code === code);
    odd(code, items.length > 3 ? `${code}: ${items.length} tags, e.g. ${items[0].tag}.` : `${items.map((item) => item.tag).join(", ")}.`, items);
  }
  return groups.filter((value) => value.findings.length);
}

/** This many unreadable symbols say the scan is poor, not just one smudge. */
export const POOR_SCAN = 5;

/** Places where the drawing has a symbol that was too blurred to read. */
export function unreadableCheck(places: Place[]): CheckGroup[] {
  if (!places.length) return [];
  return [{
    key: "unreadable", severity: "problem", title: "Too blurred to read",
    why: "A symbol is drawn here, but its tag can't be read from this scan, so it isn't in the register. Read it yourself and mark it.",
    findings: places.map(({ page, bbox }, index) => ({
      id: `unreadable:${page}|${bbox.map((value) => value.toFixed(3)).join(",")}`,
      text: `Unreadable symbol ${index + 1} of ${places.length}.`, tags: [], rows: [], place: { page, bbox },
    })),
  }];
}

/** Checks on the line list and the equipment list. Same idea: compare the drawing with itself. */
export function listChecks(all: ReviewRow[], nozzles: Map<string, { listed: Nozzle[]; drawn: Nozzle[] }>): CheckGroup[] {
  const groups: CheckGroup[] = [];
  const group = (key: string, severity: Severity, title: string, why: string) => {
    const value: CheckGroup = { key, severity, title, why, findings: [] };
    groups.push(value);
    return (id: string, text: string, rows: ReviewRow[], place?: Finding["place"]) =>
      value.findings.push({ id: `${key}:${id}`, text, tags: [...new Set(rows.map((row) => row.tag))], rows: rows.map((row) => row.id), place });
  };
  const live = all.filter((row) => row.status !== "rejected");
  const lines = groupListed(live.filter((row) => row.kind === "line"), "line").map((item) => ({ ...item, parts: partsOf(item.occurrences[0]) }));

  const odd = group("line-odd", "check", "Line number has a missing or odd part",
    "Compared with the other line numbers on this drawing. Either the drawing is wrong or it was misread.");
  const problems = oddLines(lines.flatMap((item) => item.occurrences));
  for (const item of lines) if (problems.has(item.key)) odd(item.key, `${item.tag}: ${problems.get(item.key)!.join("; ")}.`, item.occurrences);

  const differs = group("line-differs", "check", "Same line number, different details",
    "One pipe normally keeps its size, fluid and spec. A reducer or a spec break can explain a difference.");
  const byNumber = new Map<string, typeof lines>();
  for (const item of lines) {
    if (!item.parts.number || isOpen(item.parts.number)) continue;
    const key = normalizedTag(`${item.parts.area}|${item.parts.number}`);
    byNumber.set(key, [...(byNumber.get(key) ?? []), item]);
  }
  for (const [key, items] of byNumber) {
    if (items.length > 1) differs(key, `${items[0].parts.number} is printed as ${items.map((item) => item.tag).join(" and ")}.`, items.flatMap((item) => item.occurrences));
  }

  const unlisted = group("nozzle-unlisted", "check", "Nozzle drawn but not in the nozzle list", "The equipment has a nozzle list, and this one isn't on it.");
  for (const item of groupListed(live.filter((row) => row.kind === "equipment"), "equipment")) {
    const entry = nozzles.get(item.key);
    for (const nozzle of entry ? unlistedNozzles(entry) : []) {
      unlisted(`${item.key}|${normalizedTag(nozzle.tag)}`, `${nozzle.tag} on ${item.tag} isn't in its nozzle list.`, [], { page: nozzle.page, bbox: nozzle.bbox });
    }
  }

  const open = group("line-open", "info", "Pipe size still open", "The drawing leaves these sizes to be decided.");
  const unsized = lines.filter((item) => isOpen(item.parts.size));
  if (unsized.length) open("size", `${unsized.length} ${unsized.length === 1 ? "line has" : "lines have"} no size yet: ${unsized.map((item) => item.tag).join(", ")}.`, unsized.flatMap((item) => item.occurrences));

  // Gaps say something only when the numbers mostly run on.
  const numbers = [...new Set(lines.map((item) => item.parts.number).filter((value) => /^\d+$/.test(value)).map(Number))].sort((a, b) => a - b);
  const span = numbers.length ? numbers[numbers.length - 1] - numbers[0] + 1 : 0;
  if (numbers.length >= 8 && span > numbers.length && span <= numbers.length * 1.5) {
    const missing = Array.from({ length: span }, (_, index) => numbers[0] + index).filter((value) => !numbers.includes(value));
    group("line-gaps", "info", "Gaps in the line numbers", "These may be on another sheet, deleted, or belong to a pipe here whose number isn't printed.")(
      "gaps", `Between ${numbers[0]} and ${numbers.at(-1)}, not on this drawing: ${missing.join(", ")}.`, []);
  }
  return groups.filter((value) => value.findings.length);
}
