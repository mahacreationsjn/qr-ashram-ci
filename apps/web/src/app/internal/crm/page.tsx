import { getLeads } from "./actions";
import { Users, StickyNote } from "lucide-react";

function statusColor(status: string) {
  switch (status) {
    case "active":
      return "bg-emerald-100 text-emerald-700";
    case "trial":
      return "bg-amber-100 text-amber-700";
    case "churned":
      return "bg-red-100 text-red-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

export default async function CrmPage() {
  const result = await getLeads();

  if ("error" in result) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        {result.error}
      </div>
    );
  }

  const { leads, notes } = result.data;

  // Build a map of school_id → latest note
  const noteMap = new Map<string, string>();
  for (const n of notes) {
    if (!noteMap.has(n.school_id)) noteMap.set(n.school_id, n.note);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-charcoal">CRM &amp; Leads</h1>
        <p className="mt-1 text-sm text-slate-500">
          School leads pipeline. Notes stored as CRM-sourced system alerts.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-200 px-6 py-4">
          <Users className="h-4 w-4 text-slate-400" />
          <h2 className="text-base font-semibold text-charcoal">School Leads</h2>
          <span className="ml-auto text-xs text-slate-400">{leads.length} leads</span>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-6 py-3">School</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3">Joined</th>
              <th className="px-6 py-3">Latest Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leads.length === 0 && (
              <tr>
                <td colSpan={4} className="px-6 py-8 text-center text-slate-400">
                  No leads yet.
                </td>
              </tr>
            )}
            {leads.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="px-6 py-3 font-medium text-charcoal">{l.name}</td>
                <td className="px-6 py-3">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${statusColor(l.subscription_status)}`}
                  >
                    {l.subscription_status}
                  </span>
                </td>
                <td className="px-6 py-3 text-slate-500">
                  {new Date(l.created_at).toLocaleDateString("en-IN")}
                </td>
                <td className="max-w-xs truncate px-6 py-3 text-xs text-slate-500">
                  {noteMap.get(l.id) ? (
                    <span className="inline-flex items-center gap-1">
                      <StickyNote className="h-3 w-3 text-amber-400" />
                      {noteMap.get(l.id)}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
