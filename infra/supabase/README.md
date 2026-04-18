# Triaggent Supabase

Schema migrations live in `migrations/` — numerically ordered, applied in sequence.

## Apply locally

```bash
supabase db reset            # fresh local DB
# or
supabase db push             # push migrations to remote project
```

## Migration map

| # | File | Tables |
|---|------|--------|
| 0001 | extensions | postgis, pgvector, pgcrypto, pg_trgm |
| 0002 | hospitals | `hospitals` + geo/name indexes |
| 0003 | hospital_capabilities | M:N capability tagging |
| 0004 | cases | patient case records |
| 0005 | capacity_signals | 30-min TTL capacity data |
| 0006 | transport_routes | cached OSRM + HEMS routes |
| 0007 | transfer_documents | S3-stored PDFs |
| 0008 | audit_log | append-only event log |
| 0009 | call_log | Retell AI call audit |
| 0010 | rls_baseline | enables RLS; full policies in Hour 17-20 |
