import type {
  Mission,
  OperationWorkspace,
  Plan,
} from "./models";
import { detectStockConflicts } from "./reservations";

export interface AffectedMissionReport {
  missionId: string;
  requestId: string;
  previousStatus: Mission["status"];
  newStatus: Mission["status"];
  reasons: string[];
  evidenceIds: string[];
  isEnRoute: boolean;
}

/**
 * Evaluates active/approved/ready/dispatched missions against current road closures,
 * vehicle unavailability, and stock corrections.
 * - Non-dispatched missions (`approved`, `ready`) are marked `requires_review`.
 * - Already `dispatched` or `arrived` missions are NEVER silently altered; they are
 *   flagged in the report so the coordinator can contact the driver explicitly.
 */
export function evaluateDisruptionImpact(
  workspace: OperationWorkspace
): AffectedMissionReport[] {
  const reports: AffectedMissionReport[] = [];
  const edgeMap = new Map(workspace.edges.map((e) => [e.id, e]));
  const vehicleMap = new Map(workspace.vehicles.map((v) => [v.id, v]));
  const stockConflicts = detectStockConflicts(
    workspace.supplyLots,
    workspace.reservations
  );
  const conflictMissionIds = new Set(
    stockConflicts.flatMap((c) => c.affectedMissionIds)
  );

  for (const mission of workspace.missions) {
    if (
      mission.status !== "approved" &&
      mission.status !== "ready" &&
      mission.status !== "dispatched" &&
      mission.status !== "arrived"
    ) {
      continue;
    }

    const reasons: string[] = [];
    const evidenceIds: string[] = [];

    const allEdgeIds = [...mission.repositionEdgeIds, ...mission.routeEdgeIds];
    for (const edgeId of allEdgeIds) {
      const edge = edgeMap.get(edgeId);
      if (!edge) continue;
      if (edge.status === "closed") {
        reasons.push(`Route uses closed road/bridge: ${edge.label}`);
        evidenceIds.push(edge.evidenceId);
      } else if (edge.status === "conflicting" || edge.status === "unknown") {
        reasons.push(`Route uses ${edge.status} road: ${edge.label}`);
        evidenceIds.push(edge.evidenceId);
      }
    }

    const vehicle = vehicleMap.get(mission.vehicleId);
    if (!vehicle || vehicle.status === "unavailable") {
      reasons.push(`Assigned vehicle ${vehicle?.label ?? mission.vehicleId} is unavailable.`);
    } else if (vehicle.capacityKg < mission.weightKg) {
      reasons.push(
        `Assigned vehicle ${vehicle.label} capacity (${vehicle.capacityKg} kg) is below mission weight (${mission.weightKg} kg).`
      );
    }

    if (conflictMissionIds.has(mission.id)) {
      reasons.push(
        `Supply lot ${mission.supplierLotId} stock was corrected below active reservations.`
      );
    }

    if (reasons.length > 0) {
      const isEnRoute =
        mission.status === "dispatched" || mission.status === "arrived";
      reports.push({
        missionId: mission.id,
        requestId: mission.requestId,
        previousStatus: mission.status,
        newStatus: isEnRoute ? mission.status : "requires_review",
        reasons,
        evidenceIds: Array.from(new Set(evidenceIds)),
        isEnRoute,
      });
    }
  }

  return reports;
}

export interface MissionDiffItem {
  requestId: string;
  destinationLabel: string;
  itemType: string;
  unit: string;
  changeType: "unchanged" | "rerouted" | "quantity_changed" | "vehicle_changed" | "dropped" | "added";
  previousQuantity: number;
  proposedQuantity: number;
  previousRouteLabel: string;
  proposedRouteLabel: string;
  previousEta: string | null;
  proposedEta: string | null;
  explanation: string;
}

export interface PlanComparison {
  previousPlanId: string | null;
  proposedPlanId: string;
  previousRevision: number | null;
  proposedRevision: number;
  diffs: MissionDiffItem[];
  previousUnmetTotal: number;
  proposedUnmetTotal: number;
  triggeringIssues: string[];
}

