import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });
import { supabaseService } from "@triaggent/shared";

// Seeds the Minnesota admin tab with:
// - The 11 real MN burn-capable facilities (ABA Verified, Definitive, or
//   Stabilization) from the Heatmap Hackathon reference dashboard, so
//   hospitals.state='MN' has rows the /api/admin/minnesota/live RPC can
//   return. Idempotent on nird_id like scripts/seed-synthetic-hospitals.ts.
// - Ten plausible MN physicians anchored at those hospitals.
// - Twenty historical cases spread across statuses (intake / routed /
//   transferred / closed) with realistic MN patient lat/lng. Half get
//   selected_hospital_id + confirmed_transport_mode so the "confirmed plan"
//   dotted-line rendering has something to show before any live intake runs.
// - Fresh capacity_signals rows for the three MN burn centers with realistic
//   beds_available counts so the /live endpoint returns occupancy %s.
//
// Run with: pnpm --filter @triaggent/scripts seed:mn-demo

const client = supabaseService();

interface FacilitySeed {
  nird_id: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
  beds_total: number;
  beds_burn: number;
  verified_source: string; // "aba" | "definitive" | "stabilization"
  peds: boolean;
  // Fallback transfer protocol stamped into hospitals.metadata so the
  // /prenotify handler can read back acceptance criteria + required handoff
  // fields even when scripts/scrape-regions-burn.ts hasn't been run. If the
  // scrape script has run, its upsert overwrites this value.
  transfer_protocol?: {
    accepts_criteria?: string;
    required_fields?: string[];
    source_url?: string;
  };
}

const FACILITIES: FacilitySeed[] = [
  {
    nird_id: "mn-hennepin-burn",
    name: "Hennepin Healthcare Burn Center",
    city: "Minneapolis",
    lat: 44.97279,
    lng: -93.26265,
    beds_total: 17,
    beds_burn: 17,
    verified_source: "aba",
    peds: true,
  },
  {
    nird_id: "mn-regions-burn",
    name: "Regions Hospital Burn Center",
    city: "Saint Paul",
    lat: 44.95435,
    lng: -93.09535,
    beds_total: 18,
    beds_burn: 18,
    verified_source: "aba",
    peds: true,
    // Fallback baked from the public Regions Burn Center page so the O1
    // demo still reads back transfer criteria if the scrape script hasn't
    // run. scripts/scrape-regions-burn.ts overwrites this with live data.
    transfer_protocol: {
      accepts_criteria:
        "Regions accepts adult and pediatric burn patients per ABA burn-center referral criteria: partial-thickness burns greater than 10 percent TBSA, any full-thickness burn, burns involving face, hands, feet, genitalia, perineum, or major joints, electrical and chemical burns, inhalation injury, circumferential burns, and burn patients with concomitant trauma or pre-existing medical conditions complicating management.",
      required_fields: [
        "patient age and weight",
        "mechanism and time of injury",
        "estimated total body surface area burned",
        "airway status and inhalation injury signs",
        "current vitals and GCS",
        "IV access and fluids initiated",
        "tetanus status",
        "analgesia given",
      ],
      source_url:
        "https://www.healthpartners.com/care/hospitals/regions/specialties/burn-center/",
    },
  },
  {
    nird_id: "mn-miller-dwan",
    name: "Miller-Dwan Burn Center at Essentia Health Duluth",
    city: "Duluth",
    lat: 46.79299,
    lng: -92.09416,
    beds_total: 15,
    beds_burn: 15,
    verified_source: "definitive",
    peds: false,
  },
  {
    nird_id: "mn-essentia-stmarys",
    name: "Essentia Health St. Mary's Medical Center",
    city: "Duluth",
    lat: 46.79291,
    lng: -92.09643,
    beds_total: 380,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: true,
  },
  {
    nird_id: "mn-stlukes-duluth",
    name: "St. Luke's Hospital",
    city: "Duluth",
    lat: 46.79639,
    lng: -92.08793,
    beds_total: 267,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: false,
  },
  {
    nird_id: "mn-mercy-coonrapids",
    name: "Mercy Hospital",
    city: "Coon Rapids",
    lat: 45.18495,
    lng: -93.37133,
    beds_total: 271,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: false,
  },
  {
    nird_id: "mn-childrens-mpls",
    name: "Children's Hospital and Clinics of Minnesota",
    city: "Minneapolis",
    lat: 44.95685,
    lng: -93.26247,
    beds_total: 381,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: true,
  },
  {
    nird_id: "mn-umn-medical",
    name: "University of Minnesota Medical Center",
    city: "Minneapolis",
    lat: 44.97254,
    lng: -93.23193,
    beds_total: 908,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: false,
  },
  {
    nird_id: "mn-north-memorial",
    name: "North Memorial Health Hospital",
    city: "Robbinsdale",
    lat: 45.01449,
    lng: -93.32191,
    beds_total: 355,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: false,
  },
  {
    nird_id: "mn-mayo-saintmarys",
    name: "Mayo Clinic Hospital, Saint Mary's Campus",
    city: "Rochester",
    lat: 44.02157,
    lng: -92.48167,
    beds_total: 1265,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: true,
  },
  {
    nird_id: "mn-centracare-stcloud",
    name: "CentraCare - St. Cloud Hospital",
    city: "Saint Cloud",
    lat: 45.5752,
    lng: -94.17027,
    beds_total: 489,
    beds_burn: 0,
    verified_source: "stabilization",
    peds: false,
  },
];

