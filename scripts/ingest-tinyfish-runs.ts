// One-shot ingest of COMPLETED TinyFish runs into capacity_signals.
// Useful when the sweep's client-side poll timed out but the server-side
// agent actually finished and the result is sitting in TinyFish's run store.
//
// Usage: pnpm tsx ingest-tinyfish-runs.ts [run_id run_id ...]
// With no args it picks the most recent COMPLETED run per state URL.

import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import {
  coerceRows,
  ingestScrapedRows,
  STATE_CAPACITY_SOURCES,
  TINYFISH_DISABLED,
} from "@triaggent/voice-agents";

const API = "https://agent.tinyfish.ai/v1";
const KEY = process.env.TINYFISH_API_KEY!;

interface RunSummary {
  run_id: string;
  status: string;
  goal: string;
  created_at: string;
  finished_at: string | null;
}

interface RunDetail {
  run_id: string;
  status: string;
  result?: unknown;
  error?: string | null;
}

async function listRuns(): Promise<RunSummary[]> {
  const res = await fetch(`${API}/runs?limit=40&sort_direction=desc`, {
    headers: { "X-API-Key": KEY },
  });
  if (!res.ok) throw new Error(`list runs ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { data: RunSummary[] };
  return json.data;
}

async function getRun(id: string): Promise<RunDetail> {
  const res = await fetch(`${API}/runs/${id}`, { headers: { "X-API-Key": KEY } });
  if (!res.ok) throw new Error(`get run ${res.status}`);
  return (await res.json()) as RunDetail;
}

async function ingestRun(runId: string, summaries: RunSummary[]) {
  const run = await getRun(runId);
  if (run.status !== "COMPLETED") {
    console.log(`  ${runId.slice(0,8)} status=${run.status}, skipping`);
    return { rows: 0, signals: 0 };
  }
  const rows = coerceRows(run.result);
  // Figure out which state this run was for by matching the URL in the goal.
  const summary = summaries.find((s) => s.run_id === runId);
  const goal = summary?.goal ?? "";
  const src = STATE_CAPACITY_SOURCES.find((s) => goal.includes(s.url));
  if (!src) {
    console.log(`  ${runId.slice(0,8)} URL not in STATE_CAPACITY_SOURCES — skipping`);
    return { rows: rows.length, signals: 0 };
  }
  const result = await ingestScrapedRows(src, rows);
  console.log(
    `  ${runId.slice(0,8)} state=${src.state}  rows=${rows.length}  ` +
    `signals=${result.signals}  granularity=${result.granularity}`,
  );
  return { rows: rows.length, signals: result.signals };
}

async function main() {
  if (TINYFISH_DISABLED) {
    console.log("[tinyfish-ingest] disabled — see packages/voice-agents/src/tinyfish.ts");
    return;
  }
  const args = process.argv.slice(2);
  let targetIds: string[] = args;
  const all = await listRuns();

  if (targetIds.length === 0) {
    const byState: Record<string, RunSummary> = {};
    for (const r of all) {
      if (r.status !== "COMPLETED") continue;
      const src = STATE_CAPACITY_SOURCES.find((s) => r.goal.includes(s.url));
      if (!src) continue;
      // Pick newest per state.
      if (!byState[src.state]) byState[src.state] = r;
    }
    targetIds = Object.values(byState).map((r) => r.run_id);
    console.log(`picked ${targetIds.length} most-recent-completed runs`);
  }

  let total = 0;
  for (const id of targetIds) {
    const { signals } = await ingestRun(id, all);
    total += signals;
  }
  console.log(`done — wrote ${total} capacity_signals`);
}

main().catch((err) => { console.error(err); process.exit(1); });
