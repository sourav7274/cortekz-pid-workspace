import { useState } from "react";
import type { CheckGroup, Finding, Severity } from "./checks";

const LEVEL: Record<Severity, { label: string; style: string }> = {
  problem: { label: "Problem", style: "bg-red-500/12 text-red-700 dark:text-red-300" },
  check: { label: "Check", style: "bg-amber-500/12 text-amber-700 dark:text-amber-300" },
  info: { label: "Info", style: "bg-canvas text-body" },
};
const SHOWN = 8;

/** Likely mistakes on the drawing. Clicking one shows the place; dismissing it is saved with the review. */
export function ChecksPanel({ groups, dismissed, partial, empty, activeId, onShow, onDismiss }: {
  groups: CheckGroup[];
  dismissed: Set<string>;
  /** Why some findings may be wrong, e.g. areas that were not read. */
  partial?: string;
  empty: string;
  activeId?: string;
  onShow: (finding: Finding) => void;
  onDismiss: (id: string, dismiss: boolean) => void;
}) {
  const [all, setAll] = useState<Set<string>>(new Set());
  const [showDismissed, setShowDismissed] = useState(false);
  const hidden = groups.reduce((sum, group) => sum + group.findings.filter((item) => dismissed.has(item.id)).length, 0);
  const visible = groups
    .map((group) => ({ ...group, findings: group.findings.filter((item) => showDismissed || !dismissed.has(item.id)) }))
    .filter((group) => group.findings.length);

  return (
    <div className="p-4 text-sm">
      {partial && <p className="mb-3 rounded-md bg-amber-500/12 px-3 py-2 text-xs text-amber-700 dark:text-amber-300" role="status">{partial}</p>}
      {!visible.length && <p className="text-body">{hidden ? "Every finding has been dismissed." : empty}</p>}
      {visible.map((group) => {
        const open = all.has(group.key);
        const shown = open ? group.findings : group.findings.slice(0, SHOWN);
        return (
          <section key={group.key} className="mb-5" aria-label={group.title}>
            <h3 className="flex flex-wrap items-center gap-2 font-medium">
              <span className={`pill ${LEVEL[group.severity].style}`}>{LEVEL[group.severity].label}</span>
              {group.title}
              <span className="font-mono text-xs font-normal text-body tabular-nums">{group.findings.length}</span>
            </h3>
            <p className="mt-0.5 text-xs text-body">{group.why}</p>
            <ul className="mt-1.5 divide-y divide-line rounded-md border border-line">
              {shown.map((finding) => {
                const closed = dismissed.has(finding.id);
                return (
                  <li key={finding.id} className={`flex items-center gap-2 ${activeId === finding.id ? "bg-accent/10" : "hover:bg-canvas"}`}>
                    <button className={`min-w-0 flex-1 px-3 py-2 text-left ${closed ? "text-body line-through" : ""}`} title="Show on the drawing"
                      onClick={() => onShow(finding)}>{finding.text}</button>
                    <button className="mini-button mr-1 shrink-0" aria-label={`${closed ? "Reopen" : "Dismiss"}: ${finding.text}`}
                      onClick={() => onDismiss(finding.id, !closed)}>{closed ? "Reopen" : "Dismiss"}</button>
                  </li>
                );
              })}
            </ul>
            {group.findings.length > SHOWN && (
              <button className="mini-button mt-1" onClick={() => setAll((current) => {
                const next = new Set(current);
                if (open) next.delete(group.key); else next.add(group.key);
                return next;
              })}>{open ? "Show fewer" : `Show all ${group.findings.length}`}</button>
            )}
          </section>
        );
      })}
      {hidden > 0 && (
        <button className="mini-button" aria-pressed={showDismissed} onClick={() => setShowDismissed(!showDismissed)}>
          {showDismissed ? "Hide dismissed" : `Show ${hidden} dismissed`}
        </button>
      )}
    </div>
  );
}
