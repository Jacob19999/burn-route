"use client";

import { useState, type ReactNode } from "react";
import type {
  ClinicalTriageBundle,
  EpistemicKind,
  SnapshotPassage,
  VerifiedClaim,
} from "@triaggent/clinical-rag/types";
import type { BurnDecision, StagedTransferPlan } from "@triaggent/shared";
import { AlertIcon, Badge, Button, Card, CheckIcon, SectionLabel } from "../components/ui";
import { ProtocolGraphView } from "./ProtocolGraphView";
import { SourceReaderDrawer, type SourceReaderSelection } from "./SourceReaderDrawer";

type TabId = "routing" | "stabilization" | "evidence";

const EPISTEMIC_TONE: Record<EpistemicKind, "go" | "warn" | "stop" | "info" | "neutral" | "emergency"> = {
  "Intake Fact": "neutral",
  "Published Rule": "info",
  "Protocol Procedure": "go",
  "Facility Requirement": "emergency",
  "Contraindication": "stop",
  "Unresolved / Verify": "warn",
};

function ClaimCard({
  claim,
  onOpenSource,
}: {
  claim: VerifiedClaim;
  onOpenSource: (sourceNum: number, quote?: string) => void;
}) {
  const isDnd = claim.epistemicKind === "Contraindication";
  return (
    <div
      className={`rounded-clinical border p-4 ${
        isDnd
          ? "border-stop-200 bg-stop-50/70"
          : "border-ink-100 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={EPISTEMIC_TONE[claim.epistemicKind]} size="sm">
            {claim.epistemicKind}
          </Badge>
          {claim.condition && (
            <Badge tone="neutral" size="sm">If: {claim.condition}</Badge>
          )}
        </div>
        <span className="font-mono text-[10px] text-ink-400">
          {claim.auditMethod === "granite_isolated_quote_audit"
            ? "Granite Quote Audit ✓"
            : "Verbatim Span ✓"}
        </span>
      </div>
      <div className="mt-2 font-display text-[14px] font-semibold text-ink-900">
        {claim.title}
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-700">{claim.text}</p>
      {claim.verifiedSpans.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {claim.verifiedSpans.map((sp, i) => (
            <button
              key={`${sp.passageId}_${i}`}
              type="button"
              onClick={() => onOpenSource(sp.sourceNum, sp.quote)}
              className="inline-flex items-center gap-1 rounded-full border border-emergency-200 bg-emergency-50 px-2.5 py-0.5 text-[11px] font-semibold text-emergency-800 hover:bg-emergency-100"
            >
              <span>[{sp.sourceNum}]</span>
              <span className="max-w-[210px] truncate">{sp.docTitle}</span>
              <span className="font-mono text-[10px] text-emergency-600">p.{sp.pageStart}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TriageCommandTabs({
  caseId,
  triage,
  triageLoading,
  triageError,
  burnDecision,
  stagedTransfer,
  routingContent,
  confirmedHospitalId,
  onSignedOff,
}: {
  caseId: string;
  triage: ClinicalTriageBundle | null;
  triageLoading: boolean;
  triageError: string | null;
  burnDecision?: BurnDecision;
  stagedTransfer?: StagedTransferPlan;
  routingContent: ReactNode;
  confirmedHospitalId?: string | null;
  onSignedOff?: (receiptId: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<TabId>("routing");
  const [drawerSel, setDrawerSel] = useState<SourceReaderSelection | null>(null);

  // Clinician CDS Sign-off state
  const [clinicianName, setClinicianName] = useState("");
  const [decisionConfirmed, setDecisionConfirmed] = useState(false);
  const [stabilizationReviewed, setStabilizationReviewed] = useState(false);
  const [signoffNotes, setSignoffNotes] = useState("");
  const [signoffBusy, setSignoffBusy] = useState(false);
  const [signoffReceipt, setSignoffReceipt] = useState<{
    receiptId: string;
    signedAt: string;
    clinicianName: string;
    mode: string;
  } | null>(null);
  const [signoffError, setSignoffError] = useState<string | null>(null);

  function openSourceByNum(sourceNum: number, quote?: string) {
    if (!triage) return;
    const p = triage.snapshot.passages.find((x) => x.sourceNum === sourceNum);
    if (!p) return;
    setDrawerSel({
      passage: p,
      highlightSpan: quote ? { quote } : undefined,
    });
  }

  async function submitSignoff() {
    if (!triage || !clinicianName.trim()) return;
    setSignoffBusy(true);
    setSignoffError(null);
    try {
      const res = await fetch("/api/triage/signoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          caseId,
          snapshotId: triage.snapshot.snapshotId,
          corpusSha256: triage.snapshot.corpusSha256,
          clinicianName: clinicianName.trim(),
          decisionConfirmed,
          stabilizationReviewed,
          overrideHospitalId: confirmedHospitalId ?? undefined,
          notes: signoffNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setSignoffReceipt({
        receiptId: data.receiptId,
        signedAt: data.signedAt,
        clinicianName: data.clinicianName,
        mode: data.mode,
      });
      onSignedOff?.(data.receiptId);
    } catch (err) {
      setSignoffError(err instanceof Error ? err.message : String(err));
    } finally {
      setSignoffBusy(false);
    }
  }

  const effectiveDecision = triage?.burnDecision ?? burnDecision;

  return (
    <div className="space-y-4">
      {/* Route Policy Decision Banner */}
      {effectiveDecision && (
        <Card
          padding="md"
          className={`border ${
            effectiveDecision.routePolicy === "trauma_first_then_burn_center"
              ? "border-stop-200 bg-stop-50/70"
              : effectiveDecision.referralLevel === "transfer_now"
                ? "border-emergency-200 bg-emergency-50/60"
                : "border-nav-200 bg-nav-50/60"
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    effectiveDecision.routePolicy === "trauma_first_then_burn_center"
                      ? "stop"
                      : effectiveDecision.referralLevel === "transfer_now"
                        ? "emergency"
                        : "info"
                  }
                  size="sm"
                >
                  {effectiveDecision.routePolicy.replaceAll("_", " ")}
                </Badge>
                <Badge tone="neutral" size="sm">
                  Urgency: {effectiveDecision.transportUrgency}
                </Badge>
                <Badge tone="neutral" size="sm">
                  Level: {effectiveDecision.referralLevel.replaceAll("_", " ")}
                </Badge>
              </div>
              <div className="font-display text-[15px] font-semibold text-ink-900">
                {effectiveDecision.summary}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {effectiveDecision.reasonCodes.map((rc) => (
                  <button
                    key={rc}
                    type="button"
                    onClick={() => {
                      if (triage?.snapshot.passages[0]) openSourceByNum(triage.snapshot.passages[0].sourceNum);
                    }}
                    className="rounded-md border border-ink-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-700 hover:border-emergency-300"
                  >
                    {rc}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {stagedTransfer?.active && stagedTransfer.leg1 && (
            <div className="mt-3 grid gap-2 rounded-xl border border-stop-200 bg-white p-3 text-[12px] sm:grid-cols-2">
              <div>
                <div className="font-bold text-stop-700">{stagedTransfer.leg1.role}</div>
                <div className="font-semibold text-ink-900">{stagedTransfer.leg1.name}</div>
                <div className="text-ink-500">
                  ~{stagedTransfer.leg1.transportMinutes} min ({stagedTransfer.leg1.transportMode})
                </div>
              </div>
              {stagedTransfer.leg2 && (
                <div>
                  <div className="font-bold text-emergency-700">{stagedTransfer.leg2.role}</div>
                  <div className="font-semibold text-ink-900">{stagedTransfer.leg2.name}</div>
                  <div className="text-ink-500">
                    ~{stagedTransfer.leg2.transportMinutes} min ({stagedTransfer.leg2.transportMode}) post-trauma stabilization
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Agent Pipeline Telemetry Strip */}
      <div className="rounded-clinical border border-ink-100 bg-white px-4 py-3 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionLabel>4-Stage Agentic Verified Clinical Pipeline</SectionLabel>
          {triageLoading && (
            <span className="text-[11px] font-semibold text-emergency-700">
              Running Hybrid RAG + GV100 Graph + Flightline Verifier…
            </span>
          )}
          {triageError && (
            <span className="text-[11px] text-stop-700">Clinical RAG warning: {triageError}</span>
          )}
        </div>
        {triage && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {triage.steps.map((s, idx) => (
              <div
                key={s.step}
                className="rounded-xl border border-ink-100 bg-canvas-50 px-3 py-2 text-[11px]"
              >
                <div className="flex items-center justify-between font-semibold text-ink-800">
                  <span>{idx + 1}. {s.label}</span>
                  <span className="font-mono text-[10px] text-go-700">{s.durationMs}ms</span>
                </div>
                <div className="mt-0.5 line-clamp-2 text-[10px] text-ink-500">{s.detail}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3-Tab Workspace Switcher */}
      <div className="flex flex-wrap gap-2 rounded-clinical border border-ink-100 bg-canvas-100 p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab("routing")}
          className={`min-h-[40px] flex-1 rounded-xl px-4 py-2 text-[13px] font-semibold transition ${
            activeTab === "routing"
              ? "bg-white text-ink-900 shadow-sm"
              : "text-ink-600 hover:text-ink-900"
          }`}
        >
          1. Routing &amp; Transport
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("stabilization")}
          className={`min-h-[40px] flex-1 rounded-xl px-4 py-2 text-[13px] font-semibold transition ${
            activeTab === "stabilization"
              ? "bg-white text-ink-900 shadow-sm"
              : "text-ink-600 hover:text-ink-900"
          }`}
        >
          2. Stabilization &amp; Red-Flag Copilot
          {triage ? ` (${triage.stabilizationProcedures.length + triage.redFlagPrompts.length + triage.contraindications.length})` : ""}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("evidence")}
          className={`min-h-[40px] flex-1 rounded-xl px-4 py-2 text-[13px] font-semibold transition ${
            activeTab === "evidence"
              ? "bg-white text-ink-900 shadow-sm"
              : "text-ink-600 hover:text-ink-900"
          }`}
        >
          3. Evidence Trace &amp; Protocol Graph
          {triage ? ` (${triage.verificationReceipt.admittedCount} ✓)` : ""}
        </button>
      </div>

      {/* TAB 1: Existing Routing & Transport */}
      {activeTab === "routing" && routingContent}

      {/* TAB 2: Stabilization & Red-Flag Copilot */}
      {activeTab === "stabilization" && (
        <div className="space-y-4">
          {!triage ? (
            <Card padding="md" className="text-[13px] text-ink-500">
              {triageLoading ? "Retrieving verified stabilization protocols and computing AST math receipts…" : "Submit a case to generate sourced stabilization prompts."}
            </Card>
          ) : (
            <>
              {/* FDA §3060 Banner */}
              <Card padding="sm" className="border border-nav-200 bg-nav-50/70">
                <div className="flex items-start gap-2.5 text-[12px] text-nav-900">
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-nav-700" />
                  <div>
                    <strong>Non-Device Clinical Decision Support (FDA 21st Century Cures Act §3060):</strong>{" "}
                    {triage.disclaimer}
                  </div>
                </div>
              </Card>

              {/* Fluid Resuscitation Replayable AST Math Receipt */}
              <Card
                padding="md"
                className={`border ${
                  triage.fluidReceipt.status === "abstained_missing_weight"
                    ? "border-warn-300 bg-warn-50/70"
                    : triage.fluidReceipt.status === "verified_computed"
                      ? "border-go-200 bg-go-50/40"
                      : "border-ink-100 bg-white"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <SectionLabel>Replayable AST Fluid Resuscitation Receipt</SectionLabel>
                    <h3 className="mt-1 font-display text-[17px] font-semibold text-ink-900">
                      {triage.fluidReceipt.formulaName}
                    </h3>
                  </div>
                  <Badge
                    tone={
                      triage.fluidReceipt.status === "verified_computed"
                        ? "go"
                        : triage.fluidReceipt.status === "abstained_missing_weight"
                          ? "warn"
                          : "neutral"
                    }
                  >
                    {triage.fluidReceipt.status === "verified_computed"
                      ? "AST Math Verified ✓"
                      : triage.fluidReceipt.status === "abstained_missing_weight"
                        ? "Safely Abstained — Weight Missing"
                        : "Formula Not Indicated"}
                  </Badge>
                </div>

                <p className="mt-1.5 text-[13px] text-ink-700">
                  {triage.fluidReceipt.formulaRuleSummary}
                </p>

                {triage.fluidReceipt.status === "abstained_missing_weight" && (
                  <div className="mt-3 rounded-xl border border-warn-300 bg-white p-3.5 text-[13px] font-medium text-warn-900">
                    {triage.fluidReceipt.abstentionReason}
                  </div>
                )}

                {triage.fluidReceipt.status === "verified_computed" && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-4">
                    <div className="rounded-xl border border-go-200 bg-white p-3">
                      <div className="text-[11px] font-semibold text-ink-500">24h Total LR</div>
                      <div className="font-display text-[20px] font-bold text-ink-900">
                        {triage.fluidReceipt.total24hMl?.toLocaleString()} mL
                      </div>
                    </div>
                    <div className="rounded-xl border border-go-200 bg-white p-3">
                      <div className="text-[11px] font-semibold text-ink-500">First 8h Volume</div>
                      <div className="font-display text-[20px] font-bold text-ink-900">
                        {triage.fluidReceipt.first8hMl?.toLocaleString()} mL
                      </div>
                    </div>
                    <div className="rounded-xl border border-emergency-200 bg-emergency-50 p-3">
                      <div className="text-[11px] font-semibold text-emergency-800">Hours 0–8 Rate</div>
                      <div className="font-display text-[20px] font-bold text-emergency-800">
                        {triage.fluidReceipt.first8hRateMlHr} mL/hr
                      </div>
                    </div>
                    <div className="rounded-xl border border-ink-100 bg-white p-3">
                      <div className="text-[11px] font-semibold text-ink-500">Hours 8–24 Rate</div>
                      <div className="font-display text-[20px] font-bold text-ink-900">
                        {triage.fluidReceipt.next16hRateMlHr} mL/hr
                      </div>
                    </div>
                  </div>
                )}

                {triage.fluidReceipt.expressions.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {triage.fluidReceipt.expressions.map((ex) => (
                      <div
                        key={ex.label}
                        className="rounded-lg border border-ink-100 bg-white px-2.5 py-1 font-mono text-[11px] text-ink-700"
                      >
                        {ex.label}: <span className="font-semibold">{ex.expression}</span> ={" "}
                        <span className="font-bold text-go-700">{ex.result}</span>
                      </div>
                    ))}
                  </div>
                )}

                {triage.fluidReceipt.formulaSourceNum && (
                  <div className="mt-2.5 flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        openSourceByNum(
                          triage.fluidReceipt.formulaSourceNum!,
                          triage.fluidReceipt.formulaQuote,
                        )
                      }
                      className="rounded-full border border-emergency-200 bg-emergency-50 px-2.5 py-0.5 font-semibold text-emergency-800"
                    >
                      Inspect Formula Quote [{triage.fluidReceipt.formulaSourceNum}]
                    </button>
                    <span className="text-ink-500">{triage.fluidReceipt.clinicalCaveat}</span>
                  </div>
                )}
              </Card>

              {/* Red-Flag Assessment Prompts + Unresolved Exam Gaps */}
              <div className="grid gap-4 lg:grid-cols-2">
                <Card padding="md">
                  <SectionLabel tone="accent">Sourced Red-Flag &amp; ABA Rule Prompts</SectionLabel>
                  <div className="mt-3 space-y-2.5">
                    {triage.redFlagPrompts.length === 0 ? (
                      <p className="text-[12px] text-ink-500">
                        No acute red-flag prompts verified beyond baseline rule table.
                      </p>
                    ) : (
                      triage.redFlagPrompts.map((c) => (
                        <ClaimCard key={c.id} claim={c} onOpenSource={openSourceByNum} />
                      ))
                    )}
                  </div>
                </Card>

                <Card padding="md">
                  <SectionLabel>Unresolved / Confirm on Physical Exam</SectionLabel>
                  <div className="mt-3 space-y-2">
                    {triage.unresolvedGaps.map((gap, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 rounded-clinical border border-warn-200 bg-warn-50/70 px-3 py-2 text-[12px] text-ink-800"
                      >
                        <Badge tone="warn" size="sm">Unresolved</Badge>
                        <span>{gap}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>

              {/* Do-Not-Do Contraindications */}
              {triage.contraindications.length > 0 && (
                <Card padding="md" className="border border-stop-200">
                  <SectionLabel>Do-Not-Do Contraindications &amp; Safety Warnings</SectionLabel>
                  <div className="mt-3 grid gap-2.5 md:grid-cols-2">
                    {triage.contraindications.map((c) => (
                      <ClaimCard key={c.id} claim={c} onOpenSource={openSourceByNum} />
                    ))}
                  </div>
                </Card>
              )}

              {/* Ordered Stabilization Procedures */}
              <Card padding="md">
                <SectionLabel>Verified Pre-Transfer Stabilization Reference</SectionLabel>
                <div className="mt-3 grid gap-2.5 md:grid-cols-2">
                  {triage.stabilizationProcedures.map((c) => (
                    <ClaimCard key={c.id} claim={c} onOpenSource={openSourceByNum} />
                  ))}
                </div>
              </Card>

              {/* EMTALA / MN MHA Transfer Gap Audit */}
              <Card padding="md">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <SectionLabel>Transfer Paperwork &amp; EMTALA Readiness Audit</SectionLabel>
                    <div className="mt-0.5 text-[12px] text-ink-500">
                      {triage.transferAudit.receivingHospitalName
                        ? `Audited against ${triage.transferAudit.receivingHospitalName} + MN MHA Transfer Form`
                        : "Audited against MN MHA Interfacility Transfer Form & CMS EMTALA Appendix V"}
                    </div>
                  </div>
                  <Badge tone={triage.transferAudit.missingCount === 0 ? "go" : "warn"}>
                    {triage.transferAudit.groundedCount} grounded · {triage.transferAudit.missingCount} confirm before call
                  </Badge>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {triage.transferAudit.fields.map((f, i) => (
                    <div
                      key={i}
                      className={`rounded-xl border px-3 py-2 text-[12px] ${
                        f.status === "grounded"
                          ? "border-go-200 bg-go-50/40"
                          : "border-warn-200 bg-warn-50/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-ink-900">
                        <span>{f.field}</span>
                        <Badge tone={f.status === "grounded" ? "go" : "warn"} size="sm">
                          {f.status === "grounded" ? "Ready" : "Confirm"}
                        </Badge>
                      </div>
                      <div className="mt-1 text-ink-700">{f.valueSummary}</div>
                      <div className="mt-0.5 text-[10px] text-ink-500">
                        Basis: {f.requirementSource}
                        {f.sourceNum && (
                          <button
                            type="button"
                            onClick={() => openSourceByNum(f.sourceNum!, f.quote)}
                            className="ml-1.5 font-mono font-bold text-emergency-700 underline"
                          >
                            [{f.sourceNum}]
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              {/* Clinician / Medical Control Verification & Sign-Off Bar */}
              <Card padding="md" className="border border-ink-200 bg-canvas-50">
                <SectionLabel>Clinician / Medical Control Review &amp; Sign-Off</SectionLabel>
                {signoffReceipt ? (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-go-200 bg-go-50 px-4 py-3 text-[13px] text-go-900">
                    <div className="flex items-center gap-2">
                      <CheckIcon className="h-5 w-5 text-go-700" />
                      <div>
                        <strong>Signed off by {signoffReceipt.clinicianName}</strong> · Receipt{" "}
                        <span className="font-mono text-[12px]">{signoffReceipt.receiptId}</span> ({signoffReceipt.mode})
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 grid gap-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        value={clinicianName}
                        onChange={(e) => setClinicianName(e.target.value)}
                        placeholder="Attending / Medical Control Physician name"
                        className="input bg-white"
                      />
                      <input
                        type="text"
                        value={signoffNotes}
                        onChange={(e) => setSignoffNotes(e.target.value)}
                        placeholder="Optional Medical Control / EMS override note"
                        className="input bg-white"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-[12px] text-ink-800">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={decisionConfirmed}
                          onChange={(e) => setDecisionConfirmed(e.target.checked)}
                          className="h-4 w-4 accent-go-600"
                        />
                        <span>Destination &amp; route policy approved</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={stabilizationReviewed}
                          onChange={(e) => setStabilizationReviewed(e.target.checked)}
                          className="h-4 w-4 accent-go-600"
                        />
                        <span>Fluid math / unresolved exam gaps reviewed</span>
                      </label>
                      <Button
                        type="button"
                        variant="go"
                        size="sm"
                        disabled={!clinicianName.trim() || (!decisionConfirmed && !stabilizationReviewed) || signoffBusy}
                        onClick={submitSignoff}
                      >
                        {signoffBusy ? "Recording…" : "Record Clinician Sign-Off"}
                      </Button>
                    </div>
                    {signoffError && <div className="text-[12px] text-stop-700">{signoffError}</div>}
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      )}

      {/* TAB 3: Evidence Trace & Protocol Graph */}
      {activeTab === "evidence" && (
        <div className="space-y-4">
          {!triage ? (
            <Card padding="md" className="text-[13px] text-ink-500">
              Submit a case to inspect the GV100 Protocol Graph and Flightline Verification Receipt.
            </Card>
          ) : (
            <>
              <ProtocolGraphView
                focusGraph={triage.focusGraph}
                receipt={triage.verificationReceipt}
                onOpenSource={openSourceByNum}
              />

              {/* Frozen Snapshot Passages Directory */}
              <Card padding="md">
                <SectionLabel>Frozen Evidence Snapshot ({triage.snapshot.passages.length} passages)</SectionLabel>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {triage.snapshot.passages.map((p: SnapshotPassage) => (
                    <button
                      key={p.passage_id}
                      type="button"
                      onClick={() => setDrawerSel({ passage: p })}
                      className="rounded-xl border border-ink-100 bg-canvas-50/70 p-3 text-left transition hover:border-emergency-300 hover:bg-white"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-emergency-700">
                          [{p.sourceNum}] · p.{p.page_start}
                        </span>
                        <span className="text-[10px] font-medium text-ink-400">
                          {p.parser_used} · {p.retrievalChannels.join("+")}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-1 text-[12px] font-semibold text-ink-900">
                        {p.doc_title}
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-[11px] text-ink-600">{p.text}</div>
                    </button>
                  ))}
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {triage && (
        <SourceReaderDrawer
          selection={drawerSel}
          snapshot={triage.snapshot}
          onClose={() => setDrawerSel(null)}
        />
      )}
    </div>
  );
}
