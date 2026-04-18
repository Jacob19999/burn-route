# NIRD Hospital Seed

Drop the raw NIRD hospital CSV here as `nird_hospitals.csv` (ignored by git — large file).

Source: National Inpatient Sample / NIRD public export + ABA Verified Burn Center directory.

Expected columns (at minimum — importer tolerates extras):
- `nird_id` or `provider_id`
- `name`
- `address`, `city`, `state`, `zip`
- `phone`
- `latitude`, `longitude`
- `beds_total`, `beds_burn` (optional)

Run the importer:

```bash
pnpm -F @burnroute/scripts import:nird
```

Importer is at [../../scripts/import-nird.ts](../../scripts/import-nird.ts).
