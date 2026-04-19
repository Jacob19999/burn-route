import type { ReactNode } from "react";

// 12px uppercase letter-spaced eyebrow used for section titles inside
// intake cards, recommendation panels, admin tabs. Matches design spec
// typography hierarchy.

export function SectionLabel({
  children,
  className = "",
  tone = "neutral",
}: {
  children: ReactNode;
  className?: string;
  tone?: "neutral" | "accent";
}) {
  const toneClass = tone === "accent" ? "text-emergency-700" : "text-ink-400";
  return (
    <div className={`text-[11px] font-bold uppercase tracking-eyebrow ${toneClass} ${className}`}>
      {children}
    </div>
  );
}
