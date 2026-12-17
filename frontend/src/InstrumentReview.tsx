import { useState } from "react";
import { Spinner } from "./feedback";
import type { ReviewRow } from "./review";

const statusLabels = { pending: "Pending", approved: "Approved", rejected: "Rejected" };

export function InstrumentReview({ rows, selected, onSelect, onUpdate, onExport, exporting }: {
  rows: ReviewRow[];
  selected?: string;
  onSelect: (row: ReviewRow) => void;
  onUpdate: (id: string, update: Partial<Pick<ReviewRow, "tag" | "status">>) => void;
  onExport: () => void;
  exporting: boolean;
}) {
  const [edit, setEdit] = useState<{ id: string; tag: string }>();
  const kept = rows.filter((row) => row.status !== "rejected").length;
  return (
    <section className="panel mt-4" aria-label="Instrument review">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="font-medium">Instrument review</h2>
          <p className="mt-1 text-xs text-body">{kept} exportable · {rows.length - kept} rejected</p>
        </div>
        <button className="primary inline-flex items-center gap-2" disabled={!kept || exporting || Boolean(edit)} onClick={onExport}>
          {exporting && <Spinner />}
          {exporting ? "Exporting…" : "Export Excel"}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-body">Extract a region or load the offline example to start reviewing.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-canvas text-body">
              <tr>{["Tag", "Drawing location", "Source", "Status", "Actions"].map((label) =>
                <th key={label} scope="col" className="px-4 py-2 font-medium">{label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={`review-row border-b border-line last:border-0 ${selected === row.id ? "bg-accent/10" : "hover:bg-canvas"}`}>
                  <td className="px-4 py-2">
                    {edit?.id === row.id ? (
                      <form className="flex gap-2" onSubmit={(event) => {
                        event.preventDefault();
                        const tag = edit.tag.trim();
                        if (!tag) return;
                        onUpdate(row.id, { tag, status: "approved" });
                        setEdit(undefined);
                      }}>
                        <input autoFocus className="control w-32 font-mono" aria-label="Corrected tag" maxLength={80}
                          required value={edit.tag} onChange={(event) => setEdit({ id: row.id, tag: event.target.value })} />
                        <button className="control" type="submit" disabled={!edit.tag.trim()}>Save</button>
                        <button className="control" type="button" onClick={() => setEdit(undefined)}>Cancel</button>
                      </form>
                    ) : (
                      <button className="font-mono font-medium text-accent hover:underline" aria-pressed={selected === row.id}
                        onClick={() => onSelect(row)}>{row.tag}</button>
                    )}
                  </td>
                  <td className="px-4 py-2 text-body">Sheet {row.page} · {row.regions.length === 1 ? "Region" : "Regions"} {row.regions.join(", ")}</td>
                  <td className="px-4 py-2 text-body">{row.source === "demo" ? "Offline example" : "Claude"}</td>
                  <td className="px-4 py-2">
                    <span className={`inline-block rounded-full px-2 py-1 text-xs font-medium ${row.status === "approved" ? "bg-success/10 text-success" : row.status === "rejected" ? "bg-danger/10 text-danger" : "bg-canvas text-body"}`}>
                      {statusLabels[row.status]}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex gap-2">
                      {row.status === "rejected" ? (
                        <button className="control" onClick={() => onUpdate(row.id, { status: "pending" })}>Restore</button>
                      ) : (
                        <>
                          <button className="control" disabled={Boolean(edit)} onClick={() => setEdit({ id: row.id, tag: row.tag })}>Edit</button>
                          {row.status === "pending" && <button className="control" disabled={edit?.id === row.id} onClick={() => onUpdate(row.id, { status: "approved" })}>Approve</button>}
                          <button className="control text-danger" disabled={edit?.id === row.id} onClick={() => onUpdate(row.id, { status: "rejected" })}>Reject</button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
