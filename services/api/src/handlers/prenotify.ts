import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { z } from "zod";
import { supabaseService, buildCohortPrenotifScript, MechanismSchema } from "@triaggent/shared";
import type { Mechanism, PrenotifCaseFields, PrenotifTransferProtocol } from "@triaggent/shared";
import {
  buildPrenotifScript,
  placePrenotificationCall,
  PRENOTIF_SCRIPT_VERSION,
} from "@triaggent/voice-agents";
import { ok, bad } from "../lib/response.js";
import { logger } from "../lib/logger.js";

// Physician-triggered pre-notification call. After confirming a hospital pick
// on the intake results screen, the physician clicks "Send Pre-Notification"
// which POSTs here. We render a deterministic short script from the stored
// case fields, synthesize MP3 via ElevenLabs, upload to S3, then place a
// Retell call on the locked-down pre-notification agent (distinct from the
// capacity agent) with the presigned audio URL as a dynamic variable. The
// agent plays the MP3 and refuses clinical Q&A — see PRENOTIF_AGENT in
// packages/voice-agents/src/prenotif.ts.

// Optional per-patient clinical profiles. When present, the handler places
// a mass-casualty call listing every patient routed to this hospital plus
// the scene total. When absent, the handler falls back to the legacy
// single-profile path (read from the cases row). The UI is the authoritative
// source for the split — the server could reconstruct it from patients_json
// + assignments but trusts the client to hand over the already-grouped list.
const CohortPatientSchema = z.object({
  ageYears: z.number().int().nonnegative(),
  tbsaPercent: z.number().min(0).max(100),
  mechanism: MechanismSchema,
  additionalMechanisms: z.array(MechanismSchema).max(6).optional(),
  inhalationInjury: z.boolean().default(false),
});

