import { getFeatureFlags } from "./actions";
import { Flag, CheckCircle2, XCircle } from "lucide-react";

export default async function FlagsPage() {
  const result = await getFeatureFlags();

  if ("error" in result) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        {result.error}
      </div>
    );
  }

  const flags = result.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-charcoal">Feature Flags</h1>
        <p className="mt-1 text-sm text-slate-500">
          Per-tenant feature flags. Toggle state via server actions.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-200 px-6 py-4">
          <Flag className="h-4 w-4 text-slate-400" />
          <h2 className="text-base font-semibold text-charcoal">All Flags</h2>
          <span className="ml-auto text-xs text-slate-400">
            {flags.length} flags
          </span>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-6 py-3">Flag Key</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3">Tenant</th>
              <th className="px-6 py-3">Description</th>
              <th className="px-6 py-3">Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {flags.length === 0 && (
              <tr>
                <td colSpan={5} className="px-6 py-8 text-center text-slate-400">
                  No feature flags configured.
                </td>
              </tr>
            )}
            {flags.map((f) => (
              <tr key={f.id} className="hover:bg-slate-50">
                <td className="px-6 py-3 font-mono text-xs text-charcoal">
                  {f.flag_key}
                </td>
                <td className="px-6 py-3">
                  {f.enabled ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" /> On
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">
                      <XCircle className="h-3 w-3" /> Off
                    </span>
                  )}
                </td>
                <td className="px-6 py-3 font-mono text-xs text-slate-500">
                  {f.tenant_id.slice(0, 8)}…
                </td>
                <td className="max-w-xs truncate px-6 py-3 text-xs text-slate-500">
                  {f.description ?? "—"}
                </td>
                <td className="px-6 py-3 text-xs text-slate-400">
                  {new Date(f.updated_at).toLocaleDateString("en-IN")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
