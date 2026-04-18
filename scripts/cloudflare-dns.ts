import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

const TOKEN = process.env.CLOUDFLARE_API_TOKEN!;
const ZONE = process.env.CLOUDFLARE_ZONE_ID!;
if (!TOKEN || !ZONE) {
  console.error("missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ZONE_ID");
  process.exit(1);
}

// MD Hour 0-2: api.triaggent.com behind Cloudflare → AWS API Gateway.
// MD Hour 17-20: adds WAF/Turnstile/Zero Trust. For now we just create the
// proxied DNS records so the custom domain works.
//
// Apex + www → Vercel (CNAME target provided by Vercel for the project).
// api    → AWS API Gateway HTTP API default endpoint.

const API_GATEWAY_HOST = "6rrvzpounj.execute-api.us-east-1.amazonaws.com";
const VERCEL_ANAME_TARGET = "cname.vercel-dns.com";

interface RecordSpec {
  type: "A" | "AAAA" | "CNAME";
  name: string;          // e.g. "api"
  content: string;
  proxied: boolean;
  ttl?: number;          // ignored when proxied=true
  comment?: string;
}

const RECORDS: RecordSpec[] = [
  { type: "CNAME", name: "api", content: API_GATEWAY_HOST, proxied: true, comment: "AWS API Gateway" },
  { type: "CNAME", name: "@", content: VERCEL_ANAME_TARGET, proxied: true, comment: "Vercel apex (CNAME flattening)" },
  { type: "CNAME", name: "www", content: VERCEL_ANAME_TARGET, proxied: true, comment: "Vercel www" },
];

type CFListResult = { id: string; type: string; name: string; content: string }[];

async function listExisting(): Promise<CFListResult> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${ZONE}/dns_records?per_page=500`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const j = (await res.json()) as { success: boolean; result: CFListResult; errors?: unknown };
  if (!j.success) throw new Error(`list failed: ${JSON.stringify(j.errors)}`);
  return j.result;
}

async function upsert(spec: RecordSpec, existing: CFListResult) {
  const fullName = spec.name === "@" ? "triaggent.com" : `${spec.name}.triaggent.com`;
  const match = existing.find((r) => r.name === fullName && r.type === spec.type);

  const body = {
    type: spec.type,
    name: spec.name,
    content: spec.content,
    proxied: spec.proxied,
    ttl: spec.proxied ? 1 : spec.ttl ?? 300,
    comment: spec.comment,
  };

  if (match) {
    const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${ZONE}/dns_records/${match.id}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await res.json()) as { success: boolean; errors?: unknown };
    if (!j.success) throw new Error(`update ${fullName} ${spec.type}: ${JSON.stringify(j.errors)}`);
    console.log(`  ↻ updated ${fullName} ${spec.type} → ${spec.content}`);
  } else {
    const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${ZONE}/dns_records`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await res.json()) as { success: boolean; errors?: unknown };
    if (!j.success) throw new Error(`create ${fullName} ${spec.type}: ${JSON.stringify(j.errors)}`);
    console.log(`  + created ${fullName} ${spec.type} → ${spec.content}`);
  }
}

async function main() {
  const existing = await listExisting();
  console.log(`zone has ${existing.length} existing records`);
  for (const spec of RECORDS) {
    await upsert(spec, existing);
  }
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
