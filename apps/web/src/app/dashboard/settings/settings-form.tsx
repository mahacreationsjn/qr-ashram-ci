"use client";

import { useActionState } from "react";
import { updateSchoolSettings, type UpdateSchoolState } from "./actions";
import type { SchoolSettings } from "@/lib/data/settings";

export function SchoolSettingsForm({ school }: { school: SchoolSettings }) {
  const [state, formAction, isPending] = useActionState<UpdateSchoolState, FormData>(
    updateSchoolSettings,
    {}
  );

  return (
    <form action={formAction} className="space-y-5">
      {state.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {state.error}
        </div>
      )}
      {state.success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
          Settings updated successfully.
        </div>
      )}

      <div>
        <label htmlFor="name" className="block text-sm font-medium text-charcoal">
          School Name
        </label>
        <input
          id="name"
          name="name"
          type="text"
          defaultValue={school.name}
          required
          className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-charcoal shadow-sm focus:border-indigo-brand focus:ring-1 focus:ring-indigo-brand"
        />
      </div>

      <div>
        <label htmlFor="address" className="block text-sm font-medium text-charcoal">
          Address
        </label>
        <textarea
          id="address"
          name="address"
          rows={2}
          defaultValue={school.address ?? ""}
          className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-charcoal shadow-sm focus:border-indigo-brand focus:ring-1 focus:ring-indigo-brand"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="contact_email" className="block text-sm font-medium text-charcoal">
            Contact Email
          </label>
          <input
            id="contact_email"
            name="contact_email"
            type="email"
            defaultValue={school.contact_email ?? ""}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-charcoal shadow-sm focus:border-indigo-brand focus:ring-1 focus:ring-indigo-brand"
          />
        </div>

        <div>
          <label htmlFor="contact_phone" className="block text-sm font-medium text-charcoal">
            Contact Phone
          </label>
          <input
            id="contact_phone"
            name="contact_phone"
            type="text"
            defaultValue={school.contact_phone ?? ""}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-charcoal shadow-sm focus:border-indigo-brand focus:ring-1 focus:ring-indigo-brand"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex items-center rounded-lg bg-indigo-brand px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-tech disabled:opacity-50"
        >
          {isPending ? "Saving…" : "Save Changes"}
        </button>
      </div>
    </form>
  );
}
