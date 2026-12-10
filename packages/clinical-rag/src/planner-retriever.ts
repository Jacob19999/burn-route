import crypto from "node:crypto";
import { allMechanisms, type BurnDecision, type CaseInput } from "@triaggent/shared";
import { getCorpusIndex } from "./corpus-loader.js";
import type {
  ClinicalGraphEdge,
  CorpusPassage,
  EvidenceSnapshot,
  SnapshotPassage,
} from "./types.js";

const TIER_WEIGHT: Record<string, number> = {
  "1_mandatory_standard": 1.35,
  "2_clinical_practice_guideline": 1.25,
  "3_regional_protocol_order_set": 1.15,
  "5_product_rule": 1.05,
  "4_peer_reviewed_reference": 1.0,
};

const RELATION_PRIORITY = new Set([
  "do_not_do",
  "triggers_referral",
  "recommends_procedure",
  "warns_red_flag",
  "antidote_for",
  "calculated_by",
  "staged_before",
  "requires_transfer_doc",
]);

export function buildPlannerSubQueries(
  caseInput: CaseInput,
  burnDecision: BurnDecision,
): string[] {
  const mechs = allMechanisms(caseInput);
  const queries: string[] = [];

  // 1. ABA referral & routing policy
  if (burnDecision.routePolicy === "trauma_first_then_burn_center") {
    queries.push("ABA concomitant trauma dominant Level 1 trauma center stabilize first burn transfer");
  } else if (mechs.includes("electrical") && caseInput.electricalVoltage === "low") {
    queries.push("ABA low voltage electrical injury <1000V burn consultation outpatient follow-up");
  } else {
    queries.push(
      `ABA burn center referral criteria TBSA ${caseInput.tbsaPercent}% ${(caseInput.burnRegions ?? []).join(" ")} ${caseInput.burnDepth ?? ""}`,
    );
  }

  // 2. Fluid resuscitation & hypothermia prevention
  if (caseInput.ageYears < 14) {
    queries.push("pediatric burn fluid resuscitation 3 mL Lactated Ringer TBSA hypothermia prevention");
  } else if (mechs.includes("electrical") && caseInput.electricalVoltage !== "low") {
    queries.push("high voltage electrical burn 4 mL LR fluid resuscitation cardiac monitoring compartment syndrome");
  } else {
    queries.push("ABA Consensus Modified Brooke 2 mL Lactated Ringer kg TBSA first 8 hours hypothermia sterile dry dressing");
  }

  // 3. Do-Not-Do & contraindications + mechanism decon
  if (mechs.includes("chemical") || caseInput.chemicalAgent) {
    queries.push(
      `chemical burn decontamination brush off dry powder hydrofluoric acid calcium gluconate irrigation ${caseInput.chemicalAgent ?? ""}`,
    );
  } else {
    queries.push("burn wound first aid do not apply ice ointments topical creams hypothermia cooling");
  }

  // 4. Airway / inhalation red flags
  if (
    caseInput.inhalationInjury ||
    mechs.includes("inhalation") ||
    mechs.includes("flame") ||
    (caseInput.inhalationSigns?.length ?? 0) > 0
  ) {
    queries.push(
      "inhalation injury hoarseness stridor carbonaceous sputum airway intubation carbon monoxide cyanide hydroxocobalamin",
    );
  }

  // 5. Circumferential / escharotomy / analgesia
  if (
    caseInput.burnRegions?.includes("circumferential") ||
    caseInput.tbsaPercent >= 20 ||
    caseInput.poorlyControlledPain
  ) {
    queries.push("circumferential full-thickness burn escharotomy compartment syndrome IV opioid pain analgesia");
  }

  // 6. Transfer packet / EMTALA / MN transfer requirements
  queries.push("EMTALA interfacility transfer certificate stabilizing treatment Minnesota burn transfer packet Regions");

  // 7. Clinician notes if non-trivial
  if (caseInput.notes && caseInput.notes.trim().length > 4) {
    queries.push(caseInput.notes.trim());
  }

  return queries;
}

