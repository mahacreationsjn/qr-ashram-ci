"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { createFeeLedger, type FeeActionState } from "../actions";
import { StudentAsyncSelect } from "./student-async-select";

const FEE_TYPES = ["Tuition", "Lab Fee", "Library Fee", "Sports Fee", "Exam Fee", "Transport"];

export function CreateFeeForm() {
  const [state, formAction, isPending] = useActionState<FeeActionState, FormData>(
    createFeeLedger,
    {}
  );

  return (
    <>
      {state.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {state.error}
        </div>
      )}

      {state.success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          Fee entry created successfully.{" "}
          <Link
            href={`/dashboard/fees/${state.ledgerId}`}
            className="font-medium underline"
          >
            View details {'>'}
          </Link>
        </div>
      )}

      <form action={formAction} className="space-y-5">
        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Student <span className="text-red-500">*</span>
          </label>
          <StudentAsyncSelect name="student_id" />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Fee Type <span className="text-red-500">*</span>
          </label>
          <select
            name="fee_type"
            required
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          >
            <option value="">Select fee type...</option>
            {FEE_TYPES.map((feeType) => (
              <option key={feeType} value={feeType}>
                {feeType}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Amount (INR) <span className="text-red-500">*</span>
          </label>
          <input
            type="number"
            name="amount"
            min="1"
            step="0.01"
            required
            placeholder="e.g. 25000"
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Due Date <span className="text-red-500">*</span>
          </label>
          <input
            type="date"
            name="due_date"
            required
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Academic Year <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            name="academic_year"
            required
            placeholder="e.g. 2025-26"
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          />
        </div>

        <button
          type="submit"
          disabled={isPending}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-indigo-brand/90 transition-colors disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          {isPending ? "Creating..." : "Create Fee Entry"}
        </button>
      </form>
    </>
  );
}
