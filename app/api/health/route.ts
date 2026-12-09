import { NextResponse } from "next/server";

export async function GET() {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const geminiModel = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";

  return NextResponse.json({
    status: "ok",
    service: "reliefgrid",
    mode: "private_browser_demo",
    storage: "IndexedDB (per-browser isolated synthetic workspace)",
    integrations: {
      weather: {
        provider: "open-meteo",
        status: "configured_public_api",
      },
      gemini: {
        connected: geminiConfigured,
        model: geminiConfigured ? geminiModel : null,
        statusLabel: geminiConfigured
          ? `Gemini (${geminiModel}) connected server-side`
          : "Local rules active; Gemini not connected",
      },
    },
    timestamp: new Date().toISOString(),
  });
}
