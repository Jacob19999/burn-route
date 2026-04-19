import { NextResponse } from "next/server";
import { resolveLocation } from "@triaggent/shared/geocode";

// Server-side proxy for the Address tab's "Get location" button. Wraps the
// shared resolveLocation (Census OneLine → Nominatim fallback). Census has no
// CORS headers, so calling it directly from the browser fails; this route
// keeps geocoding on the same code path as the Lambda /rank resolver.
export const runtime = "nodejs";

interface Body {
  address?: string;
  street?: string;
  city?: string;
  state?: string;
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const street = (body.street ?? "").trim();
  const city = (body.city ?? "").trim();
  const state = (body.state ?? "").trim().toUpperCase();
  const addrRaw = (body.address ?? "").trim();

  // Build the geocoder input:
  //  - full freeform address wins if provided
  //  - else street + city + state if we have a street
  //  - else just {city, state} (Nominatim handles this cleanly)
  let input: Parameters<typeof resolveLocation>[0] | null = null;
  if (addrRaw) {
    input = { address: addrRaw };
  } else if (street && (city || state)) {
    input = { address: [street, city, state].filter(Boolean).join(", ") };
  } else if (city && state.length === 2) {
    input = { city, state };
  }

  if (!input) {
    return NextResponse.json(
      { error: "need street or city+state" },
      { status: 400 },
    );
  }

  try {
    const resolved = await resolveLocation(input);
    if (!resolved) {
      return NextResponse.json(
        { error: "no match — check spelling or try postal code" },
        { status: 404 },
      );
    }
    return NextResponse.json(
      { lat: resolved.lat, lng: resolved.lng, source: resolved.source },
      { headers: { "cache-control": "private, max-age=60" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}
