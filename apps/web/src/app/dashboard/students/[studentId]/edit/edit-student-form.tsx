"use client";

import { useActionState, useState } from "react";
import { maskAadhaarLast4 } from "@/lib/aadhaar";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { updateStudent, type UpdateStudentState } from "../../actions";
import { TagInput } from "../../new/TagInput";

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

interface EditableGuardian {
  parentProfileId?: string;
  firstName: string;
  lastName: string;
  relation: GuardianRelation;
  phone: string;
  email: string;
  isEmergencyContact: boolean;
}

interface ClassOption {
  id: string;
  name: string;
  section: string;
}

interface StudentData {
  id: string;
  first_name: string;
  last_name: string;
  roll_number: string;
  gender: string;
  dob: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  aadhaar_last4: string | null;
  religion: string | null;
  social_category: string | null;
  emergency_contact: string | null;
  previous_school: string | null;
  transport_mode: string | null;
  transport_route: string | null;
  transport_pickup_point: string | null;
  blood_group: string | null;
  allergies: string[];
  chronic_conditions: string | null;
  medications: string | null;
  learning_accommodations: string | null;
  special_instructions: string | null;
  alert_flag: boolean;
  status: string;
  class_id: string | null;
  academic_year: string;
  parents: {
    id: string;
    first_name: string;
    last_name: string;
    relation: string;
    contact_phone: string | null;
    contact_email: string | null;
    is_emergency_contact: boolean;
  }[];
}

