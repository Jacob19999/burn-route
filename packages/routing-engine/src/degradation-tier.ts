import type { DegradationTier } from "@triaggent/shared";

export type DegradationReason =
  | "full_strict_match"
  | "partial_match_fallback"
  | "no_clinical_params"
  | "validation_failed"
  | "edge_cached_fallback"
  | "registry_error"
  | "no_candidates";

export function assignDegradationTier(reason: DegradationReason): DegradationTier {
  switch (reason) {
    case "full_strict_match":
      return "A";
    case "partial_match_fallback":
      return "B";
    case "no_clinical_params":
    case "validation_failed":
      return "C";
    case "edge_cached_fallback":
    case "registry_error":
    case "no_candidates":
      return "D";
  }
}

export function fallbackReasonFromString(reason: string): DegradationReason {
  if (reason.includes("validation") || reason.includes("missing_clinical")) return "validation_failed";
  if (reason.includes("partial")) return "partial_match_fallback";
  if (reason.includes("edge") || reason.includes("network") || reason.includes("registry")) return "edge_cached_fallback";
  return "full_strict_match";
}
