"use client";

import { useState, useTransition } from "react";
import { resetCase2, type ResetResult } from "./actions";

// Renders a small "Reset Case 2 cache" button that wipes Grossman's
// capacity_signal rows so the next /intake submit triggers a fresh Retell
// call instead of serving the cache. Displays the last-run outcome inline.

export function ResetCase2Button() {
  const [pending, startTransition] = useTransition();
  const [last, setLast] = useState<{ at: Date; result: ResetResult } | null>(null);

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          startTransition(async () => {
            const r = await resetCase2();
            setLast({ at: new Date(), result: r });
          });
        }}
        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:border-burn-300 hover:bg-burn-50 hover:text-burn-800 disabled:opacity-60"
      >
        {pending ? "Resetting…" : "Reset Case 2 cache"}
      </button>
      {last && (
        <span className={`text-xs ${last.result.ok ? "text-emerald-700" : "text-red-700"}`}>
          {last.result.ok ? "✓" : "✗"} {last.result.message} · {last.at.toLocaleTimeString()}
        </span>
      )}
    </div>
  );
}
