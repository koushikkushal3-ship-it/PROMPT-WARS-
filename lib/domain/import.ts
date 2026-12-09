import { LIMITS } from "./constants";
import { assertNoPrototypePollution, importPayloadSchema } from "./validation";
import { addSupplyRequest, updateRoadStatus } from "./workspace-engine";
import type { OperationWorkspace } from "./models";

/** Stage every mutation in memory. The caller persists only the completed batch. */
export function applyWorkspaceImport(workspace: OperationWorkspace, text: string): OperationWorkspace {
  if (new TextEncoder().encode(text).byteLength > LIMITS.MAX_IMPORT_BYTES) {
    throw new Error("Import exceeds the allowed byte size.");
  }
  const batch = importPayloadSchema.parse(assertNoPrototypePollution(text));
  let next = workspace;
  for (const request of batch.requests ?? []) {
    next = addSupplyRequest(next, { ...request, actor: "coordinator" }).workspace;
  }
  for (const road of batch.roadUpdates ?? []) {
    next = updateRoadStatus(next, { ...road, sourceLabel: "Coordinator JSON import", actor: "coordinator" }).workspace;
  }
  return next;
}
