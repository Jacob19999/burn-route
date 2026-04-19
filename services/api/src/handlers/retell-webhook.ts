import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseService } from "@triaggent/shared";
import { ok, bad } from "../lib/response.js";

// Retell posts lifecycle events to this endpoint per the Retell docs
// (call_started, call_ended, call_analyzed). We record each to call_log and,
// when call_analyzed carries a structured outcome, upsert a capacity_signal
// so the cascade can short-circuit next time.
//
// Signature verification per https://docs.retellai.com/features/webhooks
// HMAC-SHA256 over the raw body, hex, compared in constant time.

interface RetellCallEvent {
  event?: "call_started" | "call_ended" | "call_analyzed";
  call?: {
    call_id: string;
    agent_id?: string;
    from_number?: string;
    to_number?: string;
    start_timestamp?: number;
    end_timestamp?: number;
    duration_ms?: number;
    recording_url?: string;
    public_log_url?: string;
    transcript?: string;
    call_analysis?: {
      custom_analysis_data?: Record<string, unknown>;
      call_summary?: string;
      user_sentiment?: string;
      call_successful?: boolean;
    };
    metadata?: Record<string, unknown>;
  };
}

function verifySignature(raw: string, header: string | undefined): boolean {
  const secret = process.env.RETELL_WEBHOOK_SECRET;
  if (!secret || !header) {
    // If no secret configured, we accept (skeleton mode) — production flip after Hour 17-20 hardening.
    return !secret;
  }
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(header, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

interface RetellAnalysisResult {
  outcome: string;
  bedCount: number | null;
  etaMinutes: number | null;
}

// Pre-notification calls don't ask capacity questions — the agent's only job
// is to play the MP3 and record whether a human heard it. We map the
// post-call analysis fields from PRENOTIF_AGENT into the call_log outcome
// enum added in migration 0017.
function analyzePrenotifCall(data: RetellCallEvent["call"]): string {
  const ca = data?.call_analysis;
  if (!ca) return "error";
  const custom = ca.custom_analysis_data ?? {};
  const voicemail = custom.voicemail === true;
  const acknowledged = custom.acknowledged === true;
  const deflected = custom.clinical_question_deflected === true;
  if (voicemail) return "prenotif_voicemail";
  if (acknowledged) return deflected ? "prenotif_deflected" : "prenotif_acknowledged";
  const summary = (ca.call_summary ?? "").toLowerCase();
  if (summary.includes("voicemail")) return "prenotif_voicemail";
  if (summary.includes("no answer") || summary.includes("did not answer")) return "prenotif_no_answer";
  return "prenotif_no_answer";
}

function analyzeRetellCall(data: RetellCallEvent["call"]): RetellAnalysisResult {
  const ca = data?.call_analysis;
  if (!ca) return { outcome: "error", bedCount: null, etaMinutes: null };
  if (ca.call_successful === false) return { outcome: "error", bedCount: null, etaMinutes: null };

  const custom = ca.custom_analysis_data ?? {};

  // Bed count — the agent's structured-extraction schema populates this.
  const bedCountRaw = custom.bed_count;
  const bedCount =
    typeof bedCountRaw === "number" ? bedCountRaw :
    typeof bedCountRaw === "string" && /^\d+$/.test(bedCountRaw) ? parseInt(bedCountRaw, 10) :
    null;

  // ETA — secondary signal, stashed in raw_payload for later use.
  const etaRaw = custom.eta_minutes;
  const etaMinutes =
    typeof etaRaw === "number" ? etaRaw :
    typeof etaRaw === "string" && /^\d+$/.test(etaRaw) ? parseInt(etaRaw, 10) :
    null;

  // Outcome — prefer the explicit booleans, then bed_count >0, then fall
  // through to keyword matching on the call summary.
  const available = custom.bed_available ?? custom.has_capacity ?? custom.burn_bed;
  if (typeof available === "boolean") {
    return { outcome: available ? "bed_available" : "no_bed", bedCount, etaMinutes };
  }
  if (typeof bedCount === "number") {
    return { outcome: bedCount > 0 ? "bed_available" : "no_bed", bedCount, etaMinutes };
  }
  if (typeof available === "string") {
    const v = available.toLowerCase();
    if (v.includes("yes") || v.includes("avail")) return { outcome: "bed_available", bedCount, etaMinutes };
    if (v.includes("no") || v.includes("full")) return { outcome: "no_bed", bedCount, etaMinutes };
    if (v.includes("refus")) return { outcome: "refused", bedCount, etaMinutes };
  }
  const summary = (ca.call_summary ?? "").toLowerCase();
  if (summary.includes("voicemail")) return { outcome: "voicemail", bedCount, etaMinutes };
  if (summary.includes("bed") && summary.includes("avail")) return { outcome: "bed_available", bedCount, etaMinutes };
  return { outcome: "error", bedCount, etaMinutes };
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  const raw = event.body ?? "";
  if (!verifySignature(raw, event.headers?.["x-retell-signature"] ?? event.headers?.["X-Retell-Signature"])) {
    return bad(401, "invalid signature");
  }

  let payload: RetellCallEvent;
  try {
    payload = JSON.parse(raw || "{}");
  } catch {
    return bad(400, "invalid JSON");
  }

  const call = payload.call;
  if (!call?.call_id) return ok({ received: true, note: "no call.call_id" });

  const db = supabaseService();
  const meta = call.metadata ?? {};
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const maybeUuid = (v: unknown): string | null => typeof v === "string" && UUID_RE.test(v) ? v : null;
  let caseId = maybeUuid(meta.case_id);
  const hospitalId = maybeUuid(meta.hospital_id);

  // FK-safe: only keep case_id if the row actually exists in `cases`.
  if (caseId) {
    const { data: exists } = await db.from("cases").select("id").eq("id", caseId).limit(1);
    if (!exists || exists.length === 0) caseId = null;
  }

  // Branch on call_type. Pre-notification has its own analyzer + skips the
  // capacity_signals write below — it's a one-way notification, not a
  // capacity probe.
  const callType = meta.call_type === "prenotification" ? "prenotification" : "capacity";
  const isPrenotif = callType === "prenotification";

  const analysis = payload.event === "call_analyzed" && !isPrenotif ? analyzeRetellCall(call) : null;
  const outcome = isPrenotif && payload.event === "call_analyzed"
    ? analyzePrenotifCall(call)
    : analysis?.outcome ?? null;

  const callRow = {
    retell_call_id: call.call_id,
    case_id: caseId,
    hospital_id: hospitalId,
    call_type: callType,
    direction: "outbound",
    script_version: (meta.script_version as string) ?? "v1",
    started_at: call.start_timestamp ? new Date(call.start_timestamp).toISOString() : null,
    ended_at: call.end_timestamp ? new Date(call.end_timestamp).toISOString() : null,
    duration_seconds: call.duration_ms ? Math.round(call.duration_ms / 1000) : null,
    outcome,
    ai_disclosed: true,
    transcript_url: call.public_log_url ?? null,
    audio_url: call.recording_url ?? null,
    raw_webhook: payload as unknown as Record<string, unknown>,
  };

  const { error: upsertErr } = await db
    .from("call_log")
    .upsert(callRow, { onConflict: "retell_call_id" });
  if (upsertErr) {
    console.error("[retell-webhook] call_log upsert failed:", upsertErr.message);
    return bad(500, "call_log write failed", { message: upsertErr.message });
  }

  // If outcome resolves a capacity question, update capacity_signals —
  // carrying the explicit bed count extracted by the Retell agent so the
  // UI can show "3 beds available · via Retell AI" instead of a vague
  // confidence percentage. Pre-notification calls skip this — they don't
  // probe capacity, they just announce an inbound.
  if (!isPrenotif && outcome && hospitalId && (outcome === "bed_available" || outcome === "no_bed")) {
    const bedCount = analysis?.bedCount ?? null;
    const signalRow = {
      hospital_id: hospitalId,
      available: outcome === "bed_available" ? "available" : "full",
      confidence: 0.85,
      source: "retell",
      beds_available: bedCount,
      raw_payload: {
        call_id: call.call_id,
        bed_count: bedCount,
        eta_minutes: analysis?.etaMinutes ?? null,
      },
    };
    await db.from("capacity_signals").insert(signalRow);
  }

  // Audit log entry for every webhook event we process.
  await db.from("audit_log").insert({
    case_id: caseId,
    actor: "retell",
    action: `webhook.${payload.event ?? "unknown"}`,
    payload: { call_id: call.call_id, outcome, hospital_id: hospitalId },
  });

  return ok({ received: true, outcome });
};
