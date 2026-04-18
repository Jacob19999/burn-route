// Pre-cache capacity_signals for the three demo cases so the capacity
// badges in the intake UI show "beds available" during the live pitch.
// Per Triaggent.md L594 ("Pre-cache TinyFish results for the demo states").
//
// Demo cases (MD L590-593):
//   1. Rural severe     Montana 59101 · 42 · 25% TBSA · flame
//   2. Pediatric urgent Mississippi 39201 · age 3 · 15% TBSA · scald
//   3. Chemical exposure Maine 04101 · 38 · 8% TBSA · chemical
//
// The top-3 hospitals that surface for each case are seeded with
// available=true, confidence=0.85, expires_at = now + 12h.

import "dotenv/config";
import { supabaseService } from "@triaggent/shared";

const DEMO_HOSPITAL_IDS = [
  // Case 1 (Montana)
  "89f71e9a-26ba-4c9a-bb32-2649e16261e9", // University of Utah Health Burn Center
  "353d3228-4002-487e-90f5-18bcc70bfca7", // EIRMC Burn Center
  // Case 2 (Mississippi)
  "ce66c449-8d57-4512-914f-e3b22c168dbe", // Grossman Burn Center at Our Lady of Lourdes
  // Case 3 (Maine)
  "ae93c1f6-a6f3-45af-a54b-bf3923bc332d", // Maine Medical Center Burn Unit
  "4dc700dd-a429-49ef-8a40-fdc1b0ba4580", // Shriners Burn Center Boston
  "a828e983-9d5b-4421-ade2-09cc73248a3b", // Mass General Sumner M. Redstone Burn Center
];

async function main() {
  const db = supabaseService();
  const now = new Date();
  const expires = new Date(now.getTime() + 12 * 3600 * 1000); // 12h

  // Seed realistic bed counts — 3 for the primary demo centers, 1 for the
  // backup slots. With patientCount=1 everyone shows "beds available"; with
  // a mass-casualty of 4+ the cohort banner fires on the backup centers.
  const rows = DEMO_HOSPITAL_IDS.map((id, i) => ({
    hospital_id: id,
    available: "available",
    confidence: 0.85,
    source: "cache",
    beds_available: i < 2 ? 3 : 1,
    observed_at: now.toISOString(),
    expires_at: expires.toISOString(),
  }));

  for (const row of rows) {
    const { error } = await db.from("capacity_signals").insert(row);
    if (error) {
      console.error(`  ✗ ${row.hospital_id}: ${error.message}`);
    } else {
      console.log(`  ✓ seeded ${row.hospital_id}`);
    }
  }

  console.log(`\ndone — ${rows.length} signals valid until ${expires.toISOString()}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
