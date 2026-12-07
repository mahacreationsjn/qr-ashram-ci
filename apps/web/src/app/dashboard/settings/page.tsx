import { Building2, Users, GraduationCap, BookOpen } from "lucide-react";
import { getSchoolSettings } from "@/lib/data/settings";
import { getAuthContext } from "@/lib/rbac";
import { getSignedUrl } from "@/lib/storage";
import { SchoolSettingsForm } from "./settings-form";
import { ProfilePhotoUpload } from "./profile-photo-upload";
import { SchoolLogoUpload } from "./school-logo-upload";

export default async function SettingsPage() {
  const school = await getSchoolSettings();
  const ctx = await getAuthContext();

  // Resolve signed URL for profile photo if one exists
  let profilePhotoUrl: string | null = null;
  if (ctx && school.profile_photo_path) {
    profilePhotoUrl = await getSignedUrl("profile-images", school.profile_photo_path);
  }

  let logoUrl: string | null = null;
  if (school.logo_path) {
    logoUrl = await getSignedUrl("school-assets", school.logo_path);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-charcoal">Settings</h1>
        <p className="mt-1 text-sm text-gray-inst">
          School configuration and information
        </p>
      </div>

      {/* Quick Stats */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-inst">
            <GraduationCap className="h-4 w-4" />
            <span className="text-xs font-medium uppercase">Students</span>
          </div>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {school.total_students}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-inst">
            <Users className="h-4 w-4" />
            <span className="text-xs font-medium uppercase">Staff</span>
          </div>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {school.total_staff}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-inst">
            <BookOpen className="h-4 w-4" />
            <span className="text-xs font-medium uppercase">Classes</span>
          </div>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {school.total_classes}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-inst">
            <Building2 className="h-4 w-4" />
            <span className="text-xs font-medium uppercase">Academic Year</span>
          </div>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {school.academic_year}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* School Details — Editable */}
        <div className="space-y-6">
          <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-charcoal">
              School Logo
            </h2>
            <SchoolLogoUpload currentLogoUrl={logoUrl} />
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-charcoal">
              School Details
            </h2>
            <SchoolSettingsForm school={school} />
          </div>
        </div>

        {/* Right column */}
        <div className="space-y-6">
          {ctx && (
            <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-lg font-semibold text-charcoal">
                Your Profile Photo
              </h2>
              <ProfilePhotoUpload
                currentPhotoUrl={profilePhotoUrl}
                profileId={ctx.profileId}
              />
            </div>
          )}

          <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-charcoal">
              System Information
            </h2>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-gray-inst">Instance ID</dt>
                <dd className="font-mono text-xs text-charcoal">
                  {school.id.slice(0, 8)}…
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-inst">URL Slug</dt>
                <dd className="text-charcoal">{school.slug}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-inst">Subscription</dt>
                <dd>
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                      school.subscription_status === "active"
                        ? "bg-emerald-100 text-emerald-800"
                        : school.subscription_status === "trial"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {school.subscription_status}
                  </span>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-inst">Created</dt>
                <dd className="text-charcoal">
                  {new Date(school.created_at).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-inst">Last Updated</dt>
                <dd className="text-charcoal">
                  {new Date(school.updated_at).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
