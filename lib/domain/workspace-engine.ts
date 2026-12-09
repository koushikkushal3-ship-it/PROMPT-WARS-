import { createAuditEntry } from "./audit";
import { ITEM_UNITS } from "./constants";
import { evaluateDisruptionImpact } from "./impact";
import type {
  Approval,
  Evidence,
  Mission,
  OperationWorkspace,
  Plan,
  Reservation,
  RoadStatus,
  SupplyLot,
  SupplyRequest,
  Vehicle,
} from "./models";
import { generateDeterministicPlan } from "./planning";
import { detectStockConflicts, getAvailableLotQuantity } from "./reservations";
import {
  createRequestSchema,
  fieldReportInputSchema,
  missionReceiptSchema,
  missionTransitionSchema,
  updateRoadSchema,
  updateSupplyLotSchema,
  updateVehicleSchema,
} from "./validation";

export class DomainError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "DomainError";
    this.statusCode = statusCode;
  }
}

function cloneWorkspace(ws: OperationWorkspace): OperationWorkspace {
  return structuredClone(ws);
}

function nextId(prefix: string, existing: Array<{ id: string }>): string {
  return `${prefix}-${existing.length + 1}-${Date.now().toString(36).slice(-4)}`;
}

/**
 * Generates a new proposed plan for the current operation revision.
 */
export function proposePlan(
  ws: OperationWorkspace,
  actor = "coordinator"
): { workspace: OperationWorkspace; plan: Plan } {
  const next = cloneWorkspace(ws);
  const planId = `plan-rev${next.operation.revision}-${next.plans.length + 1}`;
  const plan = generateDeterministicPlan(next, {
    planId,
    supersedePlanId: next.activePlanId ?? undefined,
  });

  next.plans.push(plan);
  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor,
      action: "GENERATE_PLAN",
      entityId: plan.id,
      operationRevision: next.operation.revision,
      after: { missionCount: plan.missions.length, unmetCount: plan.unmetDemand.length },
      evidenceIds: [],
      explanation: `Generated ${plan.id} at Rev ${next.operation.revision} with ${plan.missions.length} mission(s) and ${plan.unmetDemand.length} unmet item(s).`,
    })
  );

  return { workspace: next, plan };
}

/**
 * Atomically approves a proposed plan after validating:
 * - plan exists and is proposed
 * - basedOnRevision matches current operation.revision (409 otherwise)
 * - plan is not expired relative to scenarioTime
 * - idempotencyKey has not already been processed (returns existing approval)
 * - stock and vehicle capacity constraints pass revalidation
 */