const InputSchema = z.object({
  caseId: z.string().uuid(),
  hospitalId: z.string().uuid(),
  hospitalName: z.string().min(1),
  transportMinutes: z.number().int().nonnegative(),
  transportMode: z.enum(["ground", "air"]),
  referringHospitalName: z.string().trim().min(1).max(120).optional(),
  clientEnv: z.enum(["production", "preview", "development"]).optional(),
  patients: z.array(CohortPatientSchema).min(1).max(50).optional(),
  sceneTotalPatients: z.number().int().positive().max(50).optional(),
});

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  if (!event.body) return bad(400, "missing body");
  let payload: unknown;
  try { payload = JSON.parse(event.body); } catch { return bad(400, "invalid JSON"); }
  const parsed = InputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const input = parsed.data;
  logger.appendKeys({ caseId: input.caseId, hospitalId: input.hospitalId, handler: "prenotify" });

  // Retell agent + env plumbing. Pre-notif uses its own agent so the prompt
  // stays locked down; capacity agent is a separate conversation model.
  const agentId = process.env.RETELL_PRENOTIF_AGENT_ID;
  const fromNumber = process.env.RETELL_FROM_NUMBER;
  const capacityAgentId = process.env.RETELL_AGENT_ID;
  if (!agentId) {
    return bad(500, "RETELL_PRENOTIF_AGENT_ID not configured; run scripts/setup-prenotif-agent.ts");
  }
  if (agentId === capacityAgentId) {
    return bad(500, "RETELL_PRENOTIF_AGENT_ID must differ from RETELL_AGENT_ID");
  }
  if (!fromNumber) return bad(500, "RETELL_FROM_NUMBER not configured");

  const db = supabaseService();

  // Load the case row for clinical fields. Age/TBSA/mechanism are already
  // persisted by /rank; we hydrate from DB rather than trusting client input
  // so the audio physicians hear matches what's in the case record of truth.
  const { data: caseRow, error: caseErr } = await db
    .from("cases")
    .select("id, age_years, tbsa_percent, mechanism, additional_mechanisms, inhalation_injury")
    .eq("id", input.caseId)
    .single();
  if (caseErr || !caseRow) return bad(404, "case not found", caseErr?.message);

  // Resolve destination phone. Demo-override wins when set so the call rings
  // the developer's cell, not a real coordinator. Mirrors capacity-refresh.
  const devOverride = process.env.RETELL_DEMO_OVERRIDE_TO_DEV || null;
  const prodOverride = process.env.RETELL_DEMO_OVERRIDE_TO || null;
  const demoOverrideTarget =
    input.clientEnv === "production" ? prodOverride :
    input.clientEnv === "preview" || input.clientEnv === "development" ? (devOverride ?? prodOverride) :
    prodOverride;

  // Always hydrate the hospital row for metadata.transfer_protocol (used by
  // the script builder below) even when the demo override wins on phone
  // resolution. Per-user instruction: the dial target stays the same as every
  // other hospital — we never use metadata.transfer_protocol.transferPhone.
  const { data: hospitalRow } = await db
    .from("hospitals")
    .select("phone, metadata")
    .eq("id", input.hospitalId)
    .single();

  let destination = demoOverrideTarget;
  if (!destination) {
    destination = (hospitalRow?.phone as string | null) ?? null;
  }
  if (!destination) return bad(412, "no destination phone: hospital has no number and no demo override configured");
  // Phone scrubbing in commit 205c31d replaced real hospital numbers with
  // +15551234567 style fakes. Those are unroutable — hard-fail rather than
  // silently dialing into the void.
  if (/\+1555/.test(destination) && !demoOverrideTarget) {
    return bad(412, "hospital phone is a scrubbed placeholder (+1555...); set RETELL_DEMO_OVERRIDE_TO to a real dev number for demo");
  }

  // Build the script from structured fields. Pure function — the UI preview
  // runs the same code path, so the physician's preview is byte-identical to
  // what gets synthesized. When the client hands over per-patient profiles
  // (mass-casualty path), use the cohort builder so the call lists every
  // patient routed to this hospital plus the scene total; otherwise fall
  // back to the legacy single-profile path reading from the case row.
  const referring = input.referringHospitalName?.trim() || "the referring facility";
  // Pull the per-hospital transfer protocol out of hospitals.metadata if the
  // receiving facility has been scraped (see scripts/scrape-regions-burn.ts).
  // Shape is validated loosely — missing/malformed fields degrade to the
  // baseline script with no protocol readback.
  const rawProtocol =
    (hospitalRow?.metadata as Record<string, unknown> | null | undefined)?.transfer_protocol;
  const transferProtocol: PrenotifTransferProtocol | undefined =
    rawProtocol && typeof rawProtocol === "object"
      ? {
          acceptsCriteria:
            typeof (rawProtocol as Record<string, unknown>).accepts_criteria === "string"
              ? ((rawProtocol as Record<string, unknown>).accepts_criteria as string)
              : undefined,
          requiredFields: Array.isArray((rawProtocol as Record<string, unknown>).required_fields)
            ? ((rawProtocol as Record<string, unknown>).required_fields as unknown[]).filter(
                (x): x is string => typeof x === "string",
              )
            : undefined,
          sourceUrl:
            typeof (rawProtocol as Record<string, unknown>).source_url === "string"
              ? ((rawProtocol as Record<string, unknown>).source_url as string)
              : undefined,
        }
      : undefined;
  const hospital = {
    name: input.hospitalName,
    transportMinutes: input.transportMinutes,
    transportMode: input.transportMode,
    transferProtocol,
  };
  let script: string;
  if (input.patients && input.patients.length > 0) {
    const profiles: PrenotifCaseFields[] = input.patients.map((p) => ({
      ageYears: p.ageYears,
      tbsaPercent: p.tbsaPercent,
      mechanism: p.mechanism,
      additionalMechanisms: p.additionalMechanisms ?? [],
      inhalationInjury: p.inhalationInjury,
    }));
    const sceneTotal = Math.max(input.sceneTotalPatients ?? profiles.length, profiles.length);
    script = buildCohortPrenotifScript(profiles, hospital, referring, sceneTotal);
  } else {
    script = buildPrenotifScript(
      {
        ageYears: caseRow.age_years as number,
        tbsaPercent: caseRow.tbsa_percent as number,
        mechanism: caseRow.mechanism as Mechanism,
        additionalMechanisms: (caseRow.additional_mechanisms ?? []) as Mechanism[],
        inhalationInjury: (caseRow.inhalation_injury ?? false) as boolean,
      },
      hospital,
      referring,
    );
  }

  logger.info("prenotif_script_built", { scriptLength: script.length });

  // Insert a call_log stub so there's always an audit row even if Retell
  // placement fails. Outcome is filled in by the webhook handler later.
  // audio_url is left null — Retell TTS's the script verbatim via the
  // prenotif_script dynamic variable, so there's no pre-rendered file.
  const { data: logRow, error: logErr } = await db
    .from("call_log")
    .insert({
      case_id: input.caseId,
      hospital_id: input.hospitalId,
      call_type: "prenotification",
      direction: "outbound",
      script_version: PRENOTIF_SCRIPT_VERSION,
      ai_disclosed: true,
    })
    .select("id")
    .single();
  if (logErr || !logRow) {
    logger.error("call_log_insert_failed", { err: logErr?.message });
    return bad(500, "failed to record call_log stub", logErr?.message);
  }

  // Place the Retell call. Failure here is recoverable — the call_log stub
  // stays around with no retell_call_id, which signals "attempted, never
  // dialed" to downstream admin.
  let retellCallId: string | null = null;
  try {
    const res = await placePrenotificationCall({
      agentId,
      fromNumber,
      toNumber: destination,
      prenotifScript: script,
      metadata: {
        case_id: input.caseId,
        hospital_id: input.hospitalId,
        hospital_name: input.hospitalName,
      },
    });
    retellCallId = res.call_id;
    logger.info("prenotif_call_placed", { retellCallId, to: destination });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("prenotif_call_failed", { err: message });
    await db.from("call_log").update({ outcome: "error", ended_at: new Date().toISOString() }).eq("id", logRow.id);
    return bad(502, "retell call placement failed", message);
  }

  // Link the retell call id onto the log + case row so the UI can poll for
  // outcome and a "sent at" indicator.
  const nowIso = new Date().toISOString();
  await db.from("call_log").update({ retell_call_id: retellCallId, started_at: nowIso }).eq("id", logRow.id);
  await db.from("cases").update({ prenotif_sent_at: nowIso, prenotif_call_id: retellCallId }).eq("id", input.caseId);

  return ok({
    callLogId: logRow.id,
    retellCallId,
    script,
    sentAt: nowIso,
    destinationKind: demoOverrideTarget ? "demo_override" : "hospital",
  });
};
