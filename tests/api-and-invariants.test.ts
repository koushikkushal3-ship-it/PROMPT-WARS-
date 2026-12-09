import { describe, expect, it } from "vitest";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as importPreviewPost } from "@/app/api/import/preview/route";
import { POST as approvePlanPost } from "@/app/api/plans/[id]/approve/route";
import { POST as generatePlanPost } from "@/app/api/plans/generate/route";
import { evaluateDisruptionImpact } from "@/lib/domain/impact";
import { generateDeterministicPlan } from "@/lib/domain/planning";
import { createSeededWorkspace } from "@/lib/fixtures/flood-exercise";

describe("API Route Integration & Additional Invariants", () => {
  it("exposes honest health status without leaking secrets", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("ok");
    expect(data.mode).toBe("private_browser_demo");
    expect(JSON.stringify(data)).not.toContain("GEMINI_API_KEY");
  });

  it("rejects expired plans and conflicting road edges under exclude_unverified policy", async () => {
    const ws = createSeededWorkspace();
    // Mark Prakasam Bridge as conflicting
    ws.edges = ws.edges.map((e) =>
      e.id === "edge-prakasam-bridge" ? { ...e, status: "conflicting" as const } : e
    );
    const plan = generateDeterministicPlan(ws, { planId: "plan-conflict-test" });
    // Conflicting bridge must be excluded from proposed routes
    for (const m of plan.missions) {
      expect(m.routeEdgeIds).not.toContain("edge-prakasam-bridge");
    }

    // Test expired plan rejection via /api/plans/[id]/approve
    const expiredWs = createSeededWorkspace();
    const genRes = await generatePlanPost(
      new Request("http://localhost/api/plans/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace: expiredWs }),
      })
    );
    expect(genRes.status).toBe(200);
    const genData = await genRes.json();

    // Advance scenarioTime past plan.expiresAt
    genData.workspace.operation.scenarioTime = "2026-12-09T18:00:00.000Z";
    const appRes = await approvePlanPost(
      new Request(`http://localhost/api/plans/${genData.plan.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace: genData.workspace,
          basedOnRevision: genData.workspace.operation.revision,
          coordinatorId: "coord-1",
          idempotencyKey: "expired-test-key",
        }),
      }),
      { params: Promise.resolve({ id: genData.plan.id }) }
    );
    expect(appRes.status).toBe(409);
    const appErr = await appRes.json();
    expect(appErr.error).toContain("expired");
  });

  it("does not silently rewrite en-route dispatched missions when a bridge closes", () => {
    const ws = createSeededWorkspace();
    ws.missions.push({
      id: "m-enroute-1",
      planId: "plan-1",
      requestId: "req-2",
      supplierLotId: "lot-med-krishna",
      vehicleId: "veh-1",
      itemType: "medical_kit",
      quantity: 45,
      unit: "kits",
      weightKg: 225,
      routeNodeIds: ["wh-krishna", "jct-kanakadurga", "br-prakasam", "sh-patamata"],
      routeEdgeIds: ["edge-whk-jct", "edge-prakasam-bridge", "edge-bridge-patamata"],
      repositionNodeIds: ["wh-krishna"],
      repositionEdgeIds: [],
      estimatedTravelMinutes: 68,
      estimatedArrivalAt: "2026-12-09T10:08:00.000Z",
      status: "dispatched",
    });

    ws.edges = ws.edges.map((e) =>
      e.id === "edge-prakasam-bridge" ? { ...e, status: "closed" as const } : e
    );

    const affected = evaluateDisruptionImpact(ws);
    const enRouteReport = affected.find((a) => a.missionId === "m-enroute-1");
    expect(enRouteReport).toBeDefined();
    expect(enRouteReport?.isEnRoute).toBe(true);
    expect(enRouteReport?.newStatus).toBe("dispatched");
  });

  it("validates import preview endpoint and rejects malformed JSON", async () => {
    const validRes = await importPreviewPost(
      new Request("http://localhost/api/import/preview", {
        method: "POST",
        body: JSON.stringify({
          roadUpdates: [
            {
              roadId: "edge-prakasam-bridge",
              status: "closed",
              observedAt: "2026-12-09T09:15:00.000Z",
              details: "Closed",
            },
          ],
        }),
      })
    );
    expect(validRes.status).toBe(200);
    const validData = await validRes.json();
    expect(validData.valid).toBe(true);
    expect(validData.roadUpdateCount).toBe(1);

    const badRes = await importPreviewPost(
      new Request("http://localhost/api/import/preview", {
        method: "POST",
        body: '{"__proto__": {"polluted": true}}',
      })
    );
    expect(badRes.status).toBe(400);
  });
});
