import {
  allMechanisms,
  graniteChat,
  GRANITE_MODELS,
  hasGraniteKey,
  type BurnDecision,
  type CaseInput,
  type RankedCandidate,
} from "@triaggent/shared";
import { classifyAbaCriteria, evaluateBurnDecision } from "@triaggent/criteria-pack-burn";
import { computeFluidResuscitationReceipt } from "./arithmetic.js";
import { buildEvidenceSnapshot } from "./planner-retriever.js";
import { runVerificationGate } from "./verifier.js";
import type {
  AgentStepTelemetry,
  CandidateClaim,
  ClinicalTriageBundle,
  EvidenceSnapshot,
  FocusGraphEdge,
  FocusGraphNode,
  FocusGraphPayload,
  MathReceipt,
  SnapshotPassage,
  TransferAuditField,
  TransferAuditResult,
  VerifiedClaim,
} from "./types.js";

const CDS_DISCLAIMER =
  "Clinical Decision Support Reference (21st Century Cures Act §3060 Non-Device CDS) — Not autonomous medical diagnosis or treatment. Verify all actions against local EMS standing orders and Medical Control; final decisions rest with treating medical professionals.";

function buildUnresolvedGaps(caseInput: CaseInput, burnDecision: BurnDecision): string[] {
  const gaps: string[] = [];
  if (caseInput.weightKg === undefined || caseInput.weightKg === null || caseInput.weightKg <= 0) {
    gaps.push("Patient weight (kg) missing — fluid resuscitation dosing formula withheld until confirmed on exam.");
  }
  if (!caseInput.burnDepth || caseInput.burnDepth === "unknown") {
    gaps.push("Burn depth (superficial vs partial-thickness vs full-thickness) not specified — verify depth on direct exam.");
  }
  if (!caseInput.burnRegions || caseInput.burnRegions.length === 0) {
    gaps.push("Anatomic involvement not specified — confirm presence/absence of face, hands, feet, genitalia, perineum, major joints, or circumferential burns.");
  }
  if (caseInput.burnRegions?.includes("circumferential") || caseInput.tbsaPercent >= 20) {
    gaps.push("Confirm distal neurovascular checks, capillary refill, and chest-wall compliance for circumferential burn / compartment or escharotomy risk.");
  }
  if (
    caseInput.inhalationInjury ||
    allMechanisms(caseInput).includes("inhalation") ||
    (caseInput.inhalationSigns?.length ?? 0) > 0
  ) {
    gaps.push("Confirm airway patency (stridor, vocal changes, pharyngeal edema) and baseline carboxyhemoglobin / lactate / cyanide exposure history prior to transport.");
  }
  if (caseInput.concomitantTrauma && caseInput.traumaDominant === undefined) {
    gaps.push("Clarify whether concomitant trauma poses greater immediate threat than the burn injury to finalize direct vs Level 1 trauma-first staging.");
  }
  if (burnDecision.referralLevel === "transfer_now") {
    gaps.push("Confirm time of injury, current vital signs, patent IV/IO access, analgesia given, and tetanus immunization status before pre-notification call.");
  }
  return gaps;
}

