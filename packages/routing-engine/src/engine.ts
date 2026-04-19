import type { CaseInput, ResolvedCase, DegradationTier, RankedCandidate, RoutingRecommendation } from "@triaggent/shared";
import type { CandidateContext, CapabilityRegistry, CriteriaPack, RoutingEngine, TransportCalculator, TransportEstimate } from "./index.js";
import { assignDegradationTier, fallbackReasonFromString } from "./degradation-tier.js";

const DEFAULT_RADII_MILES = [100, 200, 400, 800];
const MAX_CANDIDATES = 5;

export interface RoutingEngineDeps<TCase extends CaseInput = CaseInput> {
  pack: CriteriaPack<TCase>;
  registry: CapabilityRegistry;
  transport?: TransportCalculator;
  edgeCache?: () => Promise<RankedCandidate[]>;
}

export function createRoutingEngine<TCase extends CaseInput = CaseInput>(
  deps: RoutingEngineDeps<TCase>,
): RoutingEngine {
  const { pack, registry, transport, edgeCache } = deps;

  async function rank(input: ResolvedCase): Promise<RoutingRecommendation> {
    const generatedAt = new Date().toISOString();
    let tier: DegradationTier = assignDegradationTier("full_strict_match");

    let validated: TCase;
    try {
      validated = pack.validate(input) as TCase;
    } catch {
      // Validation failure → no clinical params; we'll still try to surface nearby centers.
      return tierC_locationOnly({ input, caseId: input.caseId, generatedAt, registry, edgeCache });
    }

    const requiredTags = pack.requiredCapabilities(validated);

    let candidates: CandidateContext[] = [];
    let matchedWithAllTags = false;
    try {
      // Expanding-radius sweep — stops at first non-empty match.
      for (const radius of DEFAULT_RADII_MILES) {
        const pool = await registry.findWithinRadius({
          center: input.patientLocation,
          radiusMiles: radius,
          requiredTags,
        });
        if (pool.length > 0) {
          candidates = pool;
          matchedWithAllTags = true;
          break;
        }
      }

      // Fallback B — relax the tag filter to "has ABA verification OR equivalent capability"
      if (candidates.length === 0) {
        for (const radius of DEFAULT_RADII_MILES) {
          const pool = await registry.findWithinRadius({
            center: input.patientLocation,
            radiusMiles: radius,
            requiredTags: [],
          });
          if (pool.length > 0) {
            candidates = pool;
            tier = assignDegradationTier("partial_match_fallback");
            break;
          }
        }
      }
    } catch {
      return tierD_edgeCached({ caseId: input.caseId, generatedAt, edgeCache });
    }

    if (candidates.length === 0) {
      return tierD_edgeCached({ caseId: input.caseId, generatedAt, edgeCache });
    }

    const preScored = candidates
      .map((c) => {
        const packScore = pack.score(validated, c);
        return { c, packScore };
      })
      .sort((a, b) => b.packScore - a.packScore)
      .slice(0, MAX_CANDIDATES);

    // Resolve transport estimates in parallel (OSRM ground + HEMS air + NOAA METAR).
    const estimates: Array<TransportEstimate | null> = transport
      ? await Promise.all(
          preScored.map((s) =>
            transport.estimate(input.patientLocation, s.c.location).catch(() => null),
          ),
        )
      : preScored.map(() => null);

    // Composite re-sort now that we have real transport minutes.
    // Scoring: high capability + low transport minutes.
    const scored = preScored
      .map((s, i) => {
        const est = estimates[i] ?? null;
        const minutes =
          est?.recommendedMode === "air" ? est.airMinutes :
          est?.groundMinutes ?? Math.round(s.c.distanceMiles);
        return { ...s, estimate: est, minutes: minutes ?? Math.round(s.c.distanceMiles) };
      })
      .sort((a, b) => {
        const composite = (x: typeof a) => x.packScore * 100 - x.minutes;
        return composite(b) - composite(a);
      });

    const ranked: RankedCandidate[] = scored.map(({ c, packScore, estimate, minutes }) => ({
      hospitalId: c.hospitalId,
      name: c.name,
      location: c.location,
      city: c.city,
      state: c.state,
      capabilityScore: packScore,
      capacityConfidence: 0, // wired Hour 9-13
      transportMinutes: minutes,
      transportMode: estimate?.recommendedMode ?? "ground",
      reasoning: pack.reasoning(validated, c),
      transportBreakdown: estimate
        ? {
            groundMinutes: estimate.groundMinutes,
            groundMiles: estimate.groundMiles ?? null,
            airMinutes: estimate.airMinutes,
            airDistanceNm: estimate.airBreakdown?.distanceNm ?? null,
            airCruiseMinutes: estimate.airBreakdown?.cruiseMinutes ?? null,
            activationMin: estimate.airBreakdown?.activationMin ?? 15,
            groundToLaunchMin: estimate.airBreakdown?.groundToLaunchMin ?? 8,
            landingMin: estimate.airBreakdown?.landingMin ?? 6,
            handoffMin: estimate.airBreakdown?.handoffMin ?? 8,
            cruiseKnots: estimate.airBreakdown?.cruiseKnots ?? 135,
            timeSavedMinutes: estimate.timeSavedMinutes,
            routingSource: estimate.routingSource,
            weatherGated: estimate.weatherGated,
            coverageGated: estimate.coverageGated,
          }
        : undefined,
    }));

    // Optional Claude enrichment — overwrites rule-based reasoning when successful.
    if (pack.enrichReasoning) {
      try {
        const enriched = await pack.enrichReasoning(validated, scored.map((s) => s.c));
        for (const r of ranked) {
          const line = enriched[r.hospitalId];
          if (line) r.reasoning = line;
        }
      } catch {
        // Rule-based reasoning already populated; Claude hiccup must not fail the rank.
      }
    }

    return { tier, candidates: ranked, generatedAt, caseId: input.caseId };
  }

  function fallbackTier(reason: string): DegradationTier {
    return assignDegradationTier(fallbackReasonFromString(reason));
  }

  async function nearest(patientLocation: import("@triaggent/shared").LatLng, caseId: string): Promise<RoutingRecommendation> {
    const generatedAt = new Date().toISOString();
    return tierC_locationOnly({
      input: {
        patientLocation,
        caseId,
        ageYears: 0,
        tbsaPercent: 0,
        mechanism: "other",
        additionalMechanisms: [],
        inhalationInjury: false,
        comorbidities: [],
        patientCount: 1,
      } as ResolvedCase,
      caseId,
      generatedAt,
      registry,
      edgeCache,
    });
  }

  async function fallback(_reason: string, caseId: string): Promise<RoutingRecommendation> {
    const generatedAt = new Date().toISOString();
    return tierD_edgeCached({ caseId, generatedAt, edgeCache });
  }

  return { rank, nearest, fallback, fallbackTier };
}

