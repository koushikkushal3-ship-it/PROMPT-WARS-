import {
  DEFAULT_HANDLING_MINUTES,
  DEFAULT_STALE_EDGE_POLICY,
  EVIDENCE_STALE_MINUTES,
  ITEM_UNITS,
  ITEM_WEIGHT_KG,
  PLAN_EXPIRY_MINUTES,
  PRIORITY_RANK,
  VEHICLE_POSITION_STALE_MINUTES,
  type StaleEdgePolicy,
} from "./constants";
import type {
  AgentStep,
  Mission,
  OperationWorkspace,
  Plan,
  PlanIssue,
  SupplyRequest,
  UnmetDemand,
  UnmetReason,
} from "./models";
import {
  getAvailableLotQuantity,
  getRetainedCommittedQuantity,
} from "./reservations";
import { computeMissionRoute } from "./routing";

export class PlanningLimitError extends Error {}

export interface PlanGenerationOptions {
  planId: string;
  supersedePlanId?: string;
  staleEdgePolicy?: StaleEdgePolicy;
}

/**
 * Deterministic allocation heuristic:
 * 1. Orders open requests by priority -> neededBy deadline -> stable request ID.
 * 2. Evaluates confirmed, non-expired supply lots and available vehicles.
 * 3. Uses Dijkstra routing (including vehicle repositioning + handling + delivery).
 * 4. Tracks sequential vehicle availability to prevent overlapping missions.
 * 5. Reports unmet demand honestly with explicit bottleneck reasons.
 */
