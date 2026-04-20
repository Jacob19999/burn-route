# Triaggent

Autonomous AI referral agent for acute burn care. Built for the O1 Summit 2026 HealthTech track.

See [Triaggent.md](./Triaggent.md) for the full spec and 24-hour roadmap.

## Monorepo Layout

```
apps/          Next.js 14 frontends (web, admin)      → Vercel
services/      Backend workers                        → AWS Lambda
packages/      Shared code (routing engine, criteria packs, capability registry)
infra/         AWS / Cloudflare / Supabase as code
data/          NIRD hospital seed + ABA criteria
```

## Requirements

- Node >= 20
- pnpm >= 10
- AWS CLI v2 (configured)
- Supabase CLI (for migrations)

## Quick Start

```bash
pnpm install
cp .env.example .env.local   # fill in keys
pnpm dev
```

---

## Architecture

Triaggent is a specialty-agnostic clinical routing stack, currently configured for acute burn transfers. A referring physician submits a case in the browser; within ~5s the system returns a ranked list of receiving hospitals, a voice briefing, and a signed transfer PDF. Capacity intel is refreshed asynchronously by scraping state dashboards and by placing autonomous phone calls to transfer coordinators.

### High-level diagram

```
                          ┌────────────────────────┐
   Physician browser ────▶│  apps/web (Vercel)     │  Clerk auth, Leaflet map,
                          │  Next.js 14 App Router │  intake form, voice player
                          └───────────┬────────────┘
                                      │ POST /rank
                                      ▼
                     ┌────────────────────────────────┐
   Cloudflare WAF ──▶│  API Gateway + Lambda          │
                     │  services/api                  │
                     │  /health /nearest /rank        │
                     │  /capacity-get /prenotify      │
                     │  /retell-webhook               │
                     └──┬────────┬────────┬────────┬──┘
                        │        │        │        │
           ┌────────────┘        │        │        └──────────────┐
           ▼                     ▼        ▼                       ▼
  ┌─────────────────┐   ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐
  │ Anthropic Claude│   │ Supabase PG  │  │ OSRM on EC2  │  │ services/        │
  │ (criteria +     │   │ hospitals,   │  │ (ground      │  │ capacity-worker  │
  │  ranking +      │   │ cases,       │  │  routing via │  │ (async Lambda)   │
  │  narrative)     │   │ capacity,    │  │  OSM)        │  │                  │
  └─────────────────┘   │ audit_log    │  └──────────────┘  └──┬────────────┬──┘
                        └──────────────┘                       │            │
                               ▲                               ▼            ▼
                               │                      ┌────────────┐  ┌──────────┐
                               │                      │ TinyFish   │  │ Retell AI│
                               │                      │ scraper    │  │ voice    │
                               │                      │ (WI DHS    │  │ agent    │
                               │                      │  dashboard)│  │ (phones  │
                               │                      └─────┬──────┘  │  xfer    │
                               │                            │         │  coord)  │
                               └────────────────────────────┴─────────┴──────────┘
                                 capacity_signals cache (30-min TTL)

                        ┌────────────────────┐     ┌──────────────────┐
   services/api ───────▶│ services/documents │────▶│ S3 (SSE-KMS)     │
   (rank complete)      │ @react-pdf/renderer│     │ PDF audit archive│
                        │ + Claude narrative │     └──────────────────┘
                        └──────────┬─────────┘
                                   │
                                   ▼
                             ┌──────────┐
                             │ElevenLabs│   voice briefing streamed to browser
                             │   TTS    │
                             └──────────┘
```

### Apps ([apps/](apps/))

| App | Stack | Role |
| --- | --- | --- |
| [apps/web](apps/web) | Next.js 14, React 18, Tailwind, Leaflet, Clerk | Physician intake form, heatmap, ranked hospital list, voice briefing player. Deployed to Vercel. |
| [apps/admin](apps/admin) | Next.js 14, React 18, Tailwind | Case review + audit, regional capacity view, hospital capability management. |

### Services ([services/](services/))

| Service | Trigger | Responsibilities | Calls |
| --- | --- | --- | --- |
| [services/api](services/api) | API Gateway HTTP (behind Cloudflare) | Core request handlers — `/rank` runs the routing engine; `/retell-webhook` ingests call outcomes. | Supabase, Claude, OSRM, NOAA METAR, documents Lambda |
| [services/capacity-worker](services/capacity-worker) | EventBridge (30-min) + direct invoke from `/rank` | Refreshes hospital capacity. **Sweep** mode scrapes WI DHS via TinyFish; **cascade** mode places Retell phone calls when scraping yields nothing. | TinyFish, Retell AI, Supabase `capacity_signals` |
| [services/documents](services/documents) | Lambda invoke from rank handler | Generates signed transfer PDFs with Claude-written clinical handoff. | Claude, S3 (SSE-KMS) |
| OSRM (EC2 ARM Graviton) | HTTP from rank handler | Self-hosted Open Source Routing Machine — ground transport time/distance over OSM road network. No rate limits. | — |

