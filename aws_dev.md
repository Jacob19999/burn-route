Here's a single self-contained prompt you can paste into Cursor / any coding agent on the machine where AWS is authenticated. It assumes the repo is already cloned and on the `main` branch.

```markdown
# Restore `api.triaggent.com` — Redeploy Triaggent AWS backend

Our Cloudflare-fronted API `api.triaggent.com` is returning `530 / error 1016`
(origin unreachable). The AWS CDK stacks that back it need to be redeployed,
and the Cloudflare CNAME for `api` likely needs to be re-pointed at the new
API Gateway regional endpoint.

## Context
- Repo root: this workspace
- CDK lives in `infra/aws/` (pnpm workspace)
- AWS account: `504018231158`, region: `us-east-1`
- Cloudflare lives in `infra/cloudflare/` (scripts in `scripts/cloudflare-*.ts`)
- Stacks defined in `infra/aws/bin/app.ts`:
  - `TriaggentStorage` — S3/KMS
  - `TriaggentApi` — Lambda + HTTP API Gateway (this is the one serving `/rank`, `/capacity-refresh`, `/capacity`, `/fallback-static`, `/render-documents`, `/render-mn-transfer`, `/webhooks/retell`, `/health`)
  - `TriaggentOsrm` — EC2 routing engine (can skip if already running)
  - `TriaggentCapacityWorker` — EventBridge scheduled Lambda (can skip if already running)
- The custom-domain mapping is created conditionally on `TRIAGGENT_API_CERT_ARN`
  (see `infra/aws/lib/api-stack.ts` ~L277-291). Cert ARN:
  `arn:aws:acm:us-east-1:504018231158:certificate/b721b2d9-d96e-4da5-834a-22436a8cab89`
- Cloudflare CNAME `api.triaggent.com` must point at the
  `CustomDomainTarget` CfnOutput (API Gateway regional domain name) produced by
  the `TriaggentApi` stack, proxied (orange cloud). Zone ID, token, account in
  the repo root `.env.local`.

## Required env vars before deploying
The API Lambdas read many env vars at build time (see `infra/aws/lib/api-stack.ts` and `infra/aws/lib/capacity-worker-stack.ts`). Export these from your shell or source a `.env` file before `pnpm cdk deploy`:
- `NEXT_PUBLIC_SUPABASE_URL` (production Supabase: `https://cnjltiitdpydttcplkmt.supabase.co`)
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (prod anon key)
- `SUPABASE_SERVICE_ROLE_KEY` (prod service role)
- `ANTHROPIC_API_KEY`
- `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`
- `TINYFISH_API_KEY`
- `RETELL_API_KEY`, `RETELL_AGENT_ID`, `RETELL_FROM_NUMBER`, `RETELL_DEMO_OVERRIDE_TO`
- `NOAA_METAR_BASE=https://aviationweather.gov/api/data/metar`
- `OSRM_BASE_URL=http://3.85.161.0:5000`
- `TRIAGGENT_API_CERT_ARN=arn:aws:acm:us-east-1:504018231158:certificate/b721b2d9-d96e-4da5-834a-22436a8cab89`

Pull these from the other machine's `.env.local` or from Vercel Production env (`vercel env pull --environment production .env.aws-deploy`).

## Tasks

1. **Sanity check AWS auth + account:**
   ```bash
   aws sts get-caller-identity
   # Must return Account=504018231158
   ```
2. **Check current state of API Gateway custom domain:**
   ```bash
   aws apigatewayv2 get-domain-names --region us-east-1 \
     --query "Items[?DomainName=='api.triaggent.com']"
   # If empty/missing, the custom domain was deleted → CDK redeploy will recreate it.
   # If present, capture its RegionalDomainName for the CF CNAME step.
   ```
3. **Diff the API stack to see what drift CDK thinks exists:**
   ```bash
   cd infra/aws
   pnpm install
   # Export all required env vars (see list above) — CDK bakes them into Lambda env
   pnpm cdk diff TriaggentApi
   ```
4. **Redeploy the API stack (and Storage if needed):**
   ```bash
   pnpm cdk deploy TriaggentStorage TriaggentApi --require-approval never
   ```
   Capture the outputs — especially `TriaggentApi.CustomDomainTarget`
   (e.g. `d-xxxx.execute-api.us-east-1.amazonaws.com`).
5. **Update Cloudflare DNS** — set CNAME `api` → `<CustomDomainTarget>`,
   proxied (orange). Use:
   ```bash
   # from repo root, token is in .env.local
   set -a && source .env.local && set +a
   # Find existing record
   curl -s "https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE_ID}/dns_records?name=api.triaggent.com" \
     -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" | jq .
   # PATCH or CREATE the record with the new target and "proxied": true
   ```
   If the token lacks DNS write perms, update via the Cloudflare dashboard
   instead (Zone: triaggent.com → DNS → `api` CNAME → edit target).
6. **Redeploy the capacity worker** (so the EventBridge cron rewires to the
   new Lambdas / env):
   ```bash
   cd infra/aws
   pnpm cdk deploy TriaggentCapacityWorker --require-approval never
   ```
7. **Verify end-to-end:**
   ```bash
   curl -sS https://api.triaggent.com/health
   # expect: {"status":"ok",...}
   curl -sS -X POST https://api.triaggent.com/rank \
     -H "content-type: application/json" \
     -d '{"originZip":"39201","ageYears":3,"tbsaPercent":15,"mechanism":"scald","inhalationInjury":false,"comorbidities":[]}'
   # expect: JSON with candidates[]
   ```
8. **Smoke-test from the deployed Preview** `https://dev.triaggent.com` —
   submit the intake form (ZIP 39201, age 3, TBSA 15, scald). Confirm:
   - Rank request succeeds (no CORS error in console)
   - Grossman triggers the Retell call-to-confirm path → phone rings
     `+15073516545` (RETELL_DEMO_OVERRIDE_TO)

## Notes / gotchas
- If the ACM cert in `us-east-1` is gone or still PENDING_VALIDATION, step 4
  will fail. Re-request a cert for `api.triaggent.com` and add the validation
  CNAME in Cloudflare DNS before redeploying.
- If `pnpm cdk bootstrap` has never been run on this account, run it once:
  `pnpm cdk bootstrap aws://504018231158/us-east-1`.
- Do **not** touch `TriaggentOsrm` — the EC2 instance `i-0e3575dbf8b1ca10b` is
  running OSRM and replacing it will cost another map rebuild.
- `api.triaggent.com` cert validation is via Cloudflare DNS; the cert must
  remain ISSUED for the custom-domain mapping to work.

## Deliverables
Report back with:
- Output of `aws apigatewayv2 get-domain-names` (before + after)
- `pnpm cdk deploy` summary + new `CustomDomainTarget` value
- Confirmation that `curl https://api.triaggent.com/health` returns 200
- Confirmation that Preview rank call works (or remaining error)
```

That's everything the other agent needs — AWS creds on the target machine plus the repo on `main` is the only prerequisite.