import { NextResponse } from "next/server";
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
  type StagedTransferPlan,
} from "@triaggent/shared";
import { createRoutingEngine } from "@triaggent/routing-engine";
import { burnPack, classifyAbaCriteria, evaluateBurnDecision } from "@triaggent/criteria-pack-burn";
import {
  resilientCapabilityRegistry,
  hasSupabaseServiceConfig,
  getOfflineHospitalMetadata,
} from "@triaggent/capability-registry";
import { dualModeTransport } from "@triaggent/transport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const registry = resilientCapabilityRegistry();
const transport = dualModeTransport();

const engine = createRoutingEngine({
  pack: burnPack,
  registry,
  transport,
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
  const caseId = randomUUID();
  try {
    // Normalize cohort → PatientProfile[]. Legacy single-profile path collapses
    // to N identical copies, uniqueHashes = 1, engine.rank runs exactly once.
    const patients = normalizeToPatients(parsed.data);
    const uniqueHashes = new Set(patients.map(profileHash));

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
    // Headline recommendation = highest-acuity patient's ranking.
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

    // Union all candidates across profiles, dedup by hospitalId (keep
    // highest-scoring copy). Drives the global ranked-list UI; per-patient
    // assignments get their own strip.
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

    // Enrich with fresh capacity_signals + bed-sufficiency for the cohort size.
    const ids = unionCandidates.map((c) => c.hospitalId);
    const patientCount = parsed.data.patientCount;
    type CapSource = "cache" | "tinyfish" | "retell" | "manual" | "stale";
    let caps = new Map<
      string,
      { available: string; confidence: number; bedsAvailable: number | null; source: CapSource; observedAt: string }
    >();
    // Per-hospital transfer protocol pulled from hospitals.metadata. Only
    // scraped hospitals have one — see scripts/scrape-regions-burn.ts.
    const transferProtocols = new Map<
      string,
      { acceptsCriteria?: string; requiredFields?: string[]; sourceUrl?: string }
    >();
    if (ids.length && hasSupabaseServiceConfig()) {
      try {
        const [capsRes, hospRes] = await Promise.all([
          supabaseService()
            .from("capacity_signals")
            .select("hospital_id, available, confidence, beds_available, source, expires_at, observed_at")
            .in("hospital_id", ids)
            .gt("expires_at", new Date().toISOString())
            .order("observed_at", { ascending: false }),
          supabaseService()
            .from("hospitals")
            .select("id, metadata")
            .in("id", ids),
        ]);
        for (const row of capsRes.data ?? []) {
          const id = row.hospital_id as string;
          if (!caps.has(id)) caps.set(id, {
            available: row.available as string,
            confidence: Number(row.confidence ?? 0),
            bedsAvailable: row.beds_available == null ? null : Number(row.beds_available),
            source: ((row.source as string) ?? "cache") as CapSource,
            observedAt: row.observed_at as string,
          });
        }
        for (const row of hospRes.data ?? []) {
          const raw = (row.metadata as Record<string, unknown> | null | undefined)?.transfer_protocol;
          if (!raw || typeof raw !== "object") continue;
          const obj = raw as Record<string, unknown>;
          const accepts = typeof obj.accepts_criteria === "string" ? obj.accepts_criteria : undefined;
          const fields = Array.isArray(obj.required_fields)
            ? (obj.required_fields as unknown[]).filter((x): x is string => typeof x === "string")
            : undefined;
          if (accepts || (fields && fields.length > 0)) {
            transferProtocols.set(row.id as string, {
              acceptsCriteria: accepts,
              requiredFields: fields,
              sourceUrl: typeof obj.source_url === "string" ? obj.source_url : undefined,
            });
          }
        }
      } catch {
        // Fall back gracefully to offline metadata below if DB query errors
      }
    }
    const enriched = unionCandidates.map((c) => {
      const hit = caps.get(c.hospitalId);
      const offline = getOfflineHospitalMetadata(c.hospitalId);
      const beds = hit ? (hit.bedsAvailable ?? null) : (offline?.bedsAvailable ?? null);
      const bedsSufficient = beds == null ? null : beds >= patientCount;
      const transferProtocol = transferProtocols.get(c.hospitalId) ?? offline?.transferProtocol;
      return {
        ...c,
        capacityConfidence: hit ? hit.confidence : (offline ? 0.85 : 0),
        capacityAvailable: hit?.available ?? offline?.capacityAvailable ?? "unknown",
        bedsAvailable: beds,
        bedsSufficient,
        callToConfirm: hit ? bedsSufficient === false : !offline,
        capacitySource: hit?.source ?? (offline ? "cache" : "unknown"),
        capacityObservedAt: hit?.observedAt ?? (offline ? new Date().toISOString() : undefined),
        ...(transferProtocol ? { transferProtocol } : {}),
      };
    });

    const burnDecision = evaluateBurnDecision(parsed.data);
    let stagedTransfer: StagedTransferPlan | undefined;
    if (burnDecision.routePolicy === "trauma_first_then_burn_center" && enriched.length > 0) {
      const leg1Cand = enriched[0]!;
      const burnPool = await registry
        .findWithinRadius({
          center: leg1Cand.location,
          radiusMiles: 400,
          requiredTags: ["aba_verified_burn"],
        })
        .catch(() => []);
      const leg2Dest = burnPool.find((b) => b.hospitalId !== leg1Cand.hospitalId) ?? burnPool[0];
      let leg2Est = leg2Dest
        ? await transport.estimate(leg1Cand.location, leg2Dest.location).catch(() => null)
        : null;
      stagedTransfer = {
        active: true,
        routePolicy: burnDecision.routePolicy,
        rationale: burnDecision.summary,
        leg1: {
          hospitalId: leg1Cand.hospitalId,
          name: leg1Cand.name,
          location: leg1Cand.location,
          city: leg1Cand.city,
          state: leg1Cand.state,
          role: "Leg 1: Level 1 Trauma Stabilization",
          transportMinutes: leg1Cand.transportMinutes,
          transportMode: leg1Cand.transportMode,
        },
        ...(leg2Dest
          ? {
              leg2: {
                hospitalId: leg2Dest.hospitalId,
                name: leg2Dest.name,
                location: leg2Dest.location,
                city: leg2Dest.city,
                state: leg2Dest.state,
                role: "Leg 2: Definitive ABA Burn Center Transfer",
                transportMinutes:
                  leg2Est?.recommendedMode === "air"
                    ? (leg2Est.airMinutes ?? Math.round(leg2Dest.distanceMiles))
                    : (leg2Est?.groundMinutes ?? Math.round(leg2Dest.distanceMiles)),
                transportMode: leg2Est?.recommendedMode ?? "ground",
              },
            }
          : {}),
      };
    }

    // Per-patient allocation.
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

    const top3Beds = enriched.slice(0, 3).reduce((sum, c) => sum + (c.bedsAvailable ?? 0), 0);
    const cohortFitsTop1 = enriched[0]?.bedsSufficient === true;
    const allAssigned = assignments.every((a) => a.assigned);
    const distinctHospitals = new Set(
      assignments.filter((a) => a.hospitalId).map((a) => a.hospitalId!),
    ).size;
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
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    const userAgent = req.headers.get("user-agent") ?? null;
    const isCohort = patients.length > 1;
    if (hasSupabaseServiceConfig()) {
      (async () => {
        const db = supabaseService();
        const row: Record<string, unknown> = {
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
        };
        if (isCohort) row.patients_json = { patients, assignments };
        const { error: caseErr } = await db.from("cases").upsert(row);
        if (caseErr) {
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
    }

    return NextResponse.json({
      ...recommendation,
      burnDecision,
      ...(stagedTransfer ? { stagedTransfer } : {}),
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
      physicianId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "rank pipeline failed", message }, { status: 500 });
  }
}
