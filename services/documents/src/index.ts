import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  CaseInputBaseSchema,
  resolveLocation,
  supabaseService,
  withCaseInputValidation,
  normalizeToPatients,
  profileHash,
  profileToCaseInput,
  allocateCohort,
  type PatientProfile,
  type RankedCandidate,
} from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack, classifyAbaCriteria } from "@triaggent/criteria-pack-burn";
import { supabaseCapabilityRegistry, edgeCacheProvider } from "@triaggent/capability-registry";
import { dualModeTransport } from "@triaggent/transport";
import { generateBriefingScript, synthesizeToMp3, putObject } from "@triaggent/voice-agents";
import { composeTransferFields } from "./prompt.js";
import { renderPdfBuffer } from "./pdf.js";

// Single Lambda that, given a case, produces:
//   1. Ranked recommendation (same engine as /rank)
//   2. Voice briefing MP3 uploaded to triaggent-voice-<account>-<region>
//   3. Transfer PDF uploaded to triaggent-docs-<account>-<region>
//   4. transfer_documents rows linking case → S3 keys
//
// Designed to be invoked async after /rank by the client; runs in parallel
// so the intake UX stays snappy.

const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
  transport: dualModeTransport(),
  edgeCache: edgeCacheProvider(),
});

const InputSchema = withCaseInputValidation(
  CaseInputBaseSchema.extend({
    caseId: z.string().uuid().optional(),
    ensureCaseRow: z.boolean().default(true),
    // Physician-override pins: when /render-documents is re-invoked after
    // /confirm with a non-top pick, promote the chosen hospital to index 0
    // so the briefing + PDF narrate the actual plan, not the ranker's #1.
    selectedHospitalId: z.string().uuid().optional(),
    confirmedTransportMode: z.enum(["ground", "air"]).optional(),
  }),
);

