import type { CaseInput, ResolvedCase, CapabilityTag, DegradationTier, RankedCandidate, RoutingRecommendation, LatLng } from "@triaggent/shared";

export interface CriteriaPack<TCase = unknown> {
  readonly specialty: string;
  readonly version: string;
  validate(input: unknown): TCase;
  requiredCapabilities(caseInput: TCase): CapabilityTag[];
  score(caseInput: TCase, candidate: CandidateContext): number;
  reasoning(caseInput: TCase, candidate: CandidateContext): string;
  enrichReasoning?(caseInput: TCase, candidates: CandidateContext[]): Promise<Record<string, string>>;
}

export interface CandidateContext {
  hospitalId: string;
  name: string;
  location: LatLng;
  city?: string;
  state?: string;
  capabilities: CapabilityTag[];
  distanceMiles: number;
}

export interface CapabilityQuery {
  center: LatLng;
  radiusMiles: number;
  requiredTags: CapabilityTag[];
}

export interface CapabilityRegistry {
  findWithinRadius(q: CapabilityQuery): Promise<CandidateContext[]>;
}

export interface AirBreakdown {
  distanceNm: number;
  cruiseMinutes: number;
  activationMin: number;
  groundToLaunchMin: number;
  landingMin: number;
  handoffMin: number;
  cruiseKnots: number;
}

export interface TransportEstimate {
  groundMinutes: number | null;
  airMinutes: number | null;
  recommendedMode: "ground" | "air";
  timeSavedMinutes: number;
  // Optional extras so the UI can render the calculation breakdown without
  // pulling @triaggent/transport directly (which would make the dep graph
  // circular — transport already depends on routing-engine for types).
  groundMiles?: number | null;
  airBreakdown?: AirBreakdown;
  // Which routing provider produced the ground leg. "OSRM" for a real
  // OSRM response; "Haversine" when OSRM is down/unconfigured and the
  // caller fell back to a great-circle estimate.
  routingSource?: "AWS Location" | "OSRM" | "Haversine";
  // Air feasibility gates — spec §4 "reason air is not recommended". Already
  // computed inside dualModeTransport; surfaced here so the engine can
  // echo them into TransportBreakdown without re-running weather / HEMS
  // checks client-side.
  weatherGated?: boolean;
  coverageGated?: boolean;
}

export interface TransportCalculator {
  estimate(from: LatLng, to: LatLng): Promise<TransportEstimate>;
}

export interface CapacitySignal {
  hospitalId: string;
  available: boolean | "unknown";
  confidence: number;
  source: "cache" | "tinyfish" | "retell" | "stale";
  observedAt: string;
}

export interface CapacityProvider {
  getSignal(hospitalId: string): Promise<CapacitySignal>;
}

export interface RoutingEngine {
  rank(input: ResolvedCase): Promise<RoutingRecommendation>;
  nearest(patientLocation: LatLng, caseId: string): Promise<RoutingRecommendation>;
  fallback(reason: string, caseId: string): Promise<RoutingRecommendation>;
  fallbackTier(reason: string): DegradationTier;
}

export type { CaseInput, ResolvedCase, CapabilityTag, DegradationTier, RankedCandidate, RoutingRecommendation, LatLng };
export { createRoutingEngine } from "./engine.js";
export { assignDegradationTier, fallbackReasonFromString, type DegradationReason } from "./degradation-tier.js";
