import { readJsonBody, RequestBodyError } from "@/lib/http/json-body";
import { NextResponse } from "next/server";
import { extractReportSchema } from "@/lib/domain/validation";
import { extractFieldReport } from "@/lib/integrations/gemini";

export async function POST(request: Request) {
  try {
    const body: unknown = await readJsonBody(request, 16_384);
    const parsed = extractReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid report extraction payload",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const result = await extractFieldReport({
      rawMessage: parsed.data.rawMessage,
      observedAt: parsed.data.observedAt,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof RequestBodyError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to parse request",
      },
      { status: 400 }
    );
  }
}
