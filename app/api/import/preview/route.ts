import { LIMITS } from "@/lib/domain/constants";
import { readJsonBody, RequestBodyError } from "@/lib/http/json-body";
import { NextResponse } from "next/server";
import {
  checkJsonStructure,
  importPayloadSchema,
} from "@/lib/domain/validation";

export async function POST(request: Request) {
  try {
    const raw = await readJsonBody(request, LIMITS.MAX_IMPORT_BYTES);
    const parsedJson = checkJsonStructure(raw);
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
    if (err instanceof RequestBodyError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Invalid JSON import payload",
      },
      { status: 400 }
    );
  }
}
