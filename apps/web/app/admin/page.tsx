import { supabaseService } from "@triaggent/shared";
import { ResetCase2Button } from "./ResetCase2Button";
import { AdminTabs } from "./AdminTabs";
import type { CaseRow } from "./CasesTab";

// Admin surface. Two tabs:
//   1. Cases      — 50 most recent cases audit trail (existing behavior,
//                   query and columns identical to pre-refactor).
//   2. Minnesota  — Regional-manager live map (BEI overlay, physicians,
//                   active patients with confirmed routes, capacity, and
//                   past-patients history).
// The server shell stays responsible for loading the cases data so the
// existing audit table continues to render on first paint without a client
// round-trip. The new tab content is loaded dynamically (see AdminTabs).

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface HospitalLookup {
  id: string;
  name: string;
}

async function loadCases(): Promise<{ cases: CaseRow[]; hospitals: Map<string, string> }> {
  const db = supabaseService();
  const { data: cases } = await db
    .from("cases")
    .select(
      "id, age_years, tbsa_percent, mechanism, degradation_tier, recommended_hospital_id, status, created_at, created_by",
    )
    .order("created_at", { ascending: false })
    .limit(50);
  const rows = (cases ?? []) as CaseRow[];
  const hospitalIds = Array.from(
    new Set(rows.map((r) => r.recommended_hospital_id).filter(Boolean)),
  ) as string[];
  const hospitals = new Map<string, string>();
  if (hospitalIds.length > 0) {
    const { data: hs } = await db.from("hospitals").select("id, name").in("id", hospitalIds);
    for (const h of (hs ?? []) as HospitalLookup[]) hospitals.set(h.id, h.name);
  }
  return { cases: rows, hospitals };
}

export default async function AdminPage() {
  const { cases, hospitals } = await loadCases();
  const hospitalsEntries = Array.from(hospitals.entries());
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-6 py-10">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-burn-700">Triaggent Admin</h1>
            <p className="mt-1 text-sm text-slate-500">
              Case audit trail · Minnesota regional operations
            </p>
          </div>
          <div className="flex items-center gap-4">
            <ResetCase2Button />
            <a href="/" className="text-xs text-slate-500 underline">
              ← back to intake
            </a>
          </div>
        </header>

        <AdminTabs cases={cases} hospitalsEntries={hospitalsEntries} />
      </div>
    </main>
  );
}
