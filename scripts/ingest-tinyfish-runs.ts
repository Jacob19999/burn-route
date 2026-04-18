// One-shot ingest of COMPLETED TinyFish runs into capacity_signals.
// Useful when the sweep's client-side poll timed out but the server-side
// agent actually finished and the result is sitting in TinyFish's run store.
//
// Usage: pnpm tsx ingest-tinyfish-runs.ts [run_id run_id ...]
// With no args it picks the most recent COMPLETED run per state URL.

import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import { supabaseService } from "@triaggent/shared";
import { STATE_CAPACITY_SOURCES, TINYFISH_DISABLED } from "@triaggent/voice-agents";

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

interface ScrapedRow {
  name?: string;
  address?: string | null;
  contact_phone?: string | null;
  burn_beds_available?: number | null;
  icu_beds_available?: number | null;
  staffed_beds?: number | null;
}

function extractRows(raw: unknown): ScrapedRow[] {
  if (Array.isArray(raw)) return raw as ScrapedRow[];
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    for (const k of ["result", "data", "hospitals", "centers", "rows", "items"]) {
      if (Array.isArray(obj[k])) return obj[k] as ScrapedRow[];
      // One level deeper — the TinyFish envelope sometimes nests.
      if (obj[k] && typeof obj[k] === "object") {
        const inner = obj[k] as Record<string, unknown>;
        for (const k2 of ["result", "data", "hospitals", "centers", "rows", "items"]) {
          if (Array.isArray(inner[k2])) return inner[k2] as ScrapedRow[];
        }
      }
    }
  }
  if (typeof raw === "string") {
    const stripped = raw.replace(/```(?:json)?\s*|\s*```/g, "");
    const m = stripped.match(/\[[\s\S]*\]/);
    if (m) { try { return JSON.parse(m[0]) as ScrapedRow[]; } catch { /* */ } }
  }
  return [];
}

async function matchHospitalId(name: string, state: string): Promise<string | null> {
  const { data } = await supabaseService()
    .from("hospitals").select("id, name").eq("state", state);
  if (!data) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const needle = norm(name);
  for (const h of data as Array<{ id: string; name: string }>) {
    const hay = norm(h.name);
    if (hay === needle || hay.includes(needle) || needle.includes(hay)) return h.id;
  }
  return null;
}

async function ingestRun(runId: string) {
  const run = await getRun(runId);
  if (run.status !== "COMPLETED") {
    console.log(`  ${runId.slice(0,8)} status=${run.status}, skipping`);
    return { rows: 0, signals: 0 };
  }
  const rows = extractRows(run.result);
  // Figure out which state this run was for by matching the URL in the goal.
  const summaries = await listRuns();
  const summary = summaries.find((s) => s.run_id === runId);
  const goal = summary?.goal ?? "";
  const src = STATE_CAPACITY_SOURCES.find((s) => goal.includes(s.url));
  const state = src?.state ?? "??";
  if (!src) {
    console.log(`  ${runId.slice(0,8)} URL not in STATE_CAPACITY_SOURCES — skipping`);
    return { rows: rows.length, signals: 0 };
  }
  const db = supabaseService();
  let signals = 0;
  for (const r of rows) {
    if (!r.name) continue;
    const hid = await matchHospitalId(r.name, state);
    if (!hid) continue;
    const beds =
      typeof r.burn_beds_available === "number" ? r.burn_beds_available :
      typeof r.icu_beds_available === "number" ? r.icu_beds_available :
      null;
    const avail = beds == null ? "unknown" : beds > 0 ? "available" : "full";
    const { error } = await db.from("capacity_signals").insert({
      hospital_id: hid,
      available: avail,
      confidence: avail === "unknown" ? 0.3 : 0.6,
      source: "tinyfish",
      beds_available: beds,
      raw_payload: r as unknown as Record<string, unknown>,
    });
    if (!error) signals += 1;
  }
  console.log(`  ${runId.slice(0,8)} state=${state}  rows=${rows.length}  signals=${signals}`);
  return { rows: rows.length, signals };
}

async function main() {
  if (TINYFISH_DISABLED) {
    console.log("[tinyfish-ingest] disabled — see packages/voice-agents/src/tinyfish.ts");
    return;
  }
  const args = process.argv.slice(2);
  let targetIds: string[] = args;

  if (targetIds.length === 0) {
    const all = await listRuns();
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
    const { signals } = await ingestRun(id);
    total += signals;
  }
  console.log(`done — wrote ${total} capacity_signals`);
}

main().catch((err) => { console.error(err); process.exit(1); });
