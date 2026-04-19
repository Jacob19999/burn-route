"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabaseAnon } from "@triaggent/shared";
import { MinnesotaMap, type MapLayerKey } from "./MinnesotaMap";
import { Sidebar } from "./Sidebar";
import { usePatientFilters } from "./filters";
import type { LiveResponse, PastCase, PastCaseDetail } from "./types";

// Top-level container for the Minnesota admin tab. Responsible for:
// - Initial + polling fetches of /api/admin/minnesota/live.
// - Supabase Realtime subscription on cases so physician actions (new intake,
//   confirm plan, mark transferred) reflect on the map within ~1s.
// - Past-patients list and focused-view state (selecting a past case hides
//   live patients and shows only that case + its transfer line).
// - Choice of map overlay layer (BEI composite / pillars / SVI / rural-urban / off).

const POLL_MS = 15_000;

export function MinnesotaTab() {
  const [live, setLive] = useState<LiveResponse | null>(null);
  const [past, setPast] = useState<PastCase[]>([]);
  const [focusedDetail, setFocusedDetail] = useState<PastCaseDetail | null>(null);
  const [focusLoading, setFocusLoading] = useState(false);
  const [layer, setLayer] = useState<MapLayerKey>("bei");
  const [liveError, setLiveError] = useState<string | null>(null);
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchLive = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/minnesota/live", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as LiveResponse;
      setLive(json);
      setLiveError(null);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const fetchPast = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/minnesota/cases/past?limit=100", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { cases: PastCase[] };
      setPast(json.cases);
    } catch {
      /* non-critical */
    }
  }, []);

  useEffect(() => {
    fetchLive();
    fetchPast();
  }, [fetchLive, fetchPast]);

  // Polling fallback — runs regardless of realtime so demos survive when
  // the realtime channel is blocked by the environment.
  useEffect(() => {
    function tick() {
      fetchLive();
      fetchPast();
      liveTimer.current = setTimeout(tick, POLL_MS);
    }
    liveTimer.current = setTimeout(tick, POLL_MS);
    return () => {
      if (liveTimer.current) clearTimeout(liveTimer.current);
    };
  }, [fetchLive, fetchPast]);

  // Supabase realtime on cases. Any INSERT/UPDATE refetches live + past so
  // state stays consistent regardless of which field changed.
  useEffect(() => {
    let channel: ReturnType<ReturnType<typeof supabaseAnon>["channel"]> | null = null;
    try {
      const client = supabaseAnon();
      channel = client
        .channel("mn-admin-cases")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "cases" },
          () => {
            fetchLive();
            fetchPast();
          },
        )
        .subscribe();
    } catch {
      /* anon env missing — rely on polling */
    }
    return () => {
      if (channel) {
        try {
          channel.unsubscribe();
        } catch {
          /* ignore */
        }
      }
    };
  }, [fetchLive, fetchPast]);

  const selectPastCase = useCallback(async (caseId: string | null) => {
    if (!caseId) {
      setFocusedDetail(null);
      return;
    }
    setFocusLoading(true);
    try {
      const res = await fetch(`/api/admin/minnesota/cases/${caseId}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const detail = (await res.json()) as PastCaseDetail;
      setFocusedDetail(detail);
    } catch {
      setFocusedDetail(null);
    } finally {
      setFocusLoading(false);
    }
  }, []);

  const allActivePatients = useMemo(() => {
    if (focusedDetail) return [];
    return live?.activePatients ?? [];
  }, [live, focusedDetail]);

  // Single source of truth for the patient filter bar. Applied to the
  // list rendered in <Sidebar> AND the marker set rendered in
  // <MinnesotaMap> so toggling a mechanism chip (or an age / TBSA /
  // date / status pill) immediately hides matching markers on the map
  // instead of only trimming the sidebar list.
  const patientFilters = usePatientFilters();
  const filteredActive = useMemo(
    () => patientFilters.apply(allActivePatients),
    [patientFilters, allActivePatients],
  );
  const sortedFilteredActive = useMemo(
    () =>
      [...filteredActive].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      ),
    [filteredActive],
  );

  const visibleFacilities = live?.facilities ?? [];
  const visiblePhysicians = focusedDetail ? [] : live?.physicians ?? [];

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-900 shadow-sm">
      <div className="flex h-[75vh] min-h-[560px] flex-col md:flex-row">
        <div className="relative flex-1">
          <MinnesotaMap
            layer={layer}
            facilities={visibleFacilities}
            physicians={visiblePhysicians}
            activePatients={filteredActive}
            focusedCase={focusedDetail}
          />
          {liveError && (
            <div className="pointer-events-none absolute left-4 top-4 rounded-md bg-red-900/80 px-3 py-1.5 text-xs text-red-100 shadow">
              live fetch failed: {liveError.slice(0, 80)}
            </div>
          )}
        </div>
        <Sidebar
          layer={layer}
          onLayerChange={setLayer}
          live={live}
          past={past}
          focusedDetail={focusedDetail}
          focusLoading={focusLoading}
          onSelectPast={selectPastCase}
          filters={patientFilters}
          activePatientsTotal={allActivePatients.length}
          filteredActivePatients={sortedFilteredActive}
        />
      </div>
    </div>
  );
}
