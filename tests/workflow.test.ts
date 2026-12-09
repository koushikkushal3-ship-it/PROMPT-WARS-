import { describe, expect, it } from "vitest";
import { runApprovalOrchestrator, runPlanningOrchestrator } from "@/lib/agents/orchestrator";
import { generateDeterministicPlan } from "@/lib/domain/planning";
import { detectStockConflicts, getAvailableLotQuantity } from "@/lib/domain/reservations";
import {
  DomainError,
  linkDuplicateEvidence,
  recordMissionReceipt,
  transitionMission,
  updateRoadStatus,
  updateSupplyLot,
} from "@/lib/domain/workspace-engine";
import { createSeededWorkspace } from "@/lib/fixtures/flood-exercise";

describe("Reservations, Versioning & End-to-End Replanning", () => {
  it("prevents two requests competing for one lot from over-reserving stock", () => {
    const ws = createSeededWorkspace();
    // Reduce water stock to 100 cases while req-1 wants 110, and add another water request
    ws.supplyLots = ws.supplyLots.map((l) =>
      l.id === "lot-water-krishna" ? { ...l, usableQuantity: 100 } : l
    );
    ws.requests.push({
      ...ws.requests[0],
      id: "req-extra-water",
      requestedQuantity: 80,
      priority: "high",
    });

    const plan = generateDeterministicPlan(ws, { planId: "plan-test" });
    const waterMissions = plan.missions.filter((m) => m.supplierLotId === "lot-water-krishna");
    const totalProposed = waterMissions.reduce((s, m) => s + m.quantity, 0);
    expect(totalProposed).toBeLessThanOrEqual(100);
    expect(plan.unmetDemand.some((u) => u.itemType === "water_case")).toBe(true);
  });

  it("enforces idempotent approval and rejects stale revisions", () => {
    const ws = createSeededWorkspace();
    const { workspace: wsWithPlan, plan } = runPlanningOrchestrator(ws);

    const first = runApprovalOrchestrator(wsWithPlan, {
      planId: plan.id,
      basedOnRevision: 1,
      coordinatorId: "coord-1",
      idempotencyKey: "idem-key-001",
    });
    expect(first.idempotentReplay).toBe(false);
    const resCountAfterFirst = first.workspace.reservations.length;

    // Replay with same idempotencyKey does not duplicate reservations
    const replay = runApprovalOrchestrator(first.workspace, {
      planId: plan.id,
      basedOnRevision: 1,
      coordinatorId: "coord-1",
      idempotencyKey: "idem-key-001",
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.workspace.reservations.length).toBe(resCountAfterFirst);

    // Increment revision via road update, then try approving a stale plan
    const { workspace: wsWithPlan2, plan: plan2 } = runPlanningOrchestrator(ws);
    const { workspace: wsRev2 } = updateRoadStatus(wsWithPlan2, {
      roadId: "edge-prakasam-bridge",
      status: "closed",
      sourceLabel: "Observer",
      observedAt: "2026-12-09T09:10:00.000Z",
      details: "Bridge closed",
    });

    expect(() =>
      runApprovalOrchestrator(wsRev2, {
        planId: plan2.id,
        basedOnRevision: 1,
        coordinatorId: "coord-1",
        idempotencyKey: "idem-key-stale",
      })
    ).toThrowError(DomainError);
  });

  it("detects stock correction below reserved quantity without negative available stock", () => {
    const ws = createSeededWorkspace();
    const { workspace: ws1, plan } = runPlanningOrchestrator(ws);
    const { workspace: ws2 } = runApprovalOrchestrator(ws1, {
      planId: plan.id,
      basedOnRevision: 1,
      coordinatorId: "coord-1",
      idempotencyKey: "idem-stock-test",
    });

    const { workspace: ws3, stockConflicts } = updateSupplyLot(ws2, {
      lotId: "lot-water-krishna",
      usableQuantity: 40, // Below reserved 110
      status: "confirmed",
    });

    expect(stockConflicts.length).toBeGreaterThan(0);
    expect(stockConflicts[0].shortfall).toBe(70);
    const lot = ws3.supplyLots.find((l) => l.id === "lot-water-krishna")!;
    expect(getAvailableLotQuantity(lot, ws3.reservations)).toBe(0);
  });

  it("executes full workflow: generate -> approve -> close bridge -> replan -> dispatch -> partial receipt", () => {
    let ws = createSeededWorkspace();

    // 1. Generate & approve baseline plan
    const gen1 = runPlanningOrchestrator(ws);
    ws = gen1.workspace;
    const app1 = runApprovalOrchestrator(ws, {
      planId: gen1.plan.id,
      basedOnRevision: ws.operation.revision,
      coordinatorId: "coord-1",
      idempotencyKey: "e2e-approve-1",
    });
    ws = app1.workspace;

    // 2. Close Prakasam Bridge -> affected missions flagged requires_review
    const roadUpd = updateRoadStatus(ws, {
      roadId: "edge-prakasam-bridge",
      status: "closed",
      sourceLabel: "Barrage Officer",
      observedAt: "2026-12-09T09:15:00.000Z",
      details: "Bridge closed due to floodwater",
    });
    ws = roadUpd.workspace;
    expect(roadUpd.affectedMissions.length).toBeGreaterThan(0);

    // 3. Replan & approve Rev 2
    const gen2 = runPlanningOrchestrator(ws);
    ws = gen2.workspace;
    expect(gen2.comparison.diffs.some((d) => d.changeType === "rerouted")).toBe(true);

    const app2 = runApprovalOrchestrator(ws, {
      planId: gen2.plan.id,
      basedOnRevision: ws.operation.revision,
      coordinatorId: "coord-1",
      idempotencyKey: "e2e-approve-2",
    });
    ws = app2.workspace;

    // 4. Advance first mission through ready -> dispatched -> arrived -> partial receipt
    const mission = ws.missions.find((m) => m.planId === gen2.plan.id && m.status === "approved")!;
    const lotBeforeDispatch = ws.supplyLots.find((l) => l.id === mission.supplierLotId)!.usableQuantity;

    ws = transitionMission(ws, { missionId: mission.id, targetStatus: "ready", actor: "warehouse" });
    ws = transitionMission(ws, { missionId: mission.id, targetStatus: "dispatched", actor: "driver" });

    const lotAfterDispatch = ws.supplyLots.find((l) => l.id === mission.supplierLotId)!.usableQuantity;
    expect(lotAfterDispatch).toBe(lotBeforeDispatch - mission.quantity);

    ws = transitionMission(ws, { missionId: mission.id, targetStatus: "arrived", actor: "driver" });
    const partialQty = Math.max(1, mission.quantity - 10);
    ws = recordMissionReceipt(ws, {
      missionId: mission.id,
      actualReceivedQuantity: partialQty,
      actor: "shelter_lead",
      exceptionReason: "10 units damaged in transit",
    });

    const updatedReq = ws.requests.find((r) => r.id === mission.requestId)!;
    expect(updatedReq.receivedQuantity).toBe(partialQty);
    expect(updatedReq.status).toBe("partially_fulfilled");
  });

  it("links duplicate report without doubling requestedQuantity", () => {
    const ws = createSeededWorkspace();
    const beforeQty = ws.requests.find((r) => r.id === "req-3")!.requestedQuantity;
    const next = linkDuplicateEvidence(ws, {
      evidenceId: "ev-8",
      targetRequestId: "req-3",
    });
    const afterReq = next.requests.find((r) => r.id === "req-3")!;
    expect(afterReq.requestedQuantity).toBe(beforeQty);
    expect(afterReq.linkedDuplicateEvidenceIds).toContain("ev-8");
  });
});
