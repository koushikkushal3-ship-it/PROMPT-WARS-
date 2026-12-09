import { z } from "zod";
import { ITEM_TYPES, LIMITS, PRIORITY_LEVELS, VEHICLE_TYPES } from "./constants";
import { checkJsonStructure } from "./validation";
import type { OperationWorkspace } from "./models";

const id = z.string().min(1).max(160).regex(/^[\w-]+$/);
const label = z.string().max(500);
const time = z.string().datetime({ offset: true });
const count = z.number().int().min(0).max(LIMITS.MAX_QUANTITY);
const nonnegative = z.number().finite().nonnegative();
const ids = z.array(id).max(500);
const item = z.enum(ITEM_TYPES);
const roadStatus = z.enum(["open", "closed", "restricted", "conflicting", "unknown"]);
const missionStatus = z.enum(["proposed", "approved", "ready", "requires_review", "dispatched", "arrived", "delivered", "partial", "exception", "superseded"]);

function records<T extends z.ZodType<{ id: string }>>(schema: T, max: number) {
  return z.array(schema).max(max).refine(
    rows => new Set(rows.map(row => row.id)).size === rows.length,
    "Each record in a collection needs a unique ID."
  );
}

const mission = z.object({
  id, planId: id, requestId: id, supplierLotId: id, vehicleId: id, itemType: item,
  quantity: count.min(1), unit: label, weightKg: nonnegative.positive(),
  routeNodeIds: ids, routeEdgeIds: ids, repositionNodeIds: ids, repositionEdgeIds: ids,
  estimatedTravelMinutes: nonnegative, estimatedArrivalAt: time, status: missionStatus,
  actualReceivedQuantity: count.optional(), exceptionReason: label.optional(), reviewReason: z.string().optional(),
});

const plan = z.object({
  id, operationId: id, basedOnRevision: count, createdAt: time, expiresAt: time,
  status: z.enum(["proposed", "approved", "superseded", "expired", "rejected"]),
  missions: records(mission, 500),
  unmetDemand: z.array(z.object({
    requestId: id, destinationLabel: label, itemType: item, unit: label, remainingNeed: count,
    reason: z.enum(["no_confirmed_stock", "capacity", "unreachable", "stale_evidence", "missed_deadline", "no_vehicle_available"]),
    explanation: z.string(),
  })).max(200),
  issues: z.array(z.object({
    severity: z.enum(["blocking", "warning", "info"]), code: label, entityId: id.optional(), message: z.string(),
  })),
  assumptions: z.array(z.string()), briefingText: z.string(),
  agentSteps: z.array(z.object({
    agent: z.enum(["intake", "risk", "supply", "route", "allocation", "impact", "briefing"]),
    mode: z.enum(["deterministic", "gemini_grounded", "local_rules"]), summary: z.string(),
    evidenceIds: z.array(id).max(2000), durationMs: nonnegative,
  })),
});

