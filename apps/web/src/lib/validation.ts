// QR-Ashram v1.0 — Input Validation Schemas
// Authority: v1.0-capability-dossier.md
// All server-action inputs must be validated at system boundary

import { z } from "zod";

// ─── Common ───

const trimmedString = z.string().trim();
const nonEmpty = trimmedString.min(1, "This field is required");
const phone = trimmedString
  .regex(/^\+?[\d\s\-()]{7,20}$/, "Invalid phone number")
  .or(z.literal(""))
  .optional();
const requiredPhone = trimmedString
  .min(1, "Phone is required")
  .regex(/^\+?[\d\s\-()]{7,20}$/, "Invalid phone number");
const email = z.string().email("Invalid email").or(z.literal("")).optional();
const optionalIsoDate = z
  .preprocess((value) => (value === "" ? undefined : value), trimmedString.optional())
  .refine(
    (value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value),
    "Use YYYY-MM-DD format"
  )
  .refine(
    (value) => !value || value <= new Date().toISOString().slice(0, 10),
    "Joining date cannot be in the future"
  );
const guardianRelation = z.enum(["FATHER", "MOTHER", "GUARDIAN"]);
const socialCategorySchema = z.enum(["SC", "ST", "OBC"]);
const academicYearSchema = nonEmpty.regex(
  /^\d{4}-\d{2}$/,
  "Format: YYYY-YY (e.g. 2024-25)"
);
const optionalAcademicYearSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  trimmedString
    .regex(/^\d{4}-\d{2}$/, "Format: YYYY-YY (e.g. 2024-25)")
    .optional()
);
const aadhaarLast4Schema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string({ error: "Aadhaar: enter exactly 4 digits." }).refine(
    (value) => /^\d{4}$/.test(value),
    {
      error: ({ input }) => typeof input === "string" && /^\d{12}$/.test(input.replace(/[\s-]/g, ""))
        ? "Enter only the last 4 digits of Aadhaar."
        : "Aadhaar: enter exactly 4 digits.",
    }
  ).optional()
);
export const BLOOD_GROUP_OPTIONS = [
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
const bloodGroupSchema = z.enum(BLOOD_GROUP_OPTIONS);
const transportModeSchema = z.enum(["SCHOOL_BUS", "PRIVATE", "WALK", "AUTO", "OTHER"]);

const guardianSchema = z.object({
  firstName: nonEmpty.max(100, "Max 100 characters"),
  lastName: nonEmpty.max(100, "Max 100 characters"),
  relation: guardianRelation,
  phone,
  email,
});
const editableGuardianSchema = guardianSchema.extend({
  parentProfileId: z.preprocess(
    (value) => (value === "" ? undefined : value),
    trimmedString.optional()
  ),
  isEmergencyContact: z.boolean().optional(),
});
const allergiesSchema = z.preprocess(
  (value) => {
    if (Array.isArray(value)) {
      return value;
    }

    if (typeof value !== "string") {
      return value;
    }

    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  },
  z.array(trimmedString.min(1, "Allergy cannot be empty")).max(20, "Max 20 allergies").default([])
);

// ─── Student Registration ───

export const registerStudentSchema = z.object({
  firstName: nonEmpty.max(100, "Max 100 characters"),
  lastName: nonEmpty.max(100, "Max 100 characters"),
  admissionNumber: nonEmpty.max(50, "Max 50 characters"),
  rollNumber: trimmedString.max(20).optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"], {
    error: "Gender is required",
  }),
  dob: trimmedString.optional(),
  classId: trimmedString.optional(),
  academicYear: academicYearSchema,
  contactPhone: phone,
  contactEmail: email,
  aadhaarLast4: aadhaarLast4Schema,
  religion: trimmedString.max(100).optional(),
  category: z.preprocess(
    (value) => (value === "" ? undefined : value),
    socialCategorySchema.optional()
  ),
  emergencyContact: phone,
  previousSchool: trimmedString.max(200).optional(),
  // Transport
  transportMode: z.preprocess(
    (value) => (value === "" ? undefined : value),
    transportModeSchema.optional()
  ),
  transportRoute: trimmedString.max(200).optional(),
  transportPickupPoint: trimmedString.max(200).optional(),
  parents: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }

      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    },
    z.array(guardianSchema).min(1, "At least one guardian is required")
  ),
  // Health
  bloodGroup: z.preprocess(
    (value) => (value === "" ? undefined : value),
    bloodGroupSchema.optional()
  ),
  allergies: allergiesSchema,
  chronicConditions: trimmedString.max(500).optional(),
  medications: trimmedString.max(500).optional(),
  learningAccommodations: trimmedString.max(500).optional(),
  specialInstructions: trimmedString.max(500).optional(),
  alertFlag: z.boolean().optional(),
});

