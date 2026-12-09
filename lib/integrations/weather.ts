import { z } from "zod";
import { LIMITS } from "../domain/constants";
import type { WeatherContext } from "../domain/models";

const OPEN_METEO_VIJAYAWADA_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=16.5062&longitude=80.6480&current=temperature_2m,precipitation,weather_code,wind_speed_10m&timezone=Asia%2FKolkata";

const openMeteoResponseSchema = z.object({
  current: z.object({
    time: z.string(),
    temperature_2m: z.number(),
    precipitation: z.number(),
    weather_code: z.number(),
    wind_speed_10m: z.number(),
  }),
});

let cachedWeather: { data: WeatherContext; expiresAtMs: number } | null = null;

function describeWeatherCode(code: number): string {
  if (code === 0) return "Clear sky";
  if (code <= 3) return "Partly cloudy";
  if (code <= 48) return "Fog / mist";
  if (code <= 67) return "Rain / showers";
  if (code <= 77) return "Snow / sleet";
  if (code <= 82) return "Heavy rain showers";
  if (code >= 95) return "Thunderstorm";
  return `WMO code ${code}`;
}

export async function fetchVijayawadaWeather(
  fetcher: typeof fetch = fetch,
  bypassCache = false
): Promise<WeatherContext> {
  const nowMs = Date.now();
  if (!bypassCache && cachedWeather && nowMs < cachedWeather.expiresAtMs) {
    return cachedWeather.data;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIMITS.EXTERNAL_API_TIMEOUT_MS);

  try {
    const res = await fetcher(OPEN_METEO_VIJAYAWADA_URL, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });

    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }

    const raw: unknown = await res.json();
    const parsed = openMeteoResponseSchema.parse(raw);
    const c = parsed.current;

    const context: WeatherContext = {
      available: true,
      source: "open-meteo",
      fetchedAt: new Date(nowMs).toISOString(),
      providerTime: c.time,
      temperatureC: c.temperature_2m,
      precipitationMm: c.precipitation,
      windSpeedKmh: c.wind_speed_10m,
      weatherCode: c.weather_code,
      summary: `${describeWeatherCode(c.weather_code)}, ${c.temperature_2m}°C, precip ${c.precipitation} mm, wind ${c.wind_speed_10m} km/h`,
      disclaimer:
        "Modelled weather context from Open-Meteo (Vijayawada coordinates). Weather alone does not establish bridge passability or flood depth.",
    };

    cachedWeather = {
      data: context,
      expiresAtMs: nowMs + LIMITS.WEATHER_CACHE_TTL_MS,
    };
    return context;
  } catch (err) {
    return {
      available: false,
      source: "unavailable",
      fetchedAt: new Date(nowMs).toISOString(),
      summary: "Live modelled weather unavailable (network or provider timeout).",
      disclaimer: `Weather lookup failed: ${err instanceof Error ? err.message : "unknown error"}. Synthetic exercise conditions remain active.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function clearWeatherCacheForTests(): void {
  cachedWeather = null;
}
