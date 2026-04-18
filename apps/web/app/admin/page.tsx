import { supabaseService } from "@triaggent/shared";
import { ResetCase2Button } from "./ResetCase2Button";

// Minimal admin cases dashboard per Triaggent.md L568 ("cases log under
// physician account"). Shows the 50 most recent cases with tier, mechanism,
// TBSA, and recommended center. When Clerk is provisioned, this route is
// gated behind Cloudflare Zero Trust (see docs/security-posture.md);
// until then it is reachable in demo mode so judges can see the audit trail.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface CaseRow {
  id: string;
  age_years: number | null;
  tbsa_percent: number | null;
  mechanism: string | null;
  degradation_tier: string | null;
  recommended_hospital_id: string | null;
  status: string | null;
  created_at: string;
  created_by: string | null;
}

interface HospitalLookup {
  id: string;
  name: string;
}

async function loadCases(): Promise<{ cases: CaseRow[]; hospitals: Map<string, string> }> {
  const db = supabaseService();
  const { data: cases } = await db
    .from("cases")
    .select("id, age_years, tbsa_percent, mechanism, degradation_tier, recommended_hospital_id, status, created_at, created_by")
    .order("created_at", { ascending: false })
    .limit(50);
  const rows = (cases ?? []) as CaseRow[];
  const hospitalIds = Array.from(new Set(rows.map((r) => r.recommended_hospital_id).filter(Boolean))) as string[];
  const hospitals = new Map<string, string>();
  if (hospitalIds.length > 0) {
    const { data: hs } = await db.from("hospitals").select("id, name").in("id", hospitalIds);
    for (const h of (hs ?? []) as HospitalLookup[]) hospitals.set(h.id, h.name);
  }
  return { cases: rows, hospitals };
}

function tierColor(tier: string | null): string {
  if (tier === "A_full_match") return "bg-emerald-50 text-emerald-700";
  if (tier === "B_partial_match") return "bg-amber-50 text-amber-700";
  if (tier === "C_no_clinical_params") return "bg-sky-50 text-sky-700";
  if (tier === "D_edge_cached_fallback") return "bg-red-50 text-red-700";
  return "bg-slate-50 text-slate-600";
}

export default async function AdminPage() {
  const { cases, hospitals } = await loadCases();
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-burn-700">Triaggent Admin</h1>
            <p className="mt-1 text-sm text-slate-500">
              50 most recent cases · audit trail for routed recommendations
            </p>
          </div>
          <div className="flex items-center gap-4">
            <ResetCase2Button />
            <a href="/" className="text-xs text-slate-500 underline">← back to intake</a>
          </div>
        </header>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left">Case</th>
                <th className="px-4 py-3 text-left">Tier</th>
                <th className="px-4 py-3 text-left">Mechanism</th>
                <th className="px-4 py-3 text-right">Age</th>
                <th className="px-4 py-3 text-right">TBSA</th>
                <th className="px-4 py-3 text-left">Recommended</th>
                <th className="px-4 py-3 text-left">Physician</th>
                <th className="px-4 py-3 text-left">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cases.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    No cases yet. Submit one from the intake form.
                  </td>
                </tr>
              )}
              {cases.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600">{c.id.slice(0, 8)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${tierColor(c.degradation_tier)}`}>
                      {c.degradation_tier ?? "—"}
                    </span>
                  </td>
                  <td className="px-4 py-3 capitalize text-slate-700">{c.mechanism ?? "—"}</td>
                  <td className="px-4 py-3 text-right text-slate-700">{c.age_years ?? "—"}</td>
                  <td className="px-4 py-3 text-right text-slate-700">{c.tbsa_percent != null ? `${c.tbsa_percent}%` : "—"}</td>
                  <td className="px-4 py-3 text-slate-700">
                    {c.recommended_hospital_id ? (hospitals.get(c.recommended_hospital_id) ?? c.recommended_hospital_id.slice(0, 8)) : "—"}
                  </td>
                  <td className="px-4 py-3 text-slate-500">{c.created_by ? c.created_by.slice(0, 16) + "…" : "single-session"}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{new Date(c.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-4 text-xs text-slate-400">
          Production deploy gates this page behind Cloudflare Zero Trust (admin-email-domain restricted). See docs/security-posture.md.
        </p>
      </div>
    </main>
  );
}
