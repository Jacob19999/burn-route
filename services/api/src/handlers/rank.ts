import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import {
  CaseInputSchema,
  supabaseService,
  resolveLocation,
  splitZipEntry,
  normalizeToPatients,
  profileHash,
  profileToCaseInput,
  allocateCohort,
  type PatientProfile,
  type RankedCandidate,
  type RoutingRecommendation,
} from "@triaggent/shared";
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
  observedAt: string;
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
      observedAt: row.observed_at as string,
    });
  }
  return out;
}

// Per-hospital transfer protocol pulled from hospitals.metadata.transfer_protocol.
// Populated by scripts/scrape-regions-burn.ts or the seed fallback — only a
// handful of hospitals have one today. Returned as a Map so the enrichment step
// stays O(N).
interface TransferProtocolHit {
  acceptsCriteria?: string;
  requiredFields?: string[];
  sourceUrl?: string;
}
async function lookupTransferProtocols(hospitalIds: string[]): Promise<Map<string, TransferProtocolHit>> {
  if (hospitalIds.length === 0) return new Map();
  const { data } = await supabaseService()
    .from("hospitals")
    .select("id, metadata")
    .in("id", hospitalIds);
  const out = new Map<string, TransferProtocolHit>();
  for (const row of data ?? []) {
    const raw = (row.metadata as Record<string, unknown> | null | undefined)?.transfer_protocol;
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const hit: TransferProtocolHit = {
      acceptsCriteria: typeof obj.accepts_criteria === "string" ? obj.accepts_criteria : undefined,
      requiredFields: Array.isArray(obj.required_fields)
        ? (obj.required_fields as unknown[]).filter((x): x is string => typeof x === "string")
        : undefined,
      sourceUrl: typeof obj.source_url === "string" ? obj.source_url : undefined,
    };
    if (hit.acceptsCriteria || (hit.requiredFields && hit.requiredFields.length > 0)) {
      out.set(row.id as string, hit);
    }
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
    // Normalize the cohort into a flat PatientProfile[] of length patientCount.
    // Legacy single-profile cases collapse to N copies of one template, so
    // the dedup loop below runs engine.rank exactly once and the cost is
    // identical to the pre-cohort path.
    const patients = normalizeToPatients(parsed.data);
    const uniqueHashes = new Set(patients.map(profileHash));

    // Rank once per unique profile, keyed by profile hash. Heterogeneous
    // cohorts (e.g. one critical + one minor) produce distinct candidate
    // lists per profile — the UI picks the right list per patient.
    const perProfileRanking = new Map<string, RankedCandidate[]>();
    let primaryRecommendation: RoutingRecommendation | null = null;
    let primaryHash: string | null = null;
    for (const hash of uniqueHashes) {
      const profile = patients.find((p) => profileHash(p) === hash)!;
      const profileCase = profileToCaseInput(profile, parsed.data);
      const ranked = await engine.rank({
        ...profileCase,
        patientLocation: { lat: resolved.lat, lng: resolved.lng },
        caseId,
      });
      perProfileRanking.set(hash, ranked.candidates);
      if (!primaryRecommendation) {
        primaryRecommendation = ranked;
        primaryHash = hash;
      }
    }
    // Pick the "headline" recommendation — the one whose profile carries the
    // highest clinical acuity. We priority-sort patients the same way the
    // allocator does; the top patient's ranking drives the primary card UI.
    const acuityPriority = [...patients].sort((a, b) => {
      const abaA = classifyAbaCriteria(profileToCaseInput(a, parsed.data)).met ? 1 : 0;
      const abaB = classifyAbaCriteria(profileToCaseInput(b, parsed.data)).met ? 1 : 0;
      if (abaA !== abaB) return abaB - abaA;
      return b.tbsaPercent - a.tbsaPercent;
    });
    const headlineHash = acuityPriority[0] ? profileHash(acuityPriority[0]) : primaryHash;
    if (headlineHash && headlineHash !== primaryHash) {
      const headlineRanking = perProfileRanking.get(headlineHash);
      if (headlineRanking && primaryRecommendation) {
        primaryRecommendation = { ...primaryRecommendation, candidates: headlineRanking };
      }
    }

    const recommendation = {
      ...(primaryRecommendation ?? {
        tier: "D" as const,
        candidates: [] as RankedCandidate[],
        generatedAt: new Date().toISOString(),
        caseId,
      }),
      abaCriteria: classifyAbaCriteria(parsed.data),
    };

    // Union all candidates across every profile, dedup by hospitalId,
    // keep the highest-scoring copy. This is what the UI renders as the
    // global ranked list; per-patient assignments are surfaced separately.
    const unionMap = new Map<string, RankedCandidate>();
    for (const list of perProfileRanking.values()) {
      for (const c of list) {
        const existing = unionMap.get(c.hospitalId);
        if (!existing || c.capabilityScore > existing.capabilityScore) {
          unionMap.set(c.hospitalId, c);
        }
      }
    }
    const unionCandidates = Array.from(unionMap.values()).sort(
      (a, b) => b.capabilityScore * 100 - b.transportMinutes - (a.capabilityScore * 100 - a.transportMinutes),
    );

    // Enrich with capacity-cache hits + bed-sufficiency for the cohort size.
    const patientCount = parsed.data.patientCount;
    const hospitalIds = unionCandidates.map((c) => c.hospitalId);
    const [caps, transferProtocols] = await Promise.all([
      lookupCapacitySignals(hospitalIds),
      lookupTransferProtocols(hospitalIds),
    ]);
    const enriched = unionCandidates.map((c) => {
      const hit = caps.get(c.hospitalId);
      const beds = hit?.bedsAvailable ?? null;
      // bedsSufficient: true  → known and ≥ patientCount
      //                 false → known and < patientCount (insufficient for cohort)
      //                 null  → bed count unknown (use "call to confirm")
      const bedsSufficient = beds == null ? null : beds >= patientCount;
      const transferProtocol = transferProtocols.get(c.hospitalId);
      return {
        ...c,
        capacityConfidence: hit?.confidence ?? 0,
        capacityAvailable: hit?.available ?? "unknown",
        capacitySource: hit?.source,
        capacityObservedAt: hit?.observedAt,
        bedsAvailable: beds,
        bedsSufficient,
        callToConfirm: !hit || bedsSufficient === false,
        ...(transferProtocol ? { transferProtocol } : {}),
      };
    });

    // Per-patient allocation. Greedy: priority-sort patients (ABA > TBSA >
    // age extreme) and walk each patient's personal ranked list, assigning
    // the highest-ranked hospital with beds remaining.
    const bedsMap = new Map<string, number | null>(
      enriched.map((c) => [c.hospitalId, c.bedsAvailable]),
    );
    const abaByProfile = new Map<string, boolean>();
    for (const p of patients) {
      const h = profileHash(p);
      if (!abaByProfile.has(h)) {
        abaByProfile.set(h, classifyAbaCriteria(profileToCaseInput(p, parsed.data)).met);
      }
    }
    const assignments = allocateCohort({
      patients,
      perProfileRanking,
      hashFor: profileHash,
      bedsAvailable: bedsMap,
      isAbaMet: (p: PatientProfile) => abaByProfile.get(profileHash(p)) ?? false,
    });

    // Cohort summary: does the top center fit everyone, and were all
    // patients successfully assigned a hospital with beds remaining?
    const top3Beds = enriched.slice(0, 3).reduce((sum, c) => sum + (c.bedsAvailable ?? 0), 0);
    const cohortFitsTop1 = enriched[0]?.bedsSufficient === true;
    const allAssigned = assignments.every((a) => a.assigned);
    const distinctHospitals = new Set(
      assignments.filter((a) => a.hospitalId).map((a) => a.hospitalId!),
    ).size;

    // Persist case row + audit_log before responding. Two single-row inserts;
    // in practice this adds <100ms and guarantees the audit trail even if
    // Lambda freezes the container on response. A Supabase hiccup is
    // caught and logged, never raised to the caller.
    try {
      await persistCase({
        caseId,
        input: parsed.data,
        resolved,
        recommendation,
        ip,
        userAgent,
        patients,
        assignments,
      });
    } catch (e) {
      logger.warn("persist_case_failed", { err: String(e) });
    }

    logger.info("rank_response", {
      tier: recommendation.tier,
      candidates: enriched.length,
      patientCount,
      cohortFitsTop1,
      uniqueProfiles: uniqueHashes.size,
      distinctHospitals,
      allAssigned,
    });
    return ok({
      ...recommendation,
      candidates: enriched,
      patientLocation: { lat: resolved.lat, lng: resolved.lng, source: resolved.source },
      patientCount,
      cohortSummary: {
        patientCount,
        cohortFitsTop1,
        top3CombinedBeds: top3Beds,
        allAssigned,
        distinctHospitals,
      },
      patients,
      assignments,
    });
  } catch (err) {
    // Tier D: pipeline failure — serve edge-cached static list.
    logger.error("rank_pipeline_failed", { err: err instanceof Error ? err.message : String(err) });
    const fallback = await engine.fallback("registry_failure", caseId);
    // Clinical inputs are still valid in the Tier-D path — the verdict is
    // independent of which candidate registry served the list.
    const rec = { ...fallback, abaCriteria: classifyAbaCriteria(parsed.data) };
    try {
      await persistCase({
        caseId,
        input: parsed.data,
        resolved,
        recommendation: rec,
        ip,
        userAgent,
        patients: normalizeToPatients(parsed.data),
        assignments: [],
      });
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
  patients?: import("@triaggent/shared").PatientProfile[];
  assignments?: import("@triaggent/shared").PatientAssignment[];
}): Promise<void> {
  const topId = args.recommendation.candidates[0]?.hospitalId ?? null;
  const isCohort = (args.patients?.length ?? 0) > 1;
  const db = supabaseService();
  // patients_json is only set for heterogeneous cohorts. Legacy single-
  // patient upserts don't reference the column at all, so the request
  // survives even if migration 0018 hasn't landed yet.
  const row: Record<string, unknown> = {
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
  };
  if (isCohort) {
    row.patients_json = { patients: args.patients, assignments: args.assignments ?? [] };
  }
  await db.from("cases").upsert(row);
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
