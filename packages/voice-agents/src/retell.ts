// Retell AI outbound-call client for capacity checks (per Triaggent.md L553-L555).
// Scripted agent that identifies as AI, asks structured capacity questions,
// posts outcome back to our webhook. Identification-as-AI is mandatory per MD.

const RETELL_BASE = "https://api.retellai.com";
const SCRIPT_VERSION = "capacity-v1";

export interface RetellPlaceCallInput {
  agentId: string;
  fromNumber: string;       // Retell-managed number
  toNumber: string;         // hospital transfer/capacity line (or demo override)
  metadata: {
    case_id: string;
    hospital_id: string;
    hospital_name: string;
    script_version?: string;
  };
}

export interface RetellPlaceCallResult {
  call_id: string;
  call_status?: string;
}

export async function placeCapacityCall(input: RetellPlaceCallInput): Promise<RetellPlaceCallResult> {
  const apiKey = process.env.RETELL_API_KEY;
  if (!apiKey) throw new Error("RETELL_API_KEY not set");

  const body = {
    from_number: input.fromNumber,
    to_number: input.toNumber,
    override_agent_id: input.agentId,
    metadata: {
      ...input.metadata,
      script_version: input.metadata.script_version ?? SCRIPT_VERSION,
    },
    retell_llm_dynamic_variables: {
      hospital_name: input.metadata.hospital_name,
      case_id: input.metadata.case_id,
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
    throw new Error(`retell create-phone-call ${res.status}: ${err}`);
  }
  return (await res.json()) as RetellPlaceCallResult;
}

// Script content for the capacity-check agent. Loaded into Retell's conversational
// flow when we provision the agent (either manually via dashboard or via API).
// Key requirements from MD:
//   • Identifies as AI at the very start of the call
//   • Structured capacity question
//   • Collects outcome via post_call_analysis custom data
export const CAPACITY_SCRIPT = {
  identification:
    "Hi, this is an automated AI agent calling on behalf of a transferring physician. This call may be recorded. We are checking on burn-unit bed availability.",
  core_questions: [
    "Do you currently have any available beds in your burn unit?",
    "Approximately how many beds are open?",
    "What is a realistic ETA for a transfer acceptance decision from your team?",
  ],
  post_call_analysis_schema: {
    bed_available: { type: "boolean", description: "True if any burn-unit bed is available right now." },
    bed_count: { type: "number", description: "Number of open burn-unit beds mentioned, 0 if none." },
    eta_minutes: { type: "number", description: "ETA to transfer decision in minutes, null if not given." },
    notes: { type: "string", description: "One sentence summary of any nuance (policy constraints, refusals, etc.)" },
  },
};
