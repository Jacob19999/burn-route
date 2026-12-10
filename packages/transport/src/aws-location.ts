import type { LatLng } from "@triaggent/shared";

export interface AwsLocationRoute {
  durationSec: number;
  distanceMeters: number;
}

interface AwsLocationResponse {
  Routes?: Array<{
    Summary?: {
      Distance?: number;
      Duration?: number;
    };
    Legs?: Array<{
      VehicleLegDetails?: {
        Summary?: {
          Overview?: {
            Distance?: number;
            Duration?: number;
          };
        };
      };
    }>;
  }>;
}

/**
 * Queries Amazon Location Service Routes v2 (`geo-routes:CalculateRoutes`)
 * for driving duration and distance across all 50 US states.
 */
export async function awsLocationRoute(
  apiKey: string,
  region: string,
  from: LatLng,
  to: LatLng,
  { signal }: { signal?: AbortSignal } = {},
): Promise<AwsLocationRoute | null> {
  const url = `https://routes.geo.${region}.amazonaws.com/v2/routes?key=${encodeURIComponent(apiKey)}`;
  const effectiveSignal = signal ?? AbortSignal.timeout(4500);

  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      Origin: [from.lng, from.lat],
      Destination: [to.lng, to.lat],
      TravelMode: "Car",
    }),
    signal: effectiveSignal,
  });

  if (!res.ok) return null;
  const data = (await res.json()) as AwsLocationResponse;
  const route = data.Routes?.[0];
  if (!route) return null;

  const summary = route.Summary;
  const legOverview = route.Legs?.[0]?.VehicleLegDetails?.Summary?.Overview;
  const durationSec = summary?.Duration ?? legOverview?.Duration;
  const distanceMeters = summary?.Distance ?? legOverview?.Distance;

  if (typeof durationSec !== "number" || typeof distanceMeters !== "number") {
    return null;
  }

  return { durationSec, distanceMeters };
}
