// Unit tests for Zod validation schemas
// These are pure function tests — no mocking needed

import { describe, it, expect } from "vitest";
import {
  registerStudentSchema,
  registerStudentStep1Schema,
  registerStudentStep2Schema,
  registerStudentStep3Schema,
  registerStaffSchema,
  updateStaffSchema,
  markAttendanceSchema,
  createFeeLedgerSchema,
  recordPaymentSchema,
  sendCommunicationSchema,
  assignTeacherSchema,
  parseFormData,
} from "@/lib/validation";

// ─── registerStudentSchema ───

describe("registerStudentSchema", () => {
  const validStudent = {
    firstName: "Aarav",
    lastName: "Sharma",
    admissionNumber: "ADM-2026-001",
    gender: "MALE" as const,
    academicYear: "2025-26",
    parents: [
      {
        firstName: "Rajesh",
        lastName: "Sharma",
        relation: "FATHER" as const,
        phone: "+91 98765 43210",
        email: "rajesh@example.com",
      },
    ],
  };

  it("accepts valid student data", () => {
    const result = registerStudentSchema.safeParse(validStudent);
    expect(result.success).toBe(true);
  });

  it("requires firstName", () => {
    const result = registerStudentSchema.safeParse({ ...validStudent, firstName: "" });
    expect(result.success).toBe(false);
  });

  it("requires lastName", () => {
    const result = registerStudentSchema.safeParse({ ...validStudent, lastName: "" });
    expect(result.success).toBe(false);
  });

  it("enforces name max length", () => {
    const result = registerStudentSchema.safeParse({
      ...validStudent,
      firstName: "A".repeat(101),
    });
    expect(result.success).toBe(false);
  });

  it("requires valid gender enum", () => {
    const result = registerStudentSchema.safeParse({ ...validStudent, gender: "INVALID" });
    expect(result.success).toBe(false);
  });

  it("accepts all valid genders", () => {
    for (const gender of ["MALE", "FEMALE", "OTHER"]) {
      const result = registerStudentSchema.safeParse({ ...validStudent, gender });
      expect(result.success).toBe(true);
    }
  });

  it("enforces academic year format YYYY-YY", () => {
    expect(registerStudentSchema.safeParse({ ...validStudent, academicYear: "2025-26" }).success).toBe(true);
    expect(registerStudentSchema.safeParse({ ...validStudent, academicYear: "2025" }).success).toBe(false);
    expect(registerStudentSchema.safeParse({ ...validStudent, academicYear: "25-26" }).success).toBe(false);
  });

  it("validates phone format when provided", () => {
    expect(registerStudentSchema.safeParse({ ...validStudent, contactPhone: "+91 98765 43210" }).success).toBe(true);
    expect(registerStudentSchema.safeParse({ ...validStudent, contactPhone: "abc" }).success).toBe(false);
  });

  it("allows optional fields to be empty", () => {
    const result = registerStudentSchema.safeParse(validStudent);
    expect(result.success).toBe(true);
    // rollNumber, dob, classId, etc. should all default to absent
  });

  it("validates guardian email format", () => {
    expect(registerStudentSchema.safeParse({
      ...validStudent,
      parents: [{ ...validStudent.parents[0], email: "parent@school.com" }],
    }).success).toBe(true);
    expect(registerStudentSchema.safeParse({
      ...validStudent,
      parents: [{ ...validStudent.parents[0], email: "not-an-email" }],
    }).success).toBe(false);
    expect(registerStudentSchema.safeParse({
      ...validStudent,
      parents: [{ ...validStudent.parents[0], email: "" }],
    }).success).toBe(true);
  });

  it("requires at least one guardian", () => {
    expect(registerStudentSchema.safeParse({ ...validStudent, parents: [] }).success).toBe(false);
  });

  it("supports step 1 wizard validation", () => {
    expect(registerStudentStep1Schema.safeParse(validStudent).success).toBe(true);
    expect(registerStudentStep1Schema.safeParse({ ...validStudent, academicYear: "bad" }).success).toBe(false);
  });

  it("supports step 2 wizard validation", () => {
    expect(registerStudentStep2Schema.safeParse({
      bloodGroup: "B+",
      allergies: ["Peanuts"],
      specialInstructions: "Keep inhaler nearby",
      alertFlag: true,
    }).success).toBe(true);
    expect(registerStudentStep2Schema.safeParse({
      bloodGroup: "INVALID",
      allergies: ["Peanuts"],
    }).success).toBe(false);
    expect(registerStudentStep2Schema.safeParse({
      specialInstructions: "x".repeat(501),
      allergies: [],
    }).success).toBe(false);
  });

  it("supports step 3 wizard validation", () => {
    expect(registerStudentStep3Schema.safeParse({
      parents: [
        {
          firstName: "Meera",
          lastName: "Sharma",
          relation: "MOTHER",
          phone: "+91 98765 43210",
          email: "meera@example.com",
        },
      ],
    }).success).toBe(true);
    expect(registerStudentStep3Schema.safeParse({
      parents: [
        {
          firstName: "Meera",
          lastName: "Sharma",
          relation: "MOTHER",
          phone: "+91 98765 43210",
          email: "invalid-email",
        },
      ],
    }).success).toBe(false);
  });

  it("parses guardian arrays from form data JSON", () => {
    const formData = new FormData();
    formData.set("firstName", "Aarav");
    formData.set("lastName", "Sharma");
    formData.set("admissionNumber", "ADM-2026-001");
    formData.set("gender", "MALE");
    formData.set("academicYear", "2025-26");
    formData.set(
      "parents",
      JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Sharma",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ])
    );

    const result = parseFormData(registerStudentSchema, formData);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.parents).toHaveLength(1);
      expect(result.data.parents[0].relation).toBe("FATHER");
    }
  });

  it("parses allergy arrays from form data JSON", () => {
    const formData = new FormData();
    formData.set("firstName", "Aarav");
    formData.set("lastName", "Sharma");
    formData.set("admissionNumber", "ADM-2026-001");
    formData.set("gender", "MALE");
    formData.set("academicYear", "2025-26");
    formData.set(
      "parents",
      JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Sharma",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ])
    );
    formData.set("bloodGroup", "AB+");
    formData.set("allergies", JSON.stringify(["Peanuts", "Dust"]));

    const result = parseFormData(registerStudentSchema, formData);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.bloodGroup).toBe("AB+");
      expect(result.data.allergies).toEqual(["Peanuts", "Dust"]);
    }
  });
});

