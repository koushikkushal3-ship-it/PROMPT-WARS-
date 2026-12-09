import { NextResponse } from "next/server";
import { runApprovalOrchestrator } from "@/lib/agents/orchestrator";
import type { OperationWorkspace } from "@/lib/domain/models";
import { approvePlanSchema } from "@/lib/domain/validation";
import { DomainError } from "@/lib/domain/workspace-engine";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: planId } = await context.params;
    const body = (await request.json()) as {
      workspace?: OperationWorkspace;
      basedOnRevision?: number;
      coordinatorId?: string;
      idempotencyKey?: string;
    };

    if (!body?.workspace?.operation || !Array.isArray(body.workspace.plans)) {
      return NextResponse.json(
        { error: "Valid workspace payload is required." },
        { status: 400 }
      );
    }

    const parsed = approvePlanSchema.safeParse({
      basedOnRevision: body.basedOnRevision,
      coordinatorId: body.coordinatorId,
      idempotencyKey: body.idempotencyKey,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid approval payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = runApprovalOrchestrator(body.workspace, {
      planId,
      basedOnRevision: parsed.data.basedOnRevision,
      coordinatorId: parsed.data.coordinatorId,
      idempotencyKey: parsed.data.idempotencyKey,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof DomainError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Plan approval failed" },
      { status: 400 }
    );
  }
}
