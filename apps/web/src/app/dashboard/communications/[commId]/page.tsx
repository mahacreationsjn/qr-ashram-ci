import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Mail,
  MessageSquare,
  Smartphone,
  Users,
  Eye,
} from "lucide-react";
import { getCommunicationDetail } from "@/lib/data/communications";

function ChannelLabel({ channel }: { channel: string }) {
  switch (channel) {
    case "sms":
      return (
        <span className="inline-flex items-center gap-1 text-sm text-charcoal">
          <Smartphone className="h-4 w-4 text-gray-inst" /> SMS
        </span>
      );
    case "email":
      return (
        <span className="inline-flex items-center gap-1 text-sm text-charcoal">
          <Mail className="h-4 w-4 text-gray-inst" /> Email
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-sm text-charcoal">
          <MessageSquare className="h-4 w-4 text-gray-inst" /> In-App
        </span>
      );
  }
}

export default async function MessageDetailPage({
  params,
}: {
  params: Promise<{ commId: string }>;
}) {
  const { commId } = await params;
  const msg = await getCommunicationDetail(commId);

  if (!msg) {
    notFound();
  }

  const recipients = msg.recipients;

  const deliveredCount = recipients.filter((r) => r.delivered).length;
  const readCount = recipients.filter((r) => r.read_at).length;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/communications"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-charcoal">{msg.title}</h1>
            {msg.status === "sent" ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                <CheckCircle2 className="h-3 w-3" /> Sent
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-600">
                <Clock className="h-3 w-3" /> Draft
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-gray-inst">
            Sent by {msg.sent_by_name} ·{" "}
            {msg.sent_at
              ? new Date(msg.sent_at).toLocaleString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
              : "Draft"}
          </p>
        </div>
      </div>

      {/* Delivery summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">
            {recipients.length}
          </p>
          <p className="text-xs text-gray-inst">Recipients</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-emerald-700">
            {deliveredCount}
          </p>
          <p className="text-xs text-emerald-600">Delivered</p>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-blue-700">{readCount}</p>
          <p className="text-xs text-blue-600">Read</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">
            {recipients.length > 0
              ? Math.round((readCount / recipients.length) * 100)
              : 0}
            %
          </p>
          <p className="text-xs text-gray-inst">Read Rate</p>
        </div>
      </div>

      {/* Message metadata */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
              Target
            </p>
            <p className="mt-1 text-sm text-charcoal">{msg.target_label}</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
              Channel
            </p>
            <div className="mt-1">
              <ChannelLabel channel={msg.channel} />
            </div>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
              Created
            </p>
            <p className="mt-1 text-sm text-charcoal">
              {new Date(msg.created_at).toLocaleString("en-IN")}
            </p>
          </div>
        </div>
      </div>

      {/* Message body */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-3 text-lg font-semibold text-charcoal">
          Message Content
        </h2>
        <div className="whitespace-pre-wrap text-sm text-charcoal leading-relaxed">
          {msg.body}
        </div>
      </div>

      {/* Recipients list */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-gray-200 px-6 py-4">
          <Users className="h-5 w-5 text-gray-inst" />
          <h2 className="text-lg font-semibold text-charcoal">
            Recipients ({recipients.length})
          </h2>
        </div>
        <div className="divide-y divide-gray-100">
          {recipients.map((recipient) => (
            <div
              key={recipient.id}
              className="flex items-center justify-between px-6 py-3"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-brand/10 text-xs font-semibold text-indigo-brand">
                  {recipient.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")}
                </div>
                <div>
                  <p className="text-sm font-medium text-charcoal">
                    {recipient.name}
                  </p>
                  <p className="text-xs text-gray-inst capitalize">
                    {recipient.role}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {recipient.delivered ? (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                    <CheckCircle2 className="h-3 w-3" /> Delivered
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-gray-inst">
                    <Clock className="h-3 w-3" /> Pending
                  </span>
                )}
                {recipient.read_at ? (
                  <span className="inline-flex items-center gap-1 text-xs text-blue-600">
                    <Eye className="h-3 w-3" />{" "}
                    {new Date(recipient.read_at).toLocaleTimeString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                ) : (
                  <span className="text-xs text-gray-300">Unread</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
