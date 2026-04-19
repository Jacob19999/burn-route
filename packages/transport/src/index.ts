import type { TransportCalculator, TransportEstimate } from "@triaggent/routing-engine";
import type { LatLng } from "@triaggent/shared";
import { osrmRoute } from "./osrm.js";
import {
  airTime,
  HEMS_ACTIVATION_MIN,
  HEMS_GROUND_TO_LAUNCH_MIN,
  HEMS_LANDING_MIN,
  HEMS_HANDOFF_MIN,
  HEMS_CRUISE_KNOTS,
} from "./air.js";
import { nearestMetar, meetsHemsMinimums, type MetarSnapshot } from "./noaa.js";
import { coveringBase } from "./hems.js";

const METERS_PER_MILE = 1609.344;

export interface DualModeConfig {
  osrmBaseUrl?: string;
  // Minimum minutes saved before preferring air over ground.
  airPreferenceThresholdMinutes?: number;
  // If true, skip weather gating (e.g. for preview or deterministic tests).
  skipWeather?: boolean;
}

export interface ExtendedTransportEstimate extends TransportEstimate {
  weatherGated: boolean;
  coverageGated: boolean;
  metar: MetarSnapshot | null;
  rationale: string;
}

export function dualModeTransport(config: DualModeConfig = {}): TransportCalculator {
  const osrmBaseUrl = config.osrmBaseUrl ?? process.env.OSRM_BASE_URL;
  const airPreferenceThresholdMinutes = config.airPreferenceThresholdMinutes ?? 20;

  return {
    async estimate(from: LatLng, to: LatLng): Promise<TransportEstimate> {
      // Ground via OSRM (null if OSRM unavailable — signals D-tier fallback upstream)
      let groundMinutes: number | null = null;
      let groundMiles: number | null = null;
      let routingSource: "OSRM" | "Haversine" | undefined;
      if (osrmBaseUrl) {
        try {
          const ground = await osrmRoute(osrmBaseUrl, from, to);
          if (ground) {
            groundMinutes = Math.round(ground.durationSec / 60);
            groundMiles = Math.round((ground.distanceMeters / METERS_PER_MILE) * 10) / 10;
            routingSource = "OSRM";
          }
        } catch {
          // Network error on OSRM — treat as unavailable rather than fail the rank.
        }
      }

      // Air via HEMS model (haversine × cruise speed + activation/landing overhead)
      const air = airTime(from, to);
      const rawAirMinutes = Math.round(air.totalMinutes);

      // Coverage gate: HEMS base must reach the scene.
      const base = coveringBase(from);
      const coverageGated = base === null;

      // Weather gate (skip in dev).
      let weatherGated = false;
      let metar: MetarSnapshot | null = null;
      if (!config.skipWeather) {
        metar = await nearestMetar(from.lat, from.lng).catch(() => null);
        weatherGated = !meetsHemsMinimums(metar);
      }

      const airAvailable = !coverageGated && !weatherGated;
      const airMinutes: number | null = airAvailable ? rawAirMinutes : null;

      // Mode selection:
      //   air when ground is unreachable but air is available (island/water-crossing case);
      //   air when it saves at least airPreferenceThresholdMinutes vs ground;
      //   ground otherwise.
      const recommendedMode: "ground" | "air" =
        airMinutes !== null &&
        (groundMinutes === null || groundMinutes - airMinutes >= airPreferenceThresholdMinutes)
          ? "air"
          : "ground";

      const selected = recommendedMode === "air" ? airMinutes : groundMinutes;
      const alternate = recommendedMode === "air" ? groundMinutes : airMinutes;
      const timeSavedMinutes =
        selected !== null && alternate !== null ? Math.max(0, alternate - selected) : 0;

      return {
        groundMinutes,
        airMinutes,
        recommendedMode,
        timeSavedMinutes,
        groundMiles,
        routingSource,
        weatherGated,
        coverageGated,
        airBreakdown: {
          distanceNm: Math.round(air.distanceNm * 10) / 10,
          cruiseMinutes: Math.round(air.cruiseMinutes),
          activationMin: HEMS_ACTIVATION_MIN,
          groundToLaunchMin: HEMS_GROUND_TO_LAUNCH_MIN,
          landingMin: HEMS_LANDING_MIN,
          handoffMin: HEMS_HANDOFF_MIN,
          cruiseKnots: HEMS_CRUISE_KNOTS,
        },
      };
    },
  };
}

export async function detailedEstimate(
  from: LatLng,
  to: LatLng,
  config: DualModeConfig = {},
): Promise<ExtendedTransportEstimate> {
  const osrmBaseUrl = config.osrmBaseUrl ?? process.env.OSRM_BASE_URL;
  let groundMinutes: number | null = null;
  if (osrmBaseUrl) {
    const ground = await osrmRoute(osrmBaseUrl, from, to).catch(() => null);
    if (ground) groundMinutes = Math.round(ground.durationSec / 60);
  }

  const air = airTime(from, to);
  const rawAirMinutes = Math.round(air.totalMinutes);
  const base = coveringBase(from);
  const coverageGated = base === null;

  let metar: MetarSnapshot | null = null;
  let weatherGated = false;
  if (!config.skipWeather) {
    metar = await nearestMetar(from.lat, from.lng).catch(() => null);
    weatherGated = !meetsHemsMinimums(metar);
  }

  const airAvailable = !coverageGated && !weatherGated;
  const airMinutes = airAvailable ? rawAirMinutes : null;

  const recommendedMode: "ground" | "air" =
    airMinutes !== null &&
    (groundMinutes === null ||
      groundMinutes - airMinutes >= (config.airPreferenceThresholdMinutes ?? 20))
      ? "air"
      : "ground";

  const selected = recommendedMode === "air" ? airMinutes : groundMinutes;
  const alternate = recommendedMode === "air" ? groundMinutes : airMinutes;
  const timeSavedMinutes =
    selected !== null && alternate !== null ? Math.max(0, alternate - selected) : 0;

  const rationaleParts: string[] = [];
  if (groundMinutes === null && recommendedMode === "air") {
    rationaleParts.push("ground route unreachable (likely water crossing) — air selected");
  } else if (groundMinutes === null) {
    rationaleParts.push("ground routing unavailable (OSRM not reachable)");
  }
  if (coverageGated) rationaleParts.push(`no HEMS base within range of ${from.lat.toFixed(2)},${from.lng.toFixed(2)}`);
  if (weatherGated && metar) rationaleParts.push(`weather below HEMS VFR mins at ${metar.station ?? "nearest station"}`);

  return {
    groundMinutes,
    airMinutes,
    recommendedMode,
    timeSavedMinutes,
    weatherGated,
    coverageGated,
    metar,
    rationale: rationaleParts.join("; "),
  };
}

export type { TransportCalculator, TransportEstimate };
export { osrmRoute } from "./osrm.js";
export {
  airTime,
  haversineNm,
  HEMS_CRUISE_KNOTS,
  HEMS_ACTIVATION_MIN,
  HEMS_GROUND_TO_LAUNCH_MIN,
  HEMS_LANDING_MIN,
  HEMS_HANDOFF_MIN,
  HEMS_PENALTY_MIN,
} from "./air.js";
export { nearestMetar, meetsHemsMinimums, type MetarSnapshot } from "./noaa.js";
export { coveringBase, HEMS_BASES, type HemsBase } from "./hems.js";
