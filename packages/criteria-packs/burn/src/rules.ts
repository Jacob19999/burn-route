import {
  allMechanisms,
  type AbaCriteriaVerdict,
  type BurnDecision,
  type BurnRegion,
  type CapabilityTag,
  type CaseInput,
  type InhalationSign,
  type PreferredFacilityType,
  type RoutePolicy,
  type TransportUrgency,
} from "@triaggent/shared";

// Distilled from the ABA referral criteria + docs/burn-transfer-decision-table.md.

export interface RuleHit {
  rule: string;
  tag?: CapabilityTag;
  weight: number;
  rationale: string;
}

const HIGH_RISK_REGIONS: ReadonlySet<BurnRegion> = new Set([
  "face",
  "hands",
  "feet",
  "genitalia",
  "perineum",
  "major_joints",
  "circumferential",
]);

const SEVERE_INHALATION_SIGNS: ReadonlySet<InhalationSign> = new Set([
  "carbonaceous_sputum",
  "hoarseness",
  "stridor",
]);

const MINOR_INHALATION_SIGNS: ReadonlySet<InhalationSign> = new Set([
  "facial_flash",
  "singed_hairs",
  "smoke_exposure",
]);

function hasHighRiskRegions(c: CaseInput): BurnRegion[] {
  return (c.burnRegions ?? []).filter((r) => HIGH_RISK_REGIONS.has(r));
}

function hasSevereInhalationSigns(c: CaseInput): boolean {
  return (c.inhalationSigns ?? []).some((s) => SEVERE_INHALATION_SIGNS.has(s));
}

function hasMinorInhalationSigns(c: CaseInput): boolean {
  return (c.inhalationSigns ?? []).some((s) => MINOR_INHALATION_SIGNS.has(s));
}

