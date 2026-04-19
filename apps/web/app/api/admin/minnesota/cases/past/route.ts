import { NextResponse } from "next/server";
import { supabaseService } from "@triaggent/shared";
import type { PastCase } from "../../../../../admin/minnesota/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const limitRaw = Number(searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.floor(limitRaw))) : 100;
  const db = supabaseService();
  try {
    const { data, error } = await db.rpc("mn_past_cases", { p_limit: limit });
    if (error) throw error;
    const rows: PastCase[] = (data ?? []).map((r: any) => ({
      caseId: r.case_id,
      status: r.status,
      createdAt: r.created_at,
      confirmedAt: r.confirmed_at,
      transferredAt: r.transferred_at,
      tbsaPercent: r.tbsa_percent == null ? null : Number(r.tbsa_percent),
      mechanism: r.mechanism ?? null,
      additionalMechanisms: Array.isArray(r.additional_mechanisms)
        ? (r.additional_mechanisms as string[])
        : [],
      ageYears: r.age_years == null ? null : Number(r.age_years),
      tier: r.tier ?? null,
      physicianName: r.physician_name ?? null,
      selectedHospitalName: r.selected_hospital_name ?? null,
      selectedHospitalId: r.selected_hospital_id ?? null,
      confirmedTransportMode: r.confirmed_transport_mode ?? null,
    }));
    return NextResponse.json({ cases: rows });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "mn past cases failed", message }, { status: 500 });
  }
}
