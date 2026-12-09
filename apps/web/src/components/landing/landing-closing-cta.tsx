import Link from "next/link";
import { isDemoModeAllowed } from "@/lib/demo";

export function LandingClosingCta() {
  return (
    <section className="landing-shell py-16 md:py-24">
      <div className="landing-panel bg-gradient-to-br from-indigo-brand via-slate-tech to-indigo-brand text-white">
        <span className="text-xs font-semibold uppercase tracking-[0.24em] text-saffron/90">
          Public Entry
        </span>
        <h2 className="mt-5 max-w-3xl text-3xl font-semibold tracking-[-0.03em] md:text-4xl">
          Bring discipline to daily school operations before complexity becomes permanent.
        </h2>
        <p className="mt-5 max-w-2xl text-base leading-8 text-white/84">
          Keep the public route simple, move authenticated users into the platform,
          and let decision-makers evaluate the governance model through a safe demo path.
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link
            href="/login"
            className="rounded-full bg-white px-7 py-3 text-center text-sm font-semibold text-indigo-brand transition-colors hover:bg-ivory"
          >
            Sign In
          </Link>
          {isDemoModeAllowed() && (
            <form action="/auth/demo" method="POST">
              <button
                type="submit"
                className="w-full rounded-full border border-saffron/70 bg-saffron/10 px-7 py-3 text-sm font-semibold text-white transition-colors hover:bg-saffron/20 sm:w-auto"
              >
                Try Demo
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
