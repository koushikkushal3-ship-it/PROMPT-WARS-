import { NextResponse } from "next/server";
import { fetchVijayawadaWeather } from "@/lib/integrations/weather";

export async function GET() {
  const weather = await fetchVijayawadaWeather();
  return NextResponse.json(weather, { status: 200 });
}