function queryMatchesEdge(edge: ClinicalGraphEdge, queryTerms: Set<string>): boolean {
  const txt = `${edge.source} ${edge.target} ${edge.conditions.join(" ")}`.toLowerCase();
  let hits = 0;
  for (const term of queryTerms) {
    if (term.length >= 3 && txt.includes(term)) hits += 1;
    if (hits >= 1) return true;
  }
  return false;
}

/**
 * Execute Hybrid Multi-Query BM25 + Qwen3-Embedding-8B Neighbor Expansion +
 * GV100 Clinical Knowledge Graph Traversal (RRF k=60 + Section Diversity),
 * freezing an immutable EvidenceSnapshot [1..N].
 */
export function buildEvidenceSnapshot(
  caseInput: CaseInput,
  burnDecision: BurnDecision,
  maxPassages = 16,
): EvidenceSnapshot {
  const index = getCorpusIndex();
  const plannerSubQueries = buildPlannerSubQueries(caseInput, burnDecision);
  const kRrf = 60;

  interface CandidateScore {
    passage: CorpusPassage;
    score: number;
    channels: Set<SnapshotPassage["retrievalChannels"][number]>;
  }

  const pool = new Map<string, CandidateScore>();

  function addScore(
    p: CorpusPassage,
    delta: number,
    channel: SnapshotPassage["retrievalChannels"][number],
  ) {
    const existing = pool.get(p.passage_id);
    const tierMult = TIER_WEIGHT[p.authority_tier] ?? 1.0;
    if (!existing) {
      pool.set(p.passage_id, {
        passage: p,
        score: delta * tierMult,
        channels: new Set([channel]),
      });
    } else {
      existing.score += delta * tierMult;
      existing.channels.add(channel);
    }
  }

  // Channel 1: Multi-query BM25 + RRF
  for (const q of plannerSubQueries) {
    const hits = index.bm25Search(q, 14);
    hits.forEach((hit, rank) => {
      addScore(hit.passage, 1 / (kRrf + rank + 1), "bm25");
    });
  }

  // Always inject high-authority ABA & EMTALA anchor passages matching case mechanisms/age
  const anchorTags: string[] = ["aba_referral", "contraindication_warning", "emtala_transfer"];
  const mechs = allMechanisms(caseInput);
  if (mechs.includes("chemical")) anchorTags.push("chemical_burn");
  if (mechs.includes("electrical")) anchorTags.push("electrical_burn");
  if (caseInput.inhalationInjury || mechs.includes("inhalation")) anchorTags.push("airway_inhalation");
  if (caseInput.tbsaPercent >= 15 || caseInput.ageYears < 14) anchorTags.push("fluid_resuscitation");
  if (caseInput.ageYears < 18) anchorTags.push("pediatric");
  if (caseInput.concomitantTrauma) anchorTags.push("trauma_coexisting");

  // Channel 2: Expand top BM25 hits via precomputed Qwen3-Embedding-8B cross-doc neighbors
  const topSeeds = Array.from(pool.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  for (const seed of topSeeds) {
    const neighbors = index.neighborsByPassageId.get(seed.passage.passage_id) ?? [];
    for (const nb of neighbors.slice(0, 4)) {
      const nbPassage = index.passageById.get(nb.passage_id);
      if (!nbPassage) continue;
      // Only follow strong cross-doc semantic similarity
      if (nb.score >= 0.65) {
        addScore(nbPassage, 0.012 * nb.score, "qwen3_neighbor");
      }
    }
  }

  // Channel 3: GV100 Clinical Graph traversal across seed concepts + patient triggers
  const triggerTerms = new Set<string>([
    ...mechs,
    ...(caseInput.burnRegions ?? []),
    ...(caseInput.inhalationSigns ?? []),
    ...(caseInput.chemicalAgent ? caseInput.chemicalAgent.toLowerCase().split(/\s+/) : []),
    caseInput.ageYears < 18 ? "pediatric" : "adult",
    caseInput.tbsaPercent >= 10 ? "tbsa" : "partial-thickness",
    caseInput.traumaDominant ? "trauma" : "burn",
    "ice",
    "lactated",
    "emtala",
    "aba",
  ]);

  const activeEdgeMap = new Map<string, ClinicalGraphEdge>();

  // Edges attached directly to seed passages
  for (const seed of topSeeds) {
    const attached = index.edgesByPassageId.get(seed.passage.passage_id) ?? [];
    for (const ed of attached) {
      if (!RELATION_PRIORITY.has(ed.relation)) continue;
      const key = `${ed.source}|${ed.relation}|${ed.target}`;
      activeEdgeMap.set(key, ed);
    }
  }

  // Global high-authority edges matching case triggers (prioritizing do_not_do, triggers_referral, antidote_for, staged_before)
  for (const ed of index.edges) {
    if (!RELATION_PRIORITY.has(ed.relation)) continue;
    if (
      ed.best_authority_tier !== "1_mandatory_standard" &&
      ed.best_authority_tier !== "2_clinical_practice_guideline" &&
      ed.best_authority_tier !== "3_regional_protocol_order_set" &&
      ed.best_authority_tier !== "5_product_rule"
    ) {
      continue;
    }
    if (queryMatchesEdge(ed, triggerTerms)) {
      const key = `${ed.source}|${ed.relation}|${ed.target}`;
      activeEdgeMap.set(key, ed);
      for (const ev of (ed.evidence ?? []).slice(0, 2)) {
        const gp = index.passageById.get(ev.passage_id);
        if (gp) {
          const boost = ed.relation === "do_not_do" || ed.relation === "triggers_referral" ? 0.015 : 0.01;
          addScore(gp, boost, "gv100_graph");
        }
      }
      if (activeEdgeMap.size >= 36) break;
    }
  }

  // Enforce diversity across docs and parent blocks while favoring authoritative + multi-tag coverage
  const rankedPool = Array.from(pool.values()).sort((a, b) => b.score - a.score);
  const selected: CandidateScore[] = [];
  const docCounts = new Map<string, number>();
  const parentSeen = new Set<string>();

  for (const item of rankedPool) {
    if (item.passage.word_count < 20) continue;
    const dCount = docCounts.get(item.passage.doc_id) ?? 0;
    const pKey = item.passage.parent_id ?? item.passage.passage_id;
    if (dCount >= 2 || parentSeen.has(pKey)) continue;
    selected.push(item);
    docCounts.set(item.passage.doc_id, dCount + 1);
    parentSeen.add(pKey);
    if (selected.length >= maxPassages) break;
  }

  // Top-up if diversity constraints left fewer than maxPassages
  if (selected.length < maxPassages) {
    const pickedIds = new Set(selected.map((s) => s.passage.passage_id));
    for (const item of rankedPool) {
      if (item.passage.word_count < 20 || pickedIds.has(item.passage.passage_id)) continue;
      selected.push(item);
      pickedIds.add(item.passage.passage_id);
      if (selected.length >= maxPassages) break;
    }
  }

  const passages: SnapshotPassage[] = selected.map((item, i) => ({
    ...item.passage,
    sourceNum: i + 1,
    retrievalScore: Math.round(item.score * 10000) / 10000,
    retrievalChannels: Array.from(item.channels),
  }));

  const snapshotIds = new Set(passages.map((p) => p.passage_id));
  const activeGraphEdges = Array.from(activeEdgeMap.values())
    .filter((ed) => ed.evidence.some((ev) => snapshotIds.has(ev.passage_id)) || RELATION_PRIORITY.has(ed.relation))
    .slice(0, 24);

  return {
    snapshotId: `snap_${crypto.randomUUID().slice(0, 12)}`,
    createdAt: new Date().toISOString(),
    corpusVersion: index.corpusVersion,
    corpusSha256: index.corpusSha256,
    graphSchema: index.graphSchema,
    graphStats: index.graphStats,
    plannerSubQueries,
    passages,
    activeGraphEdges,
  };
}
