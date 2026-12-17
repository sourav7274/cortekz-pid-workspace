import type { Box, Detection } from "./review";

export type AnalysisTile = {
  page: number;
  region: number;
  bbox: Box;
  status: "pending" | "completed" | "skipped" | "failed";
  error?: string;
  result?: { instruments: Detection[]; dropped?: number; usage: { input_tokens?: number; output_tokens?: number } };
};

export type Analysis = {
  id: string;
  status: "running" | "stopping" | "partial" | "completed";
  tiles: AnalysisTile[];
  elapsed_seconds: number;
  attempts: number;
  model: string;
  error?: string;
  budget: { max_budget?: number; spend?: number };
  gateway_spend_change?: number;
};

export function analysisActive(run?: Analysis) {
  return run?.status === "running" || run?.status === "stopping";
}

export function AnalysisPanel({ run, disabled, onStart, onCancel, onLocate }: {
  run?: Analysis;
  disabled: boolean;
  onStart: (retry?: string) => void;
  onCancel: () => void;
  onLocate: (tile: AnalysisTile) => void;
}) {
  const label = {
    running: "Analyzing drawing",
    stopping: "Finishing active requests",
    partial: "Partial analysis",
    completed: "Analysis complete",
  };
  const finished = run?.tiles.filter((tile) => tile.status !== "pending").length ?? 0;
  const failed = run?.tiles.filter((tile) => tile.status === "failed") ?? [];
  const input = run?.tiles.reduce((sum, tile) => sum + (tile.result?.usage.input_tokens ?? 0), 0);
  const output = run?.tiles.reduce((sum, tile) => sum + (tile.result?.usage.output_tokens ?? 0), 0);
  const dropped = run?.tiles.reduce((sum, tile) => sum + (tile.result?.dropped ?? 0), 0) ?? 0;
  return (
    <section className="panel mb-4 space-y-3 p-4" aria-label="Drawing analysis">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-medium" role="status">{run ? label[run.status] : "Drawing ready for analysis"}</p>
        <div className="flex flex-wrap gap-2">
          {analysisActive(run) ? (
            <button className="control" disabled={disabled || run?.status === "stopping"} onClick={onCancel}>Cancel analysis</button>
          ) : (
            <>
              {run?.status === "partial" && (
                <button className="primary" disabled={disabled} onClick={() => onStart(run.id)}>Retry unfinished areas</button>
              )}
              <button className={run?.status === "partial" ? "control" : "primary"} disabled={disabled} onClick={() => onStart()}>
                {run ? "Analyze again" : "Analyze drawing"}
              </button>
            </>
          )}
        </div>
      </div>
      {run && <>
        <progress className="upload-progress" aria-label="Drawing analysis progress" max={run.tiles.length} value={finished} />
        <p className="text-sm text-body">{finished} of {run.tiles.length} areas processed · {failed.length} failed · {run.elapsed_seconds}s</p>
        {run.error && <p className="text-sm text-danger" role="alert">{run.error}</p>}
        {failed.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">View failed areas</summary>
            <ul className="mt-2 space-y-2">
              {failed.map((tile) => (
                <li key={`${tile.page}-${tile.region}`} className="flex flex-wrap items-center gap-2">
                  <button className="control" onClick={() => onLocate(tile)}>Sheet {tile.page}, area {tile.region}</button>
                  <span className="text-body">{tile.error}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <details className="text-sm text-body">
          <summary className="cursor-pointer font-medium">Analysis diagnostics</summary>
          <p className="mt-2">{run.model} · {run.attempts} requests · {input} input / {output} output tokens in successful results</p>
          {dropped > 0 && <p>{dropped} malformed {dropped === 1 ? "detection was" : "detections were"} discarded. Check those areas manually.</p>}
          {run.budget.spend !== undefined && <p>Gateway reports ${run.budget.spend.toFixed(4)} spent{run.budget.max_budget !== undefined ? ` of $${run.budget.max_budget.toFixed(2)}` : ""}.</p>}
          {run.gateway_spend_change !== undefined && <p>Key spending changed by ${run.gateway_spend_change.toFixed(4)} during this run.</p>}
        </details>
      </>}
    </section>
  );
}
