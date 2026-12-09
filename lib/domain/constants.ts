/**
 * Centralized domain constants, unit conversions, and operational policy thresholds.
 * Keeping these in one module avoids inconsistent copies of business rules.
 */

export const ITEM_TYPES = [
  "water_case",
  "food_box",
  "blanket_pack",
  "hygiene_kit",
  "medical_kit",
] as const;

export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_UNITS: Record<ItemType, string> = {
  water_case: "cases",
  food_box: "boxes",
  blanket_pack: "packs",
  hygiene_kit: "kits",
  medical_kit: "kits",
};

export const ITEM_LABELS: Record<ItemType, string> = {
  water_case: "Drinking Water (12L Case)",
  food_box: "Dry Ration Food Box",
  blanket_pack: "Thermal Blanket Pack",
  hygiene_kit: "Family Hygiene Kit",
  medical_kit: "Basic First-Aid Kit",
};

/** Weight in kg per 1 unit of each item type. */
export const ITEM_WEIGHT_KG: Record<ItemType, number> = {
  water_case: 12.5,
  food_box: 10.0,
  blanket_pack: 6.0,
  hygiene_kit: 4.5,
  medical_kit: 5.0,
};

export const PRIORITY_LEVELS = ["critical", "high", "medium", "low"] as const;
export type PriorityLevel = (typeof PRIORITY_LEVELS)[number];

/** Deterministic ordering rank (lower number = higher priority). */
export const PRIORITY_RANK: Record<PriorityLevel, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const VEHICLE_TYPES = ["heavy_truck", "van", "pickup_4x4", "boat"] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

/** Default loading & unloading handling time in minutes per mission. */
export const DEFAULT_HANDLING_MINUTES = 25;

/** Evidence older than this threshold (in minutes relative to scenarioTime) is flagged stale. */
export const EVIDENCE_STALE_MINUTES = 180;

/** Vehicle position older than this threshold (in minutes) is flagged stale. */
export const VEHICLE_POSITION_STALE_MINUTES = 120;

/** Generated plans expire after this many minutes unless approved. */
export const PLAN_EXPIRY_MINUTES = 60;

/** Security & efficiency bounds for requests and imports. */
export const LIMITS = {
  MAX_QUANTITY: 100_000,
  MAX_CAPACITY_KG: 50_000,
  MAX_REPORT_TEXT_LENGTH: 2_000,
  MAX_IMPORT_BYTES: 512_000,
  MAX_IMPORT_RECORDS: 200,
  MAX_AUDIT_DISPLAY: 250,
  WEATHER_CACHE_TTL_MS: 5 * 60 * 1000,
  EXTERNAL_API_TIMEOUT_MS: 6_000,
} as const;

export type StaleEdgePolicy = "exclude_unverified" | "allow_with_warning";

export const DEFAULT_STALE_EDGE_POLICY: StaleEdgePolicy = "exclude_unverified";
