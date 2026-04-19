// TinyFish Agent API client for state capacity dashboard scraping.
// Per Triaggent.md L551-L552 and Transport and Pirortization Spec Final.md §3.3:
// TinyFish sits at Tier-2 in the capacity cascade (cache → TinyFish → Retell →
// "call to confirm"), writing results into `capacity_signals` with a 30-min TTL.
//
// ─────────────────────────────────────────────────────────────────────────
//  WI-ONLY TIER-2 (re-enabled 2026-04-19)
//
//  Post-COVID, the public state-dashboard landscape fragmented badly. Most
//  states retired their live per-hospital feeds. The MD originally called
//  for TX/CA/NY targets but those returned inconsistent data and were
//  gated off for weeks. After a directory audit (see user research note
//  dated 2026-04-19), the only dashboard with enough cadence and content
//  to drive a real Tier-2 signal is:
//
//    https://www.dhs.wisconsin.gov/preparedness/hospital-capacity.htm
//
//  Wisconsin DHS publishes hospital capacity signals daily at 10am CDT
//  on weekdays — adult/pediatric staffed inpatient bed occupancy, ED
//  boarders, post-acute discharge bottlenecks. The data is REGIONAL, not
//  burn-specific and not per-hospital, so we fan each scrape out to the
//  three ABA-verified Wisconsin burn centers with lower confidence
//  (0.35) and leave Retell as the final burn-bed confirmation step.
//
//  To disable again (e.g. if the DHS page structure changes): flip
//  TINYFISH_DISABLED to true. The whole pipeline (sweep script, ingest
//  helper, capacity-worker Lambda) reads this flag.
// ─────────────────────────────────────────────────────────────────────────
export const TINYFISH_DISABLED = false;

// Host is still agent.tinyfish.ai. Endpoint path migrated from /v1/runs
// (deprecated, now returns 405) to /v1/automation/run (sync) or
// /v1/automation/run-async (poll). See https://docs.tinyfish.ai/agent-api.
// Auth is still the X-API-Key header — Clerk only protects the dashboard
// root, not the /v1/automation/* API surface.
const TINYFISH_BASE = "https://agent.tinyfish.ai/v1/automation";
// The runs-index endpoint lives at a different base path than /automation.
const TINYFISH_RUNS = "https://agent.tinyfish.ai/v1/runs";

export interface TinyFishRunRequest {
  url: string;
  goal: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
}

// The /run endpoint returns a nested envelope. Confirmed shape as of 2026-04:
// { run_id, status: "COMPLETED", started_at, finished_at, num_of_steps,
//   result: { message: string, data: T }, schema_validation, error }
// Our existing callers expect { run_id, status, data } — we project the
// underlying response into that shape so downstream code doesn't change.
interface RawRunResponse<T = unknown> {
  run_id?: string;
  status?: string;
  result?: { message?: string; data?: T } | T;
  data?: T;
  error?: string | null;
  started_at?: string;
  finished_at?: string;
}

export interface TinyFishRunResult<T = unknown> {
  run_id: string;
  status: "completed" | "running" | "failed" | "timeout";
  data: T | null;
  duration_ms?: number;
  error?: string;
}

