// NOAA METAR weather gating per Triaggent.md L546.
// Source: aviationweather.gov public API. Keyless.
//
// HEMS VFR minimums (FAR Part 135.609 / Air Ambulance NVG OpSpec): the two
// broadly-used cut-offs we apply here are ceiling ≥ 500 ft AGL and visibility
// ≥ 1 statute mile (daytime rotor-craft VFR). Real ops use more nuanced
// day/night + pilot IFR-certified tables; this is the safe conservative
// filter for the routing engine's "is air even possible?" gate.

const DEFAULT_BASE = "https://aviationweather.gov/api/data/metar";

export interface MetarSnapshot {
  station: string | null;
  observedAt: string | null;
  ceilingFt: number | null;     // ft AGL
  visibilityMi: number | null;  // statute miles
  windKnots: number | null;
  rawText: string | null;
}

interface AwcMetar {
  icaoId?: string;
  reportTime?: string;
  visib?: number | string;      // statute miles
  wspd?: number;                // knots
  clouds?: Array<{ cover?: string; base?: number }>;
  rawOb?: string;
}

function parseCeiling(clouds: AwcMetar["clouds"] | undefined): number | null {
  if (!clouds || !clouds.length) return null;
  // Ceiling = lowest broken/overcast layer base (in ft AGL).
  const blocking = clouds.filter((c) => c.cover === "BKN" || c.cover === "OVC" || c.cover === "VV");
  if (!blocking.length) return null;
  const lowest = blocking.reduce(
    (acc, c) => (c.base && c.base < (acc ?? Infinity) ? c.base : acc),
    null as number | null,
  );
  return lowest;
}

function parseVis(v: number | string | undefined): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "number") return v;
  const m = v.match(/[-+]?\d*\.?\d+/);
  return m ? Number(m[0]) : null;
}

export async function nearestMetar(
  lat: number,
  lng: number,
  { radiusNm = 30, baseUrl = process.env.NOAA_METAR_BASE ?? DEFAULT_BASE }: { radiusNm?: number; baseUrl?: string } = {},
): Promise<MetarSnapshot | null> {
  // Bounding box ±(radiusNm / 60) degrees is close enough for a coarse filter.
  const delta = radiusNm / 60;
  const bbox = `${(lat - delta).toFixed(3)},${(lng - delta).toFixed(3)},${(lat + delta).toFixed(3)},${(lng + delta).toFixed(3)}`;
  const url = `${baseUrl}?bbox=${bbox}&format=json&taf=false&hours=2`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const list = (await res.json()) as AwcMetar[];
  if (!list.length) return null;
  // Pick the most recent.
  const latest = list.sort((a, b) => (b.reportTime ?? "").localeCompare(a.reportTime ?? ""))[0]!;
  return {
    station: latest.icaoId ?? null,
    observedAt: latest.reportTime ?? null,
    ceilingFt: parseCeiling(latest.clouds),
    visibilityMi: parseVis(latest.visib),
    windKnots: latest.wspd ?? null,
    rawText: latest.rawOb ?? null,
  };
}

export function meetsHemsMinimums(m: MetarSnapshot | null): boolean {
  if (!m) return true;  // absence of data is not proof of weather — don't gate on unknown
  if (m.ceilingFt !== null && m.ceilingFt < 500) return false;
  if (m.visibilityMi !== null && m.visibilityMi < 1) return false;
  return true;
}
