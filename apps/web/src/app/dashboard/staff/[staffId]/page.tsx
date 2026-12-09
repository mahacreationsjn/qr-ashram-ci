import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Edit,
  Mail,
  Phone,
  Calendar,
  Building2,
  Shield,
  BookOpen,
} from "lucide-react";
import { STAFF_ROLE_BADGE_COLORS, STATUS_COLORS } from "./constants";
import type { StaffRole, ProfileStatus } from "./constants";
import { getStaffById } from "@/lib/data/staff";
import { getSignedUrl } from "@/lib/storage";
import { QRCodeCard } from "@/components/qr-code-card";
import { StaffPhotoUpload } from "./staff-photo-upload";
import { CreatedSuccessToast } from "./created-success-toast";

export default async function StaffProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ staffId: string }>;
  searchParams?: Promise<{ created?: string }> | { created?: string };
}) {
  const { staffId } = await params;
  const query = (await searchParams) ?? {};

  let staff;
  try {
    staff = await getStaffById(staffId);
  } catch {
    notFound();
  }
  if (!staff) notFound();

  const staffRole = (staff.staff_role ?? staff.role?.toUpperCase() ?? "STAFF_OPERATOR") as StaffRole;
  const status = (staff.status ?? "ACTIVE") as ProfileStatus;

  // Resolve signed URL for staff profile photo
  let photoUrl: string | null = null;
  if (staff.photo_path) {
    photoUrl = await getSignedUrl("profile-images", staff.photo_path);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {query.created === "1" && <CreatedSuccessToast />}
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/staff"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-charcoal">
              {staff.full_name}
            </h1>
            <span
              aria-label={`Role: ${staffRole}`}
              title={`Role: ${staffRole}`}
              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${STAFF_ROLE_BADGE_COLORS[staffRole] ?? "bg-slate-100 text-slate-600"}`}
            >
              {staffRole}
            </span>
            <span
              aria-label={`Status: ${status}`}
              title={`Status: ${status}`}
              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLORS[status] ?? "bg-slate-100 text-slate-600"}`}
            >
              {status}
            </span>
          </div>
          <p className="mt-1 text-sm text-gray-inst">{staff.designation}</p>
        </div>
        <Link
          href={`/dashboard/staff/${staffId}/edit`}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          <Edit className="h-4 w-4" />
          Edit
        </Link>
      </div>

      {/* Photo + Identity card */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-lg font-semibold text-charcoal">
          Identity & Contact
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Photo upload */}
          <div className="flex flex-col items-center sm:col-span-2 mb-2">
            <StaffPhotoUpload
              currentPhotoUrl={photoUrl}
              profileId={staff.id}
            />
          </div>
          <div className="flex items-start gap-3">
            <Phone className="mt-0.5 h-4 w-4 text-gray-inst" />
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
                Phone
              </p>
              <p className="text-sm text-charcoal">{staff.contact_phone || "—"}</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Mail className="mt-0.5 h-4 w-4 text-gray-inst" />
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
                Email
              </p>
              <p className="text-sm text-charcoal">{staff.contact_email || "—"}</p>
            </div>
          </div>
          {staff.qr_hash && (
            <div className="sm:col-span-2">
              <p className="text-xs font-medium uppercase tracking-wider text-gray-inst mb-2">
                QR Code
              </p>
              <QRCodeCard
                value={staff.qr_hash}
                label={staff.full_name}
                sublabel={staff.designation ?? staffRole}
              />
            </div>
          )}
        </div>
      </div>

      {/* Institutional Details */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-lg font-semibold text-charcoal">
          Institutional Details
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex items-start gap-3">
            <Shield className="mt-0.5 h-4 w-4 text-gray-inst" />
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
                Role
              </p>
              <p className="text-sm text-charcoal">{staffRole}</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Building2 className="mt-0.5 h-4 w-4 text-gray-inst" />
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
                Department
              </p>
              <p className="text-sm text-charcoal">{staff.department}</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Calendar className="mt-0.5 h-4 w-4 text-gray-inst" />
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
                Joined
              </p>
              <p className="text-sm text-charcoal">
                {staff.joined_date
                  ? new Date(staff.joined_date).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "long",
                    year: "numeric",
                  })
                  : "—"}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Class Assignments (teachers only) */}
      {staff.classes.length > 0 && (
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-gray-inst" />
            <h2 className="text-lg font-semibold text-charcoal">
              Class Assignments ({staff.classes.length})
            </h2>
          </div>
          <div className="divide-y divide-gray-100">
            {staff.classes.map((cls) => (
              <div
                key={cls.assignment_id}
                className="flex items-center justify-between py-3"
              >
                <span className="text-sm text-charcoal">{cls.class_name} — {cls.section}</span>
                {cls.is_class_teacher && (
                  <span className="rounded-full bg-saffron/20 px-2.5 py-0.5 text-xs font-medium text-saffron">
                    Class Teacher
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