export async function runAgent<T = unknown>(req: TinyFishRunRequest): Promise<TinyFishRunResult<T>> {
  // TINYFISH_FORCE_ENABLE=1 lets one-off scripts (e.g. scrape-regions-burn)
  // opt back in without flipping the module-wide flag that the capacity
  // worker Lambda also imports.
  const forceEnabled = process.env.TINYFISH_FORCE_ENABLE === "1";
  if (TINYFISH_DISABLED && !forceEnabled) {
    return { run_id: "", status: "failed", data: null, error: "tinyfish disabled — see packages/voice-agents/src/tinyfish.ts" };
  }
  const apiKey = process.env.TINYFISH_API_KEY;
  if (!apiKey) throw new Error("TINYFISH_API_KEY not set");

  // State dashboards can take 2-3 minutes because the agent navigates through
  // linked sub-pages. Sync /run blocks the HTTP connection the entire time,
  // which in practice causes Node's undici to drop the socket with
  // "fetch failed". We submit asynchronously and poll.
  const body: Record<string, unknown> = { url: req.url, goal: req.goal };
  if (req.schema) body.output_schema = req.schema;
  if (req.timeoutMs) body.timeout_seconds = Math.ceil(req.timeoutMs / 1000);

  const submit = await fetch(`${TINYFISH_BASE}/run-async`, {
    method: "POST",
    headers: { "X-API-Key": apiKey, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!submit.ok) {
    const err = await submit.text();
    throw new Error(`tinyfish run-async ${submit.status}: ${err.slice(0, 240)}`);
  }
  const submitJson = (await submit.json()) as { run_id?: string };
  const runId = submitJson.run_id;
  if (!runId) throw new Error(`tinyfish run-async returned no run_id: ${JSON.stringify(submitJson).slice(0, 200)}`);

  // Poll every 5s up to the client timeout. TinyFish statuses:
  // RUNNING | COMPLETED | FAILED | CANCELLED | TIMEOUT.
  const deadline = Date.now() + (req.timeoutMs ?? 300_000);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const poll = await fetch(`${TINYFISH_RUNS}/${runId}`, {
      method: "GET",
      headers: { "X-API-Key": apiKey },
    });
    if (!poll.ok) {
      const err = await poll.text();
      throw new Error(`tinyfish poll ${poll.status}: ${err.slice(0, 200)}`);
    }
    const raw = (await poll.json()) as RawRunResponse<T>;
    const status = normalizeStatus(raw.status);
    if (status === "running") continue;
    return projectResult(raw, runId, status);
  }
  return { run_id: runId, status: "timeout", data: null, error: "client poll timeout" };
}

function projectResult<T>(raw: RawRunResponse<T>, runId: string, status: TinyFishRunResult["status"]): TinyFishRunResult<T> {
  // Unwrap the envelope. TinyFish nests the agent's output under .result —
  // which itself is sometimes {message, data} (simple goals) and sometimes
  // {result: [...]} (when the goal asked for a JSON array).
  let data: T | null = null;
  const r = raw.result;
  if (r && typeof r === "object") {
    const obj = r as Record<string, unknown>;
    if ("data" in obj) data = obj.data as T;
    else if ("result" in obj) data = obj.result as T;
    else data = r as T;
  } else if (r !== undefined) {
    data = r as T;
  } else if (raw.data !== undefined) {
    data = raw.data;
  }
  return {
    run_id: raw.run_id ?? runId,
    status,
    data,
    error: raw.error ?? undefined,
  };
}

function normalizeStatus(s: string | undefined): TinyFishRunResult["status"] {
  if (!s) return "completed";
  const x = s.toLowerCase();
  if (x === "completed" || x === "success" || x === "succeeded") return "completed";
  if (x === "running" || x === "pending" || x === "in_progress") return "running";
  if (x === "timeout" || x === "timed_out") return "timeout";
  return "failed";
}

// Only one state dashboard is live Tier-2 right now — Wisconsin DHS. When a
// scrape produces no usable rows, the cascade falls through to Retell per
// Transport and Pirortization Spec Final.md §3.3.
export interface StateCapacitySource {
  state: string;
  url: string;
  goal: string;
}

export const STATE_CAPACITY_SOURCES: StateCapacitySource[] = [
  {
    state: "WI",
    url: "https://www.dhs.wisconsin.gov/preparedness/hospital-capacity.htm",
    goal:
      [
        "Go to the Wisconsin DHS Hospital Capacity dashboard. The dashboard has three tabs: \"Emergency Department Boarders\", \"Hospital Occupancy\", and \"Pending Post-Acute Discharge\". Visit each tab in turn so you can read all three signals off the latest report date shown in the date filter.",
        "On the \"Emergency Department Boarders\" tab, read the per-HERC-region ED boarder counts off the Wisconsin map.",
        "On the \"Hospital Occupancy\" tab, read the statewide \"Adult Inpatient Occupancy\" and \"Pediatric Inpatient Occupancy\" horizontal bar values (as a percent of 100%). If the Region filter lets you pick a specific HERC region, capture per-region values too.",
        "Return a single JSON array (no prose, no markdown fences). Each array element must be an object with these fields:",
        "- report_date: ISO date string (latest reporting date shown on the page).",
        "- region: string (HERC / DHS region label shown on the row, or \"statewide\" if only statewide totals are visible).",
        "- granularity: \"regional\" if the row represents an aggregated region/state, \"hospital\" if a specific hospital row is visible.",
        "- hospital_name: string or null (only populated when granularity is \"hospital\").",
        "- adult_bed_occupancy_pct: number (0-100) or null — adult staffed inpatient bed occupancy read off the Hospital Occupancy tab's adult bar.",
        "- pediatric_bed_occupancy_pct: number (0-100) or null — pediatric staffed inpatient bed occupancy read off the Hospital Occupancy tab's pediatric bar.",
        "- ed_boarders: integer or null — ED Boarders count shown on the ED Boarders tab map for this region.",
        "- capacity_strain: boolean — true when the dashboard explicitly flags limited bed availability / capacity strain for this row.",
        "Always include a statewide row (region = \"statewide\") even if only the Hospital Occupancy bars are readable — that row drives the per-hospital beds-available estimate.",
      ].join("\n"),
  },
];

// ─────────────────────────────────────────────────────────────────────────
// Shared ingest: normalize a TinyFish scrape into capacity_signals rows.
// Invoked from scripts/run-tinyfish-sweep.ts, scripts/ingest-tinyfish-runs.ts,
// and services/capacity-worker/src/index.ts so the WI regional fan-out logic
// lives in exactly one place.
// ─────────────────────────────────────────────────────────────────────────
import { supabaseService } from "@triaggent/shared";

export interface ScrapedRow {
  // Regional/state-level fields (WI DHS).
  report_date?: string | null;
  region?: string | null;
  granularity?: "regional" | "hospital" | null;
  adult_bed_occupancy_pct?: number | null;
  pediatric_bed_occupancy_pct?: number | null;
  ed_boarders?: number | null;
  capacity_strain?: boolean | null;
  // Per-hospital fields (kept for forward compatibility with future feeds).
  hospital_name?: string | null;
  name?: string | null;
  address?: string | null;
  contact_phone?: string | null;
  burn_beds_available?: number | null;
  icu_beds_available?: number | null;
  staffed_beds?: number | null;
}

type Availability = "available" | "full" | "unknown";

function deriveRegionalAvailability(row: ScrapedRow): { available: Availability; confidence: number } {
  const adult = typeof row.adult_bed_occupancy_pct === "number" ? row.adult_bed_occupancy_pct : null;
  const peds = typeof row.pediatric_bed_occupancy_pct === "number" ? row.pediatric_bed_occupancy_pct : null;
  const boarders = typeof row.ed_boarders === "number" ? row.ed_boarders : null;
  const strain = row.capacity_strain === true;

  const strained = strain || (boarders != null && boarders > 0) || (adult != null && adult >= 95);
  if (strained) return { available: "full", confidence: 0.35 };
  if (adult != null || peds != null || boarders != null) return { available: "available", confidence: 0.35 };
  return { available: "unknown", confidence: 0.2 };
}

function deriveHospitalAvailability(row: ScrapedRow): { available: Availability; confidence: number } {
  const burn = typeof row.burn_beds_available === "number" ? row.burn_beds_available : null;
  const icu = typeof row.icu_beds_available === "number" ? row.icu_beds_available : null;
  const beds = burn ?? icu;
  if (beds == null) return { available: "unknown", confidence: 0.2 };
  return { available: beds > 0 ? "available" : "full", confidence: 0.55 };
}

async function matchHospitalId(name: string, state: string): Promise<string | null> {
  const { data } = await supabaseService()
    .from("hospitals")
    .select("id, name")
    .eq("state", state);
  if (!data) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const needle = norm(name);
  for (const h of data as Array<{ id: string; name: string }>) {
    const hay = norm(h.name);
    if (hay === needle || hay.includes(needle) || needle.includes(hay)) return h.id;
  }
  return null;
}

interface FanoutTarget {
  id: string;
  beds_total: number | null;
}

async function abaBurnFanoutTargets(state: string): Promise<FanoutTarget[]> {
  // All ABA-verified burn centers in the given state. Regional signals
  // fan out to every one of these with matching availability/confidence.
  // We also pull beds_total so the regional fan-out can turn a statewide
  // occupancy % into a per-hospital beds_available estimate (demo-grade —
  // assumes the statewide avg applies uniformly to every burn center).
  const { data } = await supabaseService()
    .from("hospital_capabilities")
    .select("hospital_id, hospitals!inner(id, state, beds_total)")
    .eq("capability_tag", "aba_verified_burn")
    .eq("hospitals.state", state);
  if (!data) return [];
  const seen = new Map<string, FanoutTarget>();
  for (const r of data as Array<{ hospital_id: string; hospitals?: { beds_total?: number | null } }>) {
    if (!r.hospital_id || seen.has(r.hospital_id)) continue;
    const bedsTotal = typeof r.hospitals?.beds_total === "number" ? r.hospitals.beds_total : null;
    seen.set(r.hospital_id, { id: r.hospital_id, beds_total: bedsTotal });
  }
  return [...seen.values()];
}

function estimateBedsAvailable(row: ScrapedRow, bedsTotal: number | null): number | null {
  // Demo-grade estimate: apply the statewide adult inpatient occupancy to
  // each hospital's total staffed bed count. Pediatric is only used when
  // adult is missing — burn transfers are overwhelmingly adult.
  if (bedsTotal == null || bedsTotal <= 0) return null;
  const occ =
    typeof row.adult_bed_occupancy_pct === "number" ? row.adult_bed_occupancy_pct :
    typeof row.pediatric_bed_occupancy_pct === "number" ? row.pediatric_bed_occupancy_pct :
    null;
  if (occ == null) return null;
  const clamped = Math.max(0, Math.min(100, occ));
  return Math.max(0, Math.round(bedsTotal * (1 - clamped / 100)));
}

function pickLatest(rows: ScrapedRow[]): ScrapedRow | null {
  const first = rows[0];
  if (!first) return null;
  const withDate = rows.filter((r) => typeof r.report_date === "string" && r.report_date);
  if (withDate.length === 0) return first;
  return withDate.reduce<ScrapedRow>((latest, r) =>
    (r.report_date ?? "") > (latest.report_date ?? "") ? r : latest,
  withDate[0] as ScrapedRow);
}

export interface IngestSummary {
  hospitals: number;   // number of hospitals targeted (fan-out for regional)
  signals: number;     // number of capacity_signals rows written
  granularity: "regional" | "hospital" | "mixed" | "empty";
}

export async function ingestScrapedRows(
  src: StateCapacitySource,
  rows: ScrapedRow[],
): Promise<IngestSummary> {
  if (rows.length === 0) return { hospitals: 0, signals: 0, granularity: "empty" };

  const regional = rows.filter((r) => (r.granularity ?? "regional") === "regional" && !r.hospital_name && !r.name);
  const perHospital = rows.filter((r) => r.granularity === "hospital" || r.hospital_name || r.name);

  const db = supabaseService();
  let signals = 0;
  let hospitals = 0;
  let sawRegional = false;
  let sawHospital = false;

  // Regional fan-out: pick the newest regional row, apply to every ABA
  // burn center in the state. Prefer a "statewide" row for the occupancy
  // bars (WI DHS shows adult/peds occupancy as statewide bars on the
  // Hospital Occupancy tab) so the beds-available estimate isn't skewed
  // by whichever HERC row happened to sort last.
  if (regional.length > 0) {
    const statewide = regional.find((r) => (r.region ?? "").toLowerCase() === "statewide");
    const latest = statewide ?? pickLatest(regional);
    if (latest) {
      sawRegional = true;
      const { available, confidence } = deriveRegionalAvailability(latest);
      const targets = await abaBurnFanoutTargets(src.state);
      hospitals += targets.length;
      for (const target of targets) {
        const bedsAvailable = estimateBedsAvailable(latest, target.beds_total);
        const { error } = await db.from("capacity_signals").insert({
          hospital_id: target.id,
          available,
          confidence,
          source: "tinyfish",
          beds_available: bedsAvailable,
          raw_payload: {
            granularity: "regional",
            report_date: latest.report_date ?? null,
            region: latest.region ?? "statewide",
            source_url: src.url,
            adult_bed_occupancy_pct: latest.adult_bed_occupancy_pct ?? null,
            pediatric_bed_occupancy_pct: latest.pediatric_bed_occupancy_pct ?? null,
            ed_boarders: latest.ed_boarders ?? null,
            capacity_strain: latest.capacity_strain ?? null,
            beds_total: target.beds_total,
            beds_available_estimate_basis: "statewide_adult_occupancy_x_beds_total",
          },
        });
        if (!error) signals += 1;
      }
    }
  }

  // Per-hospital rows (kept as forward-compat path; WI DHS won't hit this
  // today but a future EMResource feed could).
  for (const row of perHospital) {
    const name = row.hospital_name ?? row.name;
    if (!name) continue;
    sawHospital = true;
    const hospitalId = await matchHospitalId(name, src.state);
    if (!hospitalId) continue;
    hospitals += 1;
    const { available, confidence } = deriveHospitalAvailability(row);
    const beds =
      typeof row.burn_beds_available === "number" ? row.burn_beds_available :
      typeof row.icu_beds_available === "number" ? row.icu_beds_available :
      null;
    const { error } = await db.from("capacity_signals").insert({
      hospital_id: hospitalId,
      available,
      confidence,
      source: "tinyfish",
      beds_available: beds,
      raw_payload: {
        granularity: "hospital",
        source_url: src.url,
        ...row,
      } as unknown as Record<string, unknown>,
    });
    if (!error) signals += 1;
  }

  const granularity: IngestSummary["granularity"] =
    sawRegional && sawHospital ? "mixed" :
    sawRegional ? "regional" :
    sawHospital ? "hospital" :
    "empty";
  return { hospitals, signals, granularity };
}

// Loose extractor used by ingest scripts: TinyFish sometimes returns the
// JSON array inside a code fence, inside a string, or nested under a key.
export function coerceRows(raw: unknown): ScrapedRow[] {
  if (Array.isArray(raw)) return raw as ScrapedRow[];
  if (typeof raw === "string") {
    const stripped = raw.replace(/```(?:json)?\s*|\s*```/g, "");
    const match = stripped.match(/\[[\s\S]*\]/);
    if (match) {
      try { return JSON.parse(match[0]) as ScrapedRow[]; } catch { /* fall through */ }
    }
  }
  if (raw && typeof raw === "object") {
    const any = raw as Record<string, unknown>;
    for (const key of ["hospitals", "centers", "rows", "data", "items", "result"]) {
      if (Array.isArray(any[key])) return any[key] as ScrapedRow[];
      if (any[key] && typeof any[key] === "object") {
        const inner = any[key] as Record<string, unknown>;
        for (const k2 of ["hospitals", "centers", "rows", "data", "items", "result"]) {
          if (Array.isArray(inner[k2])) return inner[k2] as ScrapedRow[];
        }
      }
    }
  }
  return [];
}
