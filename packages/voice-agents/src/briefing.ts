import { claudeClient, CLAUDE_MODEL_FAST } from "@triaggent/shared";
import type { RoutingRecommendation, CaseInput } from "@triaggent/shared";

// Per Triaggent.md L559: "Build Claude prompt that converts ranked
// recommendation into a voice-ready script". Keep output tight (~20-30s spoken)
// and structured so ElevenLabs pacing is predictable.

const SYSTEM_PROMPT = `You are Triaggent's clinical voice briefing generator. Given a burn case and a ranked list of receiving hospitals, produce a short, spoken clinical handoff for an EMT or transferring physician to hear.

HARD RULES:
1. Open with: "This is a Triaggent triage briefing."
2. State the case in one sentence: age, TBSA, mechanism, inhalation flag.
3. For the top recommended center: name, estimated transport time and mode, key clinical reason in one clause.
4. Mention the #2 backup in one clause if present.
5. End with: "End of briefing."
6. Total output must be under 75 words. Spoken length ~25 seconds at normal pace.
7. Never diagnose. Never make treatment decisions. Only summarize what the routing engine produced.

Return plain prose only — no markdown, no bullets, no labels. This text feeds directly into ElevenLabs TTS.`;

export interface BriefingInput {
  case: Pick<CaseInput, "ageYears" | "tbsaPercent" | "mechanism" | "inhalationInjury" | "weightKg">;
  recommendation: RoutingRecommendation;
}

export async function generateBriefingScript(input: BriefingInput): Promise<string> {
  const top = input.recommendation.candidates.slice(0, 2);
  if (top.length === 0) {
    return "This is a Triaggent triage briefing. No receiving center could be identified at this time. End of briefing.";
  }

  const payload = {
    case: input.case,
    tier: input.recommendation.tier,
    candidates: top.map((c) => ({
      name: c.name,
      transportMinutes: c.transportMinutes,
      transportMode: c.transportMode,
      reasoning: c.reasoning,
    })),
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
