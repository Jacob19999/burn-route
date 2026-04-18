import type { CaseInput, DegradationTier, RankedCandidate, RoutingRecommendation } from "@burnroute/shared";
import type { CandidateContext, CapabilityRegistry, CriteriaPack, RoutingEngine } from "./index.js";

const DEFAULT_RADII_MILES = [100, 200, 400, 800];
const MAX_CANDIDATES = 5;

export interface RoutingEngineDeps<TCase extends CaseInput = CaseInput> {
  pack: CriteriaPack<TCase>;
  registry: CapabilityRegistry;
  edgeCache?: () => Promise<RankedCandidate[]>;
}

export function createRoutingEngine<TCase extends CaseInput = CaseInput>(
  deps: RoutingEngineDeps<TCase>,
): RoutingEngine {
  const { pack, registry, edgeCache } = deps;

  async function rank(input: CaseInput & { caseId: string }): Promise<RoutingRecommendation> {
    const generatedAt = new Date().toISOString();
    let tier: DegradationTier = "A_full_match";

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
            tier = "B_partial_match";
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

    const scored = candidates
      .map((c) => {
        const packScore = pack.score(validated, c);
        const composite = packScore * 100 - c.distanceMiles;
        return { c, packScore, composite };
      })
      .sort((a, b) => b.composite - a.composite)
      .slice(0, MAX_CANDIDATES);

    const ranked: RankedCandidate[] = scored.map(({ c, packScore }) => ({
      hospitalId: c.hospitalId,
      name: c.name,
      location: c.location,
      capabilityScore: packScore,
      capacityConfidence: 0, // wired Hour 9-13
      transportMinutes: Math.round(c.distanceMiles), // placeholder until Hour 6-9
      transportMode: "ground",
      reasoning: pack.reasoning(validated, c),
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
    if (reason.includes("validation") || reason.includes("missing_clinical")) return "C_no_clinical_params";
    if (reason.includes("partial")) return "B_partial_match";
    if (reason.includes("edge") || reason.includes("network") || reason.includes("registry")) return "D_edge_cached_fallback";
    return "A_full_match";
  }

  return { rank, fallbackTier };
}

// ——————————————————————————————————————————————————————————————
// Tier C — location-only: no clinical input, surface nearest ABA/trauma centers.
// ——————————————————————————————————————————————————————————————
async function tierC_locationOnly(args: {
  input: CaseInput & { caseId: string };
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
          .map((c) => ({
            hospitalId: c.hospitalId,
            name: c.name,
            location: c.location,
            capabilityScore: 0,
            capacityConfidence: 0,
            transportMinutes: Math.round(c.distanceMiles),
            transportMode: "ground",
            reasoning: `${c.name} (${c.distanceMiles.toFixed(1)} mi). Clinical parameters were not provided; ranked by proximity only.`,
          }));
        return { tier: "C_no_clinical_params", candidates, generatedAt: args.generatedAt, caseId: args.caseId };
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
  return { tier: "D_edge_cached_fallback", candidates, generatedAt: args.generatedAt, caseId: args.caseId };
}
