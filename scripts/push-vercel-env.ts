import { config } from "dotenv";
import { resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";

config({ path: resolve(process.cwd(), "../.env.local") });

const TOKEN = process.env.VERCEL_TOKEN;
if (!TOKEN) {
  console.error("Set VERCEL_TOKEN in env");
  process.exit(1);
}

const WEB_PROJECT_FILE = resolve(process.cwd(), "../apps/web/.vercel/project.json");
const ROOT_PROJECT_FILE = resolve(process.cwd(), "../.vercel/project.json");
const PROJECT_FILE = existsSync(WEB_PROJECT_FILE) ? WEB_PROJECT_FILE : ROOT_PROJECT_FILE;
const { projectId, orgId } = JSON.parse(readFileSync(PROJECT_FILE, "utf8")) as { projectId: string; orgId: string };

// Env vars to push. NEXT_PUBLIC_* values ship to the browser.
// Server-only secrets stay encrypted server-side.
const VARS: Array<{ key: string; value: string; type: "plain" | "encrypted" }> = [
  { key: "NEXT_PUBLIC_SUPABASE_URL", value: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", type: "plain" },
  { key: "NEXT_PUBLIC_SUPABASE_ANON_KEY", value: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", type: "plain" },
  { key: "NEXT_PUBLIC_TRIAGGENT_API", value: process.env.NEXT_PUBLIC_TRIAGGENT_API ?? "", type: "plain" },
  { key: "SUPABASE_SERVICE_ROLE_KEY", value: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "", type: "encrypted" },
  { key: "SUPABASE_DB_URL", value: process.env.SUPABASE_DB_URL ?? "", type: "encrypted" },
  { key: "IBM_BOB_API_KEY", value: process.env.IBM_BOB_API_KEY ?? "", type: "encrypted" },
  { key: "IBM_BOB_API_BASE", value: process.env.IBM_BOB_API_BASE ?? "", type: "plain" },
  { key: "IBM_BOB_MODEL", value: process.env.IBM_BOB_MODEL ?? "", type: "plain" },
  { key: "AWS_REGION", value: process.env.AWS_REGION ?? "", type: "plain" },
  { key: "AWS_LOCATION_REGION", value: process.env.AWS_LOCATION_REGION ?? "", type: "plain" },
  { key: "AWS_LOCATION_API_KEY", value: process.env.AWS_LOCATION_API_KEY ?? "", type: "encrypted" },
  { key: "ANTHROPIC_API_KEY", value: process.env.ANTHROPIC_API_KEY ?? "", type: "encrypted" },
];

const API = `https://api.vercel.com/v10/projects/${projectId}/env?teamId=${orgId}`;

async function existingKeys(): Promise<Map<string, string>> {
  const res = await fetch(API, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) throw new Error(`list envs failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { envs: Array<{ id: string; key: string }> };
  return new Map(body.envs.map((e) => [e.key, e.id]));
}

async function upsert(key: string, value: string, type: "plain" | "encrypted") {
  const existing = await existingKeys();
  const payload = {
    key,
    value,
    target: ["production", "preview", "development"],
    type,
  };

  if (existing.has(key)) {
    const id = existing.get(key)!;
    const res = await fetch(`https://api.vercel.com/v10/projects/${projectId}/env/${id}?teamId=${orgId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ value, target: payload.target, type }),
    });
    if (!res.ok) throw new Error(`update ${key} failed: ${res.status} ${await res.text()}`);
    console.log(`  ↻ updated ${key}`);
  } else {
    const res = await fetch(API, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`create ${key} failed: ${res.status} ${await res.text()}`);
    console.log(`  + created ${key}`);
  }
}

async function main() {
  console.log(`pushing ${VARS.length} env vars to Vercel project ${projectId}`);
  for (const v of VARS) {
    if (!v.value) {
      console.log(`  ! skipping ${v.key} (empty)`);
      continue;
    }
    await upsert(v.key, v.value, v.type);
  }
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
