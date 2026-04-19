# BurnRoute Dashboard Requirements

## Purpose

This document defines the dashboard requirements for adding **ABA burn referral criteria**, **ground transport**, **conditional ground-plus-air transport sensitivity**, and **capacity-source visibility** into the BurnRoute / Heatmap Hackathon dashboard.

The goal is to make the dashboard show not only geographic burn-care access, but also a case-level referral decision workflow:

```text
Patient burn case
→ ABA criteria triggered
→ eligible burn / trauma centers
→ ground-only transport baseline
→ conditional ground-plus-air sensitivity
→ capacity signal source
→ ranked recommendation with transparent rationale
```

The dashboard must make the recommendation explainable, auditable, and demo-ready.

---

## 1. Product Requirement Summary

The dashboard should include a **Referral + Transport Decision Panel** that displays:

1. Patient case inputs
2. ABA referral criteria triggered
3. Ranked receiving centers
4. Ground-only transport estimate
5. Conditional ground-plus-air sensitivity estimate
6. Live or cached capacity signal source
7. Rationale for why each center is ranked, downgraded, or marked as “call to confirm”

This information must be visible in the dashboard UI, not hidden only in backend logs or methodology pages.

---

## 2. Dashboard Modes

The dashboard should support two related but distinct modes.

### 2.1 Structural Access / Equity Mode

This is the existing Heatmap-style use case.

It should answer:

```text
Where do structural inequities limit timely access to burn care?
```

This mode focuses on:

- Burn center distribution
- Rural vs urban travel burden
- Pediatric burn access
- Burn-bed capacity
- Ground-only vs ground-plus-air scenario differences
- Regional access gaps

### 2.2 Case-Level Referral Mode

This is the BurnRoute overlay.

It should answer:

```text
Given this burn case, which center should the ED call first, and why?
```

This mode focuses on:

- Patient ZIP / location
- TBSA %
- Mechanism
- Age
- Inhalation suspicion
- Comorbidities
- ABA criteria triggered
- Candidate centers
- Ground time
- Modeled air time
- Capacity signal
- Ranked recommendation

---

## 3. Required Dashboard UI Sections

## 3.1 Case Summary Card

The dashboard should show the submitted patient case in a compact card.

Example:

```text
Age: 42
TBSA: 22%
Mechanism: Flame
Inhalation suspected: Yes
Comorbidities: Diabetes
Location: 59101
```

Required fields:

| Field | Required | Notes |
|---|---:|---|
| Patient ZIP or approximate location | Yes | Do not show precise address |
| Age in years | Yes | No DOB |
| TBSA percent | Yes | Physician-entered estimate |
| Burn mechanism | Yes | Flame, scald, chemical, electrical, inhalation, combination |
| Inhalation suspected | Yes | Boolean |
| Comorbidities | Yes | Checklist |
| Critical location involvement | Preferred | Face, hands, feet, genitalia, perineum, joints |
| Full-thickness / deep partial thickness | Preferred | If available |
| Trauma associated | Preferred | If available |
| Pain control issue | Optional | If available |

---

## 3.2 ABA Referral Trigger Card

The dashboard must show which ABA referral criteria were triggered.

### Requirement

The UI should display:

```text
ABA referral: Immediate consultation / transfer consideration
```

Then show matched criteria as chips or checklist items.

Example:

```text
Triggered:
✓ Partial-thickness ≥10% TBSA
✓ Suspected inhalation injury
✓ Comorbidity present
```

### ABA Criteria to Encode

| ABA Trigger | Dashboard Rule |
|---|---|
| Full-thickness burn | `full_thickness = true` |
| Partial-thickness ≥10% TBSA | `depth = partial AND tbsa_percent >= 10` |
| Deep partial/full-thickness involving face, hands, genitalia, feet, perineum, or joints | `critical_location = true` |
| Any burn with comorbidities | `comorbidity_flags.length > 0` |
| Any burn with concomitant traumatic injury | `trauma_flag = true` |
| Poorly controlled pain | `pain_control = poor` |
| Any suspected inhalation injury | `inhalation_suspected = true` |
| All chemical injuries | `mechanism = chemical` |
| All high-voltage electrical injuries or lightning | `mechanism = electrical_high_voltage OR lightning = true` |
| Pediatric burns ≤14 years or <30 kg | `age_years <= 14 OR weight_kg < 30` |

### UI Behavior

- Matched criteria should be visually emphasized.
- Unmatched criteria may be hidden by default but visible in an “All ABA criteria” accordion.
- The card should show a plain-language explanation.
- The UI must make clear that this is decision support, not an autonomous medical order.

Recommended language:

```text
This case meets ABA referral guidance for burn center consultation and transfer consideration. Final transfer decisions remain with the treating physician and receiving facility.
```

---

## 3.3 Ranked Receiving Centers Panel

The dashboard must show ranked candidate centers.

Each hospital card should include:

| Field | Required | Notes |
|---|---:|---|
| Rank | Yes | Primary, backup, tertiary |
| Hospital name | Yes | From NIRD / registry |
| State | Yes | Useful for regional transfer |
| ABA verified | Yes | Boolean / badge |
| Pediatric capable | If relevant | Show for pediatric cases |
| Trauma level | Preferred | Useful fallback |
| Burn-bed count | If available | Structural, not live occupancy |
| Ground time | Yes | Minutes and miles |
| Air time | If modeled | Minutes and breakdown |
| Recommended mode | Yes | Ground, air, either, call to confirm |
| Capacity status | Yes | Accepting, limited, diversion, unknown |
| Capacity confidence | Yes | 0.00–1.00 or Low/Medium/High |
| Capacity source | Yes | API, dashboard, cache, Retell/call, unknown |
| Rationale | Yes | Why ranked here |

Example hospital card:

```text
#1 Regional Burn Center

ABA verified: Yes
Pediatric capable: No
Ground: 58 min / 42 mi
Air: 34 min / 38 mi
Time saved: 24 min
Recommended mode: Air
Capacity: Accepting transfers
Signal source: State dashboard API
Confidence: 0.80

Why ranked #1:
Full capability match, shortest feasible transport time, and fresh capacity signal.
```

---

## 3.4 Transport Scenario Toggle

The dashboard must include a clear scenario toggle:

```text
[ Ground only ] [ Ground + air sensitivity ]
```

### Ground-Only Baseline

This is the default mode.

It should show:

```text
Patient location → recommended burn center by road
```

Required fields:

| Field | Required |
|---|---:|
| Ground travel time | Yes |
| Ground distance | Yes |
| Routing source | Yes |
| Destination hospital | Yes |
| Ground route line on map | Yes |

Routing source values:

```text
OSRM
Valhalla
Google fallback
Haversine fallback
```

### Conditional Ground + Air Sensitivity

This is a modeled scenario, not guaranteed live helicopter availability.

It should show:

```text
Modeled air-access sensitivity using public infrastructure and explicit assumptions.
```

Required fields:

| Air Component | Required |
|---|---:|
| Dispatch / spin-up time | Yes |
| Ground-to-launch time | Yes |
| Flight segment time | Yes |
| Landing-to-facility time | Yes |
| Handoff time | Yes |
| Total modeled air time | Yes |
| Time saved vs ground | Yes |
| Feasibility flag | Yes |
| Reason air is not recommended, if applicable | Yes |

Example breakdown:

```text
Dispatch / spin-up: 15 min
Ground to launch site: 8 min
Flight segment: 42 min
Landing to facility: 6 min
Handoff: 8 min

Modeled air total: 79 min
Ground total: 192 min
Time saved: 113 min
```

---

## 4. Air Recommendation Logic

Air should not automatically be recommended just because it is faster in a straight-line model.

### Recommended Operational Gate

Air can be marked as recommended only if:

```text
ground_minutes > 30
AND air_time_saved_minutes >= 20
AND weather is acceptable
AND HEMS coverage / launch infrastructure is available
AND receiving center capability is acceptable
AND receiving center capacity is not known diversion
```

### Output States

| State | Meaning |
|---|---|
| `air_recommended` | Air is modeled as meaningfully faster and no known gating issue exists |
| `ground_recommended` | Ground is adequate or air does not save enough time |
| `air_not_feasible_weather` | Weather gate blocks air scenario |
| `air_not_feasible_coverage` | No usable HEMS coverage / launch assumption |
| `air_not_feasible_landing_infrastructure` | Incident, stabilization, or destination landing infrastructure is unavailable or too far away |
| `air_not_worth_overhead` | Air does not save enough time after dispatch and handoff |
| `capacity_unknown_call_to_confirm` | Transport can be modeled, but capacity must be confirmed |

### Required Caveat

Every air-related screen must show a limitation note:

```text
Air transport is a modeled accessibility scenario. It does not guarantee aircraft availability, dispatch approval, weather acceptance, crew availability, or receiving-center acceptance.
```

---

## 4.1 Helicopter Landing Feasibility Requirement

The dashboard must explicitly show whether helicopter transport is physically and operationally plausible based on available landing infrastructure. This must be modeled using FAA airport / heliport infrastructure data, consistent with the Heatmap repo air-scenario approach.

Air transport should not only answer:

```text
Is air faster than ground?
```

It must also answer:

```text
Can a helicopter reasonably launch, land near the incident or stabilization center, and land near the destination burn center?
```

### Required Landing Feasibility Checks

For every air scenario, the backend should evaluate three landing / access points:

| Segment | Required Question | Data Source / Logic |
|---|---|---|
| Incident-side landing | Can a helicopter land near the incident location? | Nearest FAA heliport / airport / suitable landing infrastructure near patient location, ZIP centroid, or incident coordinate |
| Local stabilization center landing | If the patient first goes to a local ED / trauma center, can air transport launch or land there? | FAA helipad / airport near stabilization facility; hospital helipad if available |
| Destination-side landing | Can the helicopter land at or near the receiving burn center? | FAA heliport / airport near destination hospital; hospital-linked helipad if available |

### Required Dashboard Fields

Each ranked center should include a helicopter landing feasibility summary.

```text
Helicopter landing feasibility:
Incident-side landing: Modeled feasible, nearest heliport 6.2 mi
Local stabilization center: On-site / nearby helipad available
Destination landing: Hospital helipad or nearest heliport 1.4 mi
Landing confidence: Medium
```

