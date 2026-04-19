// Renders the existing 50-most-recent cases audit table. Extracted verbatim
// from the original /admin page so the new <AdminTabs> wrapper can switch
// between this and the Minnesota regional tab without touching the cases
// query or styling.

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

function tierColor(tier: string | null): string {
  const letter = tier?.charAt(0);
  if (letter === "A") return "bg-emerald-50 text-emerald-700";
  if (letter === "B") return "bg-amber-50 text-amber-700";
  if (letter === "C") return "bg-sky-50 text-sky-700";
  if (letter === "D") return "bg-red-50 text-red-700";
  return "bg-slate-50 text-slate-600";
}

export function CasesTab({
  cases,
  hospitals,
}: {
  cases: CaseRow[];
  hospitals: Map<string, string>;
}) {
  return (
    <>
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
                    {c.degradation_tier?.charAt(0) ?? "—"}
                  </span>
                </td>
                <td className="px-4 py-3 capitalize text-slate-700">{c.mechanism ?? "—"}</td>
                <td className="px-4 py-3 text-right text-slate-700">{c.age_years ?? "—"}</td>
                <td className="px-4 py-3 text-right text-slate-700">
                  {c.tbsa_percent != null ? `${c.tbsa_percent}%` : "—"}
                </td>
                <td className="px-4 py-3 text-slate-700">
                  {c.recommended_hospital_id
                    ? hospitals.get(c.recommended_hospital_id) ?? c.recommended_hospital_id.slice(0, 8)
                    : "—"}
                </td>
                <td className="px-4 py-3 text-slate-500">
                  {c.created_by ? c.created_by.slice(0, 16) + "…" : "single-session"}
                </td>
                <td className="px-4 py-3 text-xs text-slate-500">
                  {new Date(c.created_at).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-4 text-xs text-slate-400">
        Production deploy gates this page behind Cloudflare Zero Trust (admin-email-domain restricted). See
        docs/security-posture.md.
      </p>
    </>
  );
}

export type { CaseRow };