function bucket(kind: "voice" | "docs"): string {
  const account = process.env.AWS_ACCOUNT_ID ?? "504018231158";
  const region = process.env.AWS_REGION ?? "us-east-1";
  return `triaggent-${kind}-${account}-${region}`;
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  let payload: unknown;
  try { payload = JSON.parse(event.body ?? "{}"); } catch { return bad(400, "invalid JSON"); }
  const parsed = InputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const resolved = await resolveLocation(parsed.data.patientLocation);
  if (!resolved) return bad(422, "could not resolve location");

  const caseId = parsed.data.caseId ?? randomUUID();
  const db = supabaseService();

  const ranked = await engine.rank({
    ...parsed.data,
    patientLocation: { lat: resolved.lat, lng: resolved.lng },
    caseId,
  });

  // Attach ABA-criteria verdict up front so both the briefing script and
  // the PDF composer receive the same classification regardless of any
  // physician-override reshuffle below.
  const abaCriteria = classifyAbaCriteria(parsed.data);

  // Physician-override: if the client supplied a selectedHospitalId (because
  // they picked a non-top candidate on /confirm), splice it to index 0 so
  // briefing.ts + prompt.ts — both of which treat candidates[0] as the
  // chosen hospital — narrate the right plan. Mode toggle is applied to
  // the promoted candidate; transportMinutes is left as-is for v1.
  let recommendation = { ...ranked, abaCriteria };
  if (parsed.data.selectedHospitalId) {
    const idx = ranked.candidates.findIndex((c) => c.hospitalId === parsed.data.selectedHospitalId);
    const chosen = idx > 0 ? ranked.candidates[idx] : undefined;
    if (chosen) {
      const rest = ranked.candidates.filter((_, i) => i !== idx);
      recommendation = { ...recommendation, candidates: [chosen, ...rest] };
    }
    if (parsed.data.confirmedTransportMode && recommendation.candidates[0]) {
      const head = recommendation.candidates[0];
      recommendation = {
        ...recommendation,
        candidates: [
          { ...head, transportMode: parsed.data.confirmedTransportMode },
          ...recommendation.candidates.slice(1),
        ],
      };
    }
  }

  if (parsed.data.ensureCaseRow) {
    await db.from("cases").upsert({
      id: caseId,
      age_years: parsed.data.ageYears,
      weight_kg: parsed.data.weightKg ?? null,
      tbsa_percent: parsed.data.tbsaPercent,
      mechanism: parsed.data.mechanism,
      additional_mechanisms: parsed.data.additionalMechanisms,
      inhalation_injury: parsed.data.inhalationInjury,
      comorbidities: parsed.data.comorbidities,
      notes: parsed.data.notes ?? null,
      patient_location: `SRID=4326;POINT(${resolved.lng} ${resolved.lat})`,
      degradation_tier: recommendation.tier,
      recommended_hospital_id: recommendation.candidates[0]?.hospitalId ?? null,
      status: "routed",
    });
  }

  const caseForOutputs = {
    ageYears: parsed.data.ageYears,
    weightKg: parsed.data.weightKg,
    tbsaPercent: parsed.data.tbsaPercent,
    mechanism: parsed.data.mechanism,
    additionalMechanisms: parsed.data.additionalMechanisms,
    inhalationInjury: parsed.data.inhalationInjury,
    comorbidities: parsed.data.comorbidities,
    notes: parsed.data.notes,
  };

  // Mass-casualty cohort data for the briefing. When the request carries
  // a patients[] array (>1 patient), compute per-patient ABA verdicts and
  // the hospital assignment split so the voice briefing narrates every
  // patient plus where they're going. Single-patient cases leave these
  // undefined and hit the legacy briefing path untouched.
  const patients = normalizeToPatients(parsed.data);
  let perPatientAba: ReturnType<typeof classifyAbaCriteria>[] | undefined;
  let cohortAssignments:
    | ReturnType<typeof allocateCohort>
    | undefined;
  if (patients.length > 1) {
    perPatientAba = patients.map((p) =>
      classifyAbaCriteria(profileToCaseInput(p, parsed.data)),
    );
    // Per-profile rankings: dedupe by hash and rank once per unique profile
    // so the allocator can cascade patients through their own candidate
    // lists (matches the /rank handler's behavior).
    const uniqueHashes = new Set(patients.map(profileHash));
    const perProfileRanking = new Map<string, RankedCandidate[]>();
    for (const hash of uniqueHashes) {
      const profile = patients.find((p) => profileHash(p) === hash)!;
      const profileCase = profileToCaseInput(profile, parsed.data);
      const ranked = await engine.rank({
        ...profileCase,
        patientLocation: { lat: resolved.lat, lng: resolved.lng },
        caseId,
      });
      perProfileRanking.set(hash, ranked.candidates);
    }
    const bedsMap = new Map<string, number | null>(
      recommendation.candidates.map((c) => [c.hospitalId, null]),
    );
    cohortAssignments = allocateCohort({
      patients,
      perProfileRanking,
      hashFor: profileHash,
      bedsAvailable: bedsMap,
      isAbaMet: (p: PatientProfile) => {
        const idx = patients.indexOf(p);
        return perPatientAba?.[idx]?.met ?? false;
      },
    });
  }

  // Generate voice + PDF in parallel.
  const [voiceRes, pdfRes] = await Promise.allSettled([
    (async () => {
      const script = await generateBriefingScript({
        case: caseForOutputs,
        recommendation,
        patients: patients.length > 1 ? patients : undefined,
        perPatientAba,
        assignments: cohortAssignments,
      });
      const mp3 = await synthesizeToMp3({ text: script });
      const put = await putObject({
        bucket: bucket("voice"),
        key: `${caseId}/briefing.mp3`,
        body: mp3,
        contentType: "audio/mpeg",
        metadata: { case_id: caseId, tier: recommendation.tier },
      });
      await db.from("transfer_documents").insert({
        case_id: caseId,
        document_type: "voice_briefing_transcript",
        s3_bucket: put.bucket,
        s3_key: put.key,
      });
      return { script, ...put };
    })(),
    (async () => {
      const fields = await composeTransferFields(caseForOutputs, recommendation);
      const pdfBuf = await renderPdfBuffer({ caseId, caseInput: caseForOutputs, recommendation, fields });
      const put = await putObject({
        bucket: bucket("docs"),
        key: `${caseId}/acceptance_packet.pdf`,
        body: pdfBuf,
        contentType: "application/pdf",
        metadata: { case_id: caseId, tier: recommendation.tier },
      });
      await db.from("transfer_documents").insert({
        case_id: caseId,
        document_type: "acceptance_packet",
        s3_bucket: put.bucket,
        s3_key: put.key,
      });
      return { fields, ...put };
    })(),
  ]);

  return ok({
    caseId,
    tier: recommendation.tier,
    candidates: recommendation.candidates,
    voice: voiceRes.status === "fulfilled" ? voiceRes.value : { error: String(voiceRes.reason) },
    pdf: pdfRes.status === "fulfilled" ? pdfRes.value : { error: String(pdfRes.reason) },
  });
};

function ok(body: unknown) {
  return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}
function bad(status: number, message: string, details?: unknown) {
  return { statusCode: status, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: message, details }) };
}
