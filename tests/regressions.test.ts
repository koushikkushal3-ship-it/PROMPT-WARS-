import { describe, expect, it } from "vitest";
import { runApprovalOrchestrator, runPlanningOrchestrator } from "@/lib/agents/orchestrator";
import { recordDuplicateReport, recordMissionReceipt, transitionMission, updateRoadStatus, updateSupplyLot } from "@/lib/domain/workspace-engine";
import { createSeededWorkspace } from "@/lib/fixtures/flood-exercise";
import { extractFieldReportWithLocalRules } from "@/lib/integrations/gemini";

function approvedWorkspace() {
  const generated = runPlanningOrchestrator(createSeededWorkspace());
  return runApprovalOrchestrator(generated.workspace, {
    planId: generated.plan.id,
    basedOnRevision: generated.workspace.operation.revision,
    coordinatorId: "test-coordinator",
    idempotencyKey: "regression-approval",
  }).workspace;
}

describe("Operational regressions", () => {
  it.each(["impassable", "not passable", "not open"])("keeps a road reported as %s closed", (condition) => {
    expect(extractFieldReportWithLocalRules(`Prakasam bridge is ${condition}`).proposedRoadStatus).toBe("closed");
  });

  it("leaves unnamed bridges unresolved and preserves specific bridge identities", () => {
    expect(extractFieldReportWithLocalRules("A bridge is closed").entityId).toBeNull();
    expect(extractFieldReportWithLocalRules("Yanamalakuduru bridge is closed").entityId).toBe("edge-bridge-yana");
  });

  it("extracts quantities with units instead of vehicle IDs and clock values", () => {
    expect(extractFieldReportWithLocalRules("At 09:15 Mangalagiri confirmed 90 cases").proposedQuantity).toBe(90);
    expect(extractFieldReportWithLocalRules("Truck veh-2 broke down at 09:15").proposedQuantity).toBeNull();
    expect(extractFieldReportWithLocalRules("Truck veh-2 broke down").entityId).toBe("veh-2");
  });

  it("preserves new duplicate-report evidence without changing demand or the seeded evidence", () => {
    const original = createSeededWorkspace();
    const updated = recordDuplicateReport(original, {
      targetRequestId: "req-1",
      sourceLabel: "Shelter radio",
      observedAt: original.operation.scenarioTime,
      details: "Duplicate radio report for Bhavanipuram water request",
    });
    expect(updated.evidence).toHaveLength(original.evidence.length + 1);
    expect(updated.evidence.at(-1)).toMatchObject({ sourceLabel: "Shelter radio", isDuplicateOfRequestId: "req-1" });
    expect(updated.requests[0].requestedQuantity).toBe(original.requests[0].requestedQuantity);
    expect(updated.evidence.find((item) => item.id === "ev-8")).toEqual(original.evidence.find((item) => item.id === "ev-8"));
  });

  it("requires a revised approval after a bridge closure", () => {
    let workspace = approvedWorkspace();
    const mission = workspace.missions.find((item) => item.routeEdgeIds.includes("edge-prakasam-bridge"))!;
    workspace = updateRoadStatus(workspace, {
      roadId: "edge-prakasam-bridge", status: "closed", sourceLabel: "Officer",
      observedAt: workspace.operation.scenarioTime, details: "Flood closure",
    }).workspace;
    expect(() => transitionMission(workspace, { missionId: mission.id, targetStatus: "ready", actor: "warehouse" })).toThrow();
  });

  it("rejects concurrent trips on one vehicle without deducting extra stock", () => {
    let workspace = approvedWorkspace();
    const pair = workspace.missions.filter((mission) => mission.vehicleId === workspace.missions[0].vehicleId);
    expect(pair.length).toBeGreaterThan(1);
    for (const mission of pair.slice(0, 2)) {
      workspace = transitionMission(workspace, { missionId: mission.id, targetStatus: "ready", actor: "warehouse" });
    }
    workspace = transitionMission(workspace, { missionId: pair[0].id, targetStatus: "dispatched", actor: "driver" });
    const before = structuredClone(workspace);
    expect(() => transitionMission(workspace, { missionId: pair[1].id, targetStatus: "dispatched", actor: "driver" })).toThrow(/already serving/);
    expect(workspace).toEqual(before);
  });

  it("validates direct browser mutations as well as HTTP inputs", () => {
    const workspace = approvedWorkspace();
    expect(() => updateSupplyLot(workspace, { lotId: workspace.supplyLots[0].id, usableQuantity: -1 })).toThrow();
    expect(() => recordMissionReceipt(workspace, { missionId: workspace.missions[0].id, actualReceivedQuantity: NaN, actor: "driver" })).toThrow();
  });

  it("invalidates older proposals when mission progress changes available resources", () => {
    const workspace = approvedWorkspace();
    const proposal = runPlanningOrchestrator(workspace);
    const changed = transitionMission(proposal.workspace, {
      missionId: workspace.missions[0].id, targetStatus: "ready", actor: "warehouse",
    });
    expect(changed.operation.revision).toBeGreaterThan(proposal.plan.basedOnRevision);
    expect(() => runApprovalOrchestrator(changed, {
      planId: proposal.plan.id, basedOnRevision: proposal.plan.basedOnRevision,
      coordinatorId: "coordinator", idempotencyKey: "stale-mission-progress",
    })).toThrow(/Stale revision/);
  });

  it("rejects reuse of an approval key for a different plan", () => {
    const workspace = approvedWorkspace();
    expect(() => runApprovalOrchestrator(workspace, {
      planId: "different-plan", basedOnRevision: 1,
      coordinatorId: "test-coordinator", idempotencyKey: "regression-approval",
    })).toThrow(/different approval/);
  });
});