### Shared packages ([packages/](packages/))

| Package | Purpose |
| --- | --- |
| [packages/shared](packages/shared) | Zod schemas (`CaseInput`, `CapabilityTag`, `Mechanism`), Anthropic SDK wrapper, Supabase service client, geocoding, ZIP centroids, edge cache. |
| [packages/routing-engine](packages/routing-engine) | Specialty-agnostic factory — accepts a `CriteriaPack`, `CapabilityRegistry`, and `Transport` provider, returns `RankedCandidate[]`. |
| [packages/criteria-packs/burn](packages/criteria-packs/burn) | ABA burn transfer criteria (TBSA thresholds, pediatric gates, mechanism rules) + Claude-grounded reasoning. Sibling stubs exist for `stemi`, `stroke`, `trauma`. |
| [packages/capability-registry](packages/capability-registry) | Loads NIRD registry and tags each hospital (`aba_verified_burn`, `pediatric_burn`, `level_1_trauma`, etc.). |
| [packages/transport](packages/transport) | Dual-mode ground + air transport estimator. Ground via OSRM; air via haversine + HEMS speed, gated by NOAA METAR weather and ADAMS coverage. |
| [packages/voice-agents](packages/voice-agents) | ElevenLabs briefing synthesis, Retell call orchestration, TinyFish scraper goals, capacity-cascade fallback chain, pre-notification payload builder. |

### Infrastructure ([infra/](infra/))

- **[infra/aws](infra/aws)** — CDK TypeScript. `ApiStack` (API Gateway + Lambdas), `CapacityWorkerStack` (EventBridge schedule), `OSRMStack` (EC2), `StorageStack` (S3 SSE-KMS). Secrets in AWS Secrets Manager; structured logs to CloudWatch.
- **[infra/supabase](infra/supabase)** — Postgres 17 (HIPAA BAA-eligible) with migrations for `hospitals`, `hospital_capabilities`, `cases`, `capacity_signals`, `transfer_documents`, `audit_log`, `call_log`. RLS policies, PostGIS + pgvector, `find_hospitals_rpc()` stored procedure, real-time subscriptions for capacity updates.
- **[infra/cloudflare](infra/cloudflare)** — WAF + DDoS + Zero Trust in front of the AWS API (frontends stay on Vercel). Bot management, Turnstile, geo-blocking, rate limiting.

### External services

| Service | Purpose | Where |
| --- | --- | --- |
| Anthropic Claude | Criteria application, ranking rationale, PDF narrative | api + documents |
| Supabase | Primary Postgres + auth + realtime | all services |
| Retell AI | Autonomous outbound calls to transfer coordinators | capacity-worker (cascade) |
| TinyFish | Browser automation to scrape state health dashboards | capacity-worker (sweep) |
| ElevenLabs | Voice synthesis for physician briefing | web (or api) |
| OSRM (self-hosted) | Ground routing | api `/rank` |
| NOAA METAR | Air-transport weather gating | packages/transport |
| Clerk | OAuth for web + admin | apps middleware |
| AWS S3 | Encrypted PDF archive (7-year audit) | documents |
| Leaflet + OSM | Map tiles (free, keyless) | apps/web |

### Core referral data flow

1. Physician opens [apps/web](apps/web), authenticates via Clerk, submits an intake (location, TBSA, mechanism, age, comorbidities).
2. Browser posts to [services/api](services/api) `/rank` through Cloudflare → API Gateway → Lambda.
3. Rank handler validates input, geocodes the ZIP, queries Supabase `find_hospitals_rpc()` for candidates, and reads cached `capacity_signals` (30-min TTL).
4. [packages/routing-engine](packages/routing-engine) assembles the burn criteria pack + capability registry + transport provider. Claude receives the case and candidate list and returns a structured `RankedCandidate[]` with rationale.
5. [packages/transport](packages/transport) scores each candidate: OSRM for ground time, haversine + HEMS + METAR for air time.
6. Rank handler fan-outs: async invoke of [services/capacity-worker](services/capacity-worker) (cascade mode) for any hospital lacking fresh capacity, and async invoke of [services/documents](services/documents) to generate the transfer PDF.
7. Case is persisted (anonymized) to Supabase `cases` + `audit_log`. Response returns to the browser and renders as map pins, hospital cards, and an ElevenLabs voice briefing.
8. Capacity cascade: TinyFish attempts to scrape; on miss, Retell places a phone call. On callback the `/retell-webhook` endpoint writes the outcome into `capacity_signals`, which is pushed to any open web session via Supabase realtime.

Target end-to-end p95 for steps 1–7 is ≤5s; the capacity cascade runs in parallel and updates the UI as signals land.
