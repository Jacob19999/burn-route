import type { LatLng } from "@triaggent/shared";

// HEMS air-transport constants. Conservative values for light twin helicopters
// (Airbus H135, Bell 429, Bell 407GXi) typical of US HEMS fleets.
export const HEMS_CRUISE_KNOTS = 135;          // true airspeed cruise
export const HEMS_ACTIVATION_MIN = 15;          // dispatch + preflight + takeoff
export const HEMS_LANDING_MIN = 5;              // approach + touchdown at pad

const EARTH_RADIUS_NM = 3440.065;

export function haversineNm(from: LatLng, to: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_NM * c;
}

export interface AirLegEstimate {
  distanceNm: number;
  cruiseMinutes: number;
  totalMinutes: number;
}

export function airTime(from: LatLng, to: LatLng): AirLegEstimate {
  const distanceNm = haversineNm(from, to);
  const cruiseMinutes = (distanceNm / HEMS_CRUISE_KNOTS) * 60;
  const totalMinutes = cruiseMinutes + HEMS_ACTIVATION_MIN + HEMS_LANDING_MIN;
  return { distanceNm, cruiseMinutes, totalMinutes };
}
