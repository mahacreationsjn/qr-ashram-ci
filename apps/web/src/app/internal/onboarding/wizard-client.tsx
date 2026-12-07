"use client";

import { useActionState } from "react";
import { onboardSchool } from "./actions";
import type { OnboardSchoolState } from "./actions";

const STEPS = ["School Details", "Admin User", "Classes & Plan", "Confirm"];

const INITIAL: OnboardSchoolState = { status: "idle" };

export function OnboardingWizardClient() {
  const [state, formAction, pending] = useActionState(onboardSchool, INITIAL);

  if (state.status === "success") {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 text-2xl font-bold">
          ✓
        </div>
        <h2 className="text-lg font-semibold text-emerald-800">
          School onboarded successfully
        </h2>
        <p className="mt-1 text-sm text-emerald-700">
          <span className="font-medium">{state.schoolName}</span> has been
          created. School ID:{" "}
          <code className="rounded bg-emerald-100 px-1 py-0.5 text-xs">
            {state.schoolId}
          </code>
        </p>
        <p className="mt-3 text-xs text-emerald-600">
          This action has been recorded in the audit log.
        </p>
        <a
          href="/internal/onboarding"
          className="mt-4 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
        >
          Onboard another school
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Step indicator (visual only — form is single-submit) */}
      <ol className="flex gap-1">
        {STEPS.map((s, i) => (
          <li
            key={s}
            className="flex flex-1 flex-col items-center gap-1 text-center"
          >
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${i === 0
                  ? "bg-institutional-indigo text-white"
                  : "bg-slate-200 text-slate-500"
                }`}
            >
              {i + 1}
            </span>
            <span className="hidden text-xs text-slate-500 sm:block">{s}</span>
          </li>
        ))}
      </ol>

      <form action={formAction} className="space-y-5">
        {/* ── School Details ── */}
        <fieldset className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <legend className="text-sm font-semibold text-charcoal px-1">
            1 · School Details
          </legend>
          <div className="mt-4 space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                School name <span className="text-red-500">*</span>
              </span>
              <input
                name="school_name"
                type="text"
                required
                maxLength={120}
                placeholder="e.g. QR Ashram School, Varanasi"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
              />
            </label>
          </div>
        </fieldset>

        {/* ── Admin User ── */}
        <fieldset className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <legend className="text-sm font-semibold text-charcoal px-1">
            2 · First Admin User
          </legend>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                Full name <span className="text-red-500">*</span>
              </span>
              <input
                name="admin_full_name"
                type="text"
                required
                maxLength={120}
                placeholder="e.g. Ramesh Kumar"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                Email <span className="text-red-500">*</span>
              </span>
              <input
                name="admin_email"
                type="email"
                required
                placeholder="admin@school.com"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
              />
            </label>
          </div>
        </fieldset>

        {/* ── Classes & Plan ── */}
        <fieldset className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <legend className="text-sm font-semibold text-charcoal px-1">
            3 · Classes & Subscription Plan
          </legend>
          <div className="mt-4 space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                Default classes{" "}
                <span className="text-xs font-normal text-slate-400">
                  (comma-separated, optional)
                </span>
              </span>
              <input
                name="default_classes"
                type="text"
                placeholder="e.g. Class 1, Class 2, Class 3"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
              />
            </label>

            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                Plan <span className="text-red-500">*</span>
              </span>
              <select
                name="plan"
                required
                defaultValue="trial"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-institutional-indigo focus:outline-none focus:ring-1 focus:ring-institutional-indigo"
              >
                <option value="trial">Trial</option>
                <option value="standard">Standard</option>
                <option value="premium">Premium</option>
              </select>
            </label>
          </div>
        </fieldset>

        {/* Error */}
        {state.status === "error" && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {state.error}
          </p>
        )}

        {/* Submit */}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={pending}
            className="rounded-lg bg-institutional-indigo px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-institutional-indigo/90 disabled:opacity-50"
          >
            {pending ? "Creating school…" : "Onboard School →"}
          </button>
        </div>
      </form>
    </div>
  );
}
