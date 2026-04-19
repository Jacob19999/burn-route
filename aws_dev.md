# Redeploy prompt: hospital-card spec §3.3/§4 quick-wins

Paste this into any coding agent on a machine where AWS is authenticated. It
redeploys the `TriaggentApi` Lambda so the `/rank` endpoint returns the
richer `TransportBreakdown` + `capacitySource` payload that the updated
intake cards need to render.

**No Supabase migration is required for this change.** Schema is untouched —
this is a pure workspace-package rebuild. The only reason the Lambda needs
a redeploy is that its bundle snapshots `@triaggent/shared`,
`@triaggent/routing-engine`, and `@triaggent/transport`, all three of which
changed shape. Until the bundle is rebuilt, `api.triaggent.com/rank` will
keep returning the old `transportBreakdown` object (missing `routingSource`,
`weatherGated`, `coverageGated`, `timeSavedMinutes`) and the spec §3.3 /
§4 card elements will render in their fallback ("unknown source / no reason
given") states.

```markdown
# Redeploy `TriaggentApi` — hospital-card spec §3.3/§4 quick-wins

The intake cards (primary + backups) were rewritten to honor the Transport
and Prioritization Spec §3.3 "Capacity signals" row and §4 air-feasibility
gates. The Lambda-local rank handler (`services/api/src/handlers/rank.ts`)
was already forward-compatible (it selects `source` from `capacity_signals`
and spreads `capacitySource` onto each candidate), so no handler code
changed on this pass. What changed is the shape of objects flowing through
`@triaggent/routing-engine` + `@triaggent/transport` + `@triaggent/shared`,
which are bundled into the Lambda.

Code is already merged on `dev` but is NOT yet running in Lambda because
the current bundle predates:

1. `TransportBreakdown.timeSavedMinutes | routingSource | weatherGated | coverageGated`
   (new optional fields populated by the routing engine).
2. `RankedCandidate.capacitySource` (union of `"cache" | "tinyfish" | "retell"
   | "manual" | "stale" | "unknown"`).
3. `dualModeTransport.estimate()` returning `routingSource`, `weatherGated`,
   `coverageGated` alongside the existing minutes/miles fields.

Vercel auto-redeploys the Next.js web app from `dev`, so the in-browser
`/api/rank` path picks these up on its own. The Lambda path behind
`api.triaggent.com` does not — hence this redeploy.

## What changed (verify before deploy)

- `packages/shared/src/types.ts`: added optional `timeSavedMinutes`,
  `routingSource`, `weatherGated`, `coverageGated` to `TransportBreakdown`,
  and optional `capacitySource` to `RankedCandidate`. No runtime logic —
  purely wider types.
- `packages/shared/src/air-state.ts` (new): `deriveAirState(breakdown,
  transportMode)` returns one of seven spec §4 verdicts
  (`air_recommended`, `ground_recommended`, `air_not_feasible_weather`,
  `air_not_feasible_coverage`, `air_not_feasible_landing_infrastructure`,
  `air_not_worth_overhead`, `capacity_unknown_call_to_confirm`) plus a
  human-readable reason. Consumed by the web UI; not imported by any
  Lambda handler, but bundled transitively via the `@triaggent/shared`
  barrel.
- `packages/shared/src/index.ts`: re-exports `deriveAirState` +
  `AirRecommendationState` + `AirRecommendationVerdict`.
- `packages/shared/package.json`: adds a `./air-state` subpath export so
  client components can deep-import without dragging the Supabase server
  client into the browser bundle.
- `packages/transport/src/index.ts`: `dualModeTransport.estimate()` now
  returns `routingSource: "OSRM" | "Haversine"` (OSRM when the public
  `/route/v1/driving` call succeeds, otherwise Haversine fallback) and
  forwards the internally computed `weatherGated` / `coverageGated`
  booleans.
- `packages/routing-engine/src/index.ts`: widens `TransportEstimate` with
  the same three optional fields.
- `packages/routing-engine/src/engine.ts`: populates
  `timeSavedMinutes = |groundMin - airMin|`, `routingSource`, `weatherGated`,
  `coverageGated` on every `TransportBreakdown` emitted by `rank()`.
- `apps/web/app/api/rank/route.ts`: extends the `capacity_signals` select
  to include `source`, and threads it through as `capacitySource` on each
  enriched candidate (mirrors what `services/api/src/handlers/rank.ts`
  already does). Web-only; not in the Lambda bundle.
- `apps/web/app/intake/IntakeForm.tsx`: primary + backup cards now render
  the `SignalSourceRow`, always-on capacity confidence %, spec §4 air
  caveat, `AirStateChip`, ground `routingSource` badge, and parity
  capability badges / miles / nm on backups. Web-only.

Nothing in `services/api/src/`, `services/documents/src/`, or `infra/aws/`
changed — this is strictly a workspace-package bundle refresh.

Confirm the diff matches by running:
```bash
git log --oneline -10 -- \
  packages/shared/src/types.ts \
  packages/shared/src/air-state.ts \
  packages/transport/src/index.ts \
  packages/routing-engine/src/engine.ts
git diff HEAD~1 -- packages/routing-engine/src/engine.ts | head -40
```

## Context

- AWS account: `504018231158`, region: `us-east-1`
- Stack: `TriaggentApi` (defined in `infra/aws/bin/app.ts`,
  `infra/aws/lib/api-stack.ts`)
- Lambda bundled from `services/api/` handler (rank + capacity-refresh +
  render-documents all live on this stack — all three share the workspace
  packages that changed, so all three get a new asset hash)
- Do NOT touch `TriaggentStorage`, `TriaggentOsrm`, or
  `TriaggentCapacityWorker` — this change is isolated to code inside
  `TriaggentApi`

## Required env vars before deploy

CDK bakes these into Lambda env at synth time. Export before
`pnpm cdk deploy` — keep whatever Supabase target (prod
`cnjltiitdpydttcplkmt` or dev `qpedpzlvnggikbjvgatp`) the previous deploy
machine was configured for. No migration is required on either project for
this change:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ANTHROPIC_API_KEY`
- `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID=tQbs4WJdeIOdank6mubQ`
- `TINYFISH_API_KEY`
- `RETELL_API_KEY`, `RETELL_AGENT_ID`, `RETELL_FROM_NUMBER`,
  `RETELL_DEMO_OVERRIDE_TO`
- `NOAA_METAR_BASE=https://aviationweather.gov/api/data/metar`
- `OSRM_BASE_URL=http://3.85.161.0:5000`
- `TRIAGGENT_API_CERT_ARN=arn:aws:acm:us-east-1:504018231158:certificate/b721b2d9-d96e-4da5-834a-22436a8cab89`

## Guardrails — STOP if any of these fail

1. `aws sts get-caller-identity` must return `Account=504018231158`.
2. `pnpm cdk diff TriaggentApi` must show ONLY Lambda code/env updates
   (new asset hashes on the rank / capacity-refresh / render-documents
   functions). If you see `[-]` lines on S3 buckets, KMS keys, or the
   custom-domain mapping (`api.triaggent.com`), STOP and investigate.
3. Do NOT run `cdk destroy`. Do NOT deploy `TriaggentOsrm` (EC2
   `i-0e3575dbf8b1ca10b` is live OSRM).

## Tasks

1. **Ensure repo is current:**
   ```bash
   git fetch origin
   git checkout dev
   git pull --ff-only
   pnpm install
   ```

2. **Build the workspace so Lambda bundles pick up latest code:**
   ```bash
   pnpm -r build
   ```
   If `@triaggent/scripts#typecheck` fails on `build-edge-cache.ts`, ignore
   it — that's a pre-existing issue unrelated to this change and
   `scripts/` is not bundled into any Lambda.

3. **Diff the stack:**
   ```bash
   cd infra/aws
   pnpm install
   pnpm cdk diff TriaggentApi
   ```
   Paste the diff output back. Expect Lambda asset-hash updates on the
   rank function at minimum. `capacity-refresh` and `render-documents`
   will also get new asset hashes because they share the same workspace
   packages (`@triaggent/shared`, `@triaggent/routing-engine`,
   `@triaggent/transport`) — that's fine and expected.

4. **Deploy:**
   ```bash
   pnpm cdk deploy TriaggentApi --require-approval never
   ```

5. **Smoke test — health:**
   ```bash
   curl -sS https://api.triaggent.com/health
   # expect: {"status":"ok",...}
   ```

6. **Smoke test — breakdown now carries routingSource + gate flags:**
   ```bash
   curl -sS -X POST https://api.triaggent.com/rank \
     -H "content-type: application/json" \
     -d '{
       "patientLocation": {"zip": "55102"},
       "ageYears": 34,
       "tbsaPercent": 22,
       "mechanism": "flame",
       "additionalMechanisms": [],
       "inhalationInjury": false,
       "comorbidities": [],
       "patientCount": 1
     }' | jq '.candidates[0] | {
       name,
       transportMinutes,
       transportMode,
       capacitySource,
       routingSource: .transportBreakdown.routingSource,
       weatherGated: .transportBreakdown.weatherGated,
       coverageGated: .transportBreakdown.coverageGated,
       timeSavedMinutes: .transportBreakdown.timeSavedMinutes
     }'
   ```

   The response MUST include:
   - `capacitySource`: one of `"cache" | "tinyfish" | "retell" | "manual"
     | "stale"` when a live signal exists, otherwise omitted / `null`.
   - `transportBreakdown.routingSource`: `"OSRM"` if the EC2 OSRM host is
     healthy, `"Haversine"` if OSRM was unreachable and the engine fell
     back to great-circle. If you see neither, the bundle is stale —
     re-run `pnpm -r build && cdk deploy`.
   - `transportBreakdown.weatherGated` and `coverageGated`: booleans (can
     be `false` for most cases in good weather within HEMS coverage; the
     field just needs to exist).
   - `transportBreakdown.timeSavedMinutes`: non-negative number.

   If any of the four breakdown fields come back `undefined`, the Lambda
   bundle is still on the pre-change workspace — force another build and
   redeploy.

7. **Verify in the UI** (Vercel auto-deploys from `dev`, no action needed):
   - Go to the dev preview URL for the `dev` branch.
   - Submit: ZIP `55102`, age `34`, TBSA `22`, primary mechanism `flame`.
   - On the results page, the primary card should show:
     - A "Source: OSRM" (or "Source: Haversine") badge on the ground
       transport stat.
     - A capacity row with an explicit signal source label ("Cache (<30
       min)", "TinyFish scrape", "Retell call-back", "Call to confirm",
       etc.) and an always-on confidence %.
     - An air-state chip above the banner with a verdict from
       `deriveAirState` (e.g. "Air recommended — saves 24 min" or
       "Ground recommended — air does not save enough time").
     - The spec §4 caveat ("Air transport is a modeled accessibility
       scenario…") directly under the air transport stat.
   - Each backup card should show capability badges (ABA, pediatric,
     helipad where applicable), ground miles + air nm, and a single
     §4 caveat above the backup list (not per-card).

## Deliverables

Report back with:
- `aws sts get-caller-identity` output
- `pnpm cdk diff TriaggentApi` output
- `pnpm cdk deploy TriaggentApi` summary (stack outputs + asset hashes)
- Raw JSON returned from step 6's curl, so we can eyeball that the four
  new `transportBreakdown` fields + `capacitySource` are populated
- Screenshots of the primary + one backup card showing the new "Source:
  OSRM" badge, signal-source row, and air-state chip (step 7)
```

That's everything the other agent needs — AWS creds on the target machine,
repo on `dev`, Supabase credentials exported. No migration step this time.