function buildTransferAudit(
  caseInput: CaseInput,
  snapshot: EvidenceSnapshot,
  fluidReceipt: MathReceipt,
  topCandidate?: RankedCandidate,
): TransferAuditResult {
  const emtalaPassage = snapshot.passages.find(
    (p) => p.clinical_tags.includes("emtala_transfer") || /emtala|certificate|stabilizing/i.test(p.text),
  );
  const emtalaQuote =
    emtalaPassage?.text.match(/[^.]{0,200}(?:certif|stabiliz|accepting|transfer)[^.]{0,140}\./i)?.[0]?.trim() ??
    emtalaPassage?.text.slice(0, 180).trim();

  const mechs = allMechanisms(caseInput);
  const hasWeight = typeof caseInput.weightKg === "number" && caseInput.weightKg > 0;
  const hasAirway =
    caseInput.inhalationInjury ||
    (caseInput.inhalationSigns?.length ?? 0) > 0 ||
    mechs.includes("inhalation");

  const defaultFields: TransferAuditField[] = [
    {
      field: "Patient age & confirmed weight (kg)",
      status: hasWeight ? "grounded" : "missing_before_transfer",
      valueSummary: hasWeight
        ? `${caseInput.ageYears} yo, ${caseInput.weightKg} kg`
        : `${caseInput.ageYears} yo; weight_kg NOT RECORDED`,
      requirementSource: topCandidate?.transferProtocol?.sourceUrl
        ? `${topCandidate.name} Transfer Protocol`
        : "MN MHA Interfacility Transfer Form",
      sourceNum: emtalaPassage?.sourceNum,
      quote: emtalaQuote,
    },
    {
      field: "Estimated %TBSA & burn depth",
      status: caseInput.burnDepth && caseInput.burnDepth !== "unknown" ? "grounded" : "missing_before_transfer",
      valueSummary: `${caseInput.tbsaPercent}% TBSA · depth: ${caseInput.burnDepth ?? "unspecified"}`,
      requirementSource: "ABA Referral Criteria & MN MHA Form",
      sourceNum: snapshot.passages[0]?.sourceNum,
    },
    {
      field: "Mechanism & injury timing",
      status: "grounded",
      valueSummary: `${mechs.join(" + ")}${caseInput.chemicalAgent ? ` (${caseInput.chemicalAgent})` : ""} — confirm exact injury clock time for 8h fluid window`,
      requirementSource: "MN MHA Interfacility Transfer Form",
      sourceNum: emtalaPassage?.sourceNum,
    },
    {
      field: "Airway status & inhalation screening",
      status: hasAirway || caseInput.inhalationSigns !== undefined ? "grounded" : "missing_before_transfer",
      valueSummary: hasAirway
        ? `Airway alert flagged (${[caseInput.inhalationInjury ? "suspected inhalation" : "", ...(caseInput.inhalationSigns ?? [])].filter(Boolean).join(", ")})`
        : "Confirm absence of facial flash, soot, hoarseness, or stridor",
      requirementSource: "Receiving Burn Center Acceptance Criteria",
    },
    {
      field: "IV access & resuscitation fluids initiated",
      status: fluidReceipt.status === "verified_computed" ? "grounded" : "missing_before_transfer",
      valueSummary:
        fluidReceipt.status === "verified_computed"
          ? `Target start: ${fluidReceipt.first8hRateMlHr} mL/hr LR (verified AST receipt)`
          : fluidReceipt.status === "abstained_missing_weight"
            ? "Withheld pending confirmed weightKg"
            : "Routine / maintenance hydration; confirm IV patency",
      requirementSource: "Receiving Center & JTS PFC Burn CPG",
    },
    {
      field: "Current vitals, GCS, tetanus & analgesia given",
      status: "missing_before_transfer",
      valueSummary: "Verify pre-departure HR, BP, SpO2, temp, GCS, tetanus, and IV analgesia prior to physician handoff",
      requirementSource: topCandidate?.name
        ? `${topCandidate.name} Transfer Protocol + CMS EMTALA §489.24`
        : "CMS EMTALA Appendix V + MN Stat. §144.604",
      sourceNum: emtalaPassage?.sourceNum,
      quote: emtalaQuote,
    },
  ];

  // Append any extra facility-specific requiredFields not already covered
  for (const rf of topCandidate?.transferProtocol?.requiredFields ?? []) {
    const low = rf.toLowerCase();
    const covered = defaultFields.some((d) =>
      d.field.toLowerCase().includes(low.split(" ")[0] ?? ""),
    );
    if (!covered) {
      defaultFields.push({
        field: rf,
        status: "missing_before_transfer",
        valueSummary: `Confirm "${rf}" for receiving facility handoff`,
        requirementSource: `${topCandidate?.name ?? "Receiving Center"} Protocol`,
      });
    }
  }

  const groundedCount = defaultFields.filter((f) => f.status === "grounded").length;
  const missingCount = defaultFields.length - groundedCount;

  return {
    receivingHospitalName: topCandidate?.name,
    emtalaReady: missingCount <= 2,
    groundedCount,
    missingCount,
    fields: defaultFields,
  };
}

