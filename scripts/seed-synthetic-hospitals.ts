import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });
import { supabaseService } from "@triaggent/shared";

// Synthetic hospital seed — demo stand-in for the NIRD import pending real CSV.
// All records marked verified_source='synthetic' so they can be purged with a single query.
// Lat/lng are real city coordinates; capability tags reflect publicly known
// ABA directory state at time of writing but are NOT authoritative.

const client = supabaseService();

type CapabilityTag =
  | "aba_verified_burn"
  | "pediatric_burn"
  | "level_1_trauma"
  | "level_2_trauma"
  | "comprehensive_stroke"
  | "primary_stroke"
  | "stemi_receiving"
  | "hems_landing_zone";

interface HospitalSeed {
  synthetic_id: string;
  name: string;
  city: string;
  state: string;
  zip: string;
  lat: number;
  lng: number;
  beds_total: number;
  beds_burn: number | null;
  capabilities: CapabilityTag[];
}

const HOSPITALS: HospitalSeed[] = [
  // ——— Texas (ABA-rich) ———
  {
    synthetic_id: "syn-tx-parkland",
    name: "Parkland Memorial Hospital",
    city: "Dallas", state: "TX", zip: "75235", lat: 32.8127, lng: -96.8399,
    beds_total: 882, beds_burn: 35,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke"],
  },
  {
    synthetic_id: "syn-tx-memorial-hermann",
    name: "Memorial Hermann–Texas Medical Center",
    city: "Houston", state: "TX", zip: "77030", lat: 29.7105, lng: -95.3984,
    beds_total: 1012, beds_burn: 28,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke", "stemi_receiving"],
  },
  {
    synthetic_id: "syn-tx-shriners-galveston",
    name: "Shriners Children's Texas",
    city: "Galveston", state: "TX", zip: "77550", lat: 29.3053, lng: -94.7773,
    beds_total: 30, beds_burn: 30,
    capabilities: ["aba_verified_burn", "pediatric_burn", "hems_landing_zone"],
  },
  // ——— California (ABA-rich) ———
  {
    synthetic_id: "syn-ca-ucdavis",
    name: "UC Davis Medical Center",
    city: "Sacramento", state: "CA", zip: "95817", lat: 38.5545, lng: -121.4560,
    beds_total: 625, beds_burn: 22,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke"],
  },
  {
    synthetic_id: "syn-ca-shriners-norcal",
    name: "Shriners Children's Northern California",
    city: "Sacramento", state: "CA", zip: "95817", lat: 38.5540, lng: -121.4563,
    beds_total: 50, beds_burn: 20,
    capabilities: ["aba_verified_burn", "pediatric_burn"],
  },
  {
    synthetic_id: "syn-ca-lacusc",
    name: "LAC+USC Medical Center",
    city: "Los Angeles", state: "CA", zip: "90033", lat: 34.0600, lng: -118.2065,
    beds_total: 600, beds_burn: 18,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke", "stemi_receiving"],
  },
  {
    synthetic_id: "syn-ca-ucsd",
    name: "UC San Diego Health Hillcrest",
    city: "San Diego", state: "CA", zip: "92103", lat: 32.7550, lng: -117.1650,
    beds_total: 400, beds_burn: 12,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone"],
  },
  // ——— New York (ABA) ———
  {
    synthetic_id: "syn-ny-presbyterian",
    name: "NewYork-Presbyterian / Weill Cornell",
    city: "New York", state: "NY", zip: "10065", lat: 40.7648, lng: -73.9540,
    beds_total: 862, beds_burn: 20,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke", "stemi_receiving"],
  },
  {
    synthetic_id: "syn-ny-westchester",
    name: "Westchester Medical Center",
    city: "Valhalla", state: "NY", zip: "10595", lat: 41.0790, lng: -73.7950,
    beds_total: 652, beds_burn: 14,
    capabilities: ["aba_verified_burn", "pediatric_burn", "level_1_trauma", "hems_landing_zone"],
  },
  {
    synthetic_id: "syn-ny-upstate",
    name: "Upstate University Hospital",
    city: "Syracuse", state: "NY", zip: "13210", lat: 43.0410, lng: -76.1380,
    beds_total: 411, beds_burn: 8,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke"],
  },
  // ——— Mississippi ———
  {
    synthetic_id: "syn-ms-ummc",
    name: "University of Mississippi Medical Center",
    city: "Jackson", state: "MS", zip: "39216", lat: 32.3295, lng: -90.1730,
    beds_total: 722, beds_burn: 10,
    capabilities: ["aba_verified_burn", "pediatric_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke"],
  },
  // ——— Maine ———
  {
    synthetic_id: "syn-me-maine-med",
    name: "Maine Medical Center",
    city: "Portland", state: "ME", zip: "04102", lat: 43.6500, lng: -70.2778,
    beds_total: 637, beds_burn: 0,
    capabilities: ["level_1_trauma", "hems_landing_zone", "comprehensive_stroke", "stemi_receiving"],
  },
  // ——— Montana (no ABA burn center — intentional demo gap) ———
  {
    synthetic_id: "syn-mt-billings",
    name: "Billings Clinic",
    city: "Billings", state: "MT", zip: "59101", lat: 45.7833, lng: -108.5007,
    beds_total: 304, beds_burn: 0,
    capabilities: ["level_2_trauma", "hems_landing_zone", "stemi_receiving"],
  },
  {
    synthetic_id: "syn-mt-st-pat",
    name: "Providence St. Patrick Hospital",
    city: "Missoula", state: "MT", zip: "59802", lat: 46.8721, lng: -113.9940,
    beds_total: 253, beds_burn: 0,
    capabilities: ["level_2_trauma", "hems_landing_zone", "primary_stroke"],
  },
  // ——— Utah (nearest ABA-verified to Montana casework) ———
  {
    synthetic_id: "syn-ut-university",
    name: "University of Utah Health Burn Center",
    city: "Salt Lake City", state: "UT", zip: "84132", lat: 40.7700, lng: -111.8330,
    beds_total: 528, beds_burn: 16,
    capabilities: ["aba_verified_burn", "pediatric_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke"],
  },
  // ——— Washington State (backup for Montana/PNW) ———
  {
    synthetic_id: "syn-wa-harborview",
    name: "Harborview Medical Center",
    city: "Seattle", state: "WA", zip: "98104", lat: 47.6050, lng: -122.3230,
    beds_total: 413, beds_burn: 14,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke", "stemi_receiving"],
  },
  // ——— Massachusetts (backup for Maine) ———
  {
    synthetic_id: "syn-ma-mgh",
    name: "Massachusetts General Hospital",
    city: "Boston", state: "MA", zip: "02114", lat: 42.3630, lng: -71.0690,
    beds_total: 1019, beds_burn: 16,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke", "stemi_receiving"],
  },
  {
    synthetic_id: "syn-ma-shriners-boston",
    name: "Shriners Children's Boston",
    city: "Boston", state: "MA", zip: "02114", lat: 42.3625, lng: -71.0718,
    beds_total: 30, beds_burn: 30,
    capabilities: ["aba_verified_burn", "pediatric_burn"],
  },
  // ——— Louisiana / Alabama backup for Mississippi ———
  {
    synthetic_id: "syn-la-university",
    name: "University Medical Center New Orleans",
    city: "New Orleans", state: "LA", zip: "70112", lat: 29.9580, lng: -90.0770,
    beds_total: 446, beds_burn: 8,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone"],
  },
  {
    synthetic_id: "syn-al-usa",
    name: "University of South Alabama Health",
    city: "Mobile", state: "AL", zip: "36617", lat: 30.6940, lng: -88.1000,
    beds_total: 406, beds_burn: 6,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone"],
  },
  // ——— Wisconsin (three ABA burn centers — fan-out target for the WI
  // DHS TinyFish Tier-2 regional capacity signal. UW Burn may also exist
  // from the NIRD import with a different nird_id; this upsert is keyed
  // on synthetic_id so both rows are tolerated.) ———
  {
    synthetic_id: "syn-wi-uw-burn",
    name: "UW Burn and Wound Center",
    city: "Madison", state: "WI", zip: "53792", lat: 43.0760, lng: -89.4302,
    beds_total: 505, beds_burn: 12,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone", "comprehensive_stroke"],
  },
  {
    synthetic_id: "syn-wi-ascension-columbia",
    name: "Ascension Columbia St. Mary's Regional Burn Center",
    city: "Milwaukee", state: "WI", zip: "53211", lat: 43.0722, lng: -87.8898,
    beds_total: 312, beds_burn: 8,
    capabilities: ["aba_verified_burn", "level_1_trauma", "hems_landing_zone"],
  },
  {
    synthetic_id: "syn-wi-childrens-wi",
    name: "Children's Wisconsin Burn Program",
    city: "Milwaukee", state: "WI", zip: "53226", lat: 43.0443, lng: -88.0185,
    beds_total: 298, beds_burn: 6,
    capabilities: ["aba_verified_burn", "pediatric_burn", "hems_landing_zone"],
  },
];

