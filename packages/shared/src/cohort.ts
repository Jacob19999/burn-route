// Mass-casualty cohort normalization + per-patient hospital allocation.
//
// CaseInput carries a cohort template (top-level age/tbsa/mechanism/etc.) plus
// an optional `patients: PatientProfile[]` override. `normalizeToPatients`
// collapses either shape into a flat PatientProfile[] of length patientCount,
// so downstream code only has to deal with one representation.
//
// `allocateCohort` takes per-profile rankings (each unique profile hash mapped
// to a ranked candidate list) and a bed-availability map, and greedily assigns
// each patient to the highest-ranked hospital with beds remaining. Priority
// order: ABA-met > higher TBSA > age extreme (peds/elderly). Pure function;
// no I/O. The ranker and capacity cache are the impure bits and stay in the
// handlers.
import type { CaseInput, PatientProfile, RankedCandidate } from "./types.js";

export function normalizeToPatients(c: CaseInput): PatientProfile[] {
  const template: PatientProfile = {
    ageYears: c.ageYears,
    weightKg: c.weightKg,
    tbsaPercent: c.tbsaPercent,
    mechanism: c.mechanism,
    additionalMechanisms: c.additionalMechanisms,
    inhalationInjury: c.inhalationInjury,
    comorbidities: c.comorbidities,
  };
  const n = Math.max(1, c.patientCount);
  if (c.patients && c.patients.length > 0) {
    const out = c.patients.slice(0, n);
    while (out.length < n) out.push(template);
    return out;
  }
  return Array.from({ length: n }, () => template);
}

// Stable hash for profile dedup. Two patients with identical clinical inputs
// get the same hash so the handler can rank once and reuse the list for both.
export function profileHash(p: PatientProfile): string {
  const extras = [...p.additionalMechanisms].sort().join(",");
  const comorbs = [...p.comorbidities].sort().join(",");
  return [
    p.ageYears,
    p.tbsaPercent,
    p.mechanism,
    extras,
    p.inhalationInjury ? 1 : 0,
    comorbs,
  ].join("|");
}

export interface PatientAssignment {
  patientIndex: number;
  profile: PatientProfile;
  abaMet?: boolean;
  hospitalId: string | null;
  hospitalName: string | null;
  // Rank within that profile's personal candidate list (1-indexed). Null when
  // no candidates were returned at all.
  rank: number | null;
  // False when every candidate is at bed capacity — UI surfaces a surge call.
  assigned: boolean;
  reason: string;
}

export interface AllocateCohortArgs {
  patients: PatientProfile[];
  // One ranked candidate list per unique profile hash. The handler calls the
  // routing engine once per unique hash and populates this map.
  perProfileRanking: Map<string, RankedCandidate[]>;
  hashFor: (p: PatientProfile) => string;
  // hospitalId → beds remaining. null = bed count unknown (don't decrement
  // strictly; treat as always-open for allocation, UI flags "call to confirm").
  bedsAvailable: Map<string, number | null>;
  isAbaMet?: (p: PatientProfile) => boolean;
}

export function allocateCohort(args: AllocateCohortArgs): PatientAssignment[] {
  const { patients, perProfileRanking, hashFor, bedsAvailable, isAbaMet } = args;
  const bedBudget = new Map<string, number | null>(bedsAvailable);

  const assignments: PatientAssignment[] = patients.map((p, i) => ({
    patientIndex: i,
    profile: p,
    abaMet: isAbaMet ? isAbaMet(p) : undefined,
    hospitalId: null,
    hospitalName: null,
    rank: null,
    assigned: false,
    reason: "",
  }));

  // Priority sort: ABA-met first, then highest TBSA, then age-extreme
  // (pediatric <5 or elderly >65). Standard MCI triage heuristic.
  const order = patients
    .map((_, i) => i)
    .sort((a, b) => {
      const pa = patients[a]!;
      const pb = patients[b]!;
      const abaA = isAbaMet ? (isAbaMet(pa) ? 1 : 0) : 0;
      const abaB = isAbaMet ? (isAbaMet(pb) ? 1 : 0) : 0;
      if (abaA !== abaB) return abaB - abaA;
      if (pa.tbsaPercent !== pb.tbsaPercent) return pb.tbsaPercent - pa.tbsaPercent;
      const extremeA = pa.ageYears < 5 || pa.ageYears > 65 ? 1 : 0;
      const extremeB = pb.ageYears < 5 || pb.ageYears > 65 ? 1 : 0;
      return extremeB - extremeA;
    });

  for (const i of order) {
    const p = patients[i]!;
    const ranked = perProfileRanking.get(hashFor(p)) ?? [];
    let picked: RankedCandidate | null = null;
    let pickedRank = 0;
    for (let idx = 0; idx < ranked.length; idx += 1) {
      const c = ranked[idx]!;
      const budget = bedBudget.get(c.hospitalId);
      if (budget === undefined || budget === null) {
        // Unknown bed count — allow, don't decrement. UI already renders
        // "call to confirm" for this hospitalId.
        picked = c;
        pickedRank = idx + 1;
        break;
      }
      if (budget > 0) {
        picked = c;
        pickedRank = idx + 1;
        bedBudget.set(c.hospitalId, budget - 1);
        break;
      }
    }
    const a = assignments[i]!;
    if (picked) {
      a.hospitalId = picked.hospitalId;
      a.hospitalName = picked.name;
      a.rank = pickedRank;
      a.assigned = true;
      a.reason =
        pickedRank === 1
          ? `Top-ranked center for this patient's profile`
          : `Rank #${pickedRank} — higher-ranked centers at bed capacity`;
    } else if (ranked.length > 0) {
      const fallback = ranked[0]!;
      a.hospitalId = fallback.hospitalId;
      a.hospitalName = fallback.name;
      a.rank = 1;
      a.assigned = false;
      a.reason = "All ranked centers at bed capacity — surge call or regional overflow required";
    } else {
      a.reason = "No candidate hospitals returned for this profile";
    }
  }

  return assignments;
}

// Build a CaseInput-shaped object from a PatientProfile + the cohort's
// shared location/notes/patientCount. Useful for calling per-profile
// helpers (classifyAbaCriteria, routing-engine.rank) that take the full
// CaseInput type.
export function profileToCaseInput(profile: PatientProfile, cohort: CaseInput): CaseInput {
  return {
    ...cohort,
    ageYears: profile.ageYears,
    weightKg: profile.weightKg,
    tbsaPercent: profile.tbsaPercent,
    mechanism: profile.mechanism,
    additionalMechanisms: profile.additionalMechanisms,
    inhalationInjury: profile.inhalationInjury,
    comorbidities: profile.comorbidities,
  };
}