Required fields:

| Field | Required | Notes |
|---|---:|---|
| `incident_landing_feasible` | Yes | Whether there is a modeled incident-side landing option |
| `incident_nearest_landing_site_id` | Yes, if feasible | FAA location ID or internal ID |
| `incident_nearest_landing_site_distance_miles` | Yes, if feasible | Distance from incident / ZIP centroid to landing site |
| `stabilization_landing_feasible` | If transfer-aware path is used | Whether the local stabilization center has or is near landing infrastructure |
| `stabilization_landing_site_id` | If available | FAA location ID or hospital helipad ID |
| `destination_landing_feasible` | Yes | Whether the receiving center has or is near landing infrastructure |
| `destination_landing_site_id` | Yes, if feasible | FAA location ID or hospital helipad ID |
| `destination_landing_site_distance_miles` | Yes, if feasible | Distance from landing site to destination hospital |
| `landing_feasibility_confidence` | Yes | High / medium / low based on data quality |
| `landing_feasibility_reason` | Yes | Plain-language explanation |

### FAA Data Use

Use FAA airport / heliport infrastructure data already represented in the Heatmap repo air scenario. The model should support at minimum:

```text
FAA APT_BASE.csv
FAA airport / heliport records
location_id / ARPT_ID
facility_type: HELIPORT or AIRPORT
latitude / longitude
operational status
```

The dashboard should show whether each landing point is based on:

| Source | UI Label |
|---|---|
| FAA heliport record | `FAA heliport` |
| FAA airport record | `FAA airport` |
| Hospital-linked helipad | `Hospital helipad` |
| Modeled nearest landing site | `Modeled landing site` |
| No known site | `No known landing site` |

### Air Scenario Gating From Landing Feasibility

Air should be marked as not feasible if landing infrastructure is unavailable or too far away.

Recommended gate:

```text
air_landing_feasible =
  incident_landing_feasible
  AND destination_landing_feasible
  AND, if transfer-aware path is used, stabilization_landing_feasible
```

If this gate fails, the air recommendation state should be:

```text
air_not_feasible_landing_infrastructure
```

### UI Behavior

The transport card should show a landing feasibility row:

```text
Landing feasibility: Partial
Incident-side: nearest FAA heliport 9.8 mi
Destination-side: hospital helipad available
Stabilization site: unknown — call/verify before dispatch
```

Map behavior:

- Show nearest incident-side landing site as a small helicopter marker.
- Show stabilization-center landing site if transfer-aware routing is selected.
- Show destination-side landing site near the receiving burn center.
- Draw air route as multiple legs when appropriate:

```text
Incident / stabilization point
→ launch / landing infrastructure
→ destination helipad / nearby airport
→ receiving burn center
```

### Required Caveat

Every landing-feasibility display must include this limitation:

```text
Landing feasibility is modeled from public FAA airport / heliport infrastructure and hospital-location data. It does not confirm active helipad availability, scene safety, pilot acceptance, aircraft performance, law-enforcement/fire-zone clearance, or receiving-facility approval.
```


---

## 5. Capacity Signal Visibility

The dashboard must expose how capacity was determined.

### Capacity Source Priority

The UI should show the source used for each hospital:

| Priority | Source | UI Label |
|---:|---|---|
| 1 | Fresh API / structured public feed | `API available` |
| 2 | Public dashboard scrape | `Dashboard signal` |
| 3 | Cached signal | `Cached signal` |
| 4 | Autonomous call / Retell / manual call result | `Call-confirmed` |
| 5 | No signal | `Call to confirm` |

### Capacity Confidence

Capacity must not be shown as a raw fact without confidence.

Display one of:

```text
High confidence
Medium confidence
Low confidence
Unknown
```

Or numeric:

```text
0.95 Retell/call-confirmed
0.80 structured dashboard/API
0.60 unstructured dashboard
0.35 historical/federal baseline
0.00 unknown
```

### Example UI

```text
Capacity: Accepting transfers
Source: State dashboard
Observed: 18 min ago
Confidence: Medium-high
```

If unknown:

```text
Capacity: Unknown
Action: Call transfer center to confirm
```

---

## 6. Map Requirements

The dashboard map should support these layers.

| Layer | Required |
|---|---:|
| Patient location pin | Yes |
| ABA-verified burn centers | Yes |
| Pediatric-capable burn centers | Yes, when pediatric case |
| Trauma centers / stabilization facilities | Preferred |
| Ground route line | Yes |
| Air route sensitivity line | Yes, when air scenario selected |
| Capacity status marker | Yes |
| API/dashboard/call availability marker | Yes |
| Air launch / landing infrastructure | Yes, for air scenario |
| Incident-side nearest landing site | Yes, for air scenario |
| Stabilization-center landing site | If transfer-aware route is used |
| Destination-side helipad / landing site | Yes, for air scenario |

### Visual Encoding

Recommended marker badges:

```text
ABA
PEDS
TRAUMA
API
DASH
CALL
UNKNOWN
```

Recommended route styling:

| Route Type | Style |
|---|---|
| Ground | Solid line |
| Air sensitivity | Dashed line |
| Transfer-aware route | Multi-segment line |
| Unavailable / gated route | Faded dashed line |

---

## 7. Data Contract

The frontend should receive a presentation-ready payload. The React client should not compute the medical logic or ranking logic.

```ts
export type ReferralDashboardCase = {
  case_id: string;

  patient: {
    age_years: number;
    tbsa_percent: number;
    mechanism:
      | "flame"
      | "scald"
      | "chemical"
      | "electrical"
      | "inhalation"
      | "combination";
    inhalation_suspected: boolean;
    comorbidity_flags: string[];
    patient_zip5?: string;
    patient_coords?: {
      lat: number;
      lng: number;
    };
  };

  aba: {
    recommendation_level:
      | "consult"
      | "immediate_consult_transfer_consideration";
    triggered_criteria: {
      id: string;
      label: string;
      matched: boolean;
      matched_reason: string;
      severity: "info" | "warning" | "critical";
    }[];
    summary_text: string;
  };

  transport_scenarios: {
    ground_only: {
      best_center_id: string;
      ground_minutes: number;
      ground_miles: number;
      source: "osrm" | "valhalla" | "google" | "haversine";
    };

    ground_plus_air?: {
      best_center_id: string;
      total_air_minutes: number;
      dispatch_minutes: number;
      ground_to_launch_minutes: number;
      flight_minutes: number;
      landing_to_facility_minutes: number;
      handoff_minutes: number;
      time_saved_minutes: number;
      feasible: boolean;
      recommended: boolean;
      infeasible_reason?:
        | "weather"
        | "coverage"
        | "landing_infrastructure"
        | "overhead_not_worth_it"
        | "capacity_unknown"
        | "receiving_center_not_eligible";

      landing_feasibility: {
        incident_landing_feasible: boolean;
        incident_nearest_landing_site_id?: string;
        incident_nearest_landing_site_type?: "faa_heliport" | "faa_airport" | "hospital_helipad" | "modeled";
        incident_nearest_landing_site_distance_miles?: number;

        stabilization_landing_feasible?: boolean;
        stabilization_landing_site_id?: string;
        stabilization_landing_site_type?: "faa_heliport" | "faa_airport" | "hospital_helipad" | "modeled";

        destination_landing_feasible: boolean;
        destination_landing_site_id?: string;
        destination_landing_site_type?: "faa_heliport" | "faa_airport" | "hospital_helipad" | "modeled";
        destination_landing_site_distance_miles?: number;

        landing_feasibility_confidence: "high" | "medium" | "low" | "unknown";
        landing_feasibility_reason: string;
      };
    };
  };

  ranked_centers: {
    rank: number;
    hospital_id: string;
    name: string;
    state: string;
    lat: number;
    lng: number;

    capabilities: {
      aba_verified: boolean;
      pediatric_capable: boolean;
      adult_burn: boolean;
      burn_icu_capable?: boolean;
      inhalation_capable?: boolean;
      trauma_level?: "I" | "II" | "III" | "IV" | null;
    };

    transport: {
      ground_minutes: number;
      ground_miles: number;
      air_minutes?: number;
      air_miles?: number;
      time_saved_minutes?: number;
      recommended_mode: "ground" | "air" | "either" | "call_to_confirm";
      air_gated_by?: "weather" | "coverage" | "landing_infrastructure" | "overhead_not_worth_it" | null;
    };

    capacity_signal?: {
      status: "accepting" | "limited" | "diversion" | "unknown";
      confidence: number;
      source: "api" | "dashboard" | "retell_call" | "cache" | "unknown";
      observed_at?: string;
      expires_at?: string;
    };

    scoring: {
      total_score: number;
      capability_score: number;
      proximity_score: number;
      capacity_score: number;
      verification_score: number;
      mode_score: number;
    };

    rationale: string;
  }[];

  map_layers: {
    patient_point: {
      lat: number;
      lng: number;
    };

    hospital_points: {
      hospital_id: string;
      lat: number;
      lng: number;
      label: string;
      rank?: number;
      status: "recommended" | "backup" | "fallback" | "not_recommended";
    }[];

    routes: {
      hospital_id: string;
      mode: "ground" | "air";
      geometry?: GeoJSON.LineString;
      duration_minutes: number;
      visible_by_default: boolean;
    }[];
  };

  limitations: string[];
};
```

---

## 8. Ranking Display Requirement

The dashboard should not only show the final rank. It must show why.

### Recommended Score Components

```text
Total score =
  0.35 capability score
+ 0.25 proximity score
+ 0.20 capacity score
+ 0.10 verification score
+ 0.10 mode score
```

### Component Labels

| Component | UI Label |
|---|---|
| capability_score | Specialty match |
| proximity_score | Transport burden |
| capacity_score | Capacity confidence |
| verification_score | ABA / verification strength |
| mode_score | Ground vs air suitability |

### Required UI

Each ranked center should include a collapsible “Why this rank?” section.

Example:

```text
Why this center is ranked #1:
- Full ABA burn capability match
- Fastest feasible transport time
- Modeled air transport saves 24 minutes
- Fresh dashboard capacity signal
- ABA verification confirmed
```

If downgraded:

```text
Why this center was downgraded:
- Capacity unknown
- Ground time is longer than alternatives
- Air scenario not recommended because it saves only 9 minutes after dispatch overhead
```

---

## 9. Methodology Page Requirements

The methodology page should include:

1. ABA criteria source and version
2. NIRD hospital registry explanation
3. Difference between structural capacity and live capacity
4. Ground routing source
5. Air sensitivity assumptions
6. Capacity signal cascade
7. Limitations and disclaimers
8. Last updated timestamp

### Required Methodology Copy

```text
Ground-only baseline represents estimated road-network travel time from the patient location to candidate centers.

Ground-plus-air sensitivity represents a modeled accessibility scenario using public aviation / heliport infrastructure and explicit assumptions for dispatch, launch, cruise, landing, and handoff. It is not a guarantee of helicopter dispatch or availability.

Capacity signals are confidence-scored by source. If no reliable digital signal exists, the dashboard marks the center as “call to confirm.”
```

---

## 10. Implementation Tasks

### Backend

- [ ] Encode ABA criteria into a structured criteria pack.
- [ ] Return triggered criteria with matched reasons.
- [ ] Compute ground-only transport time for each candidate center.
- [ ] Compute ground-plus-air sensitivity using dispatch, ground-to-launch, flight, landing-to-facility, and handoff.
- [ ] Evaluate helicopter landing feasibility at incident-side, stabilization-center-side, and destination-side points using FAA helipad / airport data.
- [ ] Add air recommendation gate, including landing-infrastructure feasibility.
- [ ] Attach capacity signal source and confidence.
- [ ] Return ranked centers with score breakdown.
- [ ] Return map-ready hospital points and route geometry.
- [ ] Add limitation strings to API response.

### Frontend

- [ ] Add Case Summary Card.
- [ ] Add ABA Referral Trigger Card.
- [ ] Add Ranked Receiving Centers Panel.
- [ ] Add Ground vs Ground+Air scenario toggle.
- [ ] Add transport breakdown visualization.
- [ ] Add helicopter landing feasibility badges and map markers.
- [ ] Add capacity source/confidence badges.
- [ ] Add “Why this rank?” accordion.
- [ ] Add map layers for ground and air routes.
- [ ] Add air-scenario limitation note.
- [ ] Add methodology link next to transport and ABA sections.

### Data / Export

- [ ] Publish air-scenario delta assets.
- [ ] Export ground-only and ground-plus-air scenario metadata.
- [ ] Export FAA helipad / airport landing-feasibility metadata for incident, stabilization, and destination points.
- [ ] Add capacity-source availability fields.
- [ ] Add frontend-ready manifest fields for transport scenario views.
- [ ] Validate that all dashboard cards can load from one API payload.

---

## 11. Demo Requirements

The demo should be able to show at least three cases:

### Case 1: Rural Severe Adult Burn

Example:

```text
Location: Montana
Age: 42
TBSA: 22%
Mechanism: Flame
Inhalation suspected: Yes
Comorbidities: Diabetes
```

Expected dashboard behavior:

- ABA referral triggered
- Long ground route
- Air sensitivity likely meaningful
- Capacity may be unknown or dashboard/call-confirmed
- Clear recommendation with backup center

### Case 2: Pediatric Scald Burn

Example:

```text
Location: Mississippi
Age: 3
TBSA: 15%
Mechanism: Scald
Inhalation suspected: No
```

Expected dashboard behavior:

- Pediatric ABA criterion triggered
- Pediatric-capable center prioritized
- Adult-only burn centers downgraded
- Map should highlight pediatric access gap

### Case 3: Chemical Burn

Example:

```text
Location: Maine
Age: 35
TBSA: 8%
Mechanism: Chemical
```

Expected dashboard behavior:

- Chemical injury triggers ABA consultation / transfer consideration
- TBSA may be below 10%, but mechanism still matters
- Dashboard should explain that chemical mechanism triggered escalation

---

## 12. Non-Negotiable UX Rules

1. Do not show a black-box recommendation.
2. Do not imply live helicopter availability from modeled air sensitivity.
3. Do not imply structural bed count equals current open beds.
4. Do not hide ABA criteria; show exactly which criteria triggered.
5. Do not show “available” capacity without source and confidence.
6. Do not require the user to open methodology to understand the recommendation.
7. Do not use exact address or identifiable patient information.
8. Do not rank with an LLM-only black box; ranking must be deterministic and explainable.

---

## 13. Final Dashboard Concept

The final dashboard should combine:

```text
National burn-care equity map
+ case-level ABA referral logic
+ ranked receiving centers
+ ground-only routing
+ conditional air sensitivity
+ capacity-source transparency
+ clear clinical rationale
```

This creates a stronger product because judges can see both:

1. the public-health / access inequity story, and
2. the emergency physician referral workflow.

The dashboard should feel like a polished health-tech decision-support platform, not a generic hospital map.
---

## 14. Optional Advanced Operational Features

These features are optional for the hackathon demo, but they strengthen the realism of the air and ground transport layer. They should be implemented as **decision-support signals**, not dispatch authority.

The dashboard must clearly distinguish between:

```text
Modeled feasibility
vs.
Operational clearance / EMS dispatch approval / pilot acceptance
```

The system should never imply that it can authorize a helicopter mission, file an official flight plan, bypass EMS dispatch, or replace the judgment of the pilot, flight-following team, transfer center, or treating physician.

---

## 14.1 METAR / TAF Weather Check for Air Transport

### Purpose

Before marking air transport as feasible, the system should check aviation weather near the incident-side landing area, local stabilization center, launch point, and destination-side landing area.

Weather should be treated as an **air feasibility gate** and a **confidence signal**, not as a final flight-release decision.

### Required Weather Inputs

For each air scenario, check the nearest reporting airport or weather source for:

| Location | Required Weather Check |
|---|---|
| Incident-side landing site | Nearest METAR and, if available, TAF |
| Local stabilization center / launch point | Nearest METAR and, if available, TAF |
| Destination burn center / receiving helipad | Nearest METAR and, if available, TAF |
| Alternate landing site | Optional but useful |

### Required Weather Fields

| Field | Required | Notes |
|---|---:|---|
| `nearest_weather_station_icao` | Yes | ICAO identifier of nearest METAR / TAF source |
| `station_distance_miles` | Yes | Distance from landing site to reporting station |
| `raw_metar` | Yes | Store raw observation for audit / display |
| `raw_taf` | Optional | Useful for expected conditions during the transport window |
| `flight_category` | Yes | VFR / MVFR / IFR / LIFR |
| `ceiling_ft` | Preferred | If parsed from METAR |
| `visibility_sm` | Preferred | If parsed from METAR |
| `wind_speed_kt` | Preferred | Surface wind impact |
| `wind_gust_kt` | Preferred | Gust risk flag |
| `observed_at` | Yes | Must detect stale weather |
| `weather_confidence` | Yes | High / medium / low / stale |

### Flight Category Display

The dashboard should show plain-language weather status.

Example:

```text
Weather near destination helipad: MVFR
Nearest reporting station: KMSP, 7.4 mi away
Observed: 12 min ago
```

Recommended display categories:

| Category | UI Meaning |
|---|---|
| `VFR` | Air scenario weather appears favorable |
| `MVFR` | Marginal; air may still be possible, but operator confirmation required |
| `IFR` | Air not recommended in demo model unless the operator confirms IFR-capable mission |
| `LIFR` | Air scenario blocked in model |
| `STALE` | Weather too old; do not recommend air |
| `UNKNOWN` | No usable weather station; downgrade confidence |

### Recommended Weather Gate

```text
weather_air_feasible =
  all critical segments have non-stale weather
  AND flight_category IN {VFR, MVFR}
```

For a conservative demo mode:

```text
VFR = feasible
MVFR = feasible with caution
IFR/LIFR = not feasible in model
```

### LLM Use

A deterministic parser should classify METAR/TAF first. An LLM should not be the only source of flight-category classification.

Acceptable LLM use:

- Convert raw METAR/TAF into a plain-language explanation.
- Summarize why air was downgraded.
- Identify inconsistencies or missing weather fields.
- Produce a clinician-friendly explanation such as: “Air is not recommended in the model because the nearest station is reporting IFR conditions.”

Potential model source:

```text
Featherless.ai open-source model
```

Recommended use pattern:

```text
Deterministic METAR parser → flight category + fields
LLM → plain-language explanation only
```

Example dashboard copy:

```text
Air weather check: Marginal VFR at nearest station. The model keeps air as possible but flags operator confirmation required.
```

---

## 14.2 TFR Screening

### Purpose

The system should optionally screen for **Temporary Flight Restrictions (TFRs)** near the proposed air route, incident area, stabilization center, and receiving destination.

TFR screening is especially important because a modeled air route may be physically possible but operationally restricted due to wildfire, security, disaster response, stadium events, VIP movement, or other restrictions.

### Required TFR Checks

| Area | Required Check |
|---|---|
| Incident area | Is the incident location inside or near an active TFR? |
| Launch / pickup area | Is the launch or landing point inside or near a TFR? |
| Enroute corridor | Does the modeled air path cross an active TFR polygon? |
| Destination area | Is the receiving helipad / airport near an active TFR? |

### Required TFR Fields

| Field | Required | Notes |
|---|---:|---|
| `tfr_checked` | Yes | Boolean |
| `active_tfr_near_route` | Yes | Boolean |
| `tfr_intersection_type` | If applicable | Incident / launch / enroute / destination |
| `tfr_name` | If available | Public TFR title |
| `tfr_effective_start` | If available | Start time |
| `tfr_effective_end` | If available | End time |
| `tfr_distance_miles` | If near but not intersecting | Useful warning |
| `tfr_source_url` | If available | Audit / transparency |

### UI States

| State | Meaning |
|---|---|
| `no_tfr_detected` | No active TFR intersects modeled route |
| `tfr_nearby_caution` | TFR is nearby but not intersecting route |
| `tfr_intersects_route` | Modeled route crosses an active TFR; air scenario should be downgraded |
| `tfr_unknown` | TFR data unavailable; do not claim clearance |

