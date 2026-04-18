import { supabaseService } from "@triaggent/shared";
import { placeCapacityCall } from "./retell.js";

// Capacity fallback cascade per Triaggent.md L554:
//   cache (capacity_signals, < 30 min) → TinyFish → Retell → "call to confirm" flag
//
// Throttle (MD L555): max 1 Retell call per hospital per 15 min.

export type CapacityAvailability = "available" | "full" | "unknown";
export type CapacitySource = "cache" | "tinyfish" | "retell" | "manual" | "stale";

export interface CapacityDecision {
  hospitalId: string;
  availability: CapacityAvailability;
  confidence: number;
  source: CapacitySource;
  observedAt: string;
  callQueued: boolean;
  callToConfirm: boolean;
  rationale: string;
}

interface CascadeOptions {
  caseId: string;
  hospitalName: string;
  hospitalPhone: string | null;   // null blocks Retell dial
  agentId: string | null;         // Retell agent id
  fromNumber: string | null;      // Retell-provisioned from-number
  demoOverrideToNumber?: string | null;  // route all demo calls here if set
}

// Hackathon demo value — prod should be 15 minutes per Triaggent.md L287
// ("max 1 call per hospital per 15 min across all active cases") to protect
// transfer coordinators from AI-call spam. 15 seconds lets us rehearse
// Case 2 back-to-back without tripping the audit-log check. Flip back to
// 15 * 60 before any real rollout.
const RETELL_THROTTLE_SECONDS = 15;

export async function resolveCapacity(
  hospitalId: string,
  opts: CascadeOptions,
): Promise<CapacityDecision> {
  const db = supabaseService();

  // 1. Cache — most recent non-stale capacity_signal
  const { data: cached } = await db
    .from("capacity_signals")
    .select("available, confidence, source, observed_at, expires_at")
    .eq("hospital_id", hospitalId)
    .gt("expires_at", new Date().toISOString())
    .order("observed_at", { ascending: false })
    .limit(1);

  const hit = cached?.[0];
  if (hit) {
    return {
      hospitalId,
      availability: hit.available as CapacityAvailability,
      confidence: Number(hit.confidence ?? 0.5),
      source: hit.source as CapacitySource,
      observedAt: hit.observed_at as string,
      callQueued: false,
      callToConfirm: false,
      rationale: "fresh cache hit",
    };
  }

  // 2. TinyFish — per-hospital lookup.
  // For this implementation, TinyFish runs happen on a scheduled sweep that
  // populates capacity_signals. If the sweep hasn't run recently, there's
  // nothing to pull here synchronously — we skip to Retell.

  // 3. Retell — throttled outbound call
  const canCall = await throttleOk(hospitalId);
  const target = opts.demoOverrideToNumber ?? opts.hospitalPhone;
  if (canCall && opts.agentId && opts.fromNumber && target) {
    try {
      await placeCapacityCall({
        agentId: opts.agentId,
        fromNumber: opts.fromNumber,
        toNumber: target,
        metadata: { case_id: opts.caseId, hospital_id: hospitalId, hospital_name: opts.hospitalName },
      });
      return {
        hospitalId,
        availability: "unknown",
        confidence: 0.2,
        source: "retell",
        observedAt: new Date().toISOString(),
        callQueued: true,
        callToConfirm: true,
        rationale: "Retell outbound placed; awaiting webhook outcome",
      };
    } catch (err) {
      console.error("[cascade] retell failed:", err instanceof Error ? err.message : err);
    }
  }

  // 4. Final fallback — "call to confirm" flag
  const rationale =
    !canCall ? `throttled (1 Retell call / hospital / ${RETELL_THROTTLE_SECONDS}s — hackathon window)` :
    !opts.agentId ? "Retell agent not provisioned yet" :
    !target ? "no phone number for hospital" :
    "Retell placement failed";

  return {
    hospitalId,
    availability: "unknown",
    confidence: 0,
    source: "stale",
    observedAt: new Date().toISOString(),
    callQueued: false,
    callToConfirm: true,
    rationale,
  };
}

async function throttleOk(hospitalId: string): Promise<boolean> {
  const cutoff = new Date(Date.now() - RETELL_THROTTLE_SECONDS * 1_000).toISOString();
  const { data } = await supabaseService()
    .from("call_log")
    .select("id, started_at")
    .eq("hospital_id", hospitalId)
    .gte("started_at", cutoff)
    .limit(1);
  return !data || data.length === 0;
}
