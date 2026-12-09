import Link from "next/link";
import {
  MessageSquare,
  Plus,
  Send,
  Mail,
  Smartphone,
  Users,
  CheckCircle2,
  AlertTriangle,
  Clock,
} from "lucide-react";
import { getCommunications, getCommunicationSummary } from "@/lib/data/communications";

type ParentsSearchParams = {
  channel?: string;
  status?: string;
  target?: string;
};

function ChannelIcon({ channel }: { channel: string }) {
  switch (channel) {
    case "sms":
      return <Smartphone className="h-3.5 w-3.5" />;
    case "email":
      return <Mail className="h-3.5 w-3.5" />;
    default:
      return <MessageSquare className="h-3.5 w-3.5" />;
  }
}

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case "sent":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-3 w-3" /> Sent
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
          <AlertTriangle className="h-3 w-3" /> Failed
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
          <Clock className="h-3 w-3" /> Draft
        </span>
      );
  }
}

function TargetBadge({ type, label }: { type: string; label: string }) {
  const colors: Record<string, string> = {
    all: "bg-blue-100 text-blue-800",
    class: "bg-indigo-100 text-indigo-800",
    role: "bg-purple-100 text-purple-800",
    individual: "bg-gray-100 text-gray-800",
  };
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${colors[type] ?? colors.individual}`}
    >
      {label}
    </span>
  );
}

export default async function ParentsPage({
  searchParams,
}: {
  searchParams?: Promise<ParentsSearchParams> | ParentsSearchParams;
}) {
  const params = (await searchParams) ?? {};
  const channelFilter = (params.channel ?? "").trim();
  const statusFilter = (params.status ?? "").trim();
  const targetFilter = (params.target ?? "").trim();

  const [communications, summary] = await Promise.all([
    getCommunications({
      channel: channelFilter || undefined,
      status: statusFilter || undefined,
      target: targetFilter || undefined,
    }),
    getCommunicationSummary(),
  ]);

  const SUMMARY_CARDS = [
    {
      label: "Total Sent",
      value: summary.totalSent,
      icon: Send,
      color: "text-blue-600 bg-blue-50",
    },
    {
      label: "Draft",
      value: summary.draftCount,
      icon: Clock,
      color: "text-amber-600 bg-amber-50",
    },
    {
      label: "Recipients Reached",
      value: summary.totalRecipients,
      icon: Users,
      color: "text-emerald-600 bg-emerald-50",
    },
    {
      label: "Read Rate",
      value: summary.readRate,
      icon: CheckCircle2,
      color: "text-indigo-600 bg-indigo-50",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Communications</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Broadcast messages to parents, staff, and students
          </p>
        </div>
        <Link
          href="/dashboard/communications/compose"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          <Plus className="h-4 w-4" />
          Compose Message
        </Link>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {SUMMARY_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-gray-inst">
                  {card.label}
                </span>
                <div className={`rounded-lg p-2 ${card.color}`}>
                  <Icon className="h-5 w-5" />
                </div>
              </div>
              <p className="mt-3 text-3xl font-bold text-charcoal">
                {card.value}
              </p>
            </div>
          );
        })}
      </div>

      {/* Filter bar */}
      <form method="get" className="flex flex-col gap-3 sm:flex-row">
        <select
          name="channel"
          defaultValue={params.channel ?? ""}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Channels</option>
          <option value="in_app">In-App</option>
          <option value="sms">SMS</option>
          <option value="email">Email</option>
        </select>
        <select
          name="status"
          defaultValue={params.status ?? ""}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Status</option>
          <option value="sent">Sent</option>
          <option value="draft">Draft</option>
          <option value="failed">Failed</option>
        </select>
        <select
          name="target"
          defaultValue={params.target ?? ""}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Targets</option>
          <option value="all">All Parents</option>
          <option value="class">By Class</option>
          <option value="individual">Individual</option>
        </select>
        <button
          type="submit"
          className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          Apply Filters
        </button>
      </form>

      {/* Messages list */}
      <div className="space-y-3">
        {communications.length === 0 && (
          <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-inst">
            No communications found.
          </div>
        )}
        {communications.map((comm) => (
          <Link
            key={comm.id}
            href={`/dashboard/communications/${comm.id}`}
            className="group block rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition-all hover:border-saffron hover:shadow-md"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-charcoal truncate group-hover:text-indigo-brand transition-colors">
                    {comm.title}
                  </h3>
                  <StatusBadge status={comm.status} />
                </div>
                <p className="mt-1 text-sm text-gray-inst line-clamp-2">
                  {comm.body}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <TargetBadge type={comm.target_type} label={comm.target_label} />
                  <span className="inline-flex items-center gap-1 text-xs text-gray-inst">
                    <ChannelIcon channel={comm.channel} />
                    {comm.channel === "in_app"
                      ? "In-App"
                      : comm.channel.toUpperCase()}
                  </span>
                  <span className="text-xs text-gray-inst">
                    by {comm.sent_by_name}
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-4 text-xs text-gray-inst sm:flex-col sm:items-end sm:gap-1">
                {comm.sent_at ? (
                  <span>
                    {new Date(comm.sent_at).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                ) : (
                  <span className="italic">Not sent</span>
                )}
                {comm.recipient_count > 0 && (
                  <span>
                    {comm.delivered_count}/{comm.recipient_count} delivered ·{" "}
                    {comm.read_count} read
                  </span>
                )}
              </div>
            </div>
          </Link>
        ))}
      </div>

      {/* Footer */}
      <p className="text-xs text-gray-inst">
        Showing {communications.length} communication(s)
      </p>
    </div>
  );
}
