import { graniteChat, GRANITE_MODELS } from "@triaggent/shared";
import type { RoutingRecommendation, CaseInput } from "@triaggent/shared";

// Per Triaggent.md L561: "Build transfer document generator: Claude
// structured output → @react-pdf/renderer → S3". Claude produces the
// narrative fields (impression, clinical considerations, handoff
// instructions); we bolt them onto the structured case + candidate data
// for PDF layout.

const SYSTEM_PROMPT = `You are Triaggent's transfer-document composer. Given a burn case and the routing recommendation, produce a compact clinical handoff packet for the receiving burn-center team.

OUTPUT: JSON matching this exact schema. No prose outside the JSON.
{
  "impression": "one short sentence summarizing the case in clinical terms",
  "concerns": [
    "bullet: specific airway, circulation, or procedural concerns (<= 4 items)"
  ],
  "handoff_instructions": [
    "bullet: what the EMS crew should communicate to the receiving team (<= 3 items)"
  ],
  "aba_rationale": "one sentence tying the recommendation to ABA criteria"
}

RULES:
- Clinical, not marketing.
- Do NOT invent vitals or diagnoses not present in the input.
- Do NOT recommend treatments — only facilitate handoff.
- aba_rationale MUST reflect payload.abaCriteria when present:
  - If abaCriteria.met is true, begin the sentence with "Meets ABA criteria: " followed by the triggers.
  - If abaCriteria.met is false, begin the sentence with "Optional transfer - ABA criteria not met: " followed by a paraphrase of abaCriteria.reason.
  - If abaCriteria is absent (Tier-C/D paths), fall back to a best-fit one-liner based on the clinical inputs and recommended center.`;

export interface TransferDocFields {
  impression: string;
  concerns: string[];
  handoff_instructions: string[];
  aba_rationale: string;
}

export async function composeTransferFields(
  caseInput: Pick<
    CaseInput,
    | "ageYears"
    | "tbsaPercent"
    | "mechanism"
    | "additionalMechanisms"
    | "inhalationInjury"
    | "comorbidities"
    | "weightKg"
    | "notes"
  >,
  recommendation: RoutingRecommendation,
): Promise<TransferDocFields> {
  const top = recommendation.candidates[0];
  const payload = {
    case: caseInput,
    tier: recommendation.tier,
    abaCriteria: recommendation.abaCriteria ?? null,
    recommended: top ? { name: top.name, reasoning: top.reasoning, transportMinutes: top.transportMinutes, transportMode: top.transportMode } : null,
  };

  const res = await graniteChat({
    model: GRANITE_MODELS.fast,
    maxTokens: 600,
    system: SYSTEM_PROMPT,
    user: `Compose transfer fields for:\n${JSON.stringify(payload, null, 2)}`,
  });

  if (!res) {
    const aba = recommendation.abaCriteria;
    return {
      impression: `${caseInput.ageYears}yo patient with ${caseInput.tbsaPercent}% TBSA ${caseInput.mechanism} burn.`,
      concerns: caseInput.inhalationInjury ? ["Evaluate airway / suspected inhalation injury prior to transport."] : [],
      handoff_instructions: [
        "Confirm vital signs, IV access, fluid intake, analgesia, and tetanus status with receiving team.",
      ],
      aba_rationale: aba
        ? (aba.met ? `Meets ABA criteria: ${aba.triggers.join(", ")}.` : `Optional transfer - ABA criteria not met: ${aba.reason}`)
        : "ABA criteria evaluation attached in triage packet.",
    };
  }

  const text = res.text;
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return { impression: "Clinical impression unavailable.", concerns: [], handoff_instructions: [], aba_rationale: "" };
  }
  try {
    return JSON.parse(jsonMatch[0]) as TransferDocFields;
  } catch {
    return { impression: "Clinical impression unavailable.", concerns: [], handoff_instructions: [], aba_rationale: "" };
  }
}
