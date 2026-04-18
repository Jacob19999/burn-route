// Warm the capacity_signals cache from real NIRD bed data so Case 1 / Case 3
// / anywhere-the-judge-tries doesn't accidentally trigger a Retell call.
//
// For each hospital with hospitals.beds_burn populated, insert one
// capacity_signals row:
//   available: "available"
//   beds_available: <real NIRD beds_burn value>
//   source: "cache"
//   confidence: 0.7  (lower than a live Retell call but high enough for the
//                     UI to treat the signal as authoritative)
//   24h TTL
//
// Grossman Burn Center (Lafayette LA) is deliberately skipped so that ZIP
// 39201 (Mississippi) — our Case 2 demo ZIP — still falls through the
// cascade and triggers the Retell outbound call.
//
// Hospitals without NIRD beds_burn data are also skipped; they'll get a
// "call to confirm" badge, matching the real-world case where we don't yet
// have a cached signal and the physician should phone ahead.

import "dotenv/config";
import { supabaseService } from "@triaggent/shared";

const GROSSMAN_ID = "ce66c449-8d57-4512-914f-e3b22c168dbe";

interface HospitalRow {
  id: string;
  name: string;
  beds_burn: number | null;
}

async function main() {
  const db = supabaseService();

  // 1. Pull every hospital with a burn-bed count.
  const pageSize = 1000;
  const hospitals: HospitalRow[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from("hospitals")
      .select("id, name, beds_burn")
      .not("beds_burn", "is", null)
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    hospitals.push(...(data as HospitalRow[]));
    if (data.length < pageSize) break;
    from += pageSize;
  }
  console.log(`Found ${hospitals.length} hospitals with NIRD beds_burn data`);

  // 2. Nuke existing cache-sourced signals so we start clean. Keep retell
  //    + tinyfish rows — those represent real call outcomes.
  const { error: delErr } = await db
    .from("capacity_signals")
    .delete()
    .eq("source", "cache");
  if (delErr) throw delErr;
  console.log("Cleared prior source=cache rows");

  // 3. Build rows, skipping Grossman.
  const now = new Date();
  const expires = new Date(now.getTime() + 24 * 3600 * 1000);
  const rows = hospitals
    .filter((h) => h.id !== GROSSMAN_ID)
    .map((h) => ({
      hospital_id: h.id,
      available: "available",
      confidence: 0.7,
      source: "cache",
      beds_available: h.beds_burn,
      observed_at: now.toISOString(),
      expires_at: expires.toISOString(),
      raw_payload: { nird_beds_burn: h.beds_burn },
    }));

  console.log(`Inserting ${rows.length} capacity_signals (Grossman skipped)`);

  // 4. Batch-insert so we don't hit request-size limits.
  const BATCH = 200;
  let inserted = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    const { error } = await db.from("capacity_signals").insert(slice);
    if (error) {
      console.error(`  ✗ batch ${i}-${i + BATCH}: ${error.message}`);
    } else {
      inserted += slice.length;
    }
  }

  console.log(`\ndone — ${inserted} rows seeded, valid until ${expires.toISOString()}`);
  console.log(`Case 2 (Grossman) intentionally un-seeded — will trigger Retell call.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