export function approvePlan(
  ws: OperationWorkspace,
  params: {
    planId: string;
    basedOnRevision: number;
    coordinatorId: string;
    idempotencyKey: string;
  }
): { workspace: OperationWorkspace; approval: Approval; idempotentReplay: boolean } {
  const existingApproval = ws.approvals.find(
    (a) => a.idempotencyKey === params.idempotencyKey
  );
  if (existingApproval) {
    if (existingApproval.planId !== params.planId || existingApproval.approvedRevision !== params.basedOnRevision || existingApproval.coordinatorId !== params.coordinatorId) {
      throw new DomainError("Idempotency key was already used for a different approval.", 409);
    }
    return { workspace: ws, approval: existingApproval, idempotentReplay: true };
  }

  const next = cloneWorkspace(ws);
  const plan = next.plans.find((p) => p.id === params.planId);
  if (!plan) {
    throw new DomainError(`Plan ${params.planId} not found.`, 404);
  }
  if (plan.status !== "proposed") {
    throw new DomainError(`Plan ${plan.id} is already ${plan.status} and cannot be approved.`, 409);
  }
  if (
    params.basedOnRevision !== next.operation.revision ||
    plan.basedOnRevision !== next.operation.revision
  ) {
    throw new DomainError(
      `Stale revision: plan is based on Rev ${plan.basedOnRevision}, caller sent Rev ${params.basedOnRevision}, but operation is at Rev ${next.operation.revision}. Generate a revised plan first.`,
      409
    );
  }
  if (Date.parse(next.operation.scenarioTime) > Date.parse(plan.expiresAt)) {
    plan.status = "expired";
    throw new DomainError(`Plan ${plan.id} expired at ${plan.expiresAt}.`, 409);
  }

  // Rebuild assignments from current evidence before reserving anything from a client-held proposal.
  const expected = generateDeterministicPlan(next, { planId: plan.id, supersedePlanId: next.activePlanId ?? undefined });
  if (plan.missions.length !== expected.missions.length || expected.missions.some((mission, index) => {
    const submitted = plan.missions[index];
    return (Object.keys(mission) as (keyof Mission)[]).some(
      key => JSON.stringify(submitted[key]) !== JSON.stringify(mission[key])
    );
  })) {
    throw new DomainError("Assignments changed. Generate and review a new plan.", 409);
  }
  plan.missions = expected.missions;

  // Revalidate stock & vehicle capacity before committing reservations
  const tempLotAvail = new Map<string, number>();
  for (const lot of next.supplyLots) {
    tempLotAvail.set(
      lot.id,
      getAvailableLotQuantity(lot, next.reservations, next.activePlanId ?? undefined)
    );
  }

  for (const m of plan.missions) {
    const avail = tempLotAvail.get(m.supplierLotId) ?? 0;
    if (m.quantity > avail) {
      throw new DomainError(
        `Revalidation failed: mission ${m.id} needs ${m.quantity} from ${m.supplierLotId}, but only ${avail} is available.`,
        409
      );
    }
    const veh = next.vehicles.find((v) => v.id === m.vehicleId);
    if (!veh || veh.capacityKg < m.weightKg) {
      throw new DomainError(
        `Revalidation failed: vehicle ${m.vehicleId} cannot carry ${m.weightKg} kg.`,
        409
      );
    }
    tempLotAvail.set(m.supplierLotId, avail - m.quantity);
  }

  // Supersede previous active plan's non-dispatched missions & reservations
  let supersedesApprovalId: string | undefined;
  if (next.activePlanId) {
    const prevPlan = next.plans.find((p) => p.id === next.activePlanId);
    if (prevPlan) {
      prevPlan.status = "superseded";
      supersedesApprovalId = next.approvals.find(
        (a) => a.planId === prevPlan.id
      )?.id;
    }

    for (const res of next.reservations) {
      if (res.planId === next.activePlanId && res.status === "active") {
        res.status = "superseded";
      }
    }
    for (const m of next.missions) {
      if (
        m.planId === next.activePlanId &&
        (m.status === "approved" || m.status === "ready" || m.status === "requires_review")
      ) {
        m.status = "superseded";
      }
    }
  }

  // Commit new missions & reservations atomically
  for (const m of plan.missions) {
    m.status = "approved";
    next.missions.push(structuredClone(m));

    const reservation: Reservation = {
      id: nextId("res", next.reservations),
      operationId: next.operation.id,
      planId: plan.id,
      missionId: m.id,
      supplyLotId: m.supplierLotId,
      quantity: m.quantity,
      createdAt: next.operation.scenarioTime,
      status: "active",
    };
    next.reservations.push(reservation);

    const veh = next.vehicles.find((v) => v.id === m.vehicleId);
    if (veh && veh.status === "available") {
      veh.status = "assigned";
    }
  }

  plan.status = "approved";
  next.activePlanId = plan.id;

  const approval: Approval = {
    id: nextId("apr", next.approvals),
    planId: plan.id,
    approvedRevision: next.operation.revision,
    coordinatorId: params.coordinatorId,
    approvedAt: next.operation.scenarioTime,
    idempotencyKey: params.idempotencyKey,
    supersedesApprovalId,
  };
  next.approvals.push(approval);

  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.coordinatorId,
      action: "APPROVE_PLAN",
      entityId: plan.id,
      operationRevision: next.operation.revision,
      after: { approvalId: approval.id, reservedMissions: plan.missions.length },
      evidenceIds: [],
      explanation: `Approved ${plan.id} at Rev ${next.operation.revision}; atomically committed ${plan.missions.length} reservation(s).`,
    })
  );

  return { workspace: next, approval, idempotentReplay: false };
}

