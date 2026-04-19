import { z } from "zod";
import zipCentroids from "./zip-centroids.json" with { type: "json" };
import splitZipsData from "./split-zips.json" with { type: "json" };

// Resolves EMT-friendly location input to {lat,lng}. Hospitals carry lat/lng
// from import time; this translates runtime patient input so PostGIS can do
// radius math. ZIP centroids (33k) ship inside the Lambda bundle so the
// common path is zero-network.

const CENSUS_ONELINE = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const centroids = zipCentroids as unknown as Record<string, [number, number]>;

export interface SplitZipOption {
  id: string;
  label: string;
  lat: number;
  lng: number;
}
export interface SplitZipEntry {
  label: string;
  note?: string;
  options: SplitZipOption[];
}
const splitZips = splitZipsData as unknown as Record<string, SplitZipEntry>;

function cleanZip(zip: string): string {
  return zip.replace(/\D/g, "").slice(0, 5).padStart(5, "0");
}

// Returns the disambiguation entry for ZIPs that straddle water (island +
// mainland sharing one ZIP). Centroid geocoding silently collapses these to
// a single point, which would route an island patient via road — so intake
// must force a choice. Returns null for normal ZIPs.
export function splitZipEntry(zip: string): SplitZipEntry | null {
  return splitZips[cleanZip(zip)] ?? null;
}

export const LatLngInputSchema = z.object({ lat: z.number(), lng: z.number() });
export const ZipInputSchema = z.object({ zip: z.string().min(3) });
export const CityStateInputSchema = z.object({ city: z.string().min(1), state: z.string().length(2) });
export const AddressInputSchema = z.object({ address: z.string().min(3) });

export const LocationInputSchema = z.union([
  LatLngInputSchema,
  ZipInputSchema,
  CityStateInputSchema,
  AddressInputSchema,
]);

export type LocationInput = z.infer<typeof LocationInputSchema>;

export interface ResolvedLocation {
  lat: number;
  lng: number;
  source: "latlng" | "zip_centroid" | "census_oneline" | "nominatim";
  rawInput: LocationInput;
}

export function resolveZip(zip: string): ResolvedLocation | null {
  const clean = cleanZip(zip);
  const hit = centroids[clean];
  if (!hit) return null;
  return { lat: hit[0], lng: hit[1], source: "zip_centroid", rawInput: { zip: clean } };
}

async function resolveCensusOneLine(address: string): Promise<{ lat: number; lng: number } | null> {
  const url = `${CENSUS_ONELINE}?address=${encodeURIComponent(address)}&benchmark=Public_AR_Current&format=json`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = (await res.json()) as { result?: { addressMatches?: Array<{ coordinates: { x: number; y: number } }> } };
  const match = data.result?.addressMatches?.[0];
  if (!match) return null;
  return { lat: match.coordinates.y, lng: match.coordinates.x };
}

// Nominatim (OSM) as fallback for city-level lookups that Census refuses.
// Census wants a full street address; Nominatim handles "City, ST" cleanly.
// 1 req/sec courtesy limit per their usage policy — fine for intake volume.
async function resolveNominatim(q: string): Promise<{ lat: number; lng: number } | null> {
  const url = `${NOMINATIM}?q=${encodeURIComponent(q)}&format=json&limit=1&countrycodes=us`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Triaggent/0.4 (triage intake geocoding)" },
  });
  if (!res.ok) return null;
  const arr = (await res.json()) as Array<{ lat: string; lon: string }>;
  const first = arr[0];
  if (!first) return null;
  const lat = parseFloat(first.lat);
  const lng = parseFloat(first.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

export async function resolveLocation(input: LocationInput): Promise<ResolvedLocation | null> {
  if ("lat" in input && "lng" in input) {
    return { lat: input.lat, lng: input.lng, source: "latlng", rawInput: input };
  }
  if ("zip" in input) {
    return resolveZip(input.zip);
  }
  if ("address" in input) {
    const c = await resolveCensusOneLine(input.address);
    if (c) return { ...c, source: "census_oneline", rawInput: input };
    const n = await resolveNominatim(`${input.address}, USA`);
    return n ? { ...n, source: "nominatim", rawInput: input } : null;
  }
  if ("city" in input && "state" in input) {
    // Nominatim handles "City, ST" directly; skip Census which needs street.
    const q = `${input.city}, ${input.state}, USA`;
    const n = await resolveNominatim(q);
    return n ? { ...n, source: "nominatim", rawInput: input } : null;
  }
  return null;
}
