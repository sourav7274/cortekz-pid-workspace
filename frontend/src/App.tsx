import { useCallback, useEffect, useRef, useState } from "react";
import { AnalysisPanel, analysisActive, type Analysis } from "./AnalysisPanel";
import { DrawingViewport } from "./DrawingViewport";
import { Spinner, Toast, type Notice } from "./feedback";
import { InstrumentReview } from "./InstrumentReview";
import { mergeDetections, type Detection, type ReviewRow } from "./review";
import { uploadDrawing, validateDrawing, type Drawing, type UploadProgress } from "./upload";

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
  const [run, setRun] = useState<Analysis>();
  const ingested = useRef(new Set<string>());
  const [selected, setSelected] = useState<string>();
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [exporting, setExporting] = useState(false);
  const busy = Boolean(uploadProgress);
  const canUpload = !busy && !exporting && !extracting && !analysisActive(run);
  const dismissNotice = useCallback(() => setNotice(undefined), []);
  const page = drawing?.pages[pageIndex];
  const pageUrl = drawing && page ? `/api/drawings/${drawing.id}/pages/${page.number}` : "";
  const region = regionIndex === undefined ? undefined : page?.regions[regionIndex];
  const regionUrl = regionIndex === undefined ? "" : `${pageUrl}/regions/${regionIndex + 1}`;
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

  const analysisUrl = drawing ? `/api/drawings/${drawing.id}/analysis` : "";
  const runActive = analysisActive(run);
  const runId = run?.id;

  useEffect(() => {
    if (!runActive || !runId) return;
    let disposed = false;
    let timer: number;
    const controller = new AbortController();

    async function poll() {
      try {
        const response = await fetch(`${analysisUrl}/${runId}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not refresh analysis status.");
        const next: Analysis = await response.json();
        if (disposed) return;
        const fresh = next.tiles.filter((tile) => {
          const key = `${tile.page}-${tile.region}`;
          if (!tile.result || ingested.current.has(key)) return false;
          ingested.current.add(key);
          return true;
        });
        if (fresh.length) {
          setRows((current) => fresh.reduce((merged, tile) =>
            mergeDetections(merged, tile.result!.instruments, tile.page, tile.region, "live"), current));
        }
        setRun((current) => current?.status === "stopping" && next.status === "running" ? current : next);
        if (!analysisActive(next)) return;
      } catch {
        if (disposed) return;
        setNotice({ kind: "error", title: "Analysis updates unavailable", detail: "Retrying the connection to the server." });
      }
      timer = window.setTimeout(poll, 1500);
    }

    void poll();
    return () => {
      disposed = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [analysisUrl, runActive, runId]);

  async function changeAnalysis(action: "start" | "cancel", retry?: string) {
    if (!drawing || extracting) return;
    setExtracting("analysis");
    setError("");
    try {
      const url = action === "cancel" ? `${analysisUrl}/${run?.id}/cancel`
        : retry ? `${analysisUrl}?retry=${encodeURIComponent(retry)}` : analysisUrl;
      const response = await fetch(url, { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Analysis request failed.");
      if (action === "start" && !retry) ingested.current.clear();
      // A completed response to cancel can race with polling. Let polling merge the final detections.
      if (action === "start" || analysisActive(body)) setRun(body);
    } catch (reason) {
      showError("Analysis request failed", reason, "Try again.");
    } finally {
      setExtracting("");
    }
  }

  async function loadDemo() {
    if (!drawing || extracting) return;
    setExtracting("demo");
    setError("");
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
      setRun(undefined);
      ingested.current.clear();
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
            <p className="mt-2 text-sm text-body">Analyze a P&ID and review instruments against the source drawing.</p>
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
              <p className="mt-1 text-xs text-body" role="status">{uploadProgress.preparing ? "Preparing sheets…" : "Uploading drawing…"}</p>
              <progress className="upload-progress mt-2" aria-label={uploadProgress.preparing ? "Preparing drawing" : "Uploading drawing"} max={100} value={uploadProgress.percent ?? undefined} />
            </div>
            {uploadProgress.percent !== null && <span className="text-xs font-mono text-body">{uploadProgress.percent}%</span>}
          </div>
        )}
        {drawing && <AnalysisPanel run={run} disabled={busy || Boolean(extracting)}
          onStart={(retry) => void changeAnalysis("start", retry)}
          onCancel={() => void changeAnalysis("cancel")}
          onLocate={(tile) => {
            setPageIndex(drawing.pages.findIndex((item) => item.number === tile.page));
            setRegionIndex(tile.region - 1);
            setSelected(undefined);
            setFailedImage("");
          }}
        />}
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
                  {run?.tiles.filter((tile) => tile.status === "failed" && tile.page === page.number).map((tile) => (
                    <div key={tile.region} aria-hidden="true" className="pointer-events-none absolute border-2 border-red-600 bg-red-500/10" style={{
                      left: `${tile.bbox[0] * 100}%`, top: `${tile.bbox[1] * 100}%`,
                      width: `${(tile.bbox[2] - tile.bbox[0]) * 100}%`, height: `${(tile.bbox[3] - tile.bbox[1]) * 100}%`,
                    }} />
                  ))}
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
            <h2 className="border-b border-line px-4 py-4 text-sm font-medium">Source detail</h2>
            <div className="space-y-4 p-4">
              {drawing?.demo_available && !rows.some((row) => row.source === "demo") && (
                <button className="control w-full" disabled={Boolean(extracting) || busy || runActive} onClick={() => void loadDemo()}>
                  {extracting === "demo" ? "Loading…" : "Load offline example"}
                </button>
              )}
              {page ? (
                <>
                  {region && (failedImage === regionUrl
                    ? <p role="alert" className="text-sm text-body">The region could not be loaded.</p>
                    : <DrawingViewport key={regionUrl} src={regionUrl} alt={`Detail of region ${regionIndex! + 1}`} label="crop" onError={() => setFailedImage(regionUrl)} />)}
                  {!region && <p className="text-sm text-body">Select an instrument or failed area to inspect its source.</p>}
                </>
              ) : <p className="text-sm text-body">Upload a drawing to inspect its source.</p>}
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
