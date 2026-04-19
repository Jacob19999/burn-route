import { allMechanisms, type AbaCriteriaVerdict, type CaseInput, type CapabilityTag } from "@triaggent/shared";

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

  // 2. Mechanism — iterate primary + additional so secondary mechanisms
  // (e.g. a flame burn that also involved chemical exposure) still light up
  // the correct capability tags. Each rule key is unique so multiple
  // matching mechanisms never double-fire the same rule.
  const mechanisms = allMechanisms(c);
  if (mechanisms.includes("chemical")) {
    hits.push({ rule: "chemical_burn", tag: "aba_verified_burn", weight: 8, rationale: "Chemical burns meet ABA referral criteria irrespective of TBSA." });
  }
  if (mechanisms.includes("electrical")) {
    hits.push({ rule: "electrical_burn", tag: "aba_verified_burn", weight: 8, rationale: "Electrical burns meet ABA referral criteria; evaluate for deep tissue injury." });
  }
  if (mechanisms.includes("inhalation")) {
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

// Rules that, when fired, indicate the case meets ABA burn-center referral
// criteria (i.e. mandated transfer rather than a courtesy ranking). The
// weight-3 `tbsa_<10` hit is intentionally excluded — a sub-threshold TBSA
// alone does NOT trigger mandated transfer.
const QUALIFYING_RULES: ReadonlySet<string> = new Set([
  "tbsa_10_20",
  "tbsa_20_40",
  "tbsa_>40",
  "chemical_burn",
  "electrical_burn",
  "inhalation_injury",
  "inhalation_mechanism",
  "pediatric",
]);

// Human-readable label per qualifying rule. Used in UI chips, voice
// briefing phrasing, and PDF rationale. Kept compact so it reads well
// in a one-line banner subtitle.
function triggerLabel(rule: string, c: CaseInput): string {
  switch (rule) {
    case "tbsa_>40":
      return `TBSA ${c.tbsaPercent}% (>40%)`;
    case "tbsa_20_40":
      return `TBSA ${c.tbsaPercent}% (20-40%)`;
    case "tbsa_10_20":
      return `TBSA ${c.tbsaPercent}% (>=10%)`;
    case "chemical_burn":
      return "Chemical burn";
    case "electrical_burn":
      return "Electrical burn";
    case "inhalation_mechanism":
      return "Inhalation mechanism";
    case "inhalation_injury":
      return "Suspected inhalation injury";
    case "pediatric":
      return `Pediatric (age ${c.ageYears})`;
    default:
      return rule;
  }
}

// Build the "why not" reason when no qualifying rule fires. We enumerate
// which branches were explicitly checked and did not apply so a clinician
// reading the banner/briefing/PDF can see the engine's reasoning, not
// just a bare verdict. Features not captured in the intake schema (face/
// hands/feet/perineum/major joints, full-thickness depth) are named as
// "not indicated" rather than "ruled out".
function buildUnmetReason(c: CaseInput): string {
  const parts: string[] = [];

  if (c.tbsaPercent > 0 && c.tbsaPercent < 10) {
    parts.push(`TBSA ${c.tbsaPercent}% is below the 10% ABA threshold`);
  } else if (c.tbsaPercent === 0) {
    parts.push("no TBSA reported");
  }

  const mechanisms = allMechanisms(c);
  const highRiskMechs: string[] = [];
  if (!mechanisms.includes("chemical")) highRiskMechs.push("chemical");
  if (!mechanisms.includes("electrical")) highRiskMechs.push("electrical");
  if (!mechanisms.includes("inhalation") && !c.inhalationInjury) highRiskMechs.push("inhalation");
  if (highRiskMechs.length > 0) {
    parts.push(
      `no ${highRiskMechs.join(", ")} ${highRiskMechs.length === 1 ? "exposure" : "features"} indicated`,
    );
  }

  if (c.ageYears >= 18) {
    parts.push("adult patient");
  }

  parts.push(
    "no high-risk features (face/hands/feet/perineum/major joints, full-thickness) indicated",
  );

  return `${parts.join("; ")}.`;
}

// Classify whether the case meets ABA burn-center referral criteria and
// produce a short human-readable reason. Pass pre-computed `hits` to avoid
// re-running `evaluateCase` when the caller already has them.
export function classifyAbaCriteria(
  c: CaseInput,
  hits: RuleHit[] = evaluateCase(c),
): AbaCriteriaVerdict {
  const qualifying = hits.filter((h) => QUALIFYING_RULES.has(h.rule));
  if (qualifying.length > 0) {
    const triggers = qualifying.map((h) => triggerLabel(h.rule, c));
    return {
      met: true,
      triggers,
      reason: `Meets ABA criteria: ${triggers.join(", ")}.`,
    };
  }
  return {
    met: false,
    triggers: [],
    reason: buildUnmetReason(c),
  };
}
