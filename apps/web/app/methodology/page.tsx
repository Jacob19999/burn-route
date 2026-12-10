import Link from "next/link";
import type { ReactNode } from "react";
import {
  TopBar,
  Card,
  ButtonLink,
  SectionLabel,
  Badge,
  Stat,
  ArrowRightIcon,
  FlameIcon,
  MapPinIcon,
  PulseIcon,
  ClockIcon,
  ShieldIcon,
  PlaneIcon,
  TruckIcon,
  CheckIcon,
  AlertIcon,
} from "../components/ui";

// Public methodology page. Describes how Triaggent's demo recommendation
// engine applies American Burn Association referral criteria with a
// rule-based scoring layer. Content is distilled from:
//   - data/aba-criteria/aba_referral_criteria.md  (criteria paraphrase)
//   - packages/criteria-packs/burn/src/rules.ts   (scoring weights)
//   - packages/transport/src/air.ts + index.ts    (HEMS air model + mode pick)
//   - packages/routing-engine/src/engine.ts       (workflow / radii sweep)
// If any of those files change, mirror the user-facing numbers here.

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export const metadata = {
  title: "Methodology — Triaggent",
  description:
    "How Triaggent applies American Burn Association referral criteria, estimates ground and air transport time, and produces an auditable ranked list. Demo build; not for clinical use.",
};

