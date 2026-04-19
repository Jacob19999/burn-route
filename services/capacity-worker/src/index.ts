import type { ScheduledHandler, Handler } from "aws-lambda";
import { supabaseService } from "@triaggent/shared";
import { runAgent, STATE_CAPACITY_SOURCES, TINYFISH_DISABLED, resolveCapacity, type CapacityDecision } from "@triaggent/voice-agents";

// Per Triaggent.md L549-L555 the fallback cascade lives here:
//   cache (capacity_signals) → TinyFish → Retell → "call to confirm" flag
//
// Two entry points:
//   • EventBridge schedule  → runs TinyFish sweep across TX/CA/NY dashboards
//   • Direct invoke payload → runs Retell cascade for a given case + hospital set

interface ScrapedRow {
  name: string;
  burn_beds_available?: number | null;
  icu_beds_available?: number | null;
  staffed_beds?: number | null;
}

interface CascadeInvocation {
  mode: "cascade";
  caseId: string;
  hospitals: Array<{ id: string; name: string; phone: string | null }>;
  clientEnv?: "production" | "preview" | "development";
}

interface SweepInvocation {
  mode: "sweep";
}

type WorkerInput = CascadeInvocation | SweepInvocation | unknown;

async function matchHospitalId(name: string, state: string): Promise<string | null> {
  const { data } = await supabaseService()
    .from("hospitals")
    .select("id, name")
    .eq("state", state);
  if (!data) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const needle = norm(name);
  for (const h of data) {
    const hay = norm(h.name);
    if (hay === needle || hay.includes(needle) || needle.includes(hay)) return h.id as string;
  }
  return null;
}

async function sweepTinyFish(): Promise<{ state: string; hospitals: number; signals: number }[]> {
  if (TINYFISH_DISABLED) {
    console.log("[capacity-worker] tinyfish sweep disabled — see packages/voice-agents/src/tinyfish.ts");
    return STATE_CAPACITY_SOURCES.map((s) => ({ state: s.state, hospitals: 0, signals: 0 }));
  }
  const out: { state: string; hospitals: number; signals: number }[] = [];
  for (const src of STATE_CAPACITY_SOURCES) {
    let result;
    try {
      result = await runAgent<ScrapedRow[]>({
        url: src.url,
        goal: src.goal,
        timeoutMs: 90_000,
        schema: { type: "array", items: { type: "object" } },
      });
    } catch (err) {
      console.error(`[capacity-worker] tinyfish ${src.state} error:`, err instanceof Error ? err.message : err);
      out.push({ state: src.state, hospitals: 0, signals: 0 });
      continue;
    }
    if (result.status !== "completed" || !Array.isArray(result.data)) {
      out.push({ state: src.state, hospitals: 0, signals: 0 });
      continue;
    }
    const rows = result.data;
    const db = supabaseService();
    let signals = 0;
    for (const r of rows) {
      if (!r.name) continue;
      const hospitalId = await matchHospitalId(r.name, src.state);
      if (!hospitalId) continue;
      const avail =
        typeof r.burn_beds_available === "number"
          ? r.burn_beds_available > 0 ? "available" : "full"
          : typeof r.icu_beds_available === "number"
            ? r.icu_beds_available > 0 ? "available" : "full"
            : "unknown";
      const { error } = await db.from("capacity_signals").insert({
        hospital_id: hospitalId,
        available: avail,
        confidence: avail === "unknown" ? 0.2 : 0.55,
        source: "tinyfish",
        raw_payload: r as unknown as Record<string, unknown>,
      });
      if (!error) signals += 1;
    }
    out.push({ state: src.state, hospitals: rows.length, signals });
  }
  return out;
}

async function runCascade(input: CascadeInvocation): Promise<CapacityDecision[]> {
  const agentId = process.env.RETELL_AGENT_ID ?? null;
  const fromNumber = process.env.RETELL_FROM_NUMBER ?? null;
  const devOverride = process.env.RETELL_DEMO_OVERRIDE_TO_DEV || null;
  const prodOverride = process.env.RETELL_DEMO_OVERRIDE_TO || null;
  const demoOverride =
    input.clientEnv === "production" ? prodOverride :
    input.clientEnv === "preview" || input.clientEnv === "development" ? (devOverride ?? prodOverride) :
    prodOverride;

  const decisions: CapacityDecision[] = [];
  for (const h of input.hospitals) {
    const decision = await resolveCapacity(h.id, {
      caseId: input.caseId,
      hospitalName: h.name,
      hospitalPhone: h.phone,
      agentId,
      fromNumber,
      demoOverrideToNumber: demoOverride,
    });
    decisions.push(decision);
  }
  return decisions;
}

function isCascadeInvocation(x: unknown): x is CascadeInvocation {
  return !!x && typeof x === "object" && (x as { mode?: string }).mode === "cascade";
}

export const handler: Handler<WorkerInput, unknown> = async (event) => {
  if (isCascadeInvocation(event)) {
    return { decisions: await runCascade(event) };
  }
  // Default: EventBridge schedule → TinyFish sweep
  return { sweep: await sweepTinyFish() };
};

export const scheduledHandler: ScheduledHandler = async () => {
  await sweepTinyFish();
};
