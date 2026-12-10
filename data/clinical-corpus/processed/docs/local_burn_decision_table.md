# Burn Transfer Decision Table

This document converts the ABA/ABLS/ACS/CMS burn-transfer guidance into a product decision table for Triaggent and maps it onto the current app flow.

It is intentionally split into:

1. Source-derived rules
2. Product rules needed where the source guidance is silent
3. File-by-file implementation notes for the current codebase

## Scope

This document covers interfacility burn routing for:

- `ground`
- `ground + air` as a composite interfacility transfer path
- `stabilize locally, then direct to burn center`
- `stabilize at trauma center first, then transfer to burn center`

It does not define bedside treatment details beyond the minimum needed to decide routing.

## Current App Flow

Today the app flow is:

1. `apps/web/app/intake/IntakeForm.tsx` collects a limited burn case payload
2. `apps/web/app/api/rank/route.ts` or `services/api/src/handlers/rank.ts` validates the case and calls the routing engine
3. `packages/criteria-packs/burn/src/rules.ts` derives simple burn hits and required capability tags
4. `packages/routing-engine/src/engine.ts` finds candidates, scores them, and returns ranked centers
5. `packages/transport/src/index.ts` chooses one transport mode: `ground` or `air`
6. `apps/web/app/intake/RouteMap.tsx` draws a single straight route from patient to hospital
7. `apps/web/app/intake/IntakeForm.tsx` renders ranked recommendation cards

The current flow is useful for a demo, but it is missing several routing decisions required for real burn transfer:

- the difference between `consult only` and `transfer now`
- the difference between `direct burn-center transfer` and `trauma-first stabilization`
- the difference between `ground only` and `ground + air`
- physician override / physician final selection
- route-chain visualization for `local -> trauma -> burn center`

## Core Principles

These principles should sit above every decision row:

| Rule | Decision |
| --- | --- |
| P1 | The first facility always performs immediate assessment and stabilizing treatment before transfer. |
| P2 | Meeting burn-center criteria does not mean "no local treatment." It means "local treatment should not delay definitive care." |
| P3 | There is no blanket ABA rule requiring every severe burn to go `local hospital -> trauma center -> burn center`. That chain is an exception path, not the default path. |
| P4 | If concomitant trauma is the greater immediate threat, trauma-center-first stabilization is appropriate before burn-center transfer. |
| P5 | The sending physician should see the clinically appropriate options, but the system should present a ranked recommendation rather than an unfiltered destination list. |
| P6 | The treating physician at the sending hospital retains final authority over destination and transport mode. |

## Decision Outputs

The burn evaluator should produce these normalized outputs:

| Output | Meaning |
| --- | --- |
| `referralLevel` | `local_only`, `consult_only`, `immediate_consult_transfer_consideration`, or `transfer_now` |
| `routePolicy` | `local_treat_and_consult`, `direct_burn_center`, `stabilize_local_then_burn_center`, or `trauma_first_then_burn_center` |
| `transportUrgency` | `routine`, `urgent`, or `critical` |
| `requiredCapabilities` | Capability tags used for candidate filtering and scoring |
| `preferredFacilityType` | `adult_burn`, `pediatric_burn`, `burn_plus_trauma`, or `trauma_then_burn` |
| `showPhysicianOverride` | Whether the UI must expose an explicit override / alternate selection control |
| `reasonCodes` | Stable machine-readable rule hits for UI, documents, and audit logs |

## Clinical Routing Decision Table

This table is the main business ruleset.