export const registerStudentStep1Schema = registerStudentSchema.pick({
  firstName: true,
  lastName: true,
  admissionNumber: true,
  rollNumber: true,
  gender: true,
  dob: true,
  classId: true,
  academicYear: true,
  contactPhone: true,
  contactEmail: true,
  aadhaarLast4: true,
  religion: true,
  category: true,
  emergencyContact: true,
});

export const registerStudentStep2Schema = registerStudentSchema.pick({
  bloodGroup: true,
  allergies: true,
  chronicConditions: true,
  medications: true,
  learningAccommodations: true,
  specialInstructions: true,
  alertFlag: true,
});

export const registerStudentStep3Schema = registerStudentSchema.pick({
  parents: true,
});

export const registerStudentWizardSchema = registerStudentSchema.extend({
  photoName: trimmedString.optional(),
});

export type RegisterStudentInput = z.infer<typeof registerStudentSchema>;
export type RegisterStudentWizardInput = z.infer<typeof registerStudentWizardSchema>;
export type RegisterStudentGuardianInput = z.infer<typeof guardianSchema>;
export type BloodGroupValue = z.infer<typeof bloodGroupSchema>;

// ─── Update Student ───

export const updateStudentSchema = z.object({
  profileId: nonEmpty,
  firstName: nonEmpty.max(100, "Max 100 characters"),
  lastName: nonEmpty.max(100, "Max 100 characters"),
  rollNumber: trimmedString.max(20).optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"], {
    error: "Gender is required",
  }),
  dob: trimmedString.optional(),
  contactPhone: phone,
  contactEmail: email,
  aadhaarLast4: aadhaarLast4Schema,
  clearAadhaar: z.boolean().optional(),
  religion: trimmedString.max(100).optional(),
  category: z.preprocess(
    (value) => (value === "" ? undefined : value),
    socialCategorySchema.optional()
  ),
  emergencyContact: phone,
  previousSchool: trimmedString.max(200).optional(),
  // Transport
  transportMode: z.preprocess(
    (value) => (value === "" ? undefined : value),
    transportModeSchema.optional()
  ),
  transportRoute: trimmedString.max(200).optional(),
  transportPickupPoint: trimmedString.max(200).optional(),
  classId: z.preprocess(
    (value) => (value === "" ? undefined : value),
    trimmedString.optional()
  ),
  academicYear: optionalAcademicYearSchema,
  parents: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }

      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    },
    z.array(editableGuardianSchema).optional()
  ),
  bloodGroup: z.preprocess(
    (value) => (value === "" ? undefined : value),
    bloodGroupSchema.optional()
  ),
  allergies: allergiesSchema,
  chronicConditions: trimmedString.max(500).optional(),
  medications: trimmedString.max(500).optional(),
  learningAccommodations: trimmedString.max(500).optional(),
  specialInstructions: trimmedString.max(500).optional(),
  alertFlag: z.boolean().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]),
}).superRefine((value, ctx) => {
  if (value.classId && !value.academicYear) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["academicYear"],
      message: "Academic year is required when class is selected",
    });
  }
});

export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;

// ─── Staff Registration ───

export const registerStaffSchema = z.object({
  firstName: nonEmpty.max(100, "Max 100 characters"),
  lastName: nonEmpty.max(100, "Max 100 characters"),
  contactPhone: requiredPhone,
  contactEmail: email,
  staffRole: z.enum(["TEACHER", "SCHOOL_ADMIN", "STAFF_OPERATOR"], {
    error: "Staff role is required",
  }),
  designation: trimmedString.max(200).optional(),
  department: trimmedString.max(100).optional(),
  joinedDate: optionalIsoDate,
});

export type RegisterStaffInput = z.infer<typeof registerStaffSchema>;

// ─── Update Staff Profile ───

export const updateStaffSchema = z.object({
  profileId: nonEmpty,
  firstName: nonEmpty.max(100),
  lastName: nonEmpty.max(100),
  contactPhone: phone,
  contactEmail: email,
  designation: trimmedString.max(200).optional(),
  department: trimmedString.max(100).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]),
});

export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

// ─── Attendance ───

export const markAttendanceSchema = z.object({
  classId: nonEmpty,
  sessionDate: nonEmpty,
  sessionType: z.enum(["regular", "exam", "event"]).default("regular"),
  marks: z.array(
    z.object({
      studentId: nonEmpty,
      studentName: nonEmpty,
      rollNumber: z.string().nullable(),
      statusId: z.number().int().min(1).max(5),
      remarks: z.string().max(500).default(""),
    })
  ).min(1, "At least one student mark is required"),
});

export type MarkAttendanceInput = z.infer<typeof markAttendanceSchema>;

// ─── Fee Ledger ───

export const createFeeLedgerSchema = z.object({
  student_id: nonEmpty,
  fee_type: nonEmpty.max(100),
  amount: z
    .number({ error: "Amount must be a number" })
    .positive("Amount must be positive")
    .max(10_000_000, "Amount too large"),
  due_date: nonEmpty,
  academic_year: nonEmpty.regex(
    /^\d{4}-\d{2}$/,
    "Format: YYYY-YY (e.g. 2024-25)"
  ),
});

