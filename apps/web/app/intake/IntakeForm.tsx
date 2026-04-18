"use client";

import { useState, useCallback, type FormEvent } from "react";
import dynamic from "next/dynamic";

const RouteMap = dynamic(() => import("./RouteMap").then((m) => m.RouteMap), {
  ssr: false,
  loading: () => (
    <div className="h-80 w-full animate-pulse rounded-md border border-slate-200 bg-slate-50" />
  ),
});

const TurnstileWidget = dynamic(() => import("./TurnstileWidget").then((m) => m.TurnstileWidget), {
  ssr: false,
});

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

interface RankedCandidate {
  hospitalId: string;
  name: string;
  location: { lat: number; lng: number };
  capabilityScore: number;
  transportMinutes: number;
  transportMode: "ground" | "air";
  reasoning: string;
  capacityConfidence?: number;
  capacityAvailable?: string;
  bedsAvailable?: number | null;
  bedsSufficient?: boolean | null;
  callToConfirm?: boolean;
}

interface RoutingRecommendation {
  tier: string;
  candidates: RankedCandidate[];
  generatedAt: string;
  caseId: string;
  patientLocation?: { lat: number; lng: number; source?: string };
  patientCount?: number;
  cohortSummary?: { patientCount: number; cohortFitsTop1: boolean; top3CombinedBeds: number };
}

const MECHANISMS = ["flame", "scald", "chemical", "electrical", "contact", "inhalation", "other"] as const;
type LocationMode = "zip" | "city" | "address";

// Short comorbidity checklist per MD L86 ("any relevant comorbidities from
// a short checklist"). Labels map directly to the tags the burn pack and
// Claude reasoning already understand.
const COMORBIDITIES: Array<{ value: string; label: string }> = [
  { value: "diabetes", label: "Diabetes" },
  { value: "cardiac", label: "Cardiac disease" },
  { value: "renal", label: "CKD / renal insufficiency" },
  { value: "immunosuppression", label: "Immunosuppression" },
  { value: "pregnancy", label: "Pregnancy" },
  { value: "anticoagulation", label: "Anticoagulation" },
];

