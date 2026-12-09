import { readJsonBody, RequestBodyError } from "@/lib/http/json-body";
import { NextResponse } from "next/server";
import { runApprovalOrchestrator } from "@/lib/agents/orchestrator";
import { PlanningLimitError } from "@/lib/domain/planning";
import { workspaceSchema } from "@/lib/domain/workspace-schema";
import { approvePlanSchema } from "@/lib/domain/validation";
import { DomainError } from "@/lib/domain/workspace-engine";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: planId } = await context.params;
    const parsedBody = approvePlanSchema.extend({ workspace: workspaceSchema }).safeParse(await readJsonBody(request, 1_000_000));
    if (!parsedBody.success) {
      return NextResponse.json({ error: "Valid workspace payload is required." }, { status: 400 });
    }
    const body = parsedBody.data;

    const result = runApprovalOrchestrator(body.workspace, {
      planId,
      basedOnRevision: body.basedOnRevision,
      coordinatorId: body.coordinatorId,
      idempotencyKey: body.idempotencyKey,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof RequestBodyError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof PlanningLimitError) return NextResponse.json({ error: err.message }, { status: 422 });
    if (err instanceof DomainError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: "Plan approval failed" },
      { status: 400 }
    );
  }
}
