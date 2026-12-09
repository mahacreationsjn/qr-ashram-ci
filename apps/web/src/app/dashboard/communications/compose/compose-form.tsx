"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Send } from "lucide-react";
import { sendCommunication, type CommunicationActionState } from "../actions";
import { RecipientSearch } from "./recipient-search";

const FIELD_CLASS =
  "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron";
const LABEL_CLASS = "block text-sm font-medium text-charcoal";

type ClassOption = {
  id: string;
  name: string;
  section: string;
};

export function ComposeForm({ classes }: { classes: ClassOption[] }) {
  const [state, formAction, isPending] = useActionState<CommunicationActionState, FormData>(
    sendCommunication,
    {}
  );

  const [targetType, setTargetType] = useState("all");
  const [forceSend, setForceSend] = useState(false);

  const isDuplicateError = !!state.error?.includes("Resubmit to send anyway");

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex items-center gap-3">
        <Link
          href="/dashboard/communications"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Compose Message</h1>
          <p className="text-sm text-gray-inst">Send a notice, circular, or direct message</p>
        </div>
      </div>

      {state.error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {state.error}
        </div>
      )}

      {isDuplicateError && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={forceSend}
              onChange={(e) => setForceSend(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-saffron"
            />
            <span className="text-sm text-amber-800">
              Yes, I am sure I want to send this duplicate message.
            </span>
          </label>
        </div>
      )}

      <form action={formAction} className="space-y-6">
        {forceSend && <input type="hidden" name="_force_send" value="true" />}
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">Audience & Channel</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="target_type" className={LABEL_CLASS}>
                Send To <span className="text-red-500">*</span>
              </label>
              <select
                id="target_type"
                name="target_type"
                required
                value={targetType}
                onChange={(e) => setTargetType(e.target.value)}
                className={FIELD_CLASS}
              >
                <option value="all">All Parents</option>
                <option value="class">Specific Class</option>
                <option value="role">By Role</option>
                <option value="individual">Individual</option>
              </select>
            </div>

            {targetType === "class" && (
              <div>
                <label htmlFor="target_value" className={LABEL_CLASS}>
                  Class <span className="text-red-500">*</span>
                </label>
                <select
                  id="target_value"
                  name="target_value"
                  required
                  className={FIELD_CLASS}
                >
                  <option value="">Select class...</option>
                  {classes.map((classItem) => (
                    <option key={classItem.id} value={classItem.id}>
                      {classItem.name} — {classItem.section}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {targetType === "role" && (
              <div>
                <label htmlFor="target_value" className={LABEL_CLASS}>
                  Role <span className="text-red-500">*</span>
                </label>
                <select
                  id="target_value"
                  name="target_value"
                  required
                  className={FIELD_CLASS}
                >
                  <option value="">Select role...</option>
                  <option value="parent">Parents</option>
                  <option value="teacher">Teachers</option>
                  <option value="staff">Staff</option>
                  <option value="student">Students</option>
                </select>
              </div>
            )}

            {targetType === "individual" && (
              <div>
                <RecipientSearch name="target_value" required label="Recipient" />
              </div>
            )}

            {targetType === "all" && <input type="hidden" name="target_value" value="" />}

            <div>
              <label htmlFor="channel" className={LABEL_CLASS}>
                Channel
              </label>
              <select id="channel" name="channel" className={FIELD_CLASS}>
                <option value="in_app">In-App Notification</option>
                <option value="sms">SMS</option>
                <option value="email">Email</option>
              </select>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">Message</h2>
          <div className="space-y-4">
            <div>
              <label htmlFor="title" className={LABEL_CLASS}>
                Subject <span className="text-red-500">*</span>
              </label>
              <input
                id="title"
                name="title"
                type="text"
                required
                placeholder="e.g. Annual Day Rehearsal Schedule"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="body" className={LABEL_CLASS}>
                Message Body <span className="text-red-500">*</span>
              </label>
              <textarea
                id="body"
                name="body"
                required
                rows={6}
                placeholder="Write your message here..."
                className={FIELD_CLASS}
              />
            </div>
          </div>
        </section>

        <div className="flex justify-end gap-3">
          <Link
            href="/dashboard/communications"
            className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50 transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-6 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {isPending ? "Sending..." : "Send Message"}
          </button>
        </div>
      </form>
    </div>
  );
}
