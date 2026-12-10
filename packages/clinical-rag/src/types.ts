import type { AbaCriteriaVerdict, BurnDecision, RankedCandidate } from "@triaggent/shared";

/** Flightline-inspired epistemic classification for every displayed clinical item. */
export type EpistemicKind =
  | "Intake Fact"
  | "Published Rule"
  | "Protocol Procedure"
  | "Facility Requirement"
  | "Contraindication"
  | "Unresolved / Verify";

export interface CorpusPassage {
  passage_id: string;
  parent_id?: string | null;
  doc_id: string;
  doc_title: string;
  collection: string;
  authority_tier: string;
  parser_used: string;
  publisher?: string;
  edition_or_date?: string;
  source_url?: string;
  page_start: number;
  page_end?: number;
  section_path: string;
  table_header?: string | null;
  char_start: number;
  char_end: number;
  word_count: number;
  clinical_tags: string[];
  text: string;
  embed_text?: string;
}

export interface GraphEvidenceRef {
  passage_id: string;
  doc_id: string;
  doc_title: string;
  authority_tier: string;
  page_start: number;
  section_path: string;
  quote: string;
  doc_char_start: number;
  doc_char_end: number;
}

export interface ClinicalGraphNode {
  id: string;
  label: string;
  type: string;
  mention_count: number;
  collections: string[];
  best_authority_tier: string;
  sample_passages: string[];
}

export interface ClinicalGraphEdge {
  source: string;
  relation: string;
  target: string;
  conditions: string[];
  support_count: number;
  best_authority_tier: string;
  evidence: GraphEvidenceRef[];
}

export interface SnapshotPassage extends CorpusPassage {
  /** 1-indexed citation key [1]..[N] frozen inside this EvidenceSnapshot */
  sourceNum: number;
  retrievalScore: number;
  retrievalChannels: Array<"bm25" | "qwen3_neighbor" | "gv100_graph" | "authority_anchor">;
}

export interface EvidenceSnapshot {
  snapshotId: string;
  createdAt: string;
  corpusVersion: string;
  corpusSha256: string;
  graphSchema: string;
  graphStats: {
    node_count: number;
    edge_count: number;
    verified_triple_mentions: number;
    rejected_ungrounded_triples: number;
  };
  plannerSubQueries: string[];
  passages: SnapshotPassage[];
  activeGraphEdges: ClinicalGraphEdge[];
}

export interface MathOperand {
  label: string;
  value: number;
  source: "intake" | "quoted_guideline" | "constant";
  sourceNum?: number;
  quote?: string;
}

export interface MathReceipt {
  id: string;
  status: "verified_computed" | "abstained_missing_weight" | "not_indicated";
  formulaName: string;
  formulaRuleSummary: string;
  formulaSourceNum?: number;
  formulaQuote?: string;
  total24hMl?: number;
  first8hMl?: number;
  first8hRateMlHr?: number;
  next16hRateMlHr?: number;
  expressions: Array<{
    label: string;
    expression: string;
    result: string;
  }>;
  operands: MathOperand[];
  abstentionReason?: string;
  clinicalCaveat: string;
}

export interface VerifiedSpan {
  sourceNum: number;
  passageId: string;
  docTitle: string;
  authorityTier: string;
  parserUsed: string;
  pageStart: number;
  sectionPath: string;
  quote: string;
  start: number;
  end: number;
}

export type ClaimCategory =
  | "red_flag"
  | "airway"
  | "circulation"
  | "mechanism_decon"
  | "wound_thermal"
  | "contraindication"
  | "transfer_rule"
  | "unresolved";

export interface CandidateClaim {
  id: string;
  category: ClaimCategory;
  epistemicKind: EpistemicKind;
  title: string;
  text: string;
  condition?: string;
  refs: number[];
  proposedQuotes?: Array<{ sourceNum: number; quote: string }>;
  origin: "granite" | "gv100_graph" | "extractive" | "rule_engine";
}

export interface VerifiedClaim {
  id: string;
  category: ClaimCategory;
  epistemicKind: EpistemicKind;
  title: string;
  text: string;
  condition?: string;
  refs: number[];
  status: "supported" | "withheld";
  auditMethod: "deterministic_span_only" | "granite_isolated_quote_audit" | "safety_guard_rejected";
  verifiedSpans: VerifiedSpan[];
  withholdReason?: string;
  origin: "granite" | "gv100_graph" | "extractive" | "rule_engine";
}

export interface FocusGraphNode {
  id: string;
  label: string;
  column: 0 | 1 | 2 | 3 | 4;
  kind:
    | "finding"
    | "rule"
    | "concept"
    | "procedure"
    | "contraindication"
    | "capability"
    | "transfer";
  authorityTier?: string;
  sourceNum?: number;
  passageId?: string;
}

export interface FocusGraphEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  category: "trigger" | "procedure" | "do_not_do" | "transfer" | "other";
  condition?: string;
  authorityTier?: string;
  quote?: string;
  sourceNum?: number;
  passageId?: string;
  docTitle?: string;
}

export interface FocusGraphPayload {
  nodes: FocusGraphNode[];
  edges: FocusGraphEdge[];
}

export interface TransferAuditField {
  field: string;
  status: "grounded" | "missing_before_transfer";
  valueSummary: string;
  requirementSource: string;
  sourceNum?: number;
  quote?: string;
}

export interface TransferAuditResult {
  receivingHospitalName?: string;
  emtalaReady: boolean;
  groundedCount: number;
  missingCount: number;
  fields: TransferAuditField[];
}

export interface VerificationReceipt {
  snapshotId: string;
  corpusSha256: string;
  graphStats: EvidenceSnapshot["graphStats"];
  llmProvider: "ibm-bob-granite" | "anthropic-fallback" | "extractive-verified";
  llmModel: string;
  admittedCount: number;
  withheldCount: number;
  spanVerifiedCount: number;
  isolatedQuoteAuditedCount: number;
  admittedClaims: VerifiedClaim[];
  withheldClaims: VerifiedClaim[];
}

export interface AgentStepTelemetry {
  step:
    | "rule_engine"
    | "hybrid_rag_graph"
    | "synthesis_and_math"
    | "flightline_verification_gate";
  label: string;
  status: "done" | "degraded";
  durationMs: number;
  detail: string;
}

export interface ClinicalTriageBundle {
  caseId: string;
  generatedAt: string;
  disclaimer: string;
  abaCriteria: AbaCriteriaVerdict;
  burnDecision: BurnDecision;
  steps: AgentStepTelemetry[];
  snapshot: EvidenceSnapshot;
  fluidReceipt: MathReceipt;
  redFlagPrompts: VerifiedClaim[];
  stabilizationProcedures: VerifiedClaim[];
  contraindications: VerifiedClaim[];
  unresolvedGaps: string[];
  hospitalRationales: Array<{
    hospitalId: string;
    name: string;
    rationale: string;
    refs: number[];
  }>;
  transferAudit: TransferAuditResult;
  focusGraph: FocusGraphPayload;
  verificationReceipt: VerificationReceipt;
  topCandidate?: RankedCandidate;
}
