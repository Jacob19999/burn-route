# Triaggent Security Posture

*Prepared for Vanta prize submission · O1 Summit 2026 HealthTech*
*Generated 2026-04-18*

## Summary

Triaggent is an autonomous burn-care referral agent operating over protected
health information (PHI-adjacent) in a live clinical context. Security posture
prioritizes (a) confidentiality of patient intake data, (b) integrity of the
routing recommendation, and (c) auditable physician accountability for every
decision surfaced by the system.

## Data classification

| Category | Examples | Storage | At-rest encryption |
|---|---|---|---|
| Patient clinical inputs | age, TBSA, mechanism, inhalation flag | Supabase `cases` | pg AES-256 (Supabase default) |
| Patient location | lat/lng resolved from ZIP/city/address | Supabase `cases.patient_location` (PostGIS) | pg AES-256 |
| Voice briefing transcripts + MP3 | Claude-generated scripts, ElevenLabs audio | S3 `triaggent-voice-<acct>-<region>` | SSE-KMS (`alias/triaggent`) |
| Transfer PDF packets | Case summary + top-3 receiving centers | S3 `triaggent-docs-<acct>-<region>` | SSE-KMS (`alias/triaggent`) |
| Physician identity | Clerk user id (when signed in) | Supabase `cases.created_by` | pg AES-256 |
| Hospital reference data | NIRD dataset (635 centers, public) | Supabase `hospitals` | n/a (public) |

No names, contact info, or SSNs are collected at intake. Patient demographics
stop at age, weight, and TBSA.

## Network architecture

```
  Browser ──HTTPS──▶ Cloudflare (WAF, Turnstile, rate limit)
                         │
                         ├──▶ Vercel (Next.js SSR — triaggent.com, www)
                         │
                         └──▶ AWS API Gateway v2 — api.triaggent.com
                                  │
                                  ├── Lambda: /health
                                  ├── Lambda: /rank          (criteria + transport + capacity)
                                  ├── Lambda: /nearest       (Tier C location-only)
                                  ├── Lambda: /render-documents (voice + PDF)
                                  ├── Lambda: /fallback-static (Tier D edge-cached)
                                  └── Lambda: /webhooks/retell  (signed)
                                           │
                                           ├──▶ Supabase (RLS on every table)
                                           ├──▶ S3 (SSE-KMS)
                                           ├──▶ OSRM EC2 (private VPC)
                                           ├──▶ Anthropic API
                                           └──▶ ElevenLabs / Retell / TinyFish
```

All traffic between the browser and our origins is HTTPS-only with TLS 1.2+
enforced at Cloudflare. Custom domain `api.triaggent.com` terminates TLS at
API Gateway via an ACM cert.

## Access control

**Supabase** — Row-Level Security is enabled on every application table. The
`supabaseService` client (service-role key) is used only from server-side
Lambdas; browser code uses the anon key and cannot escape RLS. See migration
`0010_rls_baseline.sql`.

**AWS IAM** — each Lambda has a least-privilege execution role:
- Documents Lambda: `s3:PutObject` + `s3:GetObject` only on the two Triaggent
  buckets; `kms:GenerateDataKey` + `kms:Decrypt` only on `alias/triaggent`.
- All Lambdas: `secretsmanager:GetSecretValue` scoped to the
  `triaggent/production-*` ARN pattern.
- No Lambda has `s3:*` or wildcard KMS permissions.

**Clerk** (optional, scaffolded) — when
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is set, the Next.js middleware enforces
auth on `/api/*` routes. The web /rank handler attaches the Clerk `userId` as
`physicianId` in the response so downstream documents can persist
`cases.created_by`.

## Secrets management

All third-party API keys live in a single AWS Secrets Manager secret:

```
arn:aws:secretsmanager:us-east-1:<account>:secret:triaggent/production-*
```

Keys stored: Supabase service-role, Anthropic, ElevenLabs, Retell, TinyFish,
OSRM base URL. Rotation is manual for the hackathon; post-demo we rotate on
every deploy (see `scripts/push-secrets-manager.ts`).

Lambda execution roles hold `GetSecretValue` on this ARN; no other IAM
principal has read access. Secrets are also currently materialized into
Lambda env vars at deploy time from the developer's `.env.local` so handlers
that haven't migrated to runtime-fetching still work. The env-var path is
opaque in CloudFormation output — no secret value is written to any template.

`.env.local` is gitignored. `git log -- .env.local` returns empty.

