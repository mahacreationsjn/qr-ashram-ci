import Link from "next/link";
import { isDemoModeAllowed } from "@/lib/demo";

const heroPillars = [
  "Public entry for school administrators, teachers, and governing bodies",
  "QR identity as a system primitive for attendance and institutional records",
  "Built for Tier-2 and Tier-3 Indian schools that need structure before sprawl",
];

const heroSignals = [
  { label: "Target market", value: "K-12 schools across Tier-2 and Tier-3 India" },
  { label: "Operational scope", value: "Students, Staff, Attendance, Fees, Parents" },
  { label: "Governance model", value: "Platform Spine with phased plugin activation" },
];

export function LandingHero() {
  return (
    <section className="landing-shell relative overflow-hidden py-14 md:py-20" aria-labelledby="landing-hero-heading">
      <div className="absolute inset-x-10 top-0 -z-10 h-48 rounded-full bg-saffron/12 blur-3xl" />
      <div className="absolute right-0 top-20 -z-10 h-72 w-72 rounded-full bg-indigo-brand/8 blur-3xl" />

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.8fr)] lg:items-center">
        <div>
          <span className="landing-kicker">The Digital Spine of Institutional Governance</span>
          <h1
            id="landing-hero-heading"
            className="mt-6 max-w-4xl text-4xl font-semibold tracking-[-0.04em] text-indigo-brand md:text-6xl"
          >
            Governance-grade school operations without the bloat of a legacy ERP.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-tech">
            QR-Ashram gives schools a disciplined operating core for identity,
            attendance, fee ledgers, parent communication, and reporting while
            keeping the public entry path simple and institutional.
          </p>

          <ul className="mt-8 grid gap-3 text-sm text-charcoal md:grid-cols-3">
            {heroPillars.map((item) => (
              <li key={item} className="landing-card border-indigo-brand/10 bg-white/85 px-4 py-4">
                {item}
              </li>
            ))}
          </ul>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/login"
              className="rounded-full bg-indigo-brand px-7 py-3 text-center text-sm font-semibold text-white transition-colors hover:bg-slate-tech"
            >
              Sign In
            </Link>
            {isDemoModeAllowed() && (
              <form action="/auth/demo" method="POST">
                <button
                  type="submit"
                  className="w-full rounded-full border border-saffron bg-saffron/10 px-7 py-3 text-sm font-semibold text-indigo-brand transition-colors hover:bg-saffron/20 sm:w-auto"
                >
                  Try Demo
                </button>
              </form>
            )}
          </div>
        </div>

        <aside className="landing-panel bg-indigo-brand text-white">
          <div className="flex items-center justify-between border-b border-white/10 pb-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-saffron/90">
                Governance Frame
              </p>
              <h2 className="mt-2 text-2xl font-semibold">Institutional by design</h2>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {Array.from({ length: 6 }).map((_, index) => (
                <span
                  key={index}
                  className="h-3 w-3 rounded-sm bg-white/80"
                  aria-hidden="true"
                />
              ))}
            </div>
          </div>

          <dl className="mt-6 space-y-5">
            {heroSignals.map((signal) => (
              <div key={signal.label} className="border-b border-white/10 pb-5 last:border-b-0 last:pb-0">
                <dt className="text-xs font-semibold uppercase tracking-[0.2em] text-saffron/90">
                  {signal.label}
                </dt>
                <dd className="mt-2 text-base leading-7 text-white/88">{signal.value}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>
    </section>
  );
}
