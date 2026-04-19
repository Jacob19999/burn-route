import Link from "next/link";
import { IntakeForm } from "./IntakeForm";
import { TopBar } from "../components/ui";

// Intake shell — single-column clinical command view. The TopBar renders
// only when Clerk is disabled (demo mode); the Clerk shell provides its
// own header, so we skip rendering another top bar to avoid doubling up.

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export default function IntakePage() {
  return (
    <main className="min-h-screen bg-canvas">
      {!CLERK_ENABLED && (
        <TopBar
          rightSlot={
            <Link
              href="/"
              className="hidden rounded-full border border-ink-100 bg-white px-3 py-1 text-[11px] font-semibold text-ink-500 hover:text-ink-900 md:inline-block"
            >
              Exit
            </Link>
          }
        />
      )}
      <div className="mx-auto max-w-5xl px-4 py-6 md:px-8 md:py-10">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-eyebrow text-emergency-700">
              Case intake
            </div>
            <h1 className="mt-2 font-display text-[28px] font-semibold leading-tight tracking-tight text-ink-900 md:text-[34px]">
              New burn transfer case
            </h1>
            <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-ink-500">
              No patient identifiers required. Use age, location, TBSA, and
              mechanism only. Triaggent will rank regional centers the moment
              you submit.
            </p>
          </div>
        </div>
        <IntakeForm />
      </div>
    </main>
  );
}
