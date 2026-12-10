import type { CapabilityQuery, CandidateContext } from "@triaggent/routing-engine";
import type { CapabilityTag, LatLng } from "@triaggent/shared";

interface OfflineHospital {
  hospitalId: string;
  name: string;
  city: string;
  state: string;
  location: LatLng;
  capabilities: CapabilityTag[];
  bedsAvailable: number;
  capacityAvailable: "available" | "limited";
  transferProtocol?: {
    acceptsCriteria?: string;
    requiredFields?: string[];
    sourceUrl?: string;
  };
}

/**
 * Offline Minnesota & Upper Midwest hospital registry derived from the real MN
 * burn/trauma facilities in scripts/seed-mn-demo.ts. Used when Supabase env vars
 * are absent so local & Vercel challenge demos work reliably end-to-end.
 */
export const OFFLINE_MN_HOSPITALS: readonly OfflineHospital[] = [
  {
    hospitalId: "mn-hennepin-burn",
    name: "Hennepin Healthcare Burn Center",
    city: "Minneapolis",
    state: "MN",
    location: { lat: 44.97279, lng: -93.26265 },
    capabilities: [
      "aba_verified_burn",
      "pediatric_burn",
      "level_1_trauma",
      "pediatric_trauma_l1",
      "hems_landing_zone",
    ],
    bedsAvailable: 6,
    capacityAvailable: "available",
    transferProtocol: {
      acceptsCriteria:
        "Hennepin Burn Center (Level 1 Adult & Pediatric Trauma + ABA-Verified Burn) accepts adult and pediatric acute burn injuries and combined trauma-burn cases.",
      requiredFields: [
        "patient age and weight",
        "mechanism and time of injury",
        "estimated TBSA and depth",
        "airway / inhalation findings",
        "concomitant trauma / neuro status",
        "IV access and fluids given",
      ],
      sourceUrl: "https://www.hennepinhealthcare.org/specialty/burn-center/",
    },
  },
  {
    hospitalId: "mn-regions-burn",
    name: "Regions Hospital Burn Center",
    city: "Saint Paul",
    state: "MN",
    location: { lat: 44.95435, lng: -93.09535 },
    capabilities: [
      "aba_verified_burn",
      "pediatric_burn",
      "level_1_trauma",
      "hems_landing_zone",
    ],
    bedsAvailable: 5,
    capacityAvailable: "available",
    transferProtocol: {
      acceptsCriteria:
        "Regions accepts adult and pediatric burn patients per ABA burn-center referral criteria: partial-thickness burns greater than 10 percent TBSA, any full-thickness burn, burns involving face, hands, feet, genitalia, perineum, or major joints, electrical and chemical burns, inhalation injury, circumferential burns, and burn patients with concomitant trauma or pre-existing medical conditions complicating management.",
      requiredFields: [
        "patient age and weight",
        "mechanism and time of injury",
        "estimated total body surface area burned",
        "airway status and inhalation injury signs",
        "current vitals and GCS",
        "IV access and fluids initiated",
        "tetanus status",
        "analgesia given",
      ],
      sourceUrl:
        "https://www.healthpartners.com/care/hospitals/regions/specialties/burn-center/",
    },
  },
  {
    hospitalId: "mn-miller-dwan",
    name: "Miller-Dwan Burn Center at Essentia Health Duluth",
    city: "Duluth",
    state: "MN",
    location: { lat: 46.79299, lng: -92.09416 },
    capabilities: ["aba_verified_burn", "hems_landing_zone"],
    bedsAvailable: 4,
    capacityAvailable: "available",
    transferProtocol: {
      acceptsCriteria:
        "Miller-Dwan Burn Center serves adult burn injuries and chemical/cold injuries across northern Minnesota and Wisconsin; coordinate with Essentia St. Mary's for Level 1 trauma or pediatric ICU needs.",
      requiredFields: [
        "patient age and weight",
        "mechanism and decontamination status",
        "estimated TBSA",
        "airway status",
        "current vitals and IV fluids",
      ],
    },
  },
  {
    hospitalId: "mn-mayo-saintmarys",
    name: "Mayo Clinic Hospital, Saint Mary's Campus",
    city: "Rochester",
    state: "MN",
    location: { lat: 44.02157, lng: -92.48167 },
    capabilities: [
      "level_1_trauma",
      "pediatric_trauma_l1",
      "hems_landing_zone",
    ],
    bedsAvailable: 14,
    capacityAvailable: "available",
  },
  {
    hospitalId: "mn-essentia-stmarys",
    name: "Essentia Health St. Mary's Medical Center",
    city: "Duluth",
    state: "MN",
    location: { lat: 46.79291, lng: -92.09643 },
    capabilities: ["level_1_trauma", "pediatric_trauma_l2", "hems_landing_zone"],
    bedsAvailable: 10,
    capacityAvailable: "available",
  },
  {
    hospitalId: "mn-north-memorial",
    name: "North Memorial Health Hospital",
    city: "Robbinsdale",
    state: "MN",
    location: { lat: 45.01449, lng: -93.32191 },
    capabilities: ["level_1_trauma", "hems_landing_zone"],
    bedsAvailable: 9,
    capacityAvailable: "available",
  },
  {
    hospitalId: "mn-childrens-mpls",
    name: "Children's Hospital and Clinics of Minnesota",
    city: "Minneapolis",
    state: "MN",
    location: { lat: 44.95685, lng: -93.26247 },
    capabilities: ["pediatric_trauma_l1", "pediatric_burn", "hems_landing_zone"],
    bedsAvailable: 8,
    capacityAvailable: "available",
  },
  {
    hospitalId: "mn-umn-medical",
    name: "University of Minnesota Medical Center",
    city: "Minneapolis",
    state: "MN",
    location: { lat: 44.97254, lng: -93.23193 },
    capabilities: ["level_2_trauma", "hems_landing_zone"],
    bedsAvailable: 12,
    capacityAvailable: "available",
  },
  {
    hospitalId: "mn-centracare-stcloud",
    name: "CentraCare - St. Cloud Hospital",
    city: "Saint Cloud",
    state: "MN",
    location: { lat: 45.5752, lng: -94.17027 },
    capabilities: ["level_2_trauma", "hems_landing_zone"],
    bedsAvailable: 11,
    capacityAvailable: "available",
  },
  {
    hospitalId: "mn-mercy-coonrapids",
    name: "Mercy Hospital",
    city: "Coon Rapids",
    state: "MN",
    location: { lat: 45.18495, lng: -93.37133 },
    capabilities: ["level_2_trauma"],
    bedsAvailable: 9,
    capacityAvailable: "available",
  },
  {
    hospitalId: "mn-stlukes-duluth",
    name: "St. Luke's Hospital",
    city: "Duluth",
    state: "MN",
    location: { lat: 46.79639, lng: -92.08793 },
    capabilities: ["level_2_trauma"],
    bedsAvailable: 7,
    capacityAvailable: "limited",
  },
];

