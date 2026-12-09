import { NextResponse } from "next/server";
import { runPlanningOrchestrator } from "@/lib/agents/orchestrator";
import type { OperationWorkspace } from "@/lib/domain/models";
import { DomainError } from "@/lib/domain/workspace-engine";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      workspace?: OperationWorkspace;
      actor?: string;
    };

    if (!body?.workspace?.operation || !Array.isArray(body.workspace.requests)) {
      return NextResponse.json(
        { error: "Valid workspace payload is required." },
        { status: 400 }
      );
    }

    const result = runPlanningOrchestrator(
      body.workspace,
      typeof body.actor === "string" && body.actor.trim() ? body.actor.trim() : "coordinator"
    );

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof DomainError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Plan generation failed" },
      { status: 400 }
    );
  }
}
