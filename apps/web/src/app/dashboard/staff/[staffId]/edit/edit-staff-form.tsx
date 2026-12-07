"use client";

import { useActionState } from "react";
import Link from "next/link";
import { ArrowLeft, Save } from "lucide-react";
import { updateStaffProfile, type StaffActionState } from "../../actions";

const DEPARTMENTS = [
  "Administration",
  "Mathematics",
  "Science",
  "English",
  "Hindi",
  "Social Studies",
  "Computer Science",
  "Physical Education",
  "Arts",
  "Library",
  "Security",
  "Maintenance",
];

interface StaffData {
  id: string;
  first_name: string;
  last_name: string;
  contact_phone: string;
  contact_email: string;
  designation: string;
  department: string;
  status: "ACTIVE" | "INACTIVE";
}

export function EditStaffForm({ staff }: { staff: StaffData }) {
  const [state, formAction, isPending] = useActionState<StaffActionState, FormData>(
    updateStaffProfile,
    {}
  );

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href={`/dashboard/staff/${staff.id}`}
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Edit Staff Member</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Update staff profile information
          </p>
        </div>
      </div>

      {state.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {state.error}
        </div>
      )}

      {state.success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          {state.message ?? "Staff profile updated successfully."}
        </div>
      )}

      <form action={formAction} className="space-y-6">
        <input type="hidden" name="profileId" value={staff.id} />

        {/* Identity */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">Identity</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="firstName" className="block text-sm font-medium text-charcoal">
                First Name <span className="text-red-500">*</span>
              </label>
              <input
                id="firstName"
                name="firstName"
                defaultValue={staff.first_name}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
              />
            </div>
            <div>
              <label htmlFor="lastName" className="block text-sm font-medium text-charcoal">
                Last Name <span className="text-red-500">*</span>
              </label>
              <input
                id="lastName"
                name="lastName"
                defaultValue={staff.last_name}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
              />
            </div>
            <div>
              <label htmlFor="contactPhone" className="block text-sm font-medium text-charcoal">
                Phone
              </label>
              <input
                id="contactPhone"
                name="contactPhone"
                type="tel"
                defaultValue={staff.contact_phone}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
              />
            </div>
            <div>
              <label htmlFor="contactEmail" className="block text-sm font-medium text-charcoal">
                Email
              </label>
              <input
                id="contactEmail"
                name="contactEmail"
                type="email"
                defaultValue={staff.contact_email}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
              />
            </div>
          </div>
        </div>

        {/* Role & Department */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">Role & Department</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="designation" className="block text-sm font-medium text-charcoal">
                Designation
              </label>
              <input
                id="designation"
                name="designation"
                defaultValue={staff.designation}
                placeholder="e.g. Senior Mathematics Faculty"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
              />
            </div>
            <div>
              <label htmlFor="department" className="block text-sm font-medium text-charcoal">
                Department
              </label>
              <select
                id="department"
                name="department"
                defaultValue={staff.department}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
              >
                <option value="">Select department...</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="status" className="block text-sm font-medium text-charcoal">
                Status <span className="text-red-500">*</span>
              </label>
              <select
                id="status"
                name="status"
                defaultValue={staff.status}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
              <p className="mt-1 text-xs text-gray-inst">
                Setting to Inactive will remove all class assignments.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <Link
            href={`/dashboard/staff/${staff.id}`}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-indigo-brand/90 transition-colors disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {isPending ? "Saving…" : "Save Changes"}
          </button>
        </div>
      </form>
    </div>
  );
}
