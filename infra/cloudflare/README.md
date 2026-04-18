# infra/cloudflare

Cloudflare sits in front of AWS API Gateway only (not Vercel — per Vercel's explicit guidance).

## Planned config (lands in Hour 17-20)

- **DNS:** `api.triaggent.com` → CNAME to API Gateway HTTP API default endpoint, proxied (orange-cloud)
- **WAF:** OWASP managed ruleset + rate limits (per-IP)
- **Turnstile:** protects `POST /rank` public intake route
- **Zero Trust:** admin dashboard (`admin.triaggent.com`) gated by Cloudflare Access
- **TLS:** Full (strict); Cloudflare cert upstream → API Gateway

## Deploy

Configured via Terraform or the Cloudflare dashboard. Terraform scaffolding lands alongside the WAF work.
