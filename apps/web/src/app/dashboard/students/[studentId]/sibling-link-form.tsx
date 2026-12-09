"use client";

import { useActionState, useState } from "react";
import { linkSibling, unlinkSibling } from "../actions";

export function SiblingLinkForm({ studentId }: { studentId: string }) {
  const [expanded, setExpanded] = useState(false);
  const [linkState, linkAction, isLinking] = useActionState(linkSibling, { error: "" });
  const [, unlinkAction, isUnlinking] = useActionState(unlinkSibling, { error: "" });

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="mt-3 inline-flex items-center rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-gray-50"
      >
        Link Sibling
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <p className="text-sm font-medium text-charcoal mb-2">
        Link a sibling by their Student Profile ID
      </p>
      {linkState.error && (
        <p className="text-sm text-red-600 mb-2">{linkState.error}</p>
      )}
      <form action={linkAction} className="flex items-end gap-2">
        <input type="hidden" name="studentId" value={studentId} />
        <div className="flex-1">
          <label htmlFor="siblingId" className="block text-xs font-medium text-gray-inst mb-1">
            Sibling Profile ID
          </label>
          <input
            id="siblingId"
            name="siblingId"
            required
            placeholder="e.g. abc123-..."
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
          />
        </div>
        <button
          type="submit"
          disabled={isLinking}
          className="inline-flex items-center rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech disabled:opacity-50"
        >
          {isLinking ? "Linking..." : "Link"}
        </button>
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="inline-flex items-center rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
        >
          Cancel
        </button>
      </form>
    </div>
  );
}

export function UnlinkSiblingButton({
  studentId,
  siblingId,
}: {
  studentId: string;
  siblingId: string;
}) {
  const [, unlinkAction, isUnlinking] = useActionState(unlinkSibling, { error: "" });

  return (
    <form action={unlinkAction} className="inline">
      <input type="hidden" name="studentId" value={studentId} />
      <input type="hidden" name="siblingId" value={siblingId} />
      <button
        type="submit"
        disabled={isUnlinking}
        className="text-xs text-red-600 hover:text-red-700 disabled:opacity-50"
      >
        {isUnlinking ? "..." : "Unlink"}
      </button>
    </form>
  );
}
