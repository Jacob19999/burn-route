# Redeploy prompt: multi-mechanism support

Paste this into any coding agent on a machine where AWS is authenticated. It
applies the new Supabase migration and redeploys the `TriaggentApi` Lambda so
the `/rank` endpoint and `render-documents` functions understand the new
"primary mechanism + additional mechanisms" data model.

Today the deployed Lambda bundle only knows about a single `mechanism` field —
until it's redeployed, any intake submission that has additional mechanisms
will silently lose them on upsert, rules that care about chemical/electrical/
inhalation will fire only if that mechanism is primary, and the transfer PDF
will omit the "also:" line.

```markdown
# Redeploy `TriaggentApi` — multi-mechanism support

The intake UI, admin dashboard, rules engine, LLM prompts, voice briefing
prompt, and transfer PDF have all been updated to treat `mechanism` as a
*primary* field and read/write an `additionalMechanisms: string[]` list on
each case. Code is already merged on `dev` but is NOT yet running because:

1. The dev Supabase instance needs migration `0016_cases_additional_mechanisms`
   applied — it adds `cases.additional_mechanisms text[]` and refreshes three
   Minnesota RPCs to return the new column.
2. The `rank` Lambda bundle predates the schema/types change, so it doesn't
   forward `additionalMechanisms` into Supabase and rules don't iterate over
   the extras.

## What changed (verify before deploy)

- `infra/supabase/migrations/0016_cases_additional_mechanisms.sql`: new column
  `cases.additional_mechanisms text[] not null default '{}'` with a CHECK
  constraint restricting values to the allowed mechanism literals and
  forbidding duplicates with the primary. Drops and recreates
  `public.mn_live_patients()`, `public.mn_past_cases()`, and
  `public.mn_past_case_detail(uuid)` to include the new column in their
  returns table.
- `packages/shared/src/types.ts`: extracted `MechanismSchema`, added
  `additionalMechanisms` (max 6) to `CaseInputSchema`, added a `superRefine`
  that blocks duplicates between primary and additional, and a `transform`
  that auto-flips `inhalationInjury=true` when `inhalation` appears anywhere.
  Exposes a new `allMechanisms(input)` helper.
- `packages/criteria-packs/burn/src/rules.ts`: chemical / electrical /
  inhalation rules now call `allMechanisms(c).includes(...)` so the rule
  fires whether the mechanism is primary or additional.
- `packages/criteria-packs/burn/src/claude-reasoning.ts`: Claude payload now
  includes `additionalMechanisms: [...]` alongside `mechanism`.
- `packages/voice-agents/src/briefing.ts`: briefing system prompt explicitly
  names "primary mechanism (and any additional mechanisms)".
- `packages/routing-engine/src/engine.ts`: synthetic `ResolvedCase` built by
  `nearest()` now includes `additionalMechanisms: []` for type consistency.
- `services/api/src/handlers/rank.ts`: logs `additionalMechanisms` on every
  rank request and the internal `persistCase` upsert now writes
  `additional_mechanisms` to `public.cases`.
- `services/documents/src/index.ts`: `ensureCaseRow` upsert writes
  `additional_mechanisms`, and `caseForOutputs` passes `additionalMechanisms`
  into briefing + transfer-doc generation.
- `services/documents/src/pdf.tsx`: new `renderMechanismLine` helper renders
  `Mechanism: <primary> (primary); also: <extra1>, <extra2>` on the transfer
  PDF.
- `services/documents/src/prompt.ts`: `composeTransferFields` input type now
  picks `additionalMechanisms`.

Nothing in `infra/aws/` changed — this is a Lambda code redeploy plus a
Supabase migration, no CDK stack changes.

Confirm the diff matches by running:
```bash
git log --oneline -10 -- \
  infra/supabase/migrations/0016_cases_additional_mechanisms.sql \
  packages/shared/src/types.ts \
  packages/criteria-packs/burn/src/rules.ts \
  services/api/src/handlers/rank.ts \
  services/documents/src/index.ts
git diff HEAD~1 -- services/api/src/handlers/rank.ts | head -60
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

CDK bakes these into Lambda env at synth time. Export before `pnpm cdk deploy`
— keep whatever Supabase target (prod `cnjltiitdpydttcplkmt` or dev
`qpedpzlvnggikbjvgatp`) the previous deploy machine was configured for, and
make sure you apply the migration (step 1 below) against that **same**
Supabase project:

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
2. `NEXT_PUBLIC_SUPABASE_URL` must point at the same Supabase project you
   just ran migration `0016` against. If migration 0016 was applied to dev
   (`qpedpzlvnggikbjvgatp`) but Lambda env points at prod
   (`cnjltiitdpydttcplkmt`) — or vice versa — STOP, the rank upsert will
   crash on `additional_mechanisms` column not found.
3. `pnpm cdk diff TriaggentApi` must show ONLY Lambda code/env updates
   (new asset hashes on the rank / capacity-refresh / render-documents
   functions). If you see `[-]` lines on S3 buckets, KMS keys, or the
   custom-domain mapping (`api.triaggent.com`), STOP and investigate.
