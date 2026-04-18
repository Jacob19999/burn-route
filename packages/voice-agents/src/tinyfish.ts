// TinyFish Agent API client for state capacity dashboard scraping.
// Per Triaggent.md L551-L552: "Identify three public state capacity dashboards
// (Texas, California, New York) for TinyFish" and write results to
// `capacity_signals` with 30-min TTL.
//
// ─────────────────────────────────────────────────────────────────────────
//  DISABLED 2026-04-18 — post-COVID the public state-dashboard landscape
//  fragmented badly (see research note below). Most states retired their
//  live per-hospital feeds; only NY / FL-AHCA / MA still publish with
//  enough cadence to matter. The TinyFish code works but the data we get
//  back is inconsistent, which is making demo capacity badges unreliable.
//
//  For now we rely on:
//    (a) pre-seeded capacity_signals from scripts/prep-demo.ts, and
//    (b) Retell outbound calls as the live fallback.
//
//  To re-enable: flip TINYFISH_DISABLED to false. The whole pipeline
//  (sweep script, ingest helper, capacity-worker Lambda) reads this flag.
// ─────────────────────────────────────────────────────────────────────────
export const TINYFISH_DISABLED = true;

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
  if (TINYFISH_DISABLED) {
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

// The three state dashboards per MD. URLs chosen for availability of some
// public hospital/bed data — when real capacity isn't posted publicly the agent
// returns an empty list and the cascade falls through to Retell.
export interface StateCapacitySource {
  state: string;
  url: string;
  goal: string;
}

export const STATE_CAPACITY_SOURCES: StateCapacitySource[] = [
  {
    state: "TX",
    url: "https://www.dshs.texas.gov/ems-trauma-systems/trauma-service-areas/trauma-service-area-q-strac",
    goal:
      "For each designated burn center or Level 1 trauma center listed on this page or its linked regional dashboards, return an array of objects with fields: name (string), address (string), burn_beds_available (number or null), contact_phone (string or null), observed_at (ISO timestamp). If no live bed counts are present, return the list with burn_beds_available = null.",
  },
  {
    state: "CA",
    // The CHHS dataset search page is an index of datasets, not a hospital
    // roster — switched to the Licensed & Certified Healthcare Facilities
    // listing which actually enumerates hospitals.
    url: "https://data.chhs.ca.gov/dataset/profiles-of-california-s-acute-care-hospitals",
    goal:
      "Identify every ABA-verified burn center, Level 1 trauma center, or Level 2 trauma center in California listed on this page or its linked facility roster. Return an array of objects with fields: name, address (city + state), county (if shown), contact_phone (if shown), staffed_beds (number or null), icu_beds_available (number or null).",
  },
  {
    state: "NY",
    url: "https://www.health.ny.gov/statistics/sparcs/",
    goal:
      "Locate the most recent New York State hospital bed availability report linked from this page. Return for each hospital: name, county, certified_beds (number), icu_beds_available (number or null), report_date (ISO date).",
  },
];
