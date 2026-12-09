"use client";

import { useActionState, useState } from "react";
import { Phone, Mail, ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { updateParentDirect, removeParentDirect } from "../actions";

interface ParentInfo {
  link_id: string;
  id: string;
  full_name: string;
  first_name: string;
  last_name: string;
  contact_phone: string | null;
  contact_email: string | null;
  relation: string;
  is_emergency_contact: boolean;
}

export function ParentManagement({
  parents,
  studentId,
}: {
  parents: ParentInfo[];
  studentId: string;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-charcoal mb-4">
        Parent / Guardian
      </h2>
      {parents.length > 0 ? (
        <div className="space-y-4">
          {parents.map((parent) => (
            <div key={parent.link_id}>
              {editingId === parent.id ? (
                <ParentEditForm
                  parent={parent}
                  studentId={studentId}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <div className="rounded-lg border border-gray-100 p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <dt className="text-xs font-medium text-gray-inst uppercase">Name</dt>
                      <dd className="text-sm text-charcoal">{parent.full_name}</dd>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingId(editingId === parent.id ? null : parent.id)}
                      className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                      title="Edit parent"
                    >
                      {editingId === parent.id ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-gray-inst uppercase">Relation</dt>
                    <dd className="text-sm text-charcoal">{parent.relation}</dd>
                  </div>
                  {parent.contact_phone && (
                    <div className="flex items-center gap-2">
                      <Phone className="h-4 w-4 text-gray-inst" />
                      <span className="text-sm text-charcoal">{parent.contact_phone}</span>
                    </div>
                  )}
                  {parent.contact_email && (
                    <div className="flex items-center gap-2">
                      <Mail className="h-4 w-4 text-gray-inst" />
                      <span className="text-sm text-charcoal">{parent.contact_email}</span>
                    </div>
                  )}
                  {parent.is_emergency_contact && (
                    <span className="inline-flex rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
                      Emergency Contact
                    </span>
                  )}

                  <div className="flex items-center gap-2 pt-1 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={() => setEditingId(parent.id)}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                    >
                      Edit
                    </button>
                    {confirmRemoveId === parent.id ? (
                      <RemoveParentForm
                        studentId={studentId}
                        parentProfileId={parent.id}
                        onCancel={() => setConfirmRemoveId(null)}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(parent.id)}
                        className="text-xs font-medium text-red-600 hover:text-red-800 flex items-center gap-1"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-gray-inst">No parent/guardian linked.</p>
      )}
    </div>
  );
}

function ParentEditForm({
  parent,
  studentId,
  onCancel,
}: {
  parent: ParentInfo;
  studentId: string;
  onCancel: () => void;
}) {
  const [state, formAction, isPending] = useActionState(updateParentDirect, {});

  return (
    <form action={formAction} className="rounded-lg border border-indigo-200 bg-indigo-50/30 p-4 space-y-3">
      <input type="hidden" name="parentProfileId" value={parent.id} />
      <input type="hidden" name="studentId" value={studentId} />

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-gray-inst uppercase">First Name</label>
          <input
            name="firstName"
            defaultValue={parent.first_name}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="text-xs font-medium text-gray-inst uppercase">Last Name</label>
          <input
            name="lastName"
            defaultValue={parent.last_name}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            required
          />
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-gray-inst uppercase">Relation</label>
        <select
          name="relation"
          defaultValue={parent.relation}
          className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
        >
          <option value="FATHER">Father</option>
          <option value="MOTHER">Mother</option>
          <option value="GUARDIAN">Guardian</option>
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-gray-inst uppercase">Phone</label>
          <input
            name="phone"
            defaultValue={parent.contact_phone ?? ""}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-gray-inst uppercase">Email</label>
          <input
            name="email"
            defaultValue={parent.contact_email ?? ""}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id={`emergency-${parent.id}`}
          name="isEmergencyContact"
          value="true"
          defaultChecked={parent.is_emergency_contact}
          className="h-4 w-4 rounded border-gray-300 text-indigo-600"
        />
        <label htmlFor={`emergency-${parent.id}`} className="text-sm text-charcoal">
          Emergency Contact
        </label>
      </div>

      {state.error && (
        <p className="text-sm text-red-600">{state.error}</p>
      )}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={isPending}
          className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech disabled:opacity-50"
        >
          {isPending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function RemoveParentForm({
  studentId,
  parentProfileId,
  onCancel,
}: {
  studentId: string;
  parentProfileId: string;
  onCancel: () => void;
}) {
  const [state, formAction, isPending] = useActionState(removeParentDirect, {});

  return (
    <form action={formAction} className="inline-flex items-center gap-2">
      <input type="hidden" name="studentId" value={studentId} />
      <input type="hidden" name="parentProfileId" value={parentProfileId} />
      <span className="text-xs text-red-600">Confirm?</span>
      <button
        type="submit"
        disabled={isPending}
        className="text-xs font-bold text-red-700 hover:text-red-900 disabled:opacity-50"
      >
        {isPending ? "Removing…" : "Yes, Remove"}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="text-xs text-gray-500 hover:text-gray-700"
      >
        No
      </button>
      {state.error && <span className="text-xs text-red-600">{state.error}</span>}
    </form>
  );
}