interface PhysicianSeed {
  clerk_user_id: string;
  display_name: string;
  home_nird_id: string;
}

const PHYSICIANS: PhysicianSeed[] = [
  { clerk_user_id: "demo_mn_doc_01", display_name: "Dr. Ava Lindgren", home_nird_id: "mn-hennepin-burn" },
  { clerk_user_id: "demo_mn_doc_02", display_name: "Dr. Marcus Chen", home_nird_id: "mn-regions-burn" },
  { clerk_user_id: "demo_mn_doc_03", display_name: "Dr. Priya Shah", home_nird_id: "mn-miller-dwan" },
  { clerk_user_id: "demo_mn_doc_04", display_name: "Dr. Ethan Olson", home_nird_id: "mn-mayo-saintmarys" },
  { clerk_user_id: "demo_mn_doc_05", display_name: "Dr. Sofia Martinez", home_nird_id: "mn-centracare-stcloud" },
  { clerk_user_id: "demo_mn_doc_06", display_name: "Dr. James Whitaker", home_nird_id: "mn-essentia-stmarys" },
  { clerk_user_id: "demo_mn_doc_07", display_name: "Dr. Hana Nakamura", home_nird_id: "mn-umn-medical" },
  { clerk_user_id: "demo_mn_doc_08", display_name: "Dr. Isabel Okonkwo", home_nird_id: "mn-childrens-mpls" },
  { clerk_user_id: "demo_mn_doc_09", display_name: "Dr. Liam Peterson", home_nird_id: "mn-mercy-coonrapids" },
  { clerk_user_id: "demo_mn_doc_10", display_name: "Dr. Rachel Green", home_nird_id: "mn-north-memorial" },
];

// Plausible MN patient locations (lat, lng, nearest town). Mix of Twin Cities,
// Iron Range, and rural communities so the live map spans the state.
const PATIENT_LOCATIONS: Array<[number, number, string]> = [
  [44.9778, -93.265, "Minneapolis"],
  [44.9537, -93.09, "Saint Paul"],
  [46.7867, -92.1005, "Duluth"],
  [44.0121, -92.4802, "Rochester"],
  [45.5579, -94.1632, "Saint Cloud"],
  [47.4716, -94.8803, "Bemidji"],
  [46.8772, -96.7898, "Moorhead"],
  [48.5996, -93.4007, "International Falls"],
  [45.87, -95.3785, "Alexandria"],
  [44.1636, -93.9994, "Mankato"],
  [47.926, -97.0289, "East Grand Forks"],
  [46.3527, -94.2009, "Brainerd"],
  [45.2747, -95.5983, "Litchfield"],
  [43.6436, -95.5986, "Worthington"],
  [47.8779, -91.3865, "Ely"],
  [45.0561, -92.8057, "Stillwater"],
  [46.6103, -95.3727, "Perham"],
  [47.2366, -93.5302, "Grand Rapids"],
  [44.5588, -95.116, "Marshall"],
  [45.772, -92.377, "Hinckley"],
];

const MECHANISMS = ["flame", "scald", "chemical", "electrical", "contact", "inhalation", "other"] as const;
type Mechanism = (typeof MECHANISMS)[number];

function pick<T>(arr: readonly T[], idx: number): T {
  return arr[idx % arr.length]!;
}

// Deterministic pseudo-random so reruns stay stable.
function rand(seed: number) {
  let state = seed | 0;
  return () => {
    state = (state * 1664525 + 1013904223) | 0;
    return ((state >>> 0) % 10_000) / 10_000;
  };
}

