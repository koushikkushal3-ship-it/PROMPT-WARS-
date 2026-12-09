import type { AuditEntry } from "./models";

/**
 * Computes a lightweight deterministic FNV-1a 64-bit hex digest for local
 * accidental-change detection in the audit trail.
 * Note: This is NOT a cryptographic blockchain or tamper-proof guarantee against
 * a server administrator.
 */
function computeLocalDigest(payload: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0")
  );
}

export function createAuditEntry(
  existingLog: AuditEntry[],
  params: {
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
  }
): AuditEntry {
  const prevHash =
    existingLog.length > 0
      ? existingLog[existingLog.length - 1].entryHash ?? "genesis"
      : "genesis";

  const canonical = JSON.stringify({
    prevHash,
    id: params.id,
    at: params.at,
    actor: params.actor,
    action: params.action,
    entityId: params.entityId,
    operationRevision: params.operationRevision,
    explanation: params.explanation,
  });

  return {
    ...params,
    prevHash,
    entryHash: computeLocalDigest(canonical),
  };
}