const HOSPITAL_BY_ID = new Map(OFFLINE_MN_HOSPITALS.map((h) => [h.hospitalId, h]));

const EARTH_RADIUS_MILES = 3958.8;

export function haversineMiles(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const q =
    s1 * s1 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * s2 * s2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(q)));
}

export function findOfflineWithinRadius(q: CapabilityQuery): CandidateContext[] {
  const required = new Set<CapabilityTag>(q.requiredTags);
  return OFFLINE_MN_HOSPITALS.map((h) => ({
    hospitalId: h.hospitalId,
    name: h.name,
    location: h.location,
    city: h.city,
    state: h.state,
    capabilities: [...h.capabilities],
    distanceMiles: haversineMiles(q.center, h.location),
  }))
    .filter((h) => {
      if (h.distanceMiles > q.radiusMiles) return false;
      if (required.size === 0) return true;
      const have = new Set(h.capabilities);
      for (const tag of required) {
        if (!have.has(tag)) return false;
      }
      return true;
    })
    .sort((a, b) => a.distanceMiles - b.distanceMiles);
}

export function getOfflineHospitalMetadata(hospitalId: string): {
  bedsAvailable: number;
  capacityAvailable: string;
  transferProtocol?: OfflineHospital["transferProtocol"];
} | null {
  const h = HOSPITAL_BY_ID.get(hospitalId);
  if (!h) return null;
  return {
    bedsAvailable: h.bedsAvailable,
    capacityAvailable: h.capacityAvailable,
    transferProtocol: h.transferProtocol,
  };
}