export function EditStudentForm({
  student,
  classes,
}: {
  student: StudentData;
  classes: ClassOption[];
}) {
  const [state, formAction, isPending] = useActionState<UpdateStudentState, FormData>(
    updateStudent,
    {}
  );
  const maskedAadhaar = maskAadhaarLast4(student.aadhaar_last4);
  const [allergyTags, setAllergyTags] = useState<string[]>(student.allergies ?? []);
  const [classId, setClassId] = useState<string>(student.class_id ?? "");
  const [academicYear, setAcademicYear] = useState<string>(student.academic_year ?? "");
  const [guardians, setGuardians] = useState<EditableGuardian[]>(
    (student.parents ?? []).map((parent) => ({
      parentProfileId: parent.id,
      firstName: parent.first_name,
      lastName: parent.last_name,
      relation: ["FATHER", "MOTHER", "GUARDIAN"].includes(parent.relation)
        ? (parent.relation as GuardianRelation)
        : "GUARDIAN",
      phone: parent.contact_phone ?? "",
      email: parent.contact_email ?? "",
      isEmergencyContact: parent.is_emergency_contact,
    }))
  );

  const serializedParents = JSON.stringify(
    guardians.map((guardian) => ({
      parentProfileId: guardian.parentProfileId,
      firstName: guardian.firstName.trim(),
      lastName: guardian.lastName.trim(),
      relation: guardian.relation,
      phone: guardian.phone.trim(),
      email: guardian.email.trim(),
      isEmergencyContact: guardian.isEmergencyContact,
    }))
  );

  function updateGuardian(index: number, patch: Partial<EditableGuardian>) {
    setGuardians((current) =>
      current.map((guardian, guardianIndex) =>
        guardianIndex === index
          ? {
            ...guardian,
            ...patch,
          }
          : guardian
      )
    );
  }

  function addGuardian() {
    setGuardians((current) => [
      ...current,
      {
        firstName: "",
        lastName: "",
        relation: "GUARDIAN",
        phone: "",
        email: "",
        isEmergencyContact: current.length === 0,
      },
    ]);
  }

  function removeGuardian(index: number) {
    setGuardians((current) => {
      const next = current.filter((_, guardianIndex) => guardianIndex !== index);
      if (next.length > 0 && !next.some((guardian) => guardian.isEmergencyContact)) {
        next[0] = {
          ...next[0],
          isEmergencyContact: true,
        };
      }
      return next;
    });
  }

  function setEmergencyContact(index: number) {
    setGuardians((current) =>
      current.map((guardian, guardianIndex) => ({
        ...guardian,
        isEmergencyContact: guardianIndex === index,
      }))
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href={`/dashboard/students/${student.id}`}
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Edit Student</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Update student information
          </p>
        </div>
      </div>

      {state.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {state.error}
        </div>
      )}

      <form action={formAction} className="space-y-8">
        <input type="hidden" name="profileId" value={student.id} />
        <input type="hidden" name="parents" value={serializedParents} readOnly />

        {/* Student Information */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-charcoal mb-4">
            Student Information
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <h3 className="text-sm font-semibold text-charcoal">Identity</h3>
            </div>
            <div>
              <label htmlFor="firstName" className="block text-sm font-medium text-charcoal">
                First Name *
              </label>
              <input
                id="firstName"
                name="firstName"
                defaultValue={student.first_name}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="lastName" className="block text-sm font-medium text-charcoal">
                Last Name *
              </label>
              <input
                id="lastName"
                name="lastName"
                defaultValue={student.last_name}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="rollNumber" className="block text-sm font-medium text-charcoal">
                Roll Number
              </label>
              <input
                id="rollNumber"
                name="rollNumber"
                defaultValue={student.roll_number}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="gender" className="block text-sm font-medium text-charcoal">
                Gender *
              </label>
              <select
                id="gender"
                name="gender"
                defaultValue={student.gender}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              >
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="dob" className="block text-sm font-medium text-charcoal">
                Date of Birth
              </label>
              <input
                id="dob"
                name="dob"
                type="date"
                defaultValue={student.dob ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div className="sm:col-span-2 border-t border-gray-100 pt-3">
              <h3 className="text-sm font-semibold text-charcoal">Contact and Compliance</h3>
            </div>
            <div>
              <label htmlFor="contactPhone" className="block text-sm font-medium text-charcoal">
                Contact Phone
              </label>
              <input
                id="contactPhone"
                name="contactPhone"
                defaultValue={student.contact_phone ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="contactEmail" className="block text-sm font-medium text-charcoal">
                Student Email
              </label>
              <input
                id="contactEmail"
                name="contactEmail"
                type="email"
                defaultValue={student.contact_email ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="aadhaarLast4" className="block text-sm font-medium text-charcoal">
                Aadhaar (last 4 digits only)
              </label>
              <input
                id="aadhaarLast4"
                name="aadhaarLast4"
                inputMode="numeric"
                pattern="\d{4}"
                maxLength={4}
                autoComplete="off"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
              <p className="mt-1 text-xs text-gray-inst">Never enter the full Aadhaar number.</p>
              {maskedAadhaar && (
                <p className="mt-1 text-xs text-gray-inst">Current: {maskedAadhaar}. Leave empty to keep it.</p>
              )}
              <label className="mt-2 flex items-center gap-2 text-sm text-charcoal">
                <input type="checkbox" name="clearAadhaar" />
                Remove the Aadhaar digits
              </label>
            </div>
            <div>
              <label htmlFor="religion" className="block text-sm font-medium text-charcoal">
                Religion
              </label>
              <input
                id="religion"
                name="religion"
                defaultValue={student.religion ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="category" className="block text-sm font-medium text-charcoal">
                Category
              </label>
              <select
                id="category"
                name="category"
                defaultValue={student.social_category ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              >
                <option value="">Select...</option>
                <option value="SC">SC</option>
                <option value="ST">ST</option>
                <option value="OBC">OBC</option>
              </select>
            </div>
            <div>
              <label htmlFor="emergencyContact" className="block text-sm font-medium text-charcoal">
                Emergency Contact
              </label>
              <input
                id="emergencyContact"
                name="emergencyContact"
                defaultValue={student.emergency_contact ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="previousSchool" className="block text-sm font-medium text-charcoal">
                Previous School
              </label>
              <input
                id="previousSchool"
                name="previousSchool"
                defaultValue={student.previous_school ?? ""}
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div id="transport" className="sm:col-span-2 border-t border-gray-100 pt-3">
              <h3 className="text-sm font-semibold text-charcoal">Transport</h3>
            </div>
            <div>
              <label htmlFor="transportMode" className="block text-sm font-medium text-charcoal">
                Mode of Transport
              </label>
              <select
                id="transportMode"
                name="transportMode"
                defaultValue={student.transport_mode ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              >
                <option value="">Select...</option>
                <option value="SCHOOL_BUS">School Bus</option>
                <option value="PRIVATE">Private Vehicle</option>
                <option value="WALK">Walk</option>
                <option value="AUTO">Auto / Rickshaw</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="transportRoute" className="block text-sm font-medium text-charcoal">
                Route / Bus Number
              </label>
              <input
                id="transportRoute"
                name="transportRoute"
                defaultValue={student.transport_route ?? ""}
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="transportPickupPoint" className="block text-sm font-medium text-charcoal">
                Pickup / Drop Point
              </label>
              <input
                id="transportPickupPoint"
                name="transportPickupPoint"
                defaultValue={student.transport_pickup_point ?? ""}
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div id="class-assignment" className="sm:col-span-2 border-t border-gray-100 pt-3">
              <h3 className="text-sm font-semibold text-charcoal">Class Assignment</h3>
            </div>
            <div>
              <label htmlFor="classId" className="block text-sm font-medium text-charcoal">
                Class
              </label>
              <select
                id="classId"
                name="classId"
                value={classId}
                onChange={(event) => setClassId(event.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              >
                <option value="">No class assigned</option>
                {classes.map((classOption) => (
                  <option key={classOption.id} value={classOption.id}>
                    {classOption.name} — {classOption.section}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="academicYear" className="block text-sm font-medium text-charcoal">
                Academic Year
              </label>
              <input
                id="academicYear"
                name="academicYear"
                value={academicYear}
                onChange={(event) => setAcademicYear(event.target.value)}
                placeholder="2026-27"
                pattern="[0-9]{4}-[0-9]{2}"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                name="actionIntent"
                value="changeClass"
                disabled={isPending}
                className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
              >
                Change Class
              </button>
            </div>
            <div className="sm:col-span-2 border-t border-gray-100 pt-3">
              <h3 className="text-sm font-semibold text-charcoal">Account</h3>
            </div>
            <div>
              <label htmlFor="status" className="block text-sm font-medium text-charcoal">
                Status *
              </label>
              <select
                id="status"
                name="status"
                defaultValue={student.status}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          </div>
        </div>

        {/* Parent / Guardian */}
        <div id="parents" className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-charcoal">Parent / Guardian</h2>
            <button
              type="button"
              onClick={addGuardian}
              className="inline-flex items-center rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Add Parent
            </button>
          </div>

          {guardians.length === 0 ? (
            <p className="text-sm text-gray-inst">No parent linked. Use Add Parent to create one.</p>
          ) : (
            <div className="space-y-4">
              {guardians.map((guardian, index) => (
                <div key={`${guardian.parentProfileId ?? "new"}-${index}`} className="rounded-lg border border-gray-200 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-charcoal">Guardian {index + 1}</h3>
                    <button
                      type="button"
                      onClick={() => removeGuardian(index)}
                      className="text-sm font-medium text-red-600 hover:text-red-700"
                    >
                      Remove Parent
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-sm font-medium text-charcoal">First Name *</label>
                      <input
                        value={guardian.firstName}
                        onChange={(event) => updateGuardian(index, { firstName: event.target.value })}
                        required
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-charcoal">Last Name *</label>
                      <input
                        value={guardian.lastName}
                        onChange={(event) => updateGuardian(index, { lastName: event.target.value })}
                        required
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-charcoal">Relation</label>
                      <select
                        value={guardian.relation}
                        onChange={(event) =>
                          updateGuardian(index, { relation: event.target.value as GuardianRelation })
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
                      >
                        <option value="FATHER">Father</option>
                        <option value="MOTHER">Mother</option>
                        <option value="GUARDIAN">Guardian</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-charcoal">Phone</label>
                      <input
                        value={guardian.phone}
                        onChange={(event) => updateGuardian(index, { phone: event.target.value })}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-sm font-medium text-charcoal">Email</label>
                      <input
                        type="email"
                        value={guardian.email}
                        onChange={(event) => updateGuardian(index, { email: event.target.value })}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
                      />
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-2">
                      <input
                        id={`isEmergencyContact-${index}`}
                        type="radio"
                        checked={guardian.isEmergencyContact}
                        onChange={() => setEmergencyContact(index)}
                        className="h-4 w-4 border-gray-300 text-indigo-brand focus:ring-saffron"
                      />
                      <label htmlFor={`isEmergencyContact-${index}`} className="text-sm text-charcoal">
                        Emergency contact
                      </label>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Health Record */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-charcoal mb-4">
            Health Record
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <h3 className="text-sm font-semibold text-charcoal">Core Health</h3>
            </div>
            <div>
              <label htmlFor="bloodGroup" className="block text-sm font-medium text-charcoal">
                Blood Group
              </label>
              <select
                id="bloodGroup"
                name="bloodGroup"
                defaultValue={student.blood_group ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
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
              <label htmlFor="allergies" className="block text-sm font-medium text-charcoal">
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
            <div className="sm:col-span-2">
              <label htmlFor="chronicConditions" className="block text-sm font-medium text-charcoal">
                Chronic Conditions
              </label>
              <textarea
                id="chronicConditions"
                name="chronicConditions"
                defaultValue={student.chronic_conditions ?? ""}
                rows={2}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="medications" className="block text-sm font-medium text-charcoal">
                Medications
              </label>
              <textarea
                id="medications"
                name="medications"
                defaultValue={student.medications ?? ""}
                rows={2}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="learningAccommodations" className="block text-sm font-medium text-charcoal">
                Learning Accommodations
              </label>
              <textarea
                id="learningAccommodations"
                name="learningAccommodations"
                defaultValue={student.learning_accommodations ?? ""}
                rows={2}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="specialInstructions" className="block text-sm font-medium text-charcoal">
                Special Instructions
              </label>
              <textarea
                id="specialInstructions"
                name="specialInstructions"
                defaultValue={student.special_instructions ?? ""}
                rows={3}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                id="alertFlag"
                name="alertFlag"
                type="checkbox"
                defaultChecked={student.alert_flag}
                className="h-4 w-4 rounded border-gray-300 text-indigo-brand focus:ring-saffron"
              />
              <label htmlFor="alertFlag" className="text-sm text-charcoal">
                Health Alert Flag
              </label>
            </div>
          </div>
        </div>

        {/* Submit */}
        <div className="flex gap-3">
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-6 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors disabled:opacity-50"
          >
            {isPending ? "Saving..." : "Save Changes"}
          </button>
          <Link
            href={`/dashboard/students/${student.id}`}
            className="inline-flex items-center rounded-lg border border-gray-300 px-6 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50 transition-colors"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