async function main() {
  console.log(`[seed] inserting ${HOSPITALS.length} synthetic hospitals`);

  const hospitalRows = HOSPITALS.map((h) => ({
    nird_id: h.synthetic_id,
    name: h.name,
    city: h.city,
    state: h.state,
    zip: h.zip,
    location: `SRID=4326;POINT(${h.lng} ${h.lat})`,
    beds_total: h.beds_total,
    beds_burn: h.beds_burn,
    // 555-prefix (reserved for fictional use) so accidental dials are non-routing.
    // Real deployment replaces with actual hospital transfer lines from NIRD.
    phone: `+1-555-${String(Math.abs(h.name.length * 31 + h.state.charCodeAt(0)) % 900 + 100).padStart(3, "0")}-${String(Math.abs(h.lat * 1000) % 9000 + 1000).padStart(4, "0")}`.slice(0, 20),
    verified_source: "synthetic",
  }));

  const { error: upsertErr } = await client
    .from("hospitals")
    .upsert(hospitalRows, { onConflict: "nird_id" });
  if (upsertErr) {
    console.error("[seed] hospital upsert failed:", upsertErr.message);
    process.exit(1);
  }

  const { data: reloaded, error: selectErr } = await client
    .from("hospitals")
    .select("id, nird_id")
    .in("nird_id", HOSPITALS.map((h) => h.synthetic_id));
  if (selectErr || !reloaded) {
    console.error("[seed] reload failed:", selectErr?.message);
    process.exit(1);
  }

  const idByNird = new Map(reloaded.map((r) => [r.nird_id!, r.id as string]));

  const capRows = HOSPITALS.flatMap((h) => {
    const id = idByNird.get(h.synthetic_id);
    if (!id) return [];
    return h.capabilities.map((tag) => ({
      hospital_id: id,
      capability_tag: tag,
      verified_source: "synthetic",
      verified_at: new Date().toISOString(),
    }));
  });

  const { error: capErr } = await client
    .from("hospital_capabilities")
    .upsert(capRows, { onConflict: "hospital_id,capability_tag" });
  if (capErr) {
    console.error("[seed] capability upsert failed:", capErr.message);
    process.exit(1);
  }

  console.log(`[seed] upserted ${hospitalRows.length} hospitals, ${capRows.length} capability tags`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
