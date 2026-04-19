"use client";

import { useMemo, useState } from "react";
import { BEI_GRADIENT } from "./bei-colors";
import type { MapLayerKey } from "./MinnesotaMap";
import type { LivePatient, LiveResponse, PastCase, PastCaseDetail } from "./types";

interface Props {
  layer: MapLayerKey;
  onLayerChange: (l: MapLayerKey) => void;
  live: LiveResponse | null;
  past: PastCase[];
  focusedDetail: PastCaseDetail | null;
  focusLoading: boolean;
  onSelectPast: (caseId: string | null) => void;
}

const LAYER_OPTIONS: Array<{ value: MapLayerKey; label: string }> = [
  { value: "bei", label: "BEI Composite" },
  { value: "t_score", label: "Travel Burden" },
  { value: "s_score", label: "Supply Scarcity" },
  { value: "p_score", label: "Pediatric Gap" },
  { value: "c_score", label: "Capacity Scarcity" },
  { value: "svi_overall", label: "Social Vulnerability (SVI)" },
  { value: "is_rural", label: "Rural / Urban" },
  { value: "off", label: "No overlay" },
];

// Filter option values for the Active Patients section.
type TbsaFilter = "any" | "lt10" | "10_19" | "20_29" | "gte30";
type AgeFilter = "any" | "ped" | "adult" | "elderly";
type DateFilter = "any" | "1h" | "24h" | "7d";
type StatusFilter = "any" | "intake" | "routed";

const MECHANISM_FILTER_OPTIONS = [
  "flame",
  "scald",
  "chemical",
  "electrical",
  "contact",
  "inhalation",
  "other",
] as const;
type MechanismFilter = (typeof MECHANISM_FILTER_OPTIONS)[number];

const TBSA_OPTIONS: Array<{ value: TbsaFilter; label: string }> = [
  { value: "any", label: "Any TBSA" },
  { value: "lt10", label: "< 10%" },
  { value: "10_19", label: "10–19%" },
  { value: "20_29", label: "20–29%" },
  { value: "gte30", label: "≥ 30%" },
];
const AGE_OPTIONS: Array<{ value: AgeFilter; label: string }> = [
  { value: "any", label: "Any age" },
  { value: "ped", label: "Pediatric (<18)" },
  { value: "adult", label: "Adult (18–64)" },
  { value: "elderly", label: "Elderly (65+)" },
];
const DATE_OPTIONS: Array<{ value: DateFilter; label: string }> = [
  { value: "any", label: "Any time" },
  { value: "1h", label: "Last hour" },
  { value: "24h", label: "Last 24h" },
  { value: "7d", label: "Last 7 days" },
];
const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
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

// Mechanism filter: OR across the selection — a patient matches if ANY of
// the case's mechanisms (primary or additional) is in the selected set.
// Empty selection = no filter, matches everyone.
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