/**
 * Updates a road edge status, increments operation revision, and flags affected missions.
 */
export function updateRoadStatus(
  ws: OperationWorkspace,
  params: {
    roadId: string;
    status: RoadStatus;
    sourceLabel: string;
    observedAt: string;
    details: string;
    actor?: string;
  }
): { workspace: OperationWorkspace; affectedMissions: ReturnType<typeof evaluateDisruptionImpact> } {
  updateRoadSchema.parse(params);
  const next = cloneWorkspace(ws);
  const edge = next.edges.find((e) => e.id === params.roadId);
  if (!edge) {
    throw new DomainError(`Road edge ${params.roadId} not found.`, 404);
  }

  const prevStatus = edge.status;
  const evId = nextId("ev", next.evidence);
  const evidence: Evidence = {
    id: evId,
    operationId: next.operation.id,
    entityType: "road",
    entityId: edge.id,
    sourceType: "field_reporter",
    sourceLabel: params.sourceLabel,
    observedAt: params.observedAt,
    receivedAt: next.operation.scenarioTime,
    verifiedAt: next.operation.scenarioTime,
    verifiedBy: params.actor ?? "coordinator",
    status: params.status === "conflicting" ? "conflicting" : "confirmed",
    details: params.details,
  };
  next.evidence.push(evidence);

  edge.status = params.status;
  edge.evidenceId = evId;
  next.operation.revision += 1;
  next.operation.updatedAt = next.operation.scenarioTime;

  const affected = evaluateDisruptionImpact(next);
  for (const item of affected) {
    if (!item.isEnRoute) {
      const m = next.missions.find((x) => x.id === item.missionId);
      if (m) {
        m.status = "requires_review";
        m.reviewReason = item.reasons.join(" ");
      }
    }
  }

  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.actor ?? "coordinator",
      action: "ROAD_STATUS_UPDATE",
      entityId: edge.id,
      operationRevision: next.operation.revision,
      before: { status: prevStatus },
      after: { status: params.status, affectedMissions: affected.length },
      evidenceIds: [evId],
      explanation: `Road ${edge.label} changed ${prevStatus} -> ${params.status}. ${affected.length} mission(s) impacted.`,
    })
  );

  return { workspace: next, affectedMissions: affected };
}

/**
 * Updates supply lot quantity/status, increments revision, and flags stock conflicts.
 */