function buildDeterministicClaims(
  caseInput: CaseInput,
  burnDecision: BurnDecision,
  snapshot: EvidenceSnapshot,
): CandidateClaim[] {
  const claims: CandidateClaim[] = [];
  const usedQuotes = new Set<string>();
  const passageById = new Map(snapshot.passages.map((p) => [p.passage_id, p]));
  const mechs = allMechanisms(caseInput);

  // 1. Seed high-value claims directly from GV100 verified graph edges inside snapshot
  for (let i = 0; i < snapshot.activeGraphEdges.length && claims.length < 10; i += 1) {
    const ed = snapshot.activeGraphEdges[i]!;
    const ev = ed.evidence.find((e) => passageById.has(e.passage_id)) ?? ed.evidence[0];
    if (!ev) continue;
    const p = passageById.get(ev.passage_id);
    if (!p) continue;
    if (usedQuotes.has(ev.quote)) continue;

    // Filter out irrelevantly narrow mechanism edges if case doesn't involve them
    const edgeText = `${ed.source} ${ed.target} ${ed.conditions.join(" ")}`.toLowerCase();
    if (edgeText.includes("hydrofluoric") && !mechs.includes("chemical") && !/hf|hydrofluoric|acid/i.test(caseInput.chemicalAgent ?? "")) {
      continue;
    }
    if (edgeText.includes("lightning") && caseInput.electricalVoltage !== "lightning" && !mechs.includes("electrical")) {
      continue;
    }
    if (edgeText.includes("frostbite")) continue;

    usedQuotes.add(ev.quote);

    if (ed.relation === "do_not_do") {
      claims.push({
        id: `gv_dnd_${i}`,
        category: "contraindication",
        epistemicKind: "Contraindication",
        title: `Caution: ${ed.source}`,
        text: `Avoid / do not ${ed.source}${ed.target ? ` (${ed.target})` : ""}: ${ev.quote}`,
        condition: ed.conditions[0] ?? "",
        refs: [p.sourceNum],
        proposedQuotes: [{ sourceNum: p.sourceNum, quote: ev.quote }],
        origin: "gv100_graph",
      });
    } else if (ed.relation === "warns_red_flag") {
      claims.push({
        id: `gv_rf_${i}`,
        category: "red_flag",
        epistemicKind: "Published Rule",
        title: `Red-Flag Prompt: ${ed.source}`,
        text: `${ed.source} — ${ed.target}. Basis: "${ev.quote}"`,
        condition: ed.conditions[0] ?? "",
        refs: [p.sourceNum],
        proposedQuotes: [{ sourceNum: p.sourceNum, quote: ev.quote }],
        origin: "gv100_graph",
      });
    } else if (ed.relation === "triggers_referral" || ed.relation === "staged_before") {
      claims.push({
        id: `gv_ref_${i}`,
        category: "transfer_rule",
        epistemicKind: "Published Rule",
        title: `ABA / Transfer Criterion: ${ed.source}`,
        text: `${ed.source} (${ed.relation.replaceAll("_", " ")} -> ${ed.target}). "${ev.quote}"`,
        condition: ed.conditions[0] ?? "",
        refs: [p.sourceNum],
        proposedQuotes: [{ sourceNum: p.sourceNum, quote: ev.quote }],
        origin: "gv100_graph",
      });
    } else if (ed.relation === "recommends_procedure" || ed.relation === "antidote_for") {
      const lower = edgeText;
      const cat: CandidateClaim["category"] = /airway|intubat|bronch|oxygen|inhal/.test(lower)
        ? "airway"
        : /fluid|ringer|lactated|urine|resuscit|tbsa/.test(lower)
          ? "circulation"
          : /chemical|acid|gluconate|decon|irrigat|electr|cardiac/.test(lower)
            ? "mechanism_decon"
            : "wound_thermal";
      claims.push({
        id: `gv_proc_${i}`,
        category: cat,
        epistemicKind: "Protocol Procedure",
        title: `Stabilization: ${ed.target}`,
        text: `${ed.source} -> ${ed.target}. "${ev.quote}"`,
        condition: ed.conditions[0] ?? "",
        refs: [p.sourceNum],
        proposedQuotes: [{ sourceNum: p.sourceNum, quote: ev.quote }],
        origin: "gv100_graph",
      });
    }
  }

  // 2. Ensure core extractive fallback coverage across red flags, airway, wound/hypothermia, and contraindications
  const pickSentence = (p: SnapshotPassage, rx: RegExp): string | null => {
    const parts = p.text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim());
    for (const s of parts) {
      if (s.length >= 25 && s.length <= 280 && rx.test(s) && !usedQuotes.has(s)) {
        return s;
      }
    }
    return null;
  };

  const ensureCategory = (
    cat: CandidateClaim["category"],
    epistemicKind: CandidateClaim["epistemicKind"],
    title: string,
    rx: RegExp,
  ) => {
    if (claims.some((c) => c.category === cat)) return;
    for (const p of snapshot.passages) {
      const s = pickSentence(p, rx);
      if (s) {
        usedQuotes.add(s);
        claims.push({
          id: `ext_${cat}_${p.sourceNum}`,
          category: cat,
          epistemicKind,
          title,
          text: s,
          condition: `Applicable per ${p.doc_title}`,
          refs: [p.sourceNum],
          proposedQuotes: [{ sourceNum: p.sourceNum, quote: s }],
          origin: "extractive",
        });
        return;
      }
    }
  };

  ensureCategory(
    "contraindication",
    "Contraindication",
    "Avoid Ice / Unsafe Topicals / Hypothermia",
    /(?:do not|never|avoid)\s+[^.]*(?:ice|ointment|butter|cream|cool|hypothermia|delay)/i,
  );
  ensureCategory(
    "wound_thermal",
    "Protocol Procedure",
    "Wound Coverage & Hypothermia Prevention",
    /(?:hypothermia|dry,\s*clean|sterile|sheet|warm|covering)[^.]*(?:burn|patient|transfer)/i,
  );
  if (
    caseInput.inhalationInjury ||
    mechs.includes("inhalation") ||
    mechs.includes("flame") ||
    (caseInput.inhalationSigns?.length ?? 0) > 0
  ) {
    ensureCategory(
      "red_flag",
      "Published Rule",
      "Airway & Inhalation Red-Flag Assessment",
      /(?:stridor|hoarseness|soot|intubat|airway edema|carbon monoxide|cyanide)[^.]{10,}/i,
    );
  }
  if (burnDecision.routePolicy === "trauma_first_then_burn_center") {
    ensureCategory(
      "transfer_rule",
      "Published Rule",
      "Trauma-First Stabilization Principle",
      /(?:concomitant trauma|trauma center|greater immediate threat|life[- ]threatening)[^.]{10,}/i,
    );
  }

  return claims;
}

