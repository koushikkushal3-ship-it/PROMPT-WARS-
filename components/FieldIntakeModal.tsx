"use client";

import React, { useEffect, useRef, useState } from "react";
import type { ExtractedIntakeProposal, IntakeExtractionResult } from "@/lib/integrations/gemini";
import type { OperationWorkspace, RoadStatus } from "@/lib/domain/models";
import type { DuplicateReportInput } from "@/lib/domain/workspace-engine";

interface FieldIntakeModalProps {
  isOpen: boolean;
  workspace: OperationWorkspace;
  onClose: () => void;
  onCommitRoadUpdate: (params: {
    roadId: string;
    status: RoadStatus;
    sourceLabel: string;
    observedAt: string;
    details: string;
  }) => Promise<boolean>;
  onCommitStockUpdate: (params: {
    lotId: string;
    usableQuantity?: number;
    status: "confirmed" | "awaiting_confirmation";
    sourceLabel: string;
  }) => Promise<boolean>;
  onCommitVehicleUnavailable: (vehicleId: string) => Promise<boolean>;
  onCommitDuplicate: (report: DuplicateReportInput) => Promise<boolean>;
}

export function FieldIntakeModal({
  isOpen,
  workspace,
  onClose,
  onCommitRoadUpdate,
  onCommitStockUpdate,
  onCommitVehicleUnavailable,
  onCommitDuplicate,
}: FieldIntakeModalProps) {
  const [rawMessage, setRawMessage] = useState(
    "Prakasam Barrage Bridge is closed due to rising water observed at 09:15."
  );
  const [sourceLabel, setSourceLabel] = useState("Barrage Duty Officer");
  const [observedAt, setObservedAt] = useState("2026-12-09T09:15:00.000Z");
  const [extracting, setExtracting] = useState(false);
  const [extraction, setExtraction] = useState<IntakeExtractionResult | null>(null);
  const [proposal, setProposal] = useState<ExtractedIntakeProposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vehicleUnavailableConfirmed, setVehicleUnavailableConfirmed] = useState(false);

  const extractionVersion = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    textareaRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
      if (e.key === "Tab") {
        const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
        ) ?? []);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      extractionVersion.current += 1;
      prevFocus?.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  function invalidateExtraction() {
    extractionVersion.current += 1;
    setProposal(null);
    setExtraction(null);
    setVehicleUnavailableConfirmed(false);
  }

  function updateMessage(message: string) {
    invalidateExtraction();
    setRawMessage(message);
  }

  async function handleExtract(e: React.FormEvent) {
    e.preventDefault();
    const version = ++extractionVersion.current;
    setExtracting(true);
    setError(null);
    try {
      const res = await fetch("/api/reports/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawMessage, sourceLabel, observedAt }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Extraction failed");
      }
      if (version !== extractionVersion.current) return;
      setExtraction(data as IntakeExtractionResult);
      setProposal((data as IntakeExtractionResult).proposal);
    } catch (err) {
      if (version === extractionVersion.current) setError(err instanceof Error ? err.message : "Failed to extract field report");
    } finally {
      setExtracting(false);
    }
  }

  async function handleCommit() {
    if (!proposal) return;
    if (proposal.entityType === "road" && proposal.entityId && proposal.proposedRoadStatus) {
      const committed = await onCommitRoadUpdate({
        roadId: proposal.entityId,
        status: proposal.proposedRoadStatus,
        sourceLabel,
        observedAt: proposal.observedAt || observedAt,
        details: proposal.summary || rawMessage,
      });
      if (committed) onClose();
      else setError("The update could not be saved. Check the report and current workspace before retrying.");
      return;
    }
    if (proposal.entityType === "supply_lot" && proposal.entityId && proposal.proposedQuantity !== null) {
      const committed = await onCommitStockUpdate({
        lotId: proposal.entityId,
        usableQuantity: proposal.proposedQuantity ?? undefined,
        status: "confirmed",
        sourceLabel,
      });
      if (committed) onClose();
      else setError("The stock update could not be saved. Check the confirmed quantity before retrying.");
      return;
    }
    if (proposal.entityType === "vehicle" && proposal.entityId && vehicleUnavailableConfirmed) {
      const committed = await onCommitVehicleUnavailable(proposal.entityId);
      if (committed) onClose();
      else setError("The vehicle update could not be saved. Check the selected vehicle before retrying.");
      return;
    }
    if (proposal.entityType === "request" && proposal.entityId) {
      const committed = await onCommitDuplicate({
        targetRequestId: proposal.entityId,
        sourceLabel,
        observedAt: proposal.observedAt || observedAt,
        details: rawMessage,
      });
      if (committed) onClose();
      else setError("The duplicate report could not be saved. Check the selected request before retrying.");
      return;
    }
    setError("Please select a valid target entity and status before committing.");
  }

  return (
    <div
      ref={dialogRef}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="intake-modal-title"
    >
      <div className="modal-panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h2 id="intake-modal-title" style={{ margin: 0, fontSize: "1.15rem" }}>
            Field Report Intake &amp; Extraction
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close (Esc)
          </button>
        </div>

        <p style={{ fontSize: "0.86rem", color: "var(--text-muted)", marginTop: 0 }}>
          Enter an operational report (e.g., bridge closure, truck breakdown, or stock confirmation).
          Reports are treated as untrusted data; you review and confirm before any plan changes.
        </p>

        <form onSubmit={handleExtract}>
          <div className="field">
            <label htmlFor="intake-raw-msg">Field Message</label>
            <textarea
              id="intake-raw-msg"
              ref={textareaRef}
              rows={3}
              value={rawMessage}
              onChange={(event) => updateMessage(event.target.value)}
              required
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
            <div className="field">
              <label htmlFor="intake-source">Source Label</label>
              <input
                id="intake-source"
                type="text"
                value={sourceLabel}
                onChange={(e) => { invalidateExtraction(); setSourceLabel(e.target.value); }}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="intake-observed">Observed At (ISO)</label>
              <input
                id="intake-observed"
                type="text"
                value={observedAt}
                onChange={(e) => { invalidateExtraction(); setObservedAt(e.target.value); }}
                required
              />
            </div>
          </div>

          <div className="toolbar" style={{ marginBottom: "14px" }}>
            <button type="submit" className="btn btn-primary" disabled={extracting}>
              {extracting ? "Extracting..." : "Extract Structured Proposal"}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                updateMessage("AP-16 Heavy Relief Truck veh-1 had a mechanical breakdown and is unavailable.")
              }
            >
              Sample: Truck Breakdown
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                updateMessage("Mangalagiri Co-op confirmed 90 water cases ready for dispatch.")
              }
            >
              Sample: Confirm Mangalagiri Stock
            </button>
          </div>
        </form>

        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}

        {extraction && proposal && (
          <div
            style={{
              border: "1px solid var(--border-strong)",
              borderRadius: "var(--radius)",
              padding: "12px",
              background: "var(--surface-muted)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
              <strong>Editable Extraction Preview</strong>
              <span className={`pill ${extraction.mode === "gemini_grounded" ? "pill-ok" : "pill-info"}`}>
                {extraction.statusLabel}
              </span>
            </div>

            {proposal.missingFields.length > 0 && (
              <div className="alert alert-warn">
                Missing / unconfirmed fields: <span className="mono">{proposal.missingFields.join(", ")}</span>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <div className="field">
                <label htmlFor="prop-entity-type">Entity Type</label>
                <select
                  id="prop-entity-type"
                  value={proposal.entityType}
                  onChange={(e) =>
                    setProposal({
                      ...proposal,
                      entityType: e.target.value as ExtractedIntakeProposal["entityType"],
                      entityId: null,
                      duplicateOfRequestId: null,
                    })
                  }
                >
                  <option value="road">Road / Bridge</option>
                  <option value="supply_lot">Supply Lot</option>
                  <option value="vehicle">Vehicle</option>
                  <option value="request">Request / Duplicate</option>
                  <option value="general">General</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="prop-entity-id">Target Entity ID</label>
                <select
                  id="prop-entity-id"
                  value={proposal.entityId ?? ""}
                  onChange={(e) => { setVehicleUnavailableConfirmed(false); setProposal({ ...proposal, entityId: e.target.value || null }); }}
                >
                  <option value="">-- Select --</option>
                  {proposal.entityType === "road" &&
                    workspace.edges.map((ed) => (
                      <option key={ed.id} value={ed.id}>
                        {ed.label} ({ed.id})
                      </option>
                    ))}
                  {proposal.entityType === "supply_lot" &&
                    workspace.supplyLots.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.id} ({l.itemType})
                      </option>
                    ))}
                  {proposal.entityType === "vehicle" &&
                    workspace.vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} ({v.id})
                      </option>
                    ))}
                  {proposal.entityType === "request" &&
                    workspace.requests.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.id} - {r.destinationLabel}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {proposal.entityType === "road" && (
              <div className="field">
                <label htmlFor="prop-road-status">Proposed Road Status</label>
                <select
                  id="prop-road-status"
                  value={proposal.proposedRoadStatus ?? "conflicting"}
                  onChange={(e) =>
                    setProposal({
                      ...proposal,
                      proposedRoadStatus: e.target.value as RoadStatus,
                    })
                  }
                >
                  <option value="closed">Closed</option>
                  <option value="restricted">Restricted</option>
                  <option value="open">Open</option>
                  <option value="conflicting">Conflicting</option>
                </select>
              </div>
            )}

            {proposal.entityType === "supply_lot" && (
              <div className="field">
                <label htmlFor="prop-lot-qty">Confirmed Quantity</label>
                <input
                  id="prop-lot-qty"
                  type="number"
                  min={0}
                  value={proposal.proposedQuantity ?? ""}
                  onChange={(e) =>
                    setProposal({
                      ...proposal,
                      proposedQuantity: e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
            )}

            {proposal.entityType === "vehicle" && (
              <label>
                <input type="checkbox" checked={vehicleUnavailableConfirmed} onChange={(event) => setVehicleUnavailableConfirmed(event.target.checked)} />
                I verified that the selected vehicle is unavailable.
              </label>
            )}

            {proposal.entityType === "request" && (
              <p>Confirm that this message repeats the selected existing request. The report will be saved with its source and observation time.</p>
            )}

            <div className="toolbar" style={{ marginTop: "10px" }}>
              <button type="button" className="btn btn-primary" onClick={handleCommit}>
                Commit Verified Report
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
