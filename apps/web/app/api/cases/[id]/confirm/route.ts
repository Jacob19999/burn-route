import { NextResponse } from "next/server";
import { supabaseService } from "@triaggent/shared";
import { hasSupabaseServiceConfig } from "@triaggent/capability-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Physician-side "Confirm this plan" action from the intake Results panel.
// Writes the physician-chosen hospital + transport mode onto the case and
// moves status to 'routed' (no-op if already there). recommended_hospital_id
// is left intact so the audit trail of the ranker's top pick is preserved.

interface Body {
  selectedHospitalId?: string;
  transportMode?: "ground" | "air";
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const caseId = params.id;
  if (!caseId) return NextResponse.json({ error: "missing case id" }, { status: 400 });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (!body.selectedHospitalId) {
    return NextResponse.json({ error: "selectedHospitalId required" }, { status: 422 });
  }
  if (body.transportMode !== "ground" && body.transportMode !== "air") {
    return NextResponse.json({ error: "transportMode must be ground|air" }, { status: 422 });
  }
  if (!hasSupabaseServiceConfig()) {
    return NextResponse.json({
      ok: true,
      mode: "local_demo",
      case: {
        id: caseId,
        status: "routed",
        selected_hospital_id: body.selectedHospitalId,
        confirmed_transport_mode: body.transportMode,
        confirmed_at: new Date().toISOString(),
      },
    });
  }

  const db = supabaseService();
  // maybeSingle() so a zero-row update returns {data: null, error: null}
  // instead of the cryptic PGRST116 "multiple (or no) rows returned" that
  // .single() throws — lets us surface a proper 404 for the common case
  // where /rank's fire-and-forget cases upsert failed silently before
  // the physician clicked Confirm.
  const { data, error } = await db
    .from("cases")
    .update({
      selected_hospital_id: body.selectedHospitalId,
      confirmed_transport_mode: body.transportMode,
      confirmed_at: new Date().toISOString(),
      status: "routed",
    })
    .eq("id", caseId)
    .select("id, status, selected_hospital_id, confirmed_transport_mode, confirmed_at")
    .maybeSingle();
  if (error) {
    console.error("[confirm] supabase update failed", { caseId, selectedHospitalId: body.selectedHospitalId, error });
    return NextResponse.json(
      { error: "confirm failed", message: error.message, details: error.details ?? null, hint: error.hint ?? null, code: error.code ?? null },
      { status: 500 },
    );
  }
  if (!data) {
    console.warn("[confirm] case row not found — /rank upsert likely failed silently", { caseId });
    return NextResponse.json(
      { error: "case not found", message: `No cases row exists for id ${caseId}. The /rank handler may have failed to persist it.`, caseId },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true, case: data });
}