### Dashboard Copy

```text
TFR check: No active TFR detected along modeled route.
```

or:

```text
TFR check: Active TFR intersects the modeled route. Air transport requires operator / ATC review and is not recommended by the model.
```

### Caveat

```text
TFR screening is informational only. It does not constitute FAA clearance, ATC authorization, or pilot release. The aviation operator must verify current restrictions before flight.
```

---

## 14.3 NOTAM / Helipad Status Screening

### Purpose

If a destination hospital has a helipad or nearby FAA heliport, the system should optionally check whether that site has relevant NOTAMs or status limitations.

This is especially useful for:

- Closed helipads
- Lighting outages
- Construction
- Obstructions
- Approach limitations
- Airport / heliport closures

### Required Fields

| Field | Required | Notes |
|---|---:|---|
| `notam_checked` | Yes | Boolean |
| `active_notam_count` | Yes | Number of relevant NOTAMs |
| `notam_summary` | If available | Plain-language summary |
| `helipad_status` | If available | Open / closed / unknown |
| `helipad_status_source` | If available | FAA / hospital / cached / unknown |

### UI Example

```text
Destination helipad: FAA heliport record found
NOTAMs: 1 active caution — lighting outage reported
Status: Verify before dispatch
```

### Gate Behavior

A critical NOTAM should not automatically make the system declare “impossible,” but it should downgrade air feasibility to:

```text
air_operator_verification_required
```

---

## 14.4 Route Brief / Flight-Plan-Like Output

### Purpose

The system may generate a **flight-route brief** to help compare modeled air transport against ground transport.

This should not be represented as an official FAA flight plan or submitted flight plan. It is a decision-support briefing for the ED / transfer coordinator / EMS operator.

### Recommended Name

Use:

```text
Air Transport Route Brief
```

Avoid:

```text
Filed flight plan
Official flight plan
Dispatch release
```

### Required Route Brief Fields

| Field | Required | Notes |
|---|---:|---|
| Origin / incident point | Yes | De-identified approximate location |
| Pickup / launch site | Yes | FAA heliport / airport / modeled landing site |
| Destination landing site | Yes | Hospital helipad / nearby FAA site |
| Receiving hospital | Yes | Burn center / trauma center |
| Great-circle distance | Yes | For air segment |
| Modeled flight time | Yes | Based on assumed cruise speed |
| Dispatch / spin-up time | Yes | Assumption shown |
| Handoff time | Yes | Assumption shown |
| Total modeled air time | Yes | Compared against ground |
| Time saved vs ground | Yes | Core decision value |
| Weather summary | Preferred | METAR/TAF summary |
| TFR status | Preferred | No TFR / caution / intersects route |
| NOTAM / helipad status | Optional | If available |
| Required confirmation items | Yes | Operator, weather, helipad, receiving center, capacity |

### Dashboard Output Example

```text
Air Transport Route Brief

Incident ZIP centroid: 59101
Pickup landing site: FAA heliport H92, 6.2 mi from incident
Destination landing site: hospital helipad / nearest FAA heliport, 1.4 mi
Modeled flight segment: 38 mi / 18 min
Total modeled air time: 34 min
Ground time: 58 min
Estimated time saved: 24 min

Required confirmations:
- Air medical operator acceptance
- Current weather / ceiling / visibility
- TFR / NOTAM review
- Receiving center acceptance
- Bed / specialist availability
```

### Decision Logic

The route brief should explicitly answer:

```text
Does the air route reduce time after dispatch, launch, landing, and handoff overhead?
```

If time saved is small, the dashboard should say:

```text
Air not recommended by the model because dispatch and handoff overhead eliminate the time advantage.
```

---

## 14.5 Current Ground Route Conditions

### Purpose

Ground transport should optionally account for current route conditions, not just static road-network travel time.

This is important for:

- Winter storms
- Flooding
- Wildfires
- Road closures
- Major crashes
- Construction
- Rural roads with long detours
- Urban congestion

### Potential Data Sources

| Source Type | Use |
|---|---|
| State DOT / 511 feeds | Road closures, incidents, construction, winter driving conditions |
| Google / Mapbox traffic fallback | Current travel time where available |
| Weather overlays | Snow, ice, flood, severe weather risk |
| Emergency alerts | Wildfire, evacuation, road closures |
| OSRM / Valhalla static route | Baseline route when live conditions unavailable |

### Required Fields

| Field | Required | Notes |
|---|---:|---|
| `ground_route_source` | Yes | OSRM / Valhalla / Google / DOT / fallback |
| `ground_minutes_static` | Yes | Baseline road-network time |
| `ground_minutes_live` | Optional | If traffic/condition source is available |
| `route_condition_status` | Preferred | Normal / caution / severe / unknown |
| `route_condition_reasons` | Preferred | Snow, closure, crash, construction, congestion |
| `detour_detected` | Optional | Boolean |
| `confidence` | Yes | High / medium / low |

### UI Example

```text
Ground route: 2 hr 42 min baseline
Current condition: Winter driving caution on primary route
Live adjusted estimate: 3 hr 15 min
Confidence: Medium
```

### Ground Route Gating

If severe road conditions are detected, the dashboard should not automatically switch to air. It should show:

```text
Ground route degraded. Consider air scenario if weather, TFR, landing infrastructure, and receiving-center confirmation allow.
```

---

## 14.6 Alternate Destination and Diversion Logic

### Purpose

The system should optionally recommend backup destinations when the primary center has capacity uncertainty, air infeasibility, or route disruption.

### Required Display

Each backup should explain why it is a backup:

```text
Backup #1: ABA verified, longer ground route, capacity unknown.
Backup #2: Level I trauma stabilization center, closer, not definitive burn care — call burn center for consultation.
```

### Optional Decision Factors

- Primary center on diversion
- Capacity unknown
- TFR blocks air route to primary center
- Severe ground route disruption
- Pediatric capability mismatch
- Weather blocks destination helipad
- Destination helipad status unknown

---

## 14.7 Landing Zone Safety Checklist

### Purpose

For incident-side pickup, the dashboard may show a non-authoritative landing-zone checklist for ED / EMS coordination.

This should be presented only as a reminder checklist, not operational instruction.

### Checklist Items

```text
Landing zone confirmation needed:
- Scene safety
- Fire / law enforcement coordination
- Clear approach and departure path
- Obstruction check
- Lighting / marking if night
- Patient packaging and handoff readiness
- Operator approval
```

### UI Caveat

```text
Landing-zone suitability must be determined by EMS, the aviation operator, and the pilot in command. BurnRoute does not authorize landing-zone use.
```

---

## 14.8 Confidence and Explainability Overlay

### Purpose

Because many optional signals are uncertain, the dashboard should produce an overall transport confidence label.

### Recommended Confidence Model

```text
Transport confidence =
  route-data confidence
+ weather confidence
+ landing-infrastructure confidence
+ TFR/NOTAM confidence
+ capacity confidence
```

### Display Labels

| Label | Meaning |
|---|---|
| High | Strong data for route, weather, landing, and capacity |
| Medium | Some assumptions or stale/indirect data |
| Low | Major unknowns; call/verify before action |
| Unknown | Insufficient data |

### UI Example

```text
Transport confidence: Medium

Why:
✓ Ground route computed from Valhalla
✓ Destination weather recent MVFR
✓ Destination helipad found in FAA data
⚠ Incident-side landing site is modeled, not confirmed
⚠ Capacity signal is cached, 42 min old
```

---

## 14.9 Optional Data Contract Additions

Add the following optional fields to the frontend payload when advanced operations mode is enabled.

```ts
export type AdvancedTransportSignals = {
  weather?: {
    incident?: AviationWeatherSignal;
    stabilization?: AviationWeatherSignal;
    destination?: AviationWeatherSignal;
  };

  tfr?: {
    checked: boolean;
    active_tfr_near_route: boolean;
    state:
      | "no_tfr_detected"
      | "tfr_nearby_caution"
      | "tfr_intersects_route"
      | "tfr_unknown";
    affected_segments?: ("incident" | "launch" | "enroute" | "destination")[];
    summary_text: string;
  };

  notam?: {
    checked: boolean;
    active_notam_count: number;
    critical_notam_present: boolean;
    summary_text: string;
  };

  ground_conditions?: {
    static_ground_minutes: number;
    live_ground_minutes?: number;
    route_condition_status: "normal" | "caution" | "severe" | "unknown";
    route_condition_reasons: string[];
    confidence: "high" | "medium" | "low" | "unknown";
  };

  route_brief?: {
    brief_type: "air_transport_route_brief";
    total_modeled_air_minutes: number;
    ground_minutes_comparison: number;
    time_saved_minutes: number;
    required_confirmations: string[];
    summary_text: string;
  };

  overall_transport_confidence: "high" | "medium" | "low" | "unknown";
};

export type AviationWeatherSignal = {
  nearest_weather_station_icao: string;
  station_distance_miles: number;
  raw_metar?: string;
  raw_taf?: string;
  flight_category: "VFR" | "MVFR" | "IFR" | "LIFR" | "STALE" | "UNKNOWN";
  ceiling_ft?: number;
  visibility_sm?: number;
  wind_speed_kt?: number;
  wind_gust_kt?: number;
  observed_at?: string;
  confidence: "high" | "medium" | "low" | "stale" | "unknown";
  plain_language_summary: string;
};
```

---

## 14.10 Optional Implementation Priority

Recommended order if time allows:

1. **METAR flight-category check** — highest demo value and relatively easy.
2. **TFR screening** — strong realism signal for air transport.
3. **Landing feasibility from FAA helipad / airport data** — already aligned with the Heatmap repo.
4. **Ground route condition warnings** — useful for rural / winter-state demos.
5. **Route brief generation** — excellent presentation artifact, but must be clearly non-official.
6. **NOTAM / helipad status** — valuable but may be harder to integrate reliably.
7. **Landing-zone checklist** — easy UI value, low backend complexity.

For the 24-hour hackathon demo, the strongest optional bundle is:

