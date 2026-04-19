import type { CaseInput } from "@triaggent/shared";
import type { CandidateContext } from "@triaggent/routing-engine";
import { claudeClient, CLAUDE_MODEL_FAST } from "@triaggent/shared";
import { ABA_CRITERIA_GROUNDING } from "./grounding.js";

const SYSTEM_PROMPT = `You are the clinical reasoning module inside Triaggent, a burn-center triage system.
Given a case and a list of candidate hospitals with their capability tags and distance, produce ONE concise sentence (<=40 words) per candidate explaining why this hospital is or is not a strong fit. Ground your reasoning in the ABA referral criteria below. Be clinical, not marketing. Do not recommend outside the candidate set.

ABA GROUNDING CONTEXT
---------------------
${ABA_CRITERIA_GROUNDING}`;

export async function claudeReasoningPass(
  caseInput: CaseInput,
  candidates: CandidateContext[],
): Promise<Record<string, string>> {
  if (candidates.length === 0) return {};

  const client = claudeClient();

  const payload = {
    case: {
      ageYears: caseInput.ageYears,
      weightKg: caseInput.weightKg ?? null,
      tbsaPercent: caseInput.tbsaPercent,
      mechanism: caseInput.mechanism,
      additionalMechanisms: caseInput.additionalMechanisms ?? [],
      inhalationInjury: caseInput.inhalationInjury,
      comorbidities: caseInput.comorbidities,
      notes: caseInput.notes ?? null,
    },
    candidates: candidates.map((c) => ({
      hospitalId: c.hospitalId,
      name: c.name,
      distanceMiles: Number(c.distanceMiles.toFixed(1)),
      capabilities: c.capabilities,
    })),
  };

  const userText = `Produce a JSON object mapping hospitalId → one-sentence reasoning. ONLY return JSON, nothing else.\n\nCase + candidates:\n${JSON.stringify(payload, null, 2)}`;

  const resp = await client.messages.create({
    model: CLAUDE_MODEL_FAST,
    max_tokens: 1024,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userText }],
  });

  const text = resp.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("");

  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return {};

  try {
    const parsed = JSON.parse(match[0]);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}
