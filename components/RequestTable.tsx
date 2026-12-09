import { ITEM_LABELS } from "@/lib/domain/constants";
import type { SupplyRequest } from "@/lib/domain/models";

export function RequestTable({ requests }: { requests: SupplyRequest[] }) {
  return (
    <div className="card">
      <h2 className="card-title">Shelter &amp; Clinic Supply Requests</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ID / Destination</th>
              <th>Item</th>
              <th>Priority</th>
              <th>Requested / Received</th>
              <th>Deadline</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((r) => (
              <tr key={r.id}>
                <td>
                  <span className="mono">{r.id}</span>
                  <div>{r.destinationLabel}</div>
                  {r.linkedDuplicateEvidenceIds.length > 0 && (
                    <div className="mono" style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                      Linked duplicates: {r.linkedDuplicateEvidenceIds.join(", ")}
                    </div>
                  )}
                </td>
                <td>{ITEM_LABELS[r.itemType]}</td>
                <td>
                  <span className={`pill ${r.priority === "critical" ? "pill-danger" : "pill-warn"}`}>
                    {r.priority.toUpperCase()}
                  </span>
                </td>
                <td>
                  {r.requestedQuantity} {r.unit} / <strong>{r.receivedQuantity}</strong> recvd
                </td>
                <td className="mono">{r.neededBy.slice(11, 16)}Z</td>
                <td>{r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
