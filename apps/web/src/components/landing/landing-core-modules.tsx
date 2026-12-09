const modules = [
  {
    title: "Dashboard",
    description: "Central control surface for metrics, alerts, and administrative visibility.",
  },
  {
    title: "Students",
    description: "Identity, enrollment, records, and governed profile management across the institution.",
  },
  {
    title: "Staff",
    description: "Teacher and operator administration with role-aware assignments and searchability.",
  },
  {
    title: "Attendance",
    description: "QR-driven attendance logs and registers structured for daily operational throughput.",
  },
  {
    title: "Fees",
    description: "Basic ledgers, dues tracking, and collection workflows designed for v1.0 discipline.",
  },
  {
    title: "Parents",
    description: "Communication hub for messages, notices, and institutional broadcast surfaces.",
  },
];

export function LandingCoreModules() {
  return (
    <section className="landing-section" aria-labelledby="core-modules-heading">
      <div className="flex flex-col gap-5 md:max-w-3xl">
        <span className="landing-kicker">v1.0 Module Proof</span>
        <h2 id="core-modules-heading" className="landing-heading">
          Core modules for daily operations, not abstract roadmap theater.
        </h2>
        <p className="landing-copy">
          The first release focuses on the minimum institutional operating system
          a school needs every day. Each surface exists because it is operationally
          mandatory, not because it makes for a broader feature list.
        </p>
      </div>

      <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {modules.map((module) => (
          <article key={module.title} className="landing-card bg-white">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-xl font-semibold text-indigo-brand">{module.title}</h3>
              <span className="rounded-full border border-saffron/40 bg-saffron/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-saffron">
                Active
              </span>
            </div>
            <p className="mt-4 text-base leading-7 text-gray-inst">{module.description}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