// ─── registerStaffSchema ───

describe("registerStaffSchema", () => {
  const validStaff = {
    firstName: "Vikram",
    lastName: "Patel",
    contactPhone: "+91 12345 67890",
    staffRole: "TEACHER" as const,
  };

  it("accepts valid staff data", () => {
    const result = registerStaffSchema.safeParse(validStaff);
    expect(result.success).toBe(true);
  });

  it("requires first and last name", () => {
    expect(registerStaffSchema.safeParse({ ...validStaff, firstName: "" }).success).toBe(false);
    expect(registerStaffSchema.safeParse({ ...validStaff, lastName: "" }).success).toBe(false);
  });

  it("requires valid staff role", () => {
    expect(registerStaffSchema.safeParse({ ...validStaff, staffRole: "INVALID" }).success).toBe(false);
  });

  it("accepts all valid staff roles", () => {
    for (const staffRole of ["TEACHER", "SCHOOL_ADMIN", "STAFF_OPERATOR"]) {
      expect(registerStaffSchema.safeParse({ ...validStaff, staffRole }).success).toBe(true);
    }
  });

  it("requires valid phone", () => {
    expect(registerStaffSchema.safeParse({ ...validStaff, contactPhone: "+91 12345 67890" }).success).toBe(true);
    expect(registerStaffSchema.safeParse({ ...validStaff, contactPhone: "xyz" }).success).toBe(false);
    expect(registerStaffSchema.safeParse({ ...validStaff, contactPhone: "" }).success).toBe(false);
  });

  it("validates optional email", () => {
    expect(registerStaffSchema.safeParse({ ...validStaff, contactEmail: "staff@school.com" }).success).toBe(true);
    expect(registerStaffSchema.safeParse({ ...validStaff, contactEmail: "bad" }).success).toBe(false);
  });
});

// ─── updateStaffSchema ───

describe("updateStaffSchema", () => {
  const validUpdate = {
    profileId: "abc-123",
    firstName: "Vikram",
    lastName: "Patel",
    status: "ACTIVE" as const,
  };

  it("accepts valid update data", () => {
    expect(updateStaffSchema.safeParse(validUpdate).success).toBe(true);
  });

  it("requires profileId", () => {
    expect(updateStaffSchema.safeParse({ ...validUpdate, profileId: "" }).success).toBe(false);
  });

  it("requires valid status enum", () => {
    expect(updateStaffSchema.safeParse({ ...validUpdate, status: "ACTIVE" }).success).toBe(true);
    expect(updateStaffSchema.safeParse({ ...validUpdate, status: "INACTIVE" }).success).toBe(true);
    expect(updateStaffSchema.safeParse({ ...validUpdate, status: "DELETED" }).success).toBe(false);
  });
});

