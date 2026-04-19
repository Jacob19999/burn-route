import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { CaseInputSchema, supabaseService, resolveLocation, splitZipEntry } from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack, classifyAbaCriteria } from "@triaggent/criteria-pack-burn";
import { supabaseCapabilityRegistry, edgeCacheProvider } from "@triaggent/capability-registry";
import { dualModeTransport } from "@triaggent/transport";
import { ok, bad } from "../lib/response.js";
import { logger } from "../lib/logger.js";

const engine = createRoutingEngine({
  pack: burnPack,
  registry: supabaseCapabilityRegistry(),
  transport: dualModeTransport(),
  edgeCache: edgeCacheProvider(),
});

// Cache-only capacity lookup per MD L554. The full cascade (TinyFish + Retell)
// runs in services/capacity-worker; rank() only reads fresh signals so it stays
// fast (<5s p95 target).
interface CapacityHit {
  available: string;
  confidence: number;
  bedsAvailable: number | null;
  source: string;
}

async function lookupCapacitySignals(hospitalIds: string[]): Promise<Map<string, CapacityHit>> {
  if (hospitalIds.length === 0) return new Map();
  const { data } = await supabaseService()
    .from("capacity_signals")
    .select("hospital_id, available, confidence, beds_available, source, observed_at, expires_at")
    .in("hospital_id", hospitalIds)
    .gt("expires_at", new Date().toISOString())
    .order("observed_at", { ascending: false });
  const out = new Map<string, CapacityHit>();
  for (const row of data ?? []) {
    const id = row.hospital_id as string;
    if (!out.has(id)) out.set(id, {
      available: row.available as string,
      confidence: Number(row.confidence ?? 0),
      bedsAvailable: row.beds_available == null ? null : Number(row.beds_available),
      source: (row.source as string) ?? "cache",
    });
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

  const loc = parsed.data.patientLocation;
  if ("zip" in loc && !("lat" in loc)) {
    const split = splitZipEntry(loc.zip);
    if (split) {
      return bad(422, "ambiguous ZIP — disambiguation required", {
        needsDisambiguation: true,
        zip: loc.zip,
        splitZip: split,
      });
    }
  }

  const resolved = await resolveLocation(parsed.data.patientLocation);
  if (!resolved) return bad(422, "could not resolve patient location", { input: parsed.data.patientLocation });

  const caseId = randomUUID();
  const ip = event.headers?.["x-forwarded-for"]?.split(",")[0]?.trim() ?? event.requestContext.http.sourceIp;
  const userAgent = event.headers?.["user-agent"];
  logger.appendKeys({ caseId });
  logger.info("rank_request", {
    mechanism: parsed.data.mechanism,
    additionalMechanisms: parsed.data.additionalMechanisms,
    tbsa: parsed.data.tbsaPercent,
    age: parsed.data.ageYears,
  });
  try {
    const ranked = await engine.rank({
      ...parsed.data,
      patientLocation: { lat: resolved.lat, lng: resolved.lng },
      caseId,
    });
    // Attach ABA-criteria verdict so downstream surfaces (UI, voice
    // briefing, transfer PDF) can distinguish mandated transfers from
    // courtesy rankings on sub-threshold cases.
    const recommendation = {
      ...ranked,
      abaCriteria: classifyAbaCriteria(parsed.data),
    };

    // Enrich with capacity-cache hits + bed-sufficiency for the cohort size.
    const patientCount = parsed.data.patientCount;
    const caps = await lookupCapacitySignals(recommendation.candidates.map((c) => c.hospitalId));
    const enriched = recommendation.candidates.map((c) => {
      const hit = caps.get(c.hospitalId);
      const beds = hit?.bedsAvailable ?? null;
      // bedsSufficient: true  → known and ≥ patientCount
      //                 false → known and < patientCount (insufficient for cohort)
      //                 null  → bed count unknown (use "call to confirm")
      const bedsSufficient = beds == null ? null : beds >= patientCount;
      return {
        ...c,
        capacityConfidence: hit?.confidence ?? 0,
        capacityAvailable: hit?.available ?? "unknown",
        capacitySource: hit?.source,
        bedsAvailable: beds,
        bedsSufficient,
        callToConfirm: !hit || bedsSufficient === false,
      };
    });
    // Cohort-level summary: can the top center take everyone? If not, how
    // many beds do the top 3 have combined?
    const top3Beds = enriched.slice(0, 3).reduce((sum, c) => sum + (c.bedsAvailable ?? 0), 0);
    const cohortFitsTop1 = enriched[0]?.bedsSufficient === true;

    // Persist case row + audit_log before responding. Two single-row inserts;
    // in practice this adds <100ms and guarantees the audit trail even if
    // Lambda freezes the container on response. A Supabase hiccup is
    // caught and logged, never raised to the caller.
    try {
      await persistCase({ caseId, input: parsed.data, resolved, recommendation, ip, userAgent });
    } catch (e) {
      logger.warn("persist_case_failed", { err: String(e) });
    }

    logger.info("rank_response", { tier: recommendation.tier, candidates: enriched.length, patientCount, cohortFitsTop1 });
    return ok({
      ...recommendation,
      candidates: enriched,
      patientLocation: { lat: resolved.lat, lng: resolved.lng, source: resolved.source },
      patientCount,
      cohortSummary: { patientCount, cohortFitsTop1, top3CombinedBeds: top3Beds },
    });
  } catch (err) {
    // Tier D: pipeline failure — serve edge-cached static list.
    logger.error("rank_pipeline_failed", { err: err instanceof Error ? err.message : String(err) });
    const fallback = await engine.fallback("registry_failure", caseId);
    // Clinical inputs are still valid in the Tier-D path — the verdict is
    // independent of which candidate registry served the list.
    const rec = { ...fallback, abaCriteria: classifyAbaCriteria(parsed.data) };
    try {
      await persistCase({ caseId, input: parsed.data, resolved, recommendation: rec, ip, userAgent });
    } catch (e) {
      logger.warn("persist_case_failed_tierD", { err: String(e) });
    }
    return ok({ ...rec, candidates: rec.candidates.map((c) => ({ ...c, capacityAvailable: "unknown", callToConfirm: true })), error: err instanceof Error ? err.message : String(err) });
  }
};

async function persistCase(args: {
  caseId: string;
  input: import("@triaggent/shared").CaseInput;
  resolved: { lat: number; lng: number };
  recommendation: import("@triaggent/shared").RoutingRecommendation;
  ip?: string;
  userAgent?: string;
}): Promise<void> {
  const topId = args.recommendation.candidates[0]?.hospitalId ?? null;
  const db = supabaseService();
  await db.from("cases").upsert({
    id: args.caseId,
    age_years: args.input.ageYears,
    weight_kg: args.input.weightKg ?? null,
    tbsa_percent: args.input.tbsaPercent,
    mechanism: args.input.mechanism,
    additional_mechanisms: args.input.additionalMechanisms,
    inhalation_injury: args.input.inhalationInjury,
    comorbidities: args.input.comorbidities,
    notes: args.input.notes ?? null,
    patient_location: `SRID=4326;POINT(${args.resolved.lng} ${args.resolved.lat})`,
    degradation_tier: args.recommendation.tier,
    recommended_hospital_id: topId,
    status: "routed",
  });
  // Append an audit_log row so the Vanta "every recommendation served" claim
  // maps to an actual database row, not just CloudWatch.
  await db.from("audit_log").insert({
    case_id: args.caseId,
    actor: "system:rank_handler",
    action: "rank_served",
    payload: {
      tier: args.recommendation.tier,
      candidates: args.recommendation.candidates.map((c) => ({
        hospital_id: c.hospitalId,
        transport_minutes: c.transportMinutes,
        transport_mode: c.transportMode,
      })),
      comorbidities: args.input.comorbidities,
    },
    ip_address: args.ip ?? null,
    user_agent: args.userAgent ?? null,
  });
}
