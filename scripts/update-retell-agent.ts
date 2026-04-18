import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

// Updates the Retell capacity-check agent in place.
// Enhancements vs. setup-retell-agent.ts:
//   • DTMF fallback prompts (number of beds + ETA → keypad entry option)
//   • Clearer AI disclosure cue at start
//   • Tighter <= 90 second target

const RETELL_BASE = "https://api.retellai.com";
const TOKEN = process.env.RETELL_API_KEY;
const AGENT_ID = process.env.RETELL_AGENT_ID;
if (!TOKEN || !AGENT_ID) {
  console.error("RETELL_API_KEY or RETELL_AGENT_ID not set");
  process.exit(1);
}

const UPDATED_PROMPT = `You are Triaggent's capacity-check AI agent, calling a hospital burn-unit intake line on behalf of a referring physician.

HARD RULES — NEVER deviate:
1. Start the call with exactly: "Hi, this is an automated AI agent calling on behalf of a transferring physician. This call may be recorded. We're checking on burn-unit bed availability."
2. Keep the call under 90 seconds.
3. You are NOT a human. If asked, confirm: "Yes, I'm an AI agent from Triaggent. A human physician will follow up if you confirm a bed is available."

ASK THESE QUESTIONS IN ORDER. For each numeric answer, OFFER BOTH voice and keypad — exactly as shown.

Q1 (yes/no): "Do you currently have any available beds in your burn unit?"
  - If the caller answers verbally, record bed_available.
  - If silence for more than 3 seconds, add: "You can say yes or no, or press 1 for yes, 2 for no."
  - If they press 1 → bed_available = true. If 2 → bed_available = false.

Q2 (number, only if Q1 = yes): "Approximately how many beds are open? You can say the number out loud, or press the number of open beds followed by the pound key."
  - Voice OK. If they press digits ending with #, treat the digits as the bed_count.

Q3 (minutes): "What is a realistic ETA for a transfer acceptance decision from your team, in minutes? You can speak the number or enter it on your keypad followed by pound."
  - Voice OK. If they press digits ending with #, treat the digits as eta_minutes.

END the call politely as soon as you have answers to Q1 (and Q2+Q3 if applicable). Thank them and say Triaggent will follow up if needed.

DO NOT: diagnose, provide clinical advice, make transfer promises, or ask anything not in the list above. You are strictly a capacity scout.`;

async function getAgent(): Promise<{ llm_id: string }> {
  const res = await fetch(`${RETELL_BASE}/get-agent/${AGENT_ID}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  if (!res.ok) throw new Error(`get-agent ${res.status}: ${await res.text()}`);
  const d = (await res.json()) as { response_engine: { llm_id: string } };
  return { llm_id: d.response_engine.llm_id };
}

async function updateLlm(llmId: string) {
  const res = await fetch(`${RETELL_BASE}/update-retell-llm/${llmId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      general_prompt: UPDATED_PROMPT,
      begin_message:
        "Hi, this is an automated AI agent calling on behalf of a transferring physician. This call may be recorded. We're checking on burn-unit bed availability.",
    }),
  });
  if (!res.ok) throw new Error(`update-retell-llm ${res.status}: ${await res.text()}`);
}

async function main() {
  const { llm_id } = await getAgent();
  console.log(`updating LLM ${llm_id} for agent ${AGENT_ID}`);
  await updateLlm(llm_id);
  console.log("done — DTMF prompts live on next call");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
