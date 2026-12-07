const roadmapStages = [
  {
    version: "v1.0",
    title: "Platform Spine Activation",
    status: "Active Build",
    description: "Operational foundation across dashboard, students, staff, attendance, fees, and parents.",
  },
  {
    version: "v1.1",
    title: "Payments and Subscription Layer",
    status: "Specified",
    description: "Institutional plans, billing automation, GST invoicing, and Razorpay-backed state management.",
  },
  {
    version: "v1.2",
    title: "Flutter Mobile Access",
    status: "Specified",
    description: "Native mobile access for gate security, teachers, parents, and offline-first field operations.",
  },
  {
    version: "v1.3",
    title: "Plugin Architecture Framework",
    status: "Specified",
    description: "Governed extension model with capability declarations, event boundaries, and UI injection zones.",
  },
  {
    version: "v1.5",
    title: "Institutional Network Governance",
    status: "Specified",
    description: "Multi-school trust and franchise oversight with centralized policies and network reporting.",
  },
];

export function LandingRoadmap() {
  return (
    <section className="landing-section" aria-labelledby="roadmap-heading">
      <div className="flex flex-col gap-5 md:max-w-3xl">
        <span className="landing-kicker">Roadmap</span>
        <h2 id="roadmap-heading" className="landing-heading">
          A phased platform roadmap with a clear operational sequence.
        </h2>
        <p className="landing-copy">
          The roadmap is activation-governed. Each version extends the same core
          institutional spine rather than forking into disconnected product lines.
        </p>
      </div>

      <div className="mt-10 grid gap-4 lg:grid-cols-5">
        {roadmapStages.map((stage) => (
          <article key={stage.version} className="landing-card flex flex-col bg-white">
            <div className="flex items-center justify-between gap-4">
              <span className="text-2xl font-semibold tracking-[-0.04em] text-indigo-brand">
                {stage.version}
              </span>
              <span className="rounded-full border border-indigo-brand/10 bg-ivory px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-slate-tech">
                {stage.status}
              </span>
            </div>
            <h3 className="mt-5 text-lg font-semibold text-indigo-brand">{stage.title}</h3>
            <p className="mt-3 text-sm leading-7 text-gray-inst">{stage.description}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
