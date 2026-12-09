const spineLayers = [
  {
    title: "Identity and access spine",
    description:
      "Multi-tenant access control, QR-linked profiles, and role-aware governance for students, staff, and operators.",
  },
  {
    title: "Operational event surfaces",
    description:
      "Attendance, fee actions, parent communication, and reporting share a disciplined event model instead of siloed feature islands.",
  },
  {
    title: "Sync and reporting foundation",
    description:
      "Offline-first touchpoints and structured reporting keep schools functional during disruptions and auditable afterward.",
  },
];

const pluginStages = ["v1.1 Payments", "v1.2 Mobile", "v1.3 Plugins", "v1.5 Network Governance"];

export function LandingSolutionArchitecture() {
  return (
    <section className="landing-section" aria-labelledby="solution-architecture-heading">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(22rem,0.9fr)] lg:items-start">
        <div>
          <span className="landing-kicker">Solution Architecture</span>
          <h2 id="solution-architecture-heading" className="landing-heading mt-5">
            Platform spine, governed plugins, and one institutional identity across many surfaces.
          </h2>
          <p className="landing-copy mt-5">
            The core architecture is intentionally sequenced. Schools start with
            the mandatory operational spine, then activate adjacent capabilities
            without losing control of data ownership, workflow boundaries, or
            governance discipline.
          </p>

          <div className="mt-8 space-y-4">
            {spineLayers.map((layer) => (
              <div key={layer.title} className="landing-card bg-white/90">
                <h3 className="text-lg font-semibold text-indigo-brand">{layer.title}</h3>
                <p className="mt-2 text-base leading-7 text-gray-inst">{layer.description}</p>
              </div>
            ))}
          </div>
        </div>

        <aside className="landing-panel bg-white">
          <div className="rounded-3xl border border-indigo-brand/10 bg-ivory p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-saffron">
              Spine Sequence
            </p>
            <div className="mt-5 space-y-4">
              <div className="rounded-2xl bg-indigo-brand px-5 py-4 text-white">
                <p className="text-sm font-semibold uppercase tracking-[0.2em] text-saffron/90">
                  v1.0 Active Build
                </p>
                <p className="mt-2 text-lg font-semibold">Identity, Attendance, Fees, Parents, Reporting</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {pluginStages.map((item) => (
                  <div key={item} className="rounded-2xl border border-indigo-brand/10 bg-white px-4 py-4 text-sm font-medium text-slate-tech">
                    {item}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-6 rounded-3xl border border-saffron/30 bg-saffron/10 p-5 text-sm leading-7 text-slate-tech">
            QR and RFID are treated as a system primitive, which means one
            identity layer can support gates, attendance, ledgers, and future
            operational plugins without rework.
          </div>
        </aside>
      </div>
    </section>
  );
}
