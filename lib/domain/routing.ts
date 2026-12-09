import {
  DEFAULT_HANDLING_MINUTES,
  DEFAULT_STALE_EDGE_POLICY,
  type StaleEdgePolicy,
} from "./constants";
import type { NetworkNode, RoadEdge, Vehicle } from "./models";

export interface AdjacencyEntry {
  edge: RoadEdge;
  neighborId: string;
}

export interface RouteResult {
  reachable: boolean;
  nodeIds: string[];
  edgeIds: string[];
  travelMinutes: number;
  distanceKm: number;
  warnings: string[];
}

/**
 * Builds an undirected adjacency list from road edges, filtering out edges
 * that are closed or incompatible with the given vehicle.
 */
export function buildAdjacencyList(
  nodes: NetworkNode[],
  edges: RoadEdge[],
  vehicle: Vehicle,
  policy: StaleEdgePolicy = DEFAULT_STALE_EDGE_POLICY
): Map<string, AdjacencyEntry[]> {
  const adj = new Map<string, AdjacencyEntry[]>();
  for (const node of nodes) {
    adj.set(node.id, []);
  }

  for (const edge of edges) {
    if (edge.status === "closed") continue;
    if (
      policy === "exclude_unverified" &&
      (edge.status === "conflicting" || edge.status === "unknown")
    ) {
      continue;
    }
    if (vehicle.capacityKg > edge.maxVehicleKg) continue;
    if (!edge.allowedVehicleTypes.includes(vehicle.vehicleType)) continue;

    adj.get(edge.fromNodeId)?.push({ edge, neighborId: edge.toNodeId });
    adj.get(edge.toNodeId)?.push({ edge, neighborId: edge.fromNodeId });
  }

  return adj;
}

/**
 * Bounded Dijkstra shortest-path search over nonnegative travelMinutes.
 * Scale limit: designed for regional road graphs (up to ~500 nodes / 2,000 edges).
 */
export function findShortestPath(
  nodes: NetworkNode[],
  edges: RoadEdge[],
  fromNodeId: string,
  toNodeId: string,
  vehicle: Vehicle,
  policy: StaleEdgePolicy = DEFAULT_STALE_EDGE_POLICY
): RouteResult {
  if (fromNodeId === toNodeId) {
    return {
      reachable: true,
      nodeIds: [fromNodeId],
      edgeIds: [],
      travelMinutes: 0,
      distanceKm: 0,
      warnings: [],
    };
  }

  const adj = buildAdjacencyList(nodes, edges, vehicle, policy);
  const dist = new Map<string, number>();
  const prevNode = new Map<string, string>();
  const prevEdge = new Map<string, RoadEdge>();
  const visited = new Set<string>();

  for (const node of nodes) {
    dist.set(node.id, Number.POSITIVE_INFINITY);
  }
  dist.set(fromNodeId, 0);

  // Simple priority queue via sorted frontier (O((V+E) log V) or O(V^2) for small regional graphs)
  const queue: Array<{ nodeId: string; cost: number }> = [{ nodeId: fromNodeId, cost: 0 }];

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const current = queue.shift()!;
    if (visited.has(current.nodeId)) continue;
    visited.add(current.nodeId);

    if (current.nodeId === toNodeId) break;

    const neighbors = adj.get(current.nodeId) ?? [];
    for (const { edge, neighborId } of neighbors) {
      if (visited.has(neighborId)) continue;
      const candidateCost = current.cost + edge.travelMinutes;
      const existingCost = dist.get(neighborId) ?? Number.POSITIVE_INFINITY;
      if (candidateCost < existingCost) {
        dist.set(neighborId, candidateCost);
        prevNode.set(neighborId, current.nodeId);
        prevEdge.set(neighborId, edge);
        queue.push({ nodeId: neighborId, cost: candidateCost });
      }
    }
  }

  const totalMinutes = dist.get(toNodeId) ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(totalMinutes)) {
    return {
      reachable: false,
      nodeIds: [],
      edgeIds: [],
      travelMinutes: 0,
      distanceKm: 0,
      warnings: [],
    };
  }

  const nodeIds: string[] = [];
  const edgeIds: string[] = [];
  const warnings: string[] = [];
  let totalDistance = 0;
  let cursor: string | undefined = toNodeId;

  while (cursor && cursor !== fromNodeId) {
    nodeIds.unshift(cursor);
    const edge = prevEdge.get(cursor);
    if (!edge) break;
    edgeIds.unshift(edge.id);
    totalDistance += edge.distanceKm;
    if (edge.status === "restricted") {
      warnings.push(`Restricted road ${edge.label} on route (weight limit ${edge.maxVehicleKg} kg).`);
    } else if (edge.status === "conflicting" || edge.status === "unknown") {
      warnings.push(`Unverified/conflicting road ${edge.label} used under ${policy} policy.`);
    }
    cursor = prevNode.get(cursor);
  }
  nodeIds.unshift(fromNodeId);

  return {
    reachable: true,
    nodeIds,
    edgeIds,
    travelMinutes: totalMinutes,
    distanceKm: Math.round(totalDistance * 10) / 10,
    warnings,
  };
}

export interface FullMissionRoute {
  reachable: boolean;
  reposition: RouteResult;
  delivery: RouteResult;
  totalMinutes: number;
  handlingMinutes: number;
  warnings: string[];
}

/**
 * Computes vehicle repositioning (currentNode -> supplyLotNode) + loading/handling
 * + delivery (supplyLotNode -> destinationNode).
 */
export function computeMissionRoute(
  nodes: NetworkNode[],
  edges: RoadEdge[],
  vehicle: Vehicle,
  supplyNodeId: string,
  destinationNodeId: string,
  handlingMinutes: number = DEFAULT_HANDLING_MINUTES,
  policy: StaleEdgePolicy = DEFAULT_STALE_EDGE_POLICY
): FullMissionRoute {
  const reposition = findShortestPath(
    nodes,
    edges,
    vehicle.currentNodeId,
    supplyNodeId,
    vehicle,
    policy
  );
  if (!reposition.reachable) {
    return {
      reachable: false,
      reposition,
      delivery: {
        reachable: false,
        nodeIds: [],
        edgeIds: [],
        travelMinutes: 0,
        distanceKm: 0,
        warnings: [],
      },
      totalMinutes: 0,
      handlingMinutes,
      warnings: [],
    };
  }

  const delivery = findShortestPath(
    nodes,
    edges,
    supplyNodeId,
    destinationNodeId,
    vehicle,
    policy
  );
  if (!delivery.reachable) {
    return {
      reachable: false,
      reposition,
      delivery,
      totalMinutes: 0,
      handlingMinutes,
      warnings: [],
    };
  }

  return {
    reachable: true,
    reposition,
    delivery,
    totalMinutes: reposition.travelMinutes + handlingMinutes + delivery.travelMinutes,
    handlingMinutes,
    warnings: [...reposition.warnings, ...delivery.warnings],
  };
}
