"use client";

import { useActionState, useState } from "react";
import { changeEnrollmentStatus } from "../actions";

const STATUS_COLORS: Record<string, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800",
  LEFT: "bg-red-100 text-red-800",
  SUSPENDED: "bg-amber-100 text-amber-800",
};

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Active",
  LEFT: "Left",
  SUSPENDED: "Suspended",
};

const ALLOWED_NEXT_STATUSES: Record<string, string[]> = {
  ACTIVE: ["SUSPENDED", "LEFT"],
  SUSPENDED: ["ACTIVE"],
  LEFT: [],
};

export function StatusChangeForm({
  studentId,
  currentStatus,
  currentReason,
  currentDate,
}: {
  studentId: string;
  currentStatus: string;
  currentReason: string | null;
  currentDate: string | null;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState("");
  const [state, formAction, isPending] = useActionState(changeEnrollmentStatus, {});

  const badgeColor = STATUS_COLORS[currentStatus] ?? "bg-slate-100 text-slate-600";
  const nextStatuses = ALLOWED_NEXT_STATUSES[currentStatus] ?? [];
  const selectedStatusValue = selectedStatus || nextStatuses[0] || "";
  const requiresReason = selectedStatusValue === "LEFT" || selectedStatusValue === "SUSPENDED";

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-charcoal mb-4">
        Enrollment Status
      </h2>

      <div className="flex items-center gap-3">
        <span className={`inline-flex rounded-full px-3 py-1 text-sm font-medium ${badgeColor}`}>
          {currentStatus}
        </span>
        {currentReason && (
          <span className="text-sm text-gray-inst">— {currentReason}</span>
        )}
        {currentDate && (
          <span className="text-xs text-gray-inst">
            ({new Date(currentDate).toLocaleDateString("en-IN")})
          </span>
        )}
      </div>

      {!isOpen ? (
        <button
          type="button"
          onClick={() => {
            setSelectedStatus(nextStatuses[0] ?? "");
            setIsOpen(true);
          }}
          disabled={nextStatuses.length === 0}
          className="mt-4 inline-flex items-center rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-gray-50"
        >
          Change Status
        </button>
      ) : (
        <form action={formAction} className="mt-4 space-y-3 rounded-lg border border-gray-200 bg-gray-50/50 p-4">
          <input type="hidden" name="profileId" value={studentId} />

          {nextStatuses.length === 0 ? (
            <p className="text-sm text-gray-inst">
              No further lifecycle transitions are allowed from {currentStatus}.
            </p>
          ) : (
            <>
              <div>
                <label className="text-xs font-medium text-gray-inst uppercase">New Status</label>
                <select
                  name="enrollmentStatus"
                  required
                  value={selectedStatusValue}
                  onChange={(event) => setSelectedStatus(event.target.value)}
                  className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                >
                  {nextStatuses.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABELS[status] ?? status}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-gray-inst uppercase">Reason</label>
                <textarea
                  name="reason"
                  defaultValue={currentReason ?? ""}
                  required={requiresReason}
                  rows={2}
                  className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  placeholder="Reason for status change…"
                />
                {requiresReason && (
                  <p className="mt-1 text-xs text-amber-700">
                    Reason is required when moving to Suspended or Left.
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs font-medium text-gray-inst uppercase">Effective Date</label>
                <input
                  type="date"
                  name="statusDate"
                  defaultValue={currentDate ?? new Date().toISOString().slice(0, 10)}
                  className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
            </>
          )}

          {state.error && (
            <p className="text-sm text-red-600">{state.error}</p>
          )}

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isPending || nextStatuses.length === 0}
              className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech disabled:opacity-50"
            >
              {isPending ? "Updating…" : "Update Status"}
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!isOpen && nextStatuses.length === 0 && (
        <p className="mt-3 text-xs text-gray-inst">
          Lifecycle is terminal for this student status.
        </p>
      )}
    </div>
  );
}