export function updateSupplyLot(
  ws: OperationWorkspace,
  params: {
    lotId: string;
    usableQuantity?: number;
    status?: SupplyLot["status"];
    sourceLabel?: string;
    actor?: string;
  }
): {
  workspace: OperationWorkspace;
  stockConflicts: ReturnType<typeof detectStockConflicts>;
  affectedMissions: ReturnType<typeof evaluateDisruptionImpact>;
} {
  const next = cloneWorkspace(ws);
  updateSupplyLotSchema.parse(params);
  const lot = next.supplyLots.find((l) => l.id === params.lotId);
  if (!lot) {
    throw new DomainError(`Supply lot ${params.lotId} not found.`, 404);
  }

  const prev = { usableQuantity: lot.usableQuantity, status: lot.status };
  if (params.usableQuantity !== undefined) lot.usableQuantity = params.usableQuantity;
  if (params.status !== undefined) {
    lot.status = params.status;
    if (params.status === "confirmed") {
      lot.confirmedAt = next.operation.scenarioTime;
    }
  }

  const evId = nextId("ev", next.evidence);
  next.evidence.push({
    id: evId,
    operationId: next.operation.id,
    entityType: "supply_lot",
    entityId: lot.id,
    sourceType: "warehouse_operator",
    sourceLabel: params.sourceLabel ?? "Warehouse Operator",
    observedAt: next.operation.scenarioTime,
    receivedAt: next.operation.scenarioTime,
    verifiedAt: next.operation.scenarioTime,
    verifiedBy: params.actor ?? "warehouse_operator",
    status: "confirmed",
    details: `Lot ${lot.id} updated: ${lot.usableQuantity} ${lot.unit} (${lot.status}).`,
  });

  next.operation.revision += 1;
  next.operation.updatedAt = next.operation.scenarioTime;

  const stockConflicts = detectStockConflicts(next.supplyLots, next.reservations);
  const affectedMissions = evaluateDisruptionImpact(next);
  for (const item of affectedMissions) {
    if (!item.isEnRoute) {
      const m = next.missions.find((x) => x.id === item.missionId);
      if (m) {
        m.status = "requires_review";
        m.reviewReason = item.reasons.join(" ");
      }
    }
  }

  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.actor ?? "warehouse_operator",
      action: "SUPPLY_LOT_UPDATE",
      entityId: lot.id,
      operationRevision: next.operation.revision,
      before: prev,
      after: { usableQuantity: lot.usableQuantity, status: lot.status, conflicts: stockConflicts.length },
      evidenceIds: [evId],
      explanation: `Updated ${lot.id} (${prev.usableQuantity} -> ${lot.usableQuantity} ${lot.unit}, ${lot.status}). Conflicts: ${stockConflicts.length}.`,
    })
  );

  return { workspace: next, stockConflicts, affectedMissions };
}

export function updateVehicle(
  ws: OperationWorkspace,
  params: {
    vehicleId: string;
    currentNodeId?: string;
    capacityKg?: number;
    status?: Vehicle["status"];
    positionObservedAt?: string;
    positionSource?: string;
    actor?: string;
  }
): { workspace: OperationWorkspace; affectedMissions: ReturnType<typeof evaluateDisruptionImpact> } {
  const next = cloneWorkspace(ws);
  updateVehicleSchema.parse(params);
  const veh = next.vehicles.find((v) => v.id === params.vehicleId);
  if (!veh) {
    throw new DomainError(`Vehicle ${params.vehicleId} not found.`, 404);
  }
  if (params.currentNodeId && !next.nodes.some(node => node.id === params.currentNodeId)) {
    throw new DomainError("Vehicle location must reference a known network node.");
  }
  const prev = { status: veh.status, currentNodeId: veh.currentNodeId, capacityKg: veh.capacityKg };
  if (params.currentNodeId !== undefined) veh.currentNodeId = params.currentNodeId;
  if (params.capacityKg !== undefined) veh.capacityKg = params.capacityKg;
  if (params.status !== undefined) veh.status = params.status;
  if (params.positionObservedAt !== undefined) veh.positionObservedAt = params.positionObservedAt;
  if (params.positionSource !== undefined) veh.positionSource = params.positionSource;

  next.operation.revision += 1;
  next.operation.updatedAt = next.operation.scenarioTime;

  const affectedMissions = evaluateDisruptionImpact(next);
  for (const item of affectedMissions) {
    if (!item.isEnRoute) {
      const m = next.missions.find((x) => x.id === item.missionId);
      if (m) {
        m.status = "requires_review";
        m.reviewReason = item.reasons.join(" ");
      }
    }
  }

  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.actor ?? "driver",
      action: "VEHICLE_UPDATE",
      entityId: veh.id,
      operationRevision: next.operation.revision,
      before: prev,
      after: { status: veh.status, currentNodeId: veh.currentNodeId, capacityKg: veh.capacityKg },
      evidenceIds: [],
      explanation: `Updated vehicle ${veh.label}: status=${veh.status}, node=${veh.currentNodeId}.`,
    })
  );

  return { workspace: next, affectedMissions };
}