export default function MethodologyPage() {
  return (
    <main className="min-h-screen bg-canvas">
      {!CLERK_ENABLED && (
        <TopBar
          rightSlot={
            <Link
              href="/"
              className="rounded-full border border-ink-100 bg-white px-3 py-1 text-[11px] font-semibold text-ink-500 hover:text-ink-900"
            >
              Home
            </Link>
          }
        />
      )}

      {/* Hero */}
      <section className="mx-auto max-w-5xl px-4 pt-10 md:px-8 md:pt-16">
        <SectionLabel tone="accent">Methodology</SectionLabel>
        <h1 className="mt-4 font-display text-[36px] font-semibold leading-[1.05] tracking-tight text-ink-900 md:text-[52px]">
          Grounded in{" "}
          <span className="text-emergency-600">ABA referral criteria.</span>
          <br />
          Transparent by design.
        </h1>
        <p className="mt-5 max-w-3xl text-[16px] leading-relaxed text-ink-500 md:text-[17px]">
          Triaggent is built around the American Burn Association&rsquo;s
          published referral criteria. It pairs those criteria with
          road-routed ground time and a modeled air-transport estimate, and
          surfaces a rationale alongside every ranked recommendation. This
          page summarizes the inputs, weights, and decision logic the current
          engine uses.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Badge tone="go" size="sm" icon={<CheckIcon className="h-3 w-3" />}>ABA-aligned</Badge>
          <Badge tone="info" size="sm">Rule-based scoring</Badge>
          <Badge tone="neutral" size="sm">Auditable per case</Badge>
        </div>
      </section>

      {/* 1. ABA criteria */}
      <section className="mx-auto mt-16 max-w-5xl px-4 md:px-8">
        <div className="flex items-end justify-between gap-4">
          <div>
            <SectionLabel>01 — Criteria</SectionLabel>
            <h2 className="mt-2 font-display text-[26px] font-semibold tracking-tight text-ink-900 md:text-[32px]">
              Which ABA criteria trigger a burn-center transfer
            </h2>
          </div>
          <FlameIcon className="hidden h-10 w-10 shrink-0 text-emergency-600 md:block" />
        </div>
        <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-ink-500">
          The ABA lists the criteria below as indications for burn-center
          transfer. Triaggent&rsquo;s current rule set scores a subset of
          these directly (TBSA bands, mechanism, inhalation, pediatric age);
          the remaining criteria appear in the intake narrative and
          rationale so the physician can weigh them alongside the ranked
          list.
        </p>

        <Card variant="elevated" padding="lg" className="mt-6">
          <ul className="grid gap-4 md:grid-cols-2">
            <CriteriaItem
              title="Partial-thickness > 10% TBSA"
              body="Any patient with partial-thickness burns greater than 10% total body surface area meets referral criteria."
            />
            <CriteriaItem
              title="Face, hands, feet, genitalia, perineum, major joints"
              body="Burns involving these regions are referred regardless of size."
            />
            <CriteriaItem
              title="Full-thickness (3rd degree)"
              body="Any third-degree burn in any age group is a transfer indication."
            />
            <CriteriaItem
              title="Electrical / lightning"
              body="Electrical burns, including lightning injury, are referred independent of TBSA."
            />
            <CriteriaItem
              title="Chemical"
              body="Chemical burns are referred; the receiving center is expected to have decontamination capability."
            />
            <CriteriaItem
              title="Inhalation injury"
              body="Suspected or confirmed inhalation injury is referred, paired with Level 1 trauma capability where feasible."
            />
            <CriteriaItem
              title="Preexisting medical disorders"
              body="Comorbidities that could complicate management, prolong recovery, or affect mortality escalate referral priority."
            />
            <CriteriaItem
              title="Burn + concomitant trauma"
              body="If burn injury is the dominant risk, route direct to a burn center; if trauma dominates, stabilize at Level 1 trauma first."
            />
            <CriteriaItem
              title="Pediatric without peds capability"
              body="Any burned child at a hospital lacking qualified pediatric personnel or equipment is referred."
            />
            <CriteriaItem
              title="Special social / rehab needs"
              body="Cases requiring dedicated social, emotional, or rehabilitative intervention are referred to a verified center."
            />
          </ul>
        </Card>
      </section>

      {/* 2. Scoring weights */}
      <section className="mx-auto mt-20 max-w-5xl px-4 md:px-8">
        <SectionLabel>02 — Scoring</SectionLabel>
        <h2 className="mt-2 font-display text-[26px] font-semibold tracking-tight text-ink-900 md:text-[32px]">
          How each input is weighted
        </h2>
        <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-ink-500">
          Scored intake fields map to a rule with an explicit weight. Weights
          are summed to produce the capability score that drives the initial
          ranking; transport time then breaks ties. No ML model decides the
          ranking — every number below is fixed and inspectable in{" "}
          <code className="rounded bg-ink-50 px-1 py-0.5 text-[12px] text-ink-700">packages/criteria-packs/burn/src/rules.ts</code>.
        </p>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <Card padding="md">
            <SectionLabel tone="accent">TBSA thresholds</SectionLabel>
            <ul className="mt-3 space-y-3">
              <WeightRow label="TBSA > 40%" weight={10} tone="emergency" detail="Top-tier weight; weights transport time heavily" />
              <WeightRow label="TBSA 20–40%" weight={8} tone="emergency" detail="High-priority weight for ranking" />
              <WeightRow label="TBSA 10–20%" weight={6} tone="warn" detail="Meets ABA >10% partial-thickness threshold" />
              <WeightRow label="TBSA < 10%" weight={3} tone="neutral" detail="Sub-threshold alone; other criteria may still apply" />
            </ul>
          </Card>

          <Card padding="md">
            <SectionLabel tone="accent">Mechanism + clinical flags</SectionLabel>
            <ul className="mt-3 space-y-3">
              <WeightRow label="Chemical burn" weight={8} tone="warn" detail="ABA referral criterion regardless of TBSA" />
              <WeightRow label="Electrical burn" weight={8} tone="warn" detail="ABA referral criterion; deep-tissue capability preferred" />
              <WeightRow label="Inhalation mechanism" weight={7} tone="info" detail="Level 1 trauma capability preferred alongside burn center" />
              <WeightRow label="Pediatric (< 18y)" weight={7} tone="info" detail="Pediatric-verified center preferred when available" />
              <WeightRow label="Suspected inhalation injury" weight={6} tone="info" detail="Bronchoscopy and critical-care capability preferred" />
            </ul>
          </Card>
        </div>

        <Card padding="md" className="mt-4">
          <div className="flex items-start gap-3">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-warn-600" />
            <p className="text-[14px] leading-relaxed text-ink-600">
              The composite rank is <span className="font-semibold text-ink-900">capability_score × 100 − transport_minutes</span>.
              A higher-capability center can be outranked by a closer one only
              when the transport-time gap exceeds the capability gap, which
              keeps capability match dominant while still preferring faster
              routes when capability is equal.
            </p>
          </div>
        </Card>
      </section>

      {/* 3. Distance / travel time */}
      <section className="mx-auto mt-20 max-w-5xl px-4 md:px-8">
        <SectionLabel>03 — Transport time</SectionLabel>
        <h2 className="mt-2 font-display text-[26px] font-semibold tracking-tight text-ink-900 md:text-[32px]">
          How distance and travel time are determined
        </h2>
        <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-ink-500">
          Every candidate center gets two transport estimates — ground and
          modeled air — computed in parallel, then the engine picks a mode.
        </p>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {/* Ground */}
          <Card variant="elevated" padding="lg">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-nav-50 text-nav-700">
                <TruckIcon className="h-5 w-5" />
              </div>
              <div>
                <SectionLabel>Ground</SectionLabel>
                <h3 className="font-display text-[18px] font-semibold text-ink-900">OSRM road routing</h3>
              </div>
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-ink-500">
              Driving time and mileage come from OSRM (Open Source Routing
              Machine) over the live OpenStreetMap road network. We issue one
              route request per candidate center and use the returned duration
              and distance directly — no free-speed approximation.
            </p>
            <ul className="mt-4 space-y-2 text-[13px] text-ink-600">
              <BulletRow>Real road network, turn-by-turn feasible</BulletRow>
              <BulletRow>Used as the baseline for every case</BulletRow>
              <BulletRow>If OSRM is unreachable, the engine degrades to a straight-line fallback and marks the tier</BulletRow>
            </ul>
          </Card>

          {/* Air */}
          <Card variant="elevated" padding="lg">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emergency-50 text-emergency-700">
                <PlaneIcon className="h-5 w-5" />
              </div>
              <div>
                <SectionLabel>Air</SectionLabel>
                <h3 className="font-display text-[18px] font-semibold text-ink-900">HEMS model</h3>
              </div>
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-ink-500">
              Air time is modeled, not dispatched. Great-circle distance
              (haversine) is divided by a 135 KTAS cruise speed, then a fixed
              37-minute operational penalty is added:
            </p>
            <div className="mt-3 rounded-lg border border-ink-100 bg-ink-50/60 p-3 font-mono text-[12px] leading-relaxed text-ink-700">
              air_min = (nm / 135 kts) × 60
              <br />
              &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;+ 15 activation
              <br />
              &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;+ 8 ground-to-launch
              <br />
              &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;+ 6 landing
              <br />
              &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;+ 8 handoff
            </div>
            <ul className="mt-4 space-y-2 text-[13px] text-ink-600">
              <BulletRow>Gated by HEMS base coverage of the incident</BulletRow>
              <BulletRow>Gated by live NOAA METAR weather minimums</BulletRow>
              <BulletRow>Never implies aircraft or crew availability</BulletRow>
            </ul>
          </Card>
        </div>

        <Card padding="lg" className="mt-4">
          <SectionLabel tone="accent">Mode selection</SectionLabel>
          <div className="mt-3 grid gap-6 md:grid-cols-3">
            <Stat value="20" unit="min" label="Air preference threshold" tone="emergency" />
            <Stat value="135" unit="kts" label="HEMS cruise speed" tone="info" />
            <Stat value="37" unit="min" label="Fixed air overhead" tone="neutral" />
          </div>
          <p className="mt-4 text-[14px] leading-relaxed text-ink-600">
            Air is only recommended when it saves at least{" "}
            <span className="font-semibold text-ink-900">20 minutes</span>{" "}
            over ground <span className="text-ink-400">and</span> passes both
            the coverage and weather gates. Otherwise ground is recommended.
            When both modes are feasible, the alternative is shown with its
            time delta so the coordinator can choose.
          </p>
        </Card>
      </section>

      {/* 4. Workflow */}
      <section className="mx-auto mt-20 max-w-5xl px-4 md:px-8">
        <SectionLabel>04 — Workflow</SectionLabel>
        <h2 className="mt-2 font-display text-[26px] font-semibold tracking-tight text-ink-900 md:text-[32px]">
          End-to-end decision pipeline
        </h2>
        <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-ink-500">
          Every case follows the same pipeline. Inputs, rule hits, and the
          final ranked list are persisted so admins can review any
          recommendation after the fact.
        </p>

        <Card variant="elevated" padding="lg" className="mt-6">
          <ol className="space-y-6">
            <WorkflowRow
              n={1}
              icon={<FlameIcon className="h-5 w-5" />}
              title="Intake → ABA criteria evaluation"
              body="Age, TBSA, mechanism, inhalation, comorbidities, and location are validated. Rules fire against the ABA criteria; required capability tags (e.g. aba_verified_burn, pediatric_burn, level_1_trauma) are collected."
            />
            <WorkflowRow
              n={2}
              icon={<ShieldIcon className="h-5 w-5" />}
              title="Capability-matched candidate search"
              body="Centers are queried with an expanding radius (100 → 200 → 400 → 800 mi) until a pool satisfying the required tags is found. If none match strictly, the engine relaxes the tag filter and marks a partial-match fallback tier."
            />
            <WorkflowRow
              n={3}
              icon={<MapPinIcon className="h-5 w-5" />}
              title="Dual-mode transport estimate"
              body="For up to 5 candidates, ground (OSRM) and air (HEMS model) times are computed in parallel. Coverage and weather gates decide whether air is even on the table."
            />
            <WorkflowRow
              n={4}
              icon={<PulseIcon className="h-5 w-5" />}
              title="Capacity signal cross-check"
              body="The ranked list is enriched with cached capacity signals (beds available, source, last-updated). If a candidate has no capacity hit, or the known bed count is below the cohort size, it is marked 'call to confirm' so the coordinator can verify verbally."
            />
            <WorkflowRow
              n={5}
              icon={<ClockIcon className="h-5 w-5" />}
              title="Composite rank + rationale"
              body="Capability score (×100) minus transport minutes yields the final order. Each candidate carries a rationale line explaining which rules fired and which capabilities matched — surfaced to the coordinator and persisted with the case record."
            />
          </ol>
        </Card>
      </section>

      {/* 5. Verified Clinical RAG & GV100 Protocol Graph */}
      <section className="mx-auto mt-20 max-w-5xl px-4 md:px-8">
        <SectionLabel tone="accent">05 — Verified Clinical RAG &amp; Safety Architecture</SectionLabel>
        <h2 className="mt-2 font-display text-[26px] font-semibold tracking-tight text-ink-900 md:text-[32px]">
          IBM Docling, Qwen3-8B, 3× GV100 Graph &amp; Flightline Verification Gate
        </h2>
        <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-ink-500">
          Beyond transfer ranking, Triaggent runs an offline-indexed, SHA-256-audited clinical
          retrieval and fail-closed claim verification pipeline built for FDA 21st Century Cures Act
          §3060 Non-Device CDS transparency:
        </p>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <Card padding="md">
            <SectionLabel>Corpus &amp; Dual Embeddings</SectionLabel>
            <h3 className="mt-2 font-display text-[17px] font-semibold text-ink-900">
              103 Authoritative Documents (IBM Docling + JATS/HTML)
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-600">
              4,616 exact-offset passages (479,032 words) spanning ABA Referral Guidelines, U.S. DoD JTS
              Burn/Inhalation/Airway/PFC CPGs, MDH Burn Surge Orders, HHS CHEMM chemical decon
              protocols, CMS EMTALA Appendix V, Minnesota Statutes §144.604/144.606, and peer-reviewed
              burn literature — cross-linked via FP16 <span className="font-mono">Qwen3-Embedding-8B</span>{" "}
              semantic neighbors and BM25 hybrid RRF retrieval.
            </p>
          </Card>
          <Card padding="md">
            <SectionLabel>GV100 Clinical Graph &amp; Verification Gate</SectionLabel>
            <h3 className="mt-2 font-display text-[17px] font-semibold text-ink-900">
              6,896 Nodes · 5,058 Verbatim-Verified Edges
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-600">
              Extracted across 3× NVIDIA Quadro GV100 32GB GPUs with grammar-constrained JSON and
              exact-span offset auditing (rejecting 211 ungrounded triples). Every IBM Granite draft
              claim and AST-replayed fluid resuscitation calculation passes deterministic safety guards
              and isolated quote verification — or is withheld from clinical display.
            </p>
          </Card>
        </div>
      </section>

      {/* 6. Disclaimer */}
      <section className="mx-auto mt-20 max-w-5xl px-4 md:px-8">
        <Card padding="lg" className="border-warn-100 bg-warn-50/40">
          <div className="flex items-start gap-3">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-warn-700" />
            <div>
              <h3 className="font-display text-[16px] font-semibold text-ink-900">
                Decision support, not a clinical substitute
              </h3>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-600">
                Triaggent ranks and suggests; the coordinating clinician
                decides. Transport times are modeled estimates. The air model
                does not imply aircraft, crew, weather, or receiving-center
                availability. Capacity signals are cached and should be
                verbally confirmed before any transfer. This is a demo build;
                it is not a medical device and is not for clinical use.
              </p>
            </div>
          </div>
        </Card>
      </section>

      {/* CTA */}
      <section className="mx-auto mt-20 max-w-5xl px-4 pb-20 md:px-8">
        <Card variant="callout" padding="lg" className="md:flex md:items-center md:justify-between md:gap-8">
          <div>
            <SectionLabel tone="accent">See it applied to a case</SectionLabel>
            <h2 className="mt-3 font-display text-[26px] font-semibold tracking-tight text-ink-900 md:text-[28px]">
              Try the engine on a sample intake.
            </h2>
            <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-ink-500">
              Enter age, TBSA, mechanism, and location. The rationale panel
              shows which rules fired and how transport time was selected.
            </p>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3 md:mt-0">
            <ButtonLink
              href="/intake"
              variant="emergency"
              size="lg"
              trailingIcon={<ArrowRightIcon className="h-5 w-5" />}
            >
              Start triage
            </ButtonLink>
            <ButtonLink href="/" variant="secondary" size="lg">
              Back to home
            </ButtonLink>
          </div>
        </Card>
      </section>

      <footer className="border-t border-ink-100 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-[12px] text-ink-400 md:px-8">
          <span>&copy; {new Date().getFullYear()} Triaggent · coordination decision support</span>
          <span>Methodology reflects ABA referral criteria · demo build, not for clinical use</span>
        </div>
      </footer>
    </main>
  );
}

