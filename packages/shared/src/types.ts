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

// Burn mechanism taxonomy. Kept as a module-level schema so intake, rules,
// prompts, and admin mappers can all import the same source of truth.
export const MechanismSchema = z.enum([
  "flame",
  "scald",
  "chemical",
  "electrical",
  "contact",
  "inhalation",
  "other",
]);
export type Mechanism = z.infer<typeof MechanismSchema>;

// Case input accepts any of the EMT-friendly location formats (ZIP/city/address/latlng).
// The rank handler resolves to lat/lng before invoking the routing engine.
// Base object is exported separately so downstream handlers (e.g. /render-documents)
// can `.extend()` with their own fields — `.extend()` only exists on ZodObject,
// not on the ZodEffects produced by superRefine/transform below.
// Per-patient clinical profile. Mass-casualty incidents have heterogeneous
// patients (one 40% flame+inhalation, one 5% scald) that need distinct
// hospital assignments. When `patients` is present on CaseInput it is the
// source of truth; when absent, the cohort template fields are replicated
// ×patientCount (preserves legacy single-profile behavior).
export const PatientProfileSchema = z.object({
  ageYears: z.number().int().nonnegative(),
  weightKg: z.number().positive().optional(),
  tbsaPercent: z.number().min(0).max(100),
  mechanism: MechanismSchema,
  additionalMechanisms: z.array(MechanismSchema).max(6).default([]),
  inhalationInjury: z.boolean().default(false),
  comorbidities: z.array(z.string()).default([]),
});
export type PatientProfile = z.infer<typeof PatientProfileSchema>;

export const CaseInputBaseSchema = z.object({
  patientLocation: LocationInputSchema,
  ageYears: z.number().int().nonnegative(),
  weightKg: z.number().positive().optional(),
  tbsaPercent: z.number().min(0).max(100),
  // Headline mechanism — drives the one-line case summary in briefings /
  // admin / PDFs. Still required so every case has a primary label.
  mechanism: MechanismSchema,
  // Zero-to-many secondary mechanisms. Rules union primary+additional so
  // e.g. a flame burn with concurrent chemical exposure hits both branches.
  additionalMechanisms: z.array(MechanismSchema).max(6).default([]),
  inhalationInjury: z.boolean().default(false),
  comorbidities: z.array(z.string()).default([]),
  notes: z.string().max(2000).optional(),
  // Mass-casualty support: how many patients need placement under this
  // clinical profile. Default 1 for the common case.
  patientCount: z.number().int().positive().max(50).default(1),
  // Optional per-patient profiles. When present, each entry represents one
  // distinct patient's clinical picture; the top-level age/tbsa/mechanism/
  // etc. fields act as a fallback template for any patients beyond
  // patients.length (rare — UI pads to patientCount).
  patients: z.array(PatientProfileSchema).max(50).optional(),
});

// Applies the multi-mechanism validation + inhalation auto-sync transform
// used by every case-ingesting handler. Keeping this as a function lets
// downstream handlers extend the base object and then re-apply the same
// cross-field logic without duplicating it.
export function withCaseInputValidation<
  Shape extends z.ZodRawShape,
  UnknownKeys extends z.UnknownKeysParam,
  Catchall extends z.ZodTypeAny,
>(schema: z.ZodObject<Shape, UnknownKeys, Catchall>) {
  return schema
    .superRefine((val, ctx) => {
      const extras: Mechanism[] = (val.additionalMechanisms as Mechanism[] | undefined) ?? [];
      const primary = val.mechanism as Mechanism;
      if (extras.includes(primary)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["additionalMechanisms"],
          message: "additionalMechanisms must not include the primary mechanism",
        });
      }
      const dupes = extras.filter((m, i) => extras.indexOf(m) !== i);
      if (dupes.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["additionalMechanisms"],
          message: "additionalMechanisms must not contain duplicates",
        });
      }
    })
    .transform((val) => {
      const extras: Mechanism[] = (val.additionalMechanisms as Mechanism[] | undefined) ?? [];
      const primary = val.mechanism as Mechanism;
      const inhalationInList = primary === "inhalation" || extras.includes("inhalation");
      return {
        ...val,
        inhalationInjury: val.inhalationInjury || inhalationInList,
      };
    });
}

export const CaseInputSchema = withCaseInputValidation(CaseInputBaseSchema);
export type CaseInput = z.infer<typeof CaseInputSchema>;

// Union of primary + additional in a stable order (primary first). Callers
// that need "does this case involve chemical?" should iterate this instead
// of checking `mechanism` alone, so secondary mechanisms are honored.
export function allMechanisms(input: {
  mechanism: Mechanism;
  additionalMechanisms?: Mechanism[] | null;
}): Mechanism[] {
  const extras = input.additionalMechanisms ?? [];
  return [input.mechanism, ...extras.filter((m) => m !== input.mechanism)];
}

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
  // Time saved (min) picking the recommended mode over the alternate. Lets
  // the UI render Spec §4 gate ("air_time_saved_minutes >= 20") without
  // recomputing the delta. 0 when only one mode is reachable.
  timeSavedMinutes?: number;
  // Routing provider that produced the ground leg. Drives the "Source: OSRM"
  // badge the spec §3.4 requires. Haversine is the fallback when OSRM is
  // down/unconfigured and groundMiles is estimated great-circle.
  routingSource?: "OSRM" | "Haversine";
  // Air feasibility gates as computed by dualModeTransport. Surfaced here so
  // the card can render the spec §4 "reason air is not recommended" line
  // without re-running the weather / HEMS-coverage check.
  weatherGated?: boolean;
  coverageGated?: boolean;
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
  // Most recent capacity_signals.source for this hospital — drives the
  // "Signal source" row spec §3.3 requires. "unknown" when no signal row
  // exists (UI renders "call to confirm").
  capacitySource?: "cache" | "tinyfish" | "retell" | "manual" | "stale" | "unknown";
  // ISO timestamp of the most recent capacity_signals.observed_at for this
  // hospital. The UI renders a "refreshed N min ago" subline so dispatchers
  // can tell at a glance whether a TinyFish / Retell signal is fresh or
  // going stale inside its 30-min TTL window.
  capacityObservedAt?: string;
  // Per-hospital transfer protocol, read from hospitals.metadata. Populated
  // by scripts/scrape-regions-burn.ts (TinyFish) or the seed fallback. Only
  // present for hospitals we've scraped. Drives the prenotification call
  // script and the physician UI preview so both read back the receiving
  // facility's acceptance criteria and required handoff fields.
  transferProtocol?: {
    acceptsCriteria?: string;
    requiredFields?: string[];
    sourceUrl?: string;
  };
}

// ABA referral-criteria verdict for the case. "Met" means at least one
// mandatory ABA criterion fires (TBSA >=10%, chemical/electrical burn,
// inhalation injury, pediatric). When not met, the ranker output is a
// courtesy ranking rather than a mandated transfer — the UI, voice
// briefing, and transfer PDF all surface that distinction.
export interface AbaCriteriaVerdict {
  met: boolean;
  triggers: string[];
  reason: string;
}

export interface RoutingRecommendation {
  tier: DegradationTier;
  candidates: RankedCandidate[];
  generatedAt: string;
  caseId: string;
  // Optional so Tier-C (location-only) and Tier-D (edge-cached) paths can
  // legitimately omit it — without clinical inputs the verdict is undefined.
  abaCriteria?: AbaCriteriaVerdict;
}
