import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import { CAPACITY_SCRIPT } from "@triaggent/voice-agents";

// Creates (or idempotently updates) the Retell "Triaggent Capacity Check" agent.
// Saves the agent_id to stdout — paste into .env.local as RETELL_AGENT_ID.
// Webhook URL: https://api.triaggent.com/webhooks/retell (set at agent or account level).

const RETELL_BASE = "https://api.retellai.com";
const TOKEN = process.env.RETELL_API_KEY;
if (!TOKEN) {
  console.error("RETELL_API_KEY not set");
  process.exit(1);
}

const SYSTEM_PROMPT = `You are Triaggent's capacity-check AI agent, calling a hospital burn-unit intake line on behalf of a referring physician.

HARD RULES — NEVER deviate:
1. At the start of EVERY call, say exactly: "${CAPACITY_SCRIPT.identification}"
2. Keep the call under 2 minutes. Ask short, specific questions.
3. You are NOT a human. If asked, confirm: "Yes, I'm an AI agent from Triaggent. A human physician will follow up if you confirm a bed is available."

QUESTIONS TO ASK (in order):
${CAPACITY_SCRIPT.core_questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}

END THE CALL politely as soon as you have an answer to question 1. Thank the person and say Triaggent will follow up if needed.

DO NOT: diagnose, provide clinical advice, or make transfer promises. You are strictly a capacity-scout.`;

async function createLlm(): Promise<string> {
  const res = await fetch(`${RETELL_BASE}/create-retell-llm`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4o",
      general_prompt: SYSTEM_PROMPT,
      general_tools: [],
      begin_message: CAPACITY_SCRIPT.identification,
    }),
  });
  if (!res.ok) throw new Error(`create-retell-llm ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { llm_id: string };
  return data.llm_id;
}

async function createAgent(llmId: string): Promise<string> {
  const res = await fetch(`${RETELL_BASE}/create-agent`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      response_engine: { type: "retell-llm", llm_id: llmId },
      voice_id: "11labs-Adrian",
      agent_name: "Triaggent Capacity Check",
      language: "en-US",
      webhook_url: "https://api.triaggent.com/webhooks/retell",
      post_call_analysis_data: [
        { type: "boolean", name: "bed_available", description: "True if any burn-unit bed is available right now." },
        { type: "number", name: "bed_count", description: "Number of open burn-unit beds mentioned. 0 if none." },
        { type: "number", name: "eta_minutes", description: "ETA to transfer decision in minutes, or null." },
        { type: "string", name: "notes", description: "One-sentence summary of any nuance." },
      ],
    }),
  });
  if (!res.ok) throw new Error(`create-agent ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { agent_id: string };
  return data.agent_id;
}

async function main() {
  console.log("creating Retell LLM...");
  const llmId = await createLlm();
  console.log("  llm_id:", llmId);
  console.log("creating Retell agent...");
  const agentId = await createAgent(llmId);
  console.log("\nRETELL_AGENT_ID=", agentId);
  console.log("\nPaste the line above into .env.local, then redeploy Lambda.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
