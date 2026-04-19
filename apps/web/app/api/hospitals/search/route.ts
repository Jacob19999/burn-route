import { NextResponse } from "next/server";
import { supabaseService } from "@triaggent/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lightweight hospital search for intake autocomplete. Intended for the
// "Transferring facility" field in the MN transfer packet — we want the
// clinician to type a few characters of the sending ED's name (or city)
// and get back id, display name, city/state, and phone so the contact
// row can auto-populate.
//
// Not for routing / ranking — that flow goes through /api/rank which
// uses the capability registry and capacity signals.

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 25;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const state = (url.searchParams.get("state") ?? "").trim().toUpperCase();
  const limitParam = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Math.min(Math.max(1, Number.isFinite(limitParam) ? limitParam : DEFAULT_LIMIT), MAX_LIMIT);

  if (q.length < 2) {
    return NextResponse.json({ results: [] });
  }

  const db = supabaseService();
  let query = db
    .from("hospitals")
    .select("id, name, city, state, phone")
    .limit(limit);

  // ilike is supported by Postgres's pg_trgm index (hospitals_name_trgm)
  // for prefix/contains searches; combine name OR city so a clinician can
  // type either "St. Luke's" or "Duluth" and get the ED.
  const safe = q.replace(/[%_]/g, (c) => `\\${c}`);
  query = query.or(`name.ilike.%${safe}%,city.ilike.%${safe}%`);

  if (state) {
    query = query.eq("state", state);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: "search_failed", message: error.message },
      { status: 500 },
    );
  }

  return NextResponse.json({
    results: (data ?? []).map((h) => ({
      id: h.id,
      name: h.name,
      city: h.city ?? null,
      state: h.state ?? null,
      phone: h.phone ?? null,
    })),
  });
}
