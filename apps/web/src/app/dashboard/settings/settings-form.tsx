"use client";

import { useActionState } from "react";
import type { SchoolSettings } from "@/lib/data/settings";
import { updateSchoolLanguage, updateSchoolSettings, uploadSchoolSeal, uploadSchoolSignature } from "./actions";

const profileFields = [
  { key: "name", label: "Legal name", limit: 200, required: true, hint: "2–200 characters" },
  { key: "telugu_name", label: "Telugu name", limit: 200 },
  { key: "address", label: "Address", limit: 500 },
  { key: "udise_code", label: "UDISE code", limit: 11, pattern: "[0-9]{11}", hint: "11 digits" },
  { key: "recognition_number", label: "Recognition number", limit: 100 },
  { key: "board_affiliation", label: "Board", limit: 100 },
  { key: "medium", label: "Medium of instruction", limit: 100 },
  { key: "principal_name", label: "Principal's name", limit: 200 },
  { key: "contact_email", label: "Contact email", limit: 254, type: "email", hint: "Valid email address, up to 254 characters" },
  { key: "contact_phone", label: "Contact phone", limit: 20, type: "tel" },
] as const satisfies ReadonlyArray<{
  key: keyof SchoolSettings;
  label: string;
  limit: number;
  required?: boolean;
  pattern?: string;
  type?: string;
  hint?: string;
}>;

type Profile = Pick<SchoolSettings, (typeof profileFields)[number]["key"]>;
const inputStyle = "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-charcoal";
const buttonStyle = "rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-50";

export function SchoolSettingsForm({ profile, version }: { profile: Profile; version: string }) {
  const [state, action, pending] = useActionState(updateSchoolSettings, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="profile_version" value={version} />
      <div className="grid gap-4 sm:grid-cols-2">
        {profileFields.map(({ key, label, limit, ...rules }) => {
          const hint = "hint" in rules ? rules.hint : `Up to ${limit} characters`;
          return (
            <div key={key} className={key === "address" ? "sm:col-span-2" : undefined}>
              <label htmlFor={key} className="text-sm font-medium">{label}</label>
              {key === "address" ? (
                <textarea id={key} name={key} defaultValue={profile[key] ?? ""} maxLength={limit}
                  rows={2} className={inputStyle} aria-describedby={`${key}-rule`} />
              ) : (
                <input id={key} name={key} defaultValue={profile[key] ?? ""} maxLength={limit}
                  required={"required" in rules} minLength={"required" in rules ? 2 : undefined}
                  type={"type" in rules ? rules.type : "text"} pattern={"pattern" in rules ? rules.pattern : undefined}
                  inputMode={key === "udise_code" ? "numeric" : undefined}
                  aria-describedby={`${key}-rule`} className={inputStyle} />
              )}
              <p id={`${key}-rule`} className="mt-1 text-xs text-gray-inst">{hint}</p>
            </div>
          );
        })}
      </div>
      <Feedback error={state.error} success={state.success ? "School profile saved." : undefined} />
      <button type="submit" disabled={pending} className={buttonStyle}>Save profile</button>
    </form>
  );
}

export function SchoolLanguageForm({ language }: { language: SchoolSettings["language"] }) {
  const [state, action, pending] = useActionState(updateSchoolLanguage, {});
  return (
    <form action={action} className="space-y-3">
      <label htmlFor="default-language" className="text-sm font-medium">School default</label>
      <select id="default-language" name="language" defaultValue={language} className={inputStyle}>
        <option value="en">English</option>
        <option value="te">Telugu</option>
      </select>
      <p className="text-sm text-gray-inst">Choose English or Telugu as the school default.</p>
      <Feedback error={state.error} success={state.success ? "School language saved." : undefined} />
      <button type="submit" disabled={pending} className={buttonStyle}>Save language</button>
    </form>
  );
}

export function SchoolDocumentMarkUpload({ kind, exists }: { kind: "signature" | "seal"; exists: boolean }) {
  const [state, action, pending] = useActionState(
    kind === "signature" ? uploadSchoolSignature : uploadSchoolSeal, {}
  );
  const label = kind === "signature" ? "Signature image" : "Seal image";
  return (
    <form action={action} className="space-y-2">
      <label htmlFor={kind} className="block text-sm font-medium">{label}</label>
      {exists && <p className="text-sm text-gray-inst">Image on file</p>}
      <input id={kind} type="file" name="file" accept="image/jpeg,image/png,image/webp" required
        aria-describedby="mark-upload-rule" className="block w-full text-sm" />
      <Feedback error={state.error} success={state.success ? `${label} saved.` : undefined} />
      <button type="submit" disabled={pending} className={buttonStyle}>Upload {kind}</button>
    </form>
  );
}

function Feedback({ error, success }: { error?: string; success?: string }) {
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (success) return <p role="status" className="text-sm text-emerald-700">{success}</p>;
  return null;
}