```text
METAR category
+ TFR check
+ FAA landing feasibility
+ route brief
+ live/stale confidence label
```

This gives the demo a realistic aviation-operations layer without overclaiming dispatch authority.
---

## 15. Air EMS Dispatch Acceptance and Safety-First Final Authority

Air transport must never be treated as automatically approved by the dashboard. The dashboard may recommend that air transport should be considered, but the **final operational call for any air scenario must come from Air EMS dispatch / the air medical operator**, with pilot-in-command and operator safety decision-making preserved.

The system should support the workflow where a physician, transfer center, ground EMS crew, or local stabilization center can request or trigger an air EMS dispatch review, but **Air EMS must accept the mission before the dashboard can label air as operationally approved**.

If Air EMS does not accept the flight, cannot be reached, weather / TFR / landing-zone / crew / aircraft constraints block the mission, or ground EMS elects not to proceed with air after checking with Air EMS dispatch, the system must fall back to ground transport.

### Safety Principle

```text
Flight safety is the priority. BurnRoute can recommend air review, but Air EMS dispatch / operator acceptance is required before air transport is considered approved. If not approved, use ground transport or the safest available alternative.
```

### Decision Authority Model

| Party | Role |
|---|---|
| Treating physician / ED | Initiates transfer decision and may request air consideration |
| Ground EMS | May request / coordinate Air EMS review; may continue ground transport if air is not accepted or not safe |
| Local stabilization center | May request Air EMS dispatch review during transfer-aware routing |
| Transfer center | May coordinate receiving facility acceptance and transport mode discussion |
| Air EMS dispatch / operator | Must accept or decline the air mission operationally |
| Pilot in command / flight crew | Retains final flight safety authority |
| BurnRoute dashboard | Decision-support recommendation only; not dispatch authority |

### Air Scenario Final States

The dashboard should separate **modeled air feasibility** from **operational air acceptance**.

| State | Meaning | Dashboard Behavior |
|---|---|---|
| `air_model_recommended_pending_dispatch` | Model suggests air may save meaningful time, but Air EMS has not accepted | Show “Air review recommended — dispatch approval required” |
| `air_dispatch_requested` | A request / handoff to Air EMS dispatch has been initiated | Show pending status and required confirmation items |
| `air_dispatch_accepted` | Air EMS dispatch / operator accepted the mission | Show air as operationally accepted, still with safety caveats |
| `air_dispatch_declined` | Air EMS declined due to weather, safety, resource, TFR, landing-zone, or other reason | Fall back to ground transport |
| `air_dispatch_unavailable` | Air EMS could not be reached or no asset available | Fall back to ground transport |
| `air_overridden_by_ground_ems` | Ground EMS, after coordination or local judgment, continues ground transport | Show ground as selected mode and preserve rationale |
| `ground_default_safety_fallback` | Air is not approved, not safe, or not worth the operational complexity | Ground route becomes primary |

### Required Dashboard Display

When the model recommends air review, the dashboard should not say:

```text
Air transport approved
```

unless Air EMS dispatch / operator acceptance is recorded.

Instead, before acceptance, it should say:

```text
Air review recommended — Air EMS dispatch approval required.
```

Example display:

```text
Recommended transport mode: Air review recommended
Status: Pending Air EMS dispatch acceptance
Reason: Modeled air route saves 42 minutes after dispatch and handoff overhead.
Required before flight: Air EMS acceptance, pilot/crew safety approval, weather/TFR/NOTAM review, landing-zone confirmation, receiving-center acceptance.
Fallback: Ground transport if air is declined or unavailable.
```

If declined:

```text
Air EMS dispatch: Declined / unavailable
Reason: Weather below operator minimums
Selected mode: Ground transport
```

If overridden by ground EMS:

```text
Ground EMS selected ground transport after Air EMS coordination.
Reason: Air asset unavailable / scene landing not approved / time savings insufficient.
```

### Required Data Fields

Add an operational acceptance layer to the transport payload.

```ts
export type AirDispatchAcceptance = {
  air_model_recommendation:
    | "not_considered"
    | "not_recommended"
    | "review_recommended";

  dispatch_status:
    | "not_requested"
    | "requested"
    | "accepted"
    | "declined"
    | "unavailable"
    | "cancelled"
    | "overridden_by_ground_ems";

  requested_by?:
    | "physician"
    | "ground_ems"
    | "local_stabilization_center"
    | "transfer_center"
    | "system_recommendation";

  dispatch_contact_method?:
    | "phone"
    | "api"
    | "radio"
    | "transfer_center"
    | "manual";

  air_ems_agency_id?: string;
  air_ems_agency_name?: string;

  accepted_by_air_ems: boolean;
  acceptance_timestamp?: string;
  declined_reason?:
    | "weather"
    | "tfr"
    | "notam_or_helipad_status"
    | "landing_zone_not_approved"
    | "aircraft_unavailable"
    | "crew_unavailable"
    | "operator_safety_decline"
    | "receiving_center_not_accepting"
    | "time_savings_insufficient"
    | "other";

  ground_ems_override?: {
    overridden: boolean;
    reason?: string;
    documented_by?: string;
    timestamp?: string;
  };

  final_transport_mode:
    | "ground"
    | "air"
    | "either_pending_confirmation"
    | "unknown_call_to_confirm";

  final_transport_rationale: string;
};
```

### Ranking and Recommendation Logic

The ranker may score air as beneficial only at the **recommendation** stage. It must not convert air into the final selected mode until dispatch acceptance is known.

Recommended logic:

```text
if air_model_feasible AND air_saves_meaningful_time:
    recommended_action = "Request Air EMS dispatch review"
else:
    recommended_action = "Proceed ground unless clinical team requests otherwise"

if air_dispatch_accepted:
    final_mode = "air"
elif air_dispatch_declined OR unavailable OR overridden_by_ground_ems:
    final_mode = "ground"
else:
    final_mode = "either_pending_confirmation"
```

### Required UI Language

Use this language in the dashboard:

```text
Air recommendation means “request Air EMS review,” not “air transport is approved.” Air EMS dispatch / operator acceptance and pilot safety authority determine whether the flight can proceed. If air is declined, unavailable, or unsafe, ground transport remains the fallback.
```

### Integration Pathways

The system should support multiple levels of integration maturity.

| Level | Integration Type | Description |
|---:|---|---|
| 0 | Manual workflow | Dashboard shows “Call Air EMS dispatch” and logs status manually |
| 1 | Click-to-call / transfer-center handoff | Dashboard provides dispatch contact and call script |
| 2 | Structured dispatch request | Sends case summary to local Air EMS dispatch or transfer center if an API / secure channel exists |
| 3 | Dispatch status callback | Air EMS dispatch can return accepted / declined / unavailable status |
| 4 | Full regional integration | Local EMS / Air EMS / transfer center systems exchange status in near real time |

For the hackathon demo, Level 0 or Level 1 is acceptable. For production, Level 2+ should be pursued only through formal local EMS / Air EMS / transfer-center agreements.

### Ground EMS Override / Backstop Requirement

Ground EMS must be able to override or continue ground transport when:

- Air EMS dispatch declines or cannot be reached
- Ground EMS determines that waiting for air would increase risk
- Scene landing-zone approval is not available
- Patient condition requires immediate departure
- Air time savings are not meaningful after overhead
- Weather / TFR / NOTAM / aircraft availability creates unacceptable uncertainty

Dashboard behavior:

```text
Ground EMS override recorded → final transport mode becomes ground → air scenario remains visible only as a declined / not selected alternative.
```

### Audit Requirement

Every air-dispatch-related status change should be audit-logged.

Required audit events:

| Event | Trigger |
|---|---|
| `air.review_recommended` | Model recommends Air EMS review |
| `air.dispatch_requested` | User or system initiates dispatch review |
| `air.dispatch_accepted` | Air EMS accepts |
| `air.dispatch_declined` | Air EMS declines |
| `air.dispatch_unavailable` | No asset / no response |
| `air.ground_ems_override` | Ground EMS selects ground despite air consideration |
| `transport.final_mode_selected` | Final mode recorded |

### Safety Caveat

The dashboard must show this caveat anywhere air acceptance is discussed:

```text
Air EMS dispatch acceptance and pilot/operator safety authority are required before any air transport proceeds. BurnRoute does not dispatch aircraft, approve flights, assess final landing-zone safety, or replace EMS / aviation operator protocols.
```

### Implementation Priority

For the hackathon demo, implement the following minimum version:

- Show “Air review recommended” instead of “Air approved.”
- Add a manual dispatch status selector: pending / accepted / declined / unavailable.
- If accepted, display air as selected mode.
- If declined or unavailable, automatically fall back to ground.
- Show required confirmations and safety caveat.

Recommended demo selector:

```text
Air EMS dispatch status:
[ Not requested ] [ Requested ] [ Accepted ] [ Declined ] [ Unavailable ] [ Ground EMS override ]
```

This makes the product more clinically and operationally credible because it respects the real chain of authority and prioritizes flight safety.
---

## 16. EMS Dispatch Profile

BurnRoute should support a dedicated **EMS Dispatch Profile** for deployments used by EMS personnel, ground EMS dispatch, transfer centers, or Air EMS coordination teams.

This profile should use the same underlying routing, ABA criteria, transport, weather, landing-feasibility, and capacity logic, but the UI and workflow should be optimized for operational coordination rather than physician-facing clinical explanation alone.

The EMS profile is not a replacement for local EMS protocols, dispatch authority, aviation operator approval, medical direction, or pilot-in-command safety authority. It is a coordination and decision-support interface.

---

## 16.1 Profile Types

The product should support multiple user profiles with different views and actions.

| Profile | Primary User | Main Purpose |
|---|---|---|
| Physician / ED Profile | Emergency physician, burn clinician, transfer center clinician | Determine whether ABA referral criteria are met and which center to call first |
| Ground EMS Profile | EMS crew, ambulance dispatch, medical direction | Compare ground vs air options, coordinate transfer, document mode decision |
| Air EMS Dispatch Profile | Air medical communications center / operator | Review mission request, weather, TFR/NOTAM, landing feasibility, and accept/decline status |
| Transfer Center Profile | Hospital transfer coordinator / regional transfer hub | Coordinate receiving-center acceptance, capacity, callback, transport mode |
| Public Health / Planner Profile | State trauma office, policy stakeholder | Analyze structural access, capacity gaps, and regional equity |

