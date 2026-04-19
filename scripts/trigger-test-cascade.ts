import { config } from "dotenv";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
config({ path: resolve(process.cwd(), "../.env.local") });

import { supabaseService } from "@triaggent/shared";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";

// Invokes the TriaggentCapacityWorker Lambda with a cascade payload for
// Parkland (or first synthetic hospital). Uses a proper UUID so the webhook
// flow writes cleanly to call_log.

async function main() {
  const target = process.argv[2] ?? "syn-tx-parkland";
  const { data, error } = await supabaseService()
    .from("hospitals")
    .select("id, name, phone")
    .eq("nird_id", target)
    .single();
  if (error || !data) throw new Error(`hospital lookup failed: ${error?.message}`);

  const payload = {
    mode: "cascade" as const,
    caseId: randomUUID(),
    hospitals: [{ id: data.id, name: data.name, phone: data.phone }],
    clientEnv: "development" as const,
  };

  const lambda = new LambdaClient({ region: process.env.AWS_REGION ?? "us-east-1" });
  const fnName = await resolveFnName("TriaggentCapacityWorker");
  console.log("invoking:", fnName);
  const res = await lambda.send(new InvokeCommand({
    FunctionName: fnName,
    Payload: Buffer.from(JSON.stringify(payload)),
  }));

  const body = Buffer.from(res.Payload ?? new Uint8Array()).toString("utf8");
  console.log("caseId:", payload.caseId);
  console.log("response:", body);
}

async function resolveFnName(prefix: string): Promise<string> {
  const { LambdaClient: L, ListFunctionsCommand } = await import("@aws-sdk/client-lambda");
  const client = new L({ region: process.env.AWS_REGION ?? "us-east-1" });
  const r = await client.send(new ListFunctionsCommand({}));
  const match = r.Functions?.find((f) => (f.FunctionName ?? "").startsWith(prefix) || (f.FunctionName ?? "").includes("CapacityWorker"));
  if (!match?.FunctionName) throw new Error("CapacityWorker Lambda not found");
  return match.FunctionName;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