## Edge protections

**Cloudflare WAF** — rate-limit rule applied via
`scripts/cloudflare-security.ts`. Free plan allows 1 rule with
period=10s and mitigation=10s, so we consolidate the two most
expensive paths under one rule:
- `/rank`, `/render-documents`, `/render-documents-tierc`: 5 req /
  10s / IP (≈30/min burst), 10s block.
- `/webhooks/retell` intentionally uncovered — it already
  authenticates by HMAC signature before any downstream work.

When we upgrade to Business, the script re-expands into the three
dedicated rules with per-path limits documented here.

**Browser Integrity Check**, **Security Level: Medium**,
**Always-HTTPS**, **TLS 1.2 minimum**, and **Email Obfuscation** are
enabled on the zone. Bot Fight Mode requires a paid plan and is
deferred until we upgrade past Free.

**Turnstile** — initially shipped as the bot-protection layer on the
public intake form, removed for the hackathon demo to eliminate
token-refresh UX friction during live submissions. The widget
definition is still provisioned in the Cloudflare account
(`triaggent-intake`) and the server-side verification pattern is
documented in this repo's history. Restoring it is a 10-minute job:
add `verifyTurnstileToken()` back to packages/shared, wire the
site/secret keys into env, and re-render the widget in IntakeForm.
Post-demo we run Turnstile + Clerk + WAF together — each filters a
different class of threat.

**Zero Trust** — admin dashboards (when added post-demo) will be behind
Cloudflare Access with email-domain restrictions to `@triaggent.com`
employees only.

## Webhook integrity

`/webhooks/retell` verifies the `Retell-Signature` header against
`RETELL_WEBHOOK_SECRET` (HMAC-SHA256) before persisting any call transcript.
Invalid signatures return 401 and are logged to CloudWatch.

## Retell outbound calling throttle

Per Triaggent.md L546: max 1 Retell call per hospital per 15 minutes. The
`capacity-worker` queue enforces this in `services/capacity-worker/src/throttle.ts`
and every call is audit-logged to `call_log` with physician context, hospital,
and call purpose. This prevents us from behaving like a robocaller against
clinical staff.

## Observability

- **CloudWatch Logs** — structured JSON from every Lambda (Powertools logger
  planned; current handlers log with contextual `caseId` and `physicianId`).
- **CloudFormation drift detection** — weekly cron via GitHub Actions post-demo.
- **Supabase logs** — all RPC calls visible in the project's logs tab.

## Degradation as a security feature

Triaggent has four degradation tiers (A through D). Tier D serves a
Cloudflare-cacheable static list of national ABA-verified burn centers so
that even a total origin outage (Lambda cold-start failure, Supabase
unreachable, Anthropic rate-limit) does not leave a physician staring at a
blank screen during an active emergency. This is a core reliability
*and* safety property: the physician always gets actionable phone numbers.

## Clinical positioning

Triaggent is positioned as a clinical decision support tool, not a decision
maker. Every ranked recommendation is presented with transparent reasoning
(Claude-generated, grounded in the distilled ABA referral criteria pack at
`packages/criteria-packs/burn`). The receiving-team-facing transfer PDF is
labeled "AI-generated to assist clinical handoff, not replace clinical
judgment." This is the same legal and operational posture as MDCalc and
UpToDate.

## Gaps called out honestly

- **PHI controls.** Supabase project is in the default security posture — no
  BAA is signed for a hackathon project. Production deployment would require
  an AWS RDS / Aurora migration + signed BAA, or a HIPAA-compliant Supabase
  instance.
- **Key rotation.** Manual during the demo. Credentials exposed during local
  development will be rotated post-event (see session memory pointer).
- **Cloudflare token scope.** The API token in use is DNS-scoped; full WAF /
  zone-settings automation requires an elevated token applied by the operator.
- **Penetration testing.** None performed. Planned for V1.1 before any live
  state-trauma-office pilot.

## Incident response

If a credential leak or capacity-signal-integrity incident occurs during the
hackathon, the process is:

1. Rotate the affected key in the upstream provider (Supabase / Anthropic /
   etc.) dashboard.
2. Run `scripts/push-secrets-manager.ts` to update Secrets Manager.
3. Redeploy Lambdas (`cdk deploy TriaggentApi`) — new env vars propagate.
4. Post-mortem in `docs/incidents/YYYY-MM-DD-<slug>.md`.

---

*Contact: dameeshk@gmail.com*
