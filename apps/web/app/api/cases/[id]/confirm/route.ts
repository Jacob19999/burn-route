import { NextResponse } from "next/server";
import { supabaseService } from "@triaggent/shared";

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
  const db = supabaseService();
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
    .single();
  if (error) {
    return NextResponse.json({ error: "confirm failed", message: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, case: data });
}