export function generateDeterministicPlan(
  workspace: OperationWorkspace,
  options: PlanGenerationOptions
): Plan {
  const startTime = Date.now();
  const policy = options.staleEdgePolicy ?? DEFAULT_STALE_EDGE_POLICY;
  const scenarioMs = Date.parse(workspace.operation.scenarioTime);
  const issues: PlanIssue[] = [];
  const assumptions: string[] = [
    `Ordering policy: priority (${Object.keys(PRIORITY_RANK).join(" > ")}) -> deadline -> request ID.`,
    `Handling time: ${DEFAULT_HANDLING_MINUTES} min loading/unloading per mission.`,
    `Stale/conflicting road policy: ${policy}.`,
    `Vehicle multi-trip scheduling enabled with sequential availability tracking.`,
  ];

  // Check evidence freshness
  const staleEvidenceIds: string[] = [];
  for (const ev of workspace.evidence) {
    const obsMs = Date.parse(ev.observedAt);
    const ageMinutes = (scenarioMs - obsMs) / 60_000;
    if (ageMinutes > EVIDENCE_STALE_MINUTES && ev.status !== "expired") {
      staleEvidenceIds.push(ev.id);
      issues.push({
        severity: "warning",
        code: "STALE_EVIDENCE",
        entityId: ev.entityId,
        message: `Observation ${ev.id} (${ev.sourceLabel}) is ${Math.round(ageMinutes)} min old (> ${EVIDENCE_STALE_MINUTES} min threshold).`,
      });
    }
    if (ev.status === "conflicting") {
      issues.push({
        severity: "warning",
        code: "CONFLICTING_EVIDENCE",
        entityId: ev.entityId,
        message: `Conflicting evidence ${ev.id} on ${ev.entityType} ${ev.entityId}: ${ev.details}`,
      });
    }
  }

  // Local mutable stock state
  const localStock = new Map<string, number>();
  for (const lot of workspace.supplyLots) {
    if (lot.expiryAt && Date.parse(lot.expiryAt) <= scenarioMs) {
      issues.push({
        severity: "warning",
        code: "EXPIRED_LOT",
        entityId: lot.id,
        message: `Supply lot ${lot.id} expired at ${lot.expiryAt} and is excluded.`,
      });
      localStock.set(lot.id, 0);
      continue;
    }
    const avail = getAvailableLotQuantity(
      lot,
      workspace.reservations,
      options.supersedePlanId
    );
    localStock.set(lot.id, avail);
  }

  // Local mutable vehicle state (vehicles already en_route or unavailable cannot take new proposed trips)
  interface LocalVehicleState {
    id: string;
    currentNodeId: string;
    availableFromMs: number;
    capacityKg: number;
    vehicleType: OperationWorkspace["vehicles"][number]["vehicleType"];
  }

  const localVehicles = new Map<string, LocalVehicleState>();
  for (const v of workspace.vehicles) {
    const posAgeMin = (scenarioMs - Date.parse(v.positionObservedAt)) / 60_000;
    if (posAgeMin > VEHICLE_POSITION_STALE_MINUTES) {
      issues.push({
        severity: "warning",
        code: "STALE_VEHICLE_POSITION",
        entityId: v.id,
        message: `${v.label} position is ${Math.round(posAgeMin)} min old (${v.positionSource}).`,
      });
    }
    const canReassign =
      v.status === "available" ||
      (v.status === "assigned" && options.supersedePlanId !== undefined);
    if (!canReassign) continue;

    localVehicles.set(v.id, {
      id: v.id,
      currentNodeId: v.currentNodeId,
      availableFromMs: Math.max(scenarioMs, Date.parse(v.availableFrom)),
      capacityKg: v.capacityKg,
      vehicleType: v.vehicleType,
    });
  }

  // Sort open requests deterministically
  const sortedRequests = [...workspace.requests]
    .filter((r) => r.status === "open" || r.status === "partially_fulfilled")
    .sort((a, b) => {
      const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (pDiff !== 0) return pDiff;
      const dDiff = Date.parse(a.neededBy) - Date.parse(b.neededBy);
      if (dDiff !== 0) return dDiff;
      return a.id.localeCompare(b.id);
    });

  const proposedMissions: Mission[] = [];
  const unmetDemand: UnmetDemand[] = [];
  let missionCounter = 1;
  let candidatesChecked = 0;
  let routeWork = 0;
  const routes = new Map<string, ReturnType<typeof computeMissionRoute>>();
  const vehiclesById = new Map(workspace.vehicles.map(vehicle => [vehicle.id, vehicle]));

  for (const req of sortedRequests) {
    const retained = getRetainedCommittedQuantity(
      req.id,
      workspace.missions,
      options.supersedePlanId
    );
    let remainingNeed = Math.max(
      0,
      req.requestedQuantity - req.receivedQuantity - retained
    );
    if (remainingNeed <= 0) continue;

    const unitWeight = ITEM_WEIGHT_KG[req.itemType];
    const neededByMs = Date.parse(req.neededBy);

    // Track failure reasons across attempts for this request
    let sawConfirmedStock = false;
    let sawReachableRoute = false;
    let sawVehicleCapacity = false;
    let sawDeadlineFeasible = false;

    while (remainingNeed > 0) {
      const eligibleLots = workspace.supplyLots.filter(
        (lot) =>
          lot.itemType === req.itemType &&
          lot.status === "confirmed" &&
          (localStock.get(lot.id) ?? 0) > 0
      );

      if (eligibleLots.length === 0) break;
      sawConfirmedStock = true;

      interface Candidate {
        lotId: string;
        vehicleId: string;
        quantity: number;
        arrivalMs: number;
        repositionNodeIds: string[];
        repositionEdgeIds: string[];
        routeNodeIds: string[];
        routeEdgeIds: string[];
        totalMinutes: number;
        warnings: string[];
      }

      let best: Candidate | null = null;

      for (const lot of eligibleLots) {
        const lotAvail = localStock.get(lot.id) ?? 0;
        for (const vState of localVehicles.values()) {
          if (++candidatesChecked > 50_000 || proposedMissions.length >= 500) {
            throw new PlanningLimitError("Planning limit reached. Split the operation by delivery area.");
          }
          const maxByWeight = Math.floor(vState.capacityKg / unitWeight);
          if (maxByWeight <= 0) continue;
          sawVehicleCapacity = true;

          const vModel = vehiclesById.get(vState.id)!;
          const virtualVehicle = {
            ...vModel,
            currentNodeId: vState.currentNodeId,
          };

          const routeKey = JSON.stringify([vState.id, vState.currentNodeId, lot.locationNodeId, req.destinationNodeId]);
          let fullRoute = routes.get(routeKey);
          if (!fullRoute) {
            routeWork += workspace.nodes.length + workspace.edges.length;
            if (routeWork > 250_000) throw new PlanningLimitError("Route search limit reached. Split the operation by delivery area.");
            fullRoute = computeMissionRoute(
              workspace.nodes,
              workspace.edges,
              virtualVehicle,
              lot.locationNodeId,
              req.destinationNodeId,
              DEFAULT_HANDLING_MINUTES,
              policy
            );
            routes.set(routeKey, fullRoute);
          }

          if (!fullRoute.reachable) continue;
          sawReachableRoute = true;

          const arrivalMs = vState.availableFromMs + fullRoute.totalMinutes * 60_000;
          if (arrivalMs > neededByMs) continue;
          sawDeadlineFeasible = true;

          const qty = Math.min(remainingNeed, lotAvail, maxByWeight);
          if (qty <= 0) continue;

          if (
            !best ||
            arrivalMs < best.arrivalMs ||
            (arrivalMs === best.arrivalMs && lot.id < best.lotId)
          ) {
            best = {
              lotId: lot.id,
              vehicleId: vState.id,
              quantity: qty,
              arrivalMs,
              repositionNodeIds: fullRoute.reposition.nodeIds,
              repositionEdgeIds: fullRoute.reposition.edgeIds,
              routeNodeIds: fullRoute.delivery.nodeIds,
              routeEdgeIds: fullRoute.delivery.edgeIds,
              totalMinutes: fullRoute.totalMinutes,
              warnings: fullRoute.warnings,
            };
          }
        }
      }

      if (!best) break;

      const missionId = `${options.planId}-m${missionCounter++}`;
      proposedMissions.push({
        id: missionId,
        planId: options.planId,
        requestId: req.id,
        supplierLotId: best.lotId,
        vehicleId: best.vehicleId,
        itemType: req.itemType,
        quantity: best.quantity,
        unit: ITEM_UNITS[req.itemType],
        weightKg: Math.round(best.quantity * unitWeight * 10) / 10,
        routeNodeIds: best.routeNodeIds,
        routeEdgeIds: best.routeEdgeIds,
        repositionNodeIds: best.repositionNodeIds,
        repositionEdgeIds: best.repositionEdgeIds,
        estimatedTravelMinutes: best.totalMinutes,
        estimatedArrivalAt: new Date(best.arrivalMs).toISOString(),
        status: "proposed",
      });

      for (const w of best.warnings) {
        issues.push({
          severity: "warning",
          code: "ROUTE_WARNING",
          entityId: missionId,
          message: w,
        });
      }

      localStock.set(best.lotId, (localStock.get(best.lotId) ?? 0) - best.quantity);
      const vState = localVehicles.get(best.vehicleId)!;
      vState.currentNodeId = req.destinationNodeId;
      vState.availableFromMs = best.arrivalMs + DEFAULT_HANDLING_MINUTES * 60_000;
      remainingNeed -= best.quantity;
    }

    if (remainingNeed > 0) {
      const reason = classifyUnmetReason({
        hasVehicles: localVehicles.size > 0,
        sawConfirmedStock,
        sawVehicleCapacity,
        sawReachableRoute,
        sawDeadlineFeasible,
      });
      unmetDemand.push({
        requestId: req.id,
        destinationLabel: req.destinationLabel,
        itemType: req.itemType,
        unit: req.unit,
        remainingNeed,
        reason,
        explanation: formatUnmetExplanation(req, remainingNeed, reason),
      });
    }
  }

  const elapsedMs = Math.max(1, Date.now() - startTime);
  const agentSteps: AgentStep[] = [
    {
      agent: "risk",
      mode: "deterministic",
      summary: `Evaluated ${workspace.edges.length} road edges (${workspace.edges.filter((e) => e.status === "closed").length} closed) and ${staleEvidenceIds.length} stale observations.`,
      evidenceIds: workspace.edges.map((e) => e.evidenceId),
      durationMs: 1,
    },
    {
      agent: "supply",
      mode: "deterministic",
      summary: `Checked ${workspace.supplyLots.length} supply lots (${workspace.supplyLots.filter((l) => l.status === "confirmed").length} confirmed).`,
      evidenceIds: workspace.supplyLots.map((l) => l.sourceEvidenceId),
      durationMs: 1,
    },
    {
      agent: "route",
      mode: "deterministic",
      summary: `Computed bounded Dijkstra paths across ${workspace.nodes.length} nodes for ${localVehicles.size} assignable vehicles.`,
      evidenceIds: [],
      durationMs: elapsedMs,
    },
    {
      agent: "allocation",
      mode: "deterministic",
      summary: `Proposed ${proposedMissions.length} missions; identified ${unmetDemand.length} unmet demand items.`,
      evidenceIds: sortedRequests.flatMap((r) => r.sourceEvidenceIds),
      durationMs: elapsedMs,
    },
  ];

  const expiresAt = new Date(
    Date.parse(workspace.operation.scenarioTime) + PLAN_EXPIRY_MINUTES * 60_000
  ).toISOString();

  const briefingText = [
    `Operation ${workspace.operation.title} (Rev ${workspace.operation.revision})`,
    `Proposed ${proposedMissions.length} mission(s) across ${localVehicles.size} assignable vehicle(s).`,
    unmetDemand.length > 0
      ? `Unmet demand remains on ${unmetDemand.length} request(s): ${unmetDemand
          .map((u) => `${u.destinationLabel} (${u.remainingNeed} ${u.unit} - ${u.reason})`)
          .join("; ")}.`
      : "All open requests are covered by proposed or retained missions.",
  ].join(" ");

  return {
    id: options.planId,
    operationId: workspace.operation.id,
    basedOnRevision: workspace.operation.revision,
    createdAt: workspace.operation.scenarioTime,
    expiresAt,
    status: "proposed",
    missions: proposedMissions,
    unmetDemand,
    issues,
    assumptions,
    agentSteps,
    briefingText,
  };
}

