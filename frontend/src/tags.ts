// Instrument tag dictionary (ISA-5.1 style letter codes).
// Mirrors backend/app/tags.py; keep the two in step.

const TAG = /^([A-Z]{1,6})-(\d{3,6})([A-Z]{0,2})$/;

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
};

const normalized = (tag: string) => tag.toUpperCase().replace(/\s+/g, "");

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
  return [VARIABLES[code[0]], ...(words.length === 1 && words[0] === "valve" ? ["control valve"] : words)].join(" ");
}

/** Why a tag needs a second look, or null when it reads as a normal tag. */
export function checkTag(tag: string): string | null {
  const value = normalized(tag);
  const match = TAG.exec(value);
  if (!match) return /[A-Z]/.test(value) ? "Unusual tag format" : "No letter code";
  return describeCode(match[1]) ? null : "Unknown letter code";
}
