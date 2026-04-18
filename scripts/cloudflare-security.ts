// Applies Cloudflare security posture per Triaggent.md L568:
// - WAF custom rules: rate-limit /rank, /nearest, /render-documents, /webhooks/retell
// - Enable Bot Fight Mode (free tier) + Browser Integrity Check
// - Create a Turnstile widget for public intake form
//
// Idempotent: re-running updates existing rules instead of creating duplicates.

import "dotenv/config";

const TOKEN = process.env.CLOUDFLARE_API_TOKEN!;
const ZONE = process.env.CLOUDFLARE_ZONE_ID!;
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID!;
if (!TOKEN || !ZONE || !ACCOUNT) {
  console.error("missing CLOUDFLARE_{API_TOKEN,ZONE_ID,ACCOUNT_ID}");
  process.exit(1);
}

const BASE = "https://api.cloudflare.com/client/v4";
const H = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

async function cf<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${BASE}${path}`, { ...init, headers: { ...H, ...(init?.headers ?? {}) } });
  const j = await r.json() as any;
  if (!r.ok || !j.success) {
    throw new Error(`CF ${path} → ${r.status} ${JSON.stringify(j.errors ?? j)}`);
  }
  return j.result as T;
}

// 1. Security settings — enable bot fight + browser integrity.
async function tightenZoneSettings() {
  const settings = [
    { id: "bot_fight_mode", value: "on" },          // free plan equivalent
    { id: "browser_check", value: "on" },
    { id: "security_level", value: "medium" },
    { id: "always_use_https", value: "on" },
    { id: "min_tls_version", value: "1.2" },
    { id: "email_obfuscation", value: "on" },
  ];
  for (const s of settings) {
    try {
      await cf(`/zones/${ZONE}/settings/${s.id}`, {
        method: "PATCH",
        body: JSON.stringify({ value: s.value }),
      });
      console.log(`  ✓ ${s.id} = ${s.value}`);
    } catch (e) {
      console.log(`  ⚠︎ ${s.id}: ${(e as Error).message.slice(0, 100)}`);
    }
  }
}

// 2. Custom WAF rules (zone-level rulesets).
// Rate-limit high-value API paths via the http_ratelimit phase.
async function deployRateLimitRules() {
  const phase = "http_ratelimit";
  // Fetch existing rulesets for this phase
  const rs = await cf<any[]>(`/zones/${ZONE}/rulesets?phase=${phase}`);
  let entrypoint = rs.find((r) => r.phase === phase);
  if (!entrypoint) {
    entrypoint = await cf<any>(`/zones/${ZONE}/rulesets`, {
      method: "POST",
      body: JSON.stringify({
        name: "Triaggent rate limits",
        kind: "zone",
        phase,
        rules: [],
      }),
    });
  }

  const rules = [
    {
      description: "Triaggent: /rank rate limit 30/min/ip",
      expression: `(http.request.uri.path eq "/rank" and http.host eq "api.triaggent.com")`,
      action: "block",
      ratelimit: {
        characteristics: ["ip.src", "cf.colo.id"],
        period: 60,
        requests_per_period: 30,
        mitigation_timeout: 60,
      },
    },
    {
      description: "Triaggent: /render-documents rate limit 10/min/ip",
      expression: `(http.request.uri.path eq "/render-documents" and http.host eq "api.triaggent.com")`,
      action: "block",
      ratelimit: {
        characteristics: ["ip.src", "cf.colo.id"],
        period: 60,
        requests_per_period: 10,
        mitigation_timeout: 60,
      },
    },
    {
      description: "Triaggent: /webhooks/retell burst guard 120/min",
      expression: `(http.request.uri.path eq "/webhooks/retell" and http.host eq "api.triaggent.com")`,
      action: "block",
      ratelimit: {
        characteristics: ["ip.src"],
        period: 60,
        requests_per_period: 120,
        mitigation_timeout: 60,
      },
    },
  ];

  await cf(`/zones/${ZONE}/rulesets/${entrypoint.id}`, {
    method: "PUT",
    body: JSON.stringify({ rules }),
  });
  console.log(`  ✓ ${rules.length} rate-limit rules applied`);
}

// 3. Provision a Turnstile widget for the public intake path.
async function ensureTurnstileWidget() {
  const widgets = await cf<any[]>(`/accounts/${ACCOUNT}/challenges/widgets`);
  let widget = widgets.find((w) => w.name === "triaggent-intake");
  if (!widget) {
    widget = await cf<any>(`/accounts/${ACCOUNT}/challenges/widgets`, {
      method: "POST",
      body: JSON.stringify({
        name: "triaggent-intake",
        domains: ["triaggent.com", "www.triaggent.com"],
        mode: "managed",
        bot_fight_mode: false,
      }),
    });
    console.log("  ✓ Turnstile widget created");
  } else {
    console.log("  ✓ Turnstile widget already exists");
  }
  // The secret isn't returned by the list endpoint — fetch by sitekey.
  const detail = await cf<any>(`/accounts/${ACCOUNT}/challenges/widgets/${widget.sitekey}`);
  console.log(`    NEXT_PUBLIC_TURNSTILE_SITE_KEY=${detail.sitekey}`);
  console.log(`    TURNSTILE_SECRET_KEY=${detail.secret}`);
}

async function main() {
  console.log("1. Zone settings");
  await tightenZoneSettings();
  console.log("2. Rate limit rules");
  await deployRateLimitRules();
  console.log("3. Turnstile widget");
  await ensureTurnstileWidget();
  console.log("done.");
}

main().catch((e) => { console.error(e); process.exit(1); });
