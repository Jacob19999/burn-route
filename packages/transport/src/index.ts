import type { TransportCalculator, TransportEstimate } from "@burnroute/routing-engine";

// OSRM ground + HEMS air implementation lands in Hour 6-9.
export function dualModeTransport(): TransportCalculator {
  return {
    async estimate(): Promise<TransportEstimate> {
      return { groundMinutes: null, airMinutes: null, recommendedMode: "ground", timeSavedMinutes: 0 };
    },
  };
}

export type { TransportCalculator, TransportEstimate };