export function addSupplyRequest(
  ws: OperationWorkspace,
  params: {
    destinationNodeId: string;
    itemType: SupplyRequest["itemType"];
    requestedQuantity: number;
    priority: SupplyRequest["priority"];
    neededBy: string;
    sourceLabel: string;
    observedAt: string;
    details: string;
    actor?: string;
  }
): { workspace: OperationWorkspace; request: SupplyRequest } {
  const next = cloneWorkspace(ws);
  createRequestSchema.parse(params);
  const node = next.nodes.find((n) => n.id === params.destinationNodeId);
  if (!node) {
    throw new DomainError(`Destination node ${params.destinationNodeId} not found.`, 404);
  }

  const evId = nextId("ev", next.evidence);
  next.evidence.push({
    id: evId,
    operationId: next.operation.id,
    entityType: "request",
    entityId: "pending",
    sourceType: "field_reporter",
    sourceLabel: params.sourceLabel,
    observedAt: params.observedAt,
    receivedAt: next.operation.scenarioTime,
    verifiedAt: next.operation.scenarioTime,
    verifiedBy: params.actor ?? "coordinator",
    status: "confirmed",
    details: params.details,
  });

  const req: SupplyRequest = {
    id: `req-${next.requests.length + 1}`,
    destinationNodeId: node.id,
    destinationLabel: node.label,
    itemType: params.itemType,
    unit: ITEM_UNITS[params.itemType],
    requestedQuantity: params.requestedQuantity,
    receivedQuantity: 0,
    priority: params.priority,
    neededBy: params.neededBy,
    sourceEvidenceIds: [evId],
    status: "open",
    lastConfirmedAt: next.operation.scenarioTime,
    linkedDuplicateEvidenceIds: [],
  };
  next.evidence[next.evidence.length - 1].entityId = req.id;
  next.requests.push(req);

  next.operation.revision += 1;
  next.operation.updatedAt = next.operation.scenarioTime;

  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.actor ?? "coordinator",
      action: "CREATE_REQUEST",
      entityId: req.id,
      operationRevision: next.operation.revision,
      after: req,
      evidenceIds: [evId],
      explanation: `Created request ${req.id} for ${req.requestedQuantity} ${req.unit} of ${req.itemType} at ${req.destinationLabel}.`,
    })
  );

  return { workspace: next, request: req };
}

/**
 * Links a duplicate field report to an existing request without doubling demand.
 */
export function linkDuplicateEvidence(
  ws: OperationWorkspace,
  params: {
    evidenceId: string;
    targetRequestId: string;
    actor?: string;
  }
): OperationWorkspace {
  const next = cloneWorkspace(ws);
  const ev = next.evidence.find((e) => e.id === params.evidenceId);
  const req = next.requests.find((r) => r.id === params.targetRequestId);
  if (!ev || !req) {
    throw new DomainError("Evidence or target request not found.", 404);
  }
  if (!req.linkedDuplicateEvidenceIds.includes(ev.id)) {
    req.linkedDuplicateEvidenceIds.push(ev.id);
  }
  ev.status = "confirmed";
  ev.verifiedAt = next.operation.scenarioTime;
  ev.verifiedBy = params.actor ?? "coordinator";
  ev.isDuplicateOfRequestId = req.id;

  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.actor ?? "coordinator",
      action: "LINK_DUPLICATE_REPORT",
      entityId: req.id,
      operationRevision: next.operation.revision,
      evidenceIds: [ev.id],
      explanation: `Linked duplicate report ${ev.id} to ${req.id}; requestedQuantity remained ${req.requestedQuantity} ${req.unit} (not doubled).`,
    })
  );

  return next;
}

export interface DuplicateReportInput {
  targetRequestId: string;
  sourceLabel: string;
  observedAt: string;
  details: string;
  actor?: string;
}

