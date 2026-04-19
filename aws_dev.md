# Redeploy prompt: candidate-card transport breakdown

Paste this into any coding agent on a machine where AWS is authenticated. It redeploys the `TriaggentApi` Lambda so the `/rank` response includes the new `transportBreakdown` field that powers the candidate-card hover tooltip (Flight segment / Driving distance / etc.). Today the Lambda bundle is stale, so the tooltip's "Flight segment" row shows "—" in production.

```markdown
# Redeploy `TriaggentApi` — candidate-card transport breakdown

The intake UI now renders a hover tooltip on each candidate's transport pill
that breaks the minutes down into HEMS penalties (dispatch 15 / ground-to-launch
8 / flight segment / landing 6 / handoff 8) for air, and driving distance +
traffic indicator for ground. The UI reads this from a new
`RankedCandidate.transportBreakdown` field. The code that populates it is
already merged on `main` but is NOT yet running in production — the deployed
`rank` Lambda bundle predates the routing-engine + transport changes, so
`transportBreakdown` comes back `undefined` and the tooltip's Flight segment /
Driving distance rows fall back to "—".

## What changed (verify before deploy)

- `packages/shared/src/types.ts`: added `TransportBreakdown` interface and
  attached it (optional) to `RankedCandidate`.
- `packages/routing-engine/src/index.ts`: extended `TransportEstimate` with
  `groundMiles?` and `airBreakdown?: { distanceNm, cruiseMinutes, activationMin,
  groundToLaunchMin, landingMin, handoffMin, cruiseKnots }`.
- `packages/routing-engine/src/engine.ts`: when building each `RankedCandidate`
  the engine now copies the estimate's breakdown onto `transportBreakdown`.
- `packages/transport/src/index.ts`: `dualModeTransport()` now reads OSRM's
  `distanceMeters` to emit `groundMiles`, and fills `airBreakdown` from the
  existing `HEMS_*` constants in `packages/transport/src/air.ts`.
- `services/api/src/handlers/rank.ts`: NO source change — it already spreads
  `...c` from the engine's candidates, so the new field flows through for free.
  The redeploy is needed purely because the Lambda's bundled copy of
  `@triaggent/routing-engine` + `@triaggent/transport` is stale.
- `apps/web/app/intake/IntakeForm.tsx`: renders the tooltip + live-updating
  ground/air toggle. Already on Vercel; client-side — no action needed here.

Confirm the diff matches by running:
```bash
git log --oneline -10 -- \
  packages/shared/src/types.ts \
  packages/routing-engine \
  packages/transport \
  apps/web/app/intake/IntakeForm.tsx
git diff HEAD~5 -- packages/routing-engine/src/engine.ts | head -40
```

## Context

- AWS account: `504018231158`, region: `us-east-1`
- Stack: `TriaggentApi` (defined in `infra/aws/bin/app.ts`,
  `infra/aws/lib/api-stack.ts`)
- Lambda bundled from `services/api/` handler (rank + capacity-refresh +
  render-documents all live on this stack)
- Do NOT touch `TriaggentStorage`, `TriaggentOsrm`, or
  `TriaggentCapacityWorker` — this change is isolated to code inside
  `TriaggentApi`

## Required env vars before deploy

CDK bakes these into Lambda env at synth time. Export before `pnpm cdk deploy`
(pull from Vercel Production or the previous deploy machine):

- `NEXT_PUBLIC_SUPABASE_URL=https://cnjltiitdpydttcplkmt.supabase.co` (PROD)
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (prod anon; JWT ref=`cnjltiitdpydttcplkmt`)
- `SUPABASE_SERVICE_ROLE_KEY` (prod service_role; same ref)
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
2. `NEXT_PUBLIC_SUPABASE_URL` must contain `cnjltiitdpydttcplkmt`. If it
   contains `qpedpzlvnggikbjvgatp` (DEV), STOP — the Lambda would write to
   a Supabase that the Vercel-deployed frontend can't read from.
3. `pnpm cdk diff TriaggentApi` must show ONLY Lambda code/env updates
   (new asset hashes on the rank / capacity-refresh / render-documents
   functions). If you see `[-]` lines on S3 buckets, KMS keys, or the
   custom-domain mapping (`api.triaggent.com`), STOP and investigate.
