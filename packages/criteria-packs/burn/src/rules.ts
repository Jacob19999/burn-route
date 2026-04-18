import type { CaseInput, CapabilityTag } from "@burnroute/shared";

// Distilled from the ABA referral criteria — see data/aba-criteria/aba_referral_criteria.md
// for the full text that grounds the Claude reasoning pass.

export interface RuleHit {
  rule: string;
  tag?: CapabilityTag;
  weight: number;
  rationale: string;
}

export function evaluateCase(c: CaseInput): RuleHit[] {
  const hits: RuleHit[] = [];

  // 1. TBSA thresholds
  if (c.tbsaPercent > 40) {
    hits.push({ rule: "tbsa_>40", tag: "aba_verified_burn", weight: 10, rationale: `TBSA ${c.tbsaPercent}% is critical; large-resuscitation burn ICU required.` });
  } else if (c.tbsaPercent >= 20) {
    hits.push({ rule: "tbsa_20_40", tag: "aba_verified_burn", weight: 8, rationale: `TBSA ${c.tbsaPercent}% is high-priority transfer.` });
  } else if (c.tbsaPercent >= 10) {
    hits.push({ rule: "tbsa_10_20", tag: "aba_verified_burn", weight: 6, rationale: `TBSA ${c.tbsaPercent}% meets ABA referral criteria (>10% partial-thickness).` });
  } else if (c.tbsaPercent > 0) {
    hits.push({ rule: "tbsa_<10", tag: "aba_verified_burn", weight: 3, rationale: `TBSA ${c.tbsaPercent}%: sub-threshold by TBSA alone, other criteria may still apply.` });
  }

  // 2. Mechanism
  if (c.mechanism === "chemical") {
    hits.push({ rule: "chemical_burn", tag: "aba_verified_burn", weight: 8, rationale: "Chemical burns meet ABA referral criteria irrespective of TBSA." });
  }
  if (c.mechanism === "electrical") {
    hits.push({ rule: "electrical_burn", tag: "aba_verified_burn", weight: 8, rationale: "Electrical burns meet ABA referral criteria; evaluate for deep tissue injury." });
  }
  if (c.mechanism === "inhalation") {
    hits.push({ rule: "inhalation_mechanism", tag: "level_1_trauma", weight: 7, rationale: "Inhalation mechanism: pair burn center with Level 1 trauma capability for airway management." });
  }

  // 3. Inhalation injury flag (independent of mechanism)
  if (c.inhalationInjury) {
    hits.push({ rule: "inhalation_injury", tag: "level_1_trauma", weight: 6, rationale: "Suspected inhalation injury: bronchoscopy + critical care required alongside burn center." });
  }

  // 4. Pediatric
  if (c.ageYears < 18) {
    hits.push({ rule: "pediatric", tag: "pediatric_burn", weight: 7, rationale: `Patient age ${c.ageYears}: prefer pediatric-verified burn center.` });
  }

  return hits;
}

export function uniqueRequiredTags(hits: RuleHit[]): CapabilityTag[] {
  const set = new Set<CapabilityTag>();
  for (const h of hits) if (h.tag) set.add(h.tag);
  return [...set];
}
