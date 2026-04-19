import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import { PRENOTIF_AGENT } from "@triaggent/voice-agents";

// Provisions the locked-down Retell agent used by /prenotify. Distinct from
// the capacity-check agent: plays a pre-rendered MP3 then refuses clinical
// Q&A. Run once per environment. Prints RETELL_PRENOTIF_AGENT_ID= for the
// operator to paste into .env.local before redeploying the Lambda.

const RETELL_BASE = "https://api.retellai.com";
const TOKEN = process.env.RETELL_API_KEY;
if (!TOKEN) {
  console.error("RETELL_API_KEY not set");
  process.exit(1);
}

async function createLlm(): Promise<string> {
  const res = await fetch(`${RETELL_BASE}/create-retell-llm`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4o",
      general_prompt: PRENOTIF_AGENT.system_prompt,
      general_tools: [
        {
          type: "end_call",
          name: "end_call",
          description: "End the call once acknowledgement is received or when voicemail / 90s hard cap is hit.",
        },
      ],
      begin_message: PRENOTIF_AGENT.begin_message,
    }),
  });
  if (!res.ok) throw new Error(`create-retell-llm ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { llm_id: string };
  return data.llm_id;
}

async function createAgent(llmId: string): Promise<string> {
  const schema = PRENOTIF_AGENT.post_call_analysis_schema;
  const res = await fetch(`${RETELL_BASE}/create-agent`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      response_engine: { type: "retell-llm", llm_id: llmId },
      voice_id: "11labs-Adrian",
      agent_name: PRENOTIF_AGENT.name,
      language: "en-US",
      webhook_url: "https://api.triaggent.com/webhooks/retell",
      // Hard cap the conversation — safety rail against any hallucinated Q&A.
      max_call_duration_ms: 90_000,
      post_call_analysis_data: [
        { type: "boolean", name: "acknowledged", description: schema.acknowledged.description },
        { type: "boolean", name: "voicemail", description: schema.voicemail.description },
        { type: "boolean", name: "clinical_question_deflected", description: schema.clinical_question_deflected.description },
        { type: "number",  name: "duration_seconds", description: schema.duration_seconds.description },
      ],
    }),
  });
  if (!res.ok) throw new Error(`create-agent ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { agent_id: string };
  return data.agent_id;
}

async function main() {
  console.log("creating pre-notification LLM...");
  const llmId = await createLlm();
  console.log("  llm_id:", llmId);
  console.log("creating pre-notification agent...");
  const agentId = await createAgent(llmId);
  console.log("\nRETELL_PRENOTIF_AGENT_ID=" + agentId);
  console.log("\nPaste the line above into .env.local, then redeploy Lambda.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
