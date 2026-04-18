// TinyFish Agent API client for state capacity dashboard scraping.
// Per Triaggent.md L551-L552: "Identify three public state capacity dashboards
// (Texas, California, New York) for TinyFish" and write results to
// `capacity_signals` with 30-min TTL.

const TINYFISH_BASE = "https://agent.tinyfish.ai/v1";

export interface TinyFishRunRequest {
  url: string;
  goal: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface TinyFishRunResult<T = unknown> {
  run_id: string;
  status: "completed" | "running" | "failed" | "timeout";
  data: T | null;
  duration_ms?: number;
  error?: string;
}

export async function runAgent<T = unknown>(req: TinyFishRunRequest): Promise<TinyFishRunResult<T>> {
  const apiKey = process.env.TINYFISH_API_KEY;
  if (!apiKey) throw new Error("TINYFISH_API_KEY not set");

  const res = await fetch(`${TINYFISH_BASE}/runs`, {
    method: "POST",
    headers: { "X-API-Key": apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      url: req.url,
      goal: req.goal,
      output_schema: req.schema,
      timeout_seconds: Math.ceil((req.timeoutMs ?? 60_000) / 1000),
      wait: true, // block until complete (or timeout)
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`tinyfish run ${res.status}: ${err}`);
  }

  return (await res.json()) as TinyFishRunResult<T>;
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
    url: "https://data.chhs.ca.gov/dataset?q=hospital+capacity",
    goal:
      "Find the most recent California hospital bed capacity dataset or dashboard linked from this page and return for each hospital: name, address, county, staffed_beds (number or null), icu_beds_available (number or null). Prefer data updated within the last 7 days.",
  },
  {
    state: "NY",
    url: "https://www.health.ny.gov/statistics/sparcs/",
    goal:
      "Locate the most recent New York State hospital bed availability report linked from this page. Return for each hospital: name, county, certified_beds (number), icu_beds_available (number or null), report_date (ISO date).",
  },
];
