import { NextResponse } from "next/server";

// Server-side proxy for the Census geographies/coordinates reverse lookup.
// The public endpoint does not send CORS headers, so calling it from the
// browser (e.g. the intake form's "use my location" button) fails.
export const runtime = "nodejs";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const lat = Number(searchParams.get("lat"));
  const lng = Number(searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json({ error: "lat,lng required" }, { status: 400 });
  }

  // NOTE: layers=all is required — without it the Current_Current vintage
  // omits the "2020 Census ZIP Code Tabulation Areas" layer and we get
  // back a response with zip=null for valid US coordinates.
  const url =
    `https://geocoding.geo.census.gov/geocoder/geographies/coordinates` +
    `?x=${lng}&y=${lat}&benchmark=Public_AR_Current&vintage=Current_Current&layers=all&format=json`;

  try {
    const r = await fetch(url, {
      headers: { "user-agent": "triaggent-intake/1.0" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!r.ok) {
      return NextResponse.json({ error: `census HTTP ${r.status}` }, { status: 502 });
    }
    const j = (await r.json()) as {
      result?: {
        geographies?: {
          "2020 Census ZIP Code Tabulation Areas"?: Array<{ GEOID: string }>;
        };
      };
    };
    const zip =
      j.result?.geographies?.["2020 Census ZIP Code Tabulation Areas"]?.[0]
        ?.GEOID ?? null;
    return NextResponse.json({ zip, lat, lng }, {
      headers: { "cache-control": "private, max-age=60" },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}
