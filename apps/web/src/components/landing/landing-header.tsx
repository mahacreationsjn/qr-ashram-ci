import Link from "next/link";

export function LandingHeader() {
  return (
    <header className="landing-shell pt-6 md:pt-8">
      <div className="flex items-center justify-between gap-4 rounded-full border border-indigo-brand/10 bg-white/90 px-4 py-3 shadow-[0_12px_40px_rgba(31,42,68,0.08)] backdrop-blur sm:px-6">
        <div>
          <div className="text-sm font-semibold uppercase tracking-[0.24em] text-saffron">
            QR-Ashram
          </div>
          <p className="text-sm text-gray-inst">
            Institutional governance for K-12 schools
          </p>
        </div>
        <Link
          href="/login"
          className="rounded-full bg-indigo-brand px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-tech"
        >
          Sign In
        </Link>
      </div>
    </header>
  );
}
