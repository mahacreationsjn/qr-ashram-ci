import { getPlatformAnalytics } from "./actions";
import { Building2, Users, GraduationCap, IndianRupee } from "lucide-react";

function fmt(n: number) {
  return new Intl.NumberFormat("en-IN").format(n);
}

function fmtCurrency(n: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n / 100); // stored in paise
}

export default async function AnalyticsPage() {
  const result = await getPlatformAnalytics();

  if ("error" in result) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        {result.error}
      </div>
    );
  }

  const {
    totalSchools,
    activeSubscriptions,
    trialSchools,
    totalStudents,
    totalStaff,
    feesCollectedAllTime,
    recentSignups,
  } = result.data;

  const KPI_CARDS = [
    {
      label: "Total Schools",
      value: fmt(totalSchools),
      icon: Building2,
      color: "bg-indigo-50 border-indigo-200 text-indigo-700",
      iconColor: "text-indigo-500",
    },
    {
      label: "Active / Trial",
      value: `${fmt(activeSubscriptions)} / ${fmt(trialSchools)}`,
      icon: Building2,
      color: "bg-emerald-50 border-emerald-200 text-emerald-700",
      iconColor: "text-emerald-500",
    },
    {
      label: "Total Students",
      value: fmt(totalStudents),
      icon: GraduationCap,
      color: "bg-amber-50 border-amber-200 text-amber-700",
      iconColor: "text-amber-500",
    },
    {
      label: "Total Staff",
      value: fmt(totalStaff),
      icon: Users,
      color: "bg-slate-50 border-slate-200 text-slate-700",
      iconColor: "text-slate-500",
    },
    {
      label: "Fees Collected",
      value: fmtCurrency(feesCollectedAllTime),
      icon: IndianRupee,
      color: "bg-saffron/10 border-saffron/30 text-saffron",
      iconColor: "text-saffron",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-charcoal">Platform Analytics</h1>
        <p className="mt-1 text-sm text-slate-500">
          Read-only. All views are recorded in the audit log.
        </p>
      </div>

      {/* KPI grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {KPI_CARDS.map(({ label, value, icon: Icon, color, iconColor }) => (
          <div
            key={label}
            className={`rounded-xl border p-4 shadow-sm ${color}`}
          >
            <Icon className={`mb-2 h-5 w-5 ${iconColor}`} />
            <p className="text-xl font-bold">{value}</p>
            <p className="mt-0.5 text-xs opacity-80">{label}</p>
          </div>
        ))}
      </div>

      {/* Recent sign-ups */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-charcoal">
            Recent School Sign-ups
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-6 py-3">School</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3">Joined</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {recentSignups.length === 0 && (
              <tr>
                <td colSpan={3} className="px-6 py-8 text-center text-slate-400">
                  No schools yet.
                </td>
              </tr>
            )}
            {recentSignups.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="px-6 py-3 font-medium text-charcoal">{s.name}</td>
                <td className="px-6 py-3">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${s.subscription_status === "active"
                        ? "bg-emerald-100 text-emerald-700"
                        : s.subscription_status === "trial"
                          ? "bg-amber-100 text-amber-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                  >
                    {s.subscription_status}
                  </span>
                </td>
                <td className="px-6 py-3 text-slate-500">
                  {new Date(s.created_at).toLocaleDateString("en-IN")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