export function Sidebar({
  layer,
  onLayerChange,
  live,
  past,
  focusedDetail,
  focusLoading,
  onSelectPast,
}: Props) {
  const activePatients = focusedDetail ? [] : live?.activePatients ?? [];

  const [tbsaFilter, setTbsaFilter] = useState<TbsaFilter>("any");
  const [ageFilter, setAgeFilter] = useState<AgeFilter>("any");
  const [dateFilter, setDateFilter] = useState<DateFilter>("any");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("any");
  const [mechanismFilter, setMechanismFilter] = useState<Set<MechanismFilter>>(
    () => new Set(),
  );

  function toggleMechanismFilter(m: MechanismFilter) {
    setMechanismFilter((prev) => {
      const next = new Set(prev);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });
  }

  const filteredActive: LivePatient[] = useMemo(() => {
    const now = Date.now();
    return activePatients
      .filter((p) => matchesTbsa(p.tbsaPercent, tbsaFilter))
      .filter((p) => matchesAge(p.ageYears, ageFilter))
      .filter((p) => matchesDate(p.createdAt, dateFilter, now))
      .filter((p) => (statusFilter === "any" ? true : p.status === statusFilter))
      .filter((p) =>
        matchesMechanism(p.mechanism, p.additionalMechanisms, mechanismFilter),
      )
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }, [activePatients, tbsaFilter, ageFilter, dateFilter, statusFilter, mechanismFilter]);

  const filtersActive =
    tbsaFilter !== "any" ||
    ageFilter !== "any" ||
    dateFilter !== "any" ||
    statusFilter !== "any" ||
    mechanismFilter.size > 0;

  function resetFilters() {
    setTbsaFilter("any");
    setAgeFilter("any");
    setDateFilter("any");
    setStatusFilter("any");
    setMechanismFilter(new Set());
  }

  const topCapacity = useMemo(() => {
    if (!live) return [];
    return [...live.facilities]
      .filter((f) => f.bedsAvailable != null)
      .sort((a, b) => (b.bedsAvailable ?? 0) - (a.bedsAvailable ?? 0))
      .slice(0, 5);
  }, [live]);

  const isRural = layer === "is_rural";
  const legendGradient = isRural
    ? "linear-gradient(to right,#457B9D,#D62828)"
    : BEI_GRADIENT;
  const hideLegend = layer === "off";

  return (
    <aside className="h-full w-full shrink-0 overflow-y-auto border-l border-slate-800 bg-slate-950 text-slate-200 md:w-[340px]">
      <div className="border-b border-slate-800 px-5 py-4">
        <h3 className="text-sm font-semibold text-white">Minnesota Regional View</h3>
        <p className="mt-0.5 text-xs text-slate-400">
          {focusedDetail
            ? "Focused on past patient — live markers hidden"
            : "Live patients · facilities · physicians"}
        </p>
      </div>

      {focusedDetail && (
        <div className="border-b border-slate-800 bg-slate-900/60 px-5 py-3 text-xs">
          <button
            onClick={() => onSelectPast(null)}
            className="mb-2 inline-flex items-center gap-1.5 rounded bg-burn-700 px-3 py-1 font-medium text-white hover:bg-burn-900"
          >
            ← Back to live
          </button>
          <FocusDetail detail={focusedDetail} />
        </div>
      )}
      {focusLoading && !focusedDetail && (
        <div className="border-b border-slate-800 px-5 py-3 text-xs text-slate-400">
          Loading past patient…
        </div>
      )}

      {!focusedDetail && (
        <>
          <Section title="Map Layer">
            <div className="grid gap-1.5">
              {LAYER_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs transition ${
                    layer === opt.value ? "bg-burn-700/30 text-white" : "text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  <input
                    type="radio"
                    name="mn-layer"
                    checked={layer === opt.value}
                    onChange={() => onLayerChange(opt.value)}
                    className="h-3.5 w-3.5 accent-orange-500"
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          </Section>

          {!hideLegend && (
            <Section title="Legend">
              <div
                className="h-3 w-full rounded"
                style={{ background: legendGradient }}
                aria-hidden
              />
              {isRural ? (
                <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                  <span>Urban</span>
                  <span>Rural</span>
                </div>
              ) : (
                <>
                  <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                    <span>0 — Good</span>
                    <span>100 — Critical</span>
                  </div>
                  <div className="mt-0.5 flex justify-between text-[9px] text-slate-500">
                    <span>0</span>
                    <span>25</span>
                    <span>50</span>
                    <span>75</span>
                    <span>100</span>
                  </div>
                </>
              )}
            </Section>
          )}

          <Section title="Live Capacity (top 5)">
            {topCapacity.length === 0 && (
              <p className="text-xs text-slate-500">No fresh capacity signals in MN.</p>
            )}
            <ul className="space-y-1.5">
              {topCapacity.map((f) => (
                <li
                  key={f.hospitalId}
                  className="flex items-baseline justify-between gap-2 text-xs"
                >
                  <span className="truncate text-slate-200">{f.name}</span>
                  <span className="shrink-0 rounded bg-emerald-900/60 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                    {f.bedsAvailable} beds
                    {f.occupancyPct != null ? ` · ${(f.occupancyPct * 100).toFixed(0)}%` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            title={
              filtersActive
                ? `Active Patients (${filteredActive.length} of ${activePatients.length})`
                : `Active Patients (${activePatients.length})`
            }
            sub={live?.physicians ? `${live.physicians.length} physicians online` : undefined}
          >
            <div className="mb-3 grid grid-cols-2 gap-1.5">
              <FilterSelect
                label="TBSA"
                value={tbsaFilter}
                onChange={(v) => setTbsaFilter(v as TbsaFilter)}
                options={TBSA_OPTIONS}
              />
              <FilterSelect
                label="Age"
                value={ageFilter}
                onChange={(v) => setAgeFilter(v as AgeFilter)}
                options={AGE_OPTIONS}
              />
              <FilterSelect
                label="Date"
                value={dateFilter}
                onChange={(v) => setDateFilter(v as DateFilter)}
                options={DATE_OPTIONS}
              />
              <FilterSelect
                label="Status"
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as StatusFilter)}
                options={STATUS_OPTIONS}
              />
            </div>
            <div className="mb-3">
              <div className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
                Mechanism
              </div>
              <div className="flex flex-wrap gap-1">
                {MECHANISM_FILTER_OPTIONS.map((m) => {
                  const active = mechanismFilter.has(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleMechanismFilter(m)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize transition ${
                        active
                          ? "bg-burn-700 text-white"
                          : "bg-slate-900 text-slate-400 hover:text-white"
                      }`}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
            {filtersActive && (
              <div className="mb-2 flex justify-end">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-[10px] font-medium uppercase tracking-wide text-slate-400 hover:text-white"
                >
                  Reset filters
                </button>
              </div>
            )}
            {activePatients.length === 0 && (
              <p className="text-xs text-slate-500">No active patients on the map.</p>
            )}
            {activePatients.length > 0 && filteredActive.length === 0 && (
              <p className="text-xs text-slate-500">
                No active patients match the current filters.
              </p>
            )}
            <ul className="space-y-1.5">
              {filteredActive.map((p) => (
                <li
                  key={p.caseId}
                  className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-baseline justify-between">
                    <span
                      className="font-semibold capitalize text-slate-200"
                      title={
                        p.additionalMechanisms.length > 0
                          ? `Primary: ${p.mechanism ?? "—"}; also: ${p.additionalMechanisms.join(", ")}`
                          : undefined
                      }
                    >
                      {p.mechanism ?? "—"}
                      {p.additionalMechanisms.length > 0 && (
                        <span className="ml-1 rounded bg-slate-800 px-1 py-0 text-[9px] font-medium normal-case text-slate-400">
                          +{p.additionalMechanisms.length}
                        </span>
                      )}{" "}
                      · TBSA {p.tbsaPercent ?? "—"}%
                    </span>
                    <span
                      className={`ml-2 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                        p.status === "routed"
                          ? "bg-emerald-900/60 text-emerald-200"
                          : "bg-amber-900/60 text-amber-200"
                      }`}
                    >
                      {p.status === "routed" ? "plan confirmed" : "awaiting plan"}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {p.ageYears ?? "—"}yo · {new Date(p.createdAt).toLocaleTimeString()}
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}

      <Section title={`Past Patients (${past.length})`}>
        {past.length === 0 && (
          <p className="text-xs text-slate-500">
            No transferred/closed cases yet. Seed with pnpm seed:mn-demo or complete an intake + transfer.
          </p>
        )}
        <ul className="space-y-1">
          {past.map((p) => {
            const active = focusedDetail?.caseId === p.caseId;
            return (
              <li key={p.caseId}>
                <button
                  onClick={() => onSelectPast(p.caseId)}
                  className={`w-full rounded border px-2.5 py-1.5 text-left text-xs transition ${
                    active
                      ? "border-burn-400 bg-burn-700/20 text-white"
                      : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-baseline justify-between">
                    <span className="font-semibold">
                      {p.selectedHospitalName ?? "—"}
                    </span>
                    <span className="ml-2 shrink-0 text-[10px] uppercase tracking-wide text-slate-500">
                      {p.status}
                    </span>
                  </div>
                  <div
                    className="mt-0.5 text-[11px] capitalize text-slate-500"
                    title={
                      p.additionalMechanisms.length > 0
                        ? `Primary: ${p.mechanism ?? "—"}; also: ${p.additionalMechanisms.join(", ")}`
                        : undefined
                    }
                  >
                    {p.mechanism ?? "—"}
                    {p.additionalMechanisms.length > 0 && ` +${p.additionalMechanisms.length}`}
                    {" "}
                    · TBSA {p.tbsaPercent ?? "—"}% · {p.ageYears ?? "—"}yo
                  </div>
                  <div className="text-[10px] text-slate-600">
                    {p.physicianName ?? "unknown physician"} ·{" "}
                    {new Date(p.transferredAt ?? p.createdAt).toLocaleString()}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </Section>
    </aside>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded border border-slate-800 bg-slate-900 px-1.5 py-1 text-[11px] text-slate-200 focus:border-burn-400 focus:outline-none focus:ring-1 focus:ring-burn-400"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Section({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-slate-800 px-5 py-4">
      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {title}
        {sub && <span className="ml-2 text-[10px] normal-case tracking-normal text-slate-600">{sub}</span>}
      </h4>
      {children}
    </section>
  );
}

function FocusDetail({ detail }: { detail: PastCaseDetail }) {
  return (
    <div className="space-y-2 text-xs text-slate-300">
      <div>
        <div className="text-[10px] uppercase tracking-wide text-slate-500">Transferred to</div>
        <div className="font-semibold text-white">{detail.selectedHospitalName ?? "—"}</div>
      </div>
      <dl className="grid grid-cols-2 gap-1">
        <dt className="text-slate-500">Physician</dt>
        <dd>{detail.physicianName ?? "—"}</dd>
        <dt className="text-slate-500">Tier</dt>
        <dd>{detail.tier ?? "—"}</dd>
        <dt className="text-slate-500">Mechanism</dt>
        <dd className="capitalize">{detail.mechanism ?? "—"}</dd>
        <dt className="text-slate-500">Additional</dt>
        <dd className="capitalize">
          {detail.additionalMechanisms.length > 0
            ? detail.additionalMechanisms.join(", ")
            : "—"}
        </dd>
        <dt className="text-slate-500">TBSA</dt>
        <dd>{detail.tbsaPercent != null ? `${detail.tbsaPercent}%` : "—"}</dd>
        <dt className="text-slate-500">Age</dt>
        <dd>{detail.ageYears ?? "—"}</dd>
        <dt className="text-slate-500">Mode</dt>
        <dd>{detail.confirmedTransportMode ?? "—"}</dd>
        <dt className="text-slate-500">Intake</dt>
        <dd>{new Date(detail.createdAt).toLocaleString()}</dd>
        <dt className="text-slate-500">Confirmed</dt>
        <dd>{detail.confirmedAt ? new Date(detail.confirmedAt).toLocaleString() : "—"}</dd>
        <dt className="text-slate-500">Transferred</dt>
        <dd>{detail.transferredAt ? new Date(detail.transferredAt).toLocaleString() : "—"}</dd>
      </dl>
      {detail.recommendedHospitalName &&
        detail.recommendedHospitalName !== detail.selectedHospitalName && (
          <div className="mt-1 rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-400">
            Ranker suggested <b>{detail.recommendedHospitalName}</b>
          </div>
        )}
    </div>
  );
}
