// Instrument tag dictionary (ISA-5.1 style letter codes).
// Mirrors backend/app/tags.py; keep the two in step.

import type { SymbolShape } from "./review";

const TAG = /^(?:\d{1,4}-)?([A-Z]{1,6})-(\d{2,7}(?:-\d{1,5})?)([A-Z]?(?:\/[A-Z])*|[A-Z]{2})$/;
const PLACEHOLDER = /^(?:\d{1,4}-)?[A-Z]{1,6}-?X{2,}[A-Z]?$/;

const VARIABLES: Record<string, string> = {
  A: "Analysis", B: "Burner", C: "Conductivity", D: "Density", E: "Voltage",
  F: "Flow", H: "Hand", J: "Power", K: "Time", L: "Level", M: "Moisture",
  P: "Pressure", Q: "Quantity", R: "Radiation", S: "Speed", T: "Temperature",
  U: "Multivariable", V: "Vibration", W: "Weight", X: "Unclassified",
  Y: "Event", Z: "Position",
};

const FUNCTIONS: Record<string, string> = {
  A: "alarm", C: "controller", E: "element", G: "gauge", I: "indicator",
  K: "control station", Q: "totalizer", R: "recorder", S: "switch",
  T: "transmitter", V: "valve", Y: "relay",
};

const LEVELS: [string, string][] = [["HH", "high-high"], ["LL", "low-low"], ["H", "high"], ["L", "low"]];

const SPECIAL: Record<string, string> = {
  I: "Interlock", SDV: "Shutdown valve", BDV: "Blowdown valve",
  ESDV: "Emergency shutdown valve", PSV: "Pressure safety valve",
  PRV: "Pressure relief valve", XV: "On/off valve", HV: "Hand valve",
  SY: "Solenoid relay", RV: "Relief valve", SV: "Solenoid valve", MOV: "Motor-operated valve", CV: "Control valve",
  FO: "Flow orifice", RO: "Restriction orifice", RD: "Rupture disc",
};

const normalized = (tag: string) => tag.toUpperCase().replace(/\s+/g, "");

/** The letter code, skipping a unit number in front: PIT for PIT-30101 and 20-PIT-1001. */
export const tagLetters = (tag: string) => /^(?:\d+-)?([A-Z]*)/.exec(normalized(tag))![1];

/** The loop number instruments share: 30112 for LSHH-30112, 30103 for PSV-30103A. */
export const loopOf = (tag: string) => TAG.exec(normalized(tag))?.[2] ?? "";

export const isPlaceholder = (tag: string) => PLACEHOLDER.test(normalized(tag));

/** What the drawn shape says about where an instrument lives (ISA-5.1). */
export const MOUNTING: Record<SymbolShape, string> = {
  circle: "Field", circle_line: "Control panel", circle_in_square: "Control system (DCS)",
  diamond_in_square: "Safety system / PLC", diamond: "Interlock logic", valve: "Field", other: "",
};

/** A bubble crossed by a signal line looks like a panel instrument, but transmitters, elements,
 * gauges and position switches sit in the field. `exact` skips that for an engineer's choice. */
export function mounting(symbol: SymbolShape | null | undefined, tag: string, exact = false): string {
  if (!symbol) return "";
  const code = tagLetters(tag);
  if (!exact && symbol === "circle_line" && (code[0] === "Z" || /[TEGV]$/.test(code))) return MOUNTING.circle;
  return MOUNTING[symbol];
}

/** Plain-English meaning of a letter code such as PAHH, or null when it does not parse. */
export function describeCode(code: string): string | null {
  if (SPECIAL[code]) return SPECIAL[code];
  if (!code || !VARIABLES[code[0]]) return null;
  const words: string[] = [];
  let rest = code.slice(1);
  while (rest) {
    const level = words.length ? LEVELS.find(([key]) => rest.startsWith(key)) : undefined;
    if (level) {
      words.push(level[1]);
      rest = rest.slice(level[0].length);
    } else if (FUNCTIONS[rest[0]]) {
      // "I" before a controller or transmitter reads as "indicating".
      words.push(rest[0] === "I" && (rest[1] === "C" || rest[1] === "T") ? "indicating" : FUNCTIONS[rest[0]]);
      rest = rest.slice(1);
    } else {
      return null;
    }
  }
  if (!words.length) return null;
  return [VARIABLES[code[0]], ...(words.join(" ") === "valve" || words.join(" ") === "controller valve" ? ["control valve"] : words)].join(" ");
}

/** Why a tag needs a second look, or null when it reads as a normal tag. */
export function checkTag(tag: string): string | null {
  const value = normalized(tag);
  if (PLACEHOLDER.test(value)) return "Number not assigned";
  const match = TAG.exec(value);
  if (!match) return /[A-Z]/.test(value) ? "Unusual tag format" : "No letter code";
  return describeCode(match[1]) ? null : "Unknown letter code";
}
