import type { LatLng } from "@triaggent/shared";
import { haversineNm } from "./air.js";

// Per Triaggent.md L546: "hardcode HEMS service coverage polygons for demo states".
// For hackathon scope we use radius-around-base approximations rather than true
// polygons — much simpler, good enough for the MD demo states. Each base's
// effective range is ~150 nm one-way (takeoff → patient → hospital within the
// fuel envelope of light twin HEMS airframes with reserve).
//
// Bases drawn from public service-area maps: REACH, Life Flight Network,
// MedCenter Air, Mercy Flight, Boston MedFlight, AirMed, Native American Air
// Ambulance, etc. Not authoritative — demo stand-in.

const HEMS_RADIUS_NM = 150;

export interface HemsBase {
  id: string;
  name: string;
  operator: string;
  state: string;
  location: LatLng;
  radiusNm: number;
}

export const HEMS_BASES: HemsBase[] = [
  // Demo-state coverage per MD L575-578
  { id: "mt-bil", name: "Billings", operator: "HELP Flight", state: "MT", location: { lat: 45.8, lng: -108.5 }, radiusNm: HEMS_RADIUS_NM },
  { id: "mt-msl", name: "Missoula", operator: "Life Flight Network", state: "MT", location: { lat: 46.87, lng: -113.99 }, radiusNm: HEMS_RADIUS_NM },
  { id: "mt-bzn", name: "Bozeman", operator: "HELP Flight", state: "MT", location: { lat: 45.68, lng: -111.04 }, radiusNm: HEMS_RADIUS_NM },
  { id: "ms-jan", name: "Jackson", operator: "AirCare", state: "MS", location: { lat: 32.33, lng: -90.17 }, radiusNm: HEMS_RADIUS_NM },
  { id: "me-pwm", name: "Portland", operator: "LifeFlight of Maine", state: "ME", location: { lat: 43.65, lng: -70.28 }, radiusNm: HEMS_RADIUS_NM },
  { id: "me-bgr", name: "Bangor", operator: "LifeFlight of Maine", state: "ME", location: { lat: 44.80, lng: -68.77 }, radiusNm: HEMS_RADIUS_NM },
  // Broader US coverage for the other seeded demo states
  { id: "ca-sac", name: "Sacramento", operator: "REACH", state: "CA", location: { lat: 38.55, lng: -121.45 }, radiusNm: HEMS_RADIUS_NM },
  { id: "ca-lax", name: "Los Angeles", operator: "Mercy Air", state: "CA", location: { lat: 34.05, lng: -118.24 }, radiusNm: HEMS_RADIUS_NM },
  { id: "ca-sd", name: "San Diego", operator: "Mercy Air", state: "CA", location: { lat: 32.72, lng: -117.16 }, radiusNm: HEMS_RADIUS_NM },
  { id: "ny-nyc", name: "New York City", operator: "NYC Med Evac", state: "NY", location: { lat: 40.77, lng: -73.97 }, radiusNm: HEMS_RADIUS_NM },
  { id: "ny-syr", name: "Syracuse", operator: "Mercy Flight Central", state: "NY", location: { lat: 43.04, lng: -76.14 }, radiusNm: HEMS_RADIUS_NM },
  { id: "tx-dal", name: "Dallas", operator: "CareFlite", state: "TX", location: { lat: 32.81, lng: -96.84 }, radiusNm: HEMS_RADIUS_NM },
  { id: "tx-hou", name: "Houston", operator: "Memorial Hermann Life Flight", state: "TX", location: { lat: 29.71, lng: -95.40 }, radiusNm: HEMS_RADIUS_NM },
  { id: "ut-slc", name: "Salt Lake City", operator: "AirMed Intl", state: "UT", location: { lat: 40.77, lng: -111.83 }, radiusNm: HEMS_RADIUS_NM },
  { id: "wa-sea", name: "Seattle", operator: "Airlift NW", state: "WA", location: { lat: 47.61, lng: -122.32 }, radiusNm: HEMS_RADIUS_NM },
  { id: "ma-bos", name: "Boston", operator: "Boston MedFlight", state: "MA", location: { lat: 42.36, lng: -71.06 }, radiusNm: HEMS_RADIUS_NM },
  { id: "la-nola", name: "New Orleans", operator: "Acadian Air Med", state: "LA", location: { lat: 29.96, lng: -90.08 }, radiusNm: HEMS_RADIUS_NM },
  { id: "al-mob", name: "Mobile", operator: "LifeSaver", state: "AL", location: { lat: 30.69, lng: -88.10 }, radiusNm: HEMS_RADIUS_NM },
  // Upper Midwest — fills coverage gap for WI/MI/IL/MN/IN/OH where Great
  // Lakes island ZIPs (e.g. 54246 Washington Island, 49950 Isle Royale)
  // would otherwise be coverage-gated and silently routed by road/ferry.
  { id: "wi-grb", name: "Green Bay", operator: "Eagle III (Aurora BayCare)", state: "WI", location: { lat: 44.51, lng: -88.02 }, radiusNm: HEMS_RADIUS_NM },
  { id: "wi-mke", name: "Milwaukee", operator: "Flight For Life", state: "WI", location: { lat: 43.04, lng: -87.91 }, radiusNm: HEMS_RADIUS_NM },
  { id: "wi-msn", name: "Madison", operator: "UW Med Flight", state: "WI", location: { lat: 43.07, lng: -89.40 }, radiusNm: HEMS_RADIUS_NM },
  { id: "wi-mfi", name: "Marshfield", operator: "Spirit Medical Transportation", state: "WI", location: { lat: 44.67, lng: -90.17 }, radiusNm: HEMS_RADIUS_NM },
  { id: "mi-mqt", name: "Marquette", operator: "UP Health System", state: "MI", location: { lat: 46.54, lng: -87.39 }, radiusNm: HEMS_RADIUS_NM },
  { id: "mi-grr", name: "Grand Rapids", operator: "Aero Med (Spectrum)", state: "MI", location: { lat: 42.97, lng: -85.67 }, radiusNm: HEMS_RADIUS_NM },
  { id: "mi-dtw", name: "Detroit", operator: "Survival Flight (U-M)", state: "MI", location: { lat: 42.33, lng: -83.05 }, radiusNm: HEMS_RADIUS_NM },
  { id: "mn-msp", name: "Minneapolis", operator: "Life Link III", state: "MN", location: { lat: 44.98, lng: -93.27 }, radiusNm: HEMS_RADIUS_NM },
  { id: "il-chi", name: "Chicago", operator: "UChicago Aeromedical", state: "IL", location: { lat: 41.79, lng: -87.60 }, radiusNm: HEMS_RADIUS_NM },
  { id: "in-ind", name: "Indianapolis", operator: "Lifeline (IU Health)", state: "IN", location: { lat: 39.77, lng: -86.16 }, radiusNm: HEMS_RADIUS_NM },
  { id: "oh-cle", name: "Cleveland", operator: "Metro Life Flight", state: "OH", location: { lat: 41.50, lng: -81.68 }, radiusNm: HEMS_RADIUS_NM },
  { id: "oh-cvg", name: "Cincinnati", operator: "Air Care (UC)", state: "OH", location: { lat: 39.14, lng: -84.51 }, radiusNm: HEMS_RADIUS_NM },
];

/**
 * Returns the nearest HEMS base whose coverage radius includes the scene.
 * Null if no base can reach.
 */
export function coveringBase(scene: LatLng): HemsBase | null {
  let best: { base: HemsBase; distanceNm: number } | null = null;
  for (const base of HEMS_BASES) {
    const d = haversineNm(scene, base.location);
    if (d <= base.radiusNm && (!best || d < best.distanceNm)) {
      best = { base, distanceNm: d };
    }
  }
  return best?.base ?? null;
}
