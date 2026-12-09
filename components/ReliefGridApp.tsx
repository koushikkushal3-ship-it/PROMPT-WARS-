"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ITEM_LABELS, ITEM_TYPES, PRIORITY_LEVELS } from "@/lib/domain/constants";
import type { PlanComparison } from "@/lib/domain/impact";
import { comparePlans } from "@/lib/domain/impact";
import type {
  OperationWorkspace,
  Plan,
  RoadStatus,
  WeatherContext,
} from "@/lib/domain/models";
import {
  detectStockConflicts,
  getActiveReservedQuantity,
  getAvailableLotQuantity,
} from "@/lib/domain/reservations";
import {
  addSupplyRequest,
  linkDuplicateEvidence,
  recordMissionReceipt,
  transitionMission,
  updateRoadStatus,
  updateSupplyLot,
  updateVehicle,
} from "@/lib/domain/workspace-engine";
import { createSeededWorkspace } from "@/lib/fixtures/flood-exercise";
import {
  loadDemoWorkspace,
  resetDemoWorkspace,
  saveDemoWorkspace,
} from "@/lib/storage/browser-demo";
import { FieldIntakeModal } from "./FieldIntakeModal";
import { NetworkMap } from "./NetworkMap";
import { PlanComparisonPanel } from "./PlanComparisonPanel";

type TabId = "overview" | "requests" | "supplies" | "fleet" | "plans" | "evidence";
type SimRole = "coordinator" | "warehouse_operator" | "field_reporter" | "driver";

interface HealthStatus {
  geminiStatusLabel: string;
  geminiConnected: boolean;
}