export function recordDuplicateReport(
  ws: OperationWorkspace,
  params: DuplicateReportInput
): OperationWorkspace {
  fieldReportInputSchema.parse({
    entityType: "request",
    entityId: params.targetRequestId,
    sourceType: "field_reporter",
    sourceLabel: params.sourceLabel,
    observedAt: params.observedAt,
    details: params.details,
    status: "confirmed",
  });
  if (!ws.requests.some((request) => request.id === params.targetRequestId)) {
    throw new DomainError("Target request not found.", 404);
  }
  const next = cloneWorkspace(ws);
  const evidenceId = nextId("ev", next.evidence);
  next.evidence.push({
    id: evidenceId,
    operationId: next.operation.id,
    entityType: "request",
    entityId: params.targetRequestId,
    sourceType: "field_reporter",
    sourceLabel: params.sourceLabel,
    observedAt: params.observedAt,
    receivedAt: next.operation.scenarioTime,
    details: params.details,
    status: "confirmed",
  });
  return linkDuplicateEvidence(next, {
    evidenceId,
    targetRequestId: params.targetRequestId,
    actor: params.actor,
  });
}

const VALID_TRANSITIONS: Record<Mission["status"], Mission["status"][]> = {
  proposed: ["approved", "superseded"],
  approved: ["ready", "requires_review", "superseded", "exception"],
  requires_review: ["superseded", "exception"],
  ready: ["dispatched", "requires_review", "superseded", "exception"],
  dispatched: ["arrived", "exception"],
  arrived: ["delivered", "partial", "exception"],
  delivered: [],
  partial: [],
  exception: [],
  superseded: [],
};

export function transitionMission(
  ws: OperationWorkspace,
  params: {
    missionId: string;
    targetStatus: "ready" | "dispatched" | "arrived" | "exception";
    actor: string;
    exceptionReason?: string;
  }
): OperationWorkspace {
  missionTransitionSchema.parse(params);
  const next = cloneWorkspace(ws);
  const mission = next.missions.find((m) => m.id === params.missionId);
  if (!mission) {
    throw new DomainError(`Mission ${params.missionId} not found.`, 404);
  }
  const allowed = VALID_TRANSITIONS[mission.status];
  if (!allowed.includes(params.targetStatus)) {
    throw new DomainError(
      `Invalid mission transition: ${mission.status} -> ${params.targetStatus}.`,
      409
    );
  }

  if (params.targetStatus === "ready" || params.targetStatus === "dispatched") {
    const impact = evaluateDisruptionImpact(next).find((item) => item.missionId === mission.id);
    if (impact) {
      throw new DomainError(`Mission requires replanning: ${impact.reasons.join(" ")}`, 409);
    }
  }

  const prevStatus = mission.status;
  mission.status = params.targetStatus;
  if (params.exceptionReason) {
    mission.exceptionReason = params.exceptionReason;
  }

  if (params.targetStatus === "dispatched") {
    // Move reservation to dispatched and deduct from lot usableQuantity ONCE via ledger
    const res = next.reservations.find(
      (r) => r.missionId === mission.id && r.status === "active"
    );
    const lot = next.supplyLots.find((l) => l.id === mission.supplierLotId);
    const vehicle = next.vehicles.find((v) => v.id === mission.vehicleId);
    const vehicleBusy = next.missions.some((otherMission) =>
      otherMission.id !== mission.id && otherMission.vehicleId === mission.vehicleId &&
      (otherMission.status === "dispatched" || otherMission.status === "arrived")
    );
    const lotExpired = lot?.expiryAt && Date.parse(lot.expiryAt) <= Date.parse(next.operation.scenarioTime);
    if (!res || !lot || lot.status !== "confirmed" || lot.usableQuantity < mission.quantity || lotExpired) {
      throw new DomainError("Dispatch requires an active reservation and sufficient confirmed, unexpired stock.", 409);
    }
    if (!vehicle || vehicleBusy || vehicle.status === "unavailable" || vehicle.status === "en_route") {
      throw new DomainError("Vehicle is unavailable or already serving another mission.", 409);
    }
    res.status = "dispatched";
    lot.usableQuantity -= mission.quantity;
    next.dispatchedLedger.push({
      id: nextId("disp", next.dispatchedLedger),
      missionId: mission.id,
      supplyLotId: mission.supplierLotId,
      quantity: mission.quantity,
      dispatchedAt: next.operation.scenarioTime,
    });
    const veh = next.vehicles.find((v) => v.id === mission.vehicleId);
    if (veh) veh.status = "en_route";
  }

  next.operation.revision += 1;
  next.operation.updatedAt = next.operation.scenarioTime;
  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.actor,
      action: "MISSION_TRANSITION",
      entityId: mission.id,
      operationRevision: next.operation.revision,
      before: { status: prevStatus },
      after: { status: mission.status },
      evidenceIds: [],
      explanation: `Mission ${mission.id} transitioned ${prevStatus} -> ${mission.status}.`,
    })
  );

  return next;
}

