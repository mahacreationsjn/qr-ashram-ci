const trustSignals = [
  "Supabase-backed multi-tenant architecture with strict tenant isolation",
  "Row-level security and role-based access control as first-order platform rules",
  "Audit-friendly operational data for attendance, communication, and financial actions",
  "Policy-aware posture for retention, privacy controls, and institutional reporting",
];

export function LandingTrustSecurity() {
  return (
    <section className="landing-section" aria-labelledby="trust-security-heading">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,0.95fr)_minmax(20rem,1.05fr)] lg:items-center">
        <div className="landing-panel bg-indigo-brand text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-saffron/90">
            Trust and Security
          </p>
          <h2 id="trust-security-heading" className="mt-4 text-3xl font-semibold tracking-[-0.03em]">
            Built for institutional scrutiny, not casual SaaS tolerance.
          </h2>
          <p className="mt-5 text-base leading-7 text-white/82">
            Schools, networks, and governing bodies need systems that support
            accountability. QR-Ashram is framed as a governance surface first,
            which changes how permissions, records, and future expansion are handled.
          </p>
        </div>

        <div className="grid gap-4">
          {trustSignals.map((item) => (
            <div key={item} className="landing-card bg-white">
              <p className="text-base leading-7 text-slate-tech">{item}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