For the hackathon demo, the minimum viable profile split is:

```text
Physician / ED Profile
EMS Dispatch Profile
Public Health / Equity Profile
```

---

## 16.2 EMS Dispatch Profile Purpose

The EMS Dispatch Profile should answer:

```text
What is the safest and fastest transport pathway available for this burn patient, and has air dispatch accepted the mission?
```

This profile should prioritize:

- Transport mode coordination
- Ground vs air comparison
- Air EMS dispatch acceptance status
- Weather / METAR / TAF interpretation
- TFR / NOTAM / helipad status flags
- Landing feasibility
- Ground route conditions
- Receiving-center acceptance and capacity status
- Audit trail of transport decision-making
- Safety-first fallback to ground transport

---

## 16.3 EMS Dispatch Dashboard Layout

The EMS profile should have a different dashboard layout than the physician profile.

### Recommended Layout

```text
Top bar: Case ID, urgency, current status, final mode
Left panel: Case + ABA trigger summary
Center panel: Map with ground / air / landing-site layers
Right panel: Dispatch status and required confirmations
Bottom panel: Timeline / audit log
```

### Required Panels

| Panel | Required Content |
|---|---|
| Case Snapshot | Age, TBSA, mechanism, inhalation, comorbidities, pickup / stabilization location |
| ABA Trigger Summary | Short version only; EMS does not need long clinical explanation by default |
| Ground Route Card | Ground time, current route conditions, route confidence, receiving center |
| Air Review Card | Modeled air time, time saved, weather, landing feasibility, TFR/NOTAM, dispatch status |
| Dispatch Acceptance Card | Requested / accepted / declined / unavailable / ground EMS override |
| Required Confirmations | Air EMS acceptance, receiving center acceptance, landing-zone confirmation, weather/TFR/NOTAM review |
| Final Mode Decision | Ground / air / pending confirmation / call to confirm |
| Timeline | Every major action and status change |

---

## 16.4 EMS Dispatch Workflow

### Basic Workflow

```text
1. ED submits burn case or EMS creates case
2. System applies ABA criteria and ranks receiving centers
3. System compares ground vs modeled air scenario
4. If air may save meaningful time, dashboard recommends “Request Air EMS review”
5. EMS dispatcher or ground EMS triggers Air EMS dispatch review
6. Air EMS dispatch accepts / declines / unavailable
7. If accepted, final mode can become air
8. If declined / unavailable / unsafe, final mode becomes ground
9. Timeline and rationale are audit-logged
```

### State Machine

```text
case_created
→ referral_criteria_applied
→ candidate_centers_ranked
→ transport_options_computed
→ air_review_recommended OR ground_recommended
→ air_dispatch_requested
→ air_dispatch_accepted OR air_dispatch_declined OR air_dispatch_unavailable OR ground_ems_override
→ final_transport_mode_selected
```

### Important Rule

```text
Air modeled feasible ≠ Air dispatch accepted.
```

The EMS profile must visually separate these two states.

---

## 16.5 EMS Dispatch Actions

The EMS profile should allow authorized EMS personnel to perform or record the following actions.

| Action | Description |
|---|---|
| Request Air EMS review | Marks air review as requested and optionally calls / sends request to Air EMS dispatch |
| Record Air EMS accepted | Records that Air EMS dispatch/operator accepted the mission |
| Record Air EMS declined | Records decline and reason |
| Record Air EMS unavailable | Records no aircraft / crew / agency available |
| Record ground EMS override | Records ground EMS decision to continue ground despite air consideration |
| Mark receiving center accepted | Records receiving center acceptance if known |
| Mark capacity unknown | Keeps recommendation but requires call confirmation |
| Select final transport mode | Ground / air / pending / unknown |
| Add operational note | Free-text note for audit, not patient-identifying details |

### Required Decline Reasons

| Reason | Description |
|---|---|
| Weather | Weather below operator / pilot minimums |
| TFR | Temporary Flight Restriction impacts route |
| NOTAM / helipad status | Helipad / airport limitation or closure |
| Landing zone not approved | Incident-side or destination-side landing not approved |
| Aircraft unavailable | No aircraft available |
| Crew unavailable | No crew available |
| Operator safety decline | Operator / pilot declines for safety |
| Receiving center not accepting | Destination cannot accept patient |
| Time savings insufficient | Air does not save enough time after overhead |
| Ground EMS override | Ground EMS chooses ground transport |
| Other | Requires note |

---

## 16.6 EMS Dispatch Profile Data Contract

Add profile-aware permissions and EMS-specific status fields.

```ts
export type UserProfile =
  | "physician_ed"
  | "ground_ems"
  | "air_ems_dispatch"
  | "transfer_center"
  | "public_health_planner";

export type EMSDispatchProfilePayload = {
  profile: UserProfile;
  case_id: string;

  case_snapshot: {
    age_years: number;
    tbsa_percent: number;
    mechanism: string;
    inhalation_suspected: boolean;
    comorbidity_flags: string[];
    pickup_location_label: string;
    stabilization_center_id?: string;
    destination_center_id?: string;
    urgency_tier: "immediate" | "urgent" | "routine";
  };

  aba_summary: {
    transfer_consideration_triggered: boolean;
    triggered_count: number;
    top_trigger_labels: string[];
  };

  transport_options: {
    ground: {
      destination_center_id: string;
      estimated_minutes: number;
      estimated_miles: number;
      route_condition_status: "normal" | "caution" | "severe" | "unknown";
      confidence: "high" | "medium" | "low" | "unknown";
    };

    air?: {
      model_status:
        | "not_considered"
        | "not_recommended"
        | "review_recommended";
      estimated_total_minutes?: number;
      estimated_time_saved_minutes?: number;
      weather_status?: "VFR" | "MVFR" | "IFR" | "LIFR" | "STALE" | "UNKNOWN";
      tfr_status?: "no_tfr_detected" | "nearby_caution" | "intersects_route" | "unknown";
      landing_feasibility?: "feasible" | "partial" | "not_feasible" | "unknown";
      required_confirmations: string[];
    };
  };

  dispatch_acceptance: AirDispatchAcceptance;

  final_mode_decision: {
    selected_mode: "ground" | "air" | "pending" | "unknown_call_to_confirm";
    selected_by_profile?: UserProfile;
    selected_at?: string;
    rationale: string;
    safety_caveat_acknowledged: boolean;
  };

  timeline: {
    event_id: string;
    event_type: string;
    actor_profile: UserProfile | "system";
    timestamp: string;
    summary: string;
  }[];
};
```

---

## 16.7 EMS Profile Permissions

Different profiles should have different permissions.

| Action | Physician / ED | Ground EMS | Air EMS Dispatch | Transfer Center | Planner |
|---|---:|---:|---:|---:|---:|
| Create case | Yes | Yes | No | Yes | No |
| View ABA criteria | Yes | Summary | Summary | Yes | No |
| View transport options | Yes | Yes | Yes | Yes | Aggregate only |
| Request Air EMS review | Yes | Yes | No | Yes | No |
| Accept / decline air mission | No | No | Yes | No | No |
| Record ground EMS override | No | Yes | No | No | No |
| Record receiving-center acceptance | Yes | Yes | View | Yes | No |
| Select final mode | Yes | Yes | Air only status | Yes | No |
| View public-health map | Yes | Yes | Optional | Optional | Yes |

For a hackathon demo, permissions can be simulated with profile tabs.

---

## 16.8 EMS Dispatch UI Language

Use safety-first language.

### Recommended Language

```text
Air review recommended — Air EMS dispatch acceptance required.
```

```text
Air not operationally approved yet. Ground transport remains the default fallback until Air EMS accepts.
```

```text
Air EMS declined / unavailable. Final mode set to ground transport.
```

```text
Ground EMS override recorded. Ground transport selected for safety / operational reasons.
```

### Avoid These Phrases

Do not use:

```text
Helicopter approved
Flight approved by BurnRoute
Dispatch confirmed by AI
Air transport guaranteed
```

Use instead:

```text
Air EMS accepted mission
Air EMS review requested
Air scenario modeled feasible
Air review recommended
```

---

## 16.9 EMS Dispatch Profile Demo Flow

A strong demo can show profile switching.

### Demo Flow

```text
1. Physician enters burn case.
2. Dashboard shows ABA transfer criteria triggered.
3. Recommendation says air review may save 42 minutes.
4. Switch to EMS Dispatch Profile.
5. EMS sees weather, TFR, landing feasibility, ground route, and air review card.
6. EMS clicks “Request Air EMS Review.”
7. Simulate Air EMS status:
   - accepted → final mode air
   - declined → final mode ground
8. Show timeline audit trail and safety-first explanation.
```

### Why This Matters

This makes the product operationally credible because it mirrors real-world authority:

```text
AI recommends review → EMS coordinates → Air EMS accepts/declines → safest final mode selected.
```

---

## 16.10 Implementation Priority

For hackathon V1:

- [ ] Add profile switcher: Physician / EMS Dispatch / Public Health.
- [ ] Add EMS Dispatch Profile dashboard layout.
- [ ] Show air recommendation as “review recommended,” not approved.
- [ ] Add manual dispatch status selector.
- [ ] Add final mode selection logic.
- [ ] Add ground fallback when air is declined / unavailable.
- [ ] Add event timeline.
- [ ] Add safety caveat text.

For production:

- [ ] Integrate with regional EMS / Air EMS dispatch systems where agreements exist.
- [ ] Support secure dispatch status callback.
- [ ] Add role-based permissions.
- [ ] Add medical direction / protocol customization by region.
- [ ] Add audit export for EMS quality review.

---

## 16.11 Final EMS Profile Principle

```text
BurnRoute should help EMS teams see the safest and fastest option, but it must never bypass EMS dispatch, Air EMS operator acceptance, local protocols, or pilot safety authority.
```
---

## 17. Clinical Priority Authority Across All Profiles