export function evaluateCase(c: CaseInput): RuleHit[] {
  const hits: RuleHit[] = [];
  const superficialOnly = c.burnDepth === "superficial";

  // 1. TBSA thresholds (ABA criteria apply to partial-thickness >=10% or full-thickness)
  if (!superficialOnly) {
    if (c.tbsaPercent > 40) {
      hits.push({ rule: "tbsa_>40", tag: "aba_verified_burn", weight: 10, rationale: `TBSA ${c.tbsaPercent}% is critical; large-resuscitation burn ICU required.` });
    } else if (c.tbsaPercent >= 20) {
      hits.push({ rule: "tbsa_20_40", tag: "aba_verified_burn", weight: 8, rationale: `TBSA ${c.tbsaPercent}% is high-priority transfer.` });
    } else if (c.tbsaPercent >= 10) {
      hits.push({ rule: "tbsa_10_20", tag: "aba_verified_burn", weight: 6, rationale: `TBSA ${c.tbsaPercent}% meets ABA referral criteria (>=10% partial-thickness).` });
    } else if (c.tbsaPercent > 0) {
      hits.push({ rule: "tbsa_<10", tag: "aba_verified_burn", weight: 3, rationale: `TBSA ${c.tbsaPercent}%: sub-threshold by TBSA alone, other criteria may still apply.` });
    }
  }

  // 2. Depth (B04: any full-thickness burn)
  if (c.burnDepth === "full_thickness") {
    hits.push({
      rule: "full_thickness_burn",
      tag: "aba_verified_burn",
      weight: 9,
      rationale: "Full-thickness (3rd degree) burn at any TBSA meets ABA burn-center referral criteria.",
    });
  }

  // 3. Anatomic regions (B05)
  const riskRegions = hasHighRiskRegions(c);
  if (riskRegions.length > 0) {
    hits.push({
      rule: "high_risk_region",
      tag: "aba_verified_burn",
      weight: 8,
      rationale: `High-risk anatomic involvement (${riskRegions.join(", ")}) triggers ABA burn-center referral.`,
    });
  }

  // 4. Mechanism
  const mechanisms = allMechanisms(c);
  if (mechanisms.includes("chemical")) {
    hits.push({ rule: "chemical_burn", tag: "aba_verified_burn", weight: 8, rationale: "Chemical burns meet ABA referral criteria irrespective of TBSA; decontamination required." });
  }
  if (mechanisms.includes("electrical")) {
    if (c.electricalVoltage === "low") {
      hits.push({
        rule: "low_voltage_electrical",
        tag: "aba_verified_burn",
        weight: 4,
        rationale: "Low-voltage (<1000V) electrical injury: burn consultation / outpatient follow-up unless high-risk features exist.",
      });
    } else {
      hits.push({
        rule: "electrical_burn",
        tag: "aba_verified_burn",
        weight: 8,
        rationale: "High-voltage electrical (>=1000V) or lightning injury meets ABA referral criteria; monitor cardiac/deep tissue injury.",
      });
    }
  }
  if (mechanisms.includes("inhalation")) {
    hits.push({ rule: "inhalation_mechanism", tag: "level_1_trauma", weight: 7, rationale: "Inhalation mechanism: pair burn center with Level 1 trauma capability for airway management." });
  }

  // 5. Inhalation injury flag or severe airway red-flag signs (B06)
  if (c.inhalationInjury || hasSevereInhalationSigns(c)) {
    hits.push({ rule: "inhalation_injury", tag: "level_1_trauma", weight: 6, rationale: "Suspected inhalation injury: bronchoscopy + critical care required alongside burn center." });
  }

  // 6. Pediatric (B13)
  if (c.ageYears < 18) {
    hits.push({ rule: "pediatric", tag: "pediatric_burn", weight: 7, rationale: `Patient age ${c.ageYears}: prefer pediatric-verified burn center.` });
  }

  // 7. Trauma-dominant staging (B15)
  if (c.concomitantTrauma && c.traumaDominant) {
    hits.push({
      rule: "trauma_dominant",
      tag: "level_1_trauma",
      weight: 10,
      rationale: "Concomitant trauma is the immediate threat — stabilize at Level 1 Trauma center before burn-center transfer.",
    });
  }

  // 8. Comorbidities / pain
  if (c.comorbidities.length > 0) {
    hits.push({
      rule: "comorbidities",
      tag: "aba_verified_burn",
      weight: 4,
      rationale: `Pre-existing comorbidities (${c.comorbidities.join(", ")}) warrant burn-center consultation.`,
    });
  }
  if (c.poorlyControlledPain) {
    hits.push({
      rule: "poorly_controlled_pain",
      tag: "aba_verified_burn",
      weight: 4,
      rationale: "Poorly controlled burn pain justifies immediate burn-center consultation.",
    });
  }

  return hits;
}

export function uniqueRequiredTags(hits: RuleHit[]): CapabilityTag[] {
  const set = new Set<CapabilityTag>();
  for (const h of hits) if (h.tag) set.add(h.tag);
  return [...set];
}

/**
 * Full BurnDecision implementation following docs/burn-transfer-decision-table.md (B01–B17).
 */
