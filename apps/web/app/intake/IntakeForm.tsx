"use client";

import { useState, type FormEvent } from "react";

interface RankedCandidate {
  hospitalId: string;
  name: string;
  location: { lat: number; lng: number };
  capabilityScore: number;
  transportMinutes: number;
  reasoning: string;
}

interface RoutingRecommendation {
  tier: string;
  candidates: RankedCandidate[];
  generatedAt: string;
  caseId: string;
}

const MECHANISMS = ["flame", "scald", "chemical", "electrical", "contact", "inhalation", "other"] as const;

export function IntakeForm() {
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [age, setAge] = useState("");
  const [tbsa, setTbsa] = useState("");
  const [mechanism, setMechanism] = useState<(typeof MECHANISMS)[number]>("flame");
  const [inhalation, setInhalation] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RoutingRecommendation | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLoading(true);

    try {
      const body = {
        patientLocation: { lat: Number(lat), lng: Number(lng) },
        ageYears: Number(age),
        tbsaPercent: Number(tbsa),
        mechanism,
        inhalationInjury: inhalation,
        comorbidities: [],
      };
      const endpoint = process.env.NEXT_PUBLIC_BURNROUTE_API
        ? `${process.env.NEXT_PUBLIC_BURNROUTE_API.replace(/\/$/, "")}/rank`
        : "/api/rank";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `HTTP ${res.status}`);
      } else {
        setResult(data as RoutingRecommendation);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function useMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(4));
        setLng(pos.coords.longitude.toFixed(4));
      },
      () => {},
      { enableHighAccuracy: false, timeout: 5000 },
    );
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="grid gap-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Patient latitude" hint="e.g. 46.0">
            <input
              type="number"
              step="any"
              required
              autoFocus
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              className="input"
            />
          </Field>
          <Field label="Patient longitude" hint="e.g. -107.0">
            <input
              type="number"
              step="any"
              required
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              className="input"
            />
          </Field>
        </div>
        <button type="button" onClick={useMyLocation} className="self-start text-xs text-burn-700 hover:underline">
          use my location
        </button>

        <div className="grid grid-cols-2 gap-4">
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

        <div className="flex items-center justify-between pt-2">
          <p className="text-xs text-slate-400">Tab to navigate · Enter to submit</p>
          <button
            type="submit"
            disabled={loading}
            className="rounded-md bg-burn-700 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-burn-900 disabled:opacity-60"
          >
            {loading ? "Ranking…" : "Rank centers"}
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900">Error: {error}</div>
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
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold text-slate-800">Ranked centers</h2>
        <span className="text-xs uppercase tracking-wide text-slate-400">tier {result.tier}</span>
      </div>
      {result.candidates.length === 0 && (
        <div className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-500">
          No candidates returned. Pipeline degraded to {result.tier}.
        </div>
      )}
      {result.candidates.map((c, i) => (
        <article key={c.hospitalId} className="rounded-md border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-baseline justify-between">
            <h3 className="text-base font-semibold text-slate-900">
              <span className="mr-2 text-burn-700">#{i + 1}</span>
              {c.name}
            </h3>
            <div className="text-xs text-slate-400">
              score {c.capabilityScore} · ~{c.transportMinutes} mi
            </div>
          </div>
          <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{c.reasoning}</p>
        </article>
      ))}
    </div>
  );
}