BurnRoute may calculate a suggested urgency tier or queue priority, but it must not become the final authority for clinical prioritization.

Across all profiles, the dashboard must preserve the real-world clinical authority model:

```text
AI/system suggests priority
→ treating physician may override patient priority
→ receiving / specialty physician has final say on specialty triage priority and acceptance priority
→ EMS / Air EMS coordinate transport safety and logistics
```

This is especially important when there are **multiple patients**, limited burn-center capacity, limited transport resources, or competing high-acuity transfers.

---

## 17.1 Priority Authority Rules

| Decision | Final Authority | Dashboard Role |
|---|---|---|
| Initial urgency suggestion | BurnRoute criteria engine suggests | Shows suggested tier with rationale |
| Treating / sending-site patient priority | Treating physician / medical director | Physician can override system priority |
| Multiple-patient priority at sending site | Treating physician / medical command | Dashboard shows queue, but physician can reorder |
| Burn-specialty priority / receiving-center triage | Burn specialist / receiving specialist | Specialist has final say |
| Receiving-center acceptance priority | Receiving specialist / transfer center | Dashboard records status and rationale |
| Transport mode safety | EMS / Air EMS / pilot / operator | Dashboard supports coordination only |
| Air mission acceptance | Air EMS dispatch / operator / pilot | Dashboard cannot approve flight |

### Non-Negotiable Rule

```text
BurnRoute may recommend priority, but physicians and specialists retain final clinical authority.
```

---

## 17.2 Physician Priority Override

Physicians must be able to override the system-generated priority for a patient.

### Required UI

For physician-facing and transfer-center profiles, add:

```text
System priority: Immediate
Physician priority override: [ None ] [ Immediate ] [ Urgent ] [ Routine ] [ Hold / reassess ]
Override reason: ______________________
```

### Required Override Reasons

| Reason | Meaning |
|---|---|
| Clinical deterioration | Patient is worsening faster than system captured |
| Airway concern | Physician is concerned about airway / inhalation risk |
| Hemodynamic instability | Shock, unstable vitals, or resuscitation concern |
| Pediatric concern | Pediatric patient requires higher priority |
| Comorbidity concern | Comorbidities increase risk |
| Pain / wound concern | Severe pain or concerning burn depth / location |
| Multiple casualty triage | Physician is prioritizing among several patients |
| Local resource limitation | Sending facility cannot safely manage patient |
| Specialist recommendation | Receiving / consulting specialist advised change |
| Other | Requires free-text note |

### Data Contract

```ts
export type PhysicianPriorityOverride = {
  system_priority: "immediate" | "urgent" | "routine" | "unknown";

  physician_override?: {
    overridden: boolean;
    new_priority?: "immediate" | "urgent" | "routine" | "hold_reassess";
    reason:
      | "clinical_deterioration"
      | "airway_concern"
      | "hemodynamic_instability"
      | "pediatric_concern"
      | "comorbidity_concern"
      | "pain_or_wound_concern"
      | "multiple_casualty_triage"
      | "local_resource_limitation"
      | "specialist_recommendation"
      | "other";
    free_text_note?: string;
    overridden_by_profile: "physician_ed" | "transfer_center";
    overridden_by_user_id?: string;
    overridden_at: string;
  };

  effective_priority: "immediate" | "urgent" | "routine" | "hold_reassess" | "unknown";
};
```

---

## 17.3 Specialist Final Say on Priority

When a burn specialist, receiving specialist, or transfer-center specialist is involved, their prioritization decision must be treated as the final specialty triage priority inside the product.

### Required UI

For specialist / transfer-center workflows:

```text
System priority: Immediate
Physician override: Urgent
Specialist priority: Immediate

Final clinical priority: Immediate
Set by: Burn specialist
Reason: Inhalation concern with limited local airway support
```

### Specialist Priority Actions

| Action | Description |
|---|---|
| Confirm system priority | Specialist agrees with BurnRoute priority |
| Upgrade priority | Specialist raises priority |
| Downgrade priority | Specialist lowers priority |
| Request more information | Specialist cannot assign final priority yet |
| Accept transfer | Specialist / receiving center accepts |
| Decline / redirect | Specialist redirects to another center |
| Recommend stabilization first | Specialist recommends local stabilization before transfer |

### Required Specialist Reasons

| Reason | Meaning |
|---|---|
| Burn depth / TBSA concern | Specialist interprets burn severity differently |
| Inhalation / airway concern | Airway risk drives priority |
| Pediatric specialty need | Pediatric burn expertise required |
| ICU / OR need | Patient likely needs ICU / OR |
| Capacity constraint | Receiving center capacity affects queue |
| Better alternate destination | Another center is more appropriate |
| Stabilize before transfer | Local stabilization needed before transport |
| Multiple-patient triage | Specialist prioritizes among several incoming patients |
| Other | Requires free-text note |

### Data Contract

```ts
export type SpecialistPriorityDecision = {
  specialist_priority_status:
    | "not_requested"
    | "requested"
    | "pending"
    | "confirmed"
    | "upgraded"
    | "downgraded"
    | "more_info_needed"
    | "accepted"
    | "declined"
    | "redirected";

  specialist_priority?: "immediate" | "urgent" | "routine" | "hold_reassess";

  final_specialty_priority?: "immediate" | "urgent" | "routine" | "hold_reassess";

  specialist_decision_reason?:
    | "burn_depth_tbsa_concern"
    | "inhalation_airway_concern"
    | "pediatric_specialty_need"
    | "icu_or_need"
    | "capacity_constraint"
    | "better_alternate_destination"
    | "stabilize_before_transfer"
    | "multiple_patient_triage"
    | "other";

  specialist_note?: string;
  specialist_profile?: "burn_specialist" | "transfer_center" | "receiving_physician";
  specialist_user_id?: string;
  decided_at?: string;
};
```

---

## 17.4 Multiple-Patient Priority Queue

If multiple burn patients are being managed at the same time, the dashboard should support a priority queue view.

### Required Queue Fields

| Field | Required |
|---|---:|
| Case ID | Yes |
| System priority | Yes |
| Physician override priority | Yes, if used |
| Specialist final priority | Yes, if available |
| Effective priority | Yes |
| ABA triggers | Yes |
| Destination recommendation | Yes |
| Transport status | Yes |
| Dispatch status | If air considered |
| Capacity / receiving status | Yes |
| Last updated | Yes |

### Effective Priority Ordering

Recommended ordering:

```text
1. Specialist final priority, if available
2. Physician override priority, if available
3. System-generated priority
4. Unknown / pending
```

### UI Example

```text
Multiple Patient Queue

#1 Case A — Final priority: Immediate
Specialist upgraded due to inhalation / airway concern
Transport: Air review requested

#2 Case B — Final priority: Urgent
Physician override due to pediatric concern
Transport: Ground

#3 Case C — Final priority: Routine
System priority accepted
Transport: Ground
```

---

## 17.5 Profile-Specific Priority Permissions

Update profile permissions as follows.

| Action | Physician / ED | Ground EMS | Air EMS Dispatch | Transfer Center | Specialist | Planner |
|---|---:|---:|---:|---:|---:|---:|
| View system priority | Yes | Yes | Transport-relevant only | Yes | Yes | Aggregate only |
| Override patient priority | Yes | No | No | Yes, if clinical role | Yes | No |
| Set final specialty priority | No | No | No | Only if specialist role | Yes | No |
| Reorder multiple-patient queue | Yes | No | No | Yes, if clinical role | Yes | No |
| Record transport status | View | Yes | Yes | Yes | View | No |
| Accept / decline air mission | No | No | Yes | No | No | No |
| Select final transport mode | Yes | Yes | Air status only | Yes | View / advise | No |

### Key Rule

EMS profiles can view priority because it affects urgency, but they should not override clinical priority unless operating under an explicitly configured medical-command role.

---

## 17.6 Audit Requirements

Every priority decision or override must be audit-logged.

Required events:

| Event | Trigger |
|---|---|
| `priority.system_assigned` | BurnRoute assigns suggested priority |
| `priority.physician_override` | Physician changes patient priority |
| `priority.specialist_requested` | Specialist priority review requested |
| `priority.specialist_decision` | Specialist confirms/upgrades/downgrades priority |
| `priority.queue_reordered` | Multiple-patient queue manually reordered |
| `priority.finalized` | Effective priority selected for active workflow |

Required audit fields:

```ts
export type PriorityAuditEvent = {
  case_id: string;
  event_type: string;
  prior_priority?: string;
  new_priority?: string;
  actor_profile: string;
  actor_user_id?: string;
  reason?: string;
  note?: string;
  timestamp: string;
};
```

---

## 17.7 Dashboard Language

Recommended language:

```text
System-suggested priority is decision support only.
```

```text
Treating physicians may override patient priority based on clinical judgment.
```

```text
Receiving specialists have final say on specialty triage priority and acceptance priority.
```

```text
EMS and Air EMS coordinate safe transport, but do not replace physician or specialist clinical prioritization.
```

Avoid:

```text
AI final priority
Algorithmic triage decision
System-assigned final priority
```

Use:

```text
System-suggested priority
Physician override
Specialist final priority
Effective workflow priority
```

---

## 17.8 Final Priority Principle

```text
BurnRoute can surface urgency, but physicians and specialists make the final clinical priority decisions. Transport teams coordinate safe movement based on those decisions and operational constraints.
```
---

## 18. Sanity Check Against Hackathon Scope and Research

This section sanity-checks the dashboard requirements against the Heatmap Hackathon research framing, the NIRD-based methodology, and the BurnRoute / O1 hackathon demo goal.

The conclusion:

```text
The concept is strong and research-aligned, but the product must be staged carefully.

For the hackathon demo:
- Show the full story and workflow.
- Implement the minimum credible path.
- Simulate or mock operational integrations that require real EMS / Air EMS agreements.
- Avoid implying real-time dispatch authority, live helicopter availability, or final clinical triage authority.
```

---

## 18.1 Research Alignment: What Is Strong

### Strong Alignment 1: Challenge Area 3 Equity Story

The Heatmap repo’s main Challenge Area 3 story is:

```text
Where do structural inequities limit access to timely burn care?
```

