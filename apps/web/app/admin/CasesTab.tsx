import { Badge } from "../components/ui";

// Renders the 50 most recent in-flight cases (status in intake/routed/
// transferred). Closed and error rows are filtered out server-side — see
// apps/web/app/admin/page.tsx::loadCases.

interface CaseRow {
  id: string;
  age_years: number | null;
  tbsa_percent: number | null;
  mechanism: string | null;
  additional_mechanisms: string[] | null;
  degradation_tier: string | null;
  recommended_hospital_id: string | null;
  status: string | null;
  created_at: string;
  created_by: string | null;
  physician_id: string | null;
}

function tierTone(tier: string | null): "go" | "warn" | "info" | "stop" | "neutral" {
  const letter = tier?.charAt(0);
  if (letter === "A") return "go";
  if (letter === "B") return "warn";
  if (letter === "C") return "info";
  if (letter === "D") return "stop";
  return "neutral";
}

function statusMeta(status: string | null): {
  label: string;
  tone: "go" | "warn" | "info" | "stop" | "neutral";
} {
  switch (status) {
    case "intake":
      return { label: "Awaiting plan", tone: "warn" };
    case "routed":
      return { label: "Plan confirmed", tone: "info" };
    case "transferred":
      return { label: "In transfer", tone: "go" };
    default:
      return { label: status ?? "—", tone: "neutral" };
  }
}

export function CasesTab({
  cases,
  hospitals,
  physicians,
}: {
  cases: CaseRow[];
  hospitals: Map<string, string>;
  // Lookup from physician_id (uuid) OR created_by (Clerk user id string) to
  // the physician's display name. Merged into a single map by the server.
  physicians: Map<string, string>;
}) {
  return (
    <>
      <div className="overflow-hidden rounded-card border border-ink-100 bg-white shadow-card">
        <table className="w-full text-[13px]">
          <thead className="bg-canvas-50 text-[11px] font-bold uppercase tracking-eyebrow text-ink-400">
            <tr>
              <th className="px-4 py-3 text-left">Case</th>
              <th className="px-4 py-3 text-left">State</th>
              <th className="px-4 py-3 text-left">Tier</th>
              <th className="px-4 py-3 text-left">Mechanism</th>
              <th className="px-4 py-3 text-right">Age</th>
              <th className="px-4 py-3 text-right">TBSA</th>
              <th className="px-4 py-3 text-left">Recommended</th>
              <th className="px-4 py-3 text-left">Physician</th>
              <th className="px-4 py-3 text-left">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {cases.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-ink-400">
                  No active cases. All patients are finalized or no intake has
                  been submitted yet.
                </td>
              </tr>
            )}
            {cases.map((c) => {
              const state = statusMeta(c.status);
              return (
              <tr key={c.id} className="transition hover:bg-canvas-50">
                <td className="px-4 py-3 font-mono text-[12px] text-ink-500">{c.id.slice(0, 8)}</td>
                <td className="px-4 py-3">
                  <Badge tone={state.tone} size="sm">
                    {state.label}
                  </Badge>
                </td>
                <td className="px-4 py-3">
                  <Badge tone={tierTone(c.degradation_tier)} size="sm">
                    {c.degradation_tier?.charAt(0) ?? "—"}
                  </Badge>
                </td>
                <td
                  className="px-4 py-3 capitalize text-ink-700"
                  title={
                    c.additional_mechanisms && c.additional_mechanisms.length > 0
                      ? `Primary: ${c.mechanism ?? "—"}; also: ${c.additional_mechanisms.join(", ")}`
                      : undefined
                  }
                >
                  {c.mechanism ?? "—"}
                  {c.additional_mechanisms && c.additional_mechanisms.length > 0 && (
                    <span className="ml-1 rounded bg-ink-100 px-1 py-0 text-[10px] font-medium normal-case text-ink-600">
                      +{c.additional_mechanisms.length}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink-900">
                  {c.age_years ?? "—"}
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink-900">
                  {c.tbsa_percent != null ? `${c.tbsa_percent}%` : "—"}
                </td>
                <td className="px-4 py-3 text-ink-700">
                  {c.recommended_hospital_id
                    ? hospitals.get(c.recommended_hospital_id) ?? c.recommended_hospital_id.slice(0, 8)
                    : "—"}
                </td>
                <td className="px-4 py-3 text-ink-700">
                  {(() => {
                    const name =
                      (c.physician_id && physicians.get(c.physician_id)) ||
                      (c.created_by && physicians.get(c.created_by)) ||
                      null;
                    if (name) return name;
                    return (
                      <span className="text-ink-400">
                        {c.created_by ? "unnamed physician" : "single-session"}
                      </span>
                    );
                  })()}
                </td>
                <td className="px-4 py-3 text-[12px] text-ink-500">
                  {new Date(c.created_at).toLocaleString()}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="mt-4 text-[11px] text-ink-400">
        Production deploy gates this page behind Cloudflare Zero Trust (admin-email-domain restricted). See
        docs/security-posture.md.
      </p>
    </>
  );
}

export type { CaseRow };
