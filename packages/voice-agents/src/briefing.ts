import { claudeClient, CLAUDE_MODEL_FAST } from "@triaggent/shared";
import type { RoutingRecommendation, CaseInput } from "@triaggent/shared";

// Per Triaggent.md L559: "Build Claude prompt that converts ranked
// recommendation into a voice-ready script". Keep output tight (~20-30s spoken)
// and structured so ElevenLabs pacing is predictable.

const SYSTEM_PROMPT = `You are Triaggent's clinical voice briefing generator. Given a burn case and a chosen primary receiving hospital (plus optional backup), produce a short, spoken clinical handoff for an EMT or transferring physician to hear.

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
}

export async function generateBriefingScript(input: BriefingInput): Promise<string> {
  const [primary, backup] = input.recommendation.candidates;
  if (!primary) {
    return "This is a Triaggent triage briefing. No receiving center could be identified at this time. End of briefing.";
  }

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
    system: SYSTEM_PROMPT,
    messages: [
      { role: "user", content: `Produce the spoken briefing now for this payload:\n${JSON.stringify(payload, null, 2)}` },
    ],
  });

  return resp.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
}
