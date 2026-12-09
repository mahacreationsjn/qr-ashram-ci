import Link from "next/link";
import {
  IndianRupee,
  Plus,
  Search,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ArrowUpRight,
  XCircle,
} from "lucide-react";
import { getLedgers } from "@/lib/data/fees";

const STATUS_CONFIG = {
  paid: {
    label: "Paid",
    bg: "bg-emerald-100",
    text: "text-emerald-800",
    icon: CheckCircle2,
  },
  partial: {
    label: "Partial",
    bg: "bg-amber-100",
    text: "text-amber-800",
    icon: ArrowUpRight,
  },
  pending: {
    label: "Pending",
    bg: "bg-gray-100",
    text: "text-gray-700",
    icon: Clock,
  },
  overdue: {
    label: "Overdue",
    bg: "bg-red-100",
    text: "text-red-800",
    icon: AlertTriangle,
  },
  cancelled: {
    label: "Cancelled",
    bg: "bg-slate-200",
    text: "text-slate-700",
    icon: XCircle,
  },
};

export default async function FeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const status = typeof sp.status === "string" ? sp.status : "";
  const type = typeof sp.type === "string" ? sp.type : "";

  const ledgers = await getLedgers({ q, status, type });

  const totalDemand = ledgers.reduce((s, l) => s + l.final_amount, 0);
  const totalCollected = ledgers.reduce((s, l) => s + l.paid_amount, 0);
  const overdueCount = ledgers.filter((l) => l.status === "overdue").length;
  const collectionRate =
    totalDemand > 0 ? Math.round((totalCollected / totalDemand) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Fee Management</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Track fee demands, payments, and collection rates
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/dashboard/fees/create"
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white shadow hover:bg-indigo-brand/90 transition-colors"
          >
            <Plus className="h-4 w-4" /> Create Fee
          </Link>
          <Link
            href="/dashboard/fees/collect"
            className="inline-flex items-center gap-2 rounded-lg bg-saffron px-4 py-2 text-sm font-medium text-charcoal shadow hover:bg-saffron/90 transition-colors"
          >
            <IndianRupee className="h-4 w-4" /> Collect Payment
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
            Total Demand
          </p>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            ₹{totalDemand.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-emerald-600">
            Collected
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            ₹{totalCollected.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
            Collection Rate
          </p>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {collectionRate}%
          </p>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-red-600">
            Overdue
          </p>
          <p className="mt-1 text-2xl font-bold text-red-700">{overdueCount}</p>
        </div>
      </div>

      {/* Filters */}
      <form method="get" className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-inst" />
          <input
            type="text"
            name="q"
            defaultValue={q}
            placeholder="Search by student or fee type..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-10 pr-4 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          />
        </div>
        <select
          name="status"
          defaultValue={status}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
        >
          <option value="">All Statuses</option>
          <option value="paid">Paid</option>
          <option value="partial">Partial</option>
          <option value="pending">Pending</option>
          <option value="overdue">Overdue</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <select
          name="type"
          defaultValue={type}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
        >
          <option value="">All Fee Types</option>
          <option value="Tuition">Tuition</option>
          <option value="Lab Fee">Lab Fee</option>
          <option value="Library Fee">Library Fee</option>
        </select>
        <button
          type="submit"
          className="inline-flex items-center justify-center rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-brand/90"
        >
          Apply Filters
        </button>
      </form>

      {/* Ledger Table */}
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
            <tr>
              <th className="px-4 py-3">Student</th>
              <th className="px-4 py-3">Fee Type</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3 text-right">Paid</th>
              <th className="px-4 py-3">Due Date</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Balance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {ledgers.map((ledger) => {
              const cfg = STATUS_CONFIG[ledger.status] ?? STATUS_CONFIG.pending;
              const StatusIcon = cfg.icon;
              const balance = ledger.balance_due;
              return (
                <tr
                  key={ledger.id}
                  className="hover:bg-gray-50 transition-colors"
                >
                  <td className="px-4 py-3">
                    <Link
                      href={`/dashboard/fees/${ledger.id}`}
                      className="font-medium text-indigo-brand hover:underline"
                    >
                      {ledger.student_name}
                    </Link>
                    <p className="text-xs text-gray-inst">
                      {ledger.class_name}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-charcoal">{ledger.fee_type}</td>
                  <td className="px-4 py-3 text-right font-medium text-charcoal">
                    ₹{ledger.amount.toLocaleString("en-IN")}
                    {ledger.final_amount !== ledger.amount && (
                      <p className="text-xs font-normal text-blue-700">
                        Final ₹{ledger.final_amount.toLocaleString("en-IN")}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-charcoal">
                    ₹{ledger.paid_amount.toLocaleString("en-IN")}
                  </td>
                  <td className="px-4 py-3 text-charcoal">
                    {new Date(ledger.due_date).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${cfg.bg} ${cfg.text}`}
                    >
                      <StatusIcon className="h-3 w-3" />
                      {cfg.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-medium">
                    {balance > 0 ? (
                      <span className="text-red-600">
                        ₹{balance.toLocaleString("en-IN")}
                      </span>
                    ) : (
                      <span className="text-emerald-600">₹0</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {ledgers.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-inst">
                  No fee records found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