export function evaluateBurnDecision(c: CaseInput): BurnDecision {
  const reasons: string[] = [];
  const mechanisms = allMechanisms(c);
  const riskRegions = hasHighRiskRegions(c);
  const severeInh = c.inhalationInjury || mechanisms.includes("inhalation") || hasSevereInhalationSigns(c);
  const minorInh = !severeInh && hasMinorInhalationSigns(c);
  const superficialOnly = c.burnDepth === "superficial";
  const highTbsa = !superficialOnly && c.tbsaPercent >= 10;
  const fullThickness = c.burnDepth === "full_thickness";
  const chemical = mechanisms.includes("chemical");
  const electricalHighOrUnknown =
    mechanisms.includes("electrical") && c.electricalVoltage !== "low";
  const electricalLow =
    mechanisms.includes("electrical") && c.electricalVoltage === "low";

  if (highTbsa) reasons.push("B03_TBSA_GE_10");
  if (fullThickness) reasons.push("B04_FULL_THICKNESS");
  if (riskRegions.length > 0) reasons.push("B05_HIGH_RISK_REGION");
  if (severeInh) reasons.push("B06_SUSPECTED_INHALATION");
  if (minorInh) reasons.push("B07_POSSIBLE_INHALATION_EXPOSURE");
  if (chemical) reasons.push("B08_CHEMICAL_BURN");
  if (electricalHighOrUnknown) reasons.push("B09_HIGH_VOLTAGE_ELECTRICAL");
  if (electricalLow) reasons.push("B10_LOW_VOLTAGE_CONSULT");
  if (c.comorbidities.length > 0) reasons.push("B11_COMORBIDITIES");
  if (c.poorlyControlledPain) reasons.push("B12_POORLY_CONTROLLED_PAIN");
  if (c.ageYears < 18) reasons.push("B13_PEDIATRIC_BURN");
  if (c.concomitantTrauma && c.traumaDominant) reasons.push("B15_TRAUMA_DOMINANT_STAGED");
  else if (c.concomitantTrauma) reasons.push("B14_CONCOMITANT_TRAUMA_BURN_DOMINANT");
  if (c.specialRehabNeeds) reasons.push("B16_REHAB_OR_SOCIAL_NEEDS");

  let referralLevel: BurnDecision["referralLevel"];
  let routePolicy: RoutePolicy;
  let transportUrgency: TransportUrgency;
  let preferredFacilityType: PreferredFacilityType;
  let requiredCapabilities: CapabilityTag[];
  let summary: string;

  const hasTransferNowTrigger =
    highTbsa ||
    fullThickness ||
    riskRegions.length > 0 ||
    severeInh ||
    chemical ||
    electricalHighOrUnknown;

  if (c.concomitantTrauma && c.traumaDominant) {
    referralLevel = "transfer_now";
    routePolicy = "trauma_first_then_burn_center";
    transportUrgency = "critical";
    preferredFacilityType = "trauma_then_burn";
    requiredCapabilities = ["level_1_trauma", "aba_verified_burn"];
    summary = "Staged transfer: stabilize immediately life-threatening trauma at a Level 1 Trauma Center first, then transfer to an ABA-verified burn center (B15).";
  } else if (hasTransferNowTrigger) {
    referralLevel = "transfer_now";
    routePolicy = "direct_burn_center";
    transportUrgency =
      severeInh || c.tbsaPercent >= 20 || (c.concomitantTrauma && !c.traumaDominant)
        ? "critical"
        : "urgent";
    preferredFacilityType =
      c.ageYears < 18
        ? "pediatric_burn"
        : c.concomitantTrauma
          ? "burn_plus_trauma"
          : "adult_burn";
    const caps = new Set<CapabilityTag>(["aba_verified_burn"]);
    if (c.ageYears < 18) caps.add("pediatric_burn");
    if (severeInh || c.concomitantTrauma) caps.add("level_1_trauma");
    requiredCapabilities = [...caps];
    summary = "Direct transfer to an ABA-verified burn center after immediate airway/fluid/decon stabilization.";
  } else if (electricalLow) {
    referralLevel = "consult_only";
    routePolicy = "local_treat_and_consult";
    transportUrgency = "routine";
    preferredFacilityType = c.ageYears < 18 ? "pediatric_burn" : "adult_burn";
    requiredCapabilities = ["aba_verified_burn"];
    summary = "Low-voltage (<1000V) electrical injury without high-risk features: treat locally with burn specialist consult/follow-up (B10).";
  } else if (
    minorInh ||
    c.comorbidities.length > 0 ||
    c.poorlyControlledPain ||
    c.ageYears < 18 ||
    c.specialRehabNeeds
  ) {
    referralLevel = "immediate_consult_transfer_consideration";
    routePolicy = "stabilize_local_then_burn_center";
    transportUrgency = c.ageYears < 18 ? "urgent" : "routine";
    preferredFacilityType = c.ageYears < 18 ? "pediatric_burn" : "adult_burn";
    requiredCapabilities = c.ageYears < 18 ? ["aba_verified_burn", "pediatric_burn"] : ["aba_verified_burn"];
    summary = "Immediate burn-center consultation and transfer consideration depending on local capabilities and specialist review.";
  } else if (c.burnDepth === "partial_deep") {
    reasons.push("B02_POTENTIALLY_DEEP_BURN");
    referralLevel = "consult_only";
    routePolicy = "stabilize_local_then_burn_center";
    transportUrgency = "routine";
    preferredFacilityType = c.ageYears < 18 ? "pediatric_burn" : "adult_burn";
    requiredCapabilities = ["aba_verified_burn"];
    summary = "Potentially deep partial-thickness burn (<10% TBSA): initiate burn specialist consult for transfer vs outpatient management (B02).";
  } else {
    reasons.push("B01_MINOR_CONSULT_ONLY");
    referralLevel = "consult_only";
    routePolicy = "local_treat_and_consult";
    transportUrgency = "routine";
    preferredFacilityType = c.ageYears < 18 ? "pediatric_burn" : "adult_burn";
    requiredCapabilities = ["aba_verified_burn"];
    summary = "Sub-threshold burn (<10% TBSA, no high-risk anatomic/mechanism triggers): local care with optional burn-center consultation (B01).";
  }

  return {
    referralLevel,
    routePolicy,
    transportUrgency,
    requiredCapabilities,
    preferredFacilityType,
    showPhysicianOverride: true,
    reasonCodes: reasons,
    summary,
  };
}