// ─── markAttendanceSchema ───

describe("markAttendanceSchema", () => {
  const validAttendance = {
    classId: "class-1",
    sessionDate: "2026-03-14",
    marks: [
      { studentId: "s-1", studentName: "Aarav", rollNumber: "01", statusId: 1, remarks: "" },
    ],
  };

  it("accepts valid attendance data", () => {
    expect(markAttendanceSchema.safeParse(validAttendance).success).toBe(true);
  });

  it("requires at least one mark", () => {
    expect(markAttendanceSchema.safeParse({ ...validAttendance, marks: [] }).success).toBe(false);
  });

  it("requires classId and sessionDate", () => {
    expect(markAttendanceSchema.safeParse({ ...validAttendance, classId: "" }).success).toBe(false);
    expect(markAttendanceSchema.safeParse({ ...validAttendance, sessionDate: "" }).success).toBe(false);
  });

  it("validates statusId range (1-5)", () => {
    const withStatus = (id: number) => ({
      ...validAttendance,
      marks: [{ studentId: "s-1", studentName: "A", rollNumber: null, statusId: id, remarks: "" }],
    });
    expect(markAttendanceSchema.safeParse(withStatus(1)).success).toBe(true);
    expect(markAttendanceSchema.safeParse(withStatus(5)).success).toBe(true);
    expect(markAttendanceSchema.safeParse(withStatus(0)).success).toBe(false);
    expect(markAttendanceSchema.safeParse(withStatus(6)).success).toBe(false);
  });

  it("defaults sessionType to regular", () => {
    const result = markAttendanceSchema.safeParse(validAttendance);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sessionType).toBe("regular");
    }
  });

  it("enforces remarks max length", () => {
    const long = {
      ...validAttendance,
      marks: [{ studentId: "s-1", studentName: "A", rollNumber: null, statusId: 1, remarks: "x".repeat(501) }],
    };
    expect(markAttendanceSchema.safeParse(long).success).toBe(false);
  });
});

// ─── createFeeLedgerSchema ───

describe("createFeeLedgerSchema", () => {
  const validLedger = {
    student_id: "student-1",
    fee_type: "Tuition",
    amount: 5000,
    due_date: "2026-04-01",
    academic_year: "2025-26",
  };

  it("accepts valid ledger data", () => {
    expect(createFeeLedgerSchema.safeParse(validLedger).success).toBe(true);
  });

  it("requires positive amount", () => {
    expect(createFeeLedgerSchema.safeParse({ ...validLedger, amount: 0 }).success).toBe(false);
    expect(createFeeLedgerSchema.safeParse({ ...validLedger, amount: -100 }).success).toBe(false);
  });

  it("enforces max amount", () => {
    expect(createFeeLedgerSchema.safeParse({ ...validLedger, amount: 10_000_001 }).success).toBe(false);
    expect(createFeeLedgerSchema.safeParse({ ...validLedger, amount: 10_000_000 }).success).toBe(true);
  });

  it("requires amount to be a number", () => {
    expect(createFeeLedgerSchema.safeParse({ ...validLedger, amount: "five" }).success).toBe(false);
  });

  it("enforces academic year format", () => {
    expect(createFeeLedgerSchema.safeParse({ ...validLedger, academic_year: "2025-26" }).success).toBe(true);
    expect(createFeeLedgerSchema.safeParse({ ...validLedger, academic_year: "2025" }).success).toBe(false);
  });
});

// ─── recordPaymentSchema ───

describe("recordPaymentSchema", () => {
  const validPayment = {
    ledger_id: "ledger-1",
    amount: 2500,
    payment_method: "upi" as const,
  };

  it("accepts valid payment data", () => {
    expect(recordPaymentSchema.safeParse(validPayment).success).toBe(true);
  });

  it("requires positive amount", () => {
    expect(recordPaymentSchema.safeParse({ ...validPayment, amount: 0 }).success).toBe(false);
  });

  it("requires valid payment method", () => {
    for (const method of ["cash", "upi", "bank_transfer", "card", "cheque"]) {
      expect(recordPaymentSchema.safeParse({ ...validPayment, payment_method: method }).success).toBe(true);
    }
    expect(recordPaymentSchema.safeParse({ ...validPayment, payment_method: "crypto" }).success).toBe(false);
  });

  it("allows optional transaction_ref", () => {
    expect(recordPaymentSchema.safeParse({ ...validPayment, transaction_ref: "TXN-001" }).success).toBe(true);
    expect(recordPaymentSchema.safeParse(validPayment).success).toBe(true);
  });
});

// ─── sendCommunicationSchema ───

