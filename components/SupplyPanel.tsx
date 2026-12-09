import { ITEM_LABELS } from "@/lib/domain/constants";
import type { OperationWorkspace } from "@/lib/domain/models";
import { getActiveReservedQuantity, getAvailableLotQuantity } from "@/lib/domain/reservations";

interface SupplyPanelProps {
  workspace: OperationWorkspace;
  onUpdate: (params: { lotId: string; usableQuantity?: number; status: "confirmed" | "awaiting_confirmation"; sourceLabel?: string }) => Promise<boolean>;
}

export function SupplyPanel({ workspace, onUpdate }: SupplyPanelProps) {
  return (
    <div className="card">
      <h2 className="card-title">Supply Lots &amp; Reservations</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Lot ID</th>
              <th>Item</th>
              <th>Status</th>
              <th>Usable</th>
              <th>Active Reserved</th>
              <th>Available</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {workspace.supplyLots.map((lot) => {
              const reserved = getActiveReservedQuantity(lot.id, workspace.reservations);
              const available = getAvailableLotQuantity(lot, workspace.reservations);
              return (
                <tr key={lot.id}>
                  <td className="mono">{lot.id}</td>
                  <td>{ITEM_LABELS[lot.itemType]}</td>
                  <td>
                    <span
                      className={`pill ${
                        lot.status === "confirmed" ? "pill-ok" : "pill-warn"
                      }`}
                    >
                      {lot.status}
                    </span>
                  </td>
                  <td>
                    {lot.usableQuantity} {lot.unit}
                  </td>
                  <td>{reserved}</td>
                  <td>
                    <strong>{available}</strong>
                  </td>
                  <td>
                    <div className="toolbar">
                      {lot.status !== "confirmed" && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() =>
                            onUpdate({
                              lotId: lot.id,
                              status: "confirmed",
                            })
                          }
                        >
                          Confirm Stock
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          onUpdate({
                            lotId: lot.id,
                            usableQuantity: Math.max(0, lot.usableQuantity - 20),
                            status: lot.status === "confirmed" ? "confirmed" : "awaiting_confirmation",
                          })
                        }
                      >
                        -20 {lot.unit}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
