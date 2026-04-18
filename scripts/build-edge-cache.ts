// Build packages/shared/src/edge-cache.json — static fallback list for Tier D.
// Per Triaggent.md L629-632: top-10 ABA-verified burn centers nationally with
// phone numbers + top-5 Level 1 trauma per state. Served when the full
// pipeline fails; physician confirms by phone before transfer.

import "dotenv/config";
import { supabaseService } from "@triaggent/shared";
import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const sb = supabaseService();

interface EdgeHospital {
  id: string;
  name: string;
  phone: string | null;
  state: string | null;
  city: string | null;
  capability: string;
}

async function hospitalsWithCap(tag: string): Promise<EdgeHospital[]> {
  const { data, error } = await sb
    .from("hospital_capabilities")
    .select(`capability_tag, hospitals!inner(id, name, phone, state, city)`)
    .eq("capability_tag", tag);
  if (error) throw error;
  const out: EdgeHospital[] = [];
  for (const r of (data ?? []) as any[]) {
    const h = r.hospitals;
    if (!h) continue;
    out.push({
      id: h.id, name: h.name, phone: h.phone,
      state: h.state, city: h.city, capability: tag,
    });
  }
  return out;
}

async function main() {
  const aba = await hospitalsWithCap("aba_verified_burn");
  const abaWithPhone = aba.filter((h) => h.phone).sort((a, b) => a.name.localeCompare(b.name));
  // Spread across states so top-10 isn't all CA/TX
  const bySt: Record<string, EdgeHospital[]> = {};
  for (const h of abaWithPhone) {
    const k = h.state ?? "??";
    (bySt[k] ??= []).push(h);
  }
  const nationalTop: EdgeHospital[] = [];
  const states = Object.keys(bySt).sort();
  for (let round = 0; round < 3 && nationalTop.length < 10; round++) {
    for (const st of states) {
      if (bySt[st][round]) nationalTop.push(bySt[st][round]);
      if (nationalTop.length >= 10) break;
    }
  }

  const l1 = await hospitalsWithCap("level_1_trauma");
  const l1WithPhone = l1.filter((h) => h.phone);
  const perState: Record<string, EdgeHospital[]> = {};
  for (const h of l1WithPhone) {
    const st = h.state ?? "??";
    (perState[st] ??= []).push(h);
  }
  for (const st of Object.keys(perState)) {
    perState[st] = perState[st].slice(0, 5);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    nationalAbaBurnCenters: nationalTop,
    level1TraumaByState: perState,
  };
  const dest = resolve(__dirname, "../packages/shared/src/edge-cache.json");
  writeFileSync(dest, JSON.stringify(out, null, 2));
  console.log(`edge-cache.json: ${nationalTop.length} national ABA + ${Object.keys(perState).length} states`);
}

main().catch((e) => { console.error(e); process.exit(1); });