async function synthesizeWithGranite(
  caseInput: CaseInput,
  burnDecision: BurnDecision,
  snapshot: EvidenceSnapshot,
  candidates: RankedCandidate[],
): Promise<{
  claims: CandidateClaim[];
  hospitalRationales: Array<{ hospitalId: string; name: string; rationale: string; refs: number[] }>;
  provider: "ibm-bob-granite" | "anthropic-fallback" | "extractive-verified";
  model: string;
}> {
  if (!hasGraniteKey()) {
    return {
      claims: [],
      hospitalRationales: candidates.slice(0, 3).map((c) => ({
        hospitalId: c.hospitalId,
        name: c.name,
        rationale: c.reasoning,
        refs: snapshot.passages[0] ? [snapshot.passages[0].sourceNum] : [],
      })),
      provider: "extractive-verified",
      model: "deterministic-gv100-extractive",
    };
  }

  const evidenceBlock = snapshot.passages
    .slice(0, 12)
    .map(
      (p) =>
        `[${p.sourceNum}] ${p.doc_title} (${p.authority_tier}, p.${p.page_start}, ${p.section_path})\n${p.text}`,
    )
    .join("\n\n---\n\n");

  const system = `You are Triaggent's Clinical Decision Support Synthesizer (FDA §3060 Non-Device CDS).
Produce strictly JSON matching this schema:
{
  "claims": [
    {
      "category": "red_flag" | "airway" | "circulation" | "mechanism_decon" | "wound_thermal" | "contraindication" | "transfer_rule",
      "epistemicKind": "Published Rule" | "Protocol Procedure" | "Contraindication",
      "title": "short 3-6 word heading",
      "text": "concise clinical guidance statement (never state an unverified diagnosis or invent weight/doses)",
      "condition": "applicability condition e.g. adult >=20% TBSA or inhalation signs present",
      "refs": [1],
      "quote": "EXACT contiguous verbatim substring copied character-for-character from passage [1]"
    }
  ],
  "hospital_rationales": [
    { "hospitalId": "...", "rationale": "one grounded clinical fit sentence", "refs": [1] }
  ]
}
Rules:
- Every claim MUST cite at least one [n] and copy an exact verbatim substring in "quote".
- Never fabricate patient weight (especially never assume 70 kg when weightKg is null).
- Never use diagnostic language like "confirmed diagnosis". Use assessment prompts and stabilization steps.`;

  const user = JSON.stringify(
    {
      caseInput: {
        ageYears: caseInput.ageYears,
        weightKg: caseInput.weightKg ?? null,
        tbsaPercent: caseInput.tbsaPercent,
        mechanism: caseInput.mechanism,
        additionalMechanisms: caseInput.additionalMechanisms,
        burnDepth: caseInput.burnDepth ?? null,
        burnRegions: caseInput.burnRegions ?? [],
        electricalVoltage: caseInput.electricalVoltage ?? null,
        inhalationInjury: caseInput.inhalationInjury,
        inhalationSigns: caseInput.inhalationSigns ?? [],
        concomitantTrauma: caseInput.concomitantTrauma ?? false,
        traumaDominant: caseInput.traumaDominant ?? false,
        chemicalAgent: caseInput.chemicalAgent ?? null,
        notes: caseInput.notes ?? null,
      },
      burnDecision,
      candidates: candidates.slice(0, 3).map((c) => ({
        hospitalId: c.hospitalId,
        name: c.name,
        transportMinutes: c.transportMinutes,
        transportMode: c.transportMode,
      })),
      sources: evidenceBlock,
    },
    null,
    2,
  );

  const res = await graniteChat({
    model: GRANITE_MODELS.fast,
    temperature: 0,
    maxTokens: 1600,
    timeoutMs: 22_000,
    system,
    user,
  });

  if (!res) {
    return {
      claims: [],
      hospitalRationales: candidates.slice(0, 3).map((c) => ({
        hospitalId: c.hospitalId,
        name: c.name,
        rationale: c.reasoning,
        refs: snapshot.passages[0] ? [snapshot.passages[0].sourceNum] : [],
      })),
      provider: "extractive-verified",
      model: "deterministic-gv100-fallback",
    };
  }

  const jsonMatch = res.text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return {
      claims: [],
      hospitalRationales: [],
      provider: res.provider,
      model: res.model,
    };
  }

  try {
    const parsed = JSON.parse(jsonMatch[0]) as {
      claims?: Array<{
        category?: CandidateClaim["category"];
        epistemicKind?: CandidateClaim["epistemicKind"];
        title?: string;
        text?: string;
        condition?: string;
        refs?: number[];
        quote?: string;
      }>;
      hospital_rationales?: Array<{
        hospitalId?: string;
        rationale?: string;
        refs?: number[];
      }>;
    };

    const validClaims: CandidateClaim[] = (parsed.claims ?? [])
      .filter((c) => typeof c.text === "string" && Array.isArray(c.refs) && c.refs.length > 0)
      .slice(0, 10)
      .map((c, idx) => ({
        id: `granite_${idx}`,
        category: c.category ?? "wound_thermal",
        epistemicKind: c.epistemicKind ?? "Protocol Procedure",
        title: c.title ?? "Granite Clinical Guidance",
        text: c.text!,
        condition: c.condition ?? "",
        refs: c.refs!,
        proposedQuotes:
          typeof c.quote === "string" && c.quote.trim()
            ? [{ sourceNum: c.refs![0]!, quote: c.quote.trim() }]
            : undefined,
        origin: "granite" as const,
      }));

    const nameMap = new Map(candidates.map((c) => [c.hospitalId, c.name]));
    const hospitalRationales = (parsed.hospital_rationales ?? [])
      .filter((r) => typeof r.hospitalId === "string" && typeof r.rationale === "string")
      .map((r) => ({
        hospitalId: r.hospitalId!,
        name: nameMap.get(r.hospitalId!) ?? r.hospitalId!,
        rationale: r.rationale!,
        refs: Array.isArray(r.refs) ? r.refs : [],
      }));

    return {
      claims: validClaims,
      hospitalRationales,
      provider: res.provider,
      model: res.model,
    };
  } catch {
    return {
      claims: [],
      hospitalRationales: [],
      provider: res.provider,
      model: res.model,
    };
  }
}

