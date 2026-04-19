import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import {
  coerceRows,
  ingestScrapedRows,
  runAgent,
  STATE_CAPACITY_SOURCES,
  TINYFISH_DISABLED,
  type StateCapacitySource,
} from "@triaggent/voice-agents";

// Sweep the public state capacity dashboards defined in STATE_CAPACITY_SOURCES
// (currently WI DHS only — see packages/voice-agents/src/tinyfish.ts) via
// TinyFish and upsert fresh capacity_signals. Invoked on a schedule in
// production (EventBridge every 30 min once Hour 17-20 wiring lands); for
// hackathon it's called manually via `pnpm sweep:tinyfish`.

async function sweepSource(src: StateCapacitySource) {
  console.log(`[tinyfish] ${src.state} → ${src.url}`);
  let result;
  try {
    result = await runAgent({
      url: src.url,
      // State gov dashboards routinely take 4-6 minutes because the agent
      // navigates through linked regional sub-pages. We give it 10 minutes
      // of client-side poll headroom — the server sometimes runs long and
      // timing out 30s before completion is needlessly wasteful.
      goal: src.goal + "\n\nReturn the answer as a single JSON array, no prose, no markdown fences.",
      timeoutMs: 600_000,
    });
  } catch (err) {
    console.error(`  error:`, err instanceof Error ? err.message : err);
    return { state: src.state, hospitals: 0, signals: 0, granularity: "empty" as const };
  }
  if (result.status !== "completed" || !result.data) {
    console.log(`  non-completed status: ${result.status}${result.error ? " — " + result.error : ""}`);
    return { state: src.state, hospitals: 0, signals: 0, granularity: "empty" as const };
  }

  const rows = coerceRows(result.data);
  if (rows.length === 0) {
    const preview = typeof result.data === "string" ? result.data.slice(0, 200) : JSON.stringify(result.data).slice(0, 200);
    console.log(`  agent returned non-array payload. preview: ${preview}`);
  }
  const summary = await ingestScrapedRows(src, rows);
  console.log(
    `  parsed ${rows.length} rows, wrote ${summary.signals} capacity_signals ` +
    `(granularity=${summary.granularity}, hospitals=${summary.hospitals})`,
  );
  return { state: src.state, ...summary };
}

async function main() {
  if (TINYFISH_DISABLED) {
    console.log("[tinyfish] disabled — see packages/voice-agents/src/tinyfish.ts");
    console.log("[tinyfish] to re-enable: set TINYFISH_DISABLED = false and re-run");
    return;
  }
  const summary = [];
  for (const src of STATE_CAPACITY_SOURCES) {
    summary.push(await sweepSource(src));
  }
  console.log("\n[tinyfish] done:", summary);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