// ——————————————————————————————————————————————————————————————
// Tier C — location-only: no clinical input, surface nearest ABA/trauma centers.
// ——————————————————————————————————————————————————————————————
async function tierC_locationOnly(args: {
  input: ResolvedCase;
  caseId: string;
  generatedAt: string;
  registry: CapabilityRegistry;
  edgeCache?: () => Promise<RankedCandidate[]>;
}): Promise<RoutingRecommendation> {
  try {
    for (const radius of DEFAULT_RADII_MILES) {
      const pool = await args.registry.findWithinRadius({
        center: args.input.patientLocation,
        radiusMiles: radius,
        requiredTags: [],
      });
      if (pool.length > 0) {
        const candidates: RankedCandidate[] = pool
          .slice(0, MAX_CANDIDATES)
          .map((c) => {
            const tags = c.capabilities.length > 0 ? c.capabilities.join(", ") : "no capability tags on file";
            return {
              hospitalId: c.hospitalId,
              name: c.name,
              location: c.location,
              city: c.city,
              state: c.state,
              capabilityScore: 0,
              capacityConfidence: 0,
              transportMinutes: Math.round(c.distanceMiles),
              transportMode: "ground",
              reasoning: `${c.name} — ${c.distanceMiles.toFixed(1)} mi. Capabilities: ${tags}. No clinical parameters provided; ranked by proximity.`,
            };
          });
        return { tier: assignDegradationTier("no_clinical_params"), candidates, generatedAt: args.generatedAt, caseId: args.caseId };
      }
    }
  } catch {
    // fall through to D
  }
  return tierD_edgeCached({ caseId: args.caseId, generatedAt: args.generatedAt, edgeCache: args.edgeCache });
}

// ——————————————————————————————————————————————————————————————
// Tier D — edge-cached fallback when the pipeline itself has failed.
// ——————————————————————————————————————————————————————————————
async function tierD_edgeCached(args: {
  caseId: string;
  generatedAt: string;
  edgeCache?: () => Promise<RankedCandidate[]>;
}): Promise<RoutingRecommendation> {
  const candidates = args.edgeCache ? await args.edgeCache().catch(() => []) : [];
  return { tier: assignDegradationTier("edge_cached_fallback"), candidates, generatedAt: args.generatedAt, caseId: args.caseId };
}
