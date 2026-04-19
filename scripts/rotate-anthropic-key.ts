// Rotate ANTHROPIC_API_KEY in .env.local and Vercel (dev target by default).
//
// Usage:
//   cd scripts
//   VERCEL_TOKEN=... pnpm tsx rotate-anthropic-key.ts <new-key> [--all-targets] [--secrets-manager]
//
// Flags:
//   --all-targets       also update production + preview on Vercel (default: development only)
//   --secrets-manager   also update AWS Secrets Manager `triaggent/production`
//                       (needed for the Lambda at api.triaggent.com that actually
//                       serves /voice-briefing and /render-documents in prod)
//
// The new key is:
//   1. Written to ../.env.local (ANTHROPIC_API_KEY line replaced in-place)
//   2. Upserted to Vercel project env via the REST API
//   3. (optional) Merged into the AWS Secrets Manager blob

import { config } from "dotenv";
import { resolve } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";

const ENV_PATH = resolve(process.cwd(), "../.env.local");
config({ path: ENV_PATH });

const argv = process.argv.slice(2);
const newKey = argv.find((a) => !a.startsWith("--"));
const allTargets = argv.includes("--all-targets");
const syncSecrets = argv.includes("--secrets-manager");

if (!newKey) {
  console.error("usage: pnpm tsx rotate-anthropic-key.ts <new-key> [--all-targets] [--secrets-manager]");
  process.exit(1);
}
if (!newKey.startsWith("sk-ant-")) {
  console.error(`refusing to rotate: key does not start with "sk-ant-" (got ${newKey.slice(0, 10)}…)`);
  process.exit(1);
}

const VERCEL_TOKEN = process.env.VERCEL_TOKEN;
if (!VERCEL_TOKEN) {
  console.error("Set VERCEL_TOKEN in env (https://vercel.com/account/tokens)");
  process.exit(1);
}

const PROJECT_FILE = resolve(process.cwd(), "../apps/web/.vercel/project.json");
const { projectId, orgId } = JSON.parse(readFileSync(PROJECT_FILE, "utf8")) as { projectId: string; orgId: string };

const TARGETS = allTargets ? ["production", "preview", "development"] : ["development"];

async function updateLocalEnv() {
  const current = readFileSync(ENV_PATH, "utf8");
  const line = `ANTHROPIC_API_KEY=${newKey}`;
  let next: string;
  if (/^ANTHROPIC_API_KEY=.*$/m.test(current)) {
    next = current.replace(/^ANTHROPIC_API_KEY=.*$/m, line);
  } else {
    next = current.trimEnd() + `\n\n# ==== Anthropic (Claude) ====\n${line}\n`;
  }
  writeFileSync(ENV_PATH, next);
  console.log(`  ✓ .env.local: ANTHROPIC_API_KEY updated`);
}

async function updateVercel() {
  const listUrl = `https://api.vercel.com/v10/projects/${projectId}/env?teamId=${orgId}`;
  const listRes = await fetch(listUrl, { headers: { Authorization: `Bearer ${VERCEL_TOKEN}` } });
  if (!listRes.ok) throw new Error(`vercel list failed: ${listRes.status} ${await listRes.text()}`);
  const body = (await listRes.json()) as { envs: Array<{ id: string; key: string; target: string[] }> };

  // Vercel stores one row per (key, target-set). Update every row whose target
  // intersects our TARGETS so we don't leave a stale decrypted copy behind.
  const matches = body.envs.filter(
    (e) => e.key === "ANTHROPIC_API_KEY" && e.target.some((t) => TARGETS.includes(t)),
  );

  if (matches.length === 0) {
    const createRes = await fetch(listUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${VERCEL_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ key: "ANTHROPIC_API_KEY", value: newKey, target: TARGETS, type: "encrypted" }),
    });
    if (!createRes.ok) throw new Error(`vercel create failed: ${createRes.status} ${await createRes.text()}`);
    console.log(`  + created ANTHROPIC_API_KEY on Vercel [${TARGETS.join(", ")}]`);
    return;
  }

  for (const m of matches) {
    const patchUrl = `https://api.vercel.com/v10/projects/${projectId}/env/${m.id}?teamId=${orgId}`;
    const patchRes = await fetch(patchUrl, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${VERCEL_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ value: newKey, target: m.target, type: "encrypted" }),
    });
    if (!patchRes.ok) throw new Error(`vercel patch failed: ${patchRes.status} ${await patchRes.text()}`);
    console.log(`  ↻ updated ANTHROPIC_API_KEY on Vercel [${m.target.join(", ")}]`);
  }
}

async function updateSecretsManager() {
  const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = await import(
    "@aws-sdk/client-secrets-manager"
  );
  const client = new SecretsManagerClient({ region: process.env.AWS_REGION ?? "us-east-1" });
  const SECRET_NAME = "triaggent/production";
  const current = await client.send(new GetSecretValueCommand({ SecretId: SECRET_NAME }));
  const payload = JSON.parse(current.SecretString ?? "{}") as Record<string, string>;
  payload.ANTHROPIC_API_KEY = newKey;
  await client.send(new UpdateSecretCommand({ SecretId: SECRET_NAME, SecretString: JSON.stringify(payload) }));
  console.log(`  ✓ AWS Secrets Manager: ${SECRET_NAME} updated`);
  console.log(`    (Lambda picks up new secret on next cold start — redeploy or force a cold start if you need it immediately)`);
}

async function main() {
  console.log(`rotating ANTHROPIC_API_KEY → ${newKey.slice(0, 14)}…${newKey.slice(-6)}`);
  console.log(`  vercel targets: ${TARGETS.join(", ")}`);
  console.log(`  secrets manager: ${syncSecrets ? "yes" : "no"}`);
  console.log("");

  await updateLocalEnv();
  await updateVercel();
  if (syncSecrets) await updateSecretsManager();

  console.log("");
  console.log("done. Trigger a new Vercel dev deploy (or `vercel dev` restart) to pick up the new key.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