| ID | Condition | Referral Level | Route Policy | Capability / Facility Preference | Recommendation Output | Source Basis |
| --- | --- | --- | --- | --- | --- | --- |
| B01 | Partial-thickness burn `<10% TBSA`, no high-risk features | `consult_only` | `local_treat_and_consult` | Burn center optional, no hard transfer filter | Show local care plus burn-center consult options; do not force transfer ranking | ABA consult recommendation plus product rule |
| B02 | Potentially deep burn of any size | `consult_only` | `stabilize_local_then_burn_center` | Prefer burn center consultation; transfer if burn surgeon advises | Show consult destination and possible transfer pathway | ABA consult recommendation |
| B03 | Partial-thickness burn `>=10% TBSA` | `transfer_now` | `direct_burn_center` after stabilization | Require `aba_verified_burn` when available | Rank burn centers as transfer destinations, not just consult sites | ABA referral guideline |
| B04 | Full-thickness burn, any age | `transfer_now` | `direct_burn_center` after stabilization | Require `aba_verified_burn` when available | Rank burn centers first; local facility is stabilization origin only | ABA referral guideline |
| B05 | Deep partial or full-thickness burn involving face, hands, feet, genitalia, perineum, or major joints | `transfer_now` | `direct_burn_center` after stabilization | Require `aba_verified_burn` when available | Show anatomic-site reason in UI and transfer packet | ABA referral guideline |
| B06 | Suspected inhalation injury | `transfer_now` | `direct_burn_center` if stable; escalate urgency | Prefer `aba_verified_burn` plus advanced airway / critical care capability | Rank burn centers with airway/critical-care support higher; consider trauma-capable sites where appropriate | ABA referral guideline plus ACS/ABLS operational inference |
| B07 | Signs of possible inhalation exposure only, without clear suspected injury | `consult_only` | `stabilize_local_then_burn_center` | Burn consult required | Show consult-first status; transfer depends on specialist discussion and clinical progression | ABA consultation recommendation |
| B08 | Chemical injury | `transfer_now` | `direct_burn_center` after decontamination and stabilization | Require burn capability; decontamination expected | Rank burn centers first; route urgency at least `urgent` | ABA referral guideline |
| B09 | High-voltage electrical injury `>=1000V` or lightning | `transfer_now` | `direct_burn_center` after stabilization | Require burn capability; cardiac / deep tissue monitoring preferred | Rank burn centers first; route urgency at least `urgent` | ABA referral guideline |
| B10 | Low-voltage electrical injury `<1000V` | `consult_only` | `local_treat_and_consult` or outpatient burn follow-up | Burn follow-up needed; transfer not automatic | Show consult / follow-up recommendation, not forced transfer | ABA consultation recommendation |
| B11 | Burn with important comorbidities complicating care | `immediate_consult_transfer_consideration` | `stabilize_local_then_burn_center` or `direct_burn_center` based on severity | Prefer higher-capability burn center | Rank burn centers and show comorbidity reason | ABA referral guideline |
| B12 | Poorly controlled pain | `immediate_consult_transfer_consideration` | `stabilize_local_then_burn_center` | Burn consultation required | Show that pain control alone may justify transfer consideration | ABA referral guideline |
| B13 | Pediatric burn with no qualified pediatric resources at current hospital | `immediate_consult_transfer_consideration` | `direct_burn_center` or `stabilize_local_then_burn_center` | Prefer `pediatric_burn`; adult burn center is fallback when regional pediatric burn center is unavailable | Rank pediatric-capable burn centers first; show fallback explicitly | ABA referral guideline plus ACS burn-center guidance |
| B14 | Burn plus concomitant trauma, burn is dominant threat | `transfer_now` | `direct_burn_center` or `burn_plus_trauma` destination | Prefer burn center with trauma support where available | Burn center remains primary destination | ABA referral guideline |
| B15 | Burn plus concomitant trauma, trauma is dominant threat | `transfer_now` | `trauma_first_then_burn_center` | Prefer Level 1 trauma for first leg, then burn center | Primary recommendation should be staged transfer, not direct burn-center ranking | ABA referral guideline, ABLS manual, ACS Chapter 14 |
| B16 | Burn requires special social, emotional, or rehabilitation intervention | `immediate_consult_transfer_consideration` | `stabilize_local_then_burn_center` | Prefer burn center with full rehab / social work depth | Include in rationale and downstream document generation | ABA referral guideline |
| B17 | None of the above, but clinician requests specialist input | `consult_only` | `local_treat_and_consult` | Nearest appropriate burn center as consult destination | Show consult pathways without labeling as mandatory transfer | Product rule |

## Transport Decision Table

ABA defines who should be referred; it does not define a universal helicopter threshold. The table below is the recommended product logic for Triaggent.

| ID | Condition | Preferred Transport | Output in App | Basis |
| --- | --- | --- | --- | --- |
| T01 | Ground is feasible, patient can tolerate ground, and air is unavailable or blocked | `ground` | Show ground ETA as primary; list air as unavailable with blocked reason if evaluated | Product rule |
| T02 | Ground is feasible, air is available, but air does not save meaningful time | `ground` | Show ground as primary; show ground + air as alternate if available | Product rule |
| T03 | Ground is feasible, air is available, and air saves meaningful time for an urgent or critical burn transfer | `ground + air` | Show composite path and both ETAs; recommend `ground + air` | Product rule |
| T04 | Ground route is operationally impossible or grossly delayed | `ground + air` if available | Recommend `ground + air`; if unavailable, escalate blocked transfer state | Product rule |
| T05 | Weather gates air transport | `ground` or deferred transfer | Show air blocked with weather reason, do not silently hide | Product rule |
| T06 | No HEMS / fixed-wing coverage, no aircraft, or no usable launch / landing option | `ground` | Show air blocked with operational reason | Product rule |
| T07 | Additional handoff required for `ground + air` would be riskier than staying on a single transport path | `ground` | Suppress `ground + air` despite raw time savings | Product rule |
| T08 | Trauma-dominant staged transfer requires first destination to be trauma center | `ground` or `ground + air` to trauma center first | The first leg should target trauma center, not burn center | ABA/ABLS/ACS plus product rule |

