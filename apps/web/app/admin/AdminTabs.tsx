"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { CasesTab, type CaseRow } from "./CasesTab";

// Lazy-load the Minnesota tab so Leaflet (which requires window) never tries
// to render during SSR. Mirrors the pattern used by apps/web/app/intake/IntakeForm.tsx
// for the intake RouteMap.
const MinnesotaTab = dynamic(() => import("./minnesota/MinnesotaTab").then((m) => m.MinnesotaTab), {
  ssr: false,
  loading: () => (
    <div className="flex h-[70vh] w-full items-center justify-center rounded-card border border-ink-100 bg-white text-[14px] text-ink-400">
      Loading Minnesota regional view…
    </div>
  ),
});

type Tab = "cases" | "mn";

function readInitialTab(): Tab {
  if (typeof window === "undefined") return "cases";
  const q = new URLSearchParams(window.location.search);
  return q.get("tab") === "mn" ? "mn" : "cases";
}

export function AdminTabs({
  cases,
  hospitalsEntries,
  physiciansEntries,
}: {
  cases: CaseRow[];
  hospitalsEntries: Array<[string, string]>;
  physiciansEntries: Array<[string, string]>;
}) {
  const [tab, setTab] = useState<Tab>("cases");
  useEffect(() => {
    setTab(readInitialTab());
  }, []);

  function selectTab(next: Tab) {
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "mn") url.searchParams.set("tab", "mn");
      else url.searchParams.delete("tab");
      window.history.replaceState({}, "", url.toString());
    }
  }

  const hospitals = new Map(hospitalsEntries);
  const physicians = new Map(physiciansEntries);

  return (
    <div>
      <div
        role="tablist"
        className="mb-6 inline-flex rounded-clinical border border-ink-100 bg-white p-1 shadow-sm"
      >
        <TabButton active={tab === "cases"} onClick={() => selectTab("cases")}>
          Active cases
        </TabButton>
        <TabButton active={tab === "mn"} onClick={() => selectTab("mn")}>
          Minnesota
        </TabButton>
      </div>

      {tab === "cases" && (
        <CasesTab cases={cases} hospitals={hospitals} physicians={physicians} />
      )}
      {tab === "mn" && <MinnesotaTab />}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`min-h-[40px] rounded-lg px-4 text-[13px] font-semibold transition ${
        active ? "bg-ink-900 text-white shadow-sm" : "text-ink-500 hover:text-ink-800"
      }`}
    >
      {children}
    </button>
  );
}
