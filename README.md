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