### Recommended Product Thresholds

These thresholds are implementation defaults, not ABA text:

| Transport Class | Suggested Rule |
| --- | --- |
| `routine` | Prefer `ground + air` only if it saves `>=45 min` or if ground time exceeds `180 min` |
| `urgent` | Prefer `ground + air` if it saves `>=30 min` or if ground time exceeds `150 min` |
| `critical` | Prefer `ground + air` if it saves `>=20 min` or if ground time exceeds `120 min` |

Suggested default acuity mapping:

| Transport Urgency | Trigger Examples |
| --- | --- |
| `routine` | Small consult-only cases, low-voltage electrical follow-up, minor burns needing specialist input |
| `urgent` | `>=10% TBSA`, full-thickness, chemical burn, pediatric transfer consideration, complicated comorbidities |
| `critical` | suspected inhalation injury, trauma-dominant mixed injury, very large burns, rapidly deteriorating airway or hemodynamics |

## Recommendation Presentation Table

The app should not always render the same style of recommendation card.

| ID | Routing Outcome | Primary Recommendation | Alternate Recommendations | Route Visualization |
| --- | --- | --- | --- | --- |
| R01 | `local_treat_and_consult` | "Treat locally and consult burn center" | Show consult destinations, not hard transfer ranking | No transfer polyline required |
| R02 | `direct_burn_center` | "Transfer to burn center after stabilization" | Show 1 to 2 backup burn centers and both ETA options if available | Single-leg route from transfer origin to burn center |
| R03 | `stabilize_local_then_burn_center` | "Stabilize locally, then transfer to burn center" | Show burn-center options after local stabilization | Two-step route if current facility is known |
| R04 | `trauma_first_then_burn_center` | "Transfer to trauma center first, then onward to burn center" | Show trauma first-leg options and downstream burn destination | Multi-leg chain: origin -> trauma -> burn |
| R05 | Capacity unknown | Same clinical recommendation, but mark as `call to confirm` | Keep backups visible | Route stays the same; badge changes |
| R06 | Physician override needed | Show system recommendation plus explicit override control | Display all clinically appropriate alternates | Keep selected path highlighted |

## What The Current Logic Misses

The current logic is materially simpler than the rules above.

| File | Current Limitation |
| --- | --- |
| `packages/shared/src/types.ts` | Case input only contains age, TBSA, mechanism, inhalation flag, comorbidities, notes, and patient count |
| `packages/criteria-packs/burn/src/rules.ts` | Rules do not model burn depth, anatomic sites, pain, low-voltage vs high-voltage electrical injury, pediatric resource gaps, or the trauma-dominant exception |
| `packages/transport/src/index.ts` | Transport can only return `ground` or `air` and uses one global time-saved threshold |
| `packages/routing-engine/src/engine.ts` | Ranking assumes one destination class and one required-tag set |
| `apps/web/app/intake/IntakeForm.tsx` | Intake UI cannot collect enough clinical detail to support the full ruleset |
| `apps/web/app/intake/RouteMap.tsx` | Map can only draw a single straight line from patient to candidate hospital |
| `services/api/src/handlers/rank.ts` and `apps/web/app/api/rank/route.ts` | API response returns ranked candidates, but not route policy, transfer class, or physician-choice metadata |

## Proposed Data Model Changes

### Case Input

Extend `CaseInputSchema` in `packages/shared/src/types.ts` with:

```ts
burnDepth: "superficial" | "partial_superficial" | "partial_deep" | "full_thickness" | "mixed" | "unknown";
burnRegions: Array<"face" | "hands" | "feet" | "genitalia" | "perineum" | "major_joints" | "other">;
electricalVoltage: "none" | "low" | "high" | "lightning" | "unknown";
inhalationSigns: Array<"facial_flash" | "singed_hairs" | "smoke_exposure" | "carbonaceous_sputum" | "hoarseness">;
poorlyControlledPain: boolean;
concomitantTrauma: boolean;
traumaDominant: boolean;
specialRehabNeeds: boolean;
transferOriginType: "scene" | "local_facility" | "trauma_center";
currentFacilityLocation?: LatLng;
```

### Decision Object

Add a normalized burn decision result returned by the criteria pack:

```ts
interface BurnDecision {
  referralLevel: "local_only" | "consult_only" | "immediate_consult_transfer_consideration" | "transfer_now";
  routePolicy: "local_treat_and_consult" | "direct_burn_center" | "stabilize_local_then_burn_center" | "trauma_first_then_burn_center";
  transportUrgency: "routine" | "urgent" | "critical";
  requiredCapabilities: CapabilityTag[];
  preferredFacilityType: "adult_burn" | "pediatric_burn" | "burn_plus_trauma" | "trauma_then_burn";
  showPhysicianOverride: boolean;
  reasonCodes: string[];
}
```

### Transport Result

Extend transport output so the app can show both options instead of collapsing early:

```ts
interface TransportOption {
  mode: "ground" | "ground_plus_air";
  totalMinutes: number | null;
  available: boolean;
  blockedReasons: string[];
}

interface ExtendedTransportDecision {
  options: TransportOption[];
  recommendedMode: "ground" | "ground_plus_air";
}
```

## File-By-File Implementation Map

| File | Change |
| --- | --- |
| `packages/shared/src/types.ts` | Extend `CaseInputSchema`, `RankedCandidate`, and `RoutingRecommendation` to carry route policy, transfer origin, transport options, and physician override metadata |
| `apps/web/app/intake/IntakeForm.tsx` | Add new fields for burn depth, burn regions, electrical voltage, pain, possible inhalation signs, concomitant trauma, trauma-dominant switch, and current facility location; render route-policy-specific recommendation UI |
| `packages/criteria-packs/burn/src/rules.ts` | Replace the current simple hit list with a `BurnDecision` evaluator that emits stable reason codes and route policy |
| `packages/criteria-packs/burn/src/index.ts` | Use `BurnDecision` for `requiredCapabilities`, scoring, and human-readable reasoning |
| `packages/routing-engine/src/index.ts` | Broaden transport and recommendation types so the engine can return both options and route policy |
| `packages/routing-engine/src/engine.ts` | Support staged-routing candidate selection, especially `trauma_first_then_burn_center` |
| `packages/transport/src/index.ts` | Replace the single `airPreferenceThresholdMinutes` rule with urgency-aware thresholds and `ground_plus_air` output |
| `packages/transport/src/air.ts` | Keep raw air math, but stop treating it as the only air-mode abstraction |
| `packages/transport/src/hems.ts` | Reuse base coverage logic, but apply it to composite transfer decisions |
| `services/api/src/handlers/rank.ts` | Return the new decision metadata and persist route policy / physician override state |
| `apps/web/app/api/rank/route.ts` | Mirror the same response contract for local dev |
| `apps/web/app/intake/RouteMap.tsx` | Render staged routes for `local -> trauma -> burn` and style `ground_plus_air` separately from `ground` |
| `services/documents/src/prompt.ts` | Include route policy and rationale codes in the transfer packet |
| `packages/voice-agents/src/briefing.ts` | Include route policy in the spoken recommendation so the physician hears "transfer direct" vs "stabilize first" |

## Recommended Implementation Order

### Phase 1: Expand Inputs And Rule Engine

1. Extend `CaseInputSchema` and intake fields
2. Add `BurnDecision`
3. Replace `evaluateCase()` with source-aligned rule evaluation

### Phase 2: Transport And Recommendation Contract

1. Change transport output from a single recommended mode to both `ground` and `ground_plus_air`
2. Add `routePolicy`, `referralLevel`, `transportUrgency`, and `reasonCodes` to API responses
3. Keep the existing candidate ranking, but stop flattening the decision too early

### Phase 3: UI And Route Rendering

1. Change the recommendation cards in `Results()` to show the route policy explicitly
2. Show both ETA options and blocked reasons
3. Add physician override control
4. Update `RouteMap` to support chained routing

### Phase 4: Persistence And Downstream Documents

1. Persist route policy and selected override choice
2. Add the chosen path to the transfer packet and voice briefing
3. Capture whether the final transfer was direct or staged for audit and model tuning

## Minimal Code Strategy

If the goal is to land this with the least disruption to the current app:

1. Keep the existing `createRoutingEngine()` contract
2. Add a burn-specific `decision` object inside `RoutingRecommendation`
3. Leave candidate ranking mostly intact at first
4. Add `transportOptions` alongside the current `transportMode`
5. Update the UI to show:
   - primary route policy
   - current recommendation
   - backups
   - both ETA options
   - physician override

That allows the app to become clinically more realistic before fully refactoring the routing engine for multi-leg staged transfer.

## Summary

The most important implementation correction is this:

- severe burns should not be modeled as a generic ranked list of hospitals with a single transport mode
- the app needs to decide `consult vs transfer`, `direct burn center vs trauma-first`, and `ground vs ground + air`
- that decision should be visible to the physician as a recommendation with alternatives, not hidden inside a single score

This design fits the current app architecture, but it requires richer case inputs, a normalized burn decision object, and recommendation cards that present route policy explicitly.
