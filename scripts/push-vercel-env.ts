import { config } from "dotenv";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

config({ path: resolve(process.cwd(), "../.env.local") });

const TOKEN = process.env.VERCEL_TOKEN;
if (!TOKEN) {
  console.error("Set VERCEL_TOKEN in env");
  process.exit(1);
}

const PROJECT_FILE = resolve(process.cwd(), "../apps/web/.vercel/project.json");
const { projectId, orgId } = JSON.parse(readFileSync(PROJECT_FILE, "utf8")) as { projectId: string; orgId: string };

// Env vars to push. NEXT_PUBLIC_* values ship to the browser.
// Server-only secrets (SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY) stay server-side.
const VARS: Array<{ key: string; value: string; type: "plain" | "encrypted" }> = [
  { key: "NEXT_PUBLIC_SUPABASE_URL", value: process.env.NEXT_PUBLIC_SUPABASE_URL!, type: "plain" },
  { key: "NEXT_PUBLIC_SUPABASE_ANON_KEY", value: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, type: "plain" },
  { key: "NEXT_PUBLIC_TRIAGGENT_API", value: process.env.NEXT_PUBLIC_TRIAGGENT_API!, type: "plain" },
  { key: "SUPABASE_SERVICE_ROLE_KEY", value: process.env.SUPABASE_SERVICE_ROLE_KEY!, type: "encrypted" },
  { key: "SUPABASE_DB_URL", value: process.env.SUPABASE_DB_URL!, type: "encrypted" },
  { key: "ANTHROPIC_API_KEY", value: process.env.ANTHROPIC_API_KEY!, type: "encrypted" },
  { key: "NEXT_PUBLIC_TURNSTILE_SITE_KEY", value: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!, type: "plain" },
  { key: "TURNSTILE_SECRET_KEY", value: process.env.TURNSTILE_SECRET_KEY!, type: "encrypted" },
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
