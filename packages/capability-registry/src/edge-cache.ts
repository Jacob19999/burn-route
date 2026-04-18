import type { RankedCandidate } from "@triaggent/shared";
import edgeData from "@triaggent/shared/edge-cache.json" with { type: "json" };

// Tier D edge-cache provider per Triaggent.md L629-632.
// Returns a static national fallback list (top 10 ABA-verified burn centers
// + top 5 Level 1 trauma per state if state hinted via env). No DB calls.

interface StaticHospital {
  id: string;
  name: string;
  phone: string | null;
  state: string | null;
  city: string | null;
  capability: string;
}

interface EdgeData {
  generatedAt: string;
  nationalAbaBurnCenters: StaticHospital[];
  level1TraumaByState: Record<string, StaticHospital[]>;
}

function toCandidate(h: StaticHospital): RankedCandidate {
  const contact = h.phone ? ` Call ${h.phone}` : "";
  return {
    hospitalId: h.id,
    name: h.name,
    location: { lat: 0, lng: 0 },
    capabilityScore: 0,
    capacityConfidence: 0,
    transportMinutes: 0,
    transportMode: "ground",
    reasoning: `${h.name} — ${h.city ?? "?"}, ${h.state ?? "?"} (${h.capability}).${contact} Tier D fallback: system degraded, confirm capacity by phone before transfer.`,
  };
}

export function edgeCacheProvider(opts?: { stateHint?: string }): () => Promise<RankedCandidate[]> {
  return async () => {
    const data = edgeData as EdgeData;
    const out: RankedCandidate[] = [];
    for (const h of data.nationalAbaBurnCenters) out.push(toCandidate(h));
    const st = opts?.stateHint;
    if (st) {
      const stateList = data.level1TraumaByState[st] ?? [];
      for (const h of stateList) out.push(toCandidate(h));
    }
    return out;
  };
}