4. Do NOT run `cdk destroy`. Do NOT deploy `TriaggentOsrm` (EC2
   `i-0e3575dbf8b1ca10b` is live OSRM).

## Tasks

1. **Ensure repo is current:**
   ```bash
   git pull --ff-only
   pnpm install
   ```

2. **Build the workspace so Lambda bundles pick up latest code:**
   ```bash
   pnpm -r build
   ```
   If `@triaggent/scripts#typecheck` fails on `build-edge-cache.ts`, ignore it —
   that's a pre-existing issue unrelated to this change and `scripts/` is not
   bundled into any Lambda.

3. **Diff the stack:**
   ```bash
   cd infra/aws
   pnpm install
   pnpm cdk diff TriaggentApi
   ```
   Paste the diff output back. Expect Lambda asset-hash updates on the rank
   function at minimum. `capacity-refresh` and `render-documents` may also get
   new asset hashes because they share the same workspace packages — that's
   fine and expected.

4. **Deploy:**
   ```bash
   pnpm cdk deploy TriaggentApi --require-approval never
   ```

5. **Smoke test — health:**
   ```bash
   curl -sS https://api.triaggent.com/health
   # expect: {"status":"ok",...}
   ```

6. **Smoke test — transportBreakdown is populated (the whole point of this deploy):**
   ```bash
   curl -sS -X POST https://api.triaggent.com/rank \
     -H "content-type: application/json" \
     -d '{
       "patientLocation": {"zip": "55102"},
       "ageYears": 4,
       "tbsaPercent": 67,
       "mechanism": "flame",
       "inhalationInjury": false,
       "comorbidities": [],
       "patientCount": 1
     }' | jq '.candidates[0] | {name, transportMinutes, transportMode, transportBreakdown}'
   ```

   The response MUST include a populated `transportBreakdown` with real
   numbers for every field, e.g.:
   ```json
   {
     "name": "Hennepin Healthcare Burn Center",
     "transportMinutes": 63,
     "transportMode": "air",
     "transportBreakdown": {
       "groundMinutes": 95,
       "groundMiles": 78.4,
       "airMinutes": 63,
       "airDistanceNm": 58.7,
       "airCruiseMinutes": 26,
       "activationMin": 15,
       "groundToLaunchMin": 8,
       "landingMin": 6,
       "handoffMin": 8,
       "cruiseKnots": 135
     }
   }
   ```

   Specifically: `airCruiseMinutes`, `airDistanceNm`, and `groundMiles` must
   be numbers — NOT `null` and NOT missing. If the whole `transportBreakdown`
   key is absent from the JSON, the new code didn't deploy. Common causes:
   (a) `pnpm -r build` was skipped so the Lambda bundle is stale,
   (b) the Lambda runtime cached the old asset — re-run `cdk deploy` to
   force a new asset hash.

   If `groundMinutes` / `groundMiles` come back `null` but `airCruiseMinutes`
   is a number, that's OK — it means the OSRM box is unreachable from the
   Lambda. Still a successful deploy of this change; file a separate ticket
   to check `OSRM_BASE_URL` connectivity.

7. **Verify in the UI at https://triaggent.com:**
   - Submit: ZIP `55102`, age `4`, TBSA `67`, mechanism `flame`.
   - On any candidate card, hover over the transport pill (e.g. `~63 min air`).
   - The tooltip should show real minutes on every row — especially
     `Flight segment  XX mins` (not `—`) and `Driving distance  XX mi`
     in the ground tooltip.
   - Toggle ground ↔ air on a card — the displayed minutes update live to
     that mode's value.

## Deliverables

Report back with:
- `aws sts get-caller-identity` output
- `pnpm cdk diff TriaggentApi` output
- `pnpm cdk deploy TriaggentApi` summary (stack outputs + asset hashes)
- Raw JSON returned from step 6, so we can eyeball that `transportBreakdown`
  is populated
- Confirmation of the UI smoke test in step 7 (screenshot of a hovered
  tooltip is ideal — the Flight segment row must show minutes, not "—")
```

That's everything the other agent needs — AWS creds on the target machine, repo on `main`, Supabase prod credentials exported.
