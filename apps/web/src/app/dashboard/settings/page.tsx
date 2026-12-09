import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSchoolSettings, getSchoolSettingsHistory } from "@/lib/data/settings";
import { getAuthContext } from "@/lib/rbac";
import { getSignedUrl } from "@/lib/storage";
import { SchoolDocumentMarkUpload, SchoolLanguageForm, SchoolSettingsForm } from "./settings-form";
import { ProfilePhotoUpload } from "./profile-photo-upload";
import { SchoolLogoUpload } from "./school-logo-upload";
import { describeSettingsChange } from "./settings-history";

const sections = [
  { id: "school-profile", label: "School profile" },
  { id: "academic", label: "Academic" },
  { id: "admissions", label: "Admissions", href: "/dashboard/students" },
  { id: "fees", label: "Fees", href: "/dashboard/fees" },
  { id: "attendance", label: "Attendance", href: "/dashboard/attendance" },
  { id: "communication", label: "Communication", href: "/dashboard/communications" },
  { id: "staff-and-roles", label: "Staff and roles", href: "/dashboard/staff" },
  { id: "reports", label: "Reports", href: "/dashboard/reports" },
  { id: "billing", label: "Billing (view only)" },
  { id: "data-and-privacy", label: "Data and privacy", href: "/dashboard/audit" },
  { id: "language", label: "Language" },
] as const;

export default async function SettingsPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");
  if (ctx.role !== "school_admin") notFound();

  const [school, history] = await Promise.all([
    getSchoolSettings(ctx),
    getSchoolSettingsHistory(ctx),
  ]);
  const {
    name, telugu_name, address, udise_code, recognition_number, board_affiliation,
    medium, principal_name, contact_email, contact_phone,
  } = school;
  const [logoUrl, photoUrl] = await Promise.all([
    school.logo_path ? getSignedUrl("school-assets", school.logo_path) : null,
    school.profile_photo_path ? getSignedUrl("profile-images", school.profile_photo_path) : null,
  ]);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-charcoal">Settings</h1>
      <nav aria-label="Settings sections" className="flex flex-wrap gap-2">
        {sections.map(({ id, label }) => (
          <a key={id} href={`#${id}`} className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm hover:border-indigo-brand">
            {label}
          </a>
        ))}
        <a href="#history" className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm hover:border-indigo-brand">
          Change history
        </a>
      </nav>

      <Section id="school-profile" label="School profile">
        <p className="text-sm text-gray-inst">Editable by school admins. Changes appear in the audit log.</p>
        <SchoolSettingsForm version={school.updated_at} profile={{
          name, telugu_name, address, udise_code, recognition_number, board_affiliation,
          medium, principal_name, contact_email, contact_phone,
        }} />
        <div className="space-y-4 border-t border-gray-200 pt-4">
          <h3 className="font-semibold">School logo</h3>
          <SchoolLogoUpload currentLogoUrl={logoUrl} />
          <h3 className="font-semibold">Document marks</h3>
          <p id="mark-upload-rule" className="text-sm text-gray-inst">
            Use JPEG, PNG, or WebP up to 5 MB. Signatures and seals are private and appear on numbered documents.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <SchoolDocumentMarkUpload kind="signature" exists={!!school.signature_image_path} />
            <SchoolDocumentMarkUpload kind="seal" exists={!!school.seal_image_path} />
          </div>
        </div>
      </Section>

      <div className="grid gap-4 sm:grid-cols-2">
        {sections.slice(1).map((section) => (
          <Section key={section.id} id={section.id} label={section.label}>
            {section.id === "academic" && <p className="text-sm">Current academic year <strong>{school.academic_year}</strong></p>}
            {section.id === "billing" && (
              <dl className="space-y-2 text-sm">
                <div><dt className="inline text-gray-inst">Subscription </dt><dd className="inline font-medium">{school.subscription_status}</dd></div>
                <div><dt className="inline text-gray-inst">Current plan </dt><dd className="inline font-medium">{school.current_plan ?? "—"}</dd></div>
              </dl>
            )}
            {section.id === "language" && (
              <>
                <p className="text-sm text-gray-inst">Editable by school admins.</p>
                <SchoolLanguageForm language={school.language} />
              </>
            )}
            {"href" in section && (
              <Link href={section.href} className="text-sm font-medium text-indigo-brand hover:underline">
                {section.id === "data-and-privacy" ? "Open audit log" : `Open ${section.label.toLowerCase()}`}
              </Link>
            )}
          </Section>
        ))}
      </div>

      <Section id="history" label="Change history">
        {history.length === 0 ? <p className="text-sm text-gray-inst">No settings changes recorded yet.</p> : (
          <ul className="divide-y divide-gray-200">
            {history.map((entry) => {
              const change = describeSettingsChange(entry.metadata);
              return (
                <li key={entry.id} className="space-y-1 break-words py-3 text-sm">
                  <p className="font-medium">{change.field}</p>
                  <p>{change.oldValue} <span aria-label="changed to">→</span> {change.newValue}</p>
                  <p className="text-gray-inst">
                    {entry.actor} · <time dateTime={entry.created_at}>{new Intl.DateTimeFormat("en-IN", {
                      dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
                    }).format(new Date(entry.created_at))}</time>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        <Link href="/dashboard/audit" className="text-sm font-medium text-indigo-brand hover:underline">Open full audit log</Link>
      </Section>

      <Section id="profile-photo" label="Your profile photo">
        <ProfilePhotoUpload currentPhotoUrl={photoUrl} profileId={ctx.profileId} />
      </Section>
    </div>
  );
}

function Section({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-6 space-y-3 rounded-xl border border-gray-200 bg-white p-5">
      <h2 id={`${id}-heading`} className="text-lg font-semibold text-charcoal">{label}</h2>
      {children}
    </section>
  );
}
