// Intake-form persistence layer.
//
// EMS/physicians routinely refresh the browser or get logged out between
// running a case and getting a unit on the ground. Without persistence the
// entire recommendation panel (ranked centers, docs, confirmed plan) would
// disappear — forcing a re-entry of age / TBSA / mechanism and another
// /rank round trip just to get back to where they were.
//
// We snapshot the whole intake view-model to localStorage on every
// meaningful change and rehydrate on mount. The Re-run button re-submits
// the same cached inputs to overwrite the cache with a fresh rank; the
// New-patient button clears the cache entirely and resets the form.
//
// Scope: single-user browser. We intentionally don't namespace by Clerk
// userId because (a) localStorage is per-profile already and (b) the
// existing demo flow runs Clerk-less. If a shared kiosk ever lands we can
// add user-scoped keys without changing call-sites (the key lives here).

const CACHE_KEY = "triaggent:intake:cache:v1";
const CACHE_VERSION = 1;

// Matches the shape Results / RankedCandidate consume. Kept structural /
// loose so a minor downstream field addition doesn't invalidate caches
// in the wild — missing fields simply render as empty.
export interface IntakeCachePayload {
  version: number;
  savedAt: string;
  form: {
    mode: "zip" | "address";
    zip: string;
    splitZipChoice: unknown | null;
    street: string;
    city: string;
    stateCode: string;
    resolvedLoc: { lat: number; lng: number; source: string } | null;
    patientCount: string;
    age: string;
    tbsa: string;
    additionalPatients: Array<{
      age: string;
      tbsa: string;
      mechanism: string;
      inhalation: boolean;
      comorbidities: string[];
    }>;
    mechanism: string;
    additionalMechanisms: string[];
    inhalation: boolean;
    comorbidities: string[];
    weightKg?: string;
    burnDepth?: string;
    burnRegions?: string[];
    electricalVoltage?: string;
    inhalationSigns?: string[];
    poorlyControlledPain?: boolean;
    concomitantTrauma?: boolean;
    traumaDominant?: boolean;
    transferOriginType?: string;
    chemicalAgent?: string;
    notes?: string;
  };
  result?: unknown | null;
  triage?: unknown | null;
  caseSnapshot?: unknown | null;
  docs?: unknown | null;
  confirmedHospitalId?: string | null;
  confirmedTransportMode?: "ground" | "air" | null;
  transferred?: boolean;
}

export function loadIntakeCache(): IntakeCachePayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IntakeCachePayload;
    if (!parsed || parsed.version !== CACHE_VERSION) return null;
    if (!parsed.form) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveIntakeCache(payload: Omit<IntakeCachePayload, "version" | "savedAt">): void {
  if (typeof window === "undefined") return;
  try {
    const full: IntakeCachePayload = {
      version: CACHE_VERSION,
      savedAt: new Date().toISOString(),
      ...payload,
    };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(full));
  } catch {
    // Quota exceeded / private-mode — fail silently. The in-memory state
    // still drives the UI for the current session.
  }
}

export function clearIntakeCache(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CACHE_KEY);
  } catch {
    /* noop */
  }
}
