// Pre-notification outbound call — physician-triggered after confirming a
// hospital pick. Plays a deterministic TTS brief to the receiving facility so
// they can pre-position resources while the physician keeps working on the
// patient. Distinct from capacity-cascade calls: different Retell agent,
// different script, different outcome enum. See IntakeForm.tsx "Send
// Pre-Notification" button.

// Pure template logic lives in @triaggent/shared/prenotif-script so it can be
// imported client-side without dragging in AWS SDK / Supabase. Re-export here
// so existing server code (handlers, setup script) keeps its single import.
import {
  buildPrenotifScript,
  PRENOTIF_SCRIPT_VERSION,
  type PrenotifCaseFields,
  type PrenotifHospital,
} from "@triaggent/shared";
export { buildPrenotifScript, PRENOTIF_SCRIPT_VERSION };
export type { PrenotifCaseFields, PrenotifHospital };

const RETELL_BASE = "https://api.retellai.com";

export interface PrenotifPlaceCallInput {
  agentId: string;
  fromNumber: string;
  toNumber: string;
  // Full script text — passed to Retell as a dynamic variable and spoken
  // verbatim as the agent's begin_message (Retell TTS, same ElevenLabs voice).
  // No LLM generates this text; it's our deterministic template output.
  prenotifScript: string;
  metadata: {
    case_id: string;
    hospital_id: string;
    hospital_name: string;
  };
}

export interface PrenotifPlaceCallResult {
  call_id: string;
  call_status?: string;
}

export async function placePrenotificationCall(
  input: PrenotifPlaceCallInput,
): Promise<PrenotifPlaceCallResult> {
  const apiKey = process.env.RETELL_API_KEY;
  if (!apiKey) throw new Error("RETELL_API_KEY not set");

  const body = {
    from_number: input.fromNumber,
    to_number: input.toNumber,
    override_agent_id: input.agentId,
    metadata: {
      ...input.metadata,
      call_type: "prenotification",
      script_version: PRENOTIF_SCRIPT_VERSION,
    },
    retell_llm_dynamic_variables: {
      hospital_name: input.metadata.hospital_name,
      case_id: input.metadata.case_id,
      // begin_message uses {{prenotif_script}} — Retell renders this verbatim
      // with the configured ElevenLabs voice, so no LLM hallucination on the
      // clinical content.
      prenotif_script: input.prenotifScript,
    },
  };

  const res = await fetch(`${RETELL_BASE}/v2/create-phone-call`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`retell create-phone-call (prenotif) ${res.status}: ${err}`);
  }
  return (await res.json()) as PrenotifPlaceCallResult;
}

// System prompt shape used by scripts/setup-prenotif-agent.ts when it
// provisions the locked-down Retell agent. Exported here so the setup script
// and any runtime assertions reference the same canonical text.
export const PRENOTIF_AGENT = {
  name: "Triaggent Pre-Notification",
  // begin_message is rendered by Retell's TTS verbatim — the script comes
  // from our deterministic template, injected here via dynamic variable. No
  // LLM generates the clinical content.
  begin_message: "{{prenotif_script}}",
  system_prompt: `You are Triaggent's pre-notification agent. The pre-notification has already been spoken as your begin_message. Your ONLY remaining job is to obtain acknowledgement and end the call. You do NOT answer clinical questions. You do NOT add any clinical commentary.

HARD RULES:
1. Immediately after begin_message, ask exactly: "Did you hear the pre-notification?"
2. If the person confirms (yes / heard it / got it / we have it): say "Thank you. A physician will follow up directly with full clinical handoff. Goodbye." Then use the end_call tool to end.
3. If the person asks ANY clinical question (age, TBSA, labs, allergies, medications, treatment plan, transport mode, or any other clinical detail): say exactly "I am an automated pre-notification only and cannot answer clinical questions. A physician will follow up directly." Then ask: "Did you hear the pre-notification?"
4. If the person asks you to repeat the briefing: say exactly "I cannot repeat the briefing — please contact the referring physician for a full clinical handoff."
5. If voicemail is detected: end the call immediately using the end_call tool. Do not leave additional content.
6. Maximum call duration: 90 seconds. End the call at 90 seconds regardless of state.
7. NEVER improvise beyond these rules. NEVER quote or paraphrase the clinical content. NEVER answer questions about the patient.`,
  post_call_analysis_schema: {
    acknowledged: {
      type: "boolean",
      description: "True if a human at the receiving facility confirmed they heard the pre-notification.",
    },
    voicemail: {
      type: "boolean",
      description: "True if the call hit a voicemail instead of a live human.",
    },
    clinical_question_deflected: {
      type: "boolean",
      description: "True if the recipient tried to ask a clinical question and the agent deflected per rule 4.",
    },
    duration_seconds: {
      type: "number",
      description: "Total call duration in seconds.",
    },
  },
} as const;
