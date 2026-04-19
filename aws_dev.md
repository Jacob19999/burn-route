# Redeploy prompt: physician-override briefing regeneration

Paste this into any coding agent on a machine where AWS is authenticated. It redeploys the `/render-documents` Lambda so the voice briefing + transfer PDF narrate the hospital a physician actually confirmed, not the ranker's #1 pick.

```markdown
# Redeploy `TriaggentApi` — physician-override briefing regen

The intake UI now re-invokes `/render-documents` after a physician confirms a
non-#1 plan, passing `selectedHospitalId` + `confirmedTransportMode` so the
regenerated voice briefing + PDF match what the physician chose. The Lambda
code that honors those fields is already merged on `main` but is NOT yet
running in production — the deployed bundle still narrates `candidates[0]`
(the ranker's top pick), producing the wrong briefing on override.

## What changed (verify before deploy)
- `services/documents/src/index.ts`:
  - `InputSchema` extended with optional `selectedHospitalId` (uuid) and
    `confirmedTransportMode` ("ground" | "air").
  - After `engine.rank(...)`, the pinned candidate is promoted to index 0
    and (if supplied) its `transportMode` is overridden.
- `packages/voice-agents/src/briefing.ts`: payload restructured from
  `candidates: [...]` array to labeled `primary` / `backup` fields, and
  the system prompt was updated to tell Claude the `primary` field is
  authoritative. Previously Claude was re-ranking by transport time and
  narrating the closer hospital as primary, defeating the override.
  `services/documents/src/prompt.ts` reads `candidates[0]` directly so
  the PDF was already correct.
- `apps/web/app/intake/IntakeForm.tsx`: `confirmPlan` detects an override
  and fires a second `/render-documents` call with the pins. Already
  deployed to Vercel; client-side — no action needed here.

Confirm the diff matches by running:
```bash
git log --oneline -5 -- services/documents/src/index.ts packages/voice-agents
git diff HEAD~1 -- services/documents/src/index.ts | head -60
```

## Context
- AWS account: `504018231158`, region: `us-east-1`
- Stack: `TriaggentApi` (defined in `infra/aws/bin/app.ts`,
  `infra/aws/lib/api-stack.ts`)
- Lambda bundled from `services/documents/` handler
- Do NOT touch `TriaggentStorage`, `TriaggentOsrm`, or
  `TriaggentCapacityWorker` — this change is isolated to the documents
  Lambda inside `TriaggentApi`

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
3. `pnpm cdk diff TriaggentApi` must show ONLY Lambda code/env updates.
   If you see `[-]` lines on S3 buckets, KMS keys, or the custom-domain
   mapping (`api.triaggent.com`), STOP and investigate.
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

3. **Diff the stack:**
   ```bash
   cd infra/aws
   pnpm install
   pnpm cdk diff TriaggentApi
   ```
   Paste the diff output back. Expect changes scoped to the documents
   Lambda's code asset hash + possibly `NEXT_PUBLIC_SUPABASE_*` /
   `SUPABASE_SERVICE_ROLE_KEY` env if the values drifted.

4. **Deploy:**
   ```bash
   pnpm cdk deploy TriaggentApi --require-approval never
   ```

5. **Smoke test — health + rank:**
   ```bash
   curl -sS https://api.triaggent.com/health
   # expect: {"status":"ok",...}
   ```

6. **Smoke test — physician override (the whole point of this deploy):**
   Pick any two hospital ids from a recent `/rank` response and a caseId
   that exists in prod Supabase. Example using an already-persisted case
   (replace ids with real ones from your prod DB):
   ```bash
   CASE_ID=<uuid>
   REGIONS_ID=<non-top hospital uuid>

   # Same payload as the intake form's render-documents POST, with the
   # physician-override fields added
   curl -sS -X POST https://api.triaggent.com/render-documents \
     -H "content-type: application/json" \
     -d "{
       \"caseId\": \"$CASE_ID\",
       \"patientLocation\": {\"zip\": \"55102\"},
       \"ageYears\": 4,
       \"tbsaPercent\": 67,
       \"mechanism\": \"flame\",
       \"inhalationInjury\": false,
       \"comorbidities\": [],
       \"patientCount\": 1,
       \"ensureCaseRow\": false,
       \"selectedHospitalId\": \"$REGIONS_ID\",
       \"confirmedTransportMode\": \"air\"
     }" | jq '.voice.script'
   ```
   The returned `voice.script` must open with
   `"This is a Triaggent triage briefing."` and name the Regions hospital
   (or whichever ID you passed as `selectedHospitalId`) as the PRIMARY
   destination — NOT Hennepin or whatever the ranker put at position 0.

   If the script still names the ranker's #1, the new code didn't deploy.
   Common causes: (a) `pnpm -r build` was skipped so the Lambda bundle
   is stale, (b) the Lambda runtime cached the old asset — re-run
   `cdk deploy` to force new asset hash.

7. **Verify in the UI at https://triaggent.com:**
   - Submit: ZIP `55102`, age `4`, TBSA `67`, mechanism `flame`.
   - Click "Confirm this plan" on the #2 hospital.
   - The "Regenerating voice briefing…" state appears, then a fresh MP3
     loads that names the #2 hospital as primary.

## Deliverables
Report back with:
- `aws sts get-caller-identity` output
- `pnpm cdk diff TriaggentApi` output
- `pnpm cdk deploy TriaggentApi` summary (stack outputs + asset hashes)
- Raw `voice.script` returned from step 6, so we can eyeball that the
  override actually promoted the pinned hospital
- Confirmation of the UI smoke test in step 7
```

That's everything the other agent needs — AWS creds on the target machine, repo on `main`, Supabase prod credentials exported.
