"use client";

import { useState, useCallback, useMemo, useEffect, useRef, type FormEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { resolveZip, splitZipEntry, type SplitZipOption } from "@triaggent/shared/geocode";
import { deriveAirState } from "@triaggent/shared/air-state";
import {
  buildPrenotifScript,
  type BurnDecision,
  type BurnDepth,
  type BurnRegion,
  type ElectricalVoltage,
  type InhalationSign,
  type Mechanism,
  type StagedTransferPlan,
  type TransferOriginType,
} from "@triaggent/shared";
import type { ClinicalTriageBundle } from "@triaggent/clinical-rag/types";
import { MnTransferModal } from "./MnTransferModal";
import { DemoPresetStrip, ExtendedClinicalFields } from "./ExtendedClinicalFields";
import type { DemoPreset } from "./demoPresets";
import { TriageCommandTabs } from "./TriageCommandTabs";
import { loadIntakeCache, saveIntakeCache, clearIntakeCache } from "./intakeCache";
import {
  Card,
  Button,
  ButtonLink,
  Badge,
  LiveBadge,
  SectionLabel,
  Stat,
  ArrowRightIcon,
  PhoneIcon,
  PlayIcon,
  DownloadIcon,
  CheckIcon,
  FlameIcon,
  TruckIcon,
  PlaneIcon,
  ClockIcon,
  AlertIcon,
  DropletIcon,
  FlaskIcon,
  BoltIcon,
  HandIcon,
  LungsIcon,
  MoreIcon,
} from "../components/ui";
import type { SVGProps, ComponentType } from "react";

const RouteMap = dynamic(() => import("./RouteMap").then((m) => m.RouteMap), {
  ssr: false,
  loading: () => (
    <div className="h-80 w-full animate-pulse rounded-card border border-ink-100 bg-canvas-100" />
  ),
});

const LocationMinimap = dynamic(() => import("./LocationMinimap"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-canvas-100" />,
});

interface TransportBreakdown {
  groundMinutes: number | null;
  groundMiles: number | null;
  airMinutes: number | null;
  airDistanceNm: number | null;
  airCruiseMinutes: number | null;
  activationMin: number;
  groundToLaunchMin: number;
  landingMin: number;
  handoffMin: number;
  cruiseKnots: number;
  // Spec-alignment fields (see @triaggent/shared TransportBreakdown).
  timeSavedMinutes?: number;
  routingSource?: "AWS Location" | "OSRM" | "Haversine";
  weatherGated?: boolean;
  coverageGated?: boolean;
}

interface RankedCandidate {
  hospitalId: string;
  name: string;
  location: { lat: number; lng: number };
  city?: string;
  state?: string;
  capabilityScore: number;
  transportMinutes: number;
  transportMode: "ground" | "air";
  reasoning: string;
  transportBreakdown?: TransportBreakdown;
  capacityConfidence?: number;
  capacityAvailable?: string;
  bedsAvailable?: number | null;
  bedsSufficient?: boolean | null;
  callToConfirm?: boolean;
  // Polled-updated fields (Case 2 live-call flow).
  capacitySource?: string;       // "cache" | "tinyfish" | "retell" | "stale"
  capacityObservedAt?: string;   // ISO; drives the "refreshed N min ago" subline.
  capacityCallState?: "idle" | "calling" | "resolved";
  // Per-hospital transfer protocol read from hospitals.metadata via /rank.
  // Present only for scraped hospitals (see scripts/scrape-regions-burn.ts);
  // when populated, drives the prenotif preview readback.
  transferProtocol?: {
    acceptsCriteria?: string;
    requiredFields?: string[];
    sourceUrl?: string;
  };
}

// ABA referral-criteria verdict — mirrors the shared type. Attached by the
// rank endpoints so the Results UI can surface "Optional transfer" framing
// when the case doesn't meet mandated-transfer criteria.
interface AbaCriteriaVerdict {
  met: boolean;
  triggers: string[];
  reason: string;
}

interface PatientProfileView {
  ageYears: number;
  tbsaPercent: number;
  mechanism: string;
  additionalMechanisms?: string[];
  inhalationInjury?: boolean;
  comorbidities?: string[];
}

interface PatientAssignmentView {
  patientIndex: number;
  profile: PatientProfileView;
  abaMet?: boolean;
  hospitalId: string | null;
  hospitalName: string | null;
  rank: number | null;
  assigned: boolean;
  reason: string;
}

interface RoutingRecommendation {
  tier: string;
  candidates: RankedCandidate[];
  generatedAt: string;
  caseId: string;
  patientLocation?: { lat: number; lng: number; source?: string };
  patientCount?: number;
  cohortSummary?: {
    patientCount: number;
    cohortFitsTop1: boolean;
    top3CombinedBeds: number;
    allAssigned?: boolean;
    distinctHospitals?: number;
  };
  abaCriteria?: AbaCriteriaVerdict;
  burnDecision?: BurnDecision;
  stagedTransfer?: StagedTransferPlan;
  patients?: PatientProfileView[];
  assignments?: PatientAssignmentView[];
}

const MECHANISMS = ["flame", "scald", "chemical", "electrical", "contact", "inhalation", "other"] as const;

// Mechanism → glyph. Kept alongside the enum so the PillGrid below stays
// a dumb list component and we only touch one place when adding a mechanism.
const MECHANISM_ICONS: Record<
  (typeof MECHANISMS)[number],
  ComponentType<SVGProps<SVGSVGElement>>
> = {
  flame: FlameIcon,
  scald: DropletIcon,
  chemical: FlaskIcon,
  electrical: BoltIcon,
  contact: HandIcon,
  inhalation: LungsIcon,
  other: MoreIcon,
};
type LocationMode = "zip" | "address";

interface ResolvedLoc {
  lat: number;
  lng: number;
  source: string;
}

const COMORBIDITIES: Array<{ value: string; label: string }> = [
  { value: "diabetes", label: "Diabetes" },
  { value: "cardiac", label: "Cardiac disease" },
  { value: "renal", label: "CKD / renal" },
  { value: "immunosuppression", label: "Immunosuppression" },
  { value: "pregnancy", label: "Pregnancy" },
  { value: "anticoagulation", label: "Anticoagulation" },
];

// Spec §3.3 "Capacity source" — raw `capacity_signals.source` value from
// the cascade (cache → TinyFish → Retell → manual) mapped to the
// dispatcher-facing label. "unknown" means no signal row was available
// and the card should say "call to confirm".
const SIGNAL_SOURCE_LABEL: Record<string, string> = {
  cache: "Cache (< 30 min)",
  tinyfish: "TinyFish scrape",
  retell: "Retell call-back",
  manual: "Manual entry",
  stale: "Stale signal",
  unknown: "Call to confirm",
};

// Spec §4 required caveat — must appear anywhere air minutes are shown.
// Stored as a constant so primary + backup list render the exact same
// text and a single edit keeps them in sync.
const AIR_MODE_CAVEAT =
  "Air transport is a modeled accessibility scenario. It does not guarantee aircraft availability, dispatch approval, weather acceptance, crew availability, or receiving-center acceptance.";

// Dispatcher-facing labels for the 7 spec §4 recommendation states.
const AIR_STATE_LABEL: Record<string, string> = {
  air_recommended: "Air recommended",
  ground_recommended: "Ground recommended",
  air_not_feasible_weather: "Air blocked — weather",
  air_not_feasible_coverage: "Air blocked — HEMS coverage",
  air_not_feasible_landing_infrastructure: "Air blocked — landing",
  air_not_worth_overhead: "Air not worth overhead",
  capacity_unknown_call_to_confirm: "Capacity unknown — call",
};

const SIGNAL_SOURCE_UNKNOWN = "Call to confirm";

function signalSourceLabel(source: string | undefined | null): string {
  if (!source) return SIGNAL_SOURCE_UNKNOWN;
  return SIGNAL_SOURCE_LABEL[source] ?? SIGNAL_SOURCE_UNKNOWN;
}

// Cosmetic capability chips on both primary and backup cards. Driven by
// the reasoning blob the ranker produces server-side — real matching
// happens in the routing engine, this is display-only. Pure function so
// BackupCard can call it too without re-inventing the regex.
function derivedCapabilities(
  c: RankedCandidate,
): Array<{ label: string; tone: "go" | "info" | "neutral" }> {
  const out: Array<{ label: string; tone: "go" | "info" | "neutral" }> = [];
  const r = (c.reasoning || "").toLowerCase();
  if (r.includes("aba-verified") || r.includes("aba verified") || r.includes("aba")) {
    out.push({ label: "ABA verified", tone: "go" });
  }
  if (r.includes("pediatric")) {
    out.push({ label: "Pediatric capable", tone: "info" });
  }
  if (r.includes("hems")) {
    out.push({ label: "Helipad on-site", tone: "info" });
  }
  const accepting =
    c.capacityAvailable === "available" ||
    (typeof c.bedsAvailable === "number" && c.bedsSufficient !== false);
  if (accepting) out.push({ label: "Accepting transfers", tone: "go" });
  return out;
}

// US states + DC. Used for the address-mode state dropdown. Values are
// 2-letter USPS codes so downstream geocoding (address-to-coords API)
// and audit logs stay unchanged — this is purely a UX upgrade from a
// cramped 2-character text input to a proper <select>.
const US_STATES: Array<[string, string]> = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"],
  ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"],
  ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
  ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
  ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
  ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
  ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
  ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"],
  ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"],
  ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
  ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
  ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

export function IntakeForm() {
  const [mode, setMode] = useState<LocationMode>("zip");
  const [zip, setZip] = useState("");
  const [splitZipChoice, setSplitZipChoice] = useState<SplitZipOption | null>(null);
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [stateCode, setStateCode] = useState("");

  // Resolved patient coords drive both the minimap preview and the preferred
  // submit payload (server short-circuits {lat,lng} without re-geocoding).
  // ZIP tab populates this client-side from the 33k-centroid bundle as the
  // user types; Address tab fills it on "Get location" click.
  const [resolvedLoc, setResolvedLoc] = useState<ResolvedLoc | null>(null);
  const [addrBusy, setAddrBusy] = useState(false);
  const [addrError, setAddrError] = useState<string | null>(null);

  // Detect ZIPs that straddle water (e.g. 49950 — Copper Harbor mainland +
  // Isle Royale). Centroid geocoding collapses them to one point; without
  // disambiguation an island patient would get a drivable ground route.
  const splitZip = useMemo(() => {
    if (mode !== "zip" || zip.length !== 5) return null;
    return splitZipEntry(zip);
  }, [mode, zip]);
  useEffect(() => {
    if (postHydrateGraceRef.current) return;
    setSplitZipChoice(null);
  }, [zip, mode]);

  // Auto-resolve the ZIP centroid locally as the user types — no network.
  // Split-ZIP choice overrides the centroid (island vs mainland, etc).
  useEffect(() => {
    if (mode !== "zip") return;
    if (splitZip) {
      if (splitZipChoice) {
        setResolvedLoc({ lat: splitZipChoice.lat, lng: splitZipChoice.lng, source: "split_zip" });
      } else {
        setResolvedLoc(null);
      }
      return;
    }
    if (zip.length === 5) {
      const hit = resolveZip(zip);
      if (hit) {
        setResolvedLoc({ lat: hit.lat, lng: hit.lng, source: hit.source });
        return;
      }
    }
    setResolvedLoc(null);
  }, [mode, zip, splitZip, splitZipChoice]);

  // Address-tab: any edit invalidates the previously resolved pin (forces
  // a fresh "Get location" click before submit). Also clears on tab switch
  // *into* address mode so the previous ZIP-tab pin doesn't leak across.
  useEffect(() => {
    if (mode !== "address") return;
    if (postHydrateGraceRef.current) return;
    setResolvedLoc(null);
    setAddrError(null);
  }, [mode, street, city, stateCode]);

  const [patientCount, setPatientCount] = useState("1");
  const [age, setAge] = useState("");
  const [tbsa, setTbsa] = useState("");
  // Additional-patient clinical profiles — one entry per patient *beyond*
  // patient 1. When patientCount = 3 this array has length 2. Each entry
  // holds the raw string input values so the <input type="number"> can be
  // emptied / retyped freely (storing as Number would collapse "" → 0,
  // which blocks backspace and produces leading-zero artifacts like 040).
  // Comorbidities are cohort-wide by design and intentionally absent here.
  type AdditionalPatient = {
    age: string;
    tbsa: string;
    mechanism: (typeof MECHANISMS)[number];
    inhalation: boolean;
    comorbidities: string[];
  };
  const [additionalPatients, setAdditionalPatients] = useState<AdditionalPatient[]>([]);
  type Mechanism = (typeof MECHANISMS)[number];
  const [mechanism, setMechanism] = useState<Mechanism>("flame");
  // Ordered list (selection order) of extra mechanisms. Never contains
  // `mechanism` itself; promoting one of these to primary swaps the two.
  const [additionalMechanisms, setAdditionalMechanisms] = useState<Mechanism[]>([]);
  const [inhalation, setInhalation] = useState(false);
  const [comorbidities, setComorbidities] = useState<Set<string>>(new Set());
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [weightKg, setWeightKg] = useState("");
  const [burnDepth, setBurnDepth] = useState<BurnDepth>("unknown");
  const [burnRegions, setBurnRegions] = useState<BurnRegion[]>([]);
  const [electricalVoltage, setElectricalVoltage] = useState<ElectricalVoltage>("none");
  const [inhalationSigns, setInhalationSigns] = useState<InhalationSign[]>([]);
  const [poorlyControlledPain, setPoorlyControlledPain] = useState(false);
  const [concomitantTrauma, setConcomitantTrauma] = useState(false);
  const [traumaDominant, setTraumaDominant] = useState(false);
  const [transferOriginType, setTransferOriginType] = useState<TransferOriginType>("scene");
  const [chemicalAgent, setChemicalAgent] = useState("");
  const [notes, setNotes] = useState("");

  // Keep the inhalation chip and the inhalationInjury boolean bidirectionally
  // synced — whichever one the physician touches, the other follows, so a
  // case with inhalation = true shows it in *both* surfaces downstream
  // (briefings, admin, PDFs).
  const inhalationInMechanisms =
    mechanism === "inhalation" || additionalMechanisms.includes("inhalation");
  useEffect(() => {
    if (inhalationInMechanisms && !inhalation) setInhalation(true);
  }, [inhalationInMechanisms, inhalation]);

  // Sync additionalPatients array to patientCount. Growing the count appends
  // blank entries (user must fill them in); shrinking drops trailing entries.
  // Not doing this in a useMemo/derived because the state is user-editable.
  useEffect(() => {
    const desired = Math.max(0, (Math.max(1, Number(patientCount) || 1)) - 1);
    setAdditionalPatients((prev) => {
      if (prev.length === desired) return prev;
      if (prev.length > desired) return prev.slice(0, desired);
      const pad: AdditionalPatient[] = Array.from({ length: desired - prev.length }, () => ({
        age: "",
        tbsa: "",
        mechanism: "flame",
        inhalation: false,
        comorbidities: [],
      }));
      return [...prev, ...pad];
    });
  }, [patientCount]);

  function updateAdditionalPatient(i: number, patch: Partial<AdditionalPatient>) {
    setAdditionalPatients((prev) => prev.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));
  }

  function toggleMechanism(v: Mechanism) {
    if (v === mechanism) {
      // Clicking the primary clears it; if there are additional mechanisms,
      // promote the oldest (first in selection order) to primary so the case
      // always has a headline mechanism. If not, fall back to "other".
      const [promoted, ...rest] = additionalMechanisms;
      if (promoted) {
        setMechanism(promoted);
        setAdditionalMechanisms(rest);
      } else {
        setMechanism("other");
      }
      if (v === "inhalation") setInhalation(false);
      return;
    }
    setAdditionalMechanisms((prev) => {
      if (prev.includes(v)) {
        const next = prev.filter((m) => m !== v);
        if (v === "inhalation" && mechanism !== "inhalation") setInhalation(false);
        return next;
      }
      if (v === "inhalation") setInhalation(true);
      return [...prev, v];
    });
  }

  function promoteMechanism(v: Mechanism) {
    if (v === mechanism) return;
    if (!additionalMechanisms.includes(v)) return;
    const demoted = mechanism;
    setMechanism(v);
    setAdditionalMechanisms((prev) => {
      const without = prev.filter((m) => m !== v);
      return [demoted, ...without];
    });
  }

  // When the physician toggles the inhalation checkbox directly, mirror the
  // change into the mechanism list. Setting it on adds "inhalation" as an
  // additional mechanism (if not already the primary); clearing it removes
  // the chip from wherever it currently lives.
  function setInhalationSynced(next: boolean) {
    setInhalation(next);
    if (next) {
      if (mechanism !== "inhalation" && !additionalMechanisms.includes("inhalation")) {
        setAdditionalMechanisms((prev) => [...prev, "inhalation"]);
      }
    } else {
      if (mechanism === "inhalation") {
        const [promoted, ...rest] = additionalMechanisms;
        if (promoted) {
          setMechanism(promoted);
          setAdditionalMechanisms(rest);
        } else {
          setMechanism("other");
        }
      } else if (additionalMechanisms.includes("inhalation")) {
        setAdditionalMechanisms((prev) => prev.filter((m) => m !== "inhalation"));
      }
    }
  }

  function toggleComorb(v: string) {
    setComorbidities((prev) => {
      const next = new Set(prev);
      if (next.has(v)) next.delete(v); else next.add(v);
      return next;
    });
  }

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RoutingRecommendation | null>(null);
  const [triage, setTriage] = useState<ClinicalTriageBundle | null>(null);
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageError, setTriageError] = useState<string | null>(null);
  const [docs, setDocs] = useState<DocumentsResponse | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  // True while re-rendering docs after a physician override (non-#1 pick or
  // mode toggle). Drives distinct copy in BriefingPanel so the physician
  // sees "Regenerating…" instead of the initial "Generating…".
  const [docsRegenerating, setDocsRegenerating] = useState(false);
  const pollStopRef = useRef<{ stop: boolean } | null>(null);
  const [caseSnapshot, setCaseSnapshot] = useState<CaseSnapshot | null>(null);
  const [mnModalFor, setMnModalFor] = useState<RankedCandidate | null>(null);
  // Physician plan-confirmation / transfer state. Additive: only drives the
  // new footer in <Results>; does not alter the existing ranker/poll/docs
  // flow above. When confirmedHospitalId is set the matching candidate is
  // highlighted and the "Mark transferred" button appears.
  const [confirmedHospitalId, setConfirmedHospitalId] = useState<string | null>(null);
  const [confirmedTransportMode, setConfirmedTransportMode] = useState<"ground" | "air" | null>(null);
  const [transferred, setTransferred] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  // Persistence — hydrate cached intake state on first mount so a page
  // refresh (or a forced re-login that kicks the user back to /intake)
  // doesn't clobber an in-progress case. The ref gates the *write* effect
  // below: until we've finished restoring, we must not overwrite cache
  // with the default empty state. See intakeCache.ts for the schema.
  const hydratedRef = useRef(false);
  // Short window after hydration during which the input-driven "reset"
  // effects (clear splitZipChoice, clear resolvedLoc in address mode)
  // no-op. Those effects were designed around user typing, not state
  // restoration — without this gate they'd immediately wipe the
  // hydrated pin + split-zip selection on the render following mount.
  const postHydrateGraceRef = useRef(false);
  const [cacheSavedAt, setCacheSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (hydratedRef.current) return;
    const cached = loadIntakeCache();
    if (!cached) {
      hydratedRef.current = true;
      return;
    }
    const f = cached.form;
    if (f.mode === "zip" || f.mode === "address") setMode(f.mode);
    if (typeof f.zip === "string") setZip(f.zip);
    if (f.splitZipChoice) setSplitZipChoice(f.splitZipChoice as SplitZipOption);
    if (typeof f.street === "string") setStreet(f.street);
    if (typeof f.city === "string") setCity(f.city);
    if (typeof f.stateCode === "string") setStateCode(f.stateCode);
    if (f.resolvedLoc) setResolvedLoc(f.resolvedLoc);
    if (typeof f.patientCount === "string") setPatientCount(f.patientCount);
    if (typeof f.age === "string") setAge(f.age);
    if (typeof f.tbsa === "string") setTbsa(f.tbsa);
    if (Array.isArray(f.additionalPatients)) {
      setAdditionalPatients(
        f.additionalPatients.map((p) => ({
          age: p.age ?? "",
          tbsa: p.tbsa ?? "",
          mechanism: (MECHANISMS as readonly string[]).includes(p.mechanism)
            ? (p.mechanism as (typeof MECHANISMS)[number])
            : "flame",
          inhalation: Boolean(p.inhalation),
          comorbidities: Array.isArray(p.comorbidities) ? p.comorbidities : [],
        })),
      );
    }
    if (f.mechanism && (MECHANISMS as readonly string[]).includes(f.mechanism)) {
      setMechanism(f.mechanism as Mechanism);
    }
    if (Array.isArray(f.additionalMechanisms)) {
      setAdditionalMechanisms(
        f.additionalMechanisms.filter((m): m is Mechanism =>
          (MECHANISMS as readonly string[]).includes(m),
        ),
      );
    }
    if (typeof f.inhalation === "boolean") setInhalation(f.inhalation);
    if (Array.isArray(f.comorbidities)) setComorbidities(new Set(f.comorbidities));
    if (typeof f.weightKg === "string") setWeightKg(f.weightKg);
    if (typeof f.burnDepth === "string") setBurnDepth(f.burnDepth as BurnDepth);
    if (Array.isArray(f.burnRegions)) setBurnRegions(f.burnRegions as BurnRegion[]);
    if (typeof f.electricalVoltage === "string") setElectricalVoltage(f.electricalVoltage as ElectricalVoltage);
    if (Array.isArray(f.inhalationSigns)) setInhalationSigns(f.inhalationSigns as InhalationSign[]);
    if (typeof f.poorlyControlledPain === "boolean") setPoorlyControlledPain(f.poorlyControlledPain);
    if (typeof f.concomitantTrauma === "boolean") setConcomitantTrauma(f.concomitantTrauma);
    if (typeof f.traumaDominant === "boolean") setTraumaDominant(f.traumaDominant);
    if (typeof f.transferOriginType === "string") setTransferOriginType(f.transferOriginType as TransferOriginType);
    if (typeof f.chemicalAgent === "string") setChemicalAgent(f.chemicalAgent);
    if (typeof f.notes === "string") setNotes(f.notes);
    if (cached.result) setResult(cached.result as RoutingRecommendation);
    if (cached.triage) setTriage(cached.triage as ClinicalTriageBundle);
    if (cached.caseSnapshot) setCaseSnapshot(cached.caseSnapshot as CaseSnapshot);
    if (cached.docs) setDocs(cached.docs as DocumentsResponse);
    if (typeof cached.confirmedHospitalId === "string") {
      setConfirmedHospitalId(cached.confirmedHospitalId);
    }
    if (cached.confirmedTransportMode === "ground" || cached.confirmedTransportMode === "air") {
      setConfirmedTransportMode(cached.confirmedTransportMode);
    }
    if (typeof cached.transferred === "boolean") setTransferred(cached.transferred);
    setCacheSavedAt(cached.savedAt);
    // Mark hydrated on the next tick so React commits the state setters
    // before the write-effect fires and re-serializes them back out.
    // The grace window covers the two or three dependent-effect passes
    // triggered by the batch of setState calls above.
    postHydrateGraceRef.current = true;
    Promise.resolve().then(() => {
      hydratedRef.current = true;
    });
    const graceTimer = setTimeout(() => {
      postHydrateGraceRef.current = false;
    }, 250);
    return () => clearTimeout(graceTimer);
  }, []);

  // Write-through — any change to tracked state after hydration is
  // flushed to localStorage on the next microtask. JSON.stringify is
  // cheap at this payload size and a crash between keystrokes would
  // lose at most one field, so no debounce is needed.
  useEffect(() => {
    if (!hydratedRef.current) return;
    const savedAt = new Date().toISOString();
    saveIntakeCache({
      form: {
        mode,
        zip,
        splitZipChoice,
        street,
        city,
        stateCode,
        resolvedLoc,
        patientCount,
        age,
        tbsa,
        additionalPatients,
        mechanism,
        additionalMechanisms,
        inhalation,
        comorbidities: Array.from(comorbidities),
        weightKg,
        burnDepth,
        burnRegions,
        electricalVoltage,
        inhalationSigns,
        poorlyControlledPain,
        concomitantTrauma,
        traumaDominant,
        transferOriginType,
        chemicalAgent,
        notes,
      },
      result,
      triage,
      caseSnapshot,
      docs,
      confirmedHospitalId,
      confirmedTransportMode,
      transferred,
    });
    setCacheSavedAt(savedAt);
  }, [
    mode,
    zip,
    splitZipChoice,
    street,
    city,
    stateCode,
    resolvedLoc,
    patientCount,
    age,
    tbsa,
    additionalPatients,
    mechanism,
    additionalMechanisms,
    inhalation,
    comorbidities,
    weightKg,
    burnDepth,
    burnRegions,
    electricalVoltage,
    inhalationSigns,
    poorlyControlledPain,
    concomitantTrauma,
    traumaDominant,
    transferOriginType,
    chemicalAgent,
    notes,
    result,
    triage,
    caseSnapshot,
    docs,
    confirmedHospitalId,
    confirmedTransportMode,
    transferred,
  ]);

  // "New patient" — wipe the entire intake state (form fields, cached
  // result, confirmation + transfer flags, docs) and purge localStorage
  // so a physician taking a second patient starts fully clean without
  // any residual selections from the previous case. Called from the
  // Results header and the sticky mobile CTA area.
  const resetAll = useCallback(() => {
    if (pollStopRef.current) pollStopRef.current.stop = true;
    pollStopRef.current = null;
    setMode("zip");
    setZip("");
    setSplitZipChoice(null);
    setStreet("");
    setCity("");
    setStateCode("");
    setResolvedLoc(null);
    setAddrBusy(false);
    setAddrError(null);
    setPatientCount("1");
    setAge("");
    setTbsa("");
    setAdditionalPatients([]);
    setMechanism("flame");
    setAdditionalMechanisms([]);
    setInhalation(false);
    setComorbidities(new Set());
    setActivePresetId(null);
    setWeightKg("");
    setBurnDepth("unknown");
    setBurnRegions([]);
    setElectricalVoltage("none");
    setInhalationSigns([]);
    setPoorlyControlledPain(false);
    setConcomitantTrauma(false);
    setTraumaDominant(false);
    setTransferOriginType("scene");
    setChemicalAgent("");
    setNotes("");
    setResult(null);
    setTriage(null);
    setTriageLoading(false);
    setTriageError(null);
    setDocs(null);
    setDocsLoading(false);
    setDocsRegenerating(false);
    setCaseSnapshot(null);
    setMnModalFor(null);
    setConfirmedHospitalId(null);
    setConfirmedTransportMode(null);
    setTransferred(false);
    setConfirmError(null);
    setError(null);
    setGeoError(null);
    setCacheSavedAt(null);
    clearIntakeCache();
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  function patientLocationPayload() {
    // Prefer client-resolved coords — server short-circuits {lat,lng} without
    // re-geocoding, saving a Census/Nominatim hop on the hot path.
    if (resolvedLoc) {
      return { lat: resolvedLoc.lat, lng: resolvedLoc.lng };
    }
    if (mode === "zip") {
      // Split-ZIP disambiguation: submit the chosen option's coords directly
      // so the server never sees an ambiguous {zip}.
      if (splitZip && splitZipChoice) {
        return { lat: splitZipChoice.lat, lng: splitZipChoice.lng };
      }
      return { zip };
    }
    // Address tab without a resolved pin: fall back to raw fields; server
    // resolveLocation will do Census OneLine → Nominatim.
    if (street) {
      return { address: [street, city, stateCode].filter(Boolean).join(", ") };
    }
    if (city && stateCode) {
      return { city, state: stateCode.toUpperCase() };
    }
    return { address: "" };
  }

  // Polls /capacity every 4s, up to 90s, merging fresh signals into the
  // candidates. Stops early when every awaiting hospital is resolved or
  // the stopHandle is tripped (e.g. user submits a new case).
  const pollCapacity = useCallback((apiBase: string, hospitalIds: string[], stopHandle: { stop: boolean }) => {
    const started = Date.now();
    const DEADLINE_MS = 90_000;
    const INTERVAL_MS = 4_000;
    const tick = async () => {
      if (stopHandle.stop) return;
      if (Date.now() - started > DEADLINE_MS) return;
      try {
        const res = await fetch(`${apiBase}/capacity?hospitalIds=${encodeURIComponent(hospitalIds.join(","))}`);
        const json = (await res.json()) as { signals?: Array<{ hospital_id: string; available?: string; source?: string; beds_available?: number | null; confidence?: number; observed_at?: string }> };
        if (stopHandle.stop) return;
        const byHid = new Map((json.signals ?? []).map((s) => [s.hospital_id, s]));
        setResult((prev) => {
          if (!prev) return prev;
          let anyCalling = false;
          const pcount = prev.patientCount ?? 1;
          const next = prev.candidates.map((c) => {
            const s = byHid.get(c.hospitalId);
            if (!s || !s.available) {
              if (c.capacityCallState === "calling") anyCalling = true;
              return c;
            }
            // Fresh signal landed. Update the badge fields and recompute
            // bedsSufficient — /rank initially returned null here because
            // the hospital had no cache hit; now that we know the bed count
            // we can say whether the cohort fits.
            const newBeds = s.beds_available ?? c.bedsAvailable ?? null;
            const newSufficient = typeof newBeds === "number" ? newBeds >= pcount : c.bedsSufficient;
            return {
              ...c,
              capacityAvailable: s.available,
              capacityConfidence: s.confidence ?? c.capacityConfidence,
              bedsAvailable: newBeds,
              bedsSufficient: newSufficient,
              capacitySource: s.source ?? c.capacitySource,
              capacityObservedAt: s.observed_at ?? c.capacityObservedAt,
              capacityCallState: "resolved" as const,
              callToConfirm: false,
            };
          });
          // Stop polling if everyone has resolved.
          if (!anyCalling) stopHandle.stop = true;
          return { ...prev, candidates: next };
        });
      } catch {
        /* transient network issue — try again next tick */
      }
      if (!stopHandle.stop) setTimeout(tick, INTERVAL_MS);
    };
    setTimeout(tick, INTERVAL_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (pollStopRef.current) pollStopRef.current.stop = true;
    };
  }, []);

  const locationSummary = useMemo(() => {
    if (mode === "zip") return zip || "—";
    if (resolvedLoc && mode === "address") return "pinned";
    const parts = [street, city, stateCode.toUpperCase()].filter(Boolean);
    return parts.length ? parts.join(", ") : "—";
  }, [mode, zip, resolvedLoc, street, city, stateCode]);

  const hasLocation =
    mode === "zip"
      ? Boolean(zip && (!splitZip || splitZipChoice))
      : Boolean(resolvedLoc || (city && stateCode) || street);

  const canSubmit = Boolean(hasLocation && age && tbsa && !loading);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setTriage(null);
    setTriageLoading(false);
    setTriageError(null);
    setDocs(null);
    setDocsLoading(false);
    setDocsRegenerating(false);
    setMnModalFor(null);
    setLoading(true);
    setConfirmedHospitalId(null);
    setConfirmedTransportMode(null);
    setTransferred(false);
    setConfirmError(null);
    const pcount = Math.max(1, Number(patientCount) || 1);
    const parsedWeight = Number(weightKg);
    const hasValidWeight = weightKg.trim() !== "" && Number.isFinite(parsedWeight) && parsedWeight > 0;
    const templateProfile = {
      ageYears: Number(age),
      ...(hasValidWeight ? { weightKg: parsedWeight } : {}),
      tbsaPercent: Number(tbsa),
      mechanism,
      additionalMechanisms,
      inhalationInjury: inhalation || inhalationInMechanisms,
      comorbidities: Array.from(comorbidities),
    };
    const patients = pcount > 1
      ? [
          templateProfile,
          ...additionalPatients.slice(0, pcount - 1).map((p) => ({
            ageYears: Number(p.age) || 0,
            tbsaPercent: Number(p.tbsa) || 0,
            mechanism: p.mechanism,
            additionalMechanisms: [] as Mechanism[],
            inhalationInjury: p.inhalation,
            comorbidities: p.comorbidities,
          })),
        ]
      : undefined;
    const body: Record<string, unknown> = {
      patientLocation: patientLocationPayload(),
      ageYears: Number(age),
      ...(hasValidWeight ? { weightKg: parsedWeight } : {}),
      tbsaPercent: Number(tbsa),
      mechanism,
      additionalMechanisms,
      inhalationInjury: inhalation || inhalationInMechanisms,
      comorbidities: Array.from(comorbidities),
      burnDepth,
      burnRegions,
      electricalVoltage,
      inhalationSigns,
      poorlyControlledPain,
      concomitantTrauma,
      traumaDominant: concomitantTrauma ? traumaDominant : false,
      transferOriginType,
      ...(chemicalAgent.trim() ? { chemicalAgent: chemicalAgent.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      patientCount: pcount,
    };
    if (patients) body.patients = patients;
    setCaseSnapshot({
      ageYears: templateProfile.ageYears,
      tbsaPercent: templateProfile.tbsaPercent,
      mechanism: templateProfile.mechanism,
      additionalMechanisms: templateProfile.additionalMechanisms,
      inhalationInjury: templateProfile.inhalationInjury,
      comorbidities: templateProfile.comorbidities,
      patientLocation: body.patientLocation as Record<string, unknown>,
      patientCount: pcount,
      patients,
    });
    const apiBase = process.env.NEXT_PUBLIC_TRIAGGENT_API
      ? process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "")
      : "";
    const rankEndpoint = apiBase ? `${apiBase}/rank` : "/api/rank";
    const headers: Record<string, string> = { "content-type": "application/json" };
    try {
      const res = await fetch(rankEndpoint, { method: "POST", headers, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      const rec = data as RoutingRecommendation;
      // Pre-mark hospitals that triggered the call-to-confirm path so the
      // badge renders as "Calling…" immediately rather than flashing amber
      // then transitioning. Actual state updates arrive via polling below.
      rec.candidates = rec.candidates.map((c) => ({
        ...c,
        capacityCallState: c.callToConfirm ? "calling" : "resolved",
      }));
      setResult(rec);
      setTimeout(() => document.getElementById("triaggent-results")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);

      // Run 4-stage Verified Clinical RAG + AST Fluid Math + Focus Graph
      setTriageLoading(true);
      setTriageError(null);
      fetch("/api/triage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          caseId: rec.caseId,
          caseInput: body,
          candidates: rec.candidates,
        }),
      })
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
          setTriage(d as ClinicalTriageBundle);
        })
        .catch((err) => {
          setTriageError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => setTriageLoading(false));

      // Case 2 live-call flow: for any hospital without a fresh cached
      // signal, kick off the Retell cascade + poll /capacity until the
      // webhook lands a new row.
      const callIds = rec.candidates.filter((c) => c.callToConfirm).map((c) => c.hospitalId);
      if (apiBase && callIds.length > 0) {
        const stopHandle = { stop: false };
        pollStopRef.current = stopHandle;
        const clientEnv = process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development";
        fetch(`${apiBase}/capacity-refresh`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ caseId: rec.caseId, hospitalIds: callIds, clientEnv }),
        }).catch(() => {});
        pollCapacity(apiBase, callIds, stopHandle);
      }

      // Per MD Step 5 + Step 6: auto-fire /render-documents in the background.
      // ElevenLabs briefing auto-plays when ready; React-PDF packet gets a
      // download button. Only run against the full Lambda endpoint (skip in
      // pure local dev where NEXT_PUBLIC_TRIAGGENT_API is unset).
      if (apiBase) {
        setDocsLoading(true);
        fetch(`${apiBase}/render-documents`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...body, caseId: (data as RoutingRecommendation).caseId, ensureCaseRow: false }),
        })
          .then(async (r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const d = (await r.json()) as DocumentsResponse;
            setDocs(d);
          })
          .catch((err) => {
            setDocs({ caseId: (data as RoutingRecommendation).caseId, voice: { error: String(err) }, pdf: { error: String(err) } });
          })
          .finally(() => setDocsLoading(false));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function confirmPlan(hospitalId: string, transportMode: "ground" | "air") {
    if (!result) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      const res = await fetch(`/api/cases/${result.caseId}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ selectedHospitalId: hospitalId, transportMode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setConfirmedHospitalId(hospitalId);
      setConfirmedTransportMode(transportMode);

      // Regenerate voice briefing + transfer packet if the physician
      // overrode the ranker's top pick or flipped transport mode. The
      // initial /render-documents call narrated candidates[0]; the docs
      // in S3 are now stale for the actually-confirmed plan, so we
      // re-invoke with the selection pinned and overwrite in place.
      const top = result.candidates[0];
      const isOverride = Boolean(
        top && (top.hospitalId !== hospitalId || top.transportMode !== transportMode),
      );
      const apiBase = process.env.NEXT_PUBLIC_TRIAGGENT_API
        ? process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "")
        : "";
      if (isOverride && apiBase && caseSnapshot) {
        setDocsRegenerating(true);
        setDocsLoading(true);
        setDocs(null);
        fetch(`${apiBase}/render-documents`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            caseId: result.caseId,
            patientLocation: caseSnapshot.patientLocation,
            ageYears: caseSnapshot.ageYears,
            tbsaPercent: caseSnapshot.tbsaPercent,
            mechanism: caseSnapshot.mechanism,
            additionalMechanisms: caseSnapshot.additionalMechanisms,
            inhalationInjury: caseSnapshot.inhalationInjury,
            comorbidities: caseSnapshot.comorbidities,
            patientCount: caseSnapshot.patientCount,
            patients: caseSnapshot.patients,
            ensureCaseRow: false,
            selectedHospitalId: hospitalId,
            confirmedTransportMode: transportMode,
          }),
        })
          .then(async (r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const d = (await r.json()) as DocumentsResponse;
            setDocs(d);
          })
          .catch((err) => {
            setDocs({
              caseId: result.caseId,
              voice: { error: String(err) },
              pdf: { error: String(err) },
            });
          })
          .finally(() => {
            setDocsLoading(false);
            setDocsRegenerating(false);
          });
      }
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : String(err));
    } finally {
      setConfirmBusy(false);
    }
  }

  async function markTransferred() {
    if (!result) return;
    setTransferBusy(true);
    setConfirmError(null);
    try {
      const res = await fetch(`/api/cases/${result.caseId}/transfer`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setTransferred(true);
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : String(err));
    } finally {
      setTransferBusy(false);
    }
  }

  function useMyLocation() {
    setGeoError(null);
    if (typeof window === "undefined" || !navigator.geolocation) {
      setGeoError("Geolocation is not available in this browser.");
      return;
    }
    if (!window.isSecureContext) {
      setGeoError("Geolocation requires HTTPS.");
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        // Drop the pin immediately from browser coords so the minimap reacts
        // before the Census ZIP lookup round-trips. The ZIP-auto-resolve
        // effect will overwrite with the centroid once setZip fires.
        setMode("zip");
        setResolvedLoc({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          source: "browser_geo",
        });
        try {
          // Proxy through our own API — the Census geocoder doesn't send
          // CORS headers, so calling it directly from the browser fails.
          const r = await fetch(
            `/api/geo/zip-from-coords?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}`,
          );
          if (!r.ok) throw new Error(`ZIP lookup HTTP ${r.status}`);
          const j = (await r.json()) as { zip?: string | null };
          if (j.zip) {
            setZip(j.zip);
            return;
          }
          setGeoError("No US ZIP found at your location — enter manually.");
        } catch (err) {
          setGeoError(`Lookup failed: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setGeoBusy(false);
        }
      },
      (err) => {
        setGeoBusy(false);
        const msg =
          err.code === err.PERMISSION_DENIED ? "Location permission denied."
          : err.code === err.POSITION_UNAVAILABLE ? "Location unavailable."
          : err.code === err.TIMEOUT ? "Location request timed out."
          : err.message || "Could not get location.";
        setGeoError(msg);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60_000 },
    );
  }

  // Address tab — resolve street/city/state to a pin via our server proxy.
  // Server does Census OneLine → Nominatim; we just render the result.
  async function resolveAddressLocation() {
    setAddrError(null);
    const trimmedStreet = street.trim();
    const trimmedCity = city.trim();
    const trimmedState = stateCode.trim().toUpperCase();
    if (!trimmedStreet && !(trimmedCity && trimmedState.length === 2)) {
      setAddrError("Enter a street, or city + 2-letter state.");
      return;
    }
    setAddrBusy(true);
    try {
      const r = await fetch("/api/geo/address-to-coords", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          street: trimmedStreet,
          city: trimmedCity,
          state: trimmedState,
        }),
      });
      const j = (await r.json()) as {
        lat?: number;
        lng?: number;
        source?: string;
        error?: string;
      };
      if (!r.ok || typeof j.lat !== "number" || typeof j.lng !== "number") {
        setAddrError(j.error ?? `Lookup failed (HTTP ${r.status})`);
        return;
      }
      setResolvedLoc({ lat: j.lat, lng: j.lng, source: j.source ?? "server" });
    } catch (err) {
      setAddrError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddrBusy(false);
    }
  }

  const canGetAddressLocation =
    !addrBusy &&
    (street.trim().length > 0 || (city.trim().length > 0 && stateCode.trim().length === 2));

  const applyDemoPreset = useCallback((preset: DemoPreset) => {
    setActivePresetId(preset.id);
    setMode("zip");
    setZip(preset.zip);
    setSplitZipChoice(null);
    setPatientCount("1");
    setAge(preset.age);
    setWeightKg(preset.weightKg);
    setTbsa(preset.tbsa);
    setMechanism(preset.mechanism);
    setAdditionalMechanisms(preset.additionalMechanisms);
    setInhalation(preset.inhalation);
    setComorbidities(new Set(preset.comorbidities));
    setBurnDepth(preset.burnDepth);
    setBurnRegions(preset.burnRegions);
    setElectricalVoltage(preset.electricalVoltage);
    setInhalationSigns(preset.inhalationSigns);
    setPoorlyControlledPain(preset.poorlyControlledPain);
    setConcomitantTrauma(preset.concomitantTrauma);
    setTraumaDominant(preset.traumaDominant);
    setTransferOriginType(preset.transferOriginType);
    setChemicalAgent(preset.chemicalAgent);
    setNotes(preset.notes);
    setResult(null);
    setTriage(null);
    setTriageError(null);
    setError(null);
  }, []);

  const showElectrical =
    mechanism === "electrical" || additionalMechanisms.includes("electrical");
  const showChemical =
    mechanism === "chemical" || additionalMechanisms.includes("chemical");

  return (
    <div className="space-y-6 pb-28 md:pb-0">
      <DemoPresetStrip activePresetId={activePresetId} onSelect={applyDemoPreset} />
      <form onSubmit={onSubmit}>
        <Card padding="lg" className="grid gap-7">
          {/* Section 1 — Location
              Strategy: the map is supporting evidence, not filler. Before a
              pin resolves, the section is just the mode toggle + input
              row(s), full-width, no dead space. Once we have coords, a
              full-width "pinned" HUD strip slides in below with the map,
              a glass-card coords chip on the left, and a Change action on
              the right. This matches the design spec's "decision-first"
              layout — user sees fields, commits, then gets visual proof. */}
          <section className="grid gap-3">
            <SectionLabel>Location</SectionLabel>
            <SegmentedControl
              options={[
                { v: "zip", label: "By postal code" },
                { v: "address", label: "By address" },
              ]}
              value={mode}
              onChange={(v) => setMode(v as LocationMode)}
            />
            {mode === "zip" ? (
              <div className="grid gap-3">
                <div className="flex items-start gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{5}"
                    maxLength={5}
                    autoFocus
                    placeholder="ZIP — e.g. 59101"
                    value={zip}
                    onChange={(e) => setZip(e.target.value)}
                    className="input flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={useMyLocation}
                    disabled={geoBusy}
                    className="shrink-0 whitespace-nowrap"
                    leadingIcon={<CrosshairIcon className="h-[14px] w-[14px]" />}
                  >
                    {geoBusy ? "Locating…" : "Use my location"}
                  </Button>
                </div>
                {geoError && <InlineError>{geoError}</InlineError>}
                {splitZip && (
                  <div className="rounded-clinical border border-warn-200 bg-warn-50 p-4">
                    <div className="flex items-center gap-2">
                      <AlertIcon className="h-4 w-4 text-warn-700" />
                      <div className="font-display text-[14px] font-semibold text-warn-800">
                        ZIP {zip} spans water — confirm location
                      </div>
                    </div>
                    <div className="mt-1 text-[12px] text-warn-700">
                      {splitZip.note ?? splitZip.label}
                    </div>
                    <div className="mt-3 grid gap-1.5 md:grid-cols-2">
                      {splitZip.options.map((opt) => {
                        const checked = splitZipChoice?.id === opt.id;
                        return (
                          <label
                            key={opt.id}
                            className={`flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition ${
                              checked
                                ? "border-emergency-300 bg-white font-semibold text-ink-900"
                                : "border-warn-100 bg-white/60 text-ink-700 hover:bg-white"
                            }`}
                          >
                            <input
                              type="radio"
                              name="split-zip-choice"
                              checked={checked}
                              onChange={() => setSplitZipChoice(opt)}
                              className="h-4 w-4 accent-emergency-600"
                            />
                            <span>{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid gap-3">
                <input
                  type="text"
                  placeholder="Street address"
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  className="input"
                  autoComplete="street-address"
                />
                <div className="grid grid-cols-5 gap-2">
                  <input
                    type="text"
                    placeholder="City"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="input col-span-3"
                    autoComplete="address-level2"
                  />
                  <select
                    value={stateCode}
                    onChange={(e) => setStateCode(e.target.value)}
                    autoComplete="address-level1"
                    aria-label="State"
                    className="input col-span-2 appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 20 20%22 fill=%22%2366788A%22><path fill-rule=%22evenodd%22 d=%22M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 011.08 1.04l-4.25 4.38a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z%22 clip-rule=%22evenodd%22/></svg>')] bg-[length:16px_16px] bg-[right_12px_center] bg-no-repeat pr-9"
                  >
                    <option value="">State</option>
                    {US_STATES.map(([code, name]) => (
                      <option key={code} value={code}>
                        {code} — {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={resolveAddressLocation}
                    disabled={!canGetAddressLocation}
                    className="shrink-0"
                    leadingIcon={<CrosshairIcon className="h-[14px] w-[14px]" />}
                  >
                    {addrBusy ? "Locating…" : "Get location"}
                  </Button>
                </div>
                {addrError && <InlineError>{addrError}</InlineError>}
              </div>
            )}
            {resolvedLoc && (
              <PinnedLocationCard
                patient={resolvedLoc}
                label={pinnedLabel(mode, zip, street, city, stateCode)}
                onChange={() => setResolvedLoc(null)}
              />
            )}
          </section>

          <Divider />

          {/* Section 2 — Clinical */}
          <section className="grid gap-4">
            <SectionLabel>Injury</SectionLabel>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Age" hint="years">
                <input
                  type="number"
                  min={0}
                  max={120}
                  required
                  inputMode="numeric"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="input"
                />
              </Field>
              <Field label="TBSA" hint="% · rule of 9s">
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  required
                  inputMode="decimal"
                  value={tbsa}
                  onChange={(e) => setTbsa(e.target.value)}
                  className="input"
                />
              </Field>
              <Field label="# of patients" hint="1 = single · 2+ = mass-cas">
                <input
                  type="number"
                  min={1}
                  max={50}
                  required
                  inputMode="numeric"
                  value={patientCount}
                  onChange={(e) => setPatientCount(e.target.value)}
                  placeholder="1"
                  className="input"
                />
              </Field>
            </div>

            <div>
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <div className="text-[13px] font-semibold text-ink-700">Mechanism</div>
                <div className="text-[11px] text-ink-400">
                  tap to toggle · long-press or double-tap to set primary
                </div>
              </div>
              <MechanismGrid
                options={MECHANISMS.map((m) => ({
                  v: m,
                  label: m,
                  Icon: MECHANISM_ICONS[m],
                }))}
                primary={mechanism}
                additional={additionalMechanisms}
                onToggle={toggleMechanism}
                onPromote={promoteMechanism}
              />
              {additionalMechanisms.length > 0 && (
                <div className="mt-2 text-[12px] text-ink-500">
                  Primary:{" "}
                  <span className="font-semibold capitalize text-ink-800">{mechanism}</span>
                  <span className="text-ink-400"> · also: </span>
                  <span className="capitalize text-ink-700">
                    {additionalMechanisms.join(", ")}
                  </span>
                </div>
              )}
            </div>

            <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-clinical border border-ink-100 bg-canvas-50 px-4 py-3 text-[14px] transition hover:border-emergency-200 hover:bg-emergency-50/40">
              <input
                type="checkbox"
                checked={inhalation}
                onChange={(e) => setInhalationSynced(e.target.checked)}
                className="h-5 w-5 rounded border-ink-300 accent-emergency-600"
              />
              <span className="font-semibold text-ink-900">Inhalation injury</span>
              <span className="text-[12px] text-ink-500">suspected or confirmed</span>
            </label>
          </section>

          <Divider />

          <ExtendedClinicalFields
            weightKg={weightKg}
            onWeightKgChange={setWeightKg}
            burnDepth={burnDepth}
            onBurnDepthChange={setBurnDepth}
            burnRegions={burnRegions}
            onToggleRegion={(reg) =>
              setBurnRegions((prev) =>
                prev.includes(reg) ? prev.filter((r) => r !== reg) : [...prev, reg],
              )
            }
            electricalVoltage={electricalVoltage}
            onElectricalVoltageChange={setElectricalVoltage}
            inhalationSigns={inhalationSigns}
            onToggleInhalationSign={(sign) =>
              setInhalationSigns((prev) =>
                prev.includes(sign) ? prev.filter((s) => s !== sign) : [...prev, sign],
              )
            }
            poorlyControlledPain={poorlyControlledPain}
            onPoorlyControlledPainChange={setPoorlyControlledPain}
            concomitantTrauma={concomitantTrauma}
            onConcomitantTraumaChange={setConcomitantTrauma}
            traumaDominant={traumaDominant}
            onTraumaDominantChange={setTraumaDominant}
            transferOriginType={transferOriginType}
            onTransferOriginTypeChange={setTransferOriginType}
            chemicalAgent={chemicalAgent}
            onChemicalAgentChange={setChemicalAgent}
            notes={notes}
            onNotesChange={setNotes}
            showElectrical={showElectrical}
            showChemical={showChemical}
          />

          <Divider />

          {/* Patient 1 comorbidities — stays grouped with the rest of
              patient 1's clinical fields above, so the additional-patient
              blocks below read as self-contained per-patient units rather
              than sandwiching a trailing cohort-wide section. */}
          <section className="grid gap-3">
            <div className="flex items-center gap-2">
              <SectionLabel>
                {Number(patientCount) > 1 ? "Patient 1 · high-risk flags" : "High-risk flags"}
              </SectionLabel>
              <span className="text-[11px] font-normal normal-case tracking-normal text-ink-400">
                check all that apply
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {COMORBIDITIES.map((c) => {
                const checked = comorbidities.has(c.value);
                return (
                  <label
                    key={c.value}
                    className={`flex min-h-[48px] cursor-pointer items-center gap-2 rounded-clinical border px-3 py-2 transition ${
                      checked
                        ? "border-emergency-300 bg-emergency-50 text-ink-900"
                        : "border-ink-100 bg-white text-ink-700 hover:border-ink-200 hover:bg-canvas-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleComorb(c.value)}
                      className="h-4 w-4 shrink-0 rounded border-ink-300 accent-emergency-600"
                    />
                    <span
                      className="min-w-0 flex-1 break-words text-[13px] font-medium leading-tight sm:text-[14px]"
                      title={c.label}
                    >
                      {c.label}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          {additionalPatients.length > 0 && (
            <>
              <Divider />
              <section className="grid gap-3">
                {additionalPatients.map((p, i) => (
                  <AdditionalPatientBlock
                    key={i}
                    index={i + 1}
                    patient={p}
                    onChange={(patch) => updateAdditionalPatient(i, patch)}
                  />
                ))}
              </section>
            </>
          )}

          {/* Desktop submit row */}
          <div className="hidden items-center justify-between border-t border-ink-100 pt-5 md:flex">
            <p className="text-[12px] text-ink-400">
              {result
                ? "Showing cached recommendation — edit inputs and re-run, or start a new patient."
                : "No patient identifiers required · Tab to navigate · Enter to submit"}
            </p>
            <div className="flex items-center gap-2">
              {result && (
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={resetAll}
                >
                  New patient
                </Button>
              )}
              <Button
                type="submit"
                disabled={!canSubmit}
                variant="emergency"
                size="lg"
                trailingIcon={<ArrowRightIcon className="h-5 w-5" />}
              >
                {loading
                  ? "Ranking…"
                  : result
                    ? "Re-run recommendations"
                    : "Run triage recommendation"}
              </Button>
            </div>
          </div>
        </Card>

        {/* Mobile sticky CTA */}
        <div
          className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-100 bg-white/95 px-4 pt-3 backdrop-blur md:hidden"
          style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}
        >
          <div className="mb-2 flex items-center justify-between text-[11px] text-ink-500">
            <span className="truncate font-medium">
              {locationSummary} · {age || "—"}yo · {tbsa || "—"}% · {mechanism}
              {additionalMechanisms.length > 0 ? ` +${additionalMechanisms.length}` : ""}
              {inhalation ? " · inh" : ""}
            </span>
            {Number(patientCount) > 1 && (
              <Badge tone="warn" size="sm">
                {patientCount} pts
              </Badge>
            )}
          </div>
          <div className={result ? "flex gap-2" : ""}>
            {result && (
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={resetAll}
                className="shrink-0"
              >
                New patient
              </Button>
            )}
            <Button
              type="submit"
              variant="emergency"
              size="lg"
              fullWidth
              disabled={!canSubmit}
              trailingIcon={<ArrowRightIcon className="h-5 w-5" />}
            >
              {loading
                ? "Ranking…"
                : result
                  ? "Re-run"
                  : "Run triage recommendation"}
            </Button>
          </div>
        </div>
      </form>

      {error && (
        <Card className="border-stop-200 bg-stop-50">
          <div className="flex items-start gap-3">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-stop-700" />
            <div>
              <div className="font-display text-[15px] font-semibold text-stop-700">
                Ranking failed
              </div>
              <div className="mt-1 text-[13px] text-stop-700">{error}</div>
            </div>
          </div>
        </Card>
      )}

      {result && caseSnapshot && (
        <Results
          result={result}
          triage={triage}
          triageLoading={triageLoading}
          triageError={triageError}
          caseInput={caseSnapshot}
          apiBase={process.env.NEXT_PUBLIC_TRIAGGENT_API ? process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "") : ""}
          clientEnv={(process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development") as "production" | "preview" | "development"}
          docs={docs}
          docsLoading={docsLoading}
          docsRegenerating={docsRegenerating}
          confirmedHospitalId={confirmedHospitalId}
          confirmedTransportMode={confirmedTransportMode}
          transferred={transferred}
          confirmBusy={confirmBusy}
          transferBusy={transferBusy}
          confirmError={confirmError}
          cachedAt={cacheSavedAt}
          onConfirm={confirmPlan}
          onTransfer={markTransferred}
          onBeginMnTransfer={(c) => setMnModalFor(c)}
          onReset={resetAll}
        />
      )}

      {mnModalFor && caseSnapshot && result && (
        <MnTransferModal
          caseCtx={{ caseId: result.caseId, ...caseSnapshot }}
          hospital={{
            hospitalId: mnModalFor.hospitalId,
            name: mnModalFor.name,
            city: mnModalFor.city,
            state: mnModalFor.state,
          }}
          apiBase={
            process.env.NEXT_PUBLIC_TRIAGGENT_API
              ? process.env.NEXT_PUBLIC_TRIAGGENT_API.replace(/\/$/, "")
              : ""
          }
          onClose={() => setMnModalFor(null)}
        />
      )}
    </div>
  );
}

interface CaseSnapshot {
  ageYears: number;
  tbsaPercent: number;
  mechanism: string;
  additionalMechanisms: string[];
  inhalationInjury: boolean;
  comorbidities: string[];
  patientLocation: Record<string, unknown>;
  patientCount: number;
  // Full per-patient cohort when patientCount > 1. Undefined for single-
  // patient cases — downstream consumers fall back to the template fields
  // above (legacy behavior).
  patients?: Array<{
    ageYears: number;
    tbsaPercent: number;
    mechanism: string;
    additionalMechanisms: string[];
    inhalationInjury: boolean;
    comorbidities: string[];
  }>;
}

function Divider() {
  return <div aria-hidden className="h-px w-full bg-ink-100" />;
}

// Compact relative-time label for the cached-at timestamp shown next to
// the Results header. Auto-updates every 30s while the tab is visible so
// a physician returning after a coffee break sees "4 minutes ago" rather
// than a frozen "just now". Falls back to the ISO timestamp for the
// first paint / SSR so there's no hydration mismatch.
function CachedAgo({ iso }: { iso: string | null }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!iso) return <>just now</>;
  const when = new Date(iso).getTime();
  if (!Number.isFinite(when)) return <>just now</>;
  const secs = Math.max(0, Math.round((Date.now() - when) / 1000));
  if (secs < 30) return <>just now</>;
  if (secs < 60) return <>{secs}s ago</>;
  const mins = Math.round(secs / 60);
  if (mins < 60) return <>{mins} min{mins === 1 ? "" : "s"} ago</>;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return <>{hrs} hr{hrs === 1 ? "" : "s"} ago</>;
  const days = Math.round(hrs / 24);
  return <>{days} day{days === 1 ? "" : "s"} ago</>;
}

// One additional-patient block — rendered inline below Patient 1's fields
// in the main Injury section when patientCount > 1. Each block captures the
// minimum per-patient clinical inputs: age, TBSA, primary mechanism,
// inhalation. Comorbidities are cohort-wide (entered once on the form
// below) and intentionally not repeated here. Raw string inputs let the
// user backspace through "0" without the value snapping back.
function AdditionalPatientBlock({
  index,
  patient,
  onChange,
}: {
  index: number;
  patient: { age: string; tbsa: string; mechanism: (typeof MECHANISMS)[number]; inhalation: boolean; comorbidities: string[] };
  onChange: (patch: Partial<{ age: string; tbsa: string; mechanism: (typeof MECHANISMS)[number]; inhalation: boolean; comorbidities: string[] }>) => void;
}) {
  function toggleComorb(value: string) {
    const has = patient.comorbidities.includes(value);
    const next = has
      ? patient.comorbidities.filter((v) => v !== value)
      : [...patient.comorbidities, value];
    onChange({ comorbidities: next });
  }
  return (
    <div className="grid gap-3 rounded-clinical border border-ink-100 bg-canvas-50/60 p-3">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-900 text-[11px] font-bold text-white">
          {index + 1}
        </span>
        <span className="text-[13px] font-semibold text-ink-800">Patient {index + 1}</span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-[1fr_1fr_auto]">
        <Field label="Age" hint="yrs">
          <input
            type="number"
            min={0}
            max={120}
            required
            inputMode="numeric"
            value={patient.age}
            onChange={(e) => onChange({ age: e.target.value })}
            className="input"
          />
        </Field>
        <Field label="TBSA" hint="%">
          <input
            type="number"
            min={0}
            max={100}
            step="0.5"
            required
            inputMode="decimal"
            value={patient.tbsa}
            onChange={(e) => onChange({ tbsa: e.target.value })}
            className="input"
          />
        </Field>
        <label className="flex min-h-[48px] cursor-pointer items-center gap-2 self-end rounded-clinical border border-ink-100 bg-white px-3 py-2 text-[13px]">
          <input
            type="checkbox"
            checked={patient.inhalation}
            onChange={(e) => onChange({ inhalation: e.target.checked })}
            className="h-4 w-4 rounded border-ink-300 accent-emergency-600"
          />
          <span className="font-medium text-ink-900">Inhalation</span>
        </label>
      </div>
      <div>
        <div className="mb-2 text-[12px] font-semibold text-ink-700">Mechanism</div>
        <div className="grid grid-cols-4 gap-2">
          {MECHANISMS.map((m) => {
            const active = patient.mechanism === m;
            const Icon = MECHANISM_ICONS[m];
            return (
              <button
                key={m}
                type="button"
                onClick={() => onChange({ mechanism: m, inhalation: m === "inhalation" ? true : patient.inhalation })}
                aria-pressed={active}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-clinical border px-2 py-2 text-[12px] font-semibold capitalize transition ${
                  active
                    ? "border-emergency-400 bg-emergency-50 text-emergency-800 shadow-sm ring-1 ring-emergency-300"
                    : "border-ink-100 bg-white text-ink-700 hover:border-ink-200 hover:bg-canvas-50"
                }`}
              >
                <Icon aria-hidden className={`h-4 w-4 shrink-0 ${active ? "text-emergency-600" : "text-ink-400"}`} />
                <span className="leading-tight">{m}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <div className="mb-2 text-[12px] font-semibold text-ink-700">
          High-risk flags
          <span className="ml-2 text-[11px] font-normal text-ink-400">check all that apply</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {COMORBIDITIES.map((c) => {
            const checked = patient.comorbidities.includes(c.value);
            return (
              <label
                key={c.value}
                className={`flex min-h-[40px] cursor-pointer items-center gap-2 rounded-clinical border px-3 py-1.5 transition ${
                  checked
                    ? "border-emergency-300 bg-emergency-50 text-ink-900"
                    : "border-ink-100 bg-white text-ink-700 hover:border-ink-200 hover:bg-canvas-50"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleComorb(c.value)}
                  className="h-4 w-4 shrink-0 rounded border-ink-300 accent-emergency-600"
                />
                <span className="min-w-0 flex-1 break-words text-[12px] font-medium leading-tight">
                  {c.label}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// Per-patient assignment strip. Rendered below the primary recommendation
// whenever the server returns assignments for a cohort. Each row maps a
// patient → hospital + rank. Also provides the "Pre-notify all destinations"
// action: fires one Retell pre-notification call per distinct receiving
// hospital, each narrating only the patients routed there plus the scene
// total (MCI context drives surge decisions on the receiving side).
function CohortAssignments({
  assignments,
  candidates,
  caseId,
  apiBase,
  clientEnv,
  allAssigned,
  distinctHospitals,
  confirmed,
}: {
  assignments: PatientAssignmentView[];
  candidates: RankedCandidate[];
  caseId: string;
  apiBase: string;
  clientEnv: "production" | "preview" | "development";
  allAssigned?: boolean;
  distinctHospitals?: number;
  confirmed: boolean;
}) {
  type HospitalPrenotifState = "idle" | "sending" | "sent" | "error";
  const [prenotifByHospital, setPrenotifByHospital] = useState<
    Record<string, { state: HospitalPrenotifState; error?: string; retellCallId?: string }>
  >({});
  const [prenotifBusy, setPrenotifBusy] = useState(false);

  // Group assigned patients by the hospital they're routed to. Unassigned
  // rows (capacity exhausted, no candidate returned) are skipped — there's
  // nothing to pre-notify.
  const groups = useMemo(() => {
    const byId = new Map<string, PatientAssignmentView[]>();
    for (const a of assignments) {
      if (!a.assigned || !a.hospitalId) continue;
      const list = byId.get(a.hospitalId) ?? [];
      list.push(a);
      byId.set(a.hospitalId, list);
    }
    return Array.from(byId.entries()).map(([hospitalId, list]) => ({
      hospitalId,
      patients: list,
      candidate: candidates.find((c) => c.hospitalId === hospitalId) ?? null,
    }));
  }, [assignments, candidates]);

  const sceneTotal = assignments.length;

  const sendAllPrenotifs = useCallback(async () => {
    if (!apiBase) return;
    setPrenotifBusy(true);
    const initial: Record<string, { state: HospitalPrenotifState }> = {};
    for (const g of groups) initial[g.hospitalId] = { state: "sending" };
    setPrenotifByHospital(initial);

    // Fire all calls in parallel so a slow receiving hospital doesn't
    // block pre-notification to the rest of the cohort.
    await Promise.all(
      groups.map(async (g) => {
        if (!g.candidate) {
          setPrenotifByHospital((prev) => ({
            ...prev,
            [g.hospitalId]: { state: "error", error: "candidate data missing for hospital" },
          }));
          return;
        }
        try {
          const body = {
            caseId,
            hospitalId: g.hospitalId,
            hospitalName: g.candidate.name,
            transportMinutes: g.candidate.transportMinutes,
            transportMode: g.candidate.transportMode,
            clientEnv,
            patients: g.patients.map((a) => ({
              ageYears: a.profile.ageYears,
              tbsaPercent: a.profile.tbsaPercent,
              mechanism: a.profile.mechanism,
              additionalMechanisms: a.profile.additionalMechanisms ?? [],
              inhalationInjury: a.profile.inhalationInjury ?? false,
            })),
            sceneTotalPatients: sceneTotal,
          };
          const res = await fetch(`${apiBase}/prenotify`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          const data = (await res.json()) as {
            retellCallId?: string;
            error?: string;
            message?: string;
          };
          if (!res.ok) {
            setPrenotifByHospital((prev) => ({
              ...prev,
              [g.hospitalId]: {
                state: "error",
                error: data.message ?? data.error ?? `HTTP ${res.status}`,
              },
            }));
            return;
          }
          setPrenotifByHospital((prev) => ({
            ...prev,
            [g.hospitalId]: { state: "sent", retellCallId: data.retellCallId },
          }));
        } catch (err) {
          setPrenotifByHospital((prev) => ({
            ...prev,
            [g.hospitalId]: { state: "error", error: err instanceof Error ? err.message : String(err) },
          }));
        }
      }),
    );
    setPrenotifBusy(false);
  }, [apiBase, caseId, clientEnv, groups, sceneTotal]);

  const canSend = apiBase && confirmed && groups.length > 0 && !prenotifBusy;
  const anySent = Object.values(prenotifByHospital).some((s) => s.state === "sent");

  return (
    <Card padding="md">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <SectionLabel>Cohort assignments</SectionLabel>
          <div className="mt-0.5 text-[12px] text-ink-500">
            {assignments.length} patient{assignments.length === 1 ? "" : "s"}
            {typeof distinctHospitals === "number"
              ? ` · split across ${distinctHospitals} hospital${distinctHospitals === 1 ? "" : "s"}`
              : ""}
            {allAssigned === false ? " · capacity short — surge call required" : ""}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {allAssigned === false && (
            <Badge tone="stop" size="sm">Surge</Badge>
          )}
          {groups.length > 0 && (
            <Button
              type="button"
              variant={anySent ? "secondary" : "emergency"}
              size="md"
              disabled={!canSend}
              onClick={sendAllPrenotifs}
              title={!confirmed ? "Confirm a plan before pre-notifying" : undefined}
            >
              {prenotifBusy
                ? `Sending ${groups.length}…`
                : anySent
                  ? `Resend ${groups.length} pre-notification${groups.length === 1 ? "" : "s"}`
                  : `Pre-notify all destinations (${groups.length} call${groups.length === 1 ? "" : "s"})`}
            </Button>
          )}
        </div>
      </div>
      {!confirmed && groups.length > 0 && (
        <div className="mb-3 rounded-md border border-ink-100 bg-canvas-50 px-3 py-2 text-[12px] text-ink-500">
          Confirm a plan on the primary card first — pre-notification calls are disabled until the physician locks in the cohort assignments.
        </div>
      )}
      <div className="grid gap-2">
        {assignments.map((a) => {
          const mechSuffix = a.profile.additionalMechanisms && a.profile.additionalMechanisms.length > 0
            ? ` +${a.profile.additionalMechanisms.length}`
            : "";
          const inhSuffix = a.profile.inhalationInjury ? " · inh" : "";
          const hospStatus = a.hospitalId ? prenotifByHospital[a.hospitalId] : undefined;
          return (
            <div
              key={a.patientIndex}
              className={`flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-[13px] transition ${
                a.assigned
                  ? "border-ink-100 bg-white"
                  : "border-stop-200 bg-stop-50/60"
              }`}
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink-900 text-[11px] font-bold text-white">
                {a.patientIndex + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-ink-900">
                  {a.hospitalName ?? "— no candidate —"}
                  {a.rank && a.rank > 1 && (
                    <span className="ml-2 text-[11px] font-medium text-ink-500">
                      rank #{a.rank}
                    </span>
                  )}
                </div>
                <div className="text-[12px] text-ink-500">
                  {a.profile.ageYears}yo · {a.profile.tbsaPercent}% · {a.profile.mechanism}
                  {mechSuffix}
                  {inhSuffix}
                  {a.abaMet ? " · meets ABA" : ""}
                </div>
                {!a.assigned && (
                  <div className="mt-1 text-[11px] text-stop-700">{a.reason}</div>
                )}
                {hospStatus && hospStatus.state !== "idle" && (
                  <div
                    className={`mt-1 text-[11px] ${
                      hospStatus.state === "sent"
                        ? "text-go-700"
                        : hospStatus.state === "error"
                          ? "text-stop-700"
                          : "text-ink-500"
                    }`}
                  >
                    {hospStatus.state === "sending" && "Pre-notification in progress…"}
                    {hospStatus.state === "sent" && "Pre-notification placed"}
                    {hospStatus.state === "error" && `Pre-notification failed: ${hospStatus.error ?? "unknown error"}`}
                  </div>
                )}
              </div>
              {a.assigned ? (
                <Badge tone={a.rank === 1 ? "go" : "info"} size="sm">
                  {a.rank === 1 ? "Top pick" : `#${a.rank}`}
                </Badge>
              ) : (
                <Badge tone="stop" size="sm">Unassigned</Badge>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// Crosshair / "locate me" glyph. Local to this file because it's only used
// by the two location-resolve buttons (ZIP "Use my location" and Address
// "Get location") and shouldn't pollute the shared icon set.
function CrosshairIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <circle cx="12" cy="12" r="3.25" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}

// Builds a short human-readable label for the pinned confirmation chip.
// Prefers the explicit user input (ZIP, or "City, ST") because that is what
// they committed; falls back to "Location pinned" when nothing readable is
// available (e.g. geolocate without any typed fields).
function pinnedLabel(
  mode: LocationMode,
  zip: string,
  street: string,
  city: string,
  stateCode: string,
): string {
  if (mode === "zip" && zip.trim().length === 5) return `ZIP ${zip.trim()}`;
  if (mode === "address") {
    const parts = [street.trim(), city.trim(), stateCode.trim().toUpperCase()].filter(Boolean);
    if (parts.length > 0) return parts.join(", ");
  }
  return "Location pinned";
}

// Full-width "pinned" confirmation strip. Appears only after coordinates
// resolve. Renders as a HUD: the interactive map fills the strip, a
// frosted-glass card in the top-left shows the committed label + exact
// coords, and a "Change" chip in the top-right clears the pin so the
// user can re-enter fields. This replaces the prior side-by-side layout
// that left the form column with ~150px of dead space.
function PinnedLocationCard({
  patient,
  label,
  onChange,
}: {
  patient: { lat: number; lng: number };
  label: string;
  onChange: () => void;
}) {
  return (
    <div className="relative mt-1 h-56 w-full overflow-hidden rounded-clinical border border-ink-100 bg-ink-50 shadow-card-hover md:h-64">
      <LocationMinimap patient={patient} zoom={11} />
      {/* Soft left-edge wash so the coords chip reads cleanly against any
          tile color (water / forest / city). This is the "fade" — a real
          gradient that covers enough width to guarantee legibility. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-white via-white/70 to-transparent"
      />
      <div className="absolute left-3 top-3 flex items-center gap-2.5 rounded-xl border border-ink-100 bg-white/95 px-3 py-2 shadow-sm backdrop-blur">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-go-50 text-go-600">
          <CheckIcon className="h-3.5 w-3.5" />
        </div>
        <div className="leading-tight">
          <div className="text-[10px] font-semibold uppercase tracking-eyebrow text-ink-400">
            Pinned
          </div>
          <div className="font-display text-[13px] font-semibold text-ink-900">{label}</div>
          <div className="font-mono text-[11px] text-ink-500">
            {patient.lat.toFixed(3)}°, {patient.lng.toFixed(3)}°
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={onChange}
        className="absolute right-3 top-3 rounded-full border border-ink-200 bg-white/95 px-3 py-1.5 text-[12px] font-semibold text-ink-700 shadow-sm backdrop-blur transition hover:border-ink-300 hover:bg-white"
      >
        Change
      </button>
    </div>
  );
}

function InlineError({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-1.5 text-[12px] text-stop-700">
      <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function SegmentedControl<T extends string>({
  options, value, onChange,
}: { options: Array<{ v: T; label: string }>; value: T; onChange(v: T): void }) {
  return (
    <div className="inline-flex w-full overflow-hidden rounded-clinical border border-ink-100 bg-canvas-100 p-1 text-sm md:w-auto">
      {options.map((opt) => (
        <button
          key={opt.v}
          type="button"
          onClick={() => onChange(opt.v)}
          className={`min-h-[40px] flex-1 rounded-lg px-4 text-[13px] font-semibold capitalize transition md:flex-none ${
            value === opt.v ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-800"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

// Multi-select mechanism grid with a primary-designation affordance.
// - Tapping an unselected chip adds it to the additional list.
// - Tapping the primary clears the primary (caller promotes the next oldest
//   additional mechanism, or falls back to "other").
// - Tapping an already-selected additional chip removes it.
// - Long-press (touch) OR double-click (mouse) on a non-primary selected
//   chip promotes it to primary.
// The primary chip shows a small "Primary" badge so the physician can always
// see which mechanism is the headline one used in briefings / admin.
function MechanismGrid<T extends string>({
  options,
  primary,
  additional,
  onToggle,
  onPromote,
}: {
  options: Array<{ v: T; label: string; Icon?: ComponentType<SVGProps<SVGSVGElement>> }>;
  primary: T;
  additional: T[];
  onToggle(v: T): void;
  onPromote(v: T): void;
}) {
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);

  function handlePointerDown(v: T, isPrimary: boolean, isAdditional: boolean) {
    longPressFiredRef.current = false;
    if (!isAdditional || isPrimary) return;
    longPressRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      onPromote(v);
    }, 450);
  }
  function clearLongPress() {
    if (longPressRef.current) {
      clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  }

  return (
    <div className="grid grid-cols-4 gap-2">
      {options.map((opt) => {
        const isPrimary = primary === opt.v;
        const isAdditional = additional.includes(opt.v);
        const active = isPrimary || isAdditional;
        const Icon = opt.Icon;
        return (
          <button
            key={opt.v}
            type="button"
            onClick={() => {
              if (longPressFiredRef.current) {
                longPressFiredRef.current = false;
                return;
              }
              onToggle(opt.v);
            }}
            onDoubleClick={() => {
              if (isAdditional && !isPrimary) onPromote(opt.v);
            }}
            onPointerDown={() => handlePointerDown(opt.v, isPrimary, isAdditional)}
            onPointerUp={clearLongPress}
            onPointerLeave={clearLongPress}
            onPointerCancel={clearLongPress}
            aria-pressed={active}
            title={
              isPrimary
                ? "Primary mechanism — tap to clear"
                : isAdditional
                  ? "Additional mechanism — long-press or double-click to make primary"
                  : "Tap to add as additional mechanism"
            }
            className={`relative flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-clinical border px-2 py-2 text-[13px] font-semibold capitalize transition md:min-h-[72px] md:text-[14px] ${
              isPrimary
                ? "border-emergency-400 bg-emergency-50 text-emergency-800 shadow-sm ring-1 ring-emergency-300"
                : isAdditional
                  ? "border-emergency-200 bg-emergency-50/60 text-emergency-800"
                  : "border-ink-100 bg-white text-ink-700 hover:border-ink-200 hover:bg-canvas-50"
            }`}
          >
            {Icon && (
              <Icon
                aria-hidden
                className={`h-5 w-5 shrink-0 ${active ? "text-emergency-600" : "text-ink-400"}`}
              />
            )}
            <span className="leading-tight">{opt.label}</span>
            {isPrimary && (
              <span
                aria-hidden
                className="absolute right-1 top-1 rounded-full bg-emergency-600 px-1.5 py-[1px] text-[8px] font-bold uppercase tracking-wider text-white"
              >
                Primary
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function PillGrid<T extends string>({
  options, value, onChange,
}: {
  options: Array<{ v: T; label: string; Icon?: ComponentType<SVGProps<SVGSVGElement>> }>;
  value: T;
  onChange(v: T): void;
}) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {options.map((opt) => {
        const active = value === opt.v;
        const Icon = opt.Icon;
        return (
          <button
            key={opt.v}
            type="button"
            onClick={() => onChange(opt.v)}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-clinical border px-2 py-2 text-[13px] font-semibold capitalize transition md:min-h-[72px] md:text-[14px] ${
              active
                ? "border-emergency-300 bg-emergency-50 text-emergency-800 shadow-sm"
                : "border-ink-100 bg-white text-ink-700 hover:border-ink-200 hover:bg-canvas-50"
            }`}
          >
            {Icon && (
              <Icon
                aria-hidden
                className={`h-5 w-5 shrink-0 ${active ? "text-emergency-600" : "text-ink-400"}`}
              />
            )}
            <span className="leading-tight">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-[14px]">
      <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className="font-semibold text-ink-700">{label}</span>
        {hint && <span className="text-[11px] font-medium uppercase tracking-eyebrow text-ink-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

interface DocumentsResponse {
  caseId: string;
  voice?: { presignedUrl?: string; script?: string; error?: string };
  pdf?: { presignedUrl?: string; error?: string };
}

interface ResultsProps {
  result: RoutingRecommendation;
  triage: ClinicalTriageBundle | null;
  triageLoading: boolean;
  triageError: string | null;
  caseInput: CaseSnapshot;
  apiBase: string;
  clientEnv: "production" | "preview" | "development";
  docs: DocumentsResponse | null;
  docsLoading: boolean;
  docsRegenerating: boolean;
  confirmedHospitalId: string | null;
  confirmedTransportMode: "ground" | "air" | null;
  transferred: boolean;
  confirmBusy: boolean;
  transferBusy: boolean;
  confirmError: string | null;
  cachedAt: string | null;
  onConfirm: (hospitalId: string, mode: "ground" | "air") => void;
  onTransfer: () => void;
  onBeginMnTransfer: (c: RankedCandidate) => void;
  onReset: () => void;
}

function Results({
  result,
  triage,
  triageLoading,
  triageError,
  caseInput,
  apiBase,
  clientEnv,
  docs,
  docsLoading,
  docsRegenerating,
  confirmedHospitalId,
  confirmedTransportMode,
  transferred,
  confirmBusy,
  transferBusy,
  confirmError,
  cachedAt,
  onConfirm,
  onTransfer,
  onBeginMnTransfer,
  onReset,
}: ResultsProps) {
  const banner = tierBanner(result.tier);
  // When the physician overrides and confirms a backup center, promote it
  // to the primary slot so the selected hospital is visually "the plan"
  // and the original top recommendation drops into the backup list.
  const orderedCandidates = useMemo(() => {
    if (!confirmedHospitalId) return result.candidates;
    const idx = result.candidates.findIndex((c) => c.hospitalId === confirmedHospitalId);
    if (idx <= 0) return result.candidates;
    const next = result.candidates.slice();
    const [chosen] = next.splice(idx, 1);
    if (chosen) next.unshift(chosen);
    return next;
  }, [result.candidates, confirmedHospitalId]);
  const primary = orderedCandidates[0];
  const backups = orderedCandidates.slice(1);
  const aba = result.abaCriteria;
  const abaMet = aba?.met === true;
  const abaNotMet = aba?.met === false;
  const routingContent = (
    <div className="space-y-5">
      {banner && (
        <Card className={`border ${banner.className}`} padding="md">
          <div className="flex items-start gap-3">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-display text-[14px] font-semibold">{banner.title}</div>
              <div className="mt-0.5 text-[13px] opacity-90">{banner.body}</div>
            </div>
          </div>
        </Card>
      )}

      {abaNotMet && aba && <OptionalTransferBanner reason={aba.reason} />}

      {result.cohortSummary && result.cohortSummary.patientCount > 1 && !result.cohortSummary.cohortFitsTop1 && (
        <Card className="border-warn-200 bg-warn-50" padding="md">
          <div className="flex items-start gap-3">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-warn-700" />
            <div className="text-[13px] text-warn-800">
              <strong className="font-semibold">Mass-casualty split required</strong> — {result.cohortSummary.patientCount} patients requested.
              Top center cannot take all. Top 3 combined have {result.cohortSummary.top3CombinedBeds} bed{result.cohortSummary.top3CombinedBeds === 1 ? "" : "s"} —
              split the cohort or call ahead to surge.
            </div>
          </div>
        </Card>
      )}

      {primary && (
        <PrimaryRecommendation
          candidate={primary}
          caseId={result.caseId}
          caseInput={caseInput}
          apiBase={apiBase}
          clientEnv={clientEnv}
          patientCount={result.patientCount ?? 1}
          docs={docs}
          docsLoading={docsLoading}
          docsRegenerating={docsRegenerating}
          confirmedHospitalId={confirmedHospitalId}
          transferred={transferred}
          confirmBusy={confirmBusy}
          onConfirm={onConfirm}
          onBeginMnTransfer={onBeginMnTransfer}
        />
      )}

      {result.assignments && result.assignments.length > 1 && (
        <CohortAssignments
          assignments={result.assignments}
          candidates={result.candidates}
          caseId={result.caseId}
          apiBase={apiBase}
          clientEnv={clientEnv}
          allAssigned={result.cohortSummary?.allAssigned}
          distinctHospitals={result.cohortSummary?.distinctHospitals}
          confirmed={Boolean(confirmedHospitalId)}
        />
      )}

      {result.patientLocation && orderedCandidates.some((c) => c.location.lat) && (
        <div className="overflow-hidden rounded-card border border-ink-100 shadow-card">
          <RouteMap
            patient={result.patientLocation}
            candidates={orderedCandidates}
            stagedTransfer={result.stagedTransfer}
          />
        </div>
      )}

      {backups.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <SectionLabel>Backup options</SectionLabel>
            <span className="text-[11px] text-ink-400">{backups.length} more ranked</span>
          </div>
          {backups.some((b) => (b.transportBreakdown?.airMinutes ?? null) !== null || b.transportMode === "air") && (
            <AirModeCaveat className="-mt-1" />
          )}
          {backups.map((c, i) => (
            <BackupCard
              key={c.hospitalId}
              candidate={c}
              rank={i + 1}
              patientCount={result.patientCount ?? 1}
              confirmedHospitalId={confirmedHospitalId}
              transferred={transferred}
              confirmBusy={confirmBusy}
              onConfirm={onConfirm}
              onBeginMnTransfer={onBeginMnTransfer}
            />
          ))}
        </div>
      )}

      {orderedCandidates.length === 0 && (
        <Card padding="md" className="text-center text-[14px] text-ink-500">
          No candidates returned. Pipeline degraded to {result.tier}.
        </Card>
      )}
    </div>
  );

  return (
    <div id="triaggent-results" className="space-y-5 scroll-mt-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <SectionLabel tone="accent">Recommendation</SectionLabel>
          <h2 className="mt-1 font-display text-[22px] font-semibold tracking-tight text-ink-900 md:text-[26px]">
            {abaNotMet ? "Ranked burn centers — courtesy" : "Ranked burn centers"}
          </h2>
          {abaMet && aba && aba.triggers.length > 0 && (
            <div className="mt-1 text-[12px] text-ink-500">
              Meets ABA criteria: <span className="text-ink-700">{aba.triggers.join(", ")}</span>
            </div>
          )}
          <div className="mt-1 text-[11px] text-ink-400">
            Case <span className="font-mono text-ink-600">{result.caseId.slice(0, 8)}</span>
            {" · generated "}
            <CachedAgo iso={cachedAt ?? result.generatedAt} />
            {" · saved locally"}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={result.tier.charAt(0) === "A" ? "go" : result.tier.charAt(0) === "D" ? "stop" : "warn"}>
            Tier {result.tier}
          </Badge>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onReset}
          >
            New patient
          </Button>
        </div>
      </div>

      <TriageCommandTabs
        caseId={result.caseId}
        triage={triage}
        triageLoading={triageLoading}
        triageError={triageError}
        burnDecision={result.burnDecision}
        stagedTransfer={result.stagedTransfer}
        routingContent={routingContent}
        confirmedHospitalId={confirmedHospitalId}
      />

      {confirmedHospitalId && !transferred && (
        <Card className="border-go-200 bg-go-50/60" padding="md">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckIcon className="h-5 w-5 text-go-700" />
              <div>
                <div className="font-display text-[14px] font-semibold text-go-800">Plan confirmed</div>
                <div className="text-[13px] text-go-700">
                  Regional admin map now shows this patient routed {confirmedTransportMode ?? "—"}.
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="go"
              size="md"
              onClick={onTransfer}
              disabled={transferBusy}
            >
              {transferBusy ? "Marking…" : "Mark transferred"}
            </Button>
          </div>
        </Card>
      )}
      {transferred && (
        <Card padding="md" className="bg-ink-50/60">
          <div className="flex items-center gap-3 text-[14px] text-ink-700">
            <CheckIcon className="h-4 w-4 text-ink-500" />
            <span>
              <strong className="font-semibold">Transfer complete</strong> — patient removed from the regional live view.
            </span>
          </div>
        </Card>
      )}
      {confirmError && (
        <Card className="border-stop-200 bg-stop-50" padding="sm">
          <div className="text-[12px] text-stop-700">{confirmError}</div>
        </Card>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------
// Primary recommendation — the HERO of the results screen. Large hospital
// name, a row of clinical capability badges, stats (transport + capacity
// confidence), and three obvious primary actions (Call Transfer Center,
// Play Voice Briefing, Transfer Packet). Everything else is secondary.
// -----------------------------------------------------------------------
function PrimaryRecommendation({
  candidate: c,
  caseId,
  caseInput,
  apiBase,
  clientEnv,
  patientCount,
  docs,
  docsLoading,
  docsRegenerating,
  confirmedHospitalId,
  transferred,
  confirmBusy,
  onConfirm,
  onBeginMnTransfer,
}: {
  candidate: RankedCandidate;
  caseId: string;
  caseInput: CaseSnapshot;
  apiBase: string;
  clientEnv: "production" | "preview" | "development";
  patientCount: number;
  docs: DocumentsResponse | null;
  docsLoading: boolean;
  docsRegenerating: boolean;
  confirmedHospitalId: string | null;
  transferred: boolean;
  confirmBusy: boolean;
  onConfirm: (hospitalId: string, mode: "ground" | "air") => void;
  onBeginMnTransfer: (c: RankedCandidate) => void;
}) {
  const [mode, setMode] = useState<"ground" | "air">(c.transportMode);
  const isConfirmed = confirmedHospitalId === c.hospitalId;

  // Pre-notification state. "idle" before click, "sending" during Retell call
  // placement, "sent" after the Lambda returns a retell_call_id, "error" if
  // something failed. Disabled until the physician confirms the plan — the
  // server hits the case row to hydrate clinical fields, so jumping the gun
  // and pre-notifying a hospital before confirmation is nonsensical.
  const [prenotifState, setPrenotifState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [prenotifPreviewOpen, setPrenotifPreviewOpen] = useState(false);
  const [prenotifResult, setPrenotifResult] = useState<{ retellCallId: string; sentAt: string; destinationKind: string } | null>(null);
  const [prenotifError, setPrenotifError] = useState<string | null>(null);
  const prenotifPreview = useMemo(
    () => buildPrenotifScript(
      {
        ageYears: caseInput.ageYears,
        tbsaPercent: caseInput.tbsaPercent,
        mechanism: caseInput.mechanism as Mechanism,
        additionalMechanisms: caseInput.additionalMechanisms as Mechanism[],
        inhalationInjury: caseInput.inhalationInjury,
      },
      {
        name: c.name,
        transportMinutes: c.transportMinutes,
        transportMode: mode,
        // Pipe the per-hospital transfer protocol (from hospitals.metadata via
        // /rank) into the builder so the physician preview reads back the same
        // acceptance criteria + required handoff fields the call will speak.
        transferProtocol: c.transferProtocol,
      },
      "the referring facility",
    ),
    [caseInput, c.name, c.transportMinutes, c.transferProtocol, mode],
  );

  const sendPrenotif = useCallback(async () => {
    if (!apiBase) {
      setPrenotifError("API base not configured — NEXT_PUBLIC_TRIAGGENT_API missing");
      setPrenotifState("error");
      return;
    }
    setPrenotifState("sending");
    setPrenotifError(null);
    try {
      const res = await fetch(`${apiBase}/prenotify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          caseId,
          hospitalId: c.hospitalId,
          hospitalName: c.name,
          transportMinutes: c.transportMinutes,
          transportMode: mode,
          clientEnv,
        }),
      });
      const data = await res.json() as { retellCallId?: string; sentAt?: string; destinationKind?: string; error?: string; message?: string };
      if (!res.ok) {
        setPrenotifError(data.message ?? data.error ?? `HTTP ${res.status}`);
        setPrenotifState("error");
        return;
      }
      setPrenotifResult({
        retellCallId: data.retellCallId ?? "unknown",
        sentAt: data.sentAt ?? new Date().toISOString(),
        destinationKind: data.destinationKind ?? "hospital",
      });
      setPrenotifState("sent");
    } catch (err) {
      setPrenotifError(err instanceof Error ? err.message : String(err));
      setPrenotifState("error");
    }
  }, [apiBase, caseId, c.hospitalId, c.name, c.transportMinutes, mode, clientEnv]);

  const bd = c.transportBreakdown;
  const groundMinutes = bd?.groundMinutes ?? (c.transportMode === "ground" ? c.transportMinutes : null);
  const airMinutes = bd?.airMinutes ?? (c.transportMode === "air" ? c.transportMinutes : null);
  const groundKnownUnavailable = bd !== undefined && bd.groundMinutes === null;
  const airKnownUnavailable = bd !== undefined && bd.airMinutes === null;

  const pdfUrl = docs?.pdf?.presignedUrl;
  const voiceUrl = docs?.voice?.presignedUrl;

  const capabilities = useMemo(() => derivedCapabilities(c), [c]);

  const displayedMinutes = mode === "air" ? airMinutes : groundMinutes;

  return (
    <Card variant="callout" padding="lg" className={isConfirmed ? "ring-2 ring-go-300" : ""}>
      {/* Header strip — rank + capability badges */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge tone="emergency" size="sm">Primary recommendation</Badge>
          {c.callToConfirm && c.capacityCallState === "calling" && (
            <LiveBadge tone="warn">Calling transfer coordinator</LiveBadge>
          )}
        </div>
        {isConfirmed && (
          <Badge tone="go" size="md" icon={<CheckIcon className="h-3 w-3" />}>
            Plan confirmed
          </Badge>
        )}
      </div>

      {/* Hospital name */}
      <h3 className="mt-4 font-display text-[28px] font-semibold leading-tight tracking-tight text-ink-900 md:text-[34px]">
        {c.name}
      </h3>
      {(c.city || c.state) && (
        <div className="mt-1 text-[14px] text-ink-500">
          {[c.city, c.state].filter(Boolean).join(", ")}
        </div>
      )}

      {/* Capability badges */}
      {capabilities.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {capabilities.map((cap) => (
            <Badge key={cap.label} tone={cap.tone} size="sm">
              {cap.label}
            </Badge>
          ))}
        </div>
      )}

      {/* Stats row — transport + capacity confidence */}
      <div className="mt-6 grid grid-cols-2 gap-4 border-t border-ink-100 pt-5 md:grid-cols-4">
        <TransportStat
          mode="ground"
          minutes={groundMinutes}
          miles={bd?.groundMiles}
          recommended={c.transportMode === "ground"}
          unavailable={groundKnownUnavailable}
          breakdown={bd}
        />
        <TransportStat
          mode="air"
          minutes={airMinutes}
          distanceNm={bd?.airDistanceNm}
          recommended={c.transportMode === "air"}
          unavailable={airKnownUnavailable}
          breakdown={bd}
        />
        <CapacityStat candidate={c} patientCount={patientCount} />
        <CapabilityScoreStat score={c.capabilityScore} />
      </div>

      {/* Spec §4 state chip + required air caveat. Only render the caveat
          when air minutes are available or when the ranker blocked air —
          keeps the card quiet when air is simply irrelevant. */}
      <AirStateChip breakdown={bd} transportMode={c.transportMode} />
      {(airMinutes !== null || airKnownUnavailable) && (
        <AirModeCaveat className="mt-2" />
      )}

      {/* Voice briefing + actions */}
      <div className="mt-6 grid gap-4 border-t border-ink-100 pt-5 lg:grid-cols-[1fr_auto] lg:items-center">
        <VoicePanel docs={docs} loading={docsLoading} regenerating={docsRegenerating} />
        <div className="flex flex-wrap gap-2">
          {pdfUrl && (
            <ButtonLink
              href={pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              variant="secondary"
              size="md"
              leadingIcon={<DownloadIcon className="h-4 w-4" />}
            >
              Transfer packet
            </ButtonLink>
          )}
        </div>
      </div>

      {/* Why this center */}
      {c.reasoning && (
        <details className="mt-5 group">
          <summary className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink-600 hover:text-ink-900">
            <SectionLabel>Why this center?</SectionLabel>
            <ArrowRightIcon className="h-3 w-3 transition group-open:rotate-90" />
          </summary>
          <p className="mt-3 whitespace-pre-wrap text-[14px] leading-relaxed text-ink-700">
            {c.reasoning}
          </p>
        </details>
      )}

      {/* Plain-language recommendation line — spelled out so a dispatcher
          or family member glancing at the screen immediately sees which
          mode Triaggent is advising, and the time it saves. */}
      {!transferred && (() => {
        const recMode = c.transportMode;
        const recMinutes = recMode === "air" ? airMinutes : groundMinutes;
        const otherMinutes = recMode === "air" ? groundMinutes : airMinutes;
        const savesMin =
          typeof recMinutes === "number" && typeof otherMinutes === "number"
            ? otherMinutes - recMinutes
            : null;
        const Icon = recMode === "air" ? PlaneIcon : TruckIcon;
        const label = recMode === "air" ? "Air transport" : "Ground transport";
        return (
          <div className="mt-6 flex flex-wrap items-center gap-2 rounded-lg border border-emergency-200 bg-emergency-50/70 px-3 py-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emergency-600 text-white">
              <Icon className="h-3.5 w-3.5" />
            </span>
            <span className="text-[13px] text-emergency-800">
              <strong className="font-semibold">Triaggent recommends {label}</strong>
              {typeof recMinutes === "number" && (
                <span className="tabular-nums"> — about {recMinutes} min</span>
              )}
              {savesMin !== null && savesMin > 0 && (
                <span className="text-emergency-700"> ({savesMin} min faster than {recMode === "air" ? "ground" : "air"})</span>
              )}
              .
            </span>
          </div>
        );
      })()}

      {/* Primary action row — Mode, Call, Auto pre-notify, Confirm */}
      {!transferred && (
        <div className="mt-4 grid gap-3 border-t border-ink-100 pt-5 md:grid-cols-[1fr_auto_auto_auto] md:items-center">
          <div className="flex items-center gap-2">
            <SectionLabel>Mode</SectionLabel>
            <div className="inline-flex rounded-lg border border-ink-100 bg-white p-0.5 text-[12px]">
              <ModeBtn
                active={mode === "ground"}
                disabled={groundKnownUnavailable}
                recommended={c.transportMode === "ground"}
                onClick={() => setMode("ground")}
              >
                <TruckIcon className="mr-1 h-3.5 w-3.5" />
                Ground
              </ModeBtn>
              <ModeBtn
                active={mode === "air"}
                disabled={airKnownUnavailable}
                recommended={c.transportMode === "air"}
                onClick={() => setMode("air")}
              >
                <PlaneIcon className="mr-1 h-3.5 w-3.5" />
                Air
              </ModeBtn>
            </div>
            {displayedMinutes !== null && (
              <span className="ml-2 text-[12px] font-semibold tabular-nums text-ink-500">
                ~{displayedMinutes} min
              </span>
            )}
          </div>

          <ButtonLink
            href={`tel:${/* placeholder — integrate with real transfer line */"1-800-000-0000"}`}
            variant="secondary"
            size="lg"
            leadingIcon={<PhoneIcon className="h-4 w-4" />}
          >
            Call transfer center
          </ButtonLink>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            leadingIcon={<PhoneIcon className="h-4 w-4" />}
            disabled={!isConfirmed || prenotifState === "sending" || prenotifState === "sent"}
            onClick={() => setPrenotifPreviewOpen((v) => !v)}
            title={isConfirmed ? "Play a short automated brief to the receiving hospital" : "Confirm the plan first"}
          >
            {prenotifState === "sending" ? "Sending…"
              : prenotifState === "sent" ? "Pre-notification sent"
              : "Auto pre-notify"}
          </Button>
          {!confirmedHospitalId ? (
            <Button
              type="button"
              variant="emergency"
              size="lg"
              disabled={confirmBusy}
              trailingIcon={<ArrowRightIcon className="h-5 w-5" />}
              onClick={() => onConfirm(c.hospitalId, mode)}
            >
              {confirmBusy ? "Confirming…" : "Confirm plan"}
            </Button>
          ) : null}
        </div>
      )}

      {/* Pre-notification preview + send panel. Only rendered when the
          physician expands the button. Preview text is computed client-side
          from the same pure template used by the Lambda, so what the physician
          reviews is byte-identical to what will be synthesized. */}
      {!transferred && prenotifPreviewOpen && isConfirmed && (
        <div className="mt-4 rounded-card border border-warn-200 bg-warn-50 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <SectionLabel tone="accent">Auto pre-notification preview</SectionLabel>
              <p className="mt-1 text-[12px] text-ink-600">
                Plays a short automated brief to the receiving hospital so they can pre-position resources.
                <strong className="font-semibold"> Not a clinical handoff</strong> — a physician call still follows.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPrenotifPreviewOpen(false)}
              className="text-[11px] text-ink-500 underline"
            >
              Close
            </button>
          </div>
          <blockquote className="mt-3 rounded-md border border-ink-100 bg-white p-3 text-[13px] italic leading-relaxed text-ink-800">
            “{prenotifPreview}”
          </blockquote>
          {prenotifState === "idle" && (
            <div className="mt-3 flex items-center gap-2">
              <Button
                type="button"
                variant="emergency"
                size="md"
                leadingIcon={<PhoneIcon className="h-4 w-4" />}
                onClick={sendPrenotif}
              >
                Send pre-notification
              </Button>
              <span className="text-[11px] text-ink-500">
                The agent will disclose automation, play this audio, refuse clinical questions, and end.
              </span>
            </div>
          )}
          {prenotifState === "sending" && (
            <div className="mt-3 text-[12px] text-ink-600">Dialing receiving hospital…</div>
          )}
          {prenotifState === "sent" && prenotifResult && (
            <div className="mt-3 rounded-md border border-go-200 bg-go-50 p-3 text-[12px] text-go-800">
              ✓ Pre-notification placed at {new Date(prenotifResult.sentAt).toLocaleTimeString()} ·{" "}
              {prenotifResult.destinationKind === "demo_override" ? "demo target (dev phone)" : "hospital transfer line"} ·{" "}
              call id <span className="font-mono">{prenotifResult.retellCallId.slice(0, 12)}…</span>
            </div>
          )}
          {prenotifState === "error" && (
            <div className="mt-3 rounded-md border border-stop-200 bg-stop-50 p-3 text-[12px] text-stop-800">
              Send failed: {prenotifError ?? "unknown error"}
              <button
                type="button"
                onClick={sendPrenotif}
                className="ml-2 underline"
              >
                Retry
              </button>
            </div>
          )}
        </div>
      )}

      {/* MN transfer paperwork */}
      {c.state?.toUpperCase() === "MN" && !transferred && (
        <div className="mt-4 border-t border-ink-100 pt-4">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onBeginMnTransfer(c)}
            trailingIcon={<ArrowRightIcon className="h-3.5 w-3.5" />}
          >
            Begin transfer paperwork (MN form)
          </Button>
        </div>
      )}

      {/* Unused ref so lint doesn't complain about voiceUrl if we
          later render a player outside VoicePanel. */}
      {voiceUrl ? null : null}
    </Card>
  );
}

function TransportStat({
  mode,
  minutes,
  miles,
  distanceNm,
  recommended,
  unavailable,
  breakdown,
}: {
  mode: "ground" | "air";
  minutes: number | null;
  miles?: number | null;
  distanceNm?: number | null;
  recommended: boolean;
  unavailable: boolean;
  breakdown?: TransportBreakdown;
}) {
  const label = mode === "air" ? "Air" : "Ground";
  const sub =
    mode === "air"
      ? typeof distanceNm === "number"
        ? `${distanceNm} nm`
        : undefined
      : typeof miles === "number"
        ? `${miles} mi`
        : undefined;
  const Icon = mode === "air" ? PlaneIcon : TruckIcon;
  if (unavailable) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-eyebrow text-ink-400">
          <Icon className="h-3.5 w-3.5" /> {label}
        </div>
        <div className="font-display text-[18px] font-semibold text-ink-300">NA</div>
      </div>
    );
  }
  // `group` + `relative` let us attach an absolutely-positioned breakdown
  // tooltip (HEMS penalties for air, road + traffic chip for ground) that
  // pops on hover/focus. When this mode is the ranker's pick we also promote
  // the tile with an emergency-toned ring + background and an explicit
  // "Recommended" pill so non-clinical viewers immediately grok the plan.
  return (
    <div
      tabIndex={0}
      className={`group relative flex flex-col gap-1 focus:outline-none ${
        recommended
          ? "-m-1 rounded-lg bg-emergency-50/70 p-3 ring-1 ring-emergency-200"
          : ""
      }`}
    >
      <div
        className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-eyebrow ${
          recommended ? "text-emergency-700" : "text-ink-400"
        }`}
      >
        <Icon className="h-3.5 w-3.5" /> {label}
        {recommended && (
          <span className="ml-1 rounded-full bg-emergency-600 px-1.5 py-[1px] text-[9px] font-bold uppercase tracking-wider text-white">
            Recommended
          </span>
        )}
      </div>
      <Stat
        value={minutes !== null ? minutes : "—"}
        unit={minutes !== null ? "min" : undefined}
        tone={recommended ? "emergency" : "neutral"}
      />
      {sub && (
        <span className={`text-[11px] ${recommended ? "text-emergency-700" : "text-ink-400"}`}>
          {sub}
        </span>
      )}
      {/* Spec §3.4 "routing source" line — made visible on the card so the
          dispatcher can see whether the ground number came from a live
          OSRM response or a haversine fallback. Air hides this: the HEMS
          model is always the same great-circle calc. */}
      {mode === "ground" && breakdown?.routingSource && (
        <span
          className={`text-[10px] font-bold uppercase tracking-eyebrow ${
            breakdown.routingSource === "AWS Location" || breakdown.routingSource === "OSRM"
              ? recommended
                ? "text-emergency-600/80"
                : "text-ink-500"
              : "text-warn-700"
          }`}
          title={
            breakdown.routingSource === "AWS Location"
              ? "Routed live via Amazon Location Service"
              : breakdown.routingSource === "OSRM"
                ? "Routed live via OSRM"
                : "Road router unreachable — great-circle haversine fallback"
          }
        >
          Source: {breakdown.routingSource}
        </span>
      )}
      <TransportBreakdownTooltip
        mode={mode}
        minutes={minutes}
        miles={miles ?? null}
        distanceNm={distanceNm ?? null}
        breakdown={breakdown}
      />
    </div>
  );
}

// Hover/focus popover that spells out where the top-line minutes number
// comes from. Pure-CSS (group-hover/group-focus-within), so it's keyboard-
// accessible without any JS state. For ground we show distance + a
// Google-Maps-style traffic chip (defaults to green — we don't have a live
// traffic feed, so "light" is the honest placeholder). For air we show the
// HEMS penalty ladder (dispatch → launch → flight → landing → handoff)
// straight off `transportBreakdown` so the number is auditable.
function TransportBreakdownTooltip({
  mode,
  minutes,
  miles,
  distanceNm,
  breakdown,
}: {
  mode: "ground" | "air";
  minutes: number | null;
  miles: number | null;
  distanceNm: number | null;
  breakdown?: TransportBreakdown;
}) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute left-0 top-full z-30 mt-2 hidden w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-ink-200 bg-white p-3 opacity-0 shadow-xl transition-opacity duration-150 group-hover:block group-hover:opacity-100 group-focus-within:block group-focus-within:opacity-100"
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-eyebrow text-ink-500">
          {mode === "air" ? "Air transport breakdown" : "Ground transport breakdown"}
        </span>
        {minutes !== null && (
          <span className="font-display text-[13px] font-semibold tabular-nums text-ink-900">
            {minutes} min
          </span>
        )}
      </div>

      {mode === "ground" ? (
        <dl className="space-y-1.5 text-[12px] text-ink-700">
          <BreakdownRow
            label="Road distance"
            value={typeof miles === "number" ? `${miles} mi` : "—"}
          />
          <BreakdownRow
            label="Driving time"
            value={minutes !== null ? `${minutes} min` : "—"}
          />
          <BreakdownRow
            label="Traffic"
            value={
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 rounded-full bg-[#34a853]"
                />
                <span className="text-[#188038]">Light</span>
              </span>
            }
          />
          <div className="mt-2 border-t border-ink-100 pt-2 text-[11px] text-ink-500">
            Source: {breakdown?.routingSource ?? "AWS Location / OSRM"}.
          </div>
        </dl>
      ) : (
        <dl className="space-y-1.5 text-[12px] text-ink-700">
          <BreakdownRow
            label="Dispatch / spin-up"
            value={`${breakdown?.activationMin ?? 15} min`}
          />
          <BreakdownRow
            label="Ground to launch site"
            value={`${breakdown?.groundToLaunchMin ?? 8} min`}
          />
          <BreakdownRow
            label="Flight segment"
            value={
              typeof breakdown?.airCruiseMinutes === "number"
                ? `${breakdown.airCruiseMinutes} min`
                : "—"
            }
            emphasize
          />
          <BreakdownRow
            label="Landing to facility"
            value={`${breakdown?.landingMin ?? 6} min`}
          />
          <BreakdownRow
            label="Handoff"
            value={`${breakdown?.handoffMin ?? 8} min`}
          />
          <div className="mt-2 flex items-center justify-between border-t border-ink-100 pt-2 text-[11px] text-ink-500">
            <span>
              {typeof distanceNm === "number" ? `${distanceNm} nm` : "—"}
              {breakdown?.cruiseKnots ? ` · cruise ${breakdown.cruiseKnots} kts` : ""}
            </span>
            <span>HEMS model</span>
          </div>
        </dl>
      )}
    </div>
  );
}

function BreakdownRow({
  label,
  value,
  emphasize,
}: {
  label: string;
  value: ReactNode;
  emphasize?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-ink-500">{label}</dt>
      <dd
        className={`tabular-nums ${
          emphasize ? "font-semibold text-ink-900" : "font-medium text-ink-800"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

function CapacityStat({ candidate: c, patientCount }: { candidate: RankedCandidate; patientCount: number }) {
  // Confidence % and signal-source label are rendered for every state per
  // spec §3.3 — even "full" / "unknown" payloads still have a source
  // (typically "stale" or "unknown") that dispatchers want to see.
  const confidencePct = Math.round((c.capacityConfidence ?? 0) * 100);
  const sourceLabel = signalSourceLabel(c.capacitySource);
  const sourceKey = c.capacitySource;
  const observedAt = c.capacityObservedAt;
  if (c.capacityCallState === "calling") {
    return (
      <div className="flex flex-col gap-1">
        <div className="text-[11px] font-bold uppercase tracking-eyebrow text-warn-700">Capacity</div>
        <div className="font-display text-[18px] font-semibold text-warn-700">Calling…</div>
        <span className="text-[11px] text-warn-700">via Retell AI</span>
        <SignalSourceRow source="Retell call-back" sourceKey="retell" confidencePct={confidencePct} tone="warn" />
      </div>
    );
  }
  const beds = c.bedsAvailable;
  if (typeof beds === "number") {
    const sufficient = c.bedsSufficient !== false;
    return (
      <div className="flex flex-col gap-1">
        <div className={`text-[11px] font-bold uppercase tracking-eyebrow ${sufficient ? "text-go-700" : "text-stop-700"}`}>
          Capacity
        </div>
        <Stat
          value={beds}
          unit={`bed${beds === 1 ? "" : "s"}`}
          tone={sufficient ? "go" : "stop"}
        />
        <span className={`text-[11px] ${sufficient ? "text-go-700" : "text-stop-700"}`}>
          {sufficient ? (patientCount > 1 ? `${patientCount} needed` : "available") : `${patientCount} needed — short`}
        </span>
        <SignalSourceRow
          source={sourceLabel}
          sourceKey={sourceKey}
          observedAt={observedAt}
          confidencePct={confidencePct}
          tone={sufficient ? "go" : "stop"}
        />
      </div>
    );
  }
  if (c.capacityAvailable === "available") {
    return (
      <div className="flex flex-col gap-1">
        <div className="text-[11px] font-bold uppercase tracking-eyebrow text-go-700">Confidence</div>
        <Stat value={confidencePct} unit="%" tone="go" />
        <span className="text-[11px] text-go-700">beds available</span>
        <SignalSourceRow source={sourceLabel} sourceKey={sourceKey} observedAt={observedAt} tone="go" />
      </div>
    );
  }
  if (c.capacityAvailable === "full") {
    return (
      <div className="flex flex-col gap-1">
        <div className="text-[11px] font-bold uppercase tracking-eyebrow text-stop-700">Capacity</div>
        <div className="font-display text-[18px] font-semibold text-stop-700">No beds</div>
        <SignalSourceRow
          source={sourceLabel}
          sourceKey={sourceKey}
          observedAt={observedAt}
          confidencePct={confidencePct}
          tone="stop"
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="text-[11px] font-bold uppercase tracking-eyebrow text-warn-700">Capacity</div>
      <div className="font-display text-[18px] font-semibold text-warn-700">Confirm</div>
      <span className="text-[11px] text-warn-700">call to confirm</span>
      <SignalSourceRow
        source={sourceLabel}
        sourceKey={sourceKey}
        observedAt={observedAt}
        confidencePct={confidencePct}
        tone="warn"
      />
    </div>
  );
}

function CapabilityScoreStat({ score }: { score: number }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-[11px] font-bold uppercase tracking-eyebrow text-ink-400">Score</div>
      <Stat value={score} />
      <span className="text-[11px] text-ink-400">ABA + capability</span>
    </div>
  );
}

// Spec §3.3 — dispatcher needs to see where a capacity signal came from
// (State dashboard API / TinyFish / Retell / Cache). Tiny two-line block
// slotted at the bottom of any capacity cell; tone matches the parent.
//
// When `observedAt` is present the row also surfaces a "refreshed N min ago"
// subline so dispatchers can tell at a glance whether the signal is fresh
// within the 30-min TTL. For TinyFish rows we add a small "source refreshes
// daily" hint because e.g. the WI DHS dashboard only updates once per weekday
// at 10am CDT — the scrape timestamp is newer than the underlying data.
function SignalSourceRow({
  source,
  sourceKey,
  observedAt,
  confidencePct,
  tone,
}: {
  source: string;
  sourceKey?: string;
  observedAt?: string;
  confidencePct?: number;
  tone: "go" | "warn" | "stop";
}) {
  const toneClass =
    tone === "go" ? "text-go-700/80" : tone === "stop" ? "text-stop-700/80" : "text-warn-700/80";
  const isTinyFish = sourceKey === "tinyfish";
  return (
    <div className={`mt-1 border-t border-ink-100/60 pt-1 text-[10px] leading-tight ${toneClass}`}>
      <div>
        <span className="font-semibold uppercase tracking-eyebrow">Signal:</span> {source}
      </div>
      {isTinyFish && (
        <div className="opacity-80">Source dashboard refreshes daily (WI DHS, 10am CT weekdays)</div>
      )}
      {typeof confidencePct === "number" && (
        <div>
          <span className="font-semibold uppercase tracking-eyebrow">Confidence:</span>{" "}
          <span className="tabular-nums">{confidencePct}%</span>
        </div>
      )}
    </div>
  );
}

// Humanized "N min / hr / day ago" for the signal freshness subline. Kept
// simple — seconds collapse to "just now", >24h collapses to days to keep
// the row short. Returns null for missing / invalid input.
function formatRelativeFreshness(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const secs = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (secs < 45) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

// Spec §4 "Output States" chip — tells the dispatcher why the ranker
// picked (or rejected) air without making them read the reasoning blob.
function AirStateChip({
  breakdown,
  transportMode,
}: {
  breakdown: TransportBreakdown | undefined;
  transportMode: "ground" | "air";
}) {
  const { state, reason } = deriveAirState(breakdown, transportMode);
  const label = AIR_STATE_LABEL[state] ?? state;
  // Color follows intent: green for ground/adequate, emergency red when
  // air is the pick, warn-amber for the four "blocked" / "not worth"
  // states so the eye scans them as action-required.
  const tone =
    state === "air_recommended"
      ? "bg-emergency-50 text-emergency-800 border-emergency-200"
      : state === "ground_recommended"
        ? "bg-go-50/70 text-go-800 border-go-200"
        : "bg-warn-50 text-warn-800 border-warn-200";
  return (
    <div className={`mt-4 rounded-lg border px-3 py-2 text-[12px] ${tone}`}>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-[10px] font-bold uppercase tracking-eyebrow">Mode state</span>
        <span className="font-semibold">{label}</span>
      </div>
      <p className="mt-0.5 leading-snug">{reason}</p>
    </div>
  );
}

// Spec §4 required caveat. Compact footnote variant used under the air
// transport stat or above the backup list.
function AirModeCaveat({ className = "" }: { className?: string }) {
  return (
    <p className={`text-[11px] leading-relaxed text-ink-500 ${className}`}>
      <span className="font-semibold text-ink-600">Air transport caveat:</span> {AIR_MODE_CAVEAT}
    </p>
  );
}

function VoicePanel({
  docs,
  loading,
  regenerating,
}: {
  docs: DocumentsResponse | null;
  loading: boolean;
  regenerating: boolean;
}) {
  if (loading && !docs) {
    return (
      <div className="flex items-center gap-3 rounded-clinical border border-ink-100 bg-white/60 px-4 py-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emergency-50 text-emergency-600">
          <PlayIcon className="h-4 w-4" />
        </div>
        <div>
          <div className="text-[13px] font-semibold text-ink-900">
            {regenerating ? "Regenerating voice briefing…" : "Generating voice briefing…"}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-500">
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-emergency-500" />
            ElevenLabs narration + transfer packet
          </div>
        </div>
      </div>
    );
  }
  if (!docs) {
    return (
      <div className="flex items-center gap-3 rounded-clinical border border-dashed border-ink-100 bg-white/40 px-4 py-3 text-[12px] text-ink-400">
        Voice briefing will appear here when documents are generated.
      </div>
    );
  }
  const audioUrl = docs.voice?.presignedUrl;
  const audioError = docs.voice?.error;
  const pdfError = docs.pdf?.error;
  return (
    <div className="rounded-clinical border border-ink-100 bg-white px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emergency-600 text-white">
          <PlayIcon className="h-4 w-4" />
        </div>
        <div className="flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="font-display text-[13px] font-semibold text-ink-900">Voice briefing</div>
            {docs.voice?.script && (
              <details className="text-[11px] text-ink-500">
                <summary className="cursor-pointer hover:text-ink-900">transcript</summary>
                <p className="mt-1 max-w-md whitespace-pre-wrap rounded bg-canvas-50 p-2 text-[11px] text-ink-700">
                  {docs.voice.script}
                </p>
              </details>
            )}
          </div>
          {audioUrl ? (
            <audio controls autoPlay src={audioUrl} className="mt-1.5 h-9 w-full" />
          ) : audioError ? (
            <p className="mt-1 text-[12px] text-stop-700">Voice failed: {audioError.slice(0, 120)}</p>
          ) : (
            <p className="mt-1 text-[11px] text-ink-500">Preparing narration…</p>
          )}
          {pdfError && <p className="mt-1 text-[11px] text-stop-700">PDF failed: {pdfError.slice(0, 80)}</p>}
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------
// Secondary / "backup" candidate — more compact, still shows the core
// signals (transport, capacity, score) and lets the physician override.
// -----------------------------------------------------------------------
function BackupCard({
  candidate: c,
  rank,
  patientCount,
  confirmedHospitalId,
  transferred,
  confirmBusy,
  onConfirm,
  onBeginMnTransfer,
}: {
  candidate: RankedCandidate;
  rank: number;
  patientCount: number;
  confirmedHospitalId: string | null;
  transferred: boolean;
  confirmBusy: boolean;
  onConfirm: (hospitalId: string, mode: "ground" | "air") => void;
  onBeginMnTransfer: (c: RankedCandidate) => void;
}) {
  const [mode, setMode] = useState<"ground" | "air">(c.transportMode);
  const isConfirmed = confirmedHospitalId === c.hospitalId;
  const isDimmed = confirmedHospitalId !== null && !isConfirmed;
  const bd = c.transportBreakdown;
  const groundMinutes = bd?.groundMinutes ?? (c.transportMode === "ground" ? c.transportMinutes : null);
  const airMinutes = bd?.airMinutes ?? (c.transportMode === "air" ? c.transportMinutes : null);
  const displayedMinutes = mode === "air" ? airMinutes : groundMinutes;
  const groundKnownUnavailable = bd !== undefined && bd.groundMinutes === null;
  const airKnownUnavailable = bd !== undefined && bd.airMinutes === null;
  const capabilities = derivedCapabilities(c);
  const groundMiles = bd?.groundMiles ?? null;
  const airDistanceNm = bd?.airDistanceNm ?? null;
  const displayedSub =
    mode === "air"
      ? typeof airDistanceNm === "number"
        ? `${airDistanceNm} nm`
        : null
      : typeof groundMiles === "number"
        ? `${groundMiles} mi`
        : null;
  const confidencePct = Math.round((c.capacityConfidence ?? 0) * 100);
  const signal = signalSourceLabel(c.capacitySource);
  const signalIsTinyFish = c.capacitySource === "tinyfish";

  return (
    <Card
      padding="md"
      className={`${isConfirmed ? "border-go-300 ring-2 ring-go-200" : ""} ${isDimmed ? "opacity-55" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-900 font-display text-[13px] font-semibold text-white">
            {rank + 1}
          </div>
          <div>
            <h4 className="font-display text-[17px] font-semibold leading-tight text-ink-900">
              {c.name}
            </h4>
            {(c.city || c.state) && (
              <div className="mt-0.5 text-[12px] text-ink-500">{[c.city, c.state].filter(Boolean).join(", ")}</div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <SmallCapacityBadge cand={c} patientCount={patientCount} />
              <TransportPill
                mode={mode}
                minutes={displayedMinutes}
                knownUnavailable={mode === "air" ? airKnownUnavailable : groundKnownUnavailable}
              />
              <Badge tone="neutral" size="sm" title="Capability score">
                score {c.capabilityScore}
              </Badge>
              {isConfirmed && (
                <Badge tone="go" size="sm" icon={<CheckIcon className="h-3 w-3" />}>
                  Plan confirmed
                </Badge>
              )}
            </div>
            {/* Spec §3.3 parity — expose the same capability chips the
                primary card shows, so backups aren't mystery options. */}
            {capabilities.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {capabilities.map((cap) => (
                  <Badge key={cap.label} tone={cap.tone} size="sm">
                    {cap.label}
                  </Badge>
                ))}
              </div>
            )}
            {/* Ground miles / air nm + routing source on a micro-row. */}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-500">
              {displayedSub && <span className="tabular-nums">{displayedSub}</span>}
              {mode === "ground" && bd?.routingSource && (
                <span className="font-semibold uppercase tracking-eyebrow">
                  {bd.routingSource}
                </span>
              )}
              <span>
                <span className="font-semibold uppercase tracking-eyebrow">Signal:</span> {signal}
              </span>
              <span className="tabular-nums">
                <span className="font-semibold uppercase tracking-eyebrow">Confidence:</span>{" "}
                {confidencePct}%
              </span>
            </div>
            {signalIsTinyFish && (
              <div className="mt-0.5 text-[10px] leading-tight text-ink-400">
                Source dashboard refreshes daily (WI DHS, 10am CT weekdays)
              </div>
            )}
          </div>
        </div>
      </div>

      {c.reasoning && (
        <p className="mt-3 text-[13px] leading-relaxed text-ink-700">{c.reasoning}</p>
      )}

      {!transferred && !confirmedHospitalId && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-3">
          <div className="inline-flex rounded-lg border border-ink-100 bg-canvas-50 p-0.5 text-[12px]">
            <ModeBtn
              active={mode === "ground"}
              disabled={groundKnownUnavailable}
              recommended={c.transportMode === "ground"}
              onClick={() => setMode("ground")}
            >
              <TruckIcon className="mr-1 h-3.5 w-3.5" />
              Ground
            </ModeBtn>
            <ModeBtn
              active={mode === "air"}
              disabled={airKnownUnavailable}
              recommended={c.transportMode === "air"}
              onClick={() => setMode("air")}
            >
              <PlaneIcon className="mr-1 h-3.5 w-3.5" />
              Air
            </ModeBtn>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={confirmBusy}
            onClick={() => onConfirm(c.hospitalId, mode)}
            trailingIcon={<ArrowRightIcon className="h-3.5 w-3.5" />}
          >
            {confirmBusy ? "Confirming…" : "Confirm this plan"}
          </Button>
        </div>
      )}

      {c.state?.toUpperCase() === "MN" && !transferred && (
        <div className="mt-3 border-t border-ink-100 pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onBeginMnTransfer(c)}
            trailingIcon={<ArrowRightIcon className="h-3.5 w-3.5" />}
          >
            Begin transfer paperwork (MN form)
          </Button>
        </div>
      )}
    </Card>
  );
}

function ModeBtn({
  active,
  disabled,
  recommended,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  recommended?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const title = disabled
    ? "mode reported unavailable (HEMS coverage / weather / OSRM)"
    : recommended
      ? "Triaggent recommends this mode"
      : "override — physician selects alternate mode";
  // Recommended + selected → filled emergency pill (unmistakable).
  // Recommended + not selected → subtle emergency tint so clinicians see
  // which direction the ranker is pointing without hiding the override path.
  const stateClasses = active
    ? recommended
      ? "bg-emergency-600 text-white shadow-sm"
      : "bg-white text-ink-900 shadow-sm"
    : recommended
      ? "text-emergency-700 hover:text-emergency-800"
      : "text-ink-500 hover:text-ink-800";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`relative inline-flex min-h-[32px] items-center rounded-md px-2.5 font-semibold capitalize transition ${stateClasses} ${
        disabled ? "cursor-not-allowed opacity-40" : ""
      }`}
    >
      {children}
      {recommended && !disabled && !active && (
        <span
          aria-hidden
          className="absolute -top-1 -right-1 inline-flex h-2 w-2 rounded-full bg-emergency-500 ring-2 ring-white"
        />
      )}
    </button>
  );
}

function TransportPill({
  mode,
  minutes,
  knownUnavailable,
}: {
  mode: "ground" | "air";
  minutes: number | null;
  knownUnavailable: boolean;
}) {
  if (knownUnavailable) {
    return (
      <Badge tone="stop" size="sm">
        {mode} NA
      </Badge>
    );
  }
  if (minutes === null) {
    return (
      <Badge tone="neutral" size="sm" icon={<ClockIcon className="h-3 w-3" />}>
        {mode} ETA pending
      </Badge>
    );
  }
  return (
    <Badge tone="info" size="sm" icon={mode === "air" ? <PlaneIcon className="h-3 w-3" /> : <TruckIcon className="h-3 w-3" />}>
      {minutes} min {mode}
    </Badge>
  );
}

function SmallCapacityBadge({ cand, patientCount }: { cand: RankedCandidate; patientCount: number }) {
  if (cand.capacityCallState === "calling") {
    return <LiveBadge tone="warn">Calling</LiveBadge>;
  }
  const beds = cand.bedsAvailable;
  if (typeof beds === "number") {
    const sufficient = cand.bedsSufficient !== false;
    return (
      <Badge tone={sufficient ? "go" : "stop"} size="sm">
        {beds} bed{beds === 1 ? "" : "s"}
        {patientCount > 1 && !sufficient ? ` / ${patientCount} needed` : ""}
      </Badge>
    );
  }
  if (cand.capacityAvailable === "available") {
    return (
      <Badge tone="go" size="sm">
        {Math.round((cand.capacityConfidence ?? 0) * 100)}% confidence
      </Badge>
    );
  }
  if (cand.capacityAvailable === "full") {
    return <Badge tone="stop" size="sm">No beds</Badge>;
  }
  if (cand.callToConfirm) {
    return <Badge tone="warn" size="sm">Call to confirm</Badge>;
  }
  return null;
}

// The 10 ABA referral criteria (paraphrased from
// data/aba-criteria/aba_referral_criteria.md) — surfaced in the expandable
// "What would warrant transfer?" section so clinicians reading an
// "optional transfer" banner can see the gate they missed.
const ABA_CRITERIA_SHORT: string[] = [
  "Partial-thickness burns >10% TBSA",
  "Burns involving face, hands, feet, genitalia, perineum, or major joints",
  "Full-thickness (third-degree) burns, any age",
  "Electrical burns (including lightning)",
  "Chemical burns",
  "Inhalation injury (suspected or confirmed)",
  "Preexisting medical disorders that could complicate management",
  "Concomitant trauma when the burn poses the greater risk",
  "Burned children at facilities without pediatric burn capability",
  "Burn injury requiring special social, emotional, or rehab needs",
];

// Banner shown when no ABA criterion fires — clarifies that the ranked
// list is a courtesy proximity recommendation, not a mandated transfer.
// Uses the nav (info) tone so it reads as guidance rather than an error.
function OptionalTransferBanner({ reason }: { reason: string }) {
  return (
    <Card className="border border-nav-200 bg-nav-50 text-nav-800" padding="md">
      <div className="flex items-start gap-3">
        <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="flex-1">
          <div className="font-display text-[14px] font-semibold">
            Optional transfer — ABA criteria not met
          </div>
          <div className="mt-0.5 text-[13px] opacity-90">{reason}</div>
          <details className="group mt-2">
            <summary className="cursor-pointer list-none text-[12px] font-medium text-nav-700 underline-offset-2 hover:underline">
              <span className="group-open:hidden">What would warrant transfer?</span>
              <span className="hidden group-open:inline">Hide ABA criteria</span>
            </summary>
            <ul className="mt-2 space-y-1 text-[12px] text-nav-800/90">
              {ABA_CRITERIA_SHORT.map((c) => (
                <li key={c} className="flex gap-2">
                  <span className="mt-[6px] inline-block h-1 w-1 shrink-0 rounded-full bg-nav-500" />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </details>
        </div>
      </div>
    </Card>
  );
}

function tierBanner(tier: string): { title: string; body: string; className: string } | null {
  const letter = tier.charAt(0);
  if (letter === "B") {
    return {
      title: "No ideal match",
      body: "Closest capable facilities shown — call to confirm capacity before transfer.",
      className: "border-warn-200 bg-warn-50 text-warn-800",
    };
  }
  if (letter === "C") {
    return {
      title: "Location only",
      body: "No clinical parameters provided. Ranked by proximity. Complete clinical fields to get a criteria-based match.",
      className: "border-nav-200 bg-nav-50 text-nav-800",
    };
  }
  if (letter === "D") {
    return {
      title: "System degraded",
      body: "These are national reference centers — confirm capacity by phone before transfer.",
      className: "border-stop-200 bg-stop-50 text-stop-800",
    };
  }
  return null;
}
