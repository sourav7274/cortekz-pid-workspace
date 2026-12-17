export type Box = [number, number, number, number];
export type Detection = { tag: string; bbox: Box };
export type ReviewRow = Detection & {
  id: string;
  original_tag: string;
  page: number;
  regions: number[];
  status: "pending" | "approved" | "rejected";
  source: "demo" | "live";
};

function normalizedTag(tag: string) {
  return tag.toUpperCase().replace(/[\s-]/g, "");
}

function overlap(a: Box, b: Box) {
  const area = (box: Box) => (box[2] - box[0]) * (box[3] - box[1]);
  const width = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const height = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const intersection = width * height;
  return intersection / (area(a) + area(b) - intersection);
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
      row.page === page && normalizedTag(row.original_tag) === tag &&
      overlap(row.bbox, detection.bbox) >= 0.5,
    );
    if (match === -1) {
      merged.push({
        ...detection, id: `${source}-${page}-${region}-${merged.length}`,
        original_tag: detection.tag, page, regions: [region], source, status: "pending",
      });
    } else {
      const row = merged[match];
      // A live detection confirms an offline-example row; review state is kept.
      const confirmed = source === "live" ? "live" : row.source;
      if (!row.regions.includes(region) || confirmed !== row.source) {
        merged[match] = { ...row, source: confirmed, regions: [...new Set([...row.regions, region])].sort((a, b) => a - b) };
      }
    }
  }
  return merged;
}
