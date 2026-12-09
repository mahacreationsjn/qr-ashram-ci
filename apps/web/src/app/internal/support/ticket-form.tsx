"use client";

import { useActionState } from "react";
import { submitSupportTicket } from "./actions";
import type { SupportTicketState } from "./actions";

const INITIAL: SupportTicketState = { status: "idle" };

export function SupportTicketForm() {
  const [state, formAction, pending] = useActionState(
    submitSupportTicket,
    INITIAL
  );

  if (state.status === "success") {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl font-bold text-emerald-600">
          ✓
        </div>
        <h2 className="text-lg font-semibold text-emerald-800">
          Ticket submitted
        </h2>
        <p className="mt-1 text-sm text-emerald-700">
          Reference:{" "}
          <code className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-mono">
            {state.ticketRef}
          </code>
        </p>
        <p className="mt-2 text-xs text-emerald-600">
          Logged as a system alert and recorded in the audit log.
        </p>
        <a
          href="/internal/support"
          className="mt-4 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
        >
          File another ticket
        </a>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-5">
      <fieldset className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <legend className="text-sm font-semibold text-charcoal px-1">
          Ticket Details
        </legend>

        <div className="mt-4 space-y-4">
          {/* Subject */}
          <label className="block">
            <span className="text-sm font-medium text-slate-700">
              Subject <span className="text-red-500">*</span>
            </span>
            <input
              name="subject"
              type="text"
              required
              minLength={5}
              maxLength={200}
              placeholder="Brief summary of the issue"
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
            />
          </label>

          {/* Category + Priority in a grid */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                Category <span className="text-red-500">*</span>
              </span>
              <select
                name="category"
                required
                defaultValue=""
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
              >
                <option value="" disabled>
                  Select…
                </option>
                <option value="billing">Billing</option>
                <option value="access">Access / Auth</option>
                <option value="data">Data / RLS</option>
                <option value="performance">Performance</option>
                <option value="other">Other</option>
              </select>
            </label>

            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                Priority <span className="text-red-500">*</span>
              </span>
              <select
                name="priority"
                required
                defaultValue="medium"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </label>
          </div>

          {/* School ID (optional) */}
          <label className="block">
            <span className="text-sm font-medium text-slate-700">
              School UUID{" "}
              <span className="text-xs font-normal text-slate-400">
                (optional — leave blank for platform-wide issues)
              </span>
            </span>
            <input
              name="school_id"
              type="text"
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              pattern="[0-9a-fA-F\-]{36}"
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
            />
          </label>

          {/* Description */}
          <label className="block">
            <span className="text-sm font-medium text-slate-700">
              Description <span className="text-red-500">*</span>
            </span>
            <textarea
              name="description"
              required
              minLength={20}
              maxLength={4000}
              rows={6}
              placeholder="Describe the issue in detail. Include steps to reproduce, expected behaviour, and any relevant IDs."
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
            />
          </label>
        </div>
      </fieldset>

      {/* Error */}
      {state.status === "error" && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {state.error}
        </p>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-institutional-indigo px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-institutional-indigo/90 disabled:opacity-50"
        >
          {pending ? "Submitting…" : "Submit Ticket →"}
        </button>
      </div>
    </form>
  );
}
