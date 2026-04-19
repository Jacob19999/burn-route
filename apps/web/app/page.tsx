import Link from "next/link";
import { TopBar, Card, ButtonLink, SectionLabel, Badge } from "./components/ui";
import { ArrowRightIcon, FlameIcon, MapPinIcon, PulseIcon, ClockIcon, ShieldIcon } from "./components/ui";

// Landing / marketing surface for Triaggent. Mirrors the top-left card
// in the graphic-design handoff: calm clinical hero, three-step workflow
// list, dual CTAs (emergency orange + secondary), map preview at the
// bottom as supporting evidence (not the hero).
//
// The <TopBar> only renders in demo mode. When Clerk is enabled the
// root layout (clerk-shell.tsx) already mounts an equivalent header
// with sign-in controls; rendering a second one here produced a
// double-stacked header on /.
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default function Home() {
  return (
    <main className="min-h-screen bg-canvas">
      {!CLERK_ENABLED && (
        <TopBar
          rightSlot={
            <Link
              href="/admin"
              className="hidden rounded-full border border-ink-100 bg-white px-3 py-1 text-[11px] font-semibold text-ink-500 hover:text-ink-900 md:inline-block"
            >
              Admin
            </Link>
          }
        />
      )}

      {/* Hero */}
      <section className="mx-auto max-w-7xl px-4 pt-10 md:px-8 md:pt-16">
        <div className="grid gap-8 md:grid-cols-[1.1fr_1fr] md:gap-12">
          <div className="flex flex-col justify-center">
            <SectionLabel tone="accent">Clinical command interface</SectionLabel>
            <h1 className="mt-4 font-display text-[36px] font-semibold leading-[1.05] tracking-tight text-ink-900 md:text-[56px]">
              Burn transfer
              <br />
              recommendation
              <br />
              <span className="text-emergency-600">
                in under 90 seconds.
                <sup className="ml-0.5 text-[0.5em] font-medium text-ink-400">*</sup>
              </span>
            </h1>
            <p className="mt-2 max-w-xl text-[12px] leading-relaxed text-ink-400 md:text-[13px]">
              *Typical turnaround; complex cases may take longer.
            </p>
            <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-ink-500 md:text-[17px]">
              Enter location, TBSA, mechanism, and age. Triaggent ranks regional
              burn centers by ABA criteria, live capacity, and transport time —
              and places the calls so you don&rsquo;t have to.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <ButtonLink
                href="/intake"
                variant="emergency"
                size="lg"
                trailingIcon={<ArrowRightIcon className="h-5 w-5" />}
              >
                Start emergency triage
              </ButtonLink>
              <ButtonLink href="/methodology" variant="secondary" size="lg">
                ABA Methodology
              </ButtonLink>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <Badge tone="go" size="sm">ABA-weighted</Badge>
              <Badge tone="info" size="sm">Live bed capacity</Badge>
              <Badge tone="neutral" size="sm">Auditable</Badge>
            </div>
          </div>

          {/* Right: numbered workflow card */}
          <Card variant="elevated" padding="lg" className="self-start">
            <SectionLabel>How it works</SectionLabel>
            <ol className="mt-4 space-y-5">
              <WorkflowStep
                n={1}
                icon={<FlameIcon className="h-5 w-5" />}
                title="Apply ABA criteria"
                body="Enter age, burn percent, and clinical details. Triaggent only shows ABA-verified, capability-matched centers."
              />
              <WorkflowStep
                n={2}
                icon={<PulseIcon className="h-5 w-5" />}
                title="Check capacity"
                body="Live bed signals, cached within minutes. Degraded signals auto-trigger a transfer-coordinator call."
              />
              <WorkflowStep
                n={3}
                icon={<MapPinIcon className="h-5 w-5" />}
                title="Recommend route + center"
                body="Ranked by ABA match, capacity confidence, and ground + air transport time to the patient's location."
              />
            </ol>
          </Card>
        </div>
      </section>

      {/* Secondary: audience / trust */}
      <section className="mx-auto mt-20 max-w-7xl px-4 md:px-8">
        <div className="grid gap-4 md:grid-cols-3">
          <Card padding="md">
            <div className="flex items-center gap-2">
              <ShieldIcon className="h-4 w-4 text-go-600" />
              <SectionLabel>Designed for</SectionLabel>
            </div>
            <p className="mt-3 font-display text-[20px] font-semibold text-ink-900">
              Rural EDs & EMS
            </p>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-500">
              One-screen intake. No EHR integration. Works from a laptop or an
              iPad in the ambulance bay.
            </p>
          </Card>
          <Card padding="md">
            <div className="flex items-center gap-2">
              <ClockIcon className="h-4 w-4 text-nav-700" />
              <SectionLabel>Time-critical</SectionLabel>
            </div>
            <p className="mt-3 font-display text-[20px] font-semibold text-ink-900">
              &lt; 90 second decision
            </p>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-500">
              Replaces phone trees and stale capability lists with a single,
              auditable recommendation.
            </p>
          </Card>
          <Card padding="md">
            <div className="flex items-center gap-2">
              <PulseIcon className="h-4 w-4 text-emergency-600" />
              <SectionLabel>Always on</SectionLabel>
            </div>
            <p className="mt-3 font-display text-[20px] font-semibold text-ink-900">
              Graceful degradation
            </p>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-500">
              When signals go stale, Triaggent surfaces the next best option and
              tells you why — never a blank screen.
            </p>
          </Card>
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto mt-20 max-w-7xl px-4 pb-20 md:px-8">
        <Card variant="callout" padding="lg" className="md:flex md:items-center md:justify-between md:gap-8">
          <div>
            <SectionLabel tone="accent">Ready when seconds matter</SectionLabel>
            <h2 className="mt-3 font-display text-[26px] font-semibold tracking-tight text-ink-900 md:text-[32px]">
              Run your first triage now.
            </h2>
            <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-ink-500">
              No patient identifiers required. Use age, location, TBSA, and
              mechanism only.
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
          </div>
        </Card>
      </section>

      <footer className="border-t border-ink-100 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-[12px] text-ink-400 md:px-8">
          <span>&copy; {new Date().getFullYear()} Triaggent · clinical command interface</span>
          <span>Demo build · not for clinical use</span>
        </div>
      </footer>
    </main>
  );
}

function WorkflowStep({
  n,
  icon,
  title,
  body,
}: {
  n: number;
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <li className="flex gap-4">
      <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink-900 text-white">
        <span className="font-display text-[15px] font-semibold tabular-nums">{n}</span>
        <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-emergency-600 text-white ring-2 ring-white">
          <span className="scale-75">{icon}</span>
        </span>
      </div>
      <div className="flex-1 pt-0.5">
        <h3 className="font-display text-[16px] font-semibold text-ink-900">{title}</h3>
        <p className="mt-1 text-[14px] leading-relaxed text-ink-500">{body}</p>
      </div>
    </li>
  );
}
