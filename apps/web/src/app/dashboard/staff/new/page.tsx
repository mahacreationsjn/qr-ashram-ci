"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { registerStaff, type StaffActionState } from "../actions";

// ─── Constants ───────────────────────────────────────────────────────────────

const PHOTO_MAX_SIZE = 2 * 1024 * 1024;
const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";
const ALLOWED_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DRAFT_STORAGE_KEY = "staff-registration-draft-v1";

function createIdempotencyKey() {
  return crypto.randomUUID();
}

const STAFF_ROLES = [
  { value: "TEACHER", label: "Teacher" },
  { value: "SCHOOL_ADMIN", label: "School Admin" },
  { value: "STAFF_OPERATOR", label: "Staff Operator" },
];

const DEPARTMENTS = [
  "Administration",
  "Mathematics",
  "Science",
  "English",
  "Hindi",
  "Social Studies",
  "Computer Science",
  "Physical Education",
  "Arts",
  "Library",
  "Security",
  "Maintenance",
];

const DESIGNATION_OPTIONS = [
  "Senior Teacher",
  "Junior Teacher",
  "Head of Department",
  "Principal",
  "Vice Principal",
  "Administrative Officer",
  "Lab Assistant",
  "Support Staff",
  "Other (Custom)",
];

const STEPS = ["Identity", "Role & Info", "Review"] as const;
type Step = 1 | 2 | 3;

// ─── Form values ─────────────────────────────────────────────────────────────

interface FormValues {
  firstName: string;
  lastName: string;
  contactPhone: string;
  contactEmail: string;
  staffRole: string;
  department: string;
  designation: string;
  joinedDate: string;
}

interface DraftPayload {
  step: Step;
  values: FormValues;
}

function getStoredDraft(): DraftPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DraftPayload;
    if (!parsed?.values || !parsed?.step) return null;
    return parsed;
  } catch {
    return null;
  }
}

const INITIAL_VALUES: FormValues = {
  firstName: "",
  lastName: "",
  contactPhone: "",
  contactEmail: "",
  staffRole: "",
  department: "",
  designation: "",
  joinedDate: "",
};

// ─── Step-level validation ───────────────────────────────────────────────────

function validateStep(step: Step, values: FormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (step === 1) {
    if (!values.firstName.trim()) errors.firstName = "First name is required.";
    if (!values.lastName.trim()) errors.lastName = "Last name is required.";
    if (!values.contactPhone.trim()) {
      errors.contactPhone = "Phone is required.";
    } else if (!/^\+?[\d\s\-()]{7,20}$/.test(values.contactPhone.trim())) {
      errors.contactPhone = "Enter a valid phone number.";
    }
    if (values.contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.contactEmail.trim())) {
      errors.contactEmail = "Enter a valid email address.";
    }
  }
  if (step === 2) {
    if (!values.staffRole) errors.staffRole = "Staff role is required.";
    if (values.joinedDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.joinedDate)) {
        errors.joinedDate = "Use YYYY-MM-DD format (for example: 2025-04-01).";
      } else if (values.joinedDate > new Date().toISOString().split("T")[0]) {
        errors.joinedDate = "Joining date cannot be in the future.";
      }
    }
  }
  return errors;
}

// ─── Shared field/label classes ───────────────────────────────────────────────

const FIELD = "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand";
const FIELD_ERR = "w-full rounded-lg border border-red-400 bg-white px-3 py-2 text-sm focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500";
const LABEL = "mb-1 block text-sm font-medium text-charcoal";

// ─── Component ───────────────────────────────────────────────────────────────