export function ReliefGridApp() {
  const [workspace, setWorkspace] = useState<OperationWorkspace>(() =>
    createSeededWorkspace()
  );
  const [hydrated, setHydrated] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [simRole, setSimRole] = useState<SimRole>("coordinator");
  const [weather, setWeather] = useState<WeatherContext | null>(null);
  const [health, setHealth] = useState<HealthStatus>({
    geminiStatusLabel: "Local rules active; Gemini not connected",
    geminiConnected: false,
  });
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [latestProposedPlan, setLatestProposedPlan] = useState<Plan | null>(null);
  const [latestComparison, setLatestComparison] = useState<PlanComparison | null>(null);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [announcement, setAnnouncement] = useState<string>("");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // New request form state
  const [newReqDest, setNewReqDest] = useState("sh-bhavanipuram");
  const [newReqItem, setNewReqItem] = useState<(typeof ITEM_TYPES)[number]>("water_case");
  const [newReqQty, setNewReqQty] = useState(30);
  const [newReqPriority, setNewReqPriority] = useState<(typeof PRIORITY_LEVELS)[number]>("high");

  // Receipt input state keyed by missionId
  const [receiptInputs, setReceiptInputs] = useState<Record<string, { qty: number; note: string }>>({});

  // Import preview state
  const [importText, setImportText] = useState("");
  const [importPreviewResult, setImportPreviewResult] = useState<string | null>(null);

  const announce = useCallback((msg: string) => {
    setAnnouncement(msg);
    setErrorBanner(null);
  }, []);

  useEffect(() => {
    let active = true;
    loadDemoWorkspace().then((ws) => {
      if (!active) return;
      setWorkspace(ws);
      const lastPlan = ws.plans[ws.plans.length - 1] ?? null;
      setLatestProposedPlan(lastPlan);
      if (lastPlan && ws.activePlanId) {
        const prev = ws.plans.find((p) => p.id === ws.activePlanId) ?? null;
        setLatestComparison(comparePlans(prev?.id === lastPlan.id ? null : prev, lastPlan, ws));
      }
      setHydrated(true);
    });

    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d?.integrations?.gemini?.statusLabel) {
          setHealth({
            geminiStatusLabel: d.integrations.gemini.statusLabel,
            geminiConnected: Boolean(d.integrations.gemini.connected),
          });
        }
      })
      .catch(() => {});

    fetch("/api/weather")
      .then((r) => r.json())
      .then((w: WeatherContext) => {
        if (active) setWeather(w);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const persistWorkspace = useCallback(async (nextWs: OperationWorkspace) => {
    setWorkspace(nextWs);
    try {
      await saveDemoWorkspace(nextWs);
    } catch {
      setErrorBanner("Could not persist to IndexedDB in this browser session.");
    }
  }, []);

  async function handleResetDemo() {
    const fresh = await resetDemoWorkspace();
    setWorkspace(fresh);
    setLatestProposedPlan(null);
    setLatestComparison(null);
    setSelectedMissionId(null);
    announce("Reset synthetic Vijayawada flood exercise to Revision 1.");
  }

  async function handleGeneratePlan() {
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/plans/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace, actor: simRole }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Plan generation failed");

      await persistWorkspace(data.workspace);
      setLatestProposedPlan(data.plan);
      setLatestComparison(data.comparison);
      if (data.plan.missions.length > 0) {
        setSelectedMissionId(data.plan.missions[0].id);
      }
      announce(
        `Generated ${data.plan.id} at Rev ${data.workspace.operation.revision} with ${data.plan.missions.length} mission(s).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to generate plan");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprovePlan(plan: Plan) {
    setBusy(true);
    setErrorBanner(null);
    try {
      const idempotencyKey = `approve-${plan.id}-rev${plan.basedOnRevision}`;
      const res = await fetch(`/api/plans/${plan.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace,
          basedOnRevision: workspace.operation.revision,
          coordinatorId: simRole,
          idempotencyKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Approval failed");

      await persistWorkspace(data.workspace);
      const updatedPlan = data.workspace.plans.find((p: Plan) => p.id === plan.id) ?? plan;
      setLatestProposedPlan(updatedPlan);
      announce(
        `Approved ${plan.id} at Rev ${workspace.operation.revision}. Reservations committed atomically.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to approve plan");
    } finally {
      setBusy(false);
    }
  }

  async function handleRoadUpdate(params: {
    roadId: string;
    status: RoadStatus;
    sourceLabel: string;
    observedAt: string;
    details: string;
  }) {
    try {
      const { workspace: nextWs, affectedMissions } = updateRoadStatus(workspace, {
        ...params,
        actor: simRole,
      });
      await persistWorkspace(nextWs);
      announce(
        `Updated road ${params.roadId} to ${params.status} (Rev ${nextWs.operation.revision}). ${affectedMissions.length} mission(s) flagged for review.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Road update failed");
    }
  }

  async function handleStockUpdate(params: {
    lotId: string;
    usableQuantity?: number;
    status: "confirmed" | "awaiting_confirmation";
    sourceLabel?: string;
  }) {
    try {
      const { workspace: nextWs, stockConflicts } = updateSupplyLot(workspace, {
        ...params,
        actor: simRole,
      });
      await persistWorkspace(nextWs);
      announce(
        `Updated ${params.lotId} (Rev ${nextWs.operation.revision}). Stock conflicts: ${stockConflicts.length}.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Stock update failed");
    }
  }

  async function handleVehicleUnavailable(vehicleId: string) {
    try {
      const { workspace: nextWs, affectedMissions } = updateVehicle(workspace, {
        vehicleId,
        status: "unavailable",
        actor: simRole,
      });
      await persistWorkspace(nextWs);
      announce(
        `Marked ${vehicleId} unavailable (Rev ${nextWs.operation.revision}). ${affectedMissions.length} mission(s) affected.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Vehicle update failed");
    }
  }

  async function handleLinkDuplicate(evidenceId: string, requestId: string) {
    try {
      const nextWs = linkDuplicateEvidence(workspace, {
        evidenceId,
        targetRequestId: requestId,
        actor: simRole,
      });
      await persistWorkspace(nextWs);
      announce(`Linked duplicate evidence ${evidenceId} to ${requestId} without doubling demand.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to link duplicate");
    }
  }

  async function handleMissionTransition(
    missionId: string,
    targetStatus: "ready" | "dispatched" | "arrived" | "exception"
  ) {
    try {
      const nextWs = transitionMission(workspace, {
        missionId,
        targetStatus,
        actor: simRole,
      });
      await persistWorkspace(nextWs);
      announce(`Mission ${missionId} moved to ${targetStatus}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Mission transition failed");
    }
  }

  async function handleRecordReceipt(missionId: string, defaultQty: number) {
    const input = receiptInputs[missionId] ?? { qty: defaultQty, note: "" };
    try {
      const nextWs = recordMissionReceipt(workspace, {
        missionId,
        actualReceivedQuantity: input.qty,
        actor: simRole,
        exceptionReason: input.note || undefined,
      });
      await persistWorkspace(nextWs);
      announce(`Recorded receipt of ${input.qty} units for ${missionId}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Receipt recording failed");
    }
  }

  async function handleCreateRequest(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { workspace: nextWs, request } = addSupplyRequest(workspace, {
        destinationNodeId: newReqDest,
        itemType: newReqItem,
        requestedQuantity: newReqQty,
        priority: newReqPriority,
        neededBy: "2026-12-09T16:30:00.000Z",
        sourceLabel: `${simRole} entry`,
        observedAt: workspace.operation.scenarioTime,
        details: `Manual request added for ${newReqQty} ${newReqItem}.`,
        actor: simRole,
      });
      await persistWorkspace(nextWs);
      announce(`Added request ${request.id} (Rev ${nextWs.operation.revision}).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to add request");
    }
  }

  async function handleImportPreview() {
    setImportPreviewResult(null);
    try {
      const res = await fetch("/api/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: importText,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import validation failed");
      setImportPreviewResult(
        `Valid JSON import preview: ${data.requestCount} request(s), ${data.roadUpdateCount} road update(s).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Import preview failed");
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

  const openRequestsCount = workspace.requests.filter(
    (r) => r.status === "open" || r.status === "partially_fulfilled"
  ).length;
  const reviewMissionsCount = workspace.missions.filter(
    (m) => m.status === "requires_review"
  ).length;
  const availableVehiclesCount = workspace.vehicles.filter(
    (v) => v.status === "available"
  ).length;
  const unresolvedEvidenceCount = workspace.evidence.filter(
    (e) => e.status === "unverified" || e.status === "conflicting"
  ).length;
  const stockConflicts = detectStockConflicts(
    workspace.supplyLots,
    workspace.reservations
  );

  const selectedMission =
    workspace.missions.find((m) => m.id === selectedMissionId) ??
    latestProposedPlan?.missions.find((m) => m.id === selectedMissionId) ??
    workspace.missions[0] ??
    latestProposedPlan?.missions[0] ??
    null;

  return (
    <>
      <header className="topbar no-print">
        <div className="topbar-inner">
          <div>
            <h1 className="brand-title">
              ReliefGrid
              <span className="pill pill-sim">SYNTHETIC TRAINING DATA</span>
              <span className="pill pill-rev">Rev {workspace.operation.revision}</span>
            </h1>
            <div style={{ fontSize: "0.8rem", color: "#cbd5e1", marginTop: "2px" }}>
              {workspace.operation.title} • Storage:{" "}
              {hydrated ? "Private Browser Demo (IndexedDB)" : "Loading..."}
            </div>
          </div>

          <div className="meta-strip">
            <span className={`pill ${health.geminiConnected ? "pill-ok" : "pill-info"}`}>
              {health.geminiStatusLabel}
            </span>
            <label htmlFor="sim-role-select" className="sr-only">
              Simulation Role
            </label>
            <select
              id="sim-role-select"
              value={simRole}
              onChange={(e) => setSimRole(e.target.value as SimRole)}
              aria-label="Simulation Role"
              style={{
                padding: "4px 8px",
                borderRadius: "6px",
                border: "1px solid #64748b",
                background: "#1e293b",
                color: "#f8fafc",
                fontSize: "0.82rem",
              }}
            >
              <option value="coordinator">Sim Role: Coordinator</option>
              <option value="warehouse_operator">Sim Role: Warehouse Operator</option>
              <option value="field_reporter">Sim Role: Field Reporter</option>
              <option value="driver">Sim Role: Driver</option>
            </select>
            <button type="button" className="btn btn-sm" onClick={handleResetDemo}>
              Reset Demo
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="container">
        <div aria-live="polite" className="sr-only">
          {announcement}
        </div>

        {announcement && (
          <div className="alert alert-info no-print" role="status">
            {announcement}
          </div>
        )}

        {errorBanner && (
          <div className="alert alert-danger no-print" role="alert">
            <strong>Action blocked:</strong> {errorBanner}
          </div>
        )}

        {stockConflicts.length > 0 && (
          <div className="alert alert-danger" role="alert">
            <strong>Stock Conflict Detected:</strong>{" "}
            {stockConflicts
              .map(
                (c) =>
                  `${c.lotId} has ${c.usableQuantity} usable but ${c.activeReserved} reserved (shortfall ${c.shortfall}). Regenerate and reapprove plan.`
              )
              .join(" ")}
          </div>
        )}

        <nav className="nav-tabs no-print" role="tablist" aria-label="ReliefGrid Workspace Sections">
          {(
            [
              ["overview", "1. Operation Overview"],
              ["requests", `2. Requests (${openRequestsCount})`],
              ["supplies", "3. Supplies & Suppliers"],
              ["fleet", `4. Fleet (${availableVehiclesCount} avail)`],
              ["plans", "5. Plans & Missions"],
              ["evidence", `6. Evidence & Audit (${unresolvedEvidenceCount} open)`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              className="tab-btn"
              onClick={() => setActiveTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        {activeTab === "overview" && (
          <>
            <div className="grid-kpi">
              <div className="card">
                <div className="kpi-label">Open Requests</div>
                <div className="kpi-value">{openRequestsCount}</div>
                <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  {workspace.requests.length} total shelter requests
                </div>
              </div>
              <div className="card">
                <div className="kpi-label">Missions Awaiting Review</div>
                <div
                  className="kpi-value"
                  style={{ color: reviewMissionsCount > 0 ? "var(--red)" : "var(--text)" }}
                >
                  {reviewMissionsCount}
                </div>
                <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  Flagged by changed field evidence
                </div>
              </div>
              <div className="card">
                <div className="kpi-label">Vehicles Available</div>
                <div className="kpi-value">
                  {availableVehiclesCount} / {workspace.vehicles.length}
                </div>
                <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  Tracked with observation timestamps
                </div>
              </div>
              <div className="card">
                <div className="kpi-label">Unresolved Evidence Issues</div>
                <div
                  className="kpi-value"
                  style={{ color: unresolvedEvidenceCount > 0 ? "var(--amber)" : "var(--text)" }}
                >
                  {unresolvedEvidenceCount}
                </div>
                <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  Unverified, aging, or duplicate reports
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-title">
                <span>Coordinator Actions &amp; Scenario Controls</span>
                <span className="mono" style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  Scenario Clock: {workspace.operation.scenarioTime}
                </span>
              </div>
              <div className="toolbar" style={{ marginBottom: "10px" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={handleGeneratePlan}
                >
                  {busy ? "Planning..." : "Generate Plan"}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setActiveTab("plans")}
                >
                  Review Plan Changes
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setIntakeOpen(true)}
                >
                  Add Field Report (Intake Agent)
                </button>
              </div>
              <div className="toolbar">
                <span style={{ fontSize: "0.82rem", fontWeight: 600, color: "var(--text-muted)" }}>
                  Disruption Scenarios:
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() =>
                    handleRoadUpdate({
                      roadId: "edge-prakasam-bridge",
                      status: "closed",
                      sourceLabel: "Barrage Duty Officer",
                      observedAt: "2026-12-09T09:15:00.000Z",
                      details: "Prakasam Barrage Bridge closed due to rising floodwater over deck.",
                    })
                  }
                >
                  1. Close Prakasam Bridge
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-amber"
                  onClick={() =>
                    handleStockUpdate({
                      lotId: "lot-water-krishna",
                      usableQuantity: 60,
                      status: "confirmed",
                      sourceLabel: "Krishna Storekeeper",
                    })
                  }
                >
                  2. Stock Correction (Water → 60)
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleLinkDuplicate("ev-8", "req-3")}
                >
                  3. Link Duplicate Report (ev-8)
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    handleStockUpdate({
                      lotId: "lot-water-mangalagiri",
                      usableQuantity: 90,
                      status: "confirmed",
                      sourceLabel: "Mangalagiri Co-op",
                    })
                  }
                >
                  4. Confirm Mangalagiri Stock
                </button>
              </div>
            </div>

            <div className="grid-2">
              <div className="card">
                <h2 className="card-title">
                  Schematic Logistics Network (Synthetic Training Data)
                </h2>
                <NetworkMap
                  nodes={workspace.nodes}
                  edges={workspace.edges}
                  missions={
                    workspace.missions.length > 0
                      ? workspace.missions
                      : latestProposedPlan?.missions ?? []
                  }
                  selectedMissionId={selectedMission?.id ?? null}
                  onSelectMission={setSelectedMissionId}
                />
              </div>

              <div>
                <div className="card">
                  <h2 className="card-title">Live Weather Context (External)</h2>
                  {weather ? (
                    <>
                      <div style={{ marginBottom: "6px" }}>
                        <span
                          className={`pill ${weather.available ? "pill-ok" : "pill-warn"}`}
                        >
                          {weather.available ? "Open-Meteo Modelled Weather" : "Weather Unavailable"}
                        </span>
                      </div>
                      <p style={{ margin: "6px 0", fontWeight: 600 }}>{weather.summary}</p>
                      <p style={{ margin: "4px 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
                        {weather.disclaimer}
                      </p>
                      {weather.providerTime && (
                        <div className="mono" style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                          Provider time: {weather.providerTime} | Fetched: {weather.fetchedAt}
                        </div>
                      )}
                    </>
                  ) : (
                    <p style={{ margin: 0, color: "var(--text-muted)" }}>Loading weather context...</p>
                  )}
                </div>

                <div className="card">
                  <h2 className="card-title">Selected Mission Inspector</h2>
                  {selectedMission ? (
                    <div style={{ fontSize: "0.875rem" }}>
                      <p style={{ margin: "0 0 6px" }}>
                        <strong>Mission:</strong> <span className="mono">{selectedMission.id}</span>{" "}
                        <span className="pill pill-info">{selectedMission.status}</span>
                      </p>
                      <p style={{ margin: "0 0 6px" }}>
                        <strong>Cargo:</strong> {selectedMission.quantity} {selectedMission.unit}{" "}
                        ({selectedMission.itemType}, {selectedMission.weightKg} kg)
                      </p>
                      <p style={{ margin: "0 0 6px" }}>
                        <strong>Vehicle:</strong> <span className="mono">{selectedMission.vehicleId}</span> |{" "}
                        <strong>Lot:</strong> <span className="mono">{selectedMission.supplierLotId}</span>
                      </p>
                      <p style={{ margin: "0 0 6px" }}>
                        <strong>Route:</strong>{" "}
                        <span className="mono">{selectedMission.routeNodeIds.join(" → ")}</span>
                      </p>
                      <p style={{ margin: "0 0 6px" }}>
                        <strong>Est. Travel + Handling:</strong> {selectedMission.estimatedTravelMinutes} min
                        (ETA {selectedMission.estimatedArrivalAt})
                      </p>
                      {selectedMission.reviewReason && (
                        <div className="alert alert-danger" style={{ marginTop: "8px" }}>
                          <strong>Review Required:</strong> {selectedMission.reviewReason}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p style={{ margin: 0, color: "var(--text-muted)" }}>
                      Generate a plan to inspect proposed or approved mission details.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {activeTab === "requests" && (
          <div className="grid-2">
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
                    {workspace.requests.map((r) => (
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

            <div className="card">
              <h2 className="card-title">Add Validated Supply Request</h2>
              <form onSubmit={handleCreateRequest}>
                <div className="field">
                  <label htmlFor="req-dest">Destination Shelter</label>
                  <select
                    id="req-dest"
                    value={newReqDest}
                    onChange={(e) => setNewReqDest(e.target.value)}
                  >
                    {workspace.nodes
                      .filter((n) => n.kind === "shelter")
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.label}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="req-item">Supply Item</label>
                  <select
                    id="req-item"
                    value={newReqItem}
                    onChange={(e) => setNewReqItem(e.target.value as (typeof ITEM_TYPES)[number])}
                  >
                    {ITEM_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {ITEM_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="req-qty">Quantity</label>
                  <input
                    id="req-qty"
                    type="number"
                    min={1}
                    max={10000}
                    value={newReqQty}
                    onChange={(e) => setNewReqQty(Number(e.target.value))}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="req-prio">Operational Priority</label>
                  <select
                    id="req-prio"
                    value={newReqPriority}
                    onChange={(e) =>
                      setNewReqPriority(e.target.value as (typeof PRIORITY_LEVELS)[number])
                    }
                  >
                    {PRIORITY_LEVELS.map((p) => (
                      <option key={p} value={p}>
                        {p.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn btn-primary">
                  Create Request (Increments Revision)
                </button>
              </form>
            </div>
          </div>
        )}

        {activeTab === "supplies" && (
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
                                  handleStockUpdate({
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
                                handleStockUpdate({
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
        )}

        {activeTab === "fleet" && (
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
                          onClick={() => handleVehicleUnavailable(v.id)}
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
        )}

        {activeTab === "plans" && (
          <>
            <PlanComparisonPanel
              workspace={workspace}
              proposedPlan={latestProposedPlan}
              comparison={latestComparison}
              onApprovePlan={handleApprovePlan}
            />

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
                        const recInput = receiptInputs[m.id] ?? {
                          qty: m.quantity,
                          note: "",
                        };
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
                                    onClick={() => handleMissionTransition(m.id, "ready")}
                                  >
                                    Mark Ready
                                  </button>
                                )}
                                {m.status === "ready" && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    onClick={() => handleMissionTransition(m.id, "dispatched")}
                                  >
                                    Dispatch
                                  </button>
                                )}
                                {m.status === "dispatched" && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    onClick={() => handleMissionTransition(m.id, "arrived")}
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
                                      onClick={() => handleRecordReceipt(m.id, m.quantity)}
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
          </>
        )}

        {activeTab === "evidence" && (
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
                                  handleLinkDuplicate(ev.id, ev.isDuplicateOfRequestId!)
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
                  <span>Export &amp; Validated Import Preview</span>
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
                    onChange={(e) => setImportText(e.target.value)}
                  />
                </div>
                <button type="button" className="btn btn-sm" onClick={handleImportPreview}>
                  Validate Import Payload
                </button>
                {importPreviewResult && (
                  <div className="alert alert-info" style={{ marginTop: "8px" }}>
                    {importPreviewResult}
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
        )}
      </main>

      <FieldIntakeModal
        isOpen={intakeOpen}
        workspace={workspace}
        onClose={() => setIntakeOpen(false)}
        onCommitRoadUpdate={handleRoadUpdate}
        onCommitStockUpdate={handleStockUpdate}
        onCommitVehicleUnavailable={handleVehicleUnavailable}
        onLinkDuplicate={handleLinkDuplicate}
      />
    </>
  );
}
