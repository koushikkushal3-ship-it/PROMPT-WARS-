import { readJsonBody, RequestBodyError } from "@/lib/http/json-body";
import { NextResponse } from "next/server";
import { runPlanningOrchestrator } from "@/lib/agents/orchestrator";
import { PlanningLimitError } from "@/lib/domain/planning";
import { workspaceSchema } from "@/lib/domain/workspace-schema";
import { z } from "zod";
import { DomainError } from "@/lib/domain/workspace-engine";

export async function POST(request: Request) {
  try {
    const parsedBody = z.object({ workspace: workspaceSchema, actor: z.string().trim().max(80).optional() }).safeParse(await readJsonBody(request, 1_000_000));
    if (!parsedBody.success) {
      return NextResponse.json({ error: "Valid workspace payload is required." }, { status: 400 });
    }
    const body = parsedBody.data;

    const result = runPlanningOrchestrator(
      body.workspace,
      typeof body.actor === "string" && body.actor.trim() ? body.actor.trim() : "coordinator"
    );

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof RequestBodyError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof PlanningLimitError) return NextResponse.json({ error: err.message }, { status: 422 });
    if (err instanceof DomainError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: "Plan generation failed" },
      { status: 400 }
    );
  }
}
