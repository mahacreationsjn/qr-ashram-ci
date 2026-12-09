const painPoints = [
  {
    title: "Bloated legacy ERPs",
    description:
      "Schools pay for broad software suites that are expensive to adopt, rigid to configure, and poorly matched to the daily operating rhythm of smaller institutions.",
  },
  {
    title: "Fragmented record systems",
    description:
      "Attendance, fees, identity, and parent communication often live in separate tools, which creates duplication, blind spots, and operational debt.",
  },
  {
    title: "Connectivity gaps at critical touchpoints",
    description:
      "Gate entries, classroom routines, and office workflows cannot stop when network quality drops. Institutional systems need continuity, not best-case assumptions.",
  },
];

export function LandingProblemStatement() {
  return (
    <section className="landing-section" aria-labelledby="problem-statement-heading">
      <div className="flex flex-col gap-5 md:max-w-3xl">
        <span className="landing-kicker">Problem Statement</span>
        <h2 id="problem-statement-heading" className="landing-heading">
          Why schools outgrow legacy ERP stacks before they become truly governed.
        </h2>
        <p className="landing-copy">
          QR-Ashram is built around the operational constraints of Indian schools,
          especially where affordability, staffing density, and intermittent
          connectivity shape the real daily workflow.
        </p>
      </div>

      <div className="mt-10 grid gap-5 lg:grid-cols-3">
        {painPoints.map((item, index) => (
          <article key={item.title} className="landing-card bg-white">
            <div className="flex items-center gap-4">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-brand text-sm font-semibold text-white">
                0{index + 1}
              </span>
              <h3 className="text-xl font-semibold text-indigo-brand">{item.title}</h3>
            </div>
            <p className="mt-5 text-base leading-7 text-gray-inst">{item.description}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
