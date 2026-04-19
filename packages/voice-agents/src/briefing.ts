import { claudeClient, CLAUDE_MODEL_FAST } from "@triaggent/shared";
import type {
  RoutingRecommendation,
  CaseInput,
  PatientProfile,
  AbaCriteriaVerdict,
  PatientAssignment,
} from "@triaggent/shared";

// Per Triaggent.md L559: "Build Claude prompt that converts ranked
// recommendation into a voice-ready script". Keep output tight and
// structured so ElevenLabs pacing is predictable. Two flavors: single
// patient (~25s, <75 words) and mass-casualty cohort (~60s, <180 words,
// narrates every patient plus the destination split).

const SINGLE_PATIENT_SYSTEM_PROMPT = `You are Triaggent's clinical voice briefing generator. Given a burn case and a chosen primary receiving hospital (plus optional backup), produce a short, spoken clinical handoff for an EMT or transferring physician to hear.

HARD RULES:
1. Open with: "This is a Triaggent triage briefing."
2. State the case in one sentence: age, TBSA, primary mechanism (and any additional mechanisms listed in the payload's case.additionalMechanisms array — e.g. "flame burn with concurrent chemical exposure"), inhalation flag. If payload.abaCriteria.met is true, append "; meets ABA criteria for <triggers>." using a natural comma-joined list of payload.abaCriteria.triggers.
3. If payload.abaCriteria is present and met is false, insert IMMEDIATELY after the case sentence a single sentence: "This is an optional courtesy transfer; ABA criteria not met — <reason>." You may paraphrase payload.abaCriteria.reason to stay within the word budget, but the phrase "optional courtesy transfer" and "ABA criteria not met" must appear verbatim.
4. Narrate the hospital provided in the payload's "primary" field as the primary destination: name, estimated transport time and mode, key clinical reason in one clause. The "primary" field is authoritative — do NOT substitute the "backup" hospital as primary, even if the backup has a shorter transport time or seems closer. The physician has already selected the primary.
5. If a "backup" hospital is provided, mention it in one clause as the backup.
6. End with: "End of briefing."
7. Total output must be under 75 words. Spoken length ~25 seconds at normal pace. The optional-transfer sentence counts toward this budget — tighten other clauses if needed.
8. Never diagnose. Never make treatment decisions. Only summarize what the routing engine produced.

Return plain prose only — no markdown, no bullets, no labels. This text feeds directly into ElevenLabs TTS.`;

const COHORT_SYSTEM_PROMPT = `You are Triaggent's clinical voice briefing generator in mass-casualty mode. Given a burn incident with multiple patients (each with their own clinical profile + ABA verdict) and a set of hospital assignments, produce a spoken clinical briefing for the transferring physician.

HARD RULES:
1. Open with: "This is a Triaggent triage briefing. Mass-casualty incident with N patients." (N = payload.patients.length)
2. For each patient (in the order given in payload.patients), produce one sentence. Use the form: "Patient K: <age> year old, <TBSA> percent TBSA, <mechanism phrase>, airway <patent|involvement suspected>." If that patient's perPatientAba[K-1].met is true, append " — meets ABA criteria for <triggers>." using a natural comma-joined list of triggers. If met is false, append " — ABA criteria not met." No other framing per patient.
3. After all patients, narrate destinations in one of two forms, driven by payload.hospitalSplit:
   - If hospitalSplit.distinctHospitals == 1: "All patients routed to <hospitalSplit.groups[0].hospitalName>, <transport time> by <mode>."
   - If hospitalSplit.distinctHospitals > 1: "Cohort split across <distinctHospitals> hospitals: <groupCount> patients to <hospitalName> (<minutes> min <mode>); …" — one short clause per receiving hospital, joined by semicolons.
4. End with: "End of briefing."
5. Total output must be under 180 words. Spoken length up to ~60 seconds. Tighten freely if the patient count pushes the budget.
6. Never diagnose. Never make treatment decisions. Only summarize what the routing engine and allocator produced.

Return plain prose only — no markdown, no bullets, no labels. This text feeds directly into ElevenLabs TTS.`;

