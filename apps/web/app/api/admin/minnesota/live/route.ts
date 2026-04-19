import { NextResponse } from "next/server";
import { supabaseService } from "@triaggent/shared";
import type {
  LiveFacility,
  LivePatient,
  LivePhysician,
  LiveResponse,
} from "../../../../admin/minnesota/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Single-shot snapshot for the Minnesota admin tab. Three RPC calls in
// parallel, then shaped into the LiveResponse the client map consumes.
// Realtime deltas are layered on top client-side — this endpoint is the
// initial fetch + the polling fallback.

export async function GET() {
  const db = supabaseService();
  try {
    const [facRes, patRes, docRes] = await Promise.all([
      db.rpc("mn_live_facilities"),
      db.rpc("mn_live_patients"),
      db.rpc("mn_physicians"),
    ]);
    if (facRes.error) throw facRes.error;
    if (patRes.error) throw patRes.error;
    if (docRes.error) throw docRes.error;

    const facilities: LiveFacility[] = (facRes.data ?? []).map((r: any) => {
      const bedsTotal = r.beds_total == null ? null : Number(r.beds_total);
      const bedsAvailable = r.beds_available == null ? null : Number(r.beds_available);
      let occupancyPct: number | null = null;
      if (bedsTotal != null && bedsTotal > 0 && bedsAvailable != null) {
        occupancyPct = Math.max(0, Math.min(1, (bedsTotal - bedsAvailable) / bedsTotal));
      }
      return {
        hospitalId: r.hospital_id,
        name: r.name,
        city: r.city ?? null,
        lat: Number(r.lat),
        lng: Number(r.lng),
        state: r.state ?? null,
        verifiedSource: r.verified_source ?? null,
        bedsTotal,
        bedsBurn: r.beds_burn == null ? null : Number(r.beds_burn),
        bedsAvailable,
        occupancyPct,
        capacitySource: r.capacity_source ?? null,
        signalAt: r.signal_at ?? null,
        abaVerified: (r.verified_source ?? "").toLowerCase().includes("aba"),
      };
    });

    const activePatients: LivePatient[] = (patRes.data ?? []).map((r: any) => ({
      caseId: r.case_id,
      lat: Number(r.lat),
      lng: Number(r.lng),
      status: r.status,
      recommendedHospitalId: r.recommended_hospital_id ?? null,
      selectedHospitalId: r.selected_hospital_id ?? null,
      confirmedTransportMode: r.confirmed_transport_mode ?? null,
      physicianId: r.physician_id ?? null,
      tbsaPercent: r.tbsa_percent == null ? null : Number(r.tbsa_percent),
      mechanism: r.mechanism ?? null,
      additionalMechanisms: Array.isArray(r.additional_mechanisms)
        ? (r.additional_mechanisms as string[])
        : [],
      ageYears: r.age_years == null ? null : Number(r.age_years),
      createdAt: r.created_at,
    }));

    const physicians: LivePhysician[] = (docRes.data ?? []).map((r: any) => ({
      id: r.id,
      name: r.display_name,
      lat: Number(r.lat),
      lng: Number(r.lng),
      homeHospitalId: r.home_hospital_id ?? null,
      activeCount: Number(r.active_count ?? 0),
    }));

    const body: LiveResponse = { physicians, activePatients, facilities };
    return NextResponse.json(body);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "mn live fetch failed", message }, { status: 500 });
  }
}
