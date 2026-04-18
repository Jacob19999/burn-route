# infra/aws — AWS CDK

Provisions:
- S3 buckets (voice briefings, transfer docs) with SSE-KMS
- Lambda functions + HTTP API Gateway (health, rank)

## Deploy

```bash
cd infra/aws
pnpm install
pnpm cdk bootstrap   # once per account/region
pnpm deploy TriaggentStorage TriaggentApi
```

Custom domain `api.triaggent.com` is attached via the Cloudflare config (see `infra/cloudflare/`), which proxies to the API Gateway default endpoint. No ACM cert needed on the AWS side if Cloudflare terminates TLS.
