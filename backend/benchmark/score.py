"""Score an analysis run against a hand-checked reference list.

    python -m benchmark.score <run.json> [reference.json]

A detection matches a reference instrument when the normalized tags are equal and
the boxes overlap (or their centres are within half a symbol). Each reference
entry matches at most once. Reported separately:
- missed: reference instruments with no detection
- wrong tag: a detection at a reference location with a different tag
- false: detections at no reference location (tables, notes, line labels...)
- duplicates: extra detections of an instrument already matched
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
REFERENCE = HERE / "reference-assessment.json"


def normalized(tag: str) -> str:
    return re.sub(r"[\s-]", "", tag.upper())


def iou(a, b) -> float:
    width = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    height = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = width * height
    area = lambda box: (box[2] - box[0]) * (box[3] - box[1])
    return inter / (area(a) + area(b) - inter) if inter else 0.0


def same_symbol(a, b) -> bool:
    """The workspace merge rule (sameSymbol in frontend/src/review.ts)."""
    width = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    height = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    smaller = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return iou(a, b) >= 0.5 or width * height >= 0.7 * smaller


def near(a, b) -> bool:
    """Same place: overlapping, or centres within half the larger symbol."""
    if iou(a, b) >= 0.2:
        return True
    ax, ay = (a[0] + a[2]) / 2, (a[1] + a[3]) / 2
    bx, by = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
    size = max(a[2] - a[0], a[3] - a[1], b[2] - b[0], b[3] - b[1])
    return abs(ax - bx) <= size / 2 and abs(ay - by) <= size / 2


def cut_interlock(item) -> bool:
    """cutInterlock in frontend/src/review.ts: an I- tag read off a diamond in a square."""
    return re.match(r"I-?\d+$", item["tag"], re.IGNORECASE) is not None and item.get("symbol") == "diamond_in_square"


def merged(run: dict) -> list[dict]:
    """Detections merged across overlapping areas, as the workspace does."""
    rows: list[dict] = []
    for tile in run["tiles"]:
        for item in (tile.get("result") or {}).get("instruments", []):
            match = next((row for row in rows if row["page"] == tile["page"] and normalized(row["tag"]) == normalized(item["tag"])
                          and same_symbol(row["bbox"], item["bbox"])), None)
            if match is None:
                rows.append({"tag": item["tag"], "bbox": item["bbox"], "page": tile["page"], "symbol": item.get("symbol")})
    number = lambda row: re.sub(r"\D", "", row["tag"])
    return [row for row in rows if not (cut_interlock(row) and any(
        other["page"] == row["page"] and not cut_interlock(other) and number(other) == number(row)
        and same_symbol(other["bbox"], row["bbox"]) for other in rows))]


def score(run: dict, reference: list[dict]) -> dict:
    found = merged(run)
    used = set()
    matched, wrong, false, duplicates = [], [], [], []
    for item in found:
        same = [i for i, ref in enumerate(reference) if ref["page"] == item["page"] and near(ref["bbox"], item["bbox"])]
        exact = [i for i in same if normalized(reference[i]["tag"]) == normalized(item["tag"])]
        if exact:
            free = [i for i in exact if i not in used]
            if free:
                used.add(free[0])
                matched.append(item["tag"])
            else:
                duplicates.append(item["tag"])
        elif same:
            wrong.append(f"{item['tag']} (is {reference[same[0]]['tag']})")
        else:
            false.append(item["tag"])
    missed = [ref["tag"] for i, ref in enumerate(reference) if i not in used]
    tiles = run["tiles"]
    usage = [tile["result"].get("usage", {}) for tile in tiles if tile.get("result")]
    return {
        "reference": len(reference),
        "found": len(found),
        "matched": len(matched),
        "recall": round(len(matched) / len(reference), 3) if reference else None,
        "precision": round(len(matched) / len(found), 3) if found else None,
        "missed": sorted(missed),
        "wrong_tag": sorted(wrong),
        "false": sorted(false),
        "duplicates": sorted(duplicates),
        "areas_failed": sum(tile["status"] == "failed" for tile in tiles),
        "input_tokens": sum(item.get("input_tokens", 0) for item in usage),
        "output_tokens": sum(item.get("output_tokens", 0) for item in usage),
        "spend": run.get("gateway_spend_change"),
    }


def main():
    run = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    reference = json.loads(Path(sys.argv[2] if len(sys.argv) > 2 else REFERENCE).read_text(encoding="utf-8"))["instruments"]
    print(json.dumps(score(run, reference), indent=2))


if __name__ == "__main__":
    main()
