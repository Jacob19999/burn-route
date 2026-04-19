import { NextResponse } from "next/server";
import { supabaseService } from "@triaggent/shared";
import type { PastCaseDetail } from "../../../../../admin/minnesota/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const id = params.id;
  if (!id) return NextResponse.json({ error: "missing case id" }, { status: 400 });
  const db = supabaseService();
  try {
    const { data, error } = await db.rpc("mn_past_case_detail", { p_case_id: id });
    if (error) throw error;
    const row = (data ?? [])[0];
    if (!row) return NextResponse.json({ error: "case not found" }, { status: 404 });
    const detail: PastCaseDetail = {
      caseId: row.case_id,
      status: row.status,
      createdAt: row.created_at,
      confirmedAt: row.confirmed_at,
      transferredAt: row.transferred_at,
      tbsaPercent: row.tbsa_percent == null ? null : Number(row.tbsa_percent),
      mechanism: row.mechanism ?? null,
      additionalMechanisms: Array.isArray(row.additional_mechanisms)
        ? (row.additional_mechanisms as string[])
        : [],
      ageYears: row.age_years == null ? null : Number(row.age_years),
      tier: row.tier ?? null,
      physicianName: row.physician_name ?? null,
      selectedHospitalId: row.selected_hospital_id ?? null,
      selectedHospitalName: row.selected_hospital_name ?? null,
      confirmedTransportMode: row.confirmed_transport_mode ?? null,
      patient:
        row.patient_lat != null && row.patient_lng != null
          ? { lat: Number(row.patient_lat), lng: Number(row.patient_lng) }
          : null,
      selectedHospital:
        row.selected_hospital_lat != null && row.selected_hospital_lng != null && row.selected_hospital_name
          ? {
              lat: Number(row.selected_hospital_lat),
              lng: Number(row.selected_hospital_lng),
              name: row.selected_hospital_name,
            }
          : null,
      recommendedHospitalName: row.recommended_hospital_name ?? null,
    };
    return NextResponse.json(detail);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "mn case detail failed", message }, { status: 500 });
  }
}
