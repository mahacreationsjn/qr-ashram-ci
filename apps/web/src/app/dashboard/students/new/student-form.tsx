"use client";

import { useActionState, useState } from "react";
import { registerStudent, type RegisterStudentState } from "../actions";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { TagInput } from "./TagInput";

const FIELD_CLASS =
  "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron";
const LABEL_CLASS = "block text-sm font-medium text-charcoal";
const BLOOD_GROUP_OPTIONS = [
  "A+",
  "A-",
  "B+",
  "B-",
  "O+",
  "O-",
  "AB+",
  "AB-",
  "UNKNOWN",
] as const;

type GuardianRelation = "FATHER" | "MOTHER" | "GUARDIAN";

interface GuardianDraft {
  firstName: string;
  lastName: string;
  relation: GuardianRelation;
  phone: string;
  email: string;
}

interface ClassOption {
  id: string;
  name: string;
  section: string;
}

export function StudentForm({ classes }: { classes: ClassOption[] }) {
  const [state, formAction, isPending] = useActionState<
    RegisterStudentState,
    FormData
  >(registerStudent, {});
  const [allergyTags, setAllergyTags] = useState<string[]>([]);
  const [primaryGuardian, setPrimaryGuardian] = useState<GuardianDraft>({
    firstName: "",
    lastName: "",
    relation: "FATHER",
    phone: "",
    email: "",
  });

  // Keep the schema-required guardian payload synchronized with the visible fields.
  const serializedParents = JSON.stringify([
    {
      firstName: primaryGuardian.firstName.trim(),
      lastName: primaryGuardian.lastName.trim(),
      relation: primaryGuardian.relation,
      phone: primaryGuardian.phone.trim(),
      email: primaryGuardian.email.trim(),
    },
  ]);

  return (
    <div className="mx-auto max-w-3xl">
      {/* Header */}
      <div className="mb-6 flex items-center gap-3">
        <Link
          href="/dashboard/students"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">
            Register New Student
          </h1>
          <p className="text-sm text-gray-inst">
            Fill in the student details below
          </p>
        </div>
      </div>

      {/* Error display */}
      {state.error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {state.error}
        </div>
      )}

      <form action={formAction} className="space-y-8">
        {/* ─── Student Information ─── */}
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">
            Student Information
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <h3 className="text-sm font-semibold text-charcoal">Identity</h3>
            </div>
            <div>
              <label htmlFor="firstName" className={LABEL_CLASS}>
                First Name <span className="text-red-500">*</span>
              </label>
              <input
                id="firstName"
                name="firstName"
                type="text"
                required
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="lastName" className={LABEL_CLASS}>
                Last Name <span className="text-red-500">*</span>
              </label>
              <input
                id="lastName"
                name="lastName"
                type="text"
                required
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="admissionNumber" className={LABEL_CLASS}>
                Admission Number <span className="text-red-500">*</span>
              </label>
              <input
                id="admissionNumber"
                name="admissionNumber"
                type="text"
                required
                placeholder="ADM-2024-003"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="rollNumber" className={LABEL_CLASS}>
                Roll Number
              </label>
              <input
                id="rollNumber"
                name="rollNumber"
                type="text"
                placeholder="10-A-03"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="gender" className={LABEL_CLASS}>
                Gender <span className="text-red-500">*</span>
              </label>
              <select
                id="gender"
                name="gender"
                required
                className={FIELD_CLASS}
              >
                <option value="">Select...</option>
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="dob" className={LABEL_CLASS}>
                Date of Birth
              </label>
              <input id="dob" name="dob" type="date" className={FIELD_CLASS} />
            </div>
            <div className="sm:col-span-2 border-t border-gray-100 pt-3">
              <h3 className="text-sm font-semibold text-charcoal">Contact and Compliance</h3>
            </div>
            <div>
              <label htmlFor="contactPhone" className={LABEL_CLASS}>
                Student Phone
              </label>
              <input
                id="contactPhone"
                name="contactPhone"
                type="tel"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="contactEmail" className={LABEL_CLASS}>
                Student Email
              </label>
              <input
                id="contactEmail"
                name="contactEmail"
                type="email"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="aadhaarLast4" className={LABEL_CLASS}>
                Aadhaar (last 4 digits only)
              </label>
              <input
                id="aadhaarLast4"
                name="aadhaarLast4"
                type="text"
                inputMode="numeric"
                pattern="\d{4}"
                maxLength={4}
                autoComplete="off"
                className={FIELD_CLASS}
              />
              <p className="mt-1 text-xs text-gray-inst">Never enter the full Aadhaar number.</p>
            </div>
            <div>
              <label htmlFor="religion" className={LABEL_CLASS}>
                Religion
              </label>
              <input
                id="religion"
                name="religion"
                type="text"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="category" className={LABEL_CLASS}>
                Category
              </label>
              <select id="category" name="category" className={FIELD_CLASS}>
                <option value="">Select...</option>
                <option value="SC">SC</option>
                <option value="ST">ST</option>
                <option value="OBC">OBC</option>
              </select>
            </div>
            <div>
              <label htmlFor="emergencyContact" className={LABEL_CLASS}>
                Emergency Contact
              </label>
              <input
                id="emergencyContact"
                name="emergencyContact"
                type="tel"
                className={FIELD_CLASS}
              />
            </div>
            <div className="sm:col-span-2 border-t border-gray-100 pt-3">
              <h3 className="text-sm font-semibold text-charcoal">Academic Assignment</h3>
            </div>
            <div>
              <label htmlFor="academicYear" className={LABEL_CLASS}>
                Academic Year <span className="text-red-500">*</span>
              </label>
              <input
                id="academicYear"
                name="academicYear"
                type="text"
                required
                defaultValue="2024-25"
                className={FIELD_CLASS}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="classId" className={LABEL_CLASS}>
                Class Assignment
              </label>
              <select id="classId" name="classId" className={FIELD_CLASS}>
                <option value="">No class yet</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.section}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* ─── Parent / Guardian ─── */}
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">
            Parent / Guardian
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="parentFirstName" className={LABEL_CLASS}>
                Parent First Name <span className="text-red-500">*</span>
              </label>
              <input
                id="parentFirstName"
                name="parentFirstName"
                type="text"
                required
                value={primaryGuardian.firstName}
                onChange={(event) =>
                  setPrimaryGuardian((current) => ({
                    ...current,
                    firstName: event.target.value,
                  }))
                }
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="parentLastName" className={LABEL_CLASS}>
                Parent Last Name <span className="text-red-500">*</span>
              </label>
              <input
                id="parentLastName"
                name="parentLastName"
                type="text"
                required
                value={primaryGuardian.lastName}
                onChange={(event) =>
                  setPrimaryGuardian((current) => ({
                    ...current,
                    lastName: event.target.value,
                  }))
                }
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="parentRelation" className={LABEL_CLASS}>
                Relation
              </label>
              <select
                id="parentRelation"
                name="parentRelation"
                value={primaryGuardian.relation}
                onChange={(event) =>
                  setPrimaryGuardian((current) => ({
                    ...current,
                    relation: event.target.value as GuardianRelation,
                  }))
                }
                className={FIELD_CLASS}
              >
                <option value="FATHER">Father</option>
                <option value="MOTHER">Mother</option>
                <option value="GUARDIAN">Guardian</option>
              </select>
            </div>
            <div>
              <label htmlFor="parentPhone" className={LABEL_CLASS}>
                Parent Phone
              </label>
              <input
                id="parentPhone"
                name="parentPhone"
                type="tel"
                value={primaryGuardian.phone}
                onChange={(event) =>
                  setPrimaryGuardian((current) => ({
                    ...current,
                    phone: event.target.value,
                  }))
                }
                className={FIELD_CLASS}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="parentEmail" className={LABEL_CLASS}>
                Parent Email
              </label>
              <input
                id="parentEmail"
                name="parentEmail"
                type="email"
                value={primaryGuardian.email}
                onChange={(event) =>
                  setPrimaryGuardian((current) => ({
                    ...current,
                    email: event.target.value,
                  }))
                }
                className={FIELD_CLASS}
              />
            </div>
            <input type="hidden" name="parents" value={serializedParents} readOnly />
          </div>
        </section>

        {/* ─── Health Record ─── */}
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">
            Health Record
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <h3 className="text-sm font-semibold text-charcoal">Core Health</h3>
            </div>
            <div>
              <label htmlFor="bloodGroup" className={LABEL_CLASS}>
                Blood Group
              </label>
              <select
                id="bloodGroup"
                name="bloodGroup"
                defaultValue=""
                className={FIELD_CLASS}
              >
                <option value="">Select...</option>
                {BLOOD_GROUP_OPTIONS.map((group) => (
                  <option key={group} value={group}>
                    {group}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="allergies" className={LABEL_CLASS}>
                Allergies
              </label>
              <TagInput
                id="allergies"
                tags={allergyTags}
                onChange={setAllergyTags}
                placeholder="Type and press Enter"
              />
              <input
                type="hidden"
                name="allergies"
                value={JSON.stringify(allergyTags)}
                readOnly
              />
            </div>
            <div className="sm:col-span-2 border-t border-gray-100 pt-3">
              <h3 className="text-sm font-semibold text-charcoal">Medical Support</h3>
            </div>
            <div>
              <label htmlFor="chronicConditions" className={LABEL_CLASS}>
                Chronic Conditions
              </label>
              <textarea
                id="chronicConditions"
                name="chronicConditions"
                rows={2}
                className={FIELD_CLASS}
                placeholder="e.g. Asthma"
              />
            </div>
            <div>
              <label htmlFor="medications" className={LABEL_CLASS}>
                Medications
              </label>
              <textarea
                id="medications"
                name="medications"
                rows={2}
                className={FIELD_CLASS}
                placeholder="e.g. Inhaler as needed"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="learningAccommodations" className={LABEL_CLASS}>
                Learning Accommodations
              </label>
              <textarea
                id="learningAccommodations"
                name="learningAccommodations"
                rows={2}
                className={FIELD_CLASS}
                placeholder="e.g. Extra time for written tests"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="specialInstructions" className={LABEL_CLASS}>
                Special Instructions
              </label>
              <textarea
                id="specialInstructions"
                name="specialInstructions"
                rows={2}
                className={FIELD_CLASS}
                placeholder="e.g. Keep inhaler handy during sports"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  name="alertFlag"
                  type="checkbox"
                  className="h-4 w-4 rounded border-gray-300 text-saffron focus:ring-saffron"
                />
                <span className="text-charcoal">
                  Flag this student for health alerts
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* Submit */}
        <div className="flex justify-end gap-3">
          <Link
            href="/dashboard/students"
            className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50 transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isPending}
            className="rounded-lg bg-indigo-brand px-6 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors disabled:opacity-50"
          >
            {isPending ? "Registering..." : "Register Student"}
          </button>
        </div>
      </form>
    </div>
  );
}
