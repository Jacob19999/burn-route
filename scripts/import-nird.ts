import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "csv-parse/sync";
import { config } from "dotenv";
config({ path: resolve(process.cwd(), "../.env.local") });
import { supabaseService } from "@triaggent/shared";

// Imports the NIRD Seed Database export (geocoded via Census in
// scripts/geocode-nird.py) into public.hospitals + hospital_capabilities.
//
// Field transforms:
//   ZIP_CODE → left-padded 5-digit string
//   PHONE    → E.164 format (+1XXXXXXXXXX) for Retell compatibility
//   LAT/LNG  → PostGIS POINT in SRID 4326
//   Capability flags (per NIRD Data Dictionary):
//     BURN_ADULT=1 OR ABA_VERIFIED=Yes → aba_verified_burn
//     BURN_PEDS=1                      → pediatric_burn
//     ADULT_TRAUMA_L1=1                → level_1_trauma
//     ADULT_TRAUMA_L2=1                → level_2_trauma
//     PEDS_TRAUMA_L1=1                 → pediatric_trauma_l1
//     PEDS_TRAUMA_L2=1                 → pediatric_trauma_l2
//     Level 1 trauma (adult or peds)   → hems_landing_zone  (Level 1 centers
//                                        per ACS typically have a helipad; rough
//                                        heuristic, not an NIRD field)

const CSV_PATH = resolve(process.cwd(), "../data/nird-seed/nird_hospitals.csv");

type Row = Record<string, string>;

function str(v: string | undefined): string | null {
  return v && v.trim() !== "" ? v.trim() : null;
}

