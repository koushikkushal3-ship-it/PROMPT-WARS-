import { describe, expect, it } from "vitest";
import { computeMissionRoute, findShortestPath } from "@/lib/domain/routing";
import { createSeededWorkspace } from "@/lib/fixtures/flood-exercise";

describe("Routing & Graph Constraints", () => {
  it("excludes a closed bridge and selects a valid alternative route", () => {
    const ws = createSeededWorkspace();
    const truck = ws.vehicles.find((v) => v.id === "veh-1")!;

    // With Prakasam Bridge open, shortest path from jct-kanakadurga -> sh-patamata goes via br-prakasam (12 + 16 = 28 min)
    const before = findShortestPath(ws.nodes, ws.edges, "jct-kanakadurga", "sh-patamata", truck);
    expect(before.reachable).toBe(true);
    expect(before.edgeIds).toContain("edge-prakasam-bridge");

    // Close Prakasam Bridge
    const closedEdges = ws.edges.map((e) =>
      e.id === "edge-prakasam-bridge" ? { ...e, status: "closed" as const } : e
    );
    const after = findShortestPath(ws.nodes, closedEdges, "jct-kanakadurga", "sh-patamata", truck);
    expect(after.reachable).toBe(true);
    expect(after.edgeIds).not.toContain("edge-prakasam-bridge");
    expect(after.nodeIds).toContain("jct-bypass-north");
    expect(after.travelMinutes).toBe(46); // 20 + 26
  });

  it("returns unreachable when a destination is completely isolated", () => {
    const ws = createSeededWorkspace();
    const truck = ws.vehicles.find((v) => v.id === "veh-1")!;
    const isolatedEdges = ws.edges.map((e) =>
      e.id === "edge-whk-ibrahim" ? { ...e, status: "closed" as const } : e
    );
    const res = findShortestPath(ws.nodes, isolatedEdges, "wh-krishna", "sh-ibrahimpatnam", truck);
    expect(res.reachable).toBe(false);
    expect(res.nodeIds).toEqual([]);
  });

  it("excludes routes that exceed vehicle weight or type restrictions", () => {
    const ws = createSeededWorkspace();
    const heavyTruck = ws.vehicles.find((v) => v.id === "veh-1")!; // 1800 kg, heavy_truck
    const van = ws.vehicles.find((v) => v.id === "veh-2")!; // 850 kg, van

    // edge-bridge-yana has maxVehicleKg: 1200 and allowedVehicleTypes: ["van", "pickup_4x4"]
    const truckPath = findShortestPath(ws.nodes, ws.edges, "br-prakasam", "sh-yanamalakuduru", heavyTruck);
    expect(truckPath.edgeIds).not.toContain("edge-bridge-yana");
    // Heavy truck must go via sh-patamata
    expect(truckPath.nodeIds).toContain("sh-patamata");

    const vanPath = findShortestPath(ws.nodes, ws.edges, "br-prakasam", "sh-yanamalakuduru", van);
    expect(vanPath.edgeIds).toContain("edge-bridge-yana");
  });

  it("includes repositioning and handling time in full mission route", () => {
    const ws = createSeededWorkspace();
    const van = ws.vehicles.find((v) => v.id === "veh-2")!; // at wh-guntur
    // Reposition wh-guntur -> wh-krishna, deliver wh-krishna -> sh-bhavanipuram
    const full = computeMissionRoute(ws.nodes, ws.edges, van, "wh-krishna", "sh-bhavanipuram", 25);
    expect(full.reachable).toBe(true);
    expect(full.reposition.travelMinutes).toBeGreaterThan(0);
    expect(full.delivery.travelMinutes).toBe(18);
    expect(full.totalMinutes).toBe(full.reposition.travelMinutes + 25 + 18);
  });
});
