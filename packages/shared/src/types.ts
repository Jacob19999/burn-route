import { z } from "zod";
import { LocationInputSchema } from "./geocode.js";

export const LatLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type LatLng = z.infer<typeof LatLngSchema>;

export const CapabilityTagSchema = z.enum([
  "aba_verified_burn",
  "pediatric_burn",
  "level_1_trauma",
  "level_2_trauma",
  "pediatric_trauma_l1",
  "pediatric_trauma_l2",
  "comprehensive_stroke",
  "primary_stroke",
  "stemi_receiving",
  "hems_landing_zone",
]);
export type CapabilityTag = z.infer<typeof CapabilityTagSchema>;

// Case input accepts any of the EMT-friendly location formats (ZIP/city/address/latlng).
// The rank handler resolves to lat/lng before invoking the routing engine.
export const CaseInputSchema = z.object({
  patientLocation: LocationInputSchema,
  ageYears: z.number().int().nonnegative(),
  weightKg: z.number().positive().optional(),
  tbsaPercent: z.number().min(0).max(100),
  mechanism: z.enum(["flame", "scald", "chemical", "electrical", "contact", "inhalation", "other"]),
  inhalationInjury: z.boolean().default(false),
  comorbidities: z.array(z.string()).default([]),
  notes: z.string().max(2000).optional(),
  // Mass-casualty support: how many patients need placement under this
  // clinical profile. Default 1 for the common case.
  patientCount: z.number().int().positive().max(50).default(1),
});
export type CaseInput = z.infer<typeof CaseInputSchema>;

// Resolved case — lat/lng guaranteed. Used internally by the routing engine.
export interface ResolvedCase extends Omit<CaseInput, "patientLocation"> {
  patientLocation: LatLng;
  caseId: string;
}

export type DegradationTier = "A" | "B" | "C" | "D";

export interface TransportBreakdown {
  // Ground (OSRM) — null when OSRM is unavailable or the route is unreachable.
  groundMinutes: number | null;
  groundMiles: number | null;
  // Air (HEMS model) — null when coverage- or weather-gated.
  airMinutes: number | null;
  airDistanceNm: number | null;
  airCruiseMinutes: number | null;
  // Fixed HEMS penalties — echoed so the UI can render the breakdown without
  // re-hardcoding the constants out of @triaggent/transport.
  activationMin: number;
  groundToLaunchMin: number;
  landingMin: number;
  handoffMin: number;
  cruiseKnots: number;
}

export interface RankedCandidate {
  hospitalId: string;
  name: string;
  location: LatLng;
  city?: string;
  state?: string;
  capabilityScore: number;
  capacityConfidence: number;
  transportMinutes: number;
  transportMode: "ground" | "air";
  reasoning: string;
  // Optional — populated by the full ranker path (Tier A/B). Tier-C location-
  // only and Tier-D edge-cached payloads omit this; the UI falls back to
  // transportMinutes + transportMode when absent.
  transportBreakdown?: TransportBreakdown;
}

export interface RoutingRecommendation {
  tier: DegradationTier;
  candidates: RankedCandidate[];
  generatedAt: string;
  caseId: string;
}
