import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { CaseInputSchema, supabaseService, resolveLocation } from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack } from "@triaggent/criteria-pack-burn";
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
  const resolved = await resolveLocation(parsed.data.patientLocation);
  if (!resolved) {
    return NextResponse.json({ error: "could not resolve patient location", input: parsed.data.patientLocation }, { status: 422 });
  }
  try {
    const recommendation = await engine.rank({
      ...parsed.data,
      patientLocation: { lat: resolved.lat, lng: resolved.lng },
      caseId: randomUUID(),
    });

    // Enrich with fresh capacity_signals (cache-only; full cascade runs in capacity-worker)
    const ids = recommendation.candidates.map((c) => c.hospitalId);
    let caps = new Map<string, { available: string; confidence: number }>();
    if (ids.length) {
      const { data } = await supabaseService()
        .from("capacity_signals")
        .select("hospital_id, available, confidence, expires_at, observed_at")
        .in("hospital_id", ids)
        .gt("expires_at", new Date().toISOString())
        .order("observed_at", { ascending: false });
      for (const row of data ?? []) {
        const id = row.hospital_id as string;
        if (!caps.has(id)) caps.set(id, { available: row.available as string, confidence: Number(row.confidence ?? 0) });
      }
    }
    const enriched = recommendation.candidates.map((c) => {
      const hit = caps.get(c.hospitalId);
      return { ...c, capacityConfidence: hit?.confidence ?? 0, capacityAvailable: hit?.available ?? "unknown", callToConfirm: !hit };
    });
    // Physician identity (audit trail per Triaggent.md L569). Null in demo mode.
    let physicianId: string | null = null;
    try {
      const { userId } = await auth();
      physicianId = userId;
    } catch { /* Clerk not configured — run as single-session */ }
    return NextResponse.json({ ...recommendation, candidates: enriched, patientLocation: { lat: resolved.lat, lng: resolved.lng, source: resolved.source }, physicianId });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "rank pipeline failed", message }, { status: 500 });
  }
}
