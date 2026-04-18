import "dotenv/config";
import { supabaseService } from "@burnroute/shared";

// Minimal capability-tagging pass:
//   1. Any hospital with beds_burn > 0 → `aba_verified_burn` (rough proxy; refine with ABA directory)
//   2. Pediatric flag requires ABA directory cross-reference (lands in Hour 2-6 when we load ABA JSON)
//
// This skeleton ensures the table shape is exercised end-to-end before the richer tagger lands.

async function main() {
  const client = supabaseService();

  const { data: hospitals, error } = await client
    .from("hospitals")
    .select("id, beds_burn, name")
    .gt("beds_burn", 0);

  if (error) throw error;
  if (!hospitals?.length) {
    console.log("[tag] no hospitals with beds_burn > 0 yet");
    return;
  }

  const rows = hospitals.map((h) => ({
    hospital_id: h.id,
    capability_tag: "aba_verified_burn",
    verified_source: "heuristic:beds_burn>0",
    verified_at: new Date().toISOString(),
  }));

  const { error: upsertErr } = await client
    .from("hospital_capabilities")
    .upsert(rows, { onConflict: "hospital_id,capability_tag" });

  if (upsertErr) throw upsertErr;
  console.log(`[tag] tagged ${rows.length} hospitals with aba_verified_burn (heuristic)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
