import type { ScheduledHandler, Handler } from "aws-lambda";
import {
  coerceRows,
  ingestScrapedRows,
  resolveCapacity,
  runAgent,
  STATE_CAPACITY_SOURCES,
  TINYFISH_DISABLED,
  type CapacityDecision,
} from "@triaggent/voice-agents";

// Per Triaggent.md L549-L555 the fallback cascade lives here:
//   cache (capacity_signals) → TinyFish → Retell → "call to confirm" flag
//
// Two entry points:
//   • EventBridge schedule  → runs TinyFish sweep across configured dashboards
//     (currently WI DHS only — see packages/voice-agents/src/tinyfish.ts)
//   • Direct invoke payload → runs Retell cascade for a given case + hospital set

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

interface SweepResult {
  state: string;
  hospitals: number;
  signals: number;
  granularity: "regional" | "hospital" | "mixed" | "empty";
}

async function sweepTinyFish(): Promise<SweepResult[]> {
  if (TINYFISH_DISABLED) {
    console.log("[capacity-worker] tinyfish sweep disabled — see packages/voice-agents/src/tinyfish.ts");
    return STATE_CAPACITY_SOURCES.map((s) => ({ state: s.state, hospitals: 0, signals: 0, granularity: "empty" as const }));
  }
  const out: SweepResult[] = [];
  for (const src of STATE_CAPACITY_SOURCES) {
    let result;
    try {
      result = await runAgent({
        url: src.url,
        goal: src.goal + "\n\nReturn the answer as a single JSON array, no prose, no markdown fences.",
        // Lambda's 15-minute ceiling gives us comfortable headroom; keep the
        // client-side poll at 10 min so we don't wedge the whole invoke on a
        // single slow dashboard.
        timeoutMs: 600_000,
      });
    } catch (err) {
      console.error(`[capacity-worker] tinyfish ${src.state} error:`, err instanceof Error ? err.message : err);
      out.push({ state: src.state, hospitals: 0, signals: 0, granularity: "empty" });
      continue;
    }
    if (result.status !== "completed" || !result.data) {
      out.push({ state: src.state, hospitals: 0, signals: 0, granularity: "empty" });
      continue;
    }
    const rows = coerceRows(result.data);
    const summary = await ingestScrapedRows(src, rows);
    out.push({ state: src.state, ...summary });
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