function CriteriaItem({ title, body }: { title: string; body: string }) {
  return (
    <li className="flex gap-3">
      <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emergency-50 text-emergency-700">
        <CheckIcon className="h-3 w-3" />
      </span>
      <div>
        <h4 className="font-display text-[14px] font-semibold text-ink-900">{title}</h4>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-500">{body}</p>
      </div>
    </li>
  );
}

function WeightRow({
  label,
  weight,
  tone,
  detail,
}: {
  label: string;
  weight: number;
  tone: "emergency" | "warn" | "info" | "neutral";
  detail: string;
}) {
  return (
    <li className="flex items-start justify-between gap-3 border-b border-ink-100 pb-3 last:border-0 last:pb-0">
      <div className="flex-1">
        <div className="font-display text-[14px] font-semibold text-ink-900">{label}</div>
        <div className="mt-0.5 text-[12px] leading-relaxed text-ink-500">{detail}</div>
      </div>
      <Badge tone={tone} size="sm" className="shrink-0">
        +{weight}
      </Badge>
    </li>
  );
}

function BulletRow({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
      <span className="leading-relaxed">{children}</span>
    </li>
  );
}

function WorkflowRow({
  n,
  icon,
  title,
  body,
}: {
  n: number;
  icon: ReactNode;
  title: string;
  body: string;
}) {
  return (
    <li className="flex gap-4">
      <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink-900 text-white">
        <span className="font-display text-[15px] font-semibold tabular-nums">{n}</span>
        <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-emergency-600 text-white ring-2 ring-white">
          <span className="scale-75">{icon}</span>
        </span>
      </div>
      <div className="flex-1 pt-1">
        <h3 className="font-display text-[16px] font-semibold text-ink-900">{title}</h3>
        <p className="mt-1 text-[14px] leading-relaxed text-ink-500">{body}</p>
      </div>
    </li>
  );
}
