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
        className="min-h-[36px] rounded-full border border-ink-100 bg-white px-3.5 text-[12px] font-semibold text-ink-600 shadow-sm transition hover:border-emergency-200 hover:bg-emergency-50 hover:text-emergency-700 disabled:opacity-60"
      >
        {pending ? "Resetting…" : "Reset Case 2 cache"}
      </button>
      {last && (
        <span className={`text-[12px] font-medium ${last.result.ok ? "text-go-700" : "text-stop-700"}`}>
          {last.result.ok ? "✓" : "✗"} {last.result.message} · {last.at.toLocaleTimeString()}
        </span>
      )}
    </div>
  );
}