/**
 * Records actual received quantity at the destination (supporting partial deliveries).
 */
export function recordMissionReceipt(
  ws: OperationWorkspace,
  params: {
    missionId: string;
    actualReceivedQuantity: number;
    actor: string;
    exceptionReason?: string;
  }
): OperationWorkspace {
  missionReceiptSchema.parse(params);
  const next = cloneWorkspace(ws);
  const mission = next.missions.find((m) => m.id === params.missionId);
  if (!mission) {
    throw new DomainError(`Mission ${params.missionId} not found.`, 404);
  }
  if (mission.status !== "arrived") {
    throw new DomainError(
      `Cannot record receipt while mission is ${mission.status}; must be 'arrived'.`,
      409
    );
  }
  if (params.actualReceivedQuantity > mission.quantity) {
    throw new DomainError(
      `Received quantity (${params.actualReceivedQuantity}) cannot exceed dispatched quantity (${mission.quantity}).`,
      400
    );
  }

  mission.actualReceivedQuantity = params.actualReceivedQuantity;
  mission.status =
    params.actualReceivedQuantity === mission.quantity ? "delivered" : "partial";
  if (params.exceptionReason) {
    mission.exceptionReason = params.exceptionReason;
  }

  const req = next.requests.find((r) => r.id === mission.requestId);
  if (req) {
    req.receivedQuantity += params.actualReceivedQuantity;
    req.status =
      req.receivedQuantity >= req.requestedQuantity
        ? "fulfilled"
        : req.receivedQuantity > 0
          ? "partially_fulfilled"
          : "open";
  }

  const veh = next.vehicles.find((v) => v.id === mission.vehicleId);
  if (veh) {
    if (veh.status !== "unavailable") veh.status = "available";
    veh.currentNodeId = mission.routeNodeIds[mission.routeNodeIds.length - 1] ?? veh.currentNodeId;
    veh.positionObservedAt = next.operation.scenarioTime;
    veh.positionSource = `Receipt recorded by ${params.actor}`;
  }

  next.operation.revision += 1;
  next.operation.updatedAt = next.operation.scenarioTime;
  next.auditLog.push(
    createAuditEntry(next.auditLog, {
      id: nextId("aud", next.auditLog),
      at: next.operation.scenarioTime,
      actor: params.actor,
      action: "MISSION_RECEIPT",
      entityId: mission.id,
      operationRevision: next.operation.revision,
      after: {
        status: mission.status,
        sent: mission.quantity,
        received: params.actualReceivedQuantity,
      },
      evidenceIds: [],
      explanation: `Mission ${mission.id} receipt recorded: ${params.actualReceivedQuantity}/${mission.quantity} ${mission.unit} (${mission.status}).`,
    })
  );

  return next;
}
