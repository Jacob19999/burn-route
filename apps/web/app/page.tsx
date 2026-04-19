import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen bg-white">
      {/* Hero */}
      <section className="border-b border-slate-100 bg-gradient-to-b from-slate-50 to-white">
        <div className="mx-auto max-w-5xl px-6 py-20 md:py-28">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/triaggent-logo-and-name.svg"
            alt="Triaggent"
            className="h-20 w-auto md:h-24"
          />
          <h1 className="mt-10 max-w-3xl text-4xl font-semibold leading-tight tracking-tight text-slate-900 md:text-5xl">
            The autonomous burn-care referral agent.
          </h1>
          <p className="mt-5 max-w-2xl text-lg text-slate-600">
            Enter clinical parameters. Triaggent ranks regional burn centers by
            capability, real-time bed capacity, and transport time — and places
            the calls so you don&rsquo;t have to.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/intake"
              className="rounded-md bg-burn-700 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-burn-900"
            >
              Start a triage
            </Link>
            <a
              href="#how-it-works"
              className="rounded-md border border-slate-200 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              How it works
            </a>
          </div>
        </div>
      </section>

      {/* What it does */}
      <section id="how-it-works" className="mx-auto max-w-5xl px-6 py-20">
        <h2 className="text-2xl font-semibold text-slate-900">
          From referring ED to accepting burn center, in minutes.
        </h2>
        <div className="mt-10 grid gap-8 md:grid-cols-3">
          <Step
            n="1"
            title="Capture"
            body="A referring clinician enters TBSA, depth, age, airway involvement, and ZIP. No EHR integration required."
          />
          <Step
            n="2"
            title="Rank"
            body="Triaggent scores every regional center on ABA capability, live bed capacity, and ground/air transport time from the patient's location."
          />
          <Step
            n="3"
            title="Place the call"
            body="The agent calls the top-ranked center to confirm acceptance, logs the conversation, and returns a verified destination."
          />
        </div>
      </section>

      {/* Who it's for */}
      <section className="border-t border-slate-100 bg-slate-50">
        <div className="mx-auto max-w-5xl px-6 py-20">
          <h2 className="text-2xl font-semibold text-slate-900">Built for the moments that count.</h2>
          <p className="mt-4 max-w-2xl text-slate-600">
            Burn transfer decisions still happen over phone trees and outdated
            capability lists. Triaggent replaces that with a single, auditable
            workflow — designed for rural EDs, EMS dispatch, and regional burn
            networks.
          </p>
          <div className="mt-8">
            <Link
              href="/intake"
              className="rounded-md bg-burn-700 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-burn-900"
            >
              Try the intake form
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-100">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-xs text-slate-500">
          <span>&copy; {new Date().getFullYear()} Triaggent</span>
          <span>Demo build &middot; not for clinical use</span>
        </div>
      </footer>
    </main>
  );
}

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <div>
      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-burn-700 text-sm font-semibold text-white">
        {n}
      </div>
      <h3 className="mt-4 text-lg font-semibold text-slate-900">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{body}</p>
    </div>
  );
}
