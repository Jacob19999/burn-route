import Link from "next/link";
import type { ReactNode } from "react";

// Consistent top bar used on every page when Clerk is disabled (demo
// mode). When Clerk is enabled the equivalent is rendered inside
// app/clerk-shell.tsx. Either way the visual language is identical:
//   [logo] … [system-status pill] [audit pill] [profile/sign-in]
//
// Kept as a server component (no "use client") so it can be embedded
// into both server pages (/, /admin) without a bundle hit.

export function TopBar({
  rightSlot,
  status = "ready",
}: {
  rightSlot?: ReactNode;
  status?: "ready" | "degraded" | "offline";
}) {
  const toneMap = {
    ready: {
      label: "System ready",
      bg: "bg-go-50",
      dot: "bg-go-500",
      text: "text-go-700",
      border: "border-go-100",
    },
    degraded: {
      label: "Degraded",
      bg: "bg-warn-50",
      dot: "bg-warn-500",
      text: "text-warn-700",
      border: "border-warn-100",
    },
    offline: {
      label: "Offline",
      bg: "bg-stop-50",
      dot: "bg-stop-500",
      text: "text-stop-700",
      border: "border-stop-100",
    },
  } as const;
  const tone = toneMap[status];
  return (
    <header className="sticky top-0 z-30 border-b border-ink-100/80 bg-white/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 md:px-8">
        <Link href="/" className="flex items-center gap-2 hover:opacity-80">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/triaggent-logo-and-name.svg" alt="Triaggent" className="h-7 w-auto md:h-8" />
        </Link>
        <div className="flex items-center gap-2 md:gap-3">
          <span
            className={`hidden items-center gap-1.5 rounded-full border ${tone.bg} ${tone.border} px-2.5 py-1 text-[11px] font-semibold ${tone.text} sm:inline-flex`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
            {tone.label}
          </span>
          <span className="hidden items-center gap-1.5 rounded-full border border-ink-100 bg-white px-2.5 py-1 text-[11px] font-semibold text-ink-500 md:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-ink-400" />
            Audit active
          </span>
          {rightSlot}
        </div>
      </div>
    </header>
  );
}