The dashboard requirements remain aligned if the product continues to show:

- burn center distribution
- rural vs urban travel burden
- pediatric burn access
- burn-bed capacity
- ground-only vs conditional ground-plus-air sensitivity
- transparent limitations

This matches the original Heatmap product framing and should remain the default public-health / planner view.

### Strong Alignment 2: NIRD as the Hospital Infrastructure Base Layer

The requirements correctly use NIRD as the hospital infrastructure layer for:

- hospital geography
- burn center flags
- trauma designations
- adult / pediatric capability
- burn-bed counts
- verification / designation fields

Sanity rule:

```text
Use NIRD for structural hospital capability.
Do not claim NIRD provides live capacity or real-time availability.
```

### Strong Alignment 3: Public Augmentation Layers

The requirements correctly build on public/free augmentation layers:

- ACS population denominators
- TIGER/Line geography
- RUCA rurality
- OpenStreetMap / OSRM or Valhalla road routing
- FAA airport / heliport infrastructure for air-access sensitivity

Sanity rule:

```text
Describe the data stack as “challenge-provided NIRD + public/free augmentation layers.”
```

Avoid saying:

```text
All data is public.
```

unless NIRD is independently confirmed as public.

### Strong Alignment 4: Ground-Only Baseline + Air Sensitivity

The requirement to show both:

```text
ground-only baseline
conditional ground-plus-air sensitivity
```

is research-aligned and product-aligned.

This is one of the most defensible additions because the Heatmap repo already frames air access as a sensitivity scenario, not guaranteed operational truth.

### Strong Alignment 5: FAA Helipad / Airport Data

Using FAA heliport / airport infrastructure is appropriate for structural air-access modeling.

Correct framing:

```text
FAA data helps estimate whether air transport may be physically plausible.
```

Incorrect framing:

```text
FAA data proves a helicopter can land or will be dispatched.
```

The dashboard should show FAA landing feasibility as a confidence-weighted signal only.

---

## 18.2 Research / Clinical Sanity: What Must Be Protected

### 1. ABA Criteria Must Stay Explainable

The ABA referral criteria should be shown as triggered criteria, not hidden behind a model.

Requirement is sane if the UI shows:

```text
Triggered ABA criteria:
- Partial-thickness ≥10% TBSA
- Suspected inhalation injury
- Pediatric burn
- Chemical injury
- High-voltage electrical injury
```

Do not show:

```text
AI says transfer.
```

Show:

```text
This case triggers ABA referral guidance because...
```

### 2. Physician and Specialist Authority Must Be Clear

The priority-authority section is correct and important.

Sanity rule:

```text
BurnRoute suggests priority.
Treating physician may override patient priority.
Receiving / specialty physician has final say on specialty triage priority.
EMS / Air EMS determines transport feasibility and safety.
```

This avoids overclaiming and makes the product more credible.

### 3. Air EMS Dispatch Acceptance Must Be the Final Air Gate

The dispatch acceptance section is necessary.

Sanity rule:

```text
Air modeled feasible ≠ Air dispatch accepted.
```

The dashboard should say:

```text
Air review recommended — Air EMS dispatch approval required.
```

not:

```text
Air approved.
```

### 4. Flight Safety Must Be the Highest Priority

All air-related screens should reinforce:

```text
Flight safety, operator acceptance, pilot authority, weather, TFR, NOTAM, landing-zone safety, and local EMS protocols override the model.
```

If any key air safety/dispatch signal is unavailable, the product should default to:

```text
Ground transport / call to confirm.
```

---

## 18.3 Hackathon Scope Sanity

The full requirements now describe a large product. That is good for vision, but too large for a 24-hour build.

### MVP Must-Have for Demo

For the hackathon demo, build only this core path:

```text
1. Physician enters burn case.
2. Dashboard shows ABA criteria triggered.
3. Dashboard ranks burn centers.
4. Dashboard shows ground-only route time.
5. Dashboard shows conditional air sensitivity.
6. Dashboard shows FAA landing feasibility at incident / destination.
7. Dashboard shows capacity signal source: API / dashboard / cache / call-to-confirm.
8. EMS Dispatch Profile shows air review recommended.
9. Manual selector simulates Air EMS dispatch accepted / declined / unavailable.
10. Final mode becomes air only if dispatch accepted; otherwise ground.
```

This is enough to demonstrate the full product thesis without needing live EMS integration.

### MVP Nice-to-Have

Add only if time allows:

- METAR flight category near destination / incident
- TFR status mocked or fetched from a simple source
- Route brief generated as non-official text
- Multiple-patient priority queue demo with physician override
- Specialist final-priority mock status

### Post-Hackathon / Production Only

Do not try to fully build these during the hackathon:

- Real Air EMS dispatch integration
- Real transfer-center integration
- Real NOTAM parsing
- Automated TAF operational interpretation
- Official flight plan generation
- True live helicopter availability
- Real-time hospital bed capacity nationwide
- Full role-based EMS permissions
- Production-grade audit chain
- Medical-command protocol configuration by region

---

## 18.4 Feature Sanity Matrix

| Feature | Research-Aligned? | Hackathon-Feasible? | Demo Recommendation |
|---|---:|---:|---|
| ABA criteria trigger card | Yes | Yes | Build |
| Ranked burn centers | Yes | Yes | Build |
| Ground-only road time | Yes | Yes | Build |
| FAA helipad / airport landing feasibility | Yes | Yes, simplified | Build simplified |
| Ground-plus-air sensitivity | Yes | Yes, simplified | Build simplified |
| Capacity source labels | Yes | Yes | Build |
| EMS Dispatch Profile | Yes for BurnRoute, not core Heatmap | Yes, simulated | Build lightweight |
| Air EMS dispatch acceptance | Yes | Yes, simulated | Build manual status selector |
| Physician priority override | Yes | Yes, simple | Build if multi-patient demo |
| Specialist final priority | Yes | Mock only | Simulate |
| METAR flight category | Yes | Maybe | Optional |
| TAF interpretation | Yes | Maybe, but risky | Optional / mock |
| TFR screening | Yes | Maybe | Optional / mock |
| NOTAM / helipad status | Yes | Hard | Post-hackathon |
| Current route conditions | Yes | Maybe with external API | Optional / mock |
| Official flight plan | Risky wording | No | Do not build; use “route brief” |
| Real EMS integration | Yes long-term | No | Mock only |
| Live helicopter availability | Yes long-term | No | Do not claim |
| Live national bed availability | Yes long-term | No | Show confidence/source only |

---

## 18.5 Recommended Hackathon Positioning

The pitch should frame the project as:

```text
An autonomous referral and transport-decision support dashboard for burn transfers,
built on NIRD hospital infrastructure, ABA referral criteria, ground-routing,
conditional air-access sensitivity, and capacity-source confidence.
```

Avoid saying:

```text
We dispatch helicopters.
We know live helicopter availability.
We know real-time bed counts nationwide.
The AI decides patient priority.
The AI approves transfer or flight.
```

Say instead:

```text
We recommend when air review should be requested.
Air EMS dispatch must accept the mission.
Physicians and specialists retain final clinical authority.
Capacity is confidence-scored by source.
Air access is modeled from public infrastructure and weather/restriction signals.
```

---

## 18.6 Recommended Demo Story

### Demo Title

```text
From Burn Injury to Safe Transfer Recommendation in Under 90 Seconds
```

### Demo Flow

```text
1. Open national equity dashboard.
2. Show burn-care access gaps using NIRD.
3. Enter a rural severe burn case.
4. Show ABA criteria triggered.
5. Show ranked centers.
6. Compare ground-only vs conditional air sensitivity.
7. Show FAA landing feasibility.
8. Show air review recommended, not approved.
9. Switch to EMS Dispatch Profile.
10. Simulate Air EMS accepted / declined.
11. Show final mode and safety-first rationale.
12. End with audit trail and limitations.
```

### Why This Works

This demo connects the hackathon research story to an operational product:

```text
Research: burn-care access is uneven.
Product: BurnRoute turns that access map into an explainable referral and transport workflow.
Safety: clinicians and EMS remain the final authorities.
```

---

## 18.7 Key Risks and Fixes

### Risk 1: Product Looks Too Big

Fix:

```text
Label advanced features as staged.
Demo only the core workflow.
```

### Risk 2: Air Transport Claims Sound Unsafe

Fix:

```text
Always say “air review recommended,” not “air approved.”
Show Air EMS dispatch acceptance as a required gate.
```

### Risk 3: Research Judges Reject Live-Capacity Claims

Fix:

```text
Use confidence-scored capacity source labels.
Separate structural burn beds from live accepting status.
```

### Risk 4: Flight Plan Wording Creates Liability

Fix:

```text
Use “Air Transport Route Brief.”
Do not say official flight plan.
```

### Risk 5: LLM Appears to Make Clinical Decisions

Fix:

```text
Use deterministic criteria triggers and ranking.
Use LLM for explanation, summarization, and voice briefing only.
```

### Risk 6: EMS Profile Seems Like Dispatch Authority

Fix:

```text
State clearly that Air EMS dispatch / operator acceptance and pilot safety authority are required.
```

---

## 18.8 Final Sanity Verdict

### Green-Light Items

These are safe and strong for hackathon V1:

```text
ABA criteria visibility
Ground-only routing
Conditional air sensitivity
FAA landing feasibility
Capacity-source confidence
Ranked centers with rationale
EMS dispatch profile as simulated workflow
Air EMS acceptance gate
Physician/specialist priority authority
```

### Yellow-Light Items

These are good but should be optional or mocked:

```text
METAR/TAF interpretation
TFR screening
Current ground route conditions
Route brief generation
Multiple-patient queue
Specialist priority workflow
```

### Red-Light Items for Hackathon V1

Do not claim these as live production features:

```text
Real helicopter dispatch
Guaranteed air availability
Official flight planning
Nationwide live bed availability
Automated final triage priority
Automated flight safety approval
```

### Final Product Principle

```text
BurnRoute should be a safety-first clinical and transport decision-support platform.
It can recommend, explain, and coordinate — but clinicians, specialists, EMS dispatch,
Air EMS operators, and pilots retain final authority.
```

