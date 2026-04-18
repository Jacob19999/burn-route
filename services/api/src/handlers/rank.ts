import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { CaseInputSchema, supabaseService, resolveLocation } from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack } from "@triaggent/criteria-pack-burn";
import { supabaseCapabilityRegistry, edgeCacheProvider } from "@triaggent/capability-registry";
import { dualModeTransport } from "@triaggent/transport";
import { ok, bad } from "../lib/response.js";

const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
  transport: dualModeTransport(),
  edgeCache: edgeCacheProvider(),
});

// Cache-only capacity lookup per MD L554. The full cascade (TinyFish + Retell)
// runs in services/capacity-worker; rank() only reads fresh signals so it stays
// fast (<5s p95 target).
async function lookupCapacitySignals(hospitalIds: string[]): Promise<Map<string, { available: string; confidence: number }>> {
  if (hospitalIds.length === 0) return new Map();
  const { data } = await supabaseService()
    .from("capacity_signals")
    .select("hospital_id, available, confidence, observed_at, expires_at")
    .in("hospital_id", hospitalIds)
    .gt("expires_at", new Date().toISOString())
    .order("observed_at", { ascending: false });
  const out = new Map<string, { available: string; confidence: number }>();
  for (const row of data ?? []) {
    const id = row.hospital_id as string;
    if (!out.has(id)) out.set(id, { available: row.available as string, confidence: Number(row.confidence ?? 0) });
  }
  return out;
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  if (!event.body) return bad(400, "missing body");
  let payload: unknown;
  try {
    payload = JSON.parse(event.body);
  } catch {
    return bad(400, "invalid JSON");
  }

  const parsed = CaseInputSchema.safeParse(payload);
  if (!parsed.success) return bad(422, "validation failed", parsed.error.flatten());

  const resolved = await resolveLocation(parsed.data.patientLocation);
  if (!resolved) return bad(422, "could not resolve patient location", { input: parsed.data.patientLocation });

  const caseId = randomUUID();
  try {
    const recommendation = await engine.rank({
      ...parsed.data,
      patientLocation: { lat: resolved.lat, lng: resolved.lng },
      caseId,
    });

    // Enrich with capacity-cache hits
    const caps = await lookupCapacitySignals(recommendation.candidates.map((c) => c.hospitalId));
    const enriched = recommendation.candidates.map((c) => {
      const hit = caps.get(c.hospitalId);
      return {
        ...c,
        capacityConfidence: hit?.confidence ?? 0,
        capacityAvailable: hit?.available ?? "unknown",
        callToConfirm: !hit,
      };
    });

    return ok({ ...recommendation, candidates: enriched, patientLocation: { lat: resolved.lat, lng: resolved.lng, source: resolved.source } });
  } catch (err) {
    // Tier D: pipeline failure — serve edge-cached static list.
    const rec = await engine.fallback("registry_failure", caseId);
    return ok({ ...rec, candidates: rec.candidates.map((c) => ({ ...c, capacityAvailable: "unknown", callToConfirm: true })), error: err instanceof Error ? err.message : String(err) });
  }
};