function buildFocusGraph(
  caseInput: CaseInput,
  burnDecision: BurnDecision,
  snapshot: EvidenceSnapshot,
  admittedClaims: VerifiedClaim[],
  topCandidate?: RankedCandidate,
): FocusGraphPayload {
  const nodesMap = new Map<string, FocusGraphNode>();
  const edges: FocusGraphEdge[] = [];
  const passageById = new Map(snapshot.passages.map((p) => [p.passage_id, p]));

  const addNode = (node: FocusGraphNode) => {
    if (!nodesMap.has(node.id)) nodesMap.set(node.id, node);
  };

  // Column 0: Patient Findings
  const findingIds: string[] = [];
  const tbsaId = `finding_tbsa`;
  addNode({
    id: tbsaId,
    label: `${caseInput.tbsaPercent}% TBSA (${caseInput.burnDepth ?? "depth unspec."})`,
    column: 0,
    kind: "finding",
  });
  findingIds.push(tbsaId);

  const mechs = allMechanisms(caseInput);
  for (const m of mechs) {
    const id = `finding_mech_${m}`;
    addNode({
      id,
      label: `${m}${m === "electrical" && caseInput.electricalVoltage ? ` (${caseInput.electricalVoltage})` : ""}`,
      column: 0,
      kind: "finding",
    });
    findingIds.push(id);
  }
  if (caseInput.inhalationInjury || (caseInput.inhalationSigns?.length ?? 0) > 0) {
    const id = "finding_inhalation";
    addNode({ id, label: "Inhalation / airway risk", column: 0, kind: "finding" });
    findingIds.push(id);
  }
  if (caseInput.concomitantTrauma) {
    const id = "finding_trauma";
    addNode({
      id,
      label: caseInput.traumaDominant ? "Trauma (dominant threat)" : "Concomitant trauma",
      column: 0,
      kind: "finding",
    });
    findingIds.push(id);
  }
  if (caseInput.ageYears < 18) {
    const id = "finding_peds";
    addNode({ id, label: `Pediatric (${caseInput.ageYears} yo)`, column: 0, kind: "finding" });
    findingIds.push(id);
  }

  // Column 1: Triggered ABA / Decision Rules
  const ruleIds: string[] = [];
  for (const code of burnDecision.reasonCodes.slice(0, 4)) {
    const id = `rule_${code}`;
    addNode({
      id,
      label: code.replace(/_/g, " "),
      column: 1,
      kind: "rule",
      authorityTier: "1_mandatory_standard",
      sourceNum: snapshot.passages[0]?.sourceNum,
      passageId: snapshot.passages[0]?.passage_id,
    });
    ruleIds.push(id);
    edges.push({
      id: `edge_${findingIds[0]}_${id}`,
      source: findingIds[0]!,
      target: id,
      relation: "triggers_rule",
      category: "trigger",
      authorityTier: "1_mandatory_standard",
      sourceNum: snapshot.passages[0]?.sourceNum,
    });
  }

  // Column 2 & Column 3: GV100 Clinical Graph Concepts -> Verified Stabilization / Do-Not-Do
  let edgeIdx = 0;
  for (const ge of snapshot.activeGraphEdges.slice(0, 8)) {
    const ev = ge.evidence.find((e) => passageById.has(e.passage_id)) ?? ge.evidence[0];
    const sp = ev ? passageById.get(ev.passage_id) : undefined;
    const conceptId = `concept_${ge.source.slice(0, 28)}`;
    const actionId = `proc_${ge.target.slice(0, 28)}`;

    addNode({
      id: conceptId,
      label: ge.source,
      column: 2,
      kind: "concept",
      authorityTier: ge.best_authority_tier,
      sourceNum: sp?.sourceNum,
      passageId: sp?.passage_id,
    });

    const isDnd = ge.relation === "do_not_do";
    addNode({
      id: actionId,
      label: isDnd ? `DO NOT: ${ge.target}` : ge.target,
      column: 3,
      kind: isDnd ? "contraindication" : "procedure",
      authorityTier: ge.best_authority_tier,
      sourceNum: sp?.sourceNum,
      passageId: sp?.passage_id,
    });

    if (ruleIds[0]) {
      edges.push({
        id: `e_rule_concept_${edgeIdx}`,
        source: ruleIds[edgeIdx % ruleIds.length]!,
        target: conceptId,
        relation: "evaluates",
        category: "trigger",
        authorityTier: ge.best_authority_tier,
        sourceNum: sp?.sourceNum,
      });
    }

    edges.push({
      id: `e_gv_${edgeIdx}`,
      source: conceptId,
      target: actionId,
      relation: ge.relation,
      category: isDnd
        ? "do_not_do"
        : ge.relation === "triggers_referral" || ge.relation === "requires_transfer_doc"
          ? "transfer"
          : "procedure",
      condition: ge.conditions[0],
      authorityTier: ge.best_authority_tier,
      quote: ev?.quote,
      sourceNum: sp?.sourceNum,
      passageId: sp?.passage_id,
      docTitle: ev?.doc_title,
    });
    edgeIdx += 1;
  }

  // Ensure admitted claims link cleanly into Column 3 if GV100 had fewer edges
  for (const cl of admittedClaims.slice(0, 4)) {
    const id = `claim_${cl.id}`;
    addNode({
      id,
      label: cl.title,
      column: 3,
      kind: cl.category === "contraindication" ? "contraindication" : "procedure",
      sourceNum: cl.verifiedSpans[0]?.sourceNum,
      passageId: cl.verifiedSpans[0]?.passageId,
    });
  }

  // Column 4: Destination Capability & Transfer Packet
  const policyNodeId = "dest_route_policy";
  addNode({
    id: policyNodeId,
    label: `Policy: ${burnDecision.routePolicy.replaceAll("_", " ")}`,
    column: 4,
    kind: "capability",
    authorityTier: "1_mandatory_standard",
  });
  if (topCandidate) {
    const hospNodeId = "dest_top_hospital";
    addNode({
      id: hospNodeId,
      label: topCandidate.name,
      column: 4,
      kind: "transfer",
    });
    edges.push({
      id: `e_policy_hosp`,
      source: policyNodeId,
      target: hospNodeId,
      relation: "routes_to",
      category: "transfer",
    });
  }
  const transferNodeId = "dest_emtala_packet";
  addNode({
    id: transferNodeId,
    label: "EMTALA & MN MHA Transfer Audit",
    column: 4,
    kind: "transfer",
  });

  // Connect representative Column 3 nodes to Column 4 destination nodes
  const col3Nodes = Array.from(nodesMap.values()).filter((n) => n.column === 3);
  col3Nodes.slice(0, 4).forEach((n, idx) => {
    edges.push({
      id: `e_c3_dest_${idx}`,
      source: n.id,
      target: idx % 2 === 0 ? policyNodeId : transferNodeId,
      relation: "supports_handoff",
      category: "transfer",
    });
  });

  return {
    nodes: Array.from(nodesMap.values()),
    edges,
  };
}