function tierFor(tbsa: number, inhal: boolean): string {
  if (tbsa >= 20 || inhal) return "A1";
  if (tbsa >= 10) return "A2";
  if (tbsa >= 5) return "B1";
  return "C1";
}

async function main() {
  console.log("[seed-mn-demo] upserting MN facilities, physicians, capacity, and historical cases");

  const hospitalRows = FACILITIES.map((f) => ({
    nird_id: f.nird_id,
    name: f.name,
    city: f.city,
    state: "MN",
    location: `SRID=4326;POINT(${f.lng} ${f.lat})`,
    beds_total: f.beds_total,
    beds_burn: f.beds_burn,
    verified_source: f.verified_source,
    metadata: {
      peds: f.peds,
      demo_source: "heatmap_hackathon_mn",
      ...(f.transfer_protocol ? { transfer_protocol: f.transfer_protocol } : {}),
    },
  }));

  const { error: hospErr } = await client
    .from("hospitals")
    .upsert(hospitalRows, { onConflict: "nird_id" });
  if (hospErr) {
    console.error("[seed-mn-demo] hospital upsert failed:", hospErr.message);
    process.exit(1);
  }

  const { data: reloadedHospitals, error: hospSelErr } = await client
    .from("hospitals")
    .select("id, nird_id")
    .in(
      "nird_id",
      FACILITIES.map((f) => f.nird_id),
    );
  if (hospSelErr || !reloadedHospitals) {
    console.error("[seed-mn-demo] hospital reload failed:", hospSelErr?.message);
    process.exit(1);
  }
  const idByNird = new Map(reloadedHospitals.map((r) => [r.nird_id as string, r.id as string]));

  // Tag the three burn centers with aba_verified_burn so downstream ranker
  // queries that filter by capability tag will pick them up.
  const burnCenterNirds = ["mn-hennepin-burn", "mn-regions-burn", "mn-miller-dwan"];
  const capRows = burnCenterNirds
    .map((n) => idByNird.get(n))
    .filter((id): id is string => !!id)
    .map((id) => ({
      hospital_id: id,
      capability_tag: "aba_verified_burn",
      verified_source: "demo",
      verified_at: new Date().toISOString(),
    }));
  const { error: capErr } = await client
    .from("hospital_capabilities")
    .upsert(capRows, { onConflict: "hospital_id,capability_tag" });
  if (capErr) console.warn("[seed-mn-demo] capability upsert warning:", capErr.message);

  // Refresh capacity_signals for the three burn centers so /live shows live
  // occupancy. 30-min TTL matches migration 0005.
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + 30 * 60_000).toISOString();
  const capacityRows = [
    { nird: "mn-hennepin-burn", beds: 4 },
    { nird: "mn-regions-burn", beds: 7 },
    { nird: "mn-miller-dwan", beds: 11 },
  ]
    .map((c) => {
      const hid = idByNird.get(c.nird);
      if (!hid) return null;
      return {
        hospital_id: hid,
        available: c.beds > 0 ? "available" : "full",
        confidence: 0.9,
        source: "manual",
        observed_at: nowIso,
        expires_at: expiresIso,
        beds_available: c.beds,
        raw_payload: { seeded_by: "seed-mn-demo" },
      };
    })
    .filter(Boolean) as Array<Record<string, unknown>>;
  // Capacity rows have no unique constraint; delete+insert for idempotency.
  await client.from("capacity_signals").delete().in(
    "hospital_id",
    capacityRows.map((r) => r.hospital_id) as string[],
  );
  const { error: signalErr } = await client.from("capacity_signals").insert(capacityRows);
  if (signalErr) console.warn("[seed-mn-demo] capacity signal insert warning:", signalErr.message);

  // Upsert physicians keyed by clerk_user_id.
  const physicianRows = PHYSICIANS.map((p) => {
    const home = FACILITIES.find((f) => f.nird_id === p.home_nird_id);
    if (!home) throw new Error(`missing home hospital for ${p.display_name}`);
    return {
      clerk_user_id: p.clerk_user_id,
      display_name: p.display_name,
      home_hospital_id: idByNird.get(p.home_nird_id) ?? null,
      location: `SRID=4326;POINT(${home.lng} ${home.lat})`,
      state: "MN",
      metadata: { seeded: true },
    };
  });
  const { error: docErr } = await client
    .from("physicians")
    .upsert(physicianRows, { onConflict: "clerk_user_id" });
  if (docErr) {
    console.error("[seed-mn-demo] physician upsert failed:", docErr.message);
    process.exit(1);
  }
  const { data: reloadedDocs } = await client
    .from("physicians")
    .select("id, clerk_user_id")
    .in(
      "clerk_user_id",
      PHYSICIANS.map((p) => p.clerk_user_id),
    );
  const docIdByClerk = new Map(
    (reloadedDocs ?? []).map((r) => [r.clerk_user_id as string, r.id as string]),
  );

  // Build 20 historical cases. Statuses distributed so the admin tab has
  // data in both the live map and the past-patients list.
  const STATUSES: Array<{ status: string; weight: number }> = [
    { status: "intake", weight: 2 },
    { status: "routed", weight: 6 },
    { status: "transferred", weight: 9 },
    { status: "closed", weight: 3 },
  ];
  const flattened: string[] = STATUSES.flatMap((s) => Array(s.weight).fill(s.status));
  const burnCenterIds = burnCenterNirds
    .map((n) => idByNird.get(n))
    .filter((id): id is string => !!id);

  const rng = rand(20260418);
  // Multi-mechanism demo presets: every 5th case carries one or two extra
  // mechanisms so the admin UI exercises the primary-plus-additional state.
  // Keyed by row index so reruns stay deterministic alongside `rand`.
  const EXTRA_MECHANISMS_BY_INDEX: Record<number, Mechanism[]> = {
    3: ["inhalation", "chemical"],
    8: ["electrical"],
    14: ["chemical", "contact"],
  };
  const caseRows = PATIENT_LOCATIONS.map(([lat, lng, town], i) => {
    const status = flattened[i % flattened.length]!;
    const phys = PHYSICIANS[i % PHYSICIANS.length]!;
    const mechanism = pick(MECHANISMS, i) as Mechanism;
    const rawExtras = EXTRA_MECHANISMS_BY_INDEX[i] ?? [];
    const additionalMechanisms = rawExtras.filter((m) => m !== mechanism);
    const tbsa = Math.round((5 + rng() * 30) * 10) / 10;
    const age = Math.max(1, Math.floor(2 + rng() * 78));
    // Auto-sync: if either the primary or any additional mechanism is
    // inhalation, flag the inhalation_injury boolean so downstream
    // briefings agree with the check constraint we added in 0016.
    const inhal =
      mechanism === "inhalation" ||
      additionalMechanisms.includes("inhalation") ||
      rng() < 0.25;
    const tier = tierFor(tbsa, inhal);
    const recommendedId = burnCenterIds[i % burnCenterIds.length];
    const confirmed = status === "routed" || status === "transferred" || status === "closed";
    const selectedId = confirmed ? recommendedId : null;
    const mode: "ground" | "air" = rng() < 0.4 ? "air" : "ground";
    const createdAt = new Date(Date.now() - (i * 6 + 2) * 3600_000);
    const confirmedAt = confirmed ? new Date(createdAt.getTime() + 9 * 60_000) : null;
    const transferredAt =
      status === "transferred" || status === "closed"
        ? new Date(createdAt.getTime() + 75 * 60_000)
        : null;

    return {
      id: `00000000-0000-4000-8000-${String(1000 + i).padStart(12, "0")}`,
      created_by: phys.clerk_user_id,
      physician_id: docIdByClerk.get(phys.clerk_user_id) ?? null,
      age_years: age,
      tbsa_percent: tbsa,
      mechanism,
      additional_mechanisms: additionalMechanisms,
      inhalation_injury: inhal,
      comorbidities: [],
      notes: `[demo] ${town} seed`,
      patient_location: `SRID=4326;POINT(${lng} ${lat})`,
      degradation_tier: tier,
      recommended_hospital_id: recommendedId,
      selected_hospital_id: selectedId,
      confirmed_transport_mode: confirmed ? mode : null,
      confirmed_at: confirmedAt?.toISOString() ?? null,
      transferred_at: transferredAt?.toISOString() ?? null,
      status,
      payload: { demo: true, town },
      created_at: createdAt.toISOString(),
      updated_at: createdAt.toISOString(),
    };
  });

  const { error: caseErr } = await client.from("cases").upsert(caseRows, { onConflict: "id" });
  if (caseErr) {
    console.error("[seed-mn-demo] case upsert failed:", caseErr.message);
    process.exit(1);
  }

  console.log(
    `[seed-mn-demo] done. hospitals=${hospitalRows.length} physicians=${physicianRows.length} cases=${caseRows.length} capacity=${capacityRows.length}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
