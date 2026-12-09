"use client";

import { useRef, useState } from "react";
import type { OperationWorkspace } from "@/lib/domain/models";
import { applyWorkspaceImport } from "@/lib/domain/import";

interface EvidencePanelProps {
  workspace: OperationWorkspace;
  onPersist: (workspace: OperationWorkspace) => Promise<void>;
  onAnnounce: (message: string) => void;
  onError: (message: string) => void;
  onLinkDuplicate: (evidenceId: string, requestId: string) => Promise<void>;
}

export function EvidencePanel({ workspace, onPersist, onAnnounce, onError, onLinkDuplicate }: EvidencePanelProps) {
  const importVersion = useRef(0);
  const [importText, setImportText] = useState("");
  const [importPreviewResult, setImportPreviewResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleImportPreview() {
    const version = ++importVersion.current;
    setImportPreviewResult(null);
    try {
      const res = await fetch("/api/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: importText,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import validation failed");
      if (version !== importVersion.current) return;
      setImportPreviewResult(
        `Valid JSON import preview: ${data.requestCount} request(s), ${data.roadUpdateCount} road update(s).`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Import preview failed");
    }
  }

  async function handleApplyImport() {
    setBusy(true);
    try {
      const next = applyWorkspaceImport(workspace, importText);
      await onPersist(next);
      setImportText("");
      setImportPreviewResult(null);
      onAnnounce("Imported reports saved. Review affected missions and generate a revised plan.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Import could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  function handleExportJson() {
    const blob = new Blob([JSON.stringify(workspace, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `reliefgrid-rev${workspace.operation.revision}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="grid-2">
      <div className="card">
        <h2 className="card-title">Evidence Records (Observed vs Received)</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID / Entity</th>
                <th>Source &amp; Status</th>
                <th>Observed / Received</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {workspace.evidence.map((ev) => (
                <tr key={ev.id}>
                  <td className="mono">
                    {ev.id}
                    <div>{ev.entityId}</div>
                  </td>
                  <td>
                    <div>{ev.sourceLabel}</div>
                    <span
                      className={`pill ${
                        ev.status === "confirmed"
                          ? "pill-ok"
                          : ev.status === "conflicting"
                            ? "pill-danger"
                            : "pill-warn"
                      }`}
                    >
                      {ev.status}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: "0.75rem" }}>
                    Obs: {ev.observedAt.slice(11, 16)}Z
                    <div>Rec: {ev.receivedAt.slice(11, 16)}Z</div>
                  </td>
                  <td>
                    {ev.details}
                    {ev.isDuplicateOfRequestId && ev.status === "unverified" && (
                      <div style={{ marginTop: "6px" }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            onLinkDuplicate(ev.id, ev.isDuplicateOfRequestId!)
                          }
                        >
                          Link Duplicate to {ev.isDuplicateOfRequestId}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <div className="card">
          <h2 className="card-title">
            <span>Export &amp; Import Reports</span>
            <button type="button" className="btn btn-sm" onClick={handleExportJson}>
              Export JSON
            </button>
          </h2>
          <div className="field">
            <label htmlFor="import-json-box">Paste JSON Import Payload for Validation</label>
            <textarea
              id="import-json-box"
              rows={4}
              placeholder='{"roadUpdates": [{"roadId": "edge-prakasam-bridge", "status": "closed", "observedAt": "2026-12-09T09:15:00.000Z", "details": "Bridge closed"}]}'
              value={importText}
              onChange={(e) => { importVersion.current += 1; setImportText(e.target.value); setImportPreviewResult(null); }}
            />
          </div>
          <button type="button" className="btn btn-sm" onClick={handleImportPreview}>
            Validate Import Payload
          </button>
          {importPreviewResult && (
            <div className="alert alert-info" style={{ marginTop: "8px" }}>
              {importPreviewResult}
              <p>Review the source data above. Applying saves all records together and flags affected deliveries.</p>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={handleApplyImport}>
                {busy ? "Saving..." : "Confirm and Apply Reports"}
              </button>
            </div>
          )}
        </div>

        <div className="card">
          <h2 className="card-title">Audit Trail (Local Integrity Hash Chain)</h2>
          <div style={{ maxHeight: "320px", overflowY: "auto" }}>
            {[...workspace.auditLog].reverse().map((aud) => (
              <div
                key={aud.id}
                style={{
                  borderBottom: "1px solid var(--border)",
                  padding: "8px 0",
                  fontSize: "0.82rem",
                }}
              >
                <div>
                  <strong>{aud.action}</strong> • Rev {aud.operationRevision} •{" "}
                  <span className="mono">{aud.actor}</span>
                </div>
                <div>{aud.explanation}</div>
                <div className="mono" style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                  {aud.at} • hash: {aud.entryHash ?? "none"}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
