import { z } from "zod";
import {
  ITEM_TYPES,
  LIMITS,
  PRIORITY_LEVELS,
  VEHICLE_TYPES,
} from "./constants";

const safeIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/, "ID must contain only alphanumeric, underscore, or hyphen characters");

const isoTimestampSchema = z
  .string()
  .trim()
  .datetime({ offset: true, message: "Invalid ISO timestamp" });

const positiveFiniteQty = z
  .number()
  .finite()
  .int()
  .positive()
  .max(LIMITS.MAX_QUANTITY);

const nonNegativeFiniteQty = z
  .number()
  .finite()
  .min(0)
  .max(LIMITS.MAX_QUANTITY);

export const createRequestSchema = z.object({
  destinationNodeId: safeIdSchema,
  itemType: z.enum(ITEM_TYPES),
  requestedQuantity: positiveFiniteQty,
  priority: z.enum(PRIORITY_LEVELS),
  neededBy: isoTimestampSchema,
  sourceLabel: z.string().trim().min(1).max(120),
  observedAt: isoTimestampSchema,
  details: z.string().trim().min(1).max(500),
});

export const updateRequestSchema = z.object({
  requestedQuantity: positiveFiniteQty.optional(),
  priority: z.enum(PRIORITY_LEVELS).optional(),
  neededBy: isoTimestampSchema.optional(),
  status: z.enum(["open", "partially_fulfilled", "fulfilled", "cancelled"]).optional(),
});

export const updateSupplyLotSchema = z.object({
  usableQuantity: nonNegativeFiniteQty.int().optional(),
  status: z.enum(["confirmed", "awaiting_confirmation", "depleted", "expired"]).optional(),
  confirmedAt: isoTimestampSchema.optional(),
  sourceLabel: z.string().trim().min(1).max(120).optional(),
});

export const updateVehicleSchema = z.object({
  currentNodeId: safeIdSchema.optional(),
  capacityKg: z.number().finite().positive().max(LIMITS.MAX_CAPACITY_KG).optional(),
  status: z.enum(["available", "assigned", "en_route", "unavailable"]).optional(),
  positionObservedAt: isoTimestampSchema.optional(),
  positionSource: z.string().trim().min(1).max(120).optional(),
});

export const updateRoadSchema = z.object({
  status: z.enum(["open", "closed", "restricted", "conflicting", "unknown"]),
  sourceLabel: z.string().trim().min(1).max(120),
  observedAt: isoTimestampSchema,
  details: z.string().trim().min(1).max(500),
});

export const fieldReportInputSchema = z.object({
  entityType: z.enum(["road", "supply_lot", "request", "vehicle", "general"]),
  entityId: safeIdSchema,
  sourceType: z.enum([
    "warehouse_operator",
    "field_reporter",
    "driver",
    "coordinator",
  ]),
  sourceLabel: z.string().trim().min(1).max(120),
  observedAt: isoTimestampSchema,
  status: z.enum(["unverified", "confirmed", "conflicting", "expired"]),
  details: z.string().trim().min(1).max(LIMITS.MAX_REPORT_TEXT_LENGTH),
  suggestedRoadStatus: z
    .enum(["open", "closed", "restricted", "conflicting", "unknown"])
    .optional(),
  suggestedQuantity: nonNegativeFiniteQty.optional(),
  isDuplicateOfRequestId: safeIdSchema.optional(),
});

export const extractReportSchema = z.object({
  rawMessage: z.string().trim().min(3).max(LIMITS.MAX_REPORT_TEXT_LENGTH),
  sourceLabel: z.string().trim().min(1).max(120).default("Field intake"),
  observedAt: isoTimestampSchema.optional(),
});

export const approvePlanSchema = z.object({
  basedOnRevision: z.number().int().nonnegative(),
  coordinatorId: z.string().trim().min(1).max(80),
  idempotencyKey: z.string().trim().min(6).max(120),
});

export const missionTransitionSchema = z.object({
  targetStatus: z.enum(["ready", "dispatched", "arrived", "exception"]),
  actor: z.string().trim().min(1).max(80),
  exceptionReason: z.string().trim().max(300).optional(),
});

export const missionReceiptSchema = z.object({
  actualReceivedQuantity: nonNegativeFiniteQty.int(),
  actor: z.string().trim().min(1).max(80),
  exceptionReason: z.string().trim().max(300).optional(),
});

/**
 * Explicit whitelist schema for JSON workspace import.
 * Rejects prototype pollution keys (__proto__, constructor, prototype) and oversized payloads.
 */
export const importPayloadSchema = z.object({
  requests: z.array(createRequestSchema).max(LIMITS.MAX_IMPORT_RECORDS).optional(),
  roadUpdates: z
    .array(
      z.object({
        roadId: safeIdSchema,
        status: z.enum(["open", "closed", "restricted", "conflicting", "unknown"]),
        observedAt: isoTimestampSchema,
        details: z.string().trim().min(1).max(500),
      })
    )
    .max(LIMITS.MAX_IMPORT_RECORDS)
    .optional(),
}).strict().refine(value => Boolean(value.requests?.length || value.roadUpdates?.length), "Include at least one request or road update.");

export function assertNoPrototypePollution(rawJson: string): unknown {
  if (rawJson.length > LIMITS.MAX_IMPORT_BYTES) {
    throw new Error(`Import payload exceeds maximum allowed size of ${LIMITS.MAX_IMPORT_BYTES} bytes.`);
  }
  const parsed: unknown = JSON.parse(rawJson);
  return checkJsonStructure(parsed);
}

export function checkJsonStructure(parsed: unknown): unknown {
  const forbiddenKeys = new Set(["__proto__", "constructor", "prototype"]);

  function scan(value: unknown, depth: number): void {
    if (depth > 10) {
      throw new Error("Import payload nesting depth exceeds limit.");
    }
    if (Array.isArray(value)) {
      for (const item of value) scan(item, depth + 1);
      return;
    }
    if (value && typeof value === "object") {
      for (const key of Object.keys(value)) {
        if (forbiddenKeys.has(key)) {
          throw new Error(`Forbidden key "${key}" detected in import payload.`);
        }
        scan((value as Record<string, unknown>)[key], depth + 1);
      }
    }
  }

  scan(parsed, 0);
  return parsed;
}

export function isValidVehicleType(val: string): val is (typeof VEHICLE_TYPES)[number] {
  return (VEHICLE_TYPES as readonly string[]).includes(val);
}
