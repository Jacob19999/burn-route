// Shared filter state + predicate helpers for the Minnesota admin tab.
//
// Extracted from Sidebar so the parent (MinnesotaTab) can own the same
// filter state and feed the filtered patient list into *both* the
// sidebar list AND the map. Previously these lived inline in Sidebar,
// which meant toggling a TBSA / age / mechanism filter only trimmed the
// right-hand list while the map kept rendering every active patient.

import { useCallback, useMemo, useState } from "react";
import type { LivePatient } from "./types";

export type TbsaFilter = "any" | "lt10" | "10_19" | "20_29" | "gte30";
export type AgeFilter = "any" | "ped" | "adult" | "elderly";
export type DateFilter = "any" | "1h" | "24h" | "7d";
export type StatusFilter = "any" | "intake" | "routed";

export const MECHANISM_FILTER_OPTIONS = [
  "flame",
  "scald",
  "chemical",
  "electrical",
  "contact",
  "inhalation",
  "other",
] as const;
export type MechanismFilter = (typeof MECHANISM_FILTER_OPTIONS)[number];

export const TBSA_OPTIONS: Array<{ value: TbsaFilter; label: string }> = [
  { value: "any", label: "Any TBSA" },
  { value: "lt10", label: "< 10%" },
  { value: "10_19", label: "10–19%" },
  { value: "20_29", label: "20–29%" },
  { value: "gte30", label: "≥ 30%" },
];
export const AGE_OPTIONS: Array<{ value: AgeFilter; label: string }> = [
  { value: "any", label: "Any age" },
  { value: "ped", label: "Pediatric (<18)" },
  { value: "adult", label: "Adult (18–64)" },
  { value: "elderly", label: "Elderly (65+)" },
];
export const DATE_OPTIONS: Array<{ value: DateFilter; label: string }> = [
  { value: "any", label: "Any time" },
  { value: "1h", label: "Last hour" },
  { value: "24h", label: "Last 24h" },
  { value: "7d", label: "Last 7 days" },
];
export const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "any", label: "Any status" },
  { value: "intake", label: "Awaiting plan" },
  { value: "routed", label: "Plan confirmed" },
];

const DATE_WINDOW_MS: Record<Exclude<DateFilter, "any">, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

function matchesTbsa(v: number | null, f: TbsaFilter): boolean {
  if (f === "any") return true;
  if (v == null) return false;
  switch (f) {
    case "lt10":
      return v < 10;
    case "10_19":
      return v >= 10 && v < 20;
    case "20_29":
      return v >= 20 && v < 30;
    case "gte30":
      return v >= 30;
  }
}

function matchesAge(v: number | null, f: AgeFilter): boolean {
  if (f === "any") return true;
  if (v == null) return false;
  switch (f) {
    case "ped":
      return v < 18;
    case "adult":
      return v >= 18 && v < 65;
    case "elderly":
      return v >= 65;
  }
}

function matchesDate(createdAt: string, f: DateFilter, now: number): boolean {
  if (f === "any") return true;
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return false;
  return now - t <= DATE_WINDOW_MS[f];
}

// Mechanism filter: OR across the selection — a patient matches if ANY
// of the case's mechanisms (primary or additional) is in the selected
// set. Empty selection = no filter, matches everyone.
function matchesMechanism(
  primary: string | null,
  additional: string[] | undefined,
  selected: Set<MechanismFilter>,
): boolean {
  if (selected.size === 0) return true;
  if (primary && selected.has(primary as MechanismFilter)) return true;
  for (const m of additional ?? []) {
    if (selected.has(m as MechanismFilter)) return true;
  }
  return false;
}

export interface PatientFilterState {
  tbsaFilter: TbsaFilter;
  ageFilter: AgeFilter;
  dateFilter: DateFilter;
  statusFilter: StatusFilter;
  mechanismFilter: Set<MechanismFilter>;
  setTbsaFilter: (v: TbsaFilter) => void;
  setAgeFilter: (v: AgeFilter) => void;
  setDateFilter: (v: DateFilter) => void;
  setStatusFilter: (v: StatusFilter) => void;
  toggleMechanismFilter: (m: MechanismFilter) => void;
  resetFilters: () => void;
  filtersActive: boolean;
  apply: (patients: LivePatient[]) => LivePatient[];
}

// Hook owns all patient-filter state. Parent (MinnesotaTab) calls it
// once and hands the returned state + `apply()` down to both Sidebar
// (for UI + the list) and MinnesotaMap (for the marker set) so filter
// toggles stay visually consistent across the whole view.
export function usePatientFilters(): PatientFilterState {
  const [tbsaFilter, setTbsaFilter] = useState<TbsaFilter>("any");
  const [ageFilter, setAgeFilter] = useState<AgeFilter>("any");
  const [dateFilter, setDateFilter] = useState<DateFilter>("any");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("any");
  const [mechanismFilter, setMechanismFilter] = useState<Set<MechanismFilter>>(
    () => new Set(),
  );

  const toggleMechanismFilter = useCallback((m: MechanismFilter) => {
    setMechanismFilter((prev) => {
      const next = new Set(prev);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    setTbsaFilter("any");
    setAgeFilter("any");
    setDateFilter("any");
    setStatusFilter("any");
    setMechanismFilter(new Set());
  }, []);

  const filtersActive =
    tbsaFilter !== "any" ||
    ageFilter !== "any" ||
    dateFilter !== "any" ||
    statusFilter !== "any" ||
    mechanismFilter.size > 0;

  const apply = useCallback(
    (patients: LivePatient[]): LivePatient[] => {
      const now = Date.now();
      return patients
        .filter((p) => matchesTbsa(p.tbsaPercent, tbsaFilter))
        .filter((p) => matchesAge(p.ageYears, ageFilter))
        .filter((p) => matchesDate(p.createdAt, dateFilter, now))
        .filter((p) => (statusFilter === "any" ? true : p.status === statusFilter))
        .filter((p) =>
          matchesMechanism(p.mechanism, p.additionalMechanisms, mechanismFilter),
        );
    },
    [tbsaFilter, ageFilter, dateFilter, statusFilter, mechanismFilter],
  );

  return useMemo(
    () => ({
      tbsaFilter,
      ageFilter,
      dateFilter,
      statusFilter,
      mechanismFilter,
      setTbsaFilter,
      setAgeFilter,
      setDateFilter,
      setStatusFilter,
      toggleMechanismFilter,
      resetFilters,
      filtersActive,
      apply,
    }),
    [
      tbsaFilter,
      ageFilter,
      dateFilter,
      statusFilter,
      mechanismFilter,
      toggleMechanismFilter,
      resetFilters,
      filtersActive,
      apply,
    ],
  );
}
