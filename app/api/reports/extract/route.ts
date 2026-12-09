import { NextResponse } from "next/server";
import { extractReportSchema } from "@/lib/domain/validation";
import { extractFieldReport } from "@/lib/integrations/gemini";

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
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
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to parse request",
      },
      { status: 400 }
    );
  }
}
