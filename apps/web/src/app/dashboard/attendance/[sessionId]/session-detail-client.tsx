"use client";

import Link from "next/link";
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  FileText,
  User,
} from "lucide-react";
import { finalizeSession, type AttendanceActionState } from "../actions";

type AttendanceSessionDetailView = {
  id: string;
  class_name: string;
  section: string;
  session_date: string;
  session_type: "regular" | "exam" | "event";
  status: "open" | "finalized";
  marked_by_name: string;
  marked_at: string | null;
  records: Array<{
    id: string;
    student_name: string;
    roll_number: string | null;
    status_id: number;
    marked_at: string | null;
    remarks: string | null;
  }>;
  logs: Array<{
    id: string;
    record_student: string;
    previous_status: number;
    new_status: number;
    changed_by_name: string;
    changed_at: string;
    reason: string | null;
  }>;
};

const BADGE_COLORS: Record<string, string> = {
  P: "bg-emerald-100 text-emerald-800",
  A: "bg-red-100 text-red-800",
  L: "bg-amber-100 text-amber-800",
  H: "bg-amber-100 text-amber-800",
  E: "bg-blue-100 text-blue-800",
};

const STATUS_MAP: Record<number, { code: string; label: string }> = {
  1: { code: "P", label: "Present" },
  2: { code: "A", label: "Absent" },
  3: { code: "L", label: "Late" },
  4: { code: "H", label: "Half-Day" },
  5: { code: "E", label: "Excused" },
};

export function SessionDetailClient({
  session,
}: {
  session: AttendanceSessionDetailView;
}) {
  const router = useRouter();
  const [finalizeState, finalizeAction, isFinalizePending] = useActionState<
    AttendanceActionState,
    FormData
  >(finalizeSession, {});

  useEffect(() => {
    if (finalizeState.success) {
      router.refresh();
    }
  }, [finalizeState.success, router]);

  const isFinalized = session.status === "finalized";
  const presentCount = session.records.filter((record) => record.status_id === 1).length;
  const absentCount = session.records.filter(
    (record) => record.status_id === 2 || record.status_id === 5
  ).length;
  const attendanceRate = session.records.length > 0
    ? Math.round((presentCount / session.records.length) * 100)
    : 0;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/attendance"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-charcoal">
              {session.class_name}
              {session.section ? ` — ${session.section}` : ""}
            </h1>
            {isFinalized ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                <Lock className="h-3 w-3" /> Finalized
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                <Clock className="h-3 w-3" /> Open
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-gray-inst">
            {new Date(session.session_date).toLocaleDateString("en-IN", {
              weekday: "long",
              day: "2-digit",
              month: "long",
              year: "numeric",
            })}{" "}
            · {session.session_type} · Marked by {session.marked_by_name}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">{session.records.length}</p>
          <p className="text-xs text-gray-inst">Total</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-emerald-700">{presentCount}</p>
          <p className="text-xs text-emerald-600">Present</p>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-red-700">{absentCount}</p>
          <p className="text-xs text-red-600">Absent / Excused</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-amber-700">{attendanceRate}%</p>
          <p className="text-xs text-amber-600">Attendance Rate</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-charcoal">Attendance Records</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">#</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">Student</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">Roll No.</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">Status</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">Time</th>
                <th className="hidden px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst sm:table-cell">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {session.records.map((record, index) => {
                const status = STATUS_MAP[record.status_id] ?? {
                  code: "?",
                  label: "Unknown",
                };

                return (
                  <tr key={record.id} className="transition-colors hover:bg-gray-50">
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-inst">{index + 1}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-brand/10 text-xs font-semibold text-indigo-brand">
                          {record.student_name
                            .split(" ")
                            .map((name) => name[0])
                            .join("")}
                        </div>
                        <span className="text-sm font-medium text-charcoal">{record.student_name}</span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-charcoal">{record.roll_number ?? "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGE_COLORS[status.code] ?? "bg-gray-100 text-gray-700"}`}>
                        {status.code} — {status.label}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-inst">
                      {record.marked_at
                        ? new Date(record.marked_at).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                        : "—"}
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-xs text-gray-inst sm:table-cell">
                      {record.remarks ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {session.logs.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="border-b border-gray-200 px-6 py-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-charcoal">
              <FileText className="h-5 w-5 text-gray-inst" />
              Audit Trail
            </h2>
          </div>
          <div className="divide-y divide-gray-100">
            {session.logs.map((log) => {
              const previous = STATUS_MAP[log.previous_status];
              const next = STATUS_MAP[log.new_status];

              return (
                <div key={log.id} className="flex items-start gap-4 px-6 py-4">
                  <div className="mt-1 flex h-7 w-7 items-center justify-center rounded-full bg-gray-100">
                    <User className="h-3.5 w-3.5 text-gray-inst" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm text-charcoal">
                      <span className="font-medium">{log.changed_by_name}</span>{" "}
                      changed <span className="font-medium">{log.record_student}</span> from{" "}
                      <span className={`inline-flex rounded-full px-1.5 py-0.5 text-xs font-medium ${BADGE_COLORS[previous?.code ?? ""] ?? "bg-gray-100 text-gray-700"}`}>
                        {previous?.label ?? "Unknown"}
                      </span>{" "}
                      to{" "}
                      <span className={`inline-flex rounded-full px-1.5 py-0.5 text-xs font-medium ${BADGE_COLORS[next?.code ?? ""] ?? "bg-gray-100 text-gray-700"}`}>
                        {next?.label ?? "Unknown"}
                      </span>
                    </p>
                    {log.reason && (
                      <p className="mt-0.5 text-xs italic text-gray-inst">&ldquo;{log.reason}&rdquo;</p>
                    )}
                    <p className="mt-1 text-xs text-gray-inst">{new Date(log.changed_at).toLocaleString("en-IN")}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!isFinalized && (
        <div className="flex justify-end gap-3">
          {finalizeState.error && (
            <p className="self-center text-sm text-red-600">{finalizeState.error}</p>
          )}
          {finalizeState.success && (
            <p className="self-center text-sm text-emerald-600">Session finalized.</p>
          )}
          <form action={finalizeAction}>
            <input type="hidden" name="sessionId" value={session.id} />
            <button
              type="submit"
              disabled={isFinalizePending}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {isFinalizePending ? "Finalizing..." : "Finalize Session"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
