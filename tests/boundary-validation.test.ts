import { applyWorkspaceImport } from "@/lib/domain/import";
import { describe, expect, it } from "vitest";
import { POST as generate } from "@/app/api/plans/generate/route";
import { POST as preview } from "@/app/api/import/preview/route";
import { readJsonBody } from "@/lib/http/json-body";
import { workspaceSchema } from "@/lib/domain/workspace-schema";
import { createSeededWorkspace } from "@/lib/fixtures/flood-exercise";
import { approvePlan, proposePlan, transitionMission, updateVehicle } from "@/lib/domain/workspace-engine";
import { extractFieldReportWithLocalRules } from "@/lib/integrations/gemini";
import type { OperationWorkspace } from "@/lib/domain/models";

function request(body: unknown) {
  return new Request("http://localhost/api/plans/generate", { method: "POST", body: JSON.stringify(body) });
}

describe("Workspace boundaries and approval integrity", () => {
  it.each([
    ["negative travel time", (ws: OperationWorkspace) => { ws.edges[0].travelMinutes = -1; }],
    ["unknown destination", (ws: OperationWorkspace) => { ws.requests[0].destinationNodeId = "missing"; }],
    ["fractional stock", (ws: OperationWorkspace) => { ws.supplyLots[0].usableQuantity = 1.5; }],
    ["duplicate node", (ws: OperationWorkspace) => { ws.nodes.push(ws.nodes[0]); }],
    ["invalid time", (ws: OperationWorkspace) => { ws.operation.scenarioTime = "tomorrow"; }],
    ["unknown supplier", (ws: OperationWorkspace) => { ws.supplyLots[0].supplierId = "missing"; }],
    ["over-received request", (ws: OperationWorkspace) => { ws.requests[0].receivedQuantity = 100001; }],
  ])("rejects %s before planning", async (_name, mutate) => {
    const ws = createSeededWorkspace();
    mutate(ws);
    expect((await generate(request({ workspace: ws }))).status).toBe(400);
  });

  it("round-trips generated and approved workspaces through the boundary schema", () => {
    const proposed = proposePlan(createSeededWorkspace());
    expect(workspaceSchema.safeParse(proposed.workspace).success).toBe(true);
    const approved = approvePlan(proposed.workspace, {
      planId: proposed.plan.id, basedOnRevision: proposed.workspace.operation.revision,
      coordinatorId: "test", idempotencyKey: "roundtrip-key",
    });
    expect(workspaceSchema.safeParse(approved.workspace).success).toBe(true);
  });

  it("rejects an edited proposed assignment without reserving stock", () => {
    const result = proposePlan(createSeededWorkspace());
    result.workspace.plans[0].missions[0].quantity += 1;
    expect(() => approvePlan(result.workspace, {
      planId: result.plan.id, basedOnRevision: result.workspace.operation.revision,
      coordinatorId: "test", idempotencyKey: "changed-assignment",
    })).toThrow("Assignments changed");
    expect(result.workspace.reservations).toHaveLength(0);
  });

  it("rejects an unknown vehicle location in domain callers", () => {
    const ws = createSeededWorkspace();
    expect(() => updateVehicle(ws, { vehicleId: ws.vehicles[0].id, currentNodeId: "missing" })).toThrow();
  });

  it("validates actors before changing mission state", () => {
    const proposed = proposePlan(createSeededWorkspace());
    const approved = approvePlan(proposed.workspace, {
      planId: proposed.plan.id, basedOnRevision: proposed.workspace.operation.revision,
      coordinatorId: "test", idempotencyKey: "actor-test",
    }).workspace;
    expect(() => transitionMission(approved, {
      missionId: approved.missions[0].id, targetStatus: "ready", actor: "",
    })).toThrow();
    expect(approved.missions[0].status).toBe("approved");
  });
});

describe("Bounded JSON input", () => {
  it("counts UTF-8 bytes at the boundary", async () => {
    const body = JSON.stringify({ label: "é" });
    const bytes = new TextEncoder().encode(body).byteLength;
    expect(await readJsonBody(new Request("http://localhost", { method: "POST", body }), bytes)).toEqual({ label: "é" });
    await expect(readJsonBody(new Request("http://localhost", { method: "POST", body }), bytes - 1)).rejects.toMatchObject({ status: 413 });
  });

  it("enforces streamed limits without a content-length header", async () => {
    const stream = new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('{"value":"too long"}')); controller.close(); },
    });
    const streamed = new Request("http://localhost", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    await expect(readJsonBody(streamed, 10)).rejects.toMatchObject({ status: 413 });
  });

  it.each(["", "null", "{", "[]"])("rejects invalid workspace body %j", async body => {
    const response = await generate(new Request("http://localhost", { method: "POST", body }));
    expect(response.status).toBe(400);
  });

  it.each([{}, { ignored: [] }, { requests: [] }])("rejects an empty or unrecognized import", async body => {
    expect((await preview(request(body))).status).toBe(422);
  });
});

describe("Conservative report quantity extraction", () => {
  it.each([
    ["Mangalagiri confirmed 90 water cases.", 90],
    ["Mangalagiri confirmed 0 cases.", 0],
    ["Mangalagiri confirmed 100000 cases.", 100000],
    ["Mangalagiri confirmed 100001 cases.", null],
    ["Mangalagiri confirmed -5 cases.", null],
    ["Mangalagiri confirmed 1.5 cases.", null],
  ])("extracts %j without changing the quantity", (message, quantity) => {
    expect(extractFieldReportWithLocalRules(message).proposedQuantity).toBe(quantity);
  });

  it("keeps a road reported as not clear closed", () => {
    expect(extractFieldReportWithLocalRules("Prakasam road is not clear").proposedRoadStatus).toBe("closed");
  });
});

describe("Atomic report imports", () => {
  it("applies operator reports without changing the original snapshot", () => {
    const ws = createSeededWorkspace();
    const next = applyWorkspaceImport(ws, JSON.stringify({ roadUpdates: [{
      roadId: ws.edges[0].id, status: "closed", observedAt: ws.operation.scenarioTime, details: "Coordinator verified closure",
    }] }));
    expect(next.edges[0].status).toBe("closed");
    expect(ws.edges[0].status).toBe("open");
    expect(next.operation.revision).toBe(ws.operation.revision + 1);
    expect(next.evidence.at(-1)?.sourceLabel).toBe("Coordinator JSON import");
  });

  it("leaves the original workspace intact when a later record fails", () => {
    const ws = createSeededWorkspace();
    const before = structuredClone(ws);
    expect(() => applyWorkspaceImport(ws, JSON.stringify({ roadUpdates: [
      { roadId: ws.edges[0].id, status: "closed", observedAt: ws.operation.scenarioTime, details: "Verified closure" },
      { roadId: "missing", status: "closed", observedAt: ws.operation.scenarioTime, details: "Unknown corridor" },
    ] }))).toThrow();
    expect(ws).toEqual(before);
  });
});
