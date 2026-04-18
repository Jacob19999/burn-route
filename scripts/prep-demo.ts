// Pre-cache capacity_signals for the live demo.
//
// We deliberately seed ONLY the Case 1 hospitals. Case 2 targets a hospital
// we leave un-seeded so the /rank handler returns callToConfirm=true, which
// kicks the Case 2 Retell-AI live-call flow — that's the whole point of
// demoing the fallback cascade.
//
// Case 1 (fully operational)   Montana 59101 · 42 · 25% TBSA · flame
//   → EIRMC (IDaho Falls) + University of Utah Burn Center
//   → SEEDED: available=true, beds_available=3, 12h TTL
//
// Case 2 (call-to-confirm)     Mississippi 39201 · age 3 · 15% scald
//   → Grossman Burn Center at Our Lady of Lourdes (Lafayette LA)
//   → NOT SEEDED: /rank returns amber "call to confirm" badge,
//     frontend auto-fires /capacity-refresh → Retell places a call
//     to the transfer coordinator (routed to RETELL_DEMO_OVERRIDE_TO
//     during the demo), webhook updates capacity_signals with
//     source=retell, UI polls /capacity and flips the badge green.
//
// To reset before rehearsal / the live pitch:
//   pnpm tsx prep-demo.ts           # reseeds Case 1, nukes Case 2

import "dotenv/config";
import { supabaseService } from "@triaggent/shared";

// Hospitals seeded as fresh cache hits for Case 1 and (optionally) the
// Maine case if you choose to demo it. Each tuple is [hospitalId, beds].
const SEEDED_WITH_BEDS: Array<[string, number]> = [
  // Case 1 (Montana)
  ["89f71e9a-26ba-4c9a-bb32-2649e16261e9", 3], // University of Utah Health Burn Center
  ["353d3228-4002-487e-90f5-18bcc70bfca7", 3], // EIRMC Burn Center
  // Maine (bonus tier-A case — keeping seeded so you can demo 3 cases if time)
  ["ae93c1f6-a6f3-45af-a54b-bf3923bc332d", 3], // Maine Medical Center Burn Unit
  ["4dc700dd-a429-49ef-8a40-fdc1b0ba4580", 1], // Shriners Burn Center Boston
  ["a828e983-9d5b-4421-ade2-09cc73248a3b", 1], // Mass General Redstone Burn Center
];

// Hospitals we explicitly DELETE signals for so Case 2 flips into the
// Retell call path. Running prep-demo.ts nukes these rows.
const UNSEEDED_FOR_CALL_PATH = [
  "ce66c449-8d57-4512-914f-e3b22c168dbe", // Grossman Burn Center — Case 2 target
];

async function main() {
  const db = supabaseService();
  const now = new Date();
  const expires = new Date(now.getTime() + 12 * 3600 * 1000); // 12h

  // 1. Wipe any lingering capacity_signals for the Case-2 hospital so the
  //    frontend reliably hits the call-to-confirm path.
  for (const hid of UNSEEDED_FOR_CALL_PATH) {
    const { error } = await db.from("capacity_signals").delete().eq("hospital_id", hid);
    if (error) console.error(`  ✗ wipe ${hid}: ${error.message}`);
    else console.log(`  ✗ wiped signals for ${hid} (Case 2 call path)`);
  }

  // 2. Upsert fresh cache signals for the Case-1 / bonus hospitals.
  const rows = SEEDED_WITH_BEDS.map(([id, beds]) => ({
    hospital_id: id,
    available: "available",
    confidence: 0.85,
    source: "cache",
    beds_available: beds,
    observed_at: now.toISOString(),
    expires_at: expires.toISOString(),
  }));

  for (const row of rows) {
    const { error } = await db.from("capacity_signals").insert(row);
    if (error) console.error(`  ✗ ${row.hospital_id}: ${error.message}`);
    else console.log(`  ✓ seeded ${row.hospital_id} (${row.beds_available} beds)`);
  }

  console.log(`\ndone — ${rows.length} signals valid until ${expires.toISOString()}`);
  console.log(`Case 2 (Grossman) is intentionally un-seeded — will trigger Retell call.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