export function comparePlans(
  previousPlan: Plan | null,
  proposedPlan: Plan,
  workspace: OperationWorkspace
): PlanComparison {
  const nodeMap = new Map(workspace.nodes.map((n) => [n.id, n.label]));
  const reqMap = new Map(workspace.requests.map((r) => [r.id, r]));

  const formatRoute = (m?: Mission): string => {
    if (!m) return "None";
    return m.routeNodeIds.map((id) => nodeMap.get(id) ?? id).join(" -> ");
  };

  const prevByReq = new Map<string, Mission[]>();
  if (previousPlan) {
    for (const m of previousPlan.missions) {
      const list = prevByReq.get(m.requestId) ?? [];
      list.push(m);
      prevByReq.set(m.requestId, list);
    }
  }

  const nextByReq = new Map<string, Mission[]>();
  for (const m of proposedPlan.missions) {
    const list = nextByReq.get(m.requestId) ?? [];
    list.push(m);
    nextByReq.set(m.requestId, list);
  }

  const allReqIds = new Set([...prevByReq.keys(), ...nextByReq.keys()]);
  const diffs: MissionDiffItem[] = [];

  for (const reqId of allReqIds) {
    const req = reqMap.get(reqId);
    const prevList = prevByReq.get(reqId) ?? [];
    const nextList = nextByReq.get(reqId) ?? [];
    const prevQty = prevList.reduce((s, m) => s + m.quantity, 0);
    const nextQty = nextList.reduce((s, m) => s + m.quantity, 0);
    const prevPrimary = prevList[0];
    const nextPrimary = nextList[0];
    const prevRoute = prevList.map(formatRoute).join(" | ") || "None";
    const nextRoute = nextList.map(formatRoute).join(" | ") || "None";

    let changeType: MissionDiffItem["changeType"] = "unchanged";
    let explanation = "Assignment and route unchanged.";

    if (prevList.length === 0 && nextList.length > 0) {
      changeType = "added";
      explanation = `Newly allocated ${nextQty} ${req?.unit ?? "units"}.`;
    } else if (prevList.length > 0 && nextList.length === 0) {
      changeType = "dropped";
      const unmet = proposedPlan.unmetDemand.find((u) => u.requestId === reqId);
      explanation = unmet?.explanation ?? "No feasible allocation under current constraints.";
    } else if (prevQty !== nextQty) {
      changeType = "quantity_changed";
      explanation = `Allocated quantity changed from ${prevQty} to ${nextQty} ${req?.unit ?? "units"} due to stock or capacity constraints.`;
    } else if (prevRoute !== nextRoute) {
      changeType = "rerouted";
      explanation = `Rerouted around closed or restricted corridor (${prevRoute} -> ${nextRoute}).`;
    } else if (prevPrimary?.vehicleId !== nextPrimary?.vehicleId) {
      changeType = "vehicle_changed";
      explanation = `Reassigned vehicle from ${prevPrimary?.vehicleId} to ${nextPrimary?.vehicleId}.`;
    }

    diffs.push({
      requestId: reqId,
      destinationLabel: req?.destinationLabel ?? reqId,
      itemType: req?.itemType ?? prevPrimary?.itemType ?? nextPrimary?.itemType ?? "unknown",
      unit: req?.unit ?? prevPrimary?.unit ?? nextPrimary?.unit ?? "units",
      changeType,
      previousQuantity: prevQty,
      proposedQuantity: nextQty,
      previousRouteLabel: prevRoute,
      proposedRouteLabel: nextRoute,
      previousEta: prevPrimary?.estimatedArrivalAt ?? null,
      proposedEta: nextPrimary?.estimatedArrivalAt ?? null,
      explanation,
    });
  }

  return {
    previousPlanId: previousPlan?.id ?? null,
    proposedPlanId: proposedPlan.id,
    previousRevision: previousPlan?.basedOnRevision ?? null,
    proposedRevision: proposedPlan.basedOnRevision,
    diffs,
    previousUnmetTotal: previousPlan
      ? previousPlan.unmetDemand.reduce((s, u) => s + u.remainingNeed, 0)
      : 0,
    proposedUnmetTotal: proposedPlan.unmetDemand.reduce((s, u) => s + u.remainingNeed, 0),
    triggeringIssues: proposedPlan.issues.map((i) => i.message),
  };
}