export type CreateFeeLedgerInput = z.infer<typeof createFeeLedgerSchema>;

// ─── Fee Transaction ───

export const recordPaymentSchema = z.object({
  ledger_id: nonEmpty,
  amount: z
    .number({ error: "Amount must be a number" })
    .positive("Amount must be positive")
    .max(10_000_000, "Amount too large"),
  payment_method: z.enum(["cash", "upi", "bank_transfer", "card", "cheque"], {
    error: "Payment method is required",
  }),
  transaction_ref: trimmedString.max(200).optional(),
});

export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

// ─── Communication ───

export const sendCommunicationSchema = z.object({
  title: nonEmpty.max(200, "Max 200 characters"),
  body: nonEmpty.max(5000, "Max 5000 characters"),
  target_type: z.enum(["all", "class", "role", "individual"], {
    error: "Target type is required",
  }),
  target_value: trimmedString.optional(),
  channel: z.enum(["in_app", "sms", "email"], {
    error: "Channel is required",
  }),
});

export type SendCommunicationInput = z.infer<typeof sendCommunicationSchema>;

// ─── School Settings ───

export const updateSchoolSchema = z.object({
  name: z.string().trim().min(2, "School name is required").max(200),
  address: z.string().trim().max(500).optional(),
  contact_email: z.string().email("Invalid email").or(z.literal("")).optional(),
  contact_phone: z
    .string()
    .trim()
    .regex(/^\+?[\d\s\-()]{7,20}$/, "Invalid phone number")
    .or(z.literal(""))
    .optional(),
});

export type UpdateSchoolInput = z.infer<typeof updateSchoolSchema>;

// ─── Teacher-Class Assignment ───

export const assignTeacherSchema = z.object({
  teacher_id: nonEmpty,
  class_id: nonEmpty,
  is_class_teacher: z.boolean().default(false),
});

export type AssignTeacherInput = z.infer<typeof assignTeacherSchema>;

// ─── Direct Parent Update (from detail page) ───

export const updateParentDirectSchema = z.object({
  parentProfileId: nonEmpty,
  studentId: nonEmpty,
  firstName: nonEmpty.max(100, "Max 100 characters"),
  lastName: nonEmpty.max(100, "Max 100 characters"),
  relation: guardianRelation,
  phone,
  email,
  isEmergencyContact: z.boolean().optional(),
});

export type UpdateParentDirectInput = z.infer<typeof updateParentDirectSchema>;

// ─── Direct Class Change (from detail page) ───

export const changeClassSchema = z.object({
  profileId: nonEmpty,
  classId: nonEmpty,
  academicYear: academicYearSchema,
});

export type ChangeClassInput = z.infer<typeof changeClassSchema>;

// ─── Enrollment Status Change ───

export const changeEnrollmentStatusSchema = z.object({
  profileId: nonEmpty,
  enrollmentStatus: z.enum(["ACTIVE", "LEFT", "SUSPENDED"]),
  reason: trimmedString.max(500).optional(),
  statusDate: z.preprocess(
    (value) => (value === "" ? undefined : value),
    trimmedString
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
      .optional()
  ),
}).superRefine((value, ctx) => {
  const requiresReason = value.enrollmentStatus === "LEFT" || value.enrollmentStatus === "SUSPENDED";
  if (requiresReason && (!value.reason || value.reason.trim().length === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["reason"],
      message: "Reason is required for LEFT and SUSPENDED status changes",
    });
  }
});

export type ChangeEnrollmentStatusInput = z.infer<typeof changeEnrollmentStatusSchema>;

// ─── Utility: Parse FormData with a Zod schema ───

export function parseFormData<T extends z.ZodTypeAny>(
  schema: T,
  formData: FormData
): { success: true; data: z.infer<T> } | { success: false; error: string } {
  const raw: Record<string, unknown> = {};

  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") {
      // Try parse as number for known numeric fields
      if (key === "amount" || key === "statusId") {
        const num = parseFloat(value);
        raw[key] = isNaN(num) ? value : num;
      } else if (key === "parents" || key === "allergies") {
        try {
          raw[key] = JSON.parse(value);
        } catch {
          raw[key] = value;
        }
      } else if (key === "clearAadhaar" || key === "alertFlag" || key === "is_class_teacher" || key === "isEmergencyContact") {
        raw[key] = value === "on" || value === "true";
      } else {
        raw[key] = value;
      }
    }
  }

  const result = schema.safeParse(raw);

  if (!result.success) {
    const firstError = result.error.issues[0];
    return {
      success: false,
      error: `${firstError.path.join(".")}: ${firstError.message}`,
    };
  }

  return { success: true, data: result.data };
}
