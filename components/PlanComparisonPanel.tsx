"use client";

import React from "react";
import type { PlanComparison } from "@/lib/domain/impact";
import type { OperationWorkspace, Plan } from "@/lib/domain/models";

interface PlanComparisonPanelProps {
  workspace: OperationWorkspace;
  proposedPlan: Plan | null;
  comparison: PlanComparison | null;
  onApprovePlan: (plan: Plan) => void;
}

export function PlanComparisonPanel({
  workspace,
  proposedPlan,
  comparison,
  onApprovePlan,
}: PlanComparisonPanelProps) {
  if (!proposedPlan) {
    return (
      <div className="card">
        <h3 className="card-title">Plan Comparison &amp; Reapproval</h3>
        <p style={{ color: "var(--text-muted)", margin: 0 }}>
          No proposed plan generated yet at Revision {workspace.operation.revision}. Click{" "}
          <strong>Generate Plan</strong> to run the multi-agent planning pipeline.
        </p>
      </div>
    );
  }

  const isStale = proposedPlan.basedOnRevision !== workspace.operation.revision;
  const isApproved = proposedPlan.status === "approved";

  return (
    <div className="card">
      <div className="card-title">
        <span>
          Plan Proposal <span className="mono">{proposedPlan.id}</span> (Based on Rev{" "}
          {proposedPlan.basedOnRevision})
        </span>
        <div className="toolbar no-print">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => window.print()}
          >
            Print Mission Brief
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isStale || isApproved || proposedPlan.status !== "proposed"}
            onClick={() => onApprovePlan(proposedPlan)}
          >
            {isApproved
              ? "Approved & Reserved"
              : isStale
                ? `Stale (Current Rev ${workspace.operation.revision}) — Regenerate`
                : `Approve Plan (Rev ${proposedPlan.basedOnRevision})`}
          </button>
        </div>
      </div>

      {isStale && !isApproved && (
        <div className="alert alert-danger" role="alert">
          <strong>Stale Revision Guard:</strong> This proposal was generated at Rev{" "}
          {proposedPlan.basedOnRevision}, but the operation is now at Rev{" "}
          {workspace.operation.revision}. Approval is blocked until you regenerate a plan against
          current evidence.
        </div>
      )}

      <div className="alert alert-info">
        <strong>Briefing:</strong> {proposedPlan.briefingText}
      </div>

      {proposedPlan.issues.length > 0 && (
        <div className="alert alert-warn">
          <strong>Operational Issues &amp; Warnings ({proposedPlan.issues.length}):</strong>
          <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
            {proposedPlan.issues.map((iss, idx) => (
              <li key={idx}>
                <span className="mono">[{iss.code}]</span> {iss.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {comparison && comparison.diffs.length > 0 && (
        <div style={{ marginBottom: "14px" }}>
          <h4 style={{ margin: "0 0 8px" }}>
            Side-by-Side Comparison ({comparison.previousPlanId ?? "Initial Baseline"} →{" "}
            {comparison.proposedPlanId})
          </h4>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Request / Shelter</th>
                  <th>Change</th>
                  <th>Previous Qty / Route</th>
                  <th>Proposed Qty / Route</th>
                  <th>Explanation</th>
                </tr>
              </thead>
              <tbody>
                {comparison.diffs.map((d) => (
                  <tr key={d.requestId}>
                    <td>
                      <strong>{d.destinationLabel}</strong>
                      <div className="mono">{d.itemType}</div>
                    </td>
                    <td>
                      <span
                        className={`pill ${
                          d.changeType === "unchanged"
                            ? "pill-ok"
                            : d.changeType === "dropped"
                              ? "pill-danger"
                              : "pill-warn"
                        }`}
                      >
                        {d.changeType.replace("_", " ").toUpperCase()}
                      </span>
                    </td>
                    <td>
                      {d.previousQuantity} {d.unit}
                      <div className="mono" style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                        {d.previousRouteLabel}
                      </div>
                    </td>
                    <td>
                      {d.proposedQuantity} {d.unit}
                      <div className="mono" style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                        {d.proposedRouteLabel}
                      </div>
                    </td>
                    <td>{d.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {proposedPlan.unmetDemand.length > 0 && (
        <div className="alert alert-danger">
          <strong>Remaining Unmet Demand ({proposedPlan.unmetDemand.length}):</strong>
          <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
            {proposedPlan.unmetDemand.map((u) => (
              <li key={u.requestId}>
                <strong>{u.destinationLabel}</strong>: {u.remainingNeed} {u.unit} ({u.reason}) —{" "}
                {u.explanation}
              </li>
            ))}
          </ul>
        </div>
      )}

      <details>
        <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: "0.875rem" }}>
          Agent Collaboration Trace ({proposedPlan.agentSteps.length} stages)
        </summary>
        <ul style={{ margin: "8px 0 0 18px", padding: 0, fontSize: "0.85rem" }}>
          {proposedPlan.agentSteps.map((step, i) => (
            <li key={i} style={{ marginBottom: "4px" }}>
              <strong style={{ textTransform: "capitalize" }}>{step.agent} Agent</strong>{" "}
              <span className="pill pill-sim">{step.mode}</span>: {step.summary}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
