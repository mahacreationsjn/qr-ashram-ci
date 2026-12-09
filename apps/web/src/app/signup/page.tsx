"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { createSchoolAndAdmin, type SignupState } from "./actions";
import { PaymentTrustBlock } from "@/components/compliance/payment-trust-block";
import { COMPLIANCE_IDENTITY_LINE } from "@/lib/compliance";

const SCHOOL_TYPES = [
  "Primary School",
  "Secondary School",
  "Higher Secondary",
  "K-12",
  "Gurukul",
  "Madrassa",
  "Other",
];

const STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
  "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
  "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab",
  "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Delhi", "Jammu & Kashmir", "Ladakh", "Puducherry",
  "Chandigarh", "Andaman & Nicobar", "Dadra & Nagar Haveli", "Lakshadweep",
];

export default function SignupPage() {
  const [state, formAction, isPending] = useActionState<SignupState, FormData>(
    createSchoolAndAdmin,
    {}
  );
  const [step, setStep] = useState(1);

  function fieldError(name: string) {
    return state.fieldErrors?.[name];
  }

  const inputClass =
    "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-charcoal shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron";
  const labelClass = "block text-sm font-medium text-charcoal";
  const errorClass = "mt-1 text-xs text-red-600";

  return (
    <main className="flex min-h-screen items-center justify-center bg-ivory px-4 py-12">
      <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-indigo-brand">QR-Ashram</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Create your institution — get started in minutes
          </p>
          <p className="mt-2 text-xs font-medium text-charcoal">
            {COMPLIANCE_IDENTITY_LINE}
          </p>
        </div>

        {/* Step Indicator */}
        <div className="mb-6 flex items-center justify-center gap-3">
          <StepDot active={step === 1} done={step > 1} label="1" />
          <div className="h-px w-8 bg-gray-300" />
          <StepDot active={step === 2} done={step > 2} label="2" />
        </div>

        {state.error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {state.error}
          </div>
        )}

        <form action={formAction} className="space-y-5">
          {/* Step 1: School Details */}
          <div className={step === 1 ? "space-y-4" : "hidden"}>
            <h2 className="text-lg font-semibold text-charcoal">
              School Details
            </h2>

            <div>
              <label htmlFor="school_name" className={labelClass}>
                School Name *
              </label>
              <input
                id="school_name"
                name="school_name"
                type="text"
                required
                className={inputClass}
                placeholder="Vidya Mandir Public School"
              />
              {fieldError("school_name") && (
                <p className={errorClass}>{fieldError("school_name")}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="school_type" className={labelClass}>
                  School Type *
                </label>
                <select
                  id="school_type"
                  name="school_type"
                  required
                  className={inputClass}
                >
                  <option value="">Select…</option>
                  {SCHOOL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                {fieldError("school_type") && (
                  <p className={errorClass}>{fieldError("school_type")}</p>
                )}
              </div>
              <div>
                <label htmlFor="board_affiliation" className={labelClass}>
                  Board Affiliation
                </label>
                <input
                  id="board_affiliation"
                  name="board_affiliation"
                  type="text"
                  className={inputClass}
                  placeholder="CBSE / ICSE / State"
                />
              </div>
            </div>

            <div>
              <label htmlFor="address" className={labelClass}>
                Address *
              </label>
              <textarea
                id="address"
                name="address"
                rows={2}
                required
                className={inputClass}
                placeholder="Street address"
              />
              {fieldError("address") && (
                <p className={errorClass}>{fieldError("address")}</p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="city" className={labelClass}>
                  City *
                </label>
                <input
                  id="city"
                  name="city"
                  type="text"
                  required
                  className={inputClass}
                />
                {fieldError("city") && (
                  <p className={errorClass}>{fieldError("city")}</p>
                )}
              </div>
              <div>
                <label htmlFor="state" className={labelClass}>
                  State *
                </label>
                <select
                  id="state"
                  name="state"
                  required
                  className={inputClass}
                >
                  <option value="">Select…</option>
                  {STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {fieldError("state") && (
                  <p className={errorClass}>{fieldError("state")}</p>
                )}
              </div>
              <div>
                <label htmlFor="pincode" className={labelClass}>
                  Pincode *
                </label>
                <input
                  id="pincode"
                  name="pincode"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  className={inputClass}
                />
                {fieldError("pincode") && (
                  <p className={errorClass}>{fieldError("pincode")}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="contact_email" className={labelClass}>
                  School Email *
                </label>
                <input
                  id="contact_email"
                  name="contact_email"
                  type="email"
                  required
                  className={inputClass}
                  placeholder="info@school.edu.in"
                />
                {fieldError("contact_email") && (
                  <p className={errorClass}>{fieldError("contact_email")}</p>
                )}
              </div>
              <div>
                <label htmlFor="contact_phone" className={labelClass}>
                  School Phone *
                </label>
                <input
                  id="contact_phone"
                  name="contact_phone"
                  type="tel"
                  required
                  className={inputClass}
                  placeholder="+91 98765 43210"
                />
                {fieldError("contact_phone") && (
                  <p className={errorClass}>{fieldError("contact_phone")}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="student_count" className={labelClass}>
                  Number of Students *
                </label>
                <input
                  id="student_count"
                  name="student_count"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10000}
                  required
                  className={inputClass}
                  placeholder="250"
                />
                {fieldError("student_count") && (
                  <p className={errorClass}>{fieldError("student_count")}</p>
                )}
              </div>
              <div>
                <label htmlFor="plan" className={labelClass}>
                  Plan *
                </label>
                <select
                  id="plan"
                  name="plan"
                  required
                  className={inputClass}
                >
                  <option value="">Select…</option>
                  <option value="starter">Starter — up to 300 students</option>
                  <option value="professional">Professional — up to 1,000 students</option>
                  <option value="enterprise">Enterprise — 1,000+ students</option>
                </select>
                {fieldError("plan") && (
                  <p className={errorClass}>{fieldError("plan")}</p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStep(2)}
              className="w-full rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
            >
              Next — Admin Account
            </button>
          </div>

          {/* Step 2: Admin Account */}
          <div className={step === 2 ? "space-y-4" : "hidden"}>
            <h2 className="text-lg font-semibold text-charcoal">
              Admin Account
            </h2>
            <p className="text-sm text-gray-inst">
              This will be the primary administrator for your school.
            </p>

            <div>
              <label htmlFor="admin_name" className={labelClass}>
                Full Name *
              </label>
              <input
                id="admin_name"
                name="admin_name"
                type="text"
                required
                className={inputClass}
                placeholder="Anita Sharma"
              />
              {fieldError("admin_name") && (
                <p className={errorClass}>{fieldError("admin_name")}</p>
              )}
            </div>

            <div>
              <label htmlFor="admin_email" className={labelClass}>
                Admin Email *
              </label>
              <input
                id="admin_email"
                name="admin_email"
                type="email"
                required
                autoComplete="email"
                className={inputClass}
                placeholder="admin@school.edu.in"
              />
              {fieldError("admin_email") && (
                <p className={errorClass}>{fieldError("admin_email")}</p>
              )}
            </div>

            <div>
              <label htmlFor="admin_password" className={labelClass}>
                Password *
              </label>
              <input
                id="admin_password"
                name="admin_password"
                type="password"
                required
                autoComplete="new-password"
                minLength={8}
                className={inputClass}
                placeholder="Min 8 chars, uppercase + number"
              />
              {fieldError("admin_password") && (
                <p className={errorClass}>{fieldError("admin_password")}</p>
              )}
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="flex-1 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50 transition-colors"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="flex-1 rounded-lg bg-saffron px-4 py-2.5 text-sm font-medium text-white hover:bg-saffron/90 transition-colors disabled:opacity-50"
              >
                {isPending ? "Creating…" : "Create School"}
              </button>
            </div>
          </div>
        </form>

        <p className="mt-6 text-center text-sm text-gray-inst">
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-medium text-indigo-brand hover:underline"
          >
            Sign in
          </Link>
        </p>

        <div className="mt-6">
          <PaymentTrustBlock title="Payment & Billing Trust Details" />
        </div>
      </div>
    </main>
  );
}

function StepDot({
  active,
  done,
  label,
}: {
  active: boolean;
  done: boolean;
  label: string;
}) {
  return (
    <div
      className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-colors ${active
        ? "bg-indigo-brand text-white"
        : done
          ? "bg-emerald-500 text-white"
          : "bg-gray-200 text-gray-500"
        }`}
    >
      {done ? "✓" : label}
    </div>
  );
}