const QUALIFYING_RULES: ReadonlySet<string> = new Set([
  "tbsa_10_20",
  "tbsa_20_40",
  "tbsa_>40",
  "full_thickness_burn",
  "high_risk_region",
  "chemical_burn",
  "electrical_burn",
  "inhalation_injury",
  "inhalation_mechanism",
  "pediatric",
  "trauma_dominant",
]);

function triggerLabel(rule: string, c: CaseInput): string {
  switch (rule) {
    case "tbsa_>40":
      return `TBSA ${c.tbsaPercent}% (>40%)`;
    case "tbsa_20_40":
      return `TBSA ${c.tbsaPercent}% (20-40%)`;
    case "tbsa_10_20":
      return `TBSA ${c.tbsaPercent}% (>=10%)`;
    case "full_thickness_burn":
      return "Full-thickness burn";
    case "high_risk_region":
      return `High-risk site (${hasHighRiskRegions(c).join(", ")})`;
    case "chemical_burn":
      return "Chemical burn";
    case "electrical_burn":
      return "High-voltage electrical / lightning";
    case "inhalation_mechanism":
      return "Inhalation mechanism";
    case "inhalation_injury":
      return "Suspected inhalation injury";
    case "pediatric":
      return `Pediatric (age ${c.ageYears})`;
    case "trauma_dominant":
      return "Trauma-dominant concomitant injury";
    default:
      return rule;
  }
}

function buildUnmetReason(c: CaseInput): string {
  const parts: string[] = [];

  if (c.tbsaPercent > 0 && c.tbsaPercent < 10) {
    parts.push(`TBSA ${c.tbsaPercent}% is below the 10% ABA threshold`);
  } else if (c.tbsaPercent === 0) {
    parts.push("no TBSA reported");
  }

  const mechanisms = allMechanisms(c);
  if (mechanisms.includes("electrical") && c.electricalVoltage === "low") {
    parts.push("low-voltage (<1000V) injury (consult / outpatient follow-up)");
  }

  const highRiskMechs: string[] = [];
  if (!mechanisms.includes("chemical")) highRiskMechs.push("chemical");
  if (!mechanisms.includes("electrical")) highRiskMechs.push("electrical");
  if (!mechanisms.includes("inhalation") && !c.inhalationInjury && !hasSevereInhalationSigns(c)) {
    highRiskMechs.push("inhalation");
  }
  if (highRiskMechs.length > 0) {
    parts.push(
      `no ${highRiskMechs.join(", ")} ${highRiskMechs.length === 1 ? "exposure" : "features"} indicated`,
    );
  }

  if (c.ageYears >= 18) {
    parts.push("adult patient");
  }

  if (hasHighRiskRegions(c).length === 0 && c.burnDepth !== "full_thickness") {
    parts.push(
      "no high-risk anatomic sites or full-thickness depth indicated",
    );
  }

  return `${parts.join("; ")}.`;
}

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
