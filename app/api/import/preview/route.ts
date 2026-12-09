import { NextResponse } from "next/server";
import {
  assertNoPrototypePollution,
  importPayloadSchema,
} from "@/lib/domain/validation";

export async function POST(request: Request) {
  try {
    const rawText = await request.text();
    const parsedJson = assertNoPrototypePollution(rawText);
    const validated = importPayloadSchema.safeParse(parsedJson);

    if (!validated.success) {
      return NextResponse.json(
        {
          error: "Import validation failed",
          details: validated.error.flatten(),
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      valid: true,
      requestCount: validated.data.requests?.length ?? 0,
      roadUpdateCount: validated.data.roadUpdates?.length ?? 0,
      preview: validated.data,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Invalid JSON import payload",
      },
      { status: 400 }
    );
  }
}