/**
 * Full 4-stage Agentic Verified Clinical RAG Pipeline:
 * 1. Deterministic Rule Engine (ABA + Decision Table B01–B17)
 * 2. Hybrid Multi-Query BM25 + Qwen3-Embedding-8B Neighbors + GV100 Graph Traversal
 * 3. IBM Granite Clinical Synthesis & Replayable AST Math Receipts + Transfer Audit
 * 4. Flightline Verification Gate (exact_span + safety guards + isolated quote audit)
 */
export async function runClinicalTriage(
  caseInput: CaseInput,
  opts?: {
    caseId?: string;
    candidates?: RankedCandidate[];
    runIsolatedGraniteAudit?: boolean;
  },
): Promise<ClinicalTriageBundle> {
  const caseId = opts?.caseId ?? `tri_${Date.now()}`;
  const candidates = opts?.candidates ?? [];
  const topCandidate = candidates[0];
  const steps: AgentStepTelemetry[] = [];

  // Stage 1: Rule Engine
  const t1 = Date.now();
  const abaCriteria = classifyAbaCriteria(caseInput);
  const burnDecision = evaluateBurnDecision(caseInput);
  steps.push({
    step: "rule_engine",
    label: "ABA Rules & Burn Decision Table",
    status: "done",
    durationMs: Date.now() - t1,
    detail: `${burnDecision.routePolicy} (${burnDecision.reasonCodes.length} reason codes)`,
  });

  // Stage 2: Hybrid RAG + GV100 Knowledge Graph
  const t2 = Date.now();
  const snapshot = buildEvidenceSnapshot(caseInput, burnDecision, 16);
  steps.push({
    step: "hybrid_rag_graph",
    label: "Hybrid BM25 + Qwen3-8B + GV100 Graph",
    status: "done",
    durationMs: Date.now() - t2,
    detail: `Frozen ${snapshot.passages.length} passages & ${snapshot.activeGraphEdges.length} verified graph triples (${snapshot.plannerSubQueries.length} sub-queries)`,
  });

  // Stage 3: AST Math + Transfer Audit + Granite / Extractive Synthesis
  const t3 = Date.now();
  const fluidReceipt = computeFluidResuscitationReceipt(caseInput, snapshot);
  const transferAudit = buildTransferAudit(caseInput, snapshot, fluidReceipt, topCandidate);
  const unresolvedGaps = buildUnresolvedGaps(caseInput, burnDecision);

  const [graniteOut, deterministicClaims] = await Promise.all([
    synthesizeWithGranite(caseInput, burnDecision, snapshot, candidates),
    Promise.resolve(buildDeterministicClaims(caseInput, burnDecision, snapshot)),
  ]);

  const allCandidateClaims: CandidateClaim[] = [
    ...graniteOut.claims,
    ...deterministicClaims,
  ];
  steps.push({
    step: "synthesis_and_math",
    label: "Synthesis, AST Math & Transfer Audit",
    status: graniteOut.provider === "extractive-verified" ? "degraded" : "done",
    durationMs: Date.now() - t3,
    detail: `${graniteOut.provider} · fluid=${fluidReceipt.status} · ${allCandidateClaims.length} candidate claims`,
  });

  // Stage 4: Flightline Verification Gate
  const t4 = Date.now();
  const gate = await runVerificationGate(
    allCandidateClaims,
    snapshot,
    caseInput,
    burnDecision,
    fluidReceipt,
    { runIsolatedGraniteAudit: opts?.runIsolatedGraniteAudit ?? true },
  );

  // Deduplicate admitted claims by normalized text snippet
  const seenText = new Set<string>();
  const dedupedAdmitted: VerifiedClaim[] = [];
  for (const c of gate.admittedClaims) {
    const key = c.text.slice(0, 72).toLowerCase();
    if (seenText.has(key)) continue;
    seenText.add(key);
    dedupedAdmitted.push(c);
  }

  const redFlagPrompts = dedupedAdmitted.filter(
    (c) => c.category === "red_flag" || c.category === "transfer_rule",
  );
  const contraindications = dedupedAdmitted.filter(
    (c) => c.category === "contraindication",
  );
  const stabilizationProcedures = dedupedAdmitted.filter(
    (c) =>
      c.category !== "red_flag" &&
      c.category !== "transfer_rule" &&
      c.category !== "contraindication",
  );

  const focusGraph = buildFocusGraph(
    caseInput,
    burnDecision,
    snapshot,
    dedupedAdmitted,
    topCandidate,
  );

  steps.push({
    step: "flightline_verification_gate",
    label: "Flightline 2-Stage Verification Gate",
    status: "done",
    durationMs: Date.now() - t4,
    detail: `${dedupedAdmitted.length} verified claims admitted · ${gate.withheldClaims.length} withheld`,
  });

  return {
    caseId,
    generatedAt: new Date().toISOString(),
    disclaimer: CDS_DISCLAIMER,
    abaCriteria,
    burnDecision,
    steps,
    snapshot,
    fluidReceipt,
    redFlagPrompts,
    stabilizationProcedures,
    contraindications,
    unresolvedGaps,
    hospitalRationales: graniteOut.hospitalRationales,
    transferAudit,
    focusGraph,
    verificationReceipt: {
      snapshotId: snapshot.snapshotId,
      corpusSha256: snapshot.corpusSha256,
      graphStats: snapshot.graphStats,
      llmProvider: graniteOut.provider,
      llmModel: graniteOut.model,
      admittedCount: dedupedAdmitted.length,
      withheldCount: gate.withheldClaims.length,
      spanVerifiedCount: dedupedAdmitted.reduce((s, c) => s + c.verifiedSpans.length, 0),
      isolatedQuoteAuditedCount: gate.isolatedQuoteAuditedCount,
      admittedClaims: dedupedAdmitted,
      withheldClaims: gate.withheldClaims,
    },
    topCandidate,
  };
}
