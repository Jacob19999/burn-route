import type { CaseInput } from "@triaggent/shared";
import type { CandidateContext } from "@triaggent/routing-engine";
import { graniteChat, GRANITE_MODELS } from "@triaggent/shared";
import { ABA_CRITERIA_GROUNDING } from "./grounding.js";

const SYSTEM_PROMPT = `You are the clinical reasoning module inside Triaggent, a burn-center triage system.
Given a case and a list of candidate hospitals with their capability tags and distance, produce ONE concise sentence (<=40 words) per candidate explaining why this hospital is or is not a strong fit. Ground your reasoning in the ABA referral criteria below. Be clinical, not marketing. Do not recommend outside the candidate set.

ABA GROUNDING CONTEXT
---------------------
${ABA_CRITERIA_GROUNDING}`;

/**
 * Generates concise candidate hospital rationale via IBM Granite (Bob Inference API).
 * Returns {} when no LLM key is configured or on failure so deterministic rule reasoning remains intact.
 */
export async function graniteReasoningPass(
  caseInput: CaseInput,
  candidates: CandidateContext[],
): Promise<Record<string, string>> {
  if (candidates.length === 0) return {};

  const payload = {
    case: {
      ageYears: caseInput.ageYears,
      weightKg: caseInput.weightKg ?? null,
      tbsaPercent: caseInput.tbsaPercent,
      mechanism: caseInput.mechanism,
      additionalMechanisms: caseInput.additionalMechanisms ?? [],
      inhalationInjury: caseInput.inhalationInjury,
      burnDepth: caseInput.burnDepth ?? null,
      burnRegions: caseInput.burnRegions ?? [],
      electricalVoltage: caseInput.electricalVoltage ?? null,
      concomitantTrauma: caseInput.concomitantTrauma ?? false,
      traumaDominant: caseInput.traumaDominant ?? false,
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

  const res = await graniteChat({
    model: GRANITE_MODELS.fast,
    maxTokens: 1024,
    system: SYSTEM_PROMPT,
    user: userText,
  });
  if (!res) return {};

  const match = res.text.match(/\{[\s\S]*\}/);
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

export const claudeReasoningPass = graniteReasoningPass;
