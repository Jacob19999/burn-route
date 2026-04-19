import type { ReactNode } from "react";

// High-contrast status badges for clinical signals — kept compact but
// legible at a glance on ambulance laptops / tablets. Color semantics
// match the design spec: go (available), warn (call to confirm),
// stop (unavailable / degraded), info (system/map/navigation),
// neutral (low-priority metadata like "score 42").

type Tone = "go" | "warn" | "stop" | "info" | "neutral" | "emergency";
type Size = "sm" | "md";

const toneClass: Record<Tone, string> = {
  go: "bg-go-50 text-go-700 border-go-100",
  warn: "bg-warn-50 text-warn-700 border-warn-100",
  stop: "bg-stop-50 text-stop-700 border-stop-100",
  info: "bg-nav-50 text-nav-700 border-nav-100",
  neutral: "bg-ink-50 text-ink-600 border-ink-100",
  emergency: "bg-emergency-50 text-emergency-700 border-emergency-100",
};

const sizeClass: Record<Size, string> = {
  sm: "px-2 py-0.5 text-[11px]",
  md: "px-2.5 py-1 text-[12px]",
};

export interface BadgeProps {
  tone?: Tone;
  size?: Size;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
  title?: string;
}

export function Badge({
  tone = "neutral",
  size = "md",
  icon,
  children,
  className = "",
  title,
}: BadgeProps) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold tracking-tight ${toneClass[tone]} ${sizeClass[size]} ${className}`}
    >
      {icon ? <span aria-hidden className="flex shrink-0">{icon}</span> : null}
      {children}
    </span>
  );
}

// Live / pulsing variant — used for "calling transfer coordinator…"
// and other transient live states.
export function LiveBadge({ tone = "warn", children, className = "" }: Omit<BadgeProps, "icon" | "size">) {
  return (
    <Badge
      tone={tone}
      size="md"
      className={className}
      icon={
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-current" />
        </span>
      }
    >
      {children}
    </Badge>
  );
}
