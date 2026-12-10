import { CaseInputSchema, type CaseInput, type CapabilityTag } from "@triaggent/shared";
import type { CriteriaPack, CandidateContext } from "@triaggent/routing-engine";
import { evaluateBurnDecision, evaluateCase, uniqueRequiredTags } from "./rules.js";
import { claudeReasoningPass, graniteReasoningPass } from "./claude-reasoning.js";

// Scoring weights applied on top of rule hits.
const CAP_TAG_WEIGHTS: Partial<Record<CapabilityTag, number>> = {
  aba_verified_burn: 10,
  pediatric_burn: 6,
  level_1_trauma: 4,
  hems_landing_zone: 2,
};

export const burnPack: CriteriaPack<CaseInput> = {
  specialty: "burn",
  version: "0.2.0",

  validate(input) {
    return CaseInputSchema.parse(input);
  },

  requiredCapabilities(caseInput) {
    const decision = evaluateBurnDecision(caseInput);
    if (decision.routePolicy === "trauma_first_then_burn_center") {
      // Primary first-leg candidates must hold Level 1 trauma capability.
      return ["level_1_trauma"];
    }
    const hits = evaluateCase(caseInput);
    const tags = uniqueRequiredTags(hits);
    // Always require ABA verification as the floor for a burn case.
    if (!tags.includes("aba_verified_burn")) tags.push("aba_verified_burn");
    // Pediatric age always prefers pediatric burn.
    if (caseInput.ageYears < 18 && !tags.includes("pediatric_burn")) tags.push("pediatric_burn");
    return tags;
  },

  score(caseInput, candidate: CandidateContext) {
    let score = 0;
    const have = new Set(candidate.capabilities);

    const hits = evaluateCase(caseInput);
    for (const hit of hits) {
      if (!hit.tag) continue;
      if (have.has(hit.tag)) score += hit.weight;
    }

    for (const [tag, weight] of Object.entries(CAP_TAG_WEIGHTS) as Array<[CapabilityTag, number]>) {
      if (have.has(tag)) score += weight;
    }

    // Pediatric patient at non-pediatric burn center → penalty (still allowable, just weaker)
    if (caseInput.ageYears < 18 && !have.has("pediatric_burn")) score -= 3;

    return score;
  },

  reasoning(caseInput, candidate: CandidateContext) {
    const hits = evaluateCase(caseInput);
    const have = new Set(candidate.capabilities);
    const satisfied = hits.filter((h) => h.tag && have.has(h.tag));
    const unmet = hits.filter((h) => h.tag && !have.has(h.tag));

    const lines: string[] = [];
    lines.push(`${candidate.name} — ${candidate.distanceMiles.toFixed(1)} mi from scene.`);
    lines.push(`Capabilities: ${candidate.capabilities.join(", ") || "none recorded"}.`);

    if (satisfied.length) {
      lines.push("Matches:");
      for (const h of satisfied) lines.push(`  • ${h.rationale}`);
    }
    if (unmet.length) {
      lines.push("Gaps:");
      for (const h of unmet) lines.push(`  • ${h.rationale} (center lacks ${h.tag})`);
    }

    return lines.join("\n");
  },

  async enrichReasoning(caseInput, candidates: CandidateContext[]) {
    return claudeReasoningPass(caseInput, candidates);
  },
};

export default burnPack;
export { evaluateBurnDecision, evaluateCase, uniqueRequiredTags, classifyAbaCriteria } from "./rules.js";
export { claudeReasoningPass, graniteReasoningPass } from "./claude-reasoning.js";
export { ABA_CRITERIA_GROUNDING } from "./grounding.js";
