import { maskAadhaarLast4 } from "@/lib/aadhaar";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Edit, AlertTriangle, Calendar, User, Bus, GraduationCap, Users } from "lucide-react";
import { getStudentById } from "@/lib/data/students";
import { getStudentClassOptions } from "@/lib/data/students";
import { getSignedUrl } from "@/lib/storage";
import { QRCodeCard } from "@/components/qr-code-card";
import { getStudentDocuments } from "./documents-actions";
import { StudentDocumentsPanel } from "./student-documents-panel";
import { StudentPhotoUpload } from "./student-photo-upload";
import { SiblingLinkForm, UnlinkSiblingButton } from "./sibling-link-form";
import { ParentManagement } from "./parent-management";
import { ClassChangeForm } from "./class-change-form";
import { StatusChangeForm } from "./status-change-form";

export default async function StudentDetailPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const { studentId } = await params;

  let student;
  try {
    student = await getStudentById(studentId);
  } catch {
    notFound();
  }

  if (!student) notFound();

  const maskedAadhaar = maskAadhaarLast4(student.aadhaar_last4);

  const documents = await getStudentDocuments(studentId);
  const classOptions = await getStudentClassOptions();

  // Resolve signed URL for student profile photo
  let photoUrl: string | null = null;
  if (student.photo_path) {
    photoUrl = await getSignedUrl("profile-images", student.photo_path);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard/students"
            className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-charcoal">
                {student.full_name}
              </h1>
              {student.alert_flag && (
                <AlertTriangle className="h-5 w-5 text-amber-500" />
              )}
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${student.status === "ACTIVE"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-slate-100 text-slate-500"
                  }`}
              >
                {student.status}
              </span>
            </div>
            <p className="mt-1 text-sm text-gray-inst">
              {student.admission_number} · {student.class_name}
              {student.section ? ` — ${student.section}` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/dashboard/students/${studentId}/edit`}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
          >
            <Edit className="h-4 w-4" />
            Edit
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Student Info */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-charcoal mb-4">
            Student Information
          </h2>

          {/* Profile Photo */}
          <div className="mb-6 flex justify-center">
            <StudentPhotoUpload
              currentPhotoUrl={photoUrl}
              profileId={student.id}
              studentId={studentId}
            />
          </div>

          <dl className="space-y-3">
            <div className="flex items-start gap-3">
              <User className="mt-0.5 h-4 w-4 text-gray-inst shrink-0" />
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Full Name</dt>
                <dd className="text-sm text-charcoal">{student.full_name}</dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Calendar className="mt-0.5 h-4 w-4 text-gray-inst shrink-0" />
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Date of Birth</dt>
                <dd className="text-sm text-charcoal">
                  {student.dob
                    ? new Date(student.dob).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "long",
                      year: "numeric",
                    })
                    : "—"}
                </dd>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Gender</dt>
                <dd className="text-sm text-charcoal">{student.gender || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Roll Number</dt>
                <dd className="text-sm text-charcoal">{student.roll_number || "—"}</dd>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Student Phone</dt>
                <dd className="text-sm text-charcoal">{student.contact_phone || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Student Email</dt>
                <dd className="text-sm text-charcoal">{student.contact_email || "—"}</dd>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Aadhaar</dt>
                <dd className="text-sm text-charcoal">{maskedAadhaar ?? "—"}
                  {student.aadhaar_verified_at && <span className="block">Verified by school</span>}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Emergency Contact</dt>
                <dd className="text-sm text-charcoal">{student.emergency_contact || "—"}</dd>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Religion</dt>
                <dd className="text-sm text-charcoal">{student.religion || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Category</dt>
                <dd className="text-sm text-charcoal">{student.social_category || "—"}</dd>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Academic Year</dt>
                <dd className="text-sm text-charcoal">{student.academic_year || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">Enrollment Date</dt>
                <dd className="text-sm text-charcoal">
                  {student.enrollment_date
                    ? new Date(student.enrollment_date).toLocaleDateString("en-IN")
                    : "—"}
                </dd>
              </div>
            </div>
            {student.previous_school && (
              <div className="flex items-start gap-3">
                <GraduationCap className="mt-0.5 h-4 w-4 text-gray-inst shrink-0" />
                <div>
                  <dt className="text-xs font-medium text-gray-inst uppercase">Previous School</dt>
                  <dd className="text-sm text-charcoal">{student.previous_school}</dd>
                </div>
              </div>
            )}
            {student.transport_mode && (
              <div className="border-t border-gray-100 pt-3 space-y-3">
                <div className="flex items-start gap-3">
                  <Bus className="mt-0.5 h-4 w-4 text-gray-inst shrink-0" />
                  <div>
                    <dt className="text-xs font-medium text-gray-inst uppercase">Transport Mode</dt>
                    <dd className="text-sm text-charcoal">{student.transport_mode.replace("_", " ")}</dd>
                  </div>
                </div>
                {student.transport_route && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <dt className="text-xs font-medium text-gray-inst uppercase">Route / Bus No.</dt>
                      <dd className="text-sm text-charcoal">{student.transport_route}</dd>
                    </div>
                    {student.transport_pickup_point && (
                      <div>
                        <dt className="text-xs font-medium text-gray-inst uppercase">Pickup Point</dt>
                        <dd className="text-sm text-charcoal">{student.transport_pickup_point}</dd>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {student.qr_hash && (
              <div>
                <dt className="text-xs font-medium text-gray-inst uppercase">QR Code</dt>
                <dd className="mt-1">
                  <QRCodeCard
                    value={student.qr_hash}
                    label={student.full_name}
                    sublabel={`${student.class_name}${student.section ? ` — ${student.section}` : ""}`}
                  />
                </dd>
              </div>
            )}
          </dl>
        </div>

        {/* Health Record */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-charcoal mb-4">
            Health Record
          </h2>
          <dl className="space-y-3">
            <div>
              <dt className="text-xs font-medium text-gray-inst uppercase">Blood Group</dt>
              <dd className="text-sm text-charcoal">{student.blood_group || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-gray-inst uppercase">Allergies</dt>
              <dd className="text-sm text-charcoal">
                {student.allergies.length > 0 ? (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {student.allergies.map((a: string) => (
                      <span
                        key={a}
                        className="inline-block rounded bg-red-50 px-2 py-0.5 text-xs text-red-700"
                      >
                        {a}
                      </span>
                    ))}
                  </div>
                ) : (
                  "None reported"
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-gray-inst uppercase">Special Instructions</dt>
              <dd className="text-sm text-charcoal">
                {student.special_instructions || "None"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-gray-inst uppercase">Chronic Conditions</dt>
              <dd className="text-sm text-charcoal">
                {student.chronic_conditions || "None reported"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-gray-inst uppercase">Medications</dt>
              <dd className="text-sm text-charcoal">
                {student.medications || "None reported"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-gray-inst uppercase">Learning Accommodations</dt>
              <dd className="text-sm text-charcoal">
                {student.learning_accommodations || "None reported"}
              </dd>
            </div>
            {student.alert_flag && (
              <div className="mt-2 rounded-lg bg-amber-50 border border-amber-200 p-3">
                <div className="flex items-center gap-2 text-amber-800">
                  <AlertTriangle className="h-4 w-4" />
                  <span className="text-sm font-medium">Health Alert Active</span>
                </div>
              </div>
            )}
          </dl>
        </div>

        {/* Parent / Guardian */}
        <ParentManagement parents={student.parents} studentId={studentId} />

        {/* Class Assignment */}
        <ClassChangeForm
          studentId={studentId}
          currentClassName={student.class_name}
          currentSection={student.section}
          currentAcademicYear={student.class_academic_year || student.academic_year}
          classOptions={classOptions}
        />

        {/* Enrollment Status */}
        <StatusChangeForm
          studentId={studentId}
          currentStatus={student.enrollment_status}
          currentReason={student.enrollment_status_reason}
          currentDate={student.enrollment_status_date}
        />

        {/* Siblings */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-charcoal flex items-center gap-2">
              <Users className="h-5 w-5 text-gray-inst" />
              Siblings
            </h2>
          </div>
          {student.siblings.length > 0 ? (
            <div className="flex flex-wrap gap-3">
              {student.siblings.map((sibling) => (
                <div
                  key={sibling.id}
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm"
                >
                  <Link
                    href={`/dashboard/students/${sibling.id}`}
                    className="inline-flex items-center gap-2 hover:underline"
                  >
                    <User className="h-4 w-4 text-gray-inst" />
                    <span className="font-medium text-charcoal">{sibling.full_name}</span>
                    <span className="text-xs text-gray-inst">{sibling.admission_number}</span>
                  </Link>
                  <UnlinkSiblingButton studentId={studentId} siblingId={sibling.id} />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-inst">No siblings linked.</p>
          )}
          <SiblingLinkForm studentId={studentId} />
        </div>
      </div>

      {/* Documents Section — full width */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-charcoal mb-4">
          Documents & Certificates
        </h2>
        <StudentDocumentsPanel
          studentId={studentId}
          documents={documents}
        />
      </div>
    </div>
  );
}