function num(v: string | undefined): number | null {
  if (!v || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function zipPad(v: string | undefined): string | null {
  const s = str(v);
  if (!s) return null;
  const digits = s.replace(/\D/g, "");
  if (!digits) return null;
  return digits.padStart(5, "0").slice(0, 5);
}

const ALLOW_REAL_PHONES = process.env.NIRD_ALLOW_REAL_PHONES === "true";

function phoneE164(v: string | undefined): string | null {
  const s = str(v);
  if (!s) return null;
  const digits = s.replace(/\D/g, "");
  let e164: string | null = null;
  if (digits.length === 10) e164 = "+1" + digits;
  else if (digits.length === 11 && digits.startsWith("1")) e164 = "+" + digits;
  if (!e164) return null;
  if (!ALLOW_REAL_PHONES && !e164.startsWith("+1555")) {
    throw new Error(
      `refusing to import non-555 phone ${e164}. ` +
      `Scrub the CSV with scrub-phones, or set NIRD_ALLOW_REAL_PHONES=true.`,
    );
  }
  return e164;
}

function flag(v: string | undefined): boolean {
  const s = (v ?? "").trim();
  return s === "1";
}

function yes(v: string | undefined): boolean {
  return (v ?? "").trim().toLowerCase() === "yes";
}

type CapabilityTag =
  | "aba_verified_burn"
  | "pediatric_burn"
  | "level_1_trauma"
  | "level_2_trauma"
  | "pediatric_trauma_l1"
  | "pediatric_trauma_l2"
  | "hems_landing_zone";

function capabilitiesFor(r: Row): CapabilityTag[] {
  const tags = new Set<CapabilityTag>();
  if (flag(r.BURN_ADULT) || yes(r.ABA_VERIFIED) || yes(r.BC_STATE_DESIGNATED)) tags.add("aba_verified_burn");
  if (flag(r.BURN_PEDS)) { tags.add("aba_verified_burn"); tags.add("pediatric_burn"); }
  if (flag(r.ADULT_TRAUMA_L1)) tags.add("level_1_trauma");
  if (flag(r.ADULT_TRAUMA_L2)) tags.add("level_2_trauma");
  if (flag(r.PEDS_TRAUMA_L1)) tags.add("pediatric_trauma_l1");
  if (flag(r.PEDS_TRAUMA_L2)) tags.add("pediatric_trauma_l2");
  if (flag(r.ADULT_TRAUMA_L1) || flag(r.PEDS_TRAUMA_L1)) tags.add("hems_landing_zone");
  return [...tags];
}

async function main() {
  const raw = readFileSync(CSV_PATH, "utf8");
  const rows: Row[] = parse(raw, { columns: true, skip_empty_lines: true, trim: true });
  console.log(`[nird] parsed ${rows.length} rows from ${CSV_PATH}`);

  const client = supabaseService();
  const BATCH = 250;

  // Build hospital rows.
  const hospitalRows = rows.map((r) => {
    const lat = num(r.LAT);
    const lng = num(r.LNG);
    const location = lat !== null && lng !== null ? `SRID=4326;POINT(${lng} ${lat})` : null;
    return {
      nird_id: `nird-${r.AHA_ID}`,
      name: str(r.HOSPITAL_NAME) ?? "Unknown",
      address: str(r.ADDRESS),
      city: str(r.CITY),
      state: str(r.STATE),
      zip: zipPad(r.ZIP_CODE),
      phone: phoneE164(r.PHONE),
      location,
      beds_total: num(r.TOTAL_BEDS),
      beds_burn: num(r.BURN_BEDS),
      verified_source: "nird_2023",
      metadata: {
        aha_id: r.AHA_ID || null,
        county: str(r.COUNTY),
        acs_verified: str(r.ACS_VERIFIED),
        aba_verified: str(r.ABA_VERIFIED),
        tc_state_designated: str(r.TC_STATE_DESIGNATED),
        bc_state_designated: str(r.BC_STATE_DESIGNATED),
        geocode_source: str(r.GEOCODE_SOURCE),
      },
    };
  });

  let inserted = 0;
  for (let i = 0; i < hospitalRows.length; i += BATCH) {
    const chunk = hospitalRows.slice(i, i + BATCH);
    const { error } = await client
      .from("hospitals")
      .upsert(chunk, { onConflict: "nird_id", ignoreDuplicates: false });
    if (error) {
      console.error(`[nird] hospital batch ${i}-${i + chunk.length} failed: ${error.message}`);
      process.exit(1);
    }
    inserted += chunk.length;
    console.log(`[nird] upserted ${inserted}/${hospitalRows.length} hospitals`);
  }

  // Reload ids
  const { data: reloaded, error: reloadErr } = await client
    .from("hospitals")
    .select("id, nird_id")
    .like("nird_id", "nird-%");
  if (reloadErr || !reloaded) {
    console.error("[nird] reload failed:", reloadErr?.message);
    process.exit(1);
  }
  const idByNird = new Map(reloaded.map((r) => [r.nird_id!, r.id as string]));

  // Build capability rows.
  const capRows: Array<{ hospital_id: string; capability_tag: CapabilityTag; verified_source: string; verified_at: string }> = [];
  for (const r of rows) {
    const nirdId = `nird-${r.AHA_ID}`;
    const id = idByNird.get(nirdId);
    if (!id) continue;
    for (const tag of capabilitiesFor(r)) {
      capRows.push({
        hospital_id: id,
        capability_tag: tag,
        verified_source: "nird_2023",
        verified_at: new Date().toISOString(),
      });
    }
  }

  let capInserted = 0;
  for (let i = 0; i < capRows.length; i += BATCH) {
    const chunk = capRows.slice(i, i + BATCH);
    const { error } = await client
      .from("hospital_capabilities")
      .upsert(chunk, { onConflict: "hospital_id,capability_tag", ignoreDuplicates: false });
    if (error) {
      console.error(`[nird] capability batch ${i}-${i + chunk.length} failed: ${error.message}`);
      process.exit(1);
    }
    capInserted += chunk.length;
  }

  console.log(`[nird] done — ${inserted} hospitals, ${capInserted} capability tags`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
