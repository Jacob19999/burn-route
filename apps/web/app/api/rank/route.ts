import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { CaseInputSchema, supabaseService, resolveLocation, splitZipEntry } from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack, classifyAbaCriteria } from "@triaggent/criteria-pack-burn";
import { supabaseCapabilityRegistry } from "@triaggent/capability-registry";
import { dualModeTransport } from "@triaggent/transport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Mirror of services/api/src/handlers/rank.ts — same engine, same packages.
// Lives here so the intake form can call it during dev without the AWS deploy.
// Production path swaps this out for api.triaggent.com once Cloudflare + Lambda are up.
const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
  transport: dualModeTransport(),
});

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const parsed = CaseInputSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation failed", details: parsed.error.flatten() }, { status: 422 });
  }

  const loc = parsed.data.patientLocation;
  if ("zip" in loc && !("lat" in loc)) {
    const split = splitZipEntry(loc.zip);
    if (split) {
      return NextResponse.json({
        error: "ambiguous ZIP — disambiguation required",
        needsDisambiguation: true,
        zip: loc.zip,
        splitZip: split,
      }, { status: 422 });
    }
  }

  const resolved = await resolveLocation(parsed.data.patientLocation);
  if (!resolved) {
    return NextResponse.json({ error: "could not resolve patient location", input: parsed.data.patientLocation }, { status: 422 });
  }
  try {
    const ranked = await engine.rank({
      ...parsed.data,
      patientLocation: { lat: resolved.lat, lng: resolved.lng },
      caseId: randomUUID(),
    });
    // Attach ABA-criteria verdict so the UI, voice briefing, and transfer
    // PDF can distinguish mandated transfers from courtesy rankings.
    const recommendation = {
      ...ranked,
      abaCriteria: classifyAbaCriteria(parsed.data),
    };

    // Enrich with fresh capacity_signals + bed-sufficiency for the cohort size.
    const ids = recommendation.candidates.map((c) => c.hospitalId);
    const patientCount = parsed.data.patientCount;
    type CapSource = "cache" | "tinyfish" | "retell" | "manual" | "stale";
    let caps = new Map<
      string,
      { available: string; confidence: number; bedsAvailable: number | null; source: CapSource }
    >();
    if (ids.length) {
      const { data } = await supabaseService()
        .from("capacity_signals")
        .select("hospital_id, available, confidence, beds_available, source, expires_at, observed_at")
        .in("hospital_id", ids)
        .gt("expires_at", new Date().toISOString())
        .order("observed_at", { ascending: false });
      for (const row of data ?? []) {
        const id = row.hospital_id as string;
        if (!caps.has(id)) caps.set(id, {
          available: row.available as string,
          confidence: Number(row.confidence ?? 0),
          bedsAvailable: row.beds_available == null ? null : Number(row.beds_available),
          source: ((row.source as string) ?? "cache") as CapSource,
        });
      }
    }
    const enriched = recommendation.candidates.map((c) => {
      const hit = caps.get(c.hospitalId);
      const beds = hit?.bedsAvailable ?? null;
      const bedsSufficient = beds == null ? null : beds >= patientCount;
      return {
        ...c,
        capacityConfidence: hit?.confidence ?? 0,
        capacityAvailable: hit?.available ?? "unknown",
        bedsAvailable: beds,
        bedsSufficient,
        callToConfirm: !hit || bedsSufficient === false,
        // Spec §3.3 "Capacity source" — "State dashboard API", "TinyFish
        // scrape", "Retell call-back", "Cache" etc. Surfaced raw here; the
        // UI maps to a human label.
        capacitySource: hit?.source ?? "unknown",
      };
    });
    const top3Beds = enriched.slice(0, 3).reduce((sum, c) => sum + (c.bedsAvailable ?? 0), 0);
    const cohortFitsTop1 = enriched[0]?.bedsSufficient === true;
    // Physician identity: Clerk userId when provisioned (MD L568); null in demo mode.
    let physicianId: string | null = null;
    if (process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
      try {
        const { auth } = await import("@clerk/nextjs/server");
        const a = await auth();
        physicianId = a.userId;
      } catch { /* Clerk hiccup — run as single-session */ }
    }

    // Persist case row + audit_log entry per MD L226 + Vanta posture (every
    // recommendation served). Fire-and-forget so DB hiccups don't block the
    // emergency response.
    const caseId = recommendation.caseId;
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    const userAgent = req.headers.get("user-agent") ?? null;
    (async () => {
      const db = supabaseService();
      const { error: caseErr } = await db.from("cases").upsert({
        id: caseId,
        created_by: physicianId,
        age_years: parsed.data.ageYears,
        weight_kg: parsed.data.weightKg ?? null,
        tbsa_percent: parsed.data.tbsaPercent,
        mechanism: parsed.data.mechanism,
        additional_mechanisms: parsed.data.additionalMechanisms,
        inhalation_injury: parsed.data.inhalationInjury,
        comorbidities: parsed.data.comorbidities,
        notes: parsed.data.notes ?? null,
        patient_location: `SRID=4326;POINT(${resolved.lng} ${resolved.lat})`,
        degradation_tier: recommendation.tier,
        recommended_hospital_id: recommendation.candidates[0]?.hospitalId ?? null,
        status: "routed",
      });
      if (caseErr) {
        // Without this log, a failed upsert here causes /api/cases/[id]/confirm
        // to later 404 with no indication of why the row is missing.
        console.error("[rank] cases upsert failed", { caseId, error: caseErr });
      }
      await db.from("audit_log").insert({
        case_id: caseId,
        actor: physicianId ? `clerk:${physicianId}` : "system:rank_handler",
        action: "rank_served",
        payload: {
          tier: recommendation.tier,
          candidates: recommendation.candidates.map((c) => ({
            hospital_id: c.hospitalId,
            transport_minutes: c.transportMinutes,
            transport_mode: c.transportMode,
          })),
          comorbidities: parsed.data.comorbidities,
        },
        ip_address: ip,
        user_agent: userAgent,
      });
    })().catch(() => {});

    return NextResponse.json({
      ...recommendation,
      candidates: enriched,
      patientLocation: { lat: resolved.lat, lng: resolved.lng, source: resolved.source },
      patientCount,
      cohortSummary: { patientCount, cohortFitsTop1, top3CombinedBeds: top3Beds },
      physicianId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "rank pipeline failed", message }, { status: 500 });
  }
}
