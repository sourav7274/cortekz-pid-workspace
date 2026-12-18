"""Instrument tag dictionary (ISA-5.1 style letter codes).

A tag is a letter code, a hyphen and a loop number, with an optional suffix
letter: PIT-30101, PSV-30103A, I-30112. Some projects add a unit number in front
(20-PIT-1001), a second number (RO-10-981) or leave the number open (FCV-XXX). The first letter names the measured
variable; the letters after it name functions (indicator, transmitter, alarm...)
with optional high/low modifiers. Tagged valves are instruments too.

src/tags.ts in the frontend mirrors this module; keep the two in step.
"""
import re

TAG = re.compile(r"^(?:\d{1,4}-)?([A-Z]{1,6})-(\d{2,7}(?:-\d{1,5})?)([A-Z]?(?:/[A-Z])*|[A-Z]{2})$")
PLACEHOLDER = re.compile(r"^(?:\d{1,4}-)?[A-Z]{1,6}-?X{2,}[A-Z]?$")

VARIABLES = {
    "A": "Analysis", "B": "Burner", "C": "Conductivity", "D": "Density", "E": "Voltage",
    "F": "Flow", "H": "Hand", "J": "Power", "K": "Time", "L": "Level", "M": "Moisture",
    "P": "Pressure", "Q": "Quantity", "R": "Radiation", "S": "Speed", "T": "Temperature",
    "U": "Multivariable", "V": "Vibration", "W": "Weight", "X": "Unclassified",
    "Y": "Event", "Z": "Position",
}

FUNCTIONS = {
    "A": "alarm", "C": "controller", "E": "element", "G": "gauge", "I": "indicator",
    "K": "control station", "Q": "totalizer", "R": "recorder", "S": "switch",
    "T": "transmitter", "V": "valve", "Y": "relay",
}

LEVELS = {"HH": "high-high", "LL": "low-low", "H": "high", "L": "low"}

# Whole codes that do not follow the variable + function pattern.
SPECIAL = {
    "I": "Interlock", "SDV": "Shutdown valve", "BDV": "Blowdown valve",
    "ESDV": "Emergency shutdown valve", "PSV": "Pressure safety valve",
    "PRV": "Pressure relief valve", "XV": "On/off valve", "HV": "Hand valve",
    "SY": "Solenoid relay", "RV": "Relief valve", "SV": "Solenoid valve", "MOV": "Motor-operated valve", "CV": "Control valve",
    "FO": "Flow orifice", "RO": "Restriction orifice", "RD": "Rupture disc",
}


def normalized(tag: str) -> str:
    return re.sub(r"\s+", "", tag.upper())


def letters(tag: str) -> str:
    return re.match(r"(?:\d+-)?([A-Z]*)", normalized(tag)).group(1)


def loop(tag: str) -> str:
    """The loop number instruments share: 30112 for LSHH-30112, 30103 for PSV-30103A."""
    match = TAG.match(normalized(tag))
    return match.group(2) if match else ""


# What the drawn shape says about where an instrument lives (ISA-5.1).
MOUNTING = {
    "circle": "Field", "circle_line": "Control panel", "circle_in_square": "Control system (DCS)",
    "diamond_in_square": "Safety system / PLC", "diamond": "Interlock logic", "valve": "Field",
}


def mounting(symbol: str | None, tag: str = "", exact: bool = False) -> str:
    """Where the instrument is, from its shape. A bubble crossed by a signal line looks like a
    panel instrument, but transmitters, elements, gauges and position switches sit in the field.
    `exact` skips that rule when the engineer chose the mounting."""
    code = letters(tag)
    if not exact and symbol == "circle_line" and code and (code[0] == "Z" or code[-1] in "TEGV"):
        return MOUNTING["circle"]
    return MOUNTING.get(symbol or "", "")


def describe(code: str) -> str | None:
    """Plain-English meaning of a letter code, or None when it does not parse."""
    if code in SPECIAL:
        return SPECIAL[code]
    if not code or code[0] not in VARIABLES:
        return None
    words, rest = [], code[1:]
    while rest:
        level = next((key for key in LEVELS if rest.startswith(key)), None)
        if level and words:
            words.append(LEVELS[level])
            rest = rest[len(level):]
        elif rest[0] in FUNCTIONS:
            # "I" before a controller or transmitter reads as "indicating".
            indicating = rest[0] == "I" and rest[1:2] in {"C", "T"}
            words.append("indicating" if indicating else FUNCTIONS[rest[0]])
            rest = rest[1:]
        else:
            return None
    # "FCV" is a flow control valve, not a controller plus a valve.
    if words in (["valve"], ["controller", "valve"]):
        words = ["control valve"]
    return " ".join([VARIABLES[code[0]], *words]) if words else None


def check(tag: str) -> str | None:
    """Why a tag needs a second look, or None when it reads as a normal tag."""
    tag = normalized(tag)
    if PLACEHOLDER.match(tag):
        return "Number not assigned"
    if not TAG.match(tag):
        return "Unusual tag format" if re.search(r"[A-Z]", tag) else "No letter code"
    if describe(letters(tag)) is None:
        return "Unknown letter code"
    return None


def is_instrument_tag(tag: str) -> bool:
    """Whether a model reply entry can be a tag: it needs a letter code and a number.

    Bare loop numbers ("30102") are dropped; unusual shapes are kept and flagged by check().
    Placeholders such as FCV-XXX are instruments without a number yet.
    """
    tag = normalized(tag)
    if PLACEHOLDER.match(tag):
        return True
    return re.search(r"[A-Z]", tag) is not None and re.search(r"\d", tag) is not None