describe("sendCommunicationSchema", () => {
  const validComm = {
    title: "School Holiday Notice",
    body: "School will be closed on March 15.",
    target_type: "all" as const,
    channel: "in_app" as const,
  };

  it("accepts valid communication data", () => {
    expect(sendCommunicationSchema.safeParse(validComm).success).toBe(true);
  });

  it("requires title and body", () => {
    expect(sendCommunicationSchema.safeParse({ ...validComm, title: "" }).success).toBe(false);
    expect(sendCommunicationSchema.safeParse({ ...validComm, body: "" }).success).toBe(false);
  });

  it("enforces title max length", () => {
    expect(sendCommunicationSchema.safeParse({ ...validComm, title: "x".repeat(201) }).success).toBe(false);
    expect(sendCommunicationSchema.safeParse({ ...validComm, title: "x".repeat(200) }).success).toBe(true);
  });

  it("enforces body max length", () => {
    expect(sendCommunicationSchema.safeParse({ ...validComm, body: "x".repeat(5001) }).success).toBe(false);
  });

  it("requires valid target_type", () => {
    for (const type of ["all", "class", "role", "individual"]) {
      expect(sendCommunicationSchema.safeParse({ ...validComm, target_type: type }).success).toBe(true);
    }
    expect(sendCommunicationSchema.safeParse({ ...validComm, target_type: "bulk" }).success).toBe(false);
  });

  it("requires valid channel", () => {
    for (const ch of ["in_app", "sms", "email"]) {
      expect(sendCommunicationSchema.safeParse({ ...validComm, channel: ch }).success).toBe(true);
    }
    expect(sendCommunicationSchema.safeParse({ ...validComm, channel: "whatsapp" }).success).toBe(false);
  });
});

// ─── assignTeacherSchema ───

describe("assignTeacherSchema", () => {
  it("accepts valid assignment", () => {
    const result = assignTeacherSchema.safeParse({
      teacher_id: "teacher-1",
      class_id: "class-1",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.is_class_teacher).toBe(false); // defaults
    }
  });

  it("requires teacher_id and class_id", () => {
    expect(assignTeacherSchema.safeParse({ teacher_id: "", class_id: "c" }).success).toBe(false);
    expect(assignTeacherSchema.safeParse({ teacher_id: "t", class_id: "" }).success).toBe(false);
  });

  it("accepts is_class_teacher flag", () => {
    const result = assignTeacherSchema.safeParse({
      teacher_id: "t-1",
      class_id: "c-1",
      is_class_teacher: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.is_class_teacher).toBe(true);
    }
  });
});

// ─── parseFormData ───

describe("parseFormData", () => {
  it("parses valid FormData with registerStaffSchema", () => {
    const fd = new FormData();
    fd.set("firstName", "Meera");
    fd.set("lastName", "Desai");
    fd.set("contactPhone", "+91 99999 11111");
    fd.set("staffRole", "SCHOOL_ADMIN");

    const result = parseFormData(registerStaffSchema, fd);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.firstName).toBe("Meera");
      expect(result.data.staffRole).toBe("SCHOOL_ADMIN");
    }
  });

  it("returns error for invalid FormData", () => {
    const fd = new FormData();
    fd.set("firstName", "");
    fd.set("lastName", "Desai");
    fd.set("contactPhone", "+91 99999 11111");
    fd.set("staffRole", "SCHOOL_ADMIN");

    const result = parseFormData(registerStaffSchema, fd);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain("firstName");
    }
  });

  it("converts numeric fields correctly", () => {
    const fd = new FormData();
    fd.set("ledger_id", "ledger-1");
    fd.set("amount", "5000");
    fd.set("payment_method", "cash");

    const result = parseFormData(recordPaymentSchema, fd);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.amount).toBe(5000);
      expect(typeof result.data.amount).toBe("number");
    }
  });

  it("converts boolean fields correctly", () => {
    const fd = new FormData();
    fd.set("teacher_id", "t-1");
    fd.set("class_id", "c-1");
    fd.set("is_class_teacher", "true");

    const result = parseFormData(assignTeacherSchema, fd);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.is_class_teacher).toBe(true);
    }
  });

  it("trims whitespace from string fields", () => {
    const fd = new FormData();
    fd.set("firstName", "  Vikram  ");
    fd.set("lastName", "  Patel  ");
    fd.set("contactPhone", " +91 88888 77777 ");
    fd.set("staffRole", "TEACHER");

    const result = parseFormData(registerStaffSchema, fd);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.firstName).toBe("Vikram");
      expect(result.data.lastName).toBe("Patel");
      expect(result.data.contactPhone).toBe("+91 88888 77777");
    }
  });
});
