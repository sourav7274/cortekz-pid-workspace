import { useEffect } from "react";

export type Notice = { kind: "success" | "info" | "error"; title: string; detail?: string; action?: { label: string; onClick: () => void } };

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

export function Toast({ notice, onDismiss, bottom, right }: { notice?: Notice; onDismiss: () => void; bottom?: number; right?: number }) {
  useEffect(() => {
    if (!notice || notice.kind === "error") return;
    const timer = window.setTimeout(onDismiss, notice.kind === "info" ? 10_000 : 5000); // an instruction takes longer to read
    return () => window.clearTimeout(timer);
  }, [notice, onDismiss]);

  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-20 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-96" style={{ bottom, right }}>
      {notice && <div key={notice.title} className="toast pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-surface p-4 shadow-xl">
        <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full font-medium ${notice.kind === "success" ? "bg-success/10 text-success" : notice.kind === "info" ? "bg-accent/10 text-accent" : "bg-danger/10 text-danger"}`}>
          {notice.kind === "success" ? "✓" : notice.kind === "info" ? "i" : "!"}
        </span>
        <div className="min-w-0 flex-1" role={notice.kind === "error" ? "alert" : "status"}>
          <p className="text-sm font-semibold">{notice.title}</p>
          {notice.detail && <p className="mt-1 text-xs wrap-break-word text-body">{notice.detail}</p>}
        </div>
        {notice.action && (
          <button type="button" className="mini-button shrink-0 font-semibold text-accent" onClick={() => { notice.action?.onClick(); }}>{notice.action.label}</button>
        )}
        <button type="button" className="rounded-md px-2 text-lg leading-6 text-body hover:bg-canvas" aria-label="Dismiss notification" onClick={onDismiss}>×</button>
      </div>}
    </div>
  );
}
