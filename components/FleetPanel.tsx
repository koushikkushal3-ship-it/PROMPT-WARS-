import type { OperationWorkspace } from "@/lib/domain/models";

interface FleetPanelProps {
  workspace: OperationWorkspace;
  onMarkUnavailable: (vehicleId: string) => Promise<boolean>;
}

export function FleetPanel({ workspace, onMarkUnavailable }: FleetPanelProps) {
  return (
    <div className="card">
      <h2 className="card-title">Fleet &amp; Position Freshness</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Vehicle</th>
              <th>Type / Capacity</th>
              <th>Current Node</th>
              <th>Position Observed At</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {workspace.vehicles.map((v) => (
              <tr key={v.id}>
                <td>
                  <strong>{v.label}</strong>
                  <div className="mono">{v.id}</div>
                </td>
                <td>
                  {v.vehicleType} • {v.capacityKg} kg
                </td>
                <td className="mono">{v.currentNodeId}</td>
                <td>
                  <div className="mono">{v.positionObservedAt}</div>
                  <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                    {v.positionSource}
                  </div>
                </td>
                <td>
                  <span
                    className={`pill ${
                      v.status === "available"
                        ? "pill-ok"
                        : v.status === "unavailable"
                          ? "pill-danger"
                          : "pill-info"
                    }`}
                  >
                    {v.status}
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={v.status === "unavailable" || v.status === "en_route"}
                    onClick={() => onMarkUnavailable(v.id)}
                  >
                    Mark Unavailable
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
