"use client";

import { useState, useCallback, useMemo, useEffect, useRef, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { resolveZip, splitZipEntry, type SplitZipOption } from "@triaggent/shared/geocode";
import { MnTransferModal } from "./MnTransferModal";

const RouteMap = dynamic(() => import("./RouteMap").then((m) => m.RouteMap), {
  ssr: false,
  loading: () => (
    <div className="h-80 w-full animate-pulse rounded-md border border-slate-200 bg-slate-50" />
  ),
});

const LocationMinimap = dynamic(() => import("./LocationMinimap"), {
  ssr: false,
  loading: () => (
    <div className="h-44 w-full animate-pulse rounded-md border border-slate-200 bg-slate-50 md:h-full md:min-h-[180px]" />
  ),
});

interface TransportBreakdown {
  groundMinutes: number | null;
  groundMiles: number | null;
  airMinutes: number | null;
  airDistanceNm: number | null;
  airCruiseMinutes: number | null;
  activationMin: number;
  groundToLaunchMin: number;
  landingMin: number;
  handoffMin: number;
  cruiseKnots: number;
}

interface RankedCandidate {
  hospitalId: string;
  name: string;
  location: { lat: number; lng: number };
  city?: string;
  state?: string;
  capabilityScore: number;
  transportMinutes: number;
  transportMode: "ground" | "air";
  reasoning: string;
  transportBreakdown?: TransportBreakdown;
  capacityConfidence?: number;
  capacityAvailable?: string;
  bedsAvailable?: number | null;
  bedsSufficient?: boolean | null;
  callToConfirm?: boolean;
  // Polled-updated fields (Case 2 live-call flow).
  capacitySource?: string;       // "cache" | "tinyfish" | "retell" | "stale"
  capacityCallState?: "idle" | "calling" | "resolved";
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
type LocationMode = "zip" | "address";

interface ResolvedLoc {
  lat: number;
  lng: number;
  source: string;
}

const COMORBIDITIES: Array<{ value: string; label: string }> = [
  { value: "diabetes", label: "Diabetes" },
  { value: "cardiac", label: "Cardiac disease" },
  { value: "renal", label: "CKD / renal" },
  { value: "immunosuppression", label: "Immunosuppression" },
  { value: "pregnancy", label: "Pregnancy" },
  { value: "anticoagulation", label: "Anticoagulation" },
];

export function IntakeForm() {
  const [mode, setMode] = useState<LocationMode>("zip");
  const [zip, setZip] = useState("");
  const [splitZipChoice, setSplitZipChoice] = useState<SplitZipOption | null>(null);
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [stateCode, setStateCode] = useState("");

  // Resolved patient coords drive both the minimap preview and the preferred
  // submit payload (server short-circuits {lat,lng} without re-geocoding).
  // ZIP tab populates this client-side from the 33k-centroid bundle as the
  // user types; Address tab fills it on "Get location" click.
  const [resolvedLoc, setResolvedLoc] = useState<ResolvedLoc | null>(null);
  const [addrBusy, setAddrBusy] = useState(false);
  const [addrError, setAddrError] = useState<string | null>(null);

  // Detect ZIPs that straddle water (e.g. 49950 — Copper Harbor mainland +
  // Isle Royale). Centroid geocoding collapses them to one point; without
  // disambiguation an island patient would get a drivable ground route.
  const splitZip = useMemo(() => {
    if (mode !== "zip" || zip.length !== 5) return null;
    return splitZipEntry(zip);
  }, [mode, zip]);
  useEffect(() => {
    setSplitZipChoice(null);
  }, [zip, mode]);

  // Auto-resolve the ZIP centroid locally as the user types — no network.
  // Split-ZIP choice overrides the centroid (island vs mainland, etc).
  useEffect(() => {
    if (mode !== "zip") return;
    if (splitZip) {
      if (splitZipChoice) {
        setResolvedLoc({ lat: splitZipChoice.lat, lng: splitZipChoice.lng, source: "split_zip" });
      } else {
        setResolvedLoc(null);
      }
      return;
    }
    if (zip.length === 5) {
      const hit = resolveZip(zip);
      if (hit) {
        setResolvedLoc({ lat: hit.lat, lng: hit.lng, source: hit.source });
        return;
      }
    }
    setResolvedLoc(null);
  }, [mode, zip, splitZip, splitZipChoice]);

  // Address-tab: any edit invalidates the previously resolved pin (forces
  // a fresh "Get location" click before submit). Also clears on tab switch
  // *into* address mode so the previous ZIP-tab pin doesn't leak across.
  useEffect(() => {
    if (mode !== "address") return;
    setResolvedLoc(null);
    setAddrError(null);
  }, [mode, street, city, stateCode]);

  const [patientCount, setPatientCount] = useState("1");
  const [age, setAge] = useState("");
  const [tbsa, setTbsa] = useState("");
  const [mechanism, setMechanism] = useState<(typeof MECHANISMS)[number]>("flame");
  const [inhalation, setInhalation] = useState(false);
  const [comorbidities, setComorbidities] = useState<Set<string>>(new Set());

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
  const [docs, setDocs] = useState<DocumentsResponse | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  // True while re-rendering docs after a physician override (non-#1 pick or
  // mode toggle). Drives distinct copy in BriefingPanel so the physician
  // sees "Regenerating…" instead of the initial "Generating…".
  const [docsRegenerating, setDocsRegenerating] = useState(false);
  const pollStopRef = useRef<{ stop: boolean } | null>(null);
  const [caseSnapshot, setCaseSnapshot] = useState<CaseSnapshot | null>(null);
  const [mnModalFor, setMnModalFor] = useState<RankedCandidate | null>(null);
  // Physician plan-confirmation / transfer state. Additive: only drives the
  // new footer in <Results>; does not alter the existing ranker/poll/docs
  // flow above. When confirmedHospitalId is set the matching candidate is
  // highlighted and the "Mark transferred" button appears.
  const [confirmedHospitalId, setConfirmedHospitalId] = useState<string | null>(null);
  const [confirmedTransportMode, setConfirmedTransportMode] = useState<"ground" | "air" | null>(null);
  const [transferred, setTransferred] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  function patientLocationPayload() {
    // Prefer client-resolved coords — server short-circuits {lat,lng} without
    // re-geocoding, saving a Census/Nominatim hop on the hot path.
    if (resolvedLoc) {
      return { lat: resolvedLoc.lat, lng: resolvedLoc.lng };
    }
    if (mode === "zip") {
      // Split-ZIP disambiguation: submit the chosen option's coords directly
      // so the server never sees an ambiguous {zip}.
      if (splitZip && splitZipChoice) {
        return { lat: splitZipChoice.lat, lng: splitZipChoice.lng };
      }
      return { zip };
    }
    // Address tab without a resolved pin: fall back to raw fields; server
    // resolveLocation will do Census OneLine → Nominatim.
    if (street) {
      return { address: [street, city, stateCode].filter(Boolean).join(", ") };
    }
    if (city && stateCode) {
      return { city, state: stateCode.toUpperCase() };
    }
    return { address: "" };
  }

  // Polls /capacity every 4s, up to 90s, merging fresh signals into the
  // candidates. Stops early when every awaiting hospital is resolved or
  // the stopHandle is tripped (e.g. user submits a new case).
  const pollCapacity = useCallback((apiBase: string, hospitalIds: string[], stopHandle: { stop: boolean }) => {
    const started = Date.now();
    const DEADLINE_MS = 90_000;
    const INTERVAL_MS = 4_000;
    const tick = async () => {
      if (stopHandle.stop) return;
      if (Date.now() - started > DEADLINE_MS) return;
      try {
        const res = await fetch(`${apiBase}/capacity?hospitalIds=${encodeURIComponent(hospitalIds.join(","))}`);
        const json = (await res.json()) as { signals?: Array<{ hospital_id: string; available?: string; source?: string; beds_available?: number | null; confidence?: number }> };
        if (stopHandle.stop) return;
        const byHid = new Map((json.signals ?? []).map((s) => [s.hospital_id, s]));
        setResult((prev) => {
          if (!prev) return prev;
          let anyCalling = false;
          const pcount = prev.patientCount ?? 1;
          const next = prev.candidates.map((c) => {
            const s = byHid.get(c.hospitalId);
            if (!s || !s.available) {
              if (c.capacityCallState === "calling") anyCalling = true;
              return c;
            }
            // Fresh signal landed. Update the badge fields and recompute
            // bedsSufficient — /rank initially returned null here because
            // the hospital had no cache hit; now that we know the bed count
            // we can say whether the cohort fits.
            const newBeds = s.beds_available ?? c.bedsAvailable ?? null;
            const newSufficient = typeof newBeds === "number" ? newBeds >= pcount : c.bedsSufficient;
            return {
              ...c,
              capacityAvailable: s.available,
              capacityConfidence: s.confidence ?? c.capacityConfidence,
              bedsAvailable: newBeds,
              bedsSufficient: newSufficient,
              capacitySource: s.source ?? c.capacitySource,
              capacityCallState: "resolved" as const,
              callToConfirm: false,
            };
          });
          // Stop polling if everyone has resolved.
          if (!anyCalling) stopHandle.stop = true;
          return { ...prev, candidates: next };
        });
      } catch {
        /* transient network issue — try again next tick */
      }
      if (!stopHandle.stop) setTimeout(tick, INTERVAL_MS);
    };
    setTimeout(tick, INTERVAL_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (pollStopRef.current) pollStopRef.current.stop = true;
    };
  }, []);

  const locationSummary = useMemo(() => {
    if (mode === "zip") return zip || "—";
    if (resolvedLoc && mode === "address") return "pinned";
    const parts = [street, city, stateCode.toUpperCase()].filter(Boolean);
    return parts.length ? parts.join(", ") : "—";
  }, [mode, zip, resolvedLoc, street, city, stateCode]);

  const hasLocation =
    mode === "zip"
      ? Boolean(zip && (!splitZip || splitZipChoice))
      : Boolean(resolvedLoc || (city && stateCode) || street);

  const canSubmit = Boolean(hasLocation && age && tbsa && !loading);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setDocs(null);
    setDocsLoading(false);
    setDocsRegenerating(false);
    setMnModalFor(null);
    setLoading(true);
    setConfirmedHospitalId(null);
    setConfirmedTransportMode(null);
    setTransferred(false);
    setConfirmError(null);
    const body = {
      patientLocation: patientLocationPayload(),
      ageYears: Number(age),
      tbsaPercent: Number(tbsa),
      mechanism,
      inhalationInjury: inhalation,
      comorbidities: Array.from(comorbidities),
      patientCount: Math.max(1, Number(patientCount) || 1),
    };
    setCaseSnapshot({
      ageYears: body.ageYears,
      tbsaPercent: body.tbsaPercent,
      mechanism: body.mechanism,
      inhalationInjury: body.inhalationInjury,
      comorbidities: body.comorbidities,
      patientLocation: body.patientLocation as Record<string, unknown>,
      patientCount: body.patientCount,
    });
    const apiBase = process.env.NEXT_PUBLIC_TRIAGGENT_API
      ? process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "")
      : "";
    const rankEndpoint = apiBase ? `${apiBase}/rank` : "/api/rank";
    const headers: Record<string, string> = { "content-type": "application/json" };
    try {
      const res = await fetch(rankEndpoint, { method: "POST", headers, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      const rec = data as RoutingRecommendation;
      // Pre-mark hospitals that triggered the call-to-confirm path so the
      // badge renders as "Calling…" immediately rather than flashing amber
      // then transitioning. Actual state updates arrive via polling below.
      rec.candidates = rec.candidates.map((c) => ({
        ...c,
        capacityCallState: c.callToConfirm ? "calling" : "resolved",
      }));
      setResult(rec);
      setTimeout(() => document.getElementById("triaggent-results")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);

      // Case 2 live-call flow: for any hospital without a fresh cached
      // signal, kick off the Retell cascade + poll /capacity until the
      // webhook lands a new row.
      const callIds = rec.candidates.filter((c) => c.callToConfirm).map((c) => c.hospitalId);
      if (apiBase && callIds.length > 0) {
        const stopHandle = { stop: false };
        pollStopRef.current = stopHandle;
        const clientEnv = process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development";
        fetch(`${apiBase}/capacity-refresh`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ caseId: rec.caseId, hospitalIds: callIds, clientEnv }),
        }).catch(() => {});
        pollCapacity(apiBase, callIds, stopHandle);
      }

      // Per MD Step 5 + Step 6: auto-fire /render-documents in the background.
      // ElevenLabs briefing auto-plays when ready; React-PDF packet gets a
      // download button. Only run against the full Lambda endpoint (skip in
      // pure local dev where NEXT_PUBLIC_TRIAGGENT_API is unset).
      if (apiBase) {
        setDocsLoading(true);
        fetch(`${apiBase}/render-documents`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...body, caseId: (data as RoutingRecommendation).caseId, ensureCaseRow: false }),
        })
          .then(async (r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const d = (await r.json()) as DocumentsResponse;
            setDocs(d);
          })
          .catch((err) => {
            setDocs({ caseId: (data as RoutingRecommendation).caseId, voice: { error: String(err) }, pdf: { error: String(err) } });
          })
          .finally(() => setDocsLoading(false));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function confirmPlan(hospitalId: string, transportMode: "ground" | "air") {
    if (!result) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      const res = await fetch(`/api/cases/${result.caseId}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ selectedHospitalId: hospitalId, transportMode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setConfirmedHospitalId(hospitalId);
      setConfirmedTransportMode(transportMode);

      // Regenerate voice briefing + transfer packet if the physician
      // overrode the ranker's top pick or flipped transport mode. The
      // initial /render-documents call narrated candidates[0]; the docs
      // in S3 are now stale for the actually-confirmed plan, so we
      // re-invoke with the selection pinned and overwrite in place.
      const top = result.candidates[0];
      const isOverride = Boolean(
        top && (top.hospitalId !== hospitalId || top.transportMode !== transportMode),
      );
      const apiBase = process.env.NEXT_PUBLIC_TRIAGGENT_API
        ? process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "")
        : "";
      if (isOverride && apiBase && caseSnapshot) {
        setDocsRegenerating(true);
        setDocsLoading(true);
        setDocs(null);
        fetch(`${apiBase}/render-documents`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            caseId: result.caseId,
            patientLocation: caseSnapshot.patientLocation,
            ageYears: caseSnapshot.ageYears,
            tbsaPercent: caseSnapshot.tbsaPercent,
            mechanism: caseSnapshot.mechanism,
            inhalationInjury: caseSnapshot.inhalationInjury,
            comorbidities: caseSnapshot.comorbidities,
            patientCount: caseSnapshot.patientCount,
            ensureCaseRow: false,
            selectedHospitalId: hospitalId,
            confirmedTransportMode: transportMode,
          }),
        })
          .then(async (r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const d = (await r.json()) as DocumentsResponse;
            setDocs(d);
          })
          .catch((err) => {
            setDocs({
              caseId: result.caseId,
              voice: { error: String(err) },
              pdf: { error: String(err) },
            });
          })
          .finally(() => {
            setDocsLoading(false);
            setDocsRegenerating(false);
          });
      }
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : String(err));
    } finally {
      setConfirmBusy(false);
    }
  }

  async function markTransferred() {
    if (!result) return;
    setTransferBusy(true);
    setConfirmError(null);
    try {
      const res = await fetch(`/api/cases/${result.caseId}/transfer`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setTransferred(true);
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : String(err));
    } finally {
      setTransferBusy(false);
    }
  }

  function useMyLocation() {
    setGeoError(null);
    if (typeof window === "undefined" || !navigator.geolocation) {
      setGeoError("Geolocation is not available in this browser.");
      return;
    }
    if (!window.isSecureContext) {
      setGeoError("Geolocation requires HTTPS.");
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        // Drop the pin immediately from browser coords so the minimap reacts
        // before the Census ZIP lookup round-trips. The ZIP-auto-resolve
        // effect will overwrite with the centroid once setZip fires.
        setMode("zip");
        setResolvedLoc({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          source: "browser_geo",
        });
        try {
          // Proxy through our own API — the Census geocoder doesn't send
          // CORS headers, so calling it directly from the browser fails.
          const r = await fetch(
            `/api/geo/zip-from-coords?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}`,
          );
          if (!r.ok) throw new Error(`ZIP lookup HTTP ${r.status}`);
          const j = (await r.json()) as { zip?: string | null };
          if (j.zip) {
            setZip(j.zip);
            return;
          }
          setGeoError("No US ZIP found at your location — enter manually.");
        } catch (err) {
          setGeoError(`Lookup failed: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setGeoBusy(false);
        }
      },
      (err) => {
        setGeoBusy(false);
        const msg =
          err.code === err.PERMISSION_DENIED ? "Location permission denied."
          : err.code === err.POSITION_UNAVAILABLE ? "Location unavailable."
          : err.code === err.TIMEOUT ? "Location request timed out."
          : err.message || "Could not get location.";
        setGeoError(msg);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60_000 },
    );
  }

  // Address tab — resolve street/city/state to a pin via our server proxy.
  // Server does Census OneLine → Nominatim; we just render the result.
  async function resolveAddressLocation() {
    setAddrError(null);
    const trimmedStreet = street.trim();
    const trimmedCity = city.trim();
    const trimmedState = stateCode.trim().toUpperCase();
    if (!trimmedStreet && !(trimmedCity && trimmedState.length === 2)) {
      setAddrError("Enter a street, or city + 2-letter state.");
      return;
    }
    setAddrBusy(true);
    try {
      const r = await fetch("/api/geo/address-to-coords", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          street: trimmedStreet,
          city: trimmedCity,
          state: trimmedState,
        }),
      });
      const j = (await r.json()) as {
        lat?: number;
        lng?: number;
        source?: string;
        error?: string;
      };
      if (!r.ok || typeof j.lat !== "number" || typeof j.lng !== "number") {
        setAddrError(j.error ?? `Lookup failed (HTTP ${r.status})`);
        return;
      }
      setResolvedLoc({ lat: j.lat, lng: j.lng, source: j.source ?? "server" });
    } catch (err) {
      setAddrError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddrBusy(false);
    }
  }

  const canGetAddressLocation =
    !addrBusy &&
    (street.trim().length > 0 || (city.trim().length > 0 && stateCode.trim().length === 2));

  return (
    <div className="space-y-6 pb-28 md:pb-0">
      <form onSubmit={onSubmit} className="grid gap-5 rounded-lg border border-slate-200 bg-white p-5 shadow-sm md:p-6">

        {/* Section 1 — Location */}
        <section className="grid gap-3">
          <SectionHeader>Location</SectionHeader>
          <SegmentedControl
            options={[
              { v: "zip", label: "By postal code" },
              { v: "address", label: "By address" },
            ]}
            value={mode}
            onChange={(v) => setMode(v as LocationMode)}
          />
          <div className="grid gap-3 md:grid-cols-2">
            <div className="grid gap-2">
              {mode === "zip" ? (
                <>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{5}"
                      maxLength={5}
                      autoFocus
                      placeholder="e.g. 59101"
                      value={zip}
                      onChange={(e) => setZip(e.target.value)}
                      className="input min-h-[44px] flex-1 text-base"
                    />
                    <button
                      type="button"
                      onClick={useMyLocation}
                      disabled={geoBusy}
                      className="min-h-[44px] rounded-md border border-slate-200 px-3 text-xs text-burn-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      {geoBusy ? "locating…" : "Use my location"}
                    </button>
                  </div>
                  {geoError && (
                    <div className="text-xs text-red-600">{geoError}</div>
                  )}
                  {splitZip && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
                      <div className="font-semibold text-amber-900">
                        ZIP {zip} spans water — confirm location
                      </div>
                      <div className="mt-1 text-xs text-amber-800">
                        {splitZip.note ?? splitZip.label}
                      </div>
                      <div className="mt-2 grid gap-1.5">
                        {splitZip.options.map((opt) => {
                          const checked = splitZipChoice?.id === opt.id;
                          return (
                            <label
                              key={opt.id}
                              className={`flex min-h-[40px] cursor-pointer items-center gap-2 rounded border px-2 py-1.5 text-sm transition ${
                                checked
                                  ? "border-burn-400 bg-white text-burn-900"
                                  : "border-amber-200 bg-white/70 text-slate-700 hover:bg-white"
                              }`}
                            >
                              <input
                                type="radio"
                                name="split-zip-choice"
                                checked={checked}
                                onChange={() => setSplitZipChoice(opt)}
                                className="h-4 w-4 text-burn-500 focus:ring-burn-500"
                              />
                              <span className="font-medium">{opt.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <input
                    type="text"
                    placeholder="Street address"
                    value={street}
                    onChange={(e) => setStreet(e.target.value)}
                    className="input min-h-[44px] text-base"
                    autoComplete="street-address"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="City"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="input min-h-[44px] col-span-2 text-base"
                      autoComplete="address-level2"
                    />
                    <input
                      type="text"
                      placeholder="ST"
                      maxLength={2}
                      value={stateCode}
                      onChange={(e) => setStateCode(e.target.value)}
                      className="input min-h-[44px] uppercase text-base"
                      autoComplete="address-level1"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={resolveAddressLocation}
                      disabled={!canGetAddressLocation}
                      className="min-h-[40px] rounded-md border border-burn-200 bg-burn-50 px-3 text-xs font-medium text-burn-900 hover:bg-burn-100 disabled:opacity-50"
                    >
                      {addrBusy ? "Locating…" : "Get location"}
                    </button>
                    {resolvedLoc && !addrBusy && (
                      <span className="text-xs text-emerald-700">
                        Pinned ({resolvedLoc.lat.toFixed(3)}, {resolvedLoc.lng.toFixed(3)})
                      </span>
                    )}
                  </div>
                  {addrError && (
                    <div className="text-xs text-red-600">{addrError}</div>
                  )}
                </>
              )}
            </div>
            <LocationMinimap
              patient={resolvedLoc}
              placeholder={
                mode === "zip"
                  ? "Enter ZIP or use my location"
                  : "Fill fields and click Get location"
              }
            />
          </div>
        </section>

        {/* Section 2 — Clinical */}
        <section className="grid gap-3">
          <SectionHeader>Clinical</SectionHeader>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Age" hint="years">
              <input
                type="number"
                min={0}
                max={120}
                required
                inputMode="numeric"
                value={age}
                onChange={(e) => setAge(e.target.value)}
                className="input min-h-[44px] text-base"
              />
            </Field>
            <Field label="TBSA" hint="% · rule of 9s">
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                required
                inputMode="decimal"
                value={tbsa}
                onChange={(e) => setTbsa(e.target.value)}
                className="input min-h-[44px] text-base"
              />
            </Field>
            <Field label="Patients" hint="mass-cas">
              <input
                type="number"
                min={1}
                max={50}
                required
                inputMode="numeric"
                value={patientCount}
                onChange={(e) => setPatientCount(e.target.value)}
                className="input min-h-[44px] text-base"
              />
            </Field>
          </div>

          <div>
            <div className="mb-1.5 text-sm font-medium text-slate-700">Mechanism</div>
            <PillGrid
              options={MECHANISMS.map((m) => ({ v: m, label: m }))}
              value={mechanism}
              onChange={(v) => setMechanism(v as typeof mechanism)}
            />
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border border-slate-200 bg-slate-50/60 px-3 py-2 text-sm hover:bg-slate-100/60">
            <input
              type="checkbox"
              checked={inhalation}
              onChange={(e) => setInhalation(e.target.checked)}
              className="h-5 w-5 rounded border-slate-300 text-burn-500 focus:ring-burn-500"
            />
            <span className="font-medium">Inhalation injury</span>
            <span className="text-xs text-slate-500">suspected or confirmed</span>
          </label>
        </section>

        {/* Section 3 — Comorbidities */}
        <section className="grid gap-3">
          <SectionHeader>Comorbidities <span className="ml-2 text-xs font-normal text-slate-400">check all that apply</span></SectionHeader>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {COMORBIDITIES.map((c) => {
              const checked = comorbidities.has(c.value);
              return (
                <label
                  key={c.value}
                  className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition ${
                    checked
                      ? "border-burn-300 bg-burn-50 text-burn-900"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleComorb(c.value)}
                    className="h-4 w-4 rounded border-slate-300 text-burn-500 focus:ring-burn-500"
                  />
                  <span>{c.label}</span>
                </label>
              );
            })}
          </div>
        </section>

        {/* Desktop submit row */}
        <div className="hidden items-center justify-between pt-1 md:flex">
          <p className="text-xs text-slate-400">Tab to navigate · Enter to submit</p>
          <button
            type="submit"
            disabled={!canSubmit}
            className="min-h-[44px] rounded-md bg-burn-700 px-5 text-sm font-medium text-white shadow-sm transition hover:bg-burn-900 disabled:opacity-50"
          >
            {loading ? "Ranking…" : "Rank burn centers →"}
          </button>
        </div>

        {/* Mobile pinned submit row */}
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 p-3 backdrop-blur md:hidden" style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}>
          <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
            <span className="truncate">
              {locationSummary} · {age || "—"}yo · {tbsa || "—"}% · {mechanism}{inhalation ? " · inh" : ""}
            </span>
            {Number(patientCount) > 1 && (
              <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                {patientCount} pts
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={!canSubmit}
            className="min-h-[56px] w-full rounded-md bg-burn-700 text-base font-semibold text-white shadow-sm transition hover:bg-burn-900 active:bg-burn-900 disabled:opacity-50"
          >
            {loading ? "Ranking…" : "Rank burn centers"}
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          Error: {error}
        </div>
      )}

      {result && (
        <Results
          result={result}
          docs={docs}
          docsLoading={docsLoading}
          docsRegenerating={docsRegenerating}
          confirmedHospitalId={confirmedHospitalId}
          confirmedTransportMode={confirmedTransportMode}
          transferred={transferred}
          confirmBusy={confirmBusy}
          transferBusy={transferBusy}
          confirmError={confirmError}
          onConfirm={confirmPlan}
          onTransfer={markTransferred}
          onBeginMnTransfer={(c) => setMnModalFor(c)}
        />
      )}

      {mnModalFor && caseSnapshot && result && (
        <MnTransferModal
          caseCtx={{ caseId: result.caseId, ...caseSnapshot }}
          hospital={{
            hospitalId: mnModalFor.hospitalId,
            name: mnModalFor.name,
            city: mnModalFor.city,
            state: mnModalFor.state,
          }}
          apiBase={
            process.env.NEXT_PUBLIC_TRIAGGENT_API
              ? process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "")
              : ""
          }
          onClose={() => setMnModalFor(null)}
        />
      )}
    </div>
  );
}

interface CaseSnapshot {
  ageYears: number;
  tbsaPercent: number;
  mechanism: string;
  inhalationInjury: boolean;
  comorbidities: string[];
  // Extra fields needed to re-invoke /render-documents on physician override.
  // patientLocation is whatever patientLocationPayload() produced at submit
  // time — either {zip}, {city, state}, {address}, or {lat, lng}.
  patientLocation: Record<string, unknown>;
  patientCount: number;
}

function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="flex items-baseline border-b border-slate-100 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
      {children}
    </h3>
  );
}

function SegmentedControl<T extends string>({
  options, value, onChange,
}: { options: Array<{ v: T; label: string }>; value: T; onChange(v: T): void }) {
  return (
    <div className="inline-flex w-full overflow-hidden rounded-md border border-slate-200 bg-slate-50 p-0.5 text-sm md:w-auto">
      {options.map((opt) => (
        <button
          key={opt.v}
          type="button"
          onClick={() => onChange(opt.v)}
          className={`min-h-[40px] flex-1 rounded px-4 font-medium capitalize transition md:flex-none ${
            value === opt.v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function PillGrid<T extends string>({
  options, value, onChange,
}: { options: Array<{ v: T; label: string }>; value: T; onChange(v: T): void }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {options.map((opt) => (
        <button
          key={opt.v}
          type="button"
          onClick={() => onChange(opt.v)}
          className={`min-h-[44px] rounded-md border px-2 text-sm font-medium capitalize transition ${
            value === opt.v
              ? "border-burn-400 bg-burn-50 text-burn-900"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="flex items-baseline gap-1.5">
        <span className="font-medium text-slate-700">{label}</span>
        {hint && <span className="text-xs text-slate-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

interface DocumentsResponse {
  caseId: string;
  voice?: { presignedUrl?: string; script?: string; error?: string };
  pdf?: { presignedUrl?: string; error?: string };
}

interface ResultsProps {
  result: RoutingRecommendation;
  docs: DocumentsResponse | null;
  docsLoading: boolean;
  docsRegenerating: boolean;
  confirmedHospitalId: string | null;
  confirmedTransportMode: "ground" | "air" | null;
  transferred: boolean;
  confirmBusy: boolean;
  transferBusy: boolean;
  confirmError: string | null;
  onConfirm: (hospitalId: string, mode: "ground" | "air") => void;
  onTransfer: () => void;
  onBeginMnTransfer: (c: RankedCandidate) => void;
}

function Results({
  result,
  docs,
  docsLoading,
  docsRegenerating,
  confirmedHospitalId,
  confirmedTransportMode,
  transferred,
  confirmBusy,
  transferBusy,
  confirmError,
  onConfirm,
  onTransfer,
  onBeginMnTransfer,
}: ResultsProps) {
  const banner = tierBanner(result.tier);
  return (
    <div id="triaggent-results" className="space-y-3">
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

      <BriefingPanel docs={docs} loading={docsLoading} regenerating={docsRegenerating} />

      {result.candidates.length === 0 && (
        <div className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-500">
          No candidates returned. Pipeline degraded to {result.tier}.
        </div>
      )}
      {result.patientLocation && result.candidates.some((c) => c.location.lat) && (
        <RouteMap patient={result.patientLocation} candidates={result.candidates} />
      )}
      {result.candidates.map((c, i) => (
        <CandidateCard
          key={c.hospitalId}
          candidate={c}
          rank={i}
          patientCount={result.patientCount ?? 1}
          confirmedHospitalId={confirmedHospitalId}
          transferred={transferred}
          confirmBusy={confirmBusy}
          onConfirm={onConfirm}
          onBeginMnTransfer={onBeginMnTransfer}
        />
      ))}

      {confirmedHospitalId && !transferred && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong className="text-emerald-900">Plan confirmed</strong>
              <span className="ml-2 text-emerald-800">
                Regional admin map now shows this patient routed {confirmedTransportMode ?? "—"}.
              </span>
            </div>
            <button
              type="button"
              onClick={onTransfer}
              disabled={transferBusy}
              className="min-h-[40px] rounded-md bg-burn-700 px-4 text-sm font-medium text-white hover:bg-burn-900 disabled:opacity-50"
            >
              {transferBusy ? "Marking…" : "Mark transferred"}
            </button>
          </div>
        </div>
      )}
      {transferred && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 shadow-sm">
          <strong>Transfer complete</strong> — patient removed from the regional live view.
        </div>
      )}
      {confirmError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          {confirmError}
        </div>
      )}
    </div>
  );
}

function CandidateCard({
  candidate: c,
  rank: i,
  patientCount,
  confirmedHospitalId,
  transferred,
  confirmBusy,
  onConfirm,
  onBeginMnTransfer,
}: {
  candidate: RankedCandidate;
  rank: number;
  patientCount: number;
  confirmedHospitalId: string | null;
  transferred: boolean;
  confirmBusy: boolean;
  onConfirm: (hospitalId: string, mode: "ground" | "air") => void;
  onBeginMnTransfer: (c: RankedCandidate) => void;
}) {
  const [mode, setMode] = useState<"ground" | "air">(c.transportMode);
  const isConfirmed = confirmedHospitalId === c.hospitalId;
  const isDisabled = confirmedHospitalId !== null && !isConfirmed;

  const bd = c.transportBreakdown;
  // Resolve the minutes for the currently-toggled mode. Prefer the per-mode
  // breakdown (populated by Tier A/B), else fall back to the engine's
  // recommended transportMinutes when the toggled mode matches it. Null
  // signals the ETA is unknown for that mode (older Lambda payload, HEMS
  // gated, or OSRM unreachable) — we still allow the physician to pick it
  // since mode is a clinical override and briefing/PDF regen doesn't need
  // minutes to proceed.
  const groundMinutes = bd?.groundMinutes ?? (c.transportMode === "ground" ? c.transportMinutes : null);
  const airMinutes = bd?.airMinutes ?? (c.transportMode === "air" ? c.transportMinutes : null);
  const displayedMinutes = mode === "air" ? airMinutes : groundMinutes;
  // A mode is *explicitly* known to be unavailable only when the breakdown
  // is present AND that mode's minutes is null (HEMS gated / OSRM down).
  // Missing breakdown entirely = unknown ETA, not unavailable — toggle stays
  // clickable so the physician can still override.
  const groundKnownUnavailable = bd !== undefined && bd.groundMinutes === null;
  const airKnownUnavailable = bd !== undefined && bd.airMinutes === null;

  return (
    <article
      className={`rounded-md border p-4 shadow-sm transition ${
        isConfirmed
          ? "border-emerald-300 bg-emerald-50/40"
          : isDisabled
            ? "border-slate-200 bg-white opacity-60"
            : "border-slate-200 bg-white"
      }`}
    >
      <h3 className="text-base font-semibold text-slate-900">
        <span className="mr-2 text-burn-700">#{i + 1}</span>
        {c.name}
      </h3>

      {/* Single meta row: beds · transport · score. Transport span is a
          hover target that reveals the calculation breakdown. */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <CapacityBadge cand={c} patientCount={patientCount} />
        <TransportMeta
          mode={mode}
          minutes={displayedMinutes}
          breakdown={bd}
          knownUnavailable={mode === "air" ? airKnownUnavailable : groundKnownUnavailable}
        />
        <span
          className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600"
          title="Capability score = sum of ABA rule-hit weights for tags the center has + static capability-tag weights (aba_verified_burn:10, pediatric_burn:6, level_1_trauma:4, hems_landing_zone:2)."
        >
          score {c.capabilityScore}
        </span>
        {isConfirmed && (
          <span className="inline-flex items-center rounded-full bg-emerald-600 px-2 py-0.5 text-white">
            Plan confirmed
          </span>
        )}
      </div>

      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{c.reasoning}</p>
      {!transferred && !confirmedHospitalId && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <ModeBtn
              active={mode === "ground"}
              disabled={groundKnownUnavailable}
              recommended={c.transportMode === "ground"}
              onClick={() => setMode("ground")}
            >
              ground
            </ModeBtn>
            <ModeBtn
              active={mode === "air"}
              disabled={airKnownUnavailable}
              recommended={c.transportMode === "air"}
              onClick={() => setMode("air")}
            >
              air
            </ModeBtn>
          </div>
          <button
            type="button"
            disabled={confirmBusy}
            onClick={() => onConfirm(c.hospitalId, mode)}
            className="min-h-[36px] rounded-md bg-burn-700 px-3 text-xs font-medium text-white hover:bg-burn-900 disabled:opacity-50"
          >
            {confirmBusy ? "Confirming…" : `Confirm this plan →`}
          </button>
        </div>
      )}
      {c.state?.toUpperCase() === "MN" && !transferred && (
        <div className="mt-3 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => onBeginMnTransfer(c)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-burn-300 bg-burn-50 px-3 text-xs font-medium text-burn-900 hover:bg-burn-100"
          >
            Begin transfer paperwork (MN form) →
          </button>
        </div>
      )}
    </article>
  );
}

function ModeBtn({
  active,
  disabled,
  recommended,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  recommended?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const title = disabled
    ? "mode reported unavailable (HEMS coverage / weather / OSRM)"
    : recommended
      ? "recommended by ranker"
      : "override — physician selects alternate mode";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`relative min-h-[32px] rounded px-2.5 font-medium capitalize transition ${
        active ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
      } ${disabled ? "cursor-not-allowed opacity-40" : ""}`}
    >
      {children}
      {recommended && !disabled && (
        <span
          aria-hidden
          className="absolute -top-1 -right-1 inline-flex h-2 w-2 rounded-full bg-burn-500 ring-2 ring-white"
        />
      )}
    </button>
  );
}

// Transport-minutes pill with a hover-revealed calculation tooltip. Uses the
// `group` pattern so we can keep the popover pure-Tailwind — no new deps.
function TransportMeta({
  mode,
  minutes,
  breakdown,
  knownUnavailable,
}: {
  mode: "ground" | "air";
  minutes: number | null;
  breakdown?: TransportBreakdown;
  knownUnavailable: boolean;
}) {
  const label =
    minutes !== null
      ? `~${minutes} min ${mode}`
      : knownUnavailable
        ? `${mode} unavailable`
        : `${mode} · ETA pending`;
  return (
    <span className="group relative inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
      <span
        aria-hidden
        className={`inline-block h-1.5 w-1.5 rounded-full ${
          mode === "air" ? "bg-sky-500" : "bg-emerald-500"
        }`}
      />
      <span className="cursor-help underline decoration-dotted underline-offset-2">{label}</span>
      <TransportTooltip
        mode={mode}
        minutes={minutes}
        breakdown={breakdown}
        knownUnavailable={knownUnavailable}
      />
    </span>
  );
}

function TransportTooltip({
  mode,
  minutes,
  breakdown,
  knownUnavailable,
}: {
  mode: "ground" | "air";
  minutes: number | null;
  breakdown?: TransportBreakdown;
  knownUnavailable: boolean;
}) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-0 top-full z-20 mt-1 hidden w-72 rounded-md border border-slate-200 bg-white p-3 text-left text-[11px] leading-relaxed text-slate-700 shadow-lg group-hover:block group-focus-within:block"
    >
      {mode === "air" ? (
        <AirTooltipBody minutes={minutes} breakdown={breakdown} knownUnavailable={knownUnavailable} />
      ) : (
        <GroundTooltipBody minutes={minutes} breakdown={breakdown} knownUnavailable={knownUnavailable} />
      )}
    </span>
  );
}

function AirTooltipBody({
  minutes,
  breakdown,
  knownUnavailable,
}: {
  minutes: number | null;
  breakdown?: TransportBreakdown;
  knownUnavailable: boolean;
}) {
  if (minutes === null) {
    return knownUnavailable ? (
      <>
        <div className="mb-1 font-semibold text-slate-900">Air transport unavailable</div>
        <div className="text-slate-500">
          Gated by HEMS coverage or weather mins. Falling back to ground.
        </div>
      </>
    ) : (
      <>
        <div className="mb-1 font-semibold text-slate-900">Air ETA pending</div>
        <div className="text-slate-500">
          Breakdown not returned by this ranker response. You can still select air
          as the confirmed mode; briefing + transfer packet will regenerate accordingly.
        </div>
      </>
    );
  }
  const activation = breakdown?.activationMin ?? 15;
  const groundToLaunch = breakdown?.groundToLaunchMin ?? 8;
  const landing = breakdown?.landingMin ?? 6;
  const handoff = breakdown?.handoffMin ?? 8;
  const distanceNm = breakdown?.airDistanceNm;
  const cruiseMin = breakdown?.airCruiseMinutes;
  return (
    <>
      <div className="mb-1.5 font-semibold text-slate-900">Air transport breakdown</div>
      {typeof distanceNm === "number" && (
        <Row label="Flight distance" value={`${distanceNm} nm`} />
      )}
      <Row label="Dispatch / spin-up" value={`${activation} min`} />
      <Row label="Ground to launch site" value={`${groundToLaunch} min`} />
      <Row
        label="Flight segment"
        value={
          typeof cruiseMin === "number"
            ? `${Math.round(cruiseMin)} mins`
            : "—"
        }
      />
      <Row label="Landing to facility" value={`${landing} min`} />
      <Row label="Handoff" value={`${handoff} min`} />
      <div className="my-1.5 border-t border-slate-100" />
      <Row label="Total" value={`${minutes} min`} strong />
    </>
  );
}

function GroundTooltipBody({
  minutes,
  breakdown,
  knownUnavailable,
}: {
  minutes: number | null;
  breakdown?: TransportBreakdown;
  knownUnavailable: boolean;
}) {
  if (minutes === null) {
    return knownUnavailable ? (
      <>
        <div className="mb-1 font-semibold text-slate-900">Ground transport unavailable</div>
        <div className="text-slate-500">
          OSRM route not reachable (likely water crossing or OSRM down).
        </div>
      </>
    ) : (
      <>
        <div className="mb-1 font-semibold text-slate-900">Ground ETA pending</div>
        <div className="text-slate-500">
          Breakdown not returned by this ranker response. You can still select ground
          as the confirmed mode; briefing + transfer packet will regenerate accordingly.
        </div>
      </>
    );
  }
  const miles = breakdown?.groundMiles;
  return (
    <>
      <div className="mb-1.5 font-semibold text-slate-900">Ground transport breakdown</div>
      {typeof miles === "number" && <Row label="Driving distance" value={`${miles} mi`} />}
      <Row label="Driving time" value={`${minutes} min`} strong />
      <div className="my-1.5 border-t border-slate-100" />
      <div className="flex items-center gap-1.5">
        <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
        <span className="text-slate-700">
          Traffic: normal speeds
          <span className="ml-1 text-slate-400">(placeholder)</span>
        </span>
      </div>
      <div className="mt-1 text-[10px] text-slate-400">
        Live traffic feed coming — green = flowing, yellow = reduced, red = delays.
      </div>
    </>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={strong ? "font-semibold text-slate-900" : "text-slate-600"}>{label}</span>
      <span className={`tabular-nums ${strong ? "font-semibold text-slate-900" : "text-slate-800"}`}>
        {value}
      </span>
    </div>
  );
}

function BriefingPanel({
  docs,
  loading,
  regenerating,
}: {
  docs: DocumentsResponse | null;
  loading: boolean;
  regenerating: boolean;
}) {
  if (loading && !docs) {
    return (
      <div className="flex items-center gap-3 rounded-md border border-slate-200 bg-white p-4 text-sm shadow-sm">
        <div className="h-3 w-3 animate-pulse rounded-full bg-burn-400" />
        <span className="text-slate-600">
          {regenerating
            ? "Regenerating voice briefing + transfer packet for your selected plan…"
            : "Generating voice briefing + transfer packet…"}
        </span>
      </div>
    );
  }
  if (!docs) return null;
  const audioUrl = docs.voice?.presignedUrl;
  const audioError = docs.voice?.error;
  const pdfUrl = docs.pdf?.presignedUrl;
  const pdfError = docs.pdf?.error;
  return (
    <div className="grid gap-3 rounded-md border border-burn-200 bg-gradient-to-br from-orange-50 to-white p-4 shadow-sm md:grid-cols-[1fr_auto] md:items-center">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-burn-700 text-white">
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-semibold text-slate-800">Voice briefing</h3>
          {audioUrl ? (
            <audio controls autoPlay src={audioUrl} className="mt-1.5 h-9 w-full" />
          ) : audioError ? (
            <p className="mt-1 text-xs text-red-700">Voice generation failed: {audioError.slice(0, 120)}</p>
          ) : (
            <p className="mt-1 text-xs text-slate-500">Preparing ElevenLabs narration…</p>
          )}
          {docs.voice?.script && (
            <details className="mt-1.5 text-xs text-slate-600">
              <summary className="cursor-pointer hover:text-slate-900">view transcript</summary>
              <p className="mt-1 whitespace-pre-wrap rounded bg-white/60 p-2">{docs.voice.script}</p>
            </details>
          )}
        </div>
      </div>
      <div>
        {pdfUrl ? (
          <a
            href={pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-slate-900 px-4 text-sm font-medium text-white shadow-sm hover:bg-slate-700"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Transfer packet
          </a>
        ) : pdfError ? (
          <span className="text-xs text-red-700">PDF failed</span>
        ) : (
          <span className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-4 text-sm text-slate-400">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="animate-spin"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
            rendering PDF…
          </span>
        )}
      </div>
    </div>
  );
}

function tierBanner(tier: string): { title: string; body: string; className: string } | null {
  const letter = tier.charAt(0);
  if (letter === "B") {
    return {
      title: "No ideal match",
      body: "Closest capable facilities shown — call to confirm capacity before transfer.",
      className: "border-amber-200 bg-amber-50 text-amber-900",
    };
  }
  if (letter === "C") {
    return {
      title: "Location only",
      body: "No clinical parameters provided. Ranked by proximity. Complete clinical fields to get a criteria-based match.",
      className: "border-sky-200 bg-sky-50 text-sky-900",
    };
  }
  if (letter === "D") {
    return {
      title: "System degraded",
      body: "These are national reference centers — confirm capacity by phone before transfer.",
      className: "border-red-200 bg-red-50 text-red-900",
    };
  }
  return null;
}

function CapacityBadge({ cand, patientCount }: { cand: RankedCandidate; patientCount: number }) {
  // Case 2 transient state: Retell call has been queued, no signal yet.
  if (cand.capacityCallState === "calling") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75"></span>
          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500"></span>
        </span>
        <PhoneIcon className="h-3 w-3" />
        Calling transfer coordinator…
      </span>
    );
  }

  const src = cand.capacitySource;
  const retellTag = src === "retell" ? (
    <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] opacity-80">
      <PhoneIcon className="h-2.5 w-2.5" /> via Retell AI
    </span>
  ) : null;

  const beds = cand.bedsAvailable;
  const sufficient = cand.bedsSufficient;
  if (typeof beds === "number") {
    // Only render the red "insufficient" branch when sufficient is
    // explicitly false. `null` means the server didn't compute it — treat
    // as green since we have a bed count that's >= default patientCount.
    if (sufficient === false) {
      return (
        <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-red-700">
          {beds} bed{beds === 1 ? "" : "s"} / {patientCount} needed — insufficient
          {retellTag}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
        {beds} bed{beds === 1 ? "" : "s"} available{patientCount > 1 ? ` / ${patientCount} needed` : ""}
        {retellTag}
      </span>
    );
  }
  const avail = cand.capacityAvailable;
  if (avail === "available") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
        beds available ({Math.round((cand.capacityConfidence ?? 0) * 100)}% confidence)
        {retellTag}
      </span>
    );
  }
  if (avail === "full") {
    return (
      <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-red-700">
        no beds available
        {retellTag}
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

function PhoneIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
    </svg>
  );
}
