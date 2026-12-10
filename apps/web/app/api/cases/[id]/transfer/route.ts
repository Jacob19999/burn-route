import { NextResponse } from "next/server";
import { supabaseService } from "@triaggent/shared";
import { hasSupabaseServiceConfig } from "@triaggent/capability-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Physician marks the patient as transferred to the destination. The admin
// Minnesota map filters out status='transferred' so the patient marker
// disappears from the live view and moves into the Past Patients panel.

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const caseId = params.id;
  if (!caseId) return NextResponse.json({ error: "missing case id" }, { status: 400 });
  if (!hasSupabaseServiceConfig()) {
    return NextResponse.json({
      ok: true,
      mode: "local_demo",
      case: {
        id: caseId,
        status: "transferred",
        transferred_at: new Date().toISOString(),
      },
    });
  }

  const db = supabaseService();
  const { data, error } = await db
    .from("cases")
    .update({
      status: "transferred",
      transferred_at: new Date().toISOString(),
    })
    .eq("id", caseId)
    .select("id, status, transferred_at")
    .single();
  if (error) {
    return NextResponse.json({ error: "transfer failed", message: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, case: data });
}