function classifyUnmetReason(flags: {
  hasVehicles: boolean;
  sawConfirmedStock: boolean;
  sawVehicleCapacity: boolean;
  sawReachableRoute: boolean;
  sawDeadlineFeasible: boolean;
}): UnmetReason {
  if (!flags.sawConfirmedStock) return "no_confirmed_stock";
  if (!flags.hasVehicles) return "no_vehicle_available";
  if (!flags.sawVehicleCapacity) return "capacity";
  if (!flags.sawReachableRoute) return "unreachable";
  if (!flags.sawDeadlineFeasible) return "missed_deadline";
  return "capacity";
}

function formatUnmetExplanation(
  req: SupplyRequest,
  remainingNeed: number,
  reason: UnmetReason
): string {
  switch (reason) {
    case "no_confirmed_stock":
      return `${remainingNeed} ${req.unit} short: no confirmed non-expired ${req.itemType} stock remaining.`;
    case "unreachable":
      return `${remainingNeed} ${req.unit} blocked: no passable route compatible with available vehicles reaches ${req.destinationLabel}.`;
    case "missed_deadline":
      return `${remainingNeed} ${req.unit} cannot arrive before ${req.neededBy} with available fleet and open routes.`;
    case "no_vehicle_available":
      return `${remainingNeed} ${req.unit} waiting: no assignable vehicles currently available.`;
    case "capacity":
      return `${remainingNeed} ${req.unit} exceeds remaining vehicle payload capacity.`;
    case "stale_evidence":
      return `${remainingNeed} ${req.unit} held due to stale or conflicting route evidence.`;
  }
}
