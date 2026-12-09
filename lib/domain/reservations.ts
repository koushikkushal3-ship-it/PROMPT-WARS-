import type { Mission, Reservation, SupplyLot } from "./models";

/**
 * Active reservations lock warehouse stock for approved/ready missions.
 * Dispatched stock is recorded in dispatchedLedger and already deducted from usableQuantity
 * upon dispatch, so we do NOT subtract dispatched reservations twice.
 */
export function getActiveReservedQuantity(
  lotId: string,
  reservations: Reservation[],
  excludePlanId?: string
): number {
  let total = 0;
  for (const res of reservations) {
    if (res.supplyLotId !== lotId) continue;
    if (res.status !== "active") continue;
    if (excludePlanId && res.planId === excludePlanId) continue;
    total += res.quantity;
  }
  return total;
}

export function getAvailableLotQuantity(
  lot: SupplyLot,
  reservations: Reservation[],
  excludePlanId?: string
): number {
  if (lot.status !== "confirmed") return 0;
  const reserved = getActiveReservedQuantity(lot.id, reservations, excludePlanId);
  return Math.max(0, lot.usableQuantity - reserved);
}

export interface StockConflict {
  lotId: string;
  itemType: string;
  usableQuantity: number;
  activeReserved: number;
  shortfall: number;
  affectedMissionIds: string[];
}

/**
 * Detects if a stock correction reduced usableQuantity below active reservations.
 * Never silently accepts negative available stock.
 */
export function detectStockConflicts(
  supplyLots: SupplyLot[],
  reservations: Reservation[]
): StockConflict[] {
  const conflicts: StockConflict[] = [];

  for (const lot of supplyLots) {
    const activeForLot = reservations.filter(
      (r) => r.supplyLotId === lot.id && r.status === "active"
    );
    const activeReserved = activeForLot.reduce((sum, r) => sum + r.quantity, 0);
    if (activeReserved > lot.usableQuantity) {
      conflicts.push({
        lotId: lot.id,
        itemType: lot.itemType,
        usableQuantity: lot.usableQuantity,
        activeReserved,
        shortfall: activeReserved - lot.usableQuantity,
        affectedMissionIds: activeForLot.map((r) => r.missionId),
      });
    }
  }

  return conflicts;
}

/**
 * Computes how much of a request is already covered by active (non-superseded, non-exception,
 * non-delivered) missions so replanning does not double-allocate in-transit or retained commitments.
 */
export function getRetainedCommittedQuantity(
  requestId: string,
  missions: Mission[],
  planIdBeingSuperseded?: string
): number {
  let total = 0;
  for (const m of missions) {
    if (m.requestId !== requestId) continue;
    if (m.status === "dispatched" || m.status === "arrived") {
      total += m.quantity;
      continue;
    }
    if (
      (m.status === "approved" || m.status === "ready") &&
      m.planId !== planIdBeingSuperseded
    ) {
      total += m.quantity;
    }
  }
  return total;
}
