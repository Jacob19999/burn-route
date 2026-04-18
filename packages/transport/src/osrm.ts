import type { LatLng } from "@triaggent/shared";

export interface OsrmRoute {
  durationSec: number;
  distanceMeters: number;
}

interface OsrmResponse {
  code: string;
  routes: Array<{ duration: number; distance: number }>;
}

// OSRM /route/v1/driving — default is car profile, duration in seconds, distance in meters.
// Docs: https://project-osrm.org/docs/v5.24.0/api/#route-service
export async function osrmRoute(
  baseUrl: string,
  from: LatLng,
  to: LatLng,
  { signal }: { signal?: AbortSignal } = {},
): Promise<OsrmRoute | null> {
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const url = `${baseUrl.replace(/\/$/, "")}/route/v1/driving/${coords}?overview=false&alternatives=false&steps=false`;
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const data = (await res.json()) as OsrmResponse;
  if (data.code !== "Ok" || !data.routes?.length) return null;
  const r = data.routes[0];
  if (!r) return null;
  return { durationSec: r.duration, distanceMeters: r.distance };
}
