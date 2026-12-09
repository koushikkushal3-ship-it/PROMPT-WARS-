import type { ItemType, PriorityLevel, VehicleType } from "./constants";

export type OperationMode = "simulation" | "operational";

export interface Operation {
  id: string;
  title: string;
  mode: OperationMode;
  revision: number;
  scenarioTime: string; // ISO 8601 timestamp for the synthetic/operational clock
  createdAt: string;
  updatedAt: string;
}

export type NodeKind = "warehouse" | "supplier" | "shelter" | "junction" | "bridge";

export interface NetworkNode {
  id: string;
  label: string;
  kind: NodeKind;
  x: number; // Schematic SVG coordinate (0..800)
  y: number; // Schematic SVG coordinate (0..460)
  district?: string;
}

export type EvidenceEntityType = "road" | "supply_lot" | "request" | "vehicle" | "general";
export type EvidenceStatus = "unverified" | "confirmed" | "conflicting" | "expired";
export type EvidenceSourceType =
  | "warehouse_operator"
  | "field_reporter"
  | "driver"
  | "coordinator"
  | "system_seed";

export interface Evidence {
  id: string;
  operationId: string;
  entityType: EvidenceEntityType;
  entityId: string;
  sourceType: EvidenceSourceType;
  sourceLabel: string;
  observedAt: string; // When the condition was actually observed
  receivedAt: string; // When the message reached the system
  verifiedAt?: string;
  verifiedBy?: string;
  status: EvidenceStatus;
  details: string;
  isDuplicateOfRequestId?: string;
}

export interface Supplier {
  id: string;
  name: string;
  locationNodeId: string;
  confirmed: boolean;
  contactRole: string;
}

export type SupplyLotStatus = "confirmed" | "awaiting_confirmation" | "depleted" | "expired";

export interface SupplyLot {
  id: string;
  supplierId: string;
  locationNodeId: string;
  itemType: ItemType;
  unit: string;
  usableQuantity: number;
  expiryAt?: string;
  confirmedAt?: string;
  sourceEvidenceId: string;
  status: SupplyLotStatus;
}

export interface Reservation {
  id: string;
  operationId: string;
  planId: string;
  missionId: string;
  supplyLotId: string;
  quantity: number;
  createdAt: string;
  status: "active" | "superseded" | "dispatched" | "released";
}

export interface DispatchedLedgerEntry {
  id: string;
  missionId: string;
  supplyLotId: string;
  quantity: number;
  dispatchedAt: string;
}

export type RequestStatus = "open" | "partially_fulfilled" | "fulfilled" | "cancelled";

export interface SupplyRequest {
  id: string;
  destinationNodeId: string;
  destinationLabel: string;
  itemType: ItemType;
  unit: string;
  requestedQuantity: number;
  receivedQuantity: number;
  priority: PriorityLevel;
  neededBy: string;
  sourceEvidenceIds: string[];
  status: RequestStatus;
  lastConfirmedAt: string;
  linkedDuplicateEvidenceIds: string[];
}

export type VehicleStatus = "available" | "assigned" | "en_route" | "unavailable";

export interface Vehicle {
  id: string;
  label: string;
  currentNodeId: string;
  capacityKg: number;
  maxVolumeM3?: number;
  availableFrom: string;
  vehicleType: VehicleType;
  status: VehicleStatus;
  positionObservedAt: string;
  positionSource: string;
}

export type RoadStatus = "open" | "closed" | "restricted" | "conflicting" | "unknown";

export interface RoadEdge {
  id: string;
  label: string;
  fromNodeId: string;
  toNodeId: string;
  travelMinutes: number;
  distanceKm: number;
  maxVehicleKg: number;
  allowedVehicleTypes: VehicleType[];
  status: RoadStatus;
  evidenceId: string;
  isBridge?: boolean;
}

export type MissionStatus =
  | "proposed"
  | "approved"
  | "requires_review"
  | "ready"
  | "dispatched"
  | "arrived"
  | "delivered"
  | "partial"
  | "exception"
  | "superseded";

export interface Mission {
  id: string;
  planId: string;
  requestId: string;
  supplierLotId: string;
  vehicleId: string;
  itemType: ItemType;
  quantity: number;
  unit: string;
  weightKg: number;
  routeNodeIds: string[];
  routeEdgeIds: string[];
  repositionNodeIds: string[];
  repositionEdgeIds: string[];
  estimatedTravelMinutes: number;
  estimatedArrivalAt: string;
  status: MissionStatus;
  actualReceivedQuantity?: number;
  exceptionReason?: string;
  reviewReason?: string;
}

export type UnmetReason =
  | "no_confirmed_stock"
  | "capacity"
  | "unreachable"
  | "stale_evidence"
  | "missed_deadline"
  | "no_vehicle_available";

export interface UnmetDemand {
  requestId: string;
  destinationLabel: string;
  itemType: ItemType;
  unit: string;
  remainingNeed: number;
  reason: UnmetReason;
  explanation: string;
}

export interface PlanIssue {
  severity: "blocking" | "warning" | "info";
  code: string;
  entityId?: string;
  message: string;
}

export interface AgentStep {
  agent: "intake" | "risk" | "supply" | "route" | "allocation" | "impact" | "briefing";
  mode: "deterministic" | "gemini_grounded" | "local_rules";
  summary: string;
  evidenceIds: string[];
  durationMs: number;
}

export type PlanStatus = "proposed" | "approved" | "superseded" | "expired" | "rejected";

export interface Plan {
  id: string;
  operationId: string;
  basedOnRevision: number;
  createdAt: string;
  expiresAt: string;
  status: PlanStatus;
  missions: Mission[];
  unmetDemand: UnmetDemand[];
  issues: PlanIssue[];
  assumptions: string[];
  agentSteps: AgentStep[];
  briefingText: string;
}

export interface Approval {
  id: string;
  planId: string;
  approvedRevision: number;
  coordinatorId: string;
  approvedAt: string;
  idempotencyKey: string;
  supersedesApprovalId?: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: string;
  entityId: string;
  operationRevision: number;
  before?: unknown;
  after?: unknown;
  evidenceIds: string[];
  explanation: string;
  prevHash?: string;
  entryHash?: string;
}

export interface WeatherContext {
  available: boolean;
  source: "open-meteo" | "unavailable";
  fetchedAt: string;
  providerTime?: string;
  temperatureC?: number;
  precipitationMm?: number;
  windSpeedKmh?: number;
  weatherCode?: number;
  summary: string;
  disclaimer: string;
}

export interface OperationWorkspace {
  operation: Operation;
  nodes: NetworkNode[];
  edges: RoadEdge[];
  suppliers: Supplier[];
  supplyLots: SupplyLot[];
  requests: SupplyRequest[];
  vehicles: Vehicle[];
  evidence: Evidence[];
  plans: Plan[];
  missions: Mission[];
  reservations: Reservation[];
  dispatchedLedger: DispatchedLedgerEntry[];
  approvals: Approval[];
  auditLog: AuditEntry[];
  activePlanId: string | null;
}