4. Do NOT run `cdk destroy`. Do NOT deploy `TriaggentOsrm` (EC2
   `i-0e3575dbf8b1ca10b` is live OSRM).

## Tasks

1. **Ensure repo is current and apply the new Supabase migration:**
   ```bash
   git fetch origin
   git checkout dev
   git pull --ff-only
   pnpm install
   ```

   Then apply `infra/supabase/migrations/0016_cases_additional_mechanisms.sql`
   to the Supabase project Lambda will talk to. Easiest path: open Supabase
   Studio → SQL editor → paste the file's contents → Run. Or via CLI:
   ```bash
   psql "$SUPABASE_DB_URL" -f infra/supabase/migrations/0016_cases_additional_mechanisms.sql
   ```

   Verify:
   ```bash
   psql "$SUPABASE_DB_URL" -c "\d+ public.cases" | grep additional_mechanisms
   # expect: additional_mechanisms | text[] | not null | '{}'::text[]
   psql "$SUPABASE_DB_URL" -c "select pg_get_function_result('public.mn_live_patients'::regproc);" | grep additional_mechanisms
   # expect the return-table signature to contain: additional_mechanisms text[]
   ```

   If either grep is empty, the migration didn't apply — fix that before
   redeploying, otherwise the Lambda upsert will 500.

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
   function at minimum. `capacity-refresh` and `render-documents` will also
   get new asset hashes because they share the same workspace packages
   (`@triaggent/shared`, `@triaggent/criteria-pack-burn`,
   `@triaggent/routing-engine`) — that's fine and expected.

4. **Deploy:**
   ```bash
   pnpm cdk deploy TriaggentApi --require-approval never
   ```

5. **Smoke test — health:**
   ```bash
   curl -sS https://api.triaggent.com/health
   # expect: {"status":"ok",...}
   ```

6. **Smoke test — multi-mechanism rank round-trips:**
   ```bash
   curl -sS -X POST https://api.triaggent.com/rank \
     -H "content-type: application/json" \
     -d '{
       "patientLocation": {"zip": "55102"},
       "ageYears": 34,
       "tbsaPercent": 22,
       "mechanism": "flame",
       "additionalMechanisms": ["chemical", "inhalation"],
       "inhalationInjury": false,
       "comorbidities": [],
       "patientCount": 1
     }' | jq '{tags: .requiredTags, candidates: (.candidates | map({name, transportMinutes, transportMode}) | .[0:2])}'
   ```

   The response MUST:
   - include `"chemical_burn"`, `"inhalation_injury"`, and `"burn_center"` in
     `requiredTags` — the rules engine is now iterating over primary **and**
     additional mechanisms (even though this payload sent `inhalationInjury:
     false`, the Zod transform flips it to `true` because `"inhalation"`
     appears in `additionalMechanisms`).
   - return at least one candidate in `candidates` (routing unchanged).

   Then confirm the case was persisted with its extras:
   ```bash
   psql "$SUPABASE_DB_URL" -c "
     select id, mechanism, additional_mechanisms, inhalation_injury
     from public.cases
     order by created_at desc
     limit 1;
   "
   # expect: mechanism=flame, additional_mechanisms={chemical,inhalation}, inhalation_injury=t
   ```

   If `additional_mechanisms` comes back `{}` even though the request sent
   a non-empty array, the Lambda bundle is stale — re-run `pnpm -r build &&
   cdk deploy` to force a new asset hash.

7. **Smoke test — render-documents picks up extras:**
   The transfer PDF now renders
   `Mechanism: flame (primary); also: chemical, inhalation` whenever extras
   are present. Trigger a render for the case you just created via whichever
   flow normally calls `/render-documents` (admin "generate transfer doc"
   button or direct curl — endpoint is the same Lambda stack), download the
   PDF, and verify the mechanism line lists the extras.

8. **Verify in the UI** (Vercel auto-deploys from `dev`, no action needed):
   - Go to the dev preview URL for the `dev` branch.
   - Submit: ZIP `55102`, age `34`, TBSA `22`, primary mechanism `flame`,
     toggle `chemical` and `inhalation` as additional mechanisms.
   - On the results page, open the admin dashboard → Active cases. The
     mechanism column should show `flame +2`, and hovering reveals
     `flame, chemical, inhalation`.
   - Open the Minnesota tab → click the patient's pin on the map. Popup
     should show `Mechanism: flame +2`.

## Deliverables

Report back with:
- `aws sts get-caller-identity` output
- Output of the two `psql ... | grep additional_mechanisms` verifications
  from step 1
- `pnpm cdk diff TriaggentApi` output
- `pnpm cdk deploy TriaggentApi` summary (stack outputs + asset hashes)
- Raw JSON returned from step 6's curl, so we can eyeball that
  `requiredTags` includes `chemical_burn` + `inhalation_injury`
- The `psql` row confirming `additional_mechanisms={chemical,inhalation}`
  persisted
- Screenshot of the transfer PDF's mechanism line (step 7) and the admin
  `flame +2` badge (step 8)
```

That's everything the other agent needs — AWS creds on the target machine,
repo on `dev`, Supabase credentials exported, and migration 0016 applied
against the same Supabase project the Lambda env points at.
