import { comparePlans, evaluateDisruptionImpact, type PlanComparison } from "../domain/impact";
import type { OperationWorkspace, Plan } from "../domain/models";
import { approvePlan, proposePlan } from "../domain/workspace-engine";

export interface OrchestratedPlanResult {
  workspace: OperationWorkspace;
  plan: Plan;
  comparison: PlanComparison;
  affectedByCurrentState: ReturnType<typeof evaluateDisruptionImpact>;
}

/**
 * Coordinates the multi-agent planning pipeline:
 * Risk -> Supply -> Route -> Allocation -> Impact Comparison -> Briefing.
 */
export function runPlanningOrchestrator(
  workspace: OperationWorkspace,
  actor = "coordinator"
): OrchestratedPlanResult {
  const previousPlan = workspace.activePlanId
    ? workspace.plans.find((p) => p.id === workspace.activePlanId) ?? null
    : null;

  const affectedByCurrentState = evaluateDisruptionImpact(workspace);
  const { workspace: nextWs, plan } = proposePlan(workspace, actor);
  const comparison = comparePlans(previousPlan, plan, nextWs);

  return {
    workspace: nextWs,
    plan,
    comparison,
    affectedByCurrentState,
  };
}

export function runApprovalOrchestrator(
  workspace: OperationWorkspace,
  params: {
    planId: string;
    basedOnRevision: number;
    coordinatorId: string;
    idempotencyKey: string;
  }
) {
  return approvePlan(workspace, params);
}
