import { getPaymentReconciliation } from "./actions";
import { IndianRupee, AlertTriangle, CheckCircle2 } from "lucide-react";

function statusColor(status: string) {
  switch (status) {
    case "completed":
      return "bg-emerald-100 text-emerald-700";
    case "running":
      return "bg-blue-100 text-blue-700";
    case "failed":
      return "bg-red-100 text-red-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

function severityColor(severity: string) {
  switch (severity) {
    case "critical":
      return "bg-red-100 text-red-700";
    case "high":
      return "bg-amber-100 text-amber-700";
    case "medium":
      return "bg-yellow-100 text-yellow-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

export default async function PaymentsPage() {
  const result = await getPaymentReconciliation();

  if ("error" in result) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        {result.error}
      </div>
    );
  }

  const { runs, issues } = result.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-charcoal">Payment Reconciliation</h1>
        <p className="mt-1 text-sm text-slate-500">
          Recent reconciliation runs and unresolved billing issues.
        </p>
      </div>

      {/* Reconciliation Runs */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-200 px-6 py-4">
          <IndianRupee className="h-4 w-4 text-slate-400" />
          <h2 className="text-base font-semibold text-charcoal">
            Reconciliation Runs
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-6 py-3">Started</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3">Completed</th>
              <th className="px-6 py-3">Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {runs.length === 0 && (
              <tr>
                <td colSpan={4} className="px-6 py-8 text-center text-slate-400">
                  No reconciliation runs yet.
                </td>
              </tr>
            )}
            {runs.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-6 py-3 text-slate-700">
                  {new Date(r.started_at).toLocaleString("en-IN")}
                </td>
                <td className="px-6 py-3">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${statusColor(r.status)}`}
                  >
                    {r.status}
                  </span>
                </td>
                <td className="px-6 py-3 text-slate-500">
                  {r.completed_at
                    ? new Date(r.completed_at).toLocaleString("en-IN")
                    : "—"}
                </td>
                <td className="max-w-xs truncate px-6 py-3 text-xs text-red-600">
                  {r.error_message ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Open Issues */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-200 px-6 py-4">
          <AlertTriangle className="h-4 w-4 text-amber-500" />
          <h2 className="text-base font-semibold text-charcoal">
            Unresolved Issues
          </h2>
          {issues.length === 0 && (
            <span className="ml-auto flex items-center gap-1 text-xs text-emerald-600">
              <CheckCircle2 className="h-3.5 w-3.5" /> All clear
            </span>
          )}
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-6 py-3">Issue Code</th>
              <th className="px-6 py-3">Severity</th>
              <th className="px-6 py-3">School</th>
              <th className="px-6 py-3">Payment</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {issues.length === 0 && (
              <tr>
                <td colSpan={4} className="px-6 py-8 text-center text-slate-400">
                  No unresolved issues.
                </td>
              </tr>
            )}
            {issues.map((i) => (
              <tr key={i.id} className="hover:bg-slate-50">
                <td className="px-6 py-3 font-mono text-xs text-charcoal">
                  {i.issue_code}
                </td>
                <td className="px-6 py-3">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${severityColor(i.severity)}`}
                  >
                    {i.severity}
                  </span>
                </td>
                <td className="px-6 py-3 font-mono text-xs text-slate-500">
                  {i.school_id.slice(0, 8)}…
                </td>
                <td className="px-6 py-3 font-mono text-xs text-slate-500">
                  {i.payment_id ? `${i.payment_id.slice(0, 12)}…` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
