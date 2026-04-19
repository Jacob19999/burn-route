import { claudeClient, CLAUDE_MODEL_FAST } from "@triaggent/shared";
import type { RoutingRecommendation, CaseInput } from "@triaggent/shared";

// Per Triaggent.md L559: "Build Claude prompt that converts ranked
// recommendation into a voice-ready script". Keep output tight (~20-30s spoken)
// and structured so ElevenLabs pacing is predictable.

const SYSTEM_PROMPT = `You are Triaggent's clinical voice briefing generator. Given a burn case and a chosen primary receiving hospital (plus optional backup), produce a short, spoken clinical handoff for an EMT or transferring physician to hear.

HARD RULES:
1. Open with: "This is a Triaggent triage briefing."
2. State the case in one sentence: age, TBSA, mechanism, inhalation flag.
3. Narrate the hospital provided in the payload's "primary" field as the primary destination: name, estimated transport time and mode, key clinical reason in one clause. The "primary" field is authoritative — do NOT substitute the "backup" hospital as primary, even if the backup has a shorter transport time or seems closer. The physician has already selected the primary.
4. If a "backup" hospital is provided, mention it in one clause as the backup.
5. End with: "End of briefing."
6. Total output must be under 75 words. Spoken length ~25 seconds at normal pace.
7. Never diagnose. Never make treatment decisions. Only summarize what the routing engine produced.

Return plain prose only — no markdown, no bullets, no labels. This text feeds directly into ElevenLabs TTS.`;

export interface BriefingInput {
  case: Pick<CaseInput, "ageYears" | "tbsaPercent" | "mechanism" | "inhalationInjury" | "weightKg">;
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
