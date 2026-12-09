import Link from "next/link";
import { ArrowLeft, Download, CheckCircle2, Clock, Send, Eye } from "lucide-react";
import { getCommunicationsReport } from "@/lib/data/reports";
import { requireSchoolAdminReport } from "../access";

export default async function CommunicationsReportPage() {
  await requireSchoolAdminReport();
  const { stats: s, byChannel, recent } = await getCommunicationsReport();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard/reports"
            className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-charcoal">
              Communication Log
            </h1>
            <p className="mt-1 text-sm text-gray-inst">
              Message delivery and engagement analytics
            </p>
          </div>
        </div>
        <a
          href="/api/reports/export?type=communications"
          className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm text-charcoal shadow-sm transition-colors hover:bg-gray-50"
        >
          <Download className="h-4 w-4" /> Export CSV
        </a>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <div className="flex items-center justify-center gap-1">
            <Send className="h-4 w-4 text-gray-inst" />
          </div>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {s.total_sent}
          </p>
          <p className="text-xs text-gray-inst">Messages Sent</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">
            {s.total_recipients}
          </p>
          <p className="text-xs text-gray-inst">Total Recipients</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-emerald-700">
            {s.delivery_rate}%
          </p>
          <p className="text-xs text-emerald-600">Delivery Rate</p>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-blue-700">{s.read_rate}%</p>
          <p className="text-xs text-blue-600">Read Rate</p>
        </div>
      </div>

      {/* By channel */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-charcoal">
            Channel Breakdown
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
            <tr>
              <th className="px-6 py-3">Channel</th>
              <th className="px-6 py-3 text-center">Sent</th>
              <th className="px-6 py-3 text-center">Delivered</th>
              <th className="px-6 py-3 text-center">Read</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {byChannel.map((row) => (
              <tr key={row.channel} className="hover:bg-gray-50">
                <td className="px-6 py-3 font-medium text-charcoal">
                  {row.channel}
                </td>
                <td className="px-6 py-3 text-center text-charcoal">
                  {row.sent}
                </td>
                <td className="px-6 py-3 text-center text-emerald-600">
                  {row.delivered}
                </td>
                <td className="px-6 py-3 text-center text-blue-600">
                  {row.read}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Recent messages */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-charcoal">
            Recent Messages
          </h2>
        </div>
        <div className="divide-y divide-gray-100">
          {recent.map((msg) => (
            <div key={msg.title} className="px-6 py-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-medium text-charcoal">
                    {msg.title}
                  </p>
                  <p className="mt-0.5 text-xs text-gray-inst">
                    {msg.target} · {msg.channel} ·{" "}
                    {new Date(msg.sent_at).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span className="flex items-center gap-1 text-emerald-600">
                    <CheckCircle2 className="h-3 w-3" /> {msg.delivered}/
                    {msg.recipients}
                  </span>
                  <span className="flex items-center gap-1 text-blue-600">
                    <Eye className="h-3 w-3" /> {msg.read}/{msg.recipients}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