const workspaceObjectSchema = z.object({
  operation: z.object({ id, title: label, mode: z.enum(["simulation", "operational"]), revision: count, scenarioTime: time, createdAt: time, updatedAt: time }),
  nodes: records(z.object({ id, label, kind: z.enum(["warehouse", "supplier", "shelter", "junction", "bridge"]), x: z.number().finite(), y: z.number().finite(), district: label.optional() }), 500),
  edges: records(z.object({
    id, label, fromNodeId: id, toNodeId: id, travelMinutes: nonnegative, distanceKm: nonnegative,
    maxVehicleKg: nonnegative, allowedVehicleTypes: z.array(z.enum(VEHICLE_TYPES)), status: roadStatus, evidenceId: id, isBridge: z.boolean().optional(),
  }), 2000),
  suppliers: records(z.object({ id, name: label, locationNodeId: id, confirmed: z.boolean(), contactRole: label }), 100),
  supplyLots: records(z.object({
    id, supplierId: id, locationNodeId: id, itemType: item, unit: label, usableQuantity: count,
    expiryAt: time.optional(), confirmedAt: time.optional(), sourceEvidenceId: id,
    status: z.enum(["confirmed", "awaiting_confirmation", "depleted", "expired"]),
  }), 200),
  requests: records(z.object({
    id, destinationNodeId: id, destinationLabel: label, itemType: item, unit: label,
    requestedQuantity: count.min(1), receivedQuantity: count, priority: z.enum(PRIORITY_LEVELS), neededBy: time,
    sourceEvidenceIds: ids, status: z.enum(["open", "partially_fulfilled", "fulfilled", "cancelled"]), lastConfirmedAt: time, linkedDuplicateEvidenceIds: ids,
  }), 200),
  vehicles: records(z.object({
    id, label, currentNodeId: id, capacityKg: nonnegative.positive().max(LIMITS.MAX_CAPACITY_KG), maxVolumeM3: nonnegative.optional(),
    availableFrom: time, vehicleType: z.enum(VEHICLE_TYPES), status: z.enum(["available", "assigned", "en_route", "unavailable"]),
    positionObservedAt: time, positionSource: label,
  }), 50),
  evidence: records(z.object({
    id, operationId: id, entityType: z.enum(["road", "supply_lot", "request", "vehicle", "general"]), entityId: id,
    sourceType: z.enum(["warehouse_operator", "field_reporter", "driver", "coordinator", "system_seed"]),
    sourceLabel: label, observedAt: time, receivedAt: time, verifiedAt: time.optional(), verifiedBy: label.optional(),
    status: z.enum(["unverified", "confirmed", "conflicting", "expired"]), details: z.string(), isDuplicateOfRequestId: id.optional(),
  }), 2000),
  plans: records(plan, 200), missions: records(mission, 2000),
  reservations: records(z.object({ id, operationId: id, planId: id, missionId: id, supplyLotId: id, quantity: count.min(1), createdAt: time, status: z.enum(["active", "superseded", "dispatched", "released"]) }), 2000),
  dispatchedLedger: records(z.object({ id, missionId: id, supplyLotId: id, quantity: count.min(1), dispatchedAt: time }), 2000),
  approvals: records(z.object({ id, planId: id, approvedRevision: count, coordinatorId: label, approvedAt: time, idempotencyKey: z.string().max(120), supersedesApprovalId: id.optional() }), 200),
  auditLog: records(z.object({ id, at: time, actor: label, action: label, entityId: id, operationRevision: count, before: z.unknown().optional(), after: z.unknown().optional(), evidenceIds: ids, explanation: z.string(), prevHash: label.optional(), entryHash: label.optional() }), 4000),
  activePlanId: id.nullable(),
}).superRefine((ws, ctx) => {
  const nodes = new Set(ws.nodes.map(node => node.id));
  const suppliers = new Set(ws.suppliers.map(supplier => supplier.id));
  if (ws.edges.some(edge => !nodes.has(edge.fromNodeId) || !nodes.has(edge.toNodeId)) ||
      ws.vehicles.some(vehicle => !nodes.has(vehicle.currentNodeId)) ||
      ws.requests.some(request => !nodes.has(request.destinationNodeId) || request.receivedQuantity > request.requestedQuantity) ||
      ws.supplyLots.some(lot => !nodes.has(lot.locationNodeId) || !suppliers.has(lot.supplierId))) {
    ctx.addIssue({ code: "custom", message: "Workspace references or delivery quantities are inconsistent." });
  }
}) satisfies z.ZodType<OperationWorkspace>;

// Bound arbitrary audit snapshots before recursive hashing and cloning.
export const workspaceSchema = z.preprocess((value, ctx) => {
  try {
    return checkJsonStructure(value);
  } catch {
    ctx.addIssue({ code: "custom", message: "Workspace JSON structure is invalid." });
    return z.NEVER;
  }
}, workspaceObjectSchema);