export function IntakeForm() {
  const [mode, setMode] = useState<LocationMode>("zip");
  const [zip, setZip] = useState("");
  const [city, setCity] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [address, setAddress] = useState("");

  const [patientCount, setPatientCount] = useState("1");
  const [age, setAge] = useState("");
  const [tbsa, setTbsa] = useState("");
  const [mechanism, setMechanism] = useState<(typeof MECHANISMS)[number]>("flame");
  const [inhalation, setInhalation] = useState(false);
  const [comorbidities, setComorbidities] = useState<Set<string>>(new Set());
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const onTurnstile = useCallback((t: string) => setTurnstileToken(t), []);

  function toggleComorb(v: string) {
    setComorbidities((prev) => {
      const next = new Set(prev);
      if (next.has(v)) next.delete(v); else next.add(v);
      return next;
    });
  }

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RoutingRecommendation | null>(null);

  function patientLocationPayload() {
    if (mode === "zip") return { zip };
    if (mode === "city") return { city, state: stateCode.toUpperCase() };
    return { address };
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const body = {
        patientLocation: patientLocationPayload(),
        ageYears: Number(age),
        tbsaPercent: Number(tbsa),
        mechanism,
        inhalationInjury: inhalation,
        comorbidities: Array.from(comorbidities),
        patientCount: Math.max(1, Number(patientCount) || 1),
      };
      const endpoint = process.env.NEXT_PUBLIC_TRIAGGENT_API
        ? `${process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "")}/rank`
        : "/api/rank";
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (turnstileToken) headers["x-triaggent-turnstile"] = turnstileToken;
      const res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? `HTTP ${res.status}`);
      else setResult(data as RoutingRecommendation);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function useMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        // Reverse-geocode to a ZIP via the Census geographies endpoint.
        try {
          const url = `https://geocoding.geo.census.gov/geocoder/geographies/coordinates?x=${pos.coords.longitude}&y=${pos.coords.latitude}&benchmark=Public_AR_Current&vintage=Current_Current&format=json`;
          const r = await fetch(url);
          const j = (await r.json()) as { result?: { geographies?: { "2020 Census ZIP Code Tabulation Areas"?: Array<{ GEOID: string }> } } };
          const zipHit = j.result?.geographies?.["2020 Census ZIP Code Tabulation Areas"]?.[0]?.GEOID;
          if (zipHit) {
            setMode("zip");
            setZip(zipHit);
            return;
          }
        } catch { /* ignore */ }
      },
      () => {},
      { enableHighAccuracy: false, timeout: 5000 },
    );
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="grid gap-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <div>
          <div className="mb-2 text-sm font-medium text-slate-700">Patient location</div>
          <div className="mb-3 inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {(["zip", "city", "address"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded px-3 py-1.5 capitalize transition ${
                  mode === m ? "bg-white shadow text-slate-900" : "text-slate-500 hover:text-slate-700"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          {mode === "zip" && (
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{5}"
                maxLength={5}
                required
                autoFocus
                placeholder="e.g. 59101"
                value={zip}
                onChange={(e) => setZip(e.target.value)}
                className="input flex-1"
              />
              <button
                type="button"
                onClick={useMyLocation}
                className="rounded-md border border-slate-200 px-3 py-2 text-xs text-burn-700 hover:bg-slate-50"
              >
                use my location
              </button>
            </div>
          )}
          {mode === "city" && (
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                placeholder="City"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="input col-span-2"
              />
              <input
                type="text"
                required
                placeholder="ST"
                maxLength={2}
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                className="input uppercase"
              />
            </div>
          )}
          {mode === "address" && (
            <input
              type="text"
              required
              placeholder="123 Main St, Billings, MT 59101"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="input"
            />
          )}
        </div>

        <div className="grid grid-cols-3 gap-4">
          <Field label="Age (years)">
            <input
              type="number"
              min={0}
              max={120}
              required
              value={age}
              onChange={(e) => setAge(e.target.value)}
              className="input"
            />
          </Field>
          <Field label="TBSA %">
            <input
              type="number"
              min={0}
              max={100}
              step="0.5"
              required
              value={tbsa}
              onChange={(e) => setTbsa(e.target.value)}
              className="input"
            />
          </Field>
          <Field label="# patients" hint="mass-casualty">
            <input
              type="number"
              min={1}
              max={50}
              required
              value={patientCount}
              onChange={(e) => setPatientCount(e.target.value)}
              className="input"
            />
          </Field>
        </div>

        <Field label="Mechanism">
          <select
            value={mechanism}
            onChange={(e) => setMechanism(e.target.value as (typeof MECHANISMS)[number])}
            className="input"
          >
            {MECHANISMS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={inhalation}
            onChange={(e) => setInhalation(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-burn-500 focus:ring-burn-500"
          />
          <span>Inhalation injury suspected or confirmed</span>
        </label>

        <fieldset className="grid gap-2 text-sm">
          <legend className="font-medium text-slate-700">Comorbidities (check all that apply)</legend>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            {COMORBIDITIES.map((c) => (
              <label key={c.value} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={comorbidities.has(c.value)}
                  onChange={() => toggleComorb(c.value)}
                  className="h-4 w-4 rounded border-slate-300 text-burn-500 focus:ring-burn-500"
                />
                <span>{c.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {TURNSTILE_SITE_KEY && (
          <TurnstileWidget siteKey={TURNSTILE_SITE_KEY} onToken={onTurnstile} />
        )}

        <div className="flex items-center justify-between pt-2">
          <p className="text-xs text-slate-400">Tab to navigate · Enter to submit</p>
          <button
            type="submit"
            disabled={loading || (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)}
            className="rounded-md bg-burn-700 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-burn-900 disabled:opacity-60"
          >
            {loading ? "Ranking…" : "Rank centers"}
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          Error: {error}
        </div>
      )}

      {result && <Results result={result} />}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium text-slate-700">
        {label}
        {hint && <span className="ml-2 text-xs text-slate-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function Results({ result }: { result: RoutingRecommendation }) {
  const banner = tierBanner(result.tier);
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold text-slate-800">Ranked centers</h2>
        <span className="text-xs uppercase tracking-wide text-slate-400">tier {result.tier}</span>
      </div>
      {banner && (
        <div className={`rounded-md border p-3 text-sm ${banner.className}`}>
          <strong>{banner.title}</strong> — {banner.body}
        </div>
      )}
      {result.cohortSummary && result.cohortSummary.patientCount > 1 && !result.cohortSummary.cohortFitsTop1 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <strong>Mass-casualty split required</strong> — {result.cohortSummary.patientCount} patients requested.
          Top center cannot take all. Top 3 combined have {result.cohortSummary.top3CombinedBeds} bed{result.cohortSummary.top3CombinedBeds === 1 ? "" : "s"} —
          split the cohort or call ahead to surge.
        </div>
      )}
      {result.candidates.length === 0 && (
        <div className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-500">
          No candidates returned. Pipeline degraded to {result.tier}.
        </div>
      )}
      {result.patientLocation && result.candidates.some((c) => c.location.lat) && (
        <RouteMap patient={result.patientLocation} candidates={result.candidates} />
      )}
      {result.candidates.map((c, i) => (
        <article key={c.hospitalId} className="rounded-md border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-baseline justify-between">
            <h3 className="text-base font-semibold text-slate-900">
              <span className="mr-2 text-burn-700">#{i + 1}</span>
              {c.name}
            </h3>
            <div className="text-xs text-slate-400">
              score {c.capabilityScore} · ~{c.transportMinutes} min {c.transportMode}
            </div>
          </div>
          <div className="mt-1 flex gap-2 text-xs">
            <CapacityBadge cand={c} patientCount={result.patientCount ?? 1} />
          </div>
          <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{c.reasoning}</p>
        </article>
      ))}
    </div>
  );
}

function tierBanner(tier: string): { title: string; body: string; className: string } | null {
  if (tier === "B_partial_match") {
    return {
      title: "No ideal match",
      body: "Closest capable facilities shown — call to confirm capacity before transfer.",
      className: "border-amber-200 bg-amber-50 text-amber-900",
    };
  }
  if (tier === "C_no_clinical_params") {
    return {
      title: "Location only",
      body: "No clinical parameters provided. Ranked by proximity. Complete clinical fields to get a criteria-based match.",
      className: "border-sky-200 bg-sky-50 text-sky-900",
    };
  }
  if (tier === "D_edge_cached_fallback") {
    return {
      title: "System degraded",
      body: "These are national reference centers — confirm capacity by phone before transfer.",
      className: "border-red-200 bg-red-50 text-red-900",
    };
  }
  return null;
}

function CapacityBadge({ cand, patientCount }: { cand: RankedCandidate; patientCount: number }) {
  const beds = cand.bedsAvailable;
  const sufficient = cand.bedsSufficient;
  // Prefer the explicit bed count when we have one — it's much more useful
  // than the binary available/full when the cohort is >1 patient.
  if (typeof beds === "number") {
    if (sufficient) {
      return (
        <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
          {beds} bed{beds === 1 ? "" : "s"} available{patientCount > 1 ? ` / ${patientCount} needed` : ""}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-red-700">
        {beds} bed{beds === 1 ? "" : "s"} / {patientCount} needed — insufficient
      </span>
    );
  }
  const avail = cand.capacityAvailable;
  if (avail === "available") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
        beds available ({Math.round((cand.capacityConfidence ?? 0) * 100)}% confidence)
      </span>
    );
  }
  if (avail === "full") {
    return (
      <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-red-700">
        no beds available
      </span>
    );
  }
  if (cand.callToConfirm) {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">
        call to confirm
      </span>
    );
  }
  return null;
}
