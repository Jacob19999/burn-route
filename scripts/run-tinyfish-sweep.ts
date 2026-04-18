import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(process.cwd(), "../.env.local") });

import { supabaseService } from "@triaggent/shared";
import { runAgent, STATE_CAPACITY_SOURCES, TINYFISH_DISABLED } from "@triaggent/voice-agents";

// Sweep the three MD-specified state capacity dashboards (TX/CA/NY) via
// TinyFish and upsert fresh capacity_signals.  Invoked on a schedule in
// production (EventBridge every 30 min once Hour 17-20 wiring lands); for
// hackathon it's called manually via `pnpm run-tinyfish-sweep`.

interface ScrapedRow {
  name: string;
  address?: string | null;
  burn_beds_available?: number | null;
  icu_beds_available?: number | null;
  staffed_beds?: number | null;
  contact_phone?: string | null;
}

async function matchHospitalId(name: string, state: string): Promise<string | null> {
  // Loose substring match against synthetic/NIRD hospitals in the state.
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

// Our TinyFish plan can't use output_schema (403 FORBIDDEN). Instead we
// tell the agent to emit a JSON array in its free-text answer and we
// extract it below. More fragile than typed output but works today.
function coerceRows(raw: unknown): ScrapedRow[] {
  if (Array.isArray(raw)) return raw as ScrapedRow[];
  if (typeof raw === "string") {
    // Strip ```json fences if present, then find first [ ... ] block.
    const stripped = raw.replace(/```(?:json)?\s*|\s*```/g, "");
    const match = stripped.match(/\[[\s\S]*\]/);
    if (match) {
      try { return JSON.parse(match[0]) as ScrapedRow[]; } catch { /* fall through */ }
    }
  }
  if (raw && typeof raw === "object") {
    const any = raw as Record<string, unknown>;
    for (const key of ["hospitals", "centers", "rows", "data", "items"]) {
      if (Array.isArray(any[key])) return any[key] as ScrapedRow[];
    }
  }
  return [];
}

async function sweepSource(src: (typeof STATE_CAPACITY_SOURCES)[number]) {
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
    return { state: src.state, hospitals: 0, signals: 0 };
  }
  if (result.status !== "completed" || !result.data) {
    console.log(`  non-completed status: ${result.status}${result.error ? " — " + result.error : ""}`);
    return { state: src.state, hospitals: 0, signals: 0 };
  }

  const rows = coerceRows(result.data);
  if (rows.length === 0) {
    const preview = typeof result.data === "string" ? result.data.slice(0, 200) : JSON.stringify(result.data).slice(0, 200);
    console.log(`  agent returned non-array payload. preview: ${preview}`);
  }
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
  console.log(`  parsed ${rows.length} rows, wrote ${signals} capacity_signals`);
  return { state: src.state, hospitals: rows.length, signals };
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
