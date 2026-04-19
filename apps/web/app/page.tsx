import { IntakeForm } from "./intake/IntakeForm";

export default function Home() {
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-3xl px-6 py-10">
        <header className="mb-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/triaggent-logo-and-name.svg"
            alt="Triaggent"
            className="h-16 w-auto"
          />
          <p className="mt-1 text-sm text-slate-500">
            Autonomous burn referral agent · enter clinical parameters · get ranked centers
          </p>
        </header>
        <IntakeForm />
      </div>
    </main>
  );
}
