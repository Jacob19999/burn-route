import type { HTMLAttributes } from "react";

// Clinical card — the visual atom of Triaggent. Rounded ≥18px, subtle
// border, minimal shadow, generous padding. Every important surface
// (recommendation, intake, case row, map wrapper) lives inside one of
// these so the app feels cohesive.
//
// Variants:
//   default    — standard white card on canvas background.
//   elevated   — slightly deeper shadow for hero / primary recommendation.
//   flush      — transparent, no border (groups cards inside a section).
//   callout    — accent-toned (emergency orange wash) for urgent hero blocks.

type Variant = "default" | "elevated" | "flush" | "callout";
type Padding = "none" | "sm" | "md" | "lg";

const variantClass: Record<Variant, string> = {
  default: "bg-white border border-ink-100 shadow-card",
  elevated: "bg-white border border-ink-100 shadow-card-hover",
  flush: "bg-transparent",
  callout:
    "bg-gradient-to-br from-emergency-50 via-white to-white border border-emergency-100 shadow-card",
};

const paddingClass: Record<Padding, string> = {
  none: "",
  sm: "p-4",
  md: "p-5 md:p-6",
  lg: "p-6 md:p-8",
};

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: Variant;
  padding?: Padding;
  asChild?: boolean;
}

export function Card({
  variant = "default",
  padding = "md",
  className = "",
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-card ${variantClass[variant]} ${paddingClass[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
