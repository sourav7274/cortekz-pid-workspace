import { useCallback, useEffect, useRef, useState } from "react";
import { DrawingViewport } from "./DrawingViewport";
import { Spinner, Toast, type Notice } from "./feedback";
import { InstrumentReview } from "./InstrumentReview";
import { mergeDetections, type Detection, type ReviewRow } from "./review";
import { uploadDrawing, validateDrawing, type Drawing, type UploadProgress } from "./upload";

type Extraction = { instruments: Detection[]; usage: { input_tokens?: number; output_tokens?: number } };
type Theme = "light" | "dark";

function initialTheme(): Theme {
  const stored = localStorage.getItem("cortekz-theme");
  if (stored === "light" || stored === "dark") return stored;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function App() {
  const input = useRef<HTMLInputElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState<Drawing>();
  const [pageIndex, setPageIndex] = useState(0);
  const [regionIndex, setRegionIndex] = useState<number>();
  const [uploadProgress, setUploadProgress] = useState<UploadProgress>();
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [error, setError] = useState("");
  const [failedImage, setFailedImage] = useState("");
  const [theme, setTheme] = useState(initialTheme);
  const [extracting, setExtracting] = useState("");
  const [results, setResults] = useState<Record<string, Extraction>>({});
  const [extractionError, setExtractionError] = useState<{ url: string; message: string }>();
  const [selected, setSelected] = useState<string>();
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [exporting, setExporting] = useState(false);
  const busy = Boolean(uploadProgress);
  const canUpload = !busy && !exporting && !extracting;
  const dismissNotice = useCallback(() => setNotice(undefined), []);
  const page = drawing?.pages[pageIndex];
  const pageUrl = drawing && page ? `/api/drawings/${drawing.id}/pages/${page.number}` : "";
  const region = regionIndex === undefined ? undefined : page?.regions[regionIndex];
  const regionUrl = regionIndex === undefined ? "" : `${pageUrl}/regions/${regionIndex + 1}`;
  const result = results[regionUrl];
  const box = rows.find((row) => row.id === selected && row.page === page?.number)?.bbox;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (selected) marker.current?.scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [selected]);

  async function extract() {
    if (!regionUrl || !page || regionIndex === undefined || extracting) return;
    setExtracting(regionUrl);
    setExtractionError(undefined);
    try {
      const response = await fetch(`${regionUrl}/extract`, { method: "POST" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) {
        throw new Error(typeof body?.detail === "string" ? body.detail : "Extraction failed. Check that the updated backend is running.");
      }
      setResults((current) => ({ ...current, [regionUrl]: body }));
      setRows((current) => mergeDetections(current, body.instruments, page.number, regionIndex + 1, "live"));
      setNotice({
        kind: "success", title: "Extraction finished",
        detail: body.instruments.length
          ? `Region ${regionIndex + 1} returned ${body.instruments.length} detections. Check Instrument review.`
          : `No complete instrument tags found in Region ${regionIndex + 1}.`,
      });
    } catch (reason) {
      setExtractionError({ url: regionUrl, message: reason instanceof Error ? reason.message : "Extraction failed." });
    } finally {
      setExtracting("");
    }
  }

  async function loadDemo() {
    if (!drawing || extracting) return;
    setExtracting("demo");
    setError("");
    setExtractionError(undefined);
    try {
      const response = await fetch(`/api/drawings/${drawing.id}/demo`);
      if (!response.ok) throw new Error("The offline example could not be loaded. Try uploading the assessment PDF again.");
      const detections: Record<string, Detection[]> = await response.json();
      setRows((current) => Object.entries(detections).reduce(
        (merged, [region, items]) => mergeDetections(merged, items, 1, Number(region), "demo"), current,
      ));
      setPageIndex(0);
      setRegionIndex(11);
      setSelected(undefined);
      setFailedImage("");
      setNotice({ kind: "success", title: "Offline example loaded", detail: "Check the example tags in Instrument review." });
    } catch (reason) {
      showError("Example could not be loaded", reason, "Try loading the offline example again.");
    } finally {
      setExtracting("");
    }
  }

  async function exportWorkbook() {
    if (!drawing || exporting) return;
    setExporting(true);
    setError("");
    try {
      const response = await fetch(`/api/drawings/${drawing.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("spreadsheetml")) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.detail === "string" ? body.detail : "The server did not return a workbook. Try again.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      const name = drawing.name.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");
      link.download = name ? `${name}-instruments.xlsx` : "instruments.xlsx";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNotice({ kind: "success", title: "Excel download started", detail: link.download });
    } catch (reason) {
      showError("Excel export failed", reason, "Check your connection and try again.");
    } finally {
      setExporting(false);
    }
  }

  function showError(title: string, reason: unknown, fallback: string) {
    const detail = reason instanceof Error ? reason.message : fallback;
    setError(detail);
    setNotice({ kind: "error", title, detail });
  }

  async function upload(file: File) {
    if (input.current) input.current.value = "";
    if (!canUpload) return;
    const invalid = validateDrawing(file);
    if (invalid) {
      showError("File could not be uploaded", new Error(invalid), invalid);
      return;
    }
    setUploadProgress({ name: file.name, percent: null, preparing: false });
    setError("");
    try {
      const uploaded = await uploadDrawing(file, setUploadProgress);
      setDrawing(uploaded);
      setPageIndex(0);
      setRegionIndex(undefined);
      setSelected(undefined);
      setRows([]);
      setResults({});
      setExtractionError(undefined);
      setFailedImage("");
      setNotice({ kind: "success", title: "Drawing ready", detail: `${uploaded.name} · ${uploaded.pages.length} ${uploaded.pages.length === 1 ? "sheet" : "sheets"}` });
    } catch (reason) {
      showError("Upload failed", reason, "Choose a drawing and try again.");
    } finally {
      setUploadProgress(undefined);
    }
  }

  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-[1500px] items-center gap-3 px-5 sm:px-8">
          <span className="grid size-7 place-items-center rounded-md bg-action text-xs font-semibold text-action-text" aria-hidden="true">C</span>
          <span className="font-semibold tracking-tight">Cortekz</span>
          <span className="text-body" aria-hidden="true">/</span>
          <span className="text-sm text-body">Drawings</span>
          <button className="control ml-auto" aria-label="Dark mode" aria-pressed={theme === "dark"} onClick={() => {
            const next = theme === "light" ? "dark" : "light";
            setTheme(next);
            localStorage.setItem("cortekz-theme", next);
          }}>
            {theme === "light" ? "Dark mode" : "Light mode"}
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-[1500px] px-5 py-8 sm:px-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[32px] leading-tight font-semibold tracking-[-0.04em]">Drawing workspace</h1>
            <p className="mt-2 text-sm text-body">Inspect a P&ID sheet and the regions prepared for extraction.</p>
          </div>
          <input ref={input} hidden type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }} />
          {drawing && <button className="primary inline-flex items-center gap-2" disabled={!canUpload} onClick={() => input.current?.click()}>
            {busy && <Spinner />}{busy ? "Preparing drawing…" : "Upload another"}
          </button>}
        </div>
        {error && <div className="feedback-in mb-4 flex items-start justify-between gap-3 rounded-lg border border-danger/25 bg-danger/5 px-4 py-3 text-sm text-danger">
          <p>{error}</p>
          <button type="button" className="shrink-0 underline" onClick={() => setError("")}>Dismiss error</button>
        </div>}
        {uploadProgress && (
          <div className="feedback-in panel mb-4 flex items-center gap-4 px-4 py-3" aria-busy="true">
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent/10 text-accent"><Spinner /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{uploadProgress.name}</p>
              <p className="mt-1 text-xs text-body" role="status">{uploadProgress.preparing ? "Preparing sheets and extraction regions…" : "Uploading drawing…"}</p>
              <progress className="upload-progress mt-2" aria-label={uploadProgress.preparing ? "Preparing drawing" : "Uploading drawing"} max={100} value={uploadProgress.percent ?? undefined} />
            </div>
            {uploadProgress.percent !== null && <span className="text-xs font-mono text-body">{uploadProgress.percent}%</span>}
          </div>
        )}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="panel">
            <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
              <h2 className="min-w-0 truncate text-sm font-medium">{drawing?.name ?? "Sheet preview"}</h2>
              {drawing && drawing.pages.length > 1 && (
                <select className="control" aria-label="Sheet" value={pageIndex} onChange={(event) => {
                  setPageIndex(Number(event.target.value));
                  setRegionIndex(undefined);
                  setSelected(undefined);
                  setFailedImage("");
                }}>
                  {drawing.pages.map((page, index) => <option key={page.number} value={index}>Sheet {page.number}</option>)}
                </select>
              )}
            </div>
            <div className="bg-canvas p-4 sm:p-6">
              {page && failedImage === pageUrl ? (
                <p role="alert" className="py-16 text-center text-sm text-body">The sheet preview could not be loaded.</p>
              ) : page ? (
                <DrawingViewport key={pageUrl} src={`${pageUrl}/preview`} alt={`Drawing sheet ${page.number}`} label="sheet" onError={() => setFailedImage(pageUrl)}>
                  {region && <div className="region-marker pointer-events-none absolute border-2 border-accent bg-accent/10" style={{
                    left: `${region[0] * 100}%`, top: `${region[1] * 100}%`,
                    width: `${(region[2] - region[0]) * 100}%`, height: `${(region[3] - region[1]) * 100}%`,
                  }} />}
                  {box && <div ref={marker} className="pointer-events-none absolute border-2 border-amber-700 bg-amber-400/35" style={{
                    left: `${box[0] * 100}%`, top: `${box[1] * 100}%`,
                    width: `${(box[2] - box[0]) * 100}%`, height: `${(box[3] - box[1]) * 100}%`,
                  }} />}
                </DrawingViewport>
              ) : (
                <div className={`drop-area grid min-h-80 place-items-center rounded-lg border border-dashed p-6 text-center ${dragging ? "border-accent bg-accent/10" : "border-line bg-surface"}`}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = canUpload ? "copy" : "none";
                    if (canUpload) setDragging(true);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    if (!canUpload) return;
                    if (event.dataTransfer.files.length !== 1) {
                      showError("Choose one drawing", undefined, "Drop one PDF, PNG, or JPEG at a time.");
                      return;
                    }
                    void upload(event.dataTransfer.files[0]);
                  }}>
                  <div className="flex flex-col items-center">
                    <span className="mb-4 grid size-11 place-items-center rounded-lg border border-line bg-canvas text-2xl text-body" aria-hidden="true">↑</span>
                    <p className="text-lg font-semibold tracking-tight">{busy ? "Getting your drawing ready" : dragging ? "Drop to upload" : "Drop a drawing here"}</p>
                    <p className="mt-1 text-sm text-body">PDF, PNG or JPEG up to 20 MB.</p>
                    <button className="primary mt-5" disabled={!canUpload} onClick={() => input.current?.click()}>Choose file</button>
                  </div>
                </div>
              )}
            </div>
          </section>
          <aside className="panel">
            <h2 className="border-b border-line px-4 py-4 text-sm font-medium">Extraction regions</h2>
            <div className="space-y-4 p-4">
              {drawing?.demo_available && !rows.some((row) => row.source === "demo") && (
                <button className="control w-full" disabled={Boolean(extracting) || busy} onClick={() => void loadDemo()}>
                  {extracting === "demo" ? "Loading…" : "Load offline example"}
                </button>
              )}
              {page ? (
                <>
                  <p className="text-sm text-body">{page.regions.length} regions · {page.has_embedded_text ? "Embedded text found" : "No embedded text found"}</p>
                  <div className="flex max-h-44 flex-wrap gap-1.5 overflow-auto p-1">
                    {page.regions.map((_, index) => (
                      <button key={index} className={`control min-w-10 font-mono ${regionIndex === index ? "border-accent text-accent" : ""}`}
                        aria-label={`Region ${index + 1}`} aria-pressed={regionIndex === index}
                        onClick={() => { setFailedImage(""); setSelected(undefined); setRegionIndex(regionIndex === index ? undefined : index); }}>
                        {index + 1}
                      </button>
                    ))}
                  </div>
                  {region && (failedImage === regionUrl
                    ? <p role="alert" className="text-sm text-body">The region could not be loaded.</p>
                    : <DrawingViewport key={regionUrl} src={regionUrl} alt={`Detail of region ${regionIndex! + 1}`} label="crop" onError={() => setFailedImage(regionUrl)} />)}
                  {region ? (
                    <>
                      {extractionError?.url === regionUrl && <div role="alert" className="feedback-in rounded-md border border-danger/25 bg-danger/5 p-3 text-sm text-danger">
                        <p className="font-medium">Extraction failed</p>
                        <p className="mt-1">{extractionError.message}</p>
                        {drawing?.demo_available && !rows.some((row) => row.source === "demo") &&
                          <button className="mt-2 underline" onClick={() => void loadDemo()}>Use offline example</button>}
                      </div>}
                      {!result && <button className="primary inline-flex w-full items-center justify-center gap-2" disabled={Boolean(extracting) || busy || failedImage === regionUrl} onClick={() => void extract()}>
                        {extracting === regionUrl && <Spinner />}
                        {extracting === regionUrl ? "Extracting…" : extractionError?.url === regionUrl ? "Retry extraction" : "Extract instruments"}
                      </button>}
                      {result && <section aria-label="Extracted instruments" className="space-y-2 border-t border-line pt-3">
                        <p role="status" className="text-sm font-medium">{result.instruments.length ? `${result.instruments.length} instrument(s) found` : "No complete instrument tags found"}</p>
                        {result.instruments.length > 0 && <p className="text-xs text-body">Check the detected tags in Instrument review.</p>}
                        {(result.usage.input_tokens !== undefined || result.usage.output_tokens !== undefined) &&
                          <p className="text-xs text-body">Tokens · {result.usage.input_tokens ?? "—"} in / {result.usage.output_tokens ?? "—"} out</p>}
                      </section>}
                    </>
                  ) : <p className="text-xs text-body">Select a region to inspect and extract its instruments.</p>}
                </>
              ) : <p className="text-sm text-body">Upload a drawing to see its regions.</p>}
            </div>
          </aside>
        </div>
        {drawing && <InstrumentReview key={drawing.id} rows={rows} selected={selected} exporting={exporting}
          onExport={() => void exportWorkbook()}
          onSelect={(row) => {
            setPageIndex(drawing.pages.findIndex((item) => item.number === row.page));
            setRegionIndex(row.regions[0] - 1);
            setSelected(row.id);
            setFailedImage("");
          }}
          onUpdate={(id, update) => {
            setRows((current) => current.map((row) => row.id === id ? { ...row, ...update } : row));
            setNotice({ kind: "success", title: update.tag ? "Correction saved" : update.status === "rejected" ? "Instrument rejected" : update.status === "approved" ? "Instrument approved" : "Instrument restored" });
          }}
        />}
      </main>
      <Toast notice={notice} onDismiss={dismissNotice} />
    </>
  );
}
