import { z } from "zod";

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
  "comprehensive_stroke",
  "primary_stroke",
  "stemi_receiving",
  "hems_landing_zone",
]);
export type CapabilityTag = z.infer<typeof CapabilityTagSchema>;

export const CaseInputSchema = z.object({
  patientLocation: LatLngSchema,
  ageYears: z.number().int().nonnegative(),
  weightKg: z.number().positive().optional(),
  tbsaPercent: z.number().min(0).max(100),
  mechanism: z.enum(["flame", "scald", "chemical", "electrical", "contact", "inhalation", "other"]),
  inhalationInjury: z.boolean().default(false),
  comorbidities: z.array(z.string()).default([]),
  notes: z.string().max(2000).optional(),
});
export type CaseInput = z.infer<typeof CaseInputSchema>;

export type DegradationTier = "A_full_match" | "B_partial_match" | "C_no_clinical_params" | "D_edge_cached_fallback";

export interface RankedCandidate {
  hospitalId: string;
  name: string;
  location: LatLng;
  capabilityScore: number;
  capacityConfidence: number;
  transportMinutes: number;
  transportMode: "ground" | "air";
  reasoning: string;
}

export interface RoutingRecommendation {
  tier: DegradationTier;
  candidates: RankedCandidate[];
  generatedAt: string;
  caseId: string;
}
