"use client";

import { useState } from "react";
import type { OperationWorkspace } from "@/lib/domain/models";

interface MissionTableProps {
  workspace: OperationWorkspace;
  onTransition: (missionId: string, status: "ready" | "dispatched" | "arrived" | "exception") => Promise<void>;
  onRecordReceipt: (missionId: string, quantity: number) => Promise<void>;
}

export function MissionTable({ workspace, onTransition, onRecordReceipt }: MissionTableProps) {
  const [receiptInputs, setReceiptInputs] = useState<Record<string, { qty: number; note: string }>>({});
  return (
    <div className="card">
      <h2 className="card-title">
        Committed Missions &amp; Delivery Receipts ({workspace.missions.length})
      </h2>
      {workspace.missions.length === 0 ? (
        <p style={{ margin: 0, color: "var(--text-muted)" }}>
          No approved missions yet. Generate and approve a plan above.
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Mission</th>
                <th>Vehicle &amp; Route</th>
                <th>Quantity</th>
                <th>Status</th>
                <th>Dispatch / Receipt Workflow</th>
              </tr>
            </thead>
            <tbody>
              {workspace.missions.map((m) => {
                const recInput = receiptInputs[m.id] ?? { qty: m.quantity, note: "" };
                return (
                  <tr key={m.id}>
                    <td>
                      <span className="mono">{m.id}</span>
                      <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                        Req: {m.requestId} | Lot: {m.supplierLotId}
                      </div>
                    </td>
                    <td>
                      <span className="mono">{m.vehicleId}</span>
                      <div className="mono" style={{ fontSize: "0.75rem" }}>
                        {m.routeNodeIds.join(" → ")}
                      </div>
                    </td>
                    <td>
                      {m.quantity} {m.unit}
                      {m.actualReceivedQuantity !== undefined && (
                        <div>
                          <strong>{m.actualReceivedQuantity} received</strong>
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`pill ${
                          m.status === "delivered"
                            ? "pill-ok"
                            : m.status === "requires_review" || m.status === "exception"
                              ? "pill-danger"
                              : m.status === "partial"
                                ? "pill-warn"
                                : "pill-info"
                        }`}
                      >
                        {m.status}
                      </span>
                    </td>
                    <td>
                      <div className="toolbar">
                        {m.status === "approved" && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onTransition(m.id, "ready")}
                          >
                            Mark Ready
                          </button>
                        )}
                        {m.status === "ready" && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => onTransition(m.id, "dispatched")}
                          >
                            Dispatch
                          </button>
                        )}
                        {m.status === "dispatched" && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => onTransition(m.id, "arrived")}
                          >
                            Mark Arrived
                          </button>
                        )}
                        {m.status === "arrived" && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
                            <label htmlFor={`rcpt-${m.id}`} className="sr-only">
                              Received quantity for {m.id}
                            </label>
                            <input
                              id={`rcpt-${m.id}`}
                              type="number"
                              min={0}
                              max={m.quantity}
                              value={recInput.qty}
                              onChange={(e) =>
                                setReceiptInputs({
                                  ...receiptInputs,
                                  [m.id]: { ...recInput, qty: Number(e.target.value) },
                                })
                              }
                              style={{ width: "70px", padding: "4px 6px" }}
                            />
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => onRecordReceipt(m.id, recInput.qty)}
                            >
                              Confirm Receipt
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
