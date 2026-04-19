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
    <div className="flex h-[70vh] w-full items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-sm text-slate-400">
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
}: {
  cases: CaseRow[];
  hospitalsEntries: Array<[string, string]>;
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

  return (
    <div>
      <div role="tablist" className="mb-6 flex items-center gap-1 border-b border-slate-200 text-sm">
        <TabButton active={tab === "cases"} onClick={() => selectTab("cases")}>
          Cases
        </TabButton>
        <TabButton active={tab === "mn"} onClick={() => selectTab("mn")}>
          Minnesota
        </TabButton>
      </div>

      {tab === "cases" && <CasesTab cases={cases} hospitals={hospitals} />}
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
      className={`relative -mb-px px-4 py-2 font-medium transition ${
        active ? "border-b-2 border-burn-700 text-burn-700" : "text-slate-500 hover:text-slate-700"
      }`}
    >
      {children}
    </button>
  );
}