export interface BriefingInput {
  case: Pick<
    CaseInput,
    | "ageYears"
    | "tbsaPercent"
    | "mechanism"
    | "additionalMechanisms"
    | "inhalationInjury"
    | "weightKg"
  >;
  recommendation: RoutingRecommendation;
  // Optional per-patient data. When patients.length > 1, the cohort
  // prompt fires and the briefing narrates every patient + the
  // destination split. When absent or length ≤ 1, the legacy single-
  // patient prompt is used — byte-identical to pre-cohort behavior.
  patients?: PatientProfile[];
  perPatientAba?: AbaCriteriaVerdict[];
  assignments?: PatientAssignment[];
}

export async function generateBriefingScript(input: BriefingInput): Promise<string> {
  const [primary, backup] = input.recommendation.candidates;
  if (!primary) {
    return "This is a Triaggent triage briefing. No receiving center could be identified at this time. End of briefing.";
  }

  const isCohort = (input.patients?.length ?? 0) > 1;

  if (!isCohort) {
    const payload = {
      case: input.case,
      tier: input.recommendation.tier,
      abaCriteria: input.recommendation.abaCriteria ?? null,
      primary: {
        name: primary.name,
        transportMinutes: primary.transportMinutes,
        transportMode: primary.transportMode,
        reasoning: primary.reasoning,
      },
      backup: backup
        ? {
            name: backup.name,
            transportMinutes: backup.transportMinutes,
            transportMode: backup.transportMode,
            reasoning: backup.reasoning,
          }
        : null,
    };

    const resp = await claudeClient().messages.create({
      model: CLAUDE_MODEL_FAST,
      max_tokens: 300,
      system: SINGLE_PATIENT_SYSTEM_PROMPT,
      messages: [
        { role: "user", content: `Produce the spoken briefing now for this payload:\n${JSON.stringify(payload, null, 2)}` },
      ],
    });

    return resp.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
  }

  // Cohort payload: narrate each patient's clinical profile + ABA verdict
  // plus the destination split. Candidates list is kept as a lookup so the
  // prompt can resolve hospitalId → name/time/mode per group.
  const patients = input.patients!;
  const aba = input.perPatientAba ?? patients.map(() => ({ met: false, triggers: [], reason: "" }));
  const candidatesById = new Map(input.recommendation.candidates.map((c) => [c.hospitalId, c]));
  const groupMap = new Map<string, { count: number; hospitalName: string; transportMinutes: number; transportMode: "ground" | "air" }>();
  for (const a of input.assignments ?? []) {
    if (!a.assigned || !a.hospitalId) continue;
    const cand = candidatesById.get(a.hospitalId);
    if (!cand) continue;
    const existing = groupMap.get(a.hospitalId);
    if (existing) {
      existing.count += 1;
    } else {
      groupMap.set(a.hospitalId, {
        count: 1,
        hospitalName: cand.name,
        transportMinutes: cand.transportMinutes,
        transportMode: cand.transportMode,
      });
    }
  }
  const groups = Array.from(groupMap.values()).sort((a, b) => b.count - a.count);
  const distinctHospitals = groups.length;

  const payload = {
    patients: patients.map((p, i) => ({
      ageYears: p.ageYears,
      tbsaPercent: p.tbsaPercent,
      mechanism: p.mechanism,
      additionalMechanisms: p.additionalMechanisms,
      inhalationInjury: p.inhalationInjury,
      comorbidities: p.comorbidities,
      abaMet: aba[i]?.met ?? false,
      abaTriggers: aba[i]?.triggers ?? [],
    })),
    perPatientAba: aba,
    tier: input.recommendation.tier,
    hospitalSplit: {
      distinctHospitals,
      groups: groups.length > 0
        ? groups
        : [
            {
              count: patients.length,
              hospitalName: primary.name,
              transportMinutes: primary.transportMinutes,
              transportMode: primary.transportMode,
            },
          ],
    },
  };

  const resp = await claudeClient().messages.create({
    model: CLAUDE_MODEL_FAST,
    max_tokens: 700,
    system: COHORT_SYSTEM_PROMPT,
    messages: [
      { role: "user", content: `Produce the spoken mass-casualty briefing now for this payload:\n${JSON.stringify(payload, null, 2)}` },
    ],
  });

  return resp.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
}
