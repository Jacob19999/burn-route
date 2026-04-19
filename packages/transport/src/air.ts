import type { LatLng } from "@triaggent/shared";

// HEMS air-transport model per O1 demo spec:
//   total = flight segment (distance / 135 KTAS) + 37 min fixed penalty
// The penalty covers everything that isn't wheels-up time: dispatch,
// crew transit to launch, landing approach, and receiving-facility handoff.
export const HEMS_CRUISE_KNOTS = 135;              // average KTAS
export const HEMS_ACTIVATION_MIN = 15;             // dispatch / spin-up
export const HEMS_GROUND_TO_LAUNCH_MIN = 8;        // crew transit to launch site
export const HEMS_LANDING_MIN = 6;                 // landing to receiving facility
export const HEMS_HANDOFF_MIN = 8;                 // handoff at facility
export const HEMS_PENALTY_MIN =
  HEMS_ACTIVATION_MIN +
  HEMS_GROUND_TO_LAUNCH_MIN +
  HEMS_LANDING_MIN +
  HEMS_HANDOFF_MIN; // 37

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
  const totalMinutes = cruiseMinutes + HEMS_PENALTY_MIN;
  return { distanceNm, cruiseMinutes, totalMinutes };
}