export default function AddStaffPage() {
  const router = useRouter();
  const restoredDraft = useMemo(() => getStoredDraft(), []);
  const [step, setStep] = useState<Step>(restoredDraft?.step ?? 1);
  const [values, setValues] = useState<FormValues>(restoredDraft?.values ?? INITIAL_VALUES);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [submissionState, setSubmissionState] = useState<StaffActionState>({});
  const [isDragOver, setIsDragOver] = useState(false);
  const [designationMode, setDesignationMode] = useState<"preset" | "custom">(() => {
    const restoredDesignation = restoredDraft?.values.designation;
    if (!restoredDesignation) return "preset";
    const isPresetDesignation = DESIGNATION_OPTIONS
      .filter((option) => option !== "Other (Custom)")
      .includes(restoredDesignation);
    return isPresetDesignation ? "preset" : "custom";
  });
  const [idempotencyKey, setIdempotencyKey] = useState(createIdempotencyKey);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const submissionLockRef = useRef(false);

  useEffect(() => {
    if (!restoredDraft) return;
    toast.info("Restored your saved staff draft.");
  }, [restoredDraft]);

  useEffect(() => {
    const payload: DraftPayload = { step, values };
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
  }, [step, values]);

  function handleChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) {
    const { name, value } = e.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }
    if (submissionState.error) {
      setSubmissionState({});
      setIdempotencyKey(createIdempotencyKey());
    }
    // Reset review confirmation whenever any key field changes
    if (step === 3) setReviewConfirmed(false);
  }

  function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    processPhotoFile(file ?? null, e.target);
  }

  function processPhotoFile(file: File | null, input?: HTMLInputElement) {
    setPhotoError(null);
    setPhotoPreview(null);
    setPhotoFile(null);
    if (!file) return;
    if (file.size > PHOTO_MAX_SIZE) {
      setPhotoError("Photo must be under 2 MB.");
      if (input) input.value = "";
      return;
    }
    if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
      setPhotoError("Only JPG, PNG, or WebP files are allowed.");
      if (input) input.value = "";
      return;
    }
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    setReviewConfirmed(false);
    if (submissionState.error) {
      setSubmissionState({});
      setIdempotencyKey(createIdempotencyKey());
    }
    toast.success("Photo selected. It will be uploaded on registration.");
  }

  function handlePhotoDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragOver(false);
    const droppedFile = e.dataTransfer.files?.[0] ?? null;
    processPhotoFile(droppedFile);
  }

  function handleDesignationPresetChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const selected = e.target.value;
    if (selected === "Other (Custom)") {
      setDesignationMode("custom");
      setValues((prev) => ({ ...prev, designation: "" }));
      return;
    }
    setDesignationMode("preset");
    setValues((prev) => ({ ...prev, designation: selected }));
  }

  function handleCancel() {
    if (Object.values(values).some((value) => value.trim().length > 0) || photoFile) {
      const confirmed = window.confirm(
        "Leave this page? Your draft is saved and can be restored when you return."
      );
      if (!confirmed) return;
    }
    router.push("/dashboard/staff");
  }

  function handleNext() {
    const errors = validateStep(step, values);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setStep((s) => (s < 3 ? ((s + 1) as Step) : s));
  }

  function handleBack() {
    setFieldErrors({});
    setStep((s) => (s > 1 ? ((s - 1) as Step) : s));
    setReviewConfirmed(false);
  }

  async function handleSubmit() {
    if (!reviewConfirmed || isSubmitting || isRedirecting || submissionLockRef.current) return;

    submissionLockRef.current = true;
    setIsSubmitting(true);
    setIsRedirecting(false);
    setSubmissionState({});

    const formData = new FormData();
    formData.set("firstName", values.firstName.trim());
    formData.set("lastName", values.lastName.trim());
    formData.set("contactPhone", values.contactPhone.trim());
    formData.set("contactEmail", values.contactEmail.trim());
    formData.set("staffRole", values.staffRole);
    formData.set("department", values.department);
    formData.set("designation", values.designation.trim());
    formData.set("joinedDate", values.joinedDate);
    formData.set("_idempotency_key", idempotencyKey);
    if (photoFile) formData.set("photo", photoFile);

    let result: StaffActionState;
    try {
      result = await registerStaff({}, formData);
    } catch {
      submissionLockRef.current = false;
      setIsSubmitting(false);
      const fallback = {
        error: "Request failed due to a network or server issue. Please retry.",
      };
      setSubmissionState(fallback);
      toast.error(fallback.error);
      return;
    }

    if (result?.error) {
      submissionLockRef.current = false;
      setIsSubmitting(false);
      setSubmissionState(result);
      setIdempotencyKey(createIdempotencyKey());
      toast.error(result.error);
      return;
    }

    setIsRedirecting(true);
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    setIdempotencyKey(createIdempotencyKey());

    if (result?.profileId) {
      router.replace(`/dashboard/staff/${result.profileId}?created=1`);
    } else {
      router.replace("/dashboard/staff?created=1");
    }
  }

  const fullName =
    [values.firstName.trim(), values.lastName.trim()].filter(Boolean).join(" ") || "—";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/staff"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Add Staff Member</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Register a new staff member with role and department
          </p>
        </div>
      </div>

      {/* Step progress */}
      <div className="flex items-center gap-0">
        {STEPS.map((label, idx) => {
          const num = idx + 1;
          const done = num < step;
          const active = num === step;
          return (
            <div key={label} className="flex flex-1 items-center">
              <div className="flex flex-col items-center gap-1">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold transition-colors ${done
                    ? "bg-emerald-500 text-white"
                    : active
                      ? "bg-indigo-brand text-white"
                      : "bg-gray-100 text-gray-400"
                    }`}
                >
                  {done ? <CheckCircle2 className="h-4 w-4" /> : num}
                </div>
                <span
                  className={`text-xs font-medium ${active ? "text-indigo-brand" : done ? "text-emerald-600" : "text-gray-400"}`}
                >
                  {label}
                </span>
              </div>
              {idx < STEPS.length - 1 && (
                <div
                  className={`mx-2 mb-4 h-0.5 flex-1 transition-colors ${done ? "bg-emerald-400" : "bg-gray-200"}`}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Step 1: Identity */}
      {step === 1 && (
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm space-y-4">
          <h2 className="text-lg font-semibold text-charcoal">Identity Information</h2>

          {/* Photo upload */}
          <div className="flex flex-col items-center gap-2 pb-2">
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragOver(false);
              }}
              onDrop={handlePhotoDrop}
              className="group relative cursor-pointer focus:outline-none"
              aria-label="Upload profile photo"
            >
              <div className={`h-24 w-24 overflow-hidden rounded-full border-2 border-dashed bg-gray-50 flex items-center justify-center transition-colors ${isDragOver ? "border-indigo-brand" : "border-gray-300 group-hover:border-indigo-brand"
                }`}>
                {photoPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photoPreview}
                    alt="Photo preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-gray-400">
                    <Camera className="h-6 w-6" />
                    <span className="text-xs">Add Photo</span>
                  </div>
                )}
              </div>
              <div className="absolute bottom-0 right-0 rounded-full bg-indigo-brand p-1.5 shadow border-2 border-white">
                <Camera className="h-3 w-3 text-white" />
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={PHOTO_ACCEPT}
              className="hidden"
              onChange={handlePhotoChange}
            />
            {photoError && <p className="text-xs text-red-500">{photoError}</p>}
            <p className="text-xs text-gray-inst">Optional · JPG, PNG or WebP · max 2 MB · drag and drop supported</p>
            {photoFile && (
              <div className="text-center text-xs text-emerald-700">
                <p>Selected: {photoFile.name}</p>
                <button
                  type="button"
                  onClick={() => {
                    setPhotoFile(null);
                    setPhotoPreview(null);
                    setPhotoError(null);
                    if (fileInputRef.current) fileInputRef.current.value = "";
                  }}
                  className="mt-1 rounded border border-gray-300 px-2 py-0.5 text-gray-inst hover:bg-gray-50"
                >
                  Remove photo
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="firstName" className={LABEL}>First Name <span className="text-red-500">*</span></label>
              <input
                id="firstName"
                type="text"
                name="firstName"
                value={values.firstName}
                onChange={handleChange}
                placeholder="e.g. Vikram"
                className={fieldErrors.firstName ? FIELD_ERR : FIELD}
              />
              {fieldErrors.firstName && <p className="mt-1 text-xs text-red-500">{fieldErrors.firstName}</p>}
            </div>
            <div>
              <label htmlFor="lastName" className={LABEL}>Last Name <span className="text-red-500">*</span></label>
              <input
                id="lastName"
                type="text"
                name="lastName"
                value={values.lastName}
                onChange={handleChange}
                placeholder="e.g. Singh"
                className={fieldErrors.lastName ? FIELD_ERR : FIELD}
              />
              {fieldErrors.lastName && <p className="mt-1 text-xs text-red-500">{fieldErrors.lastName}</p>}
            </div>
            <div>
              <label htmlFor="contactPhone" className={LABEL}>Phone <span className="text-red-500">*</span></label>
              <input
                id="contactPhone"
                type="tel"
                name="contactPhone"
                value={values.contactPhone}
                onChange={handleChange}
                placeholder="+91 99887 76655"
                className={fieldErrors.contactPhone ? FIELD_ERR : FIELD}
                aria-required="true"
              />
              {fieldErrors.contactPhone && <p className="mt-1 text-xs text-red-500">{fieldErrors.contactPhone}</p>}
            </div>
            <div>
              <label htmlFor="contactEmail" className={LABEL}>Email <span className="text-gray-inst">(Optional)</span></label>
              <input
                id="contactEmail"
                type="email"
                name="contactEmail"
                value={values.contactEmail}
                onChange={handleChange}
                placeholder="vikram@example.com"
                className={fieldErrors.contactEmail ? FIELD_ERR : FIELD}
              />
              {fieldErrors.contactEmail && <p className="mt-1 text-xs text-red-500">{fieldErrors.contactEmail}</p>}
            </div>
          </div>
        </section>
      )}

      {/* Step 2: Role & Info */}
      {step === 2 && (
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm space-y-4">
          <h2 className="text-lg font-semibold text-charcoal">Role & Institutional Info</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="staffRole" className={LABEL}>Staff Role <span className="text-red-500">*</span></label>
              <select
                id="staffRole"
                name="staffRole"
                value={values.staffRole}
                onChange={handleChange}
                className={fieldErrors.staffRole ? FIELD_ERR : FIELD}
              >
                <option value="">Select role...</option>
                {STAFF_ROLES.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
              {fieldErrors.staffRole && <p className="mt-1 text-xs text-red-500">{fieldErrors.staffRole}</p>}
            </div>
            <div>
              <label htmlFor="department" className={LABEL}>Department <span className="text-gray-inst">(Optional)</span></label>
              <select
                id="department"
                name="department"
                value={values.department}
                onChange={handleChange}
                className={FIELD}
              >
                <option value="">Select department...</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="designationPreset" className={LABEL}>Designation <span className="text-gray-inst">(Optional)</span></label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  id="designationPreset"
                  name="designationPreset"
                  value={designationMode === "custom" ? "Other (Custom)" : values.designation}
                  onChange={handleDesignationPresetChange}
                  className={FIELD}
                >
                  <option value="">Select designation...</option>
                  {DESIGNATION_OPTIONS.map((designation) => (
                    <option key={designation} value={designation}>{designation}</option>
                  ))}
                </select>
                <input
                  id="designation"
                  type="text"
                  name="designation"
                  value={values.designation}
                  onChange={handleChange}
                  placeholder="Custom designation"
                  className={FIELD}
                  disabled={designationMode === "preset" && !!values.designation}
                  aria-label="Custom designation"
                />
              </div>
            </div>
            <div>
              <label htmlFor="joinedDate" className={LABEL}>Joining Date <span className="text-gray-inst">(Optional)</span></label>
              <input
                id="joinedDate"
                type="date"
                name="joinedDate"
                value={values.joinedDate}
                onChange={handleChange}
                max={new Date().toISOString().split("T")[0]}
                className={fieldErrors.joinedDate ? FIELD_ERR : FIELD}
                aria-describedby="joinedDateHint"
              />
              <p id="joinedDateHint" className="mt-1 text-xs text-gray-inst">Use calendar picker or format YYYY-MM-DD (for example: 2025-04-01).</p>
              {fieldErrors.joinedDate && <p className="mt-1 text-xs text-red-500">{fieldErrors.joinedDate}</p>}
            </div>
          </div>
        </section>
      )}

      {/* Step 3: Review */}
      {step === 3 && (
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm space-y-4">
          <h2 className="text-lg font-semibold text-charcoal">Review Details</h2>

          {/* Photo preview */}
          {photoPreview && (
            <div className="flex items-center gap-4 pb-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoPreview}
                alt="Profile photo preview"
                className="h-20 w-20 rounded-full object-cover border border-gray-200"
              />
              <p className="text-sm text-gray-inst">Profile photo selected</p>
            </div>
          )}

          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 text-sm">
            <div>
              <dt className="font-medium text-gray-inst">Full Name</dt>
              <dd className="text-charcoal">{fullName}</dd>
            </div>
            {values.contactPhone && (
              <div>
                <dt className="font-medium text-gray-inst">Phone</dt>
                <dd className="text-charcoal">{values.contactPhone}</dd>
              </div>
            )}
            {values.contactEmail && (
              <div>
                <dt className="font-medium text-gray-inst">Email</dt>
                <dd className="text-charcoal">{values.contactEmail}</dd>
              </div>
            )}
            <div>
              <dt className="font-medium text-gray-inst">Role</dt>
              <dd className="text-charcoal">
                {STAFF_ROLES.find((r) => r.value === values.staffRole)?.label ?? values.staffRole}
              </dd>
            </div>
            {values.department && (
              <div>
                <dt className="font-medium text-gray-inst">Department</dt>
                <dd className="text-charcoal">{values.department}</dd>
              </div>
            )}
            {values.designation && (
              <div>
                <dt className="font-medium text-gray-inst">Designation</dt>
                <dd className="text-charcoal">{values.designation}</dd>
              </div>
            )}
            {values.joinedDate && (
              <div>
                <dt className="font-medium text-gray-inst">Joining Date</dt>
                <dd className="text-charcoal">
                  {new Date(values.joinedDate).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "long",
                    year: "numeric",
                  })}
                </dd>
              </div>
            )}
          </dl>

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm text-amber-800 font-medium mb-3">
              Please review all details before registering. Once submitted, the record will be created immediately.
            </p>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={reviewConfirmed}
                onChange={(e) => setReviewConfirmed(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-indigo-brand focus:ring-indigo-brand"
              />
              <span className="text-sm text-amber-900 font-medium">
                I confirm the details are correct and ready to register
              </span>
            </label>
          </div>

          {submissionState.error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <p>{submissionState.error}</p>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={isSubmitting || isRedirecting || !reviewConfirmed}
                className="mt-2 rounded border border-red-300 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                Retry submission
              </button>
            </div>
          )}
        </section>
      )}

      {/* Navigation */}
      <div className="flex items-center justify-between">
        {step > 1 ? (
          <button
            type="button"
            onClick={handleBack}
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50 disabled:opacity-50"
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </button>
        ) : (
          <button
            type="button"
            onClick={handleCancel}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50"
          >
            <ChevronLeft className="h-4 w-4" /> Cancel
          </button>
        )}

        {step < 3 && (
          <button
            type="button"
            onClick={handleNext}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-indigo-brand/90 transition-colors"
          >
            {step === 2 ? "Review Details" : "Next"}
            <ChevronRight className="h-4 w-4" />
          </button>
        )}

        {step === 3 && (
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || isRedirecting || !reviewConfirmed}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-indigo-brand/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> {isRedirecting ? "Creating staff profile..." : photoFile ? "Registering and uploading photo..." : "Registering..."}
              </>
            ) : (
              <>
                <UserPlus className="h-4 w-4" /> Register Staff Member
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

