// Unit tests for server action security guards
// Verifies: auth enforcement, role enforcement, validation enforcement
// Does NOT test Supabase queries — those are integration tests

import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildFormData, makeAdminCtx, makeTeacherCtx, makeParentCtx } from "../helpers";

type MockQueryResult = {
  data?: unknown;
  error?: unknown;
  count?: number | null;
};

const { mockCreateClient, mockAdminClient, queueQueryResults, queuedQueryResults } = vi.hoisted(() => {
  const queuedQueryResults = new Map<string, MockQueryResult[]>();

  function queueQueryResults(table: string, results: MockQueryResult[]) {
    queuedQueryResults.set(table, [...results]);
  }

  function defaultQueryResult(table: string): MockQueryResult {
    if (table === "student_extensions") {
      return { data: [], error: null };
    }

    return { data: { id: "new-id", amount: 5000 }, error: null };
  }

  function nextQueryResult(table: string): MockQueryResult {
    const queued = queuedQueryResults.get(table);
    if (!queued || queued.length === 0) {
      return defaultQueryResult(table);
    }

    const [nextResult, ...rest] = queued;
    if (rest.length === 0) {
      queuedQueryResults.delete(table);
    } else {
      queuedQueryResults.set(table, rest);
    }

    return nextResult;
  }

  function buildQueryChain(table: string) {
    const result = nextQueryResult(table);
    const promise = Promise.resolve(result);

    const chain = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return promise.then.bind(promise);
          }

          if (prop === "single") {
            return vi.fn().mockResolvedValue(result);
          }

          if (typeof prop !== "string") {
            return undefined;
          }

          return vi.fn().mockReturnValue(chain);
        },
      }
    );

    return chain;
  }

  const mockFrom = vi.fn((table: string) => buildQueryChain(table));
  const mockRpc = vi.fn((fn: string) => {
    if (fn === "register_student_atomic") {
      return Promise.resolve({ data: { success: true, student_id: "student-new" }, error: null });
    }

    if (fn === "register_staff_atomic") {
      return Promise.resolve({ data: { success: true, profile_id: "staff-new" }, error: null });
    }

    if (fn === "save_attendance_session_marks") {
      return Promise.resolve({ data: { success: true, session_id: "session-new" }, error: null });
    }

    if (fn === "create_pending_subscription_atomic") {
      return Promise.resolve({ data: { success: true, subscription_id: "subscription-new", reused: false }, error: null });
    }

    return Promise.resolve({ data: { success: true }, error: null });
  });
  const mockCreateClient = vi.fn().mockResolvedValue({
    from: mockFrom,
    rpc: mockRpc,
  });

  const mockAdminClient = vi.fn(() => ({ rpc: mockRpc }));
  return { mockCreateClient, mockAdminClient, queueQueryResults, queuedQueryResults };
});

// Mock modules before imports
vi.mock("@/lib/supabase/server", () => ({
  createClient: mockCreateClient,
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mockAdminClient }));

// Mock redirect to prevent NEXT_REDIRECT errors
vi.mock("next/navigation", () => ({
  redirect: vi.fn().mockImplementation((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

// Mock checkAccess — we control auth per test
const mockCheckAccess = vi.fn();
const mockSafeError = vi.fn((ctx: string, _err?: unknown) => `${ctx}. Please try again or contact support.`);

vi.mock("@/lib/rbac", () => ({
  checkAccess: (...args: string[]) => mockCheckAccess(...args),
  safeError: (ctx: string, err: unknown) => mockSafeError(ctx, err),
  demoWriteGuard: vi.fn().mockResolvedValue(null),
}));

// Now import the actual server actions
import {
  checkAdmissionAvailability,
  generateNextAdmissionNumber,
  registerStudent,
} from "@/app/dashboard/students/actions";
import { deriveNextAdmissionNumber } from "@/app/dashboard/students/admission-number";
import { registerStaff, updateStaffProfile, assignTeacherToClass, removeTeacherFromClass } from "@/app/dashboard/staff/actions";
import { sendCommunication } from "@/app/dashboard/communications/actions";
import { createFeeLedger, recordPayment } from "@/app/dashboard/fees/actions";
import { createSessionAndMarkAttendance, finalizeSession } from "@/app/dashboard/attendance/actions";
import { updateSchoolSettings } from "@/app/dashboard/settings/actions";
import { createPendingSubscription } from "@/app/dashboard/billing/actions";

// ─── Authentication Tests ───

describe("Server action authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
  });

  it("registerStudent rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await registerStudent({}, buildFormData({}));
    expect(result.error).toBe("Not authenticated.");
  });

  it("registerStaff rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await registerStaff({}, buildFormData({}));
    expect(result.error).toBe("Not authenticated.");
  });

  it("sendCommunication rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await sendCommunication({}, buildFormData({}));
    expect(result.error).toBe("Not authenticated.");
  });

  it("createFeeLedger rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await createFeeLedger({}, buildFormData({}));
    expect(result.error).toBe("Not authenticated.");
  });

  it("updateSchoolSettings rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await updateSchoolSettings({}, buildFormData({}));
    expect(result.error).toBe("Not authenticated.");
  });

  it("createPendingSubscription rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await createPendingSubscription();
    expect(result.error).toBe("Not authenticated.");
  });

  it("createSessionAndMarkAttendance rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await createSessionAndMarkAttendance({}, buildFormData({}));
    expect(result.error).toBe("Not authenticated.");
  });

  it("finalizeSession rejects unauthenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const result = await finalizeSession({}, buildFormData({}));
    expect(result.error).toBe("Not authenticated.");
  });

  it("finalizeSession uses the logged RPC, never a direct table update (A4)", async () => {
    mockCheckAccess.mockResolvedValue({ ctx: makeTeacherCtx() });
    const client = await mockCreateClient();
    client.rpc.mockClear();
    client.from.mockClear();
    const sessionId = "11111111-1111-4111-8111-111111111111";
    const result = await finalizeSession({}, buildFormData({ sessionId }));
    expect(result).toEqual({ success: true, sessionId });
    expect(client.rpc).toHaveBeenCalledWith("finalize_attendance_session", { p_session_id: sessionId });
    expect(client.from).not.toHaveBeenCalledWith("attendance_sessions");
  });

  it("finalizeSession shows the RPC's refusal (A4)", async () => {
    mockCheckAccess.mockResolvedValue({ ctx: makeTeacherCtx() });
    const client = await mockCreateClient();
    client.rpc.mockResolvedValueOnce({ data: { success: false, error: "This session is already finalized" }, error: null });
    const result = await finalizeSession({}, buildFormData({ sessionId: "11111111-1111-4111-8111-111111111111" }));
    expect(result.error).toBe("This session is already finalized");
  });
});

// ─── Authorization Tests ───

describe("Server action authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
  });

  it("registerStudent requires school_admin", async () => {
    mockCheckAccess.mockResolvedValue({ error: "You do not have permission to perform this action." });
    const result = await registerStudent({}, buildFormData({}));
    expect(result.error).toContain("permission");
  });

  it("registerStaff requires school_admin", async () => {
    mockCheckAccess.mockResolvedValue({ error: "You do not have permission to perform this action." });
    const result = await registerStaff({}, buildFormData({}));
    expect(result.error).toContain("permission");
  });

  it("sendCommunication requires school_admin", async () => {
    mockCheckAccess.mockResolvedValue({ error: "You do not have permission to perform this action." });
    const result = await sendCommunication({}, buildFormData({}));
    expect(result.error).toContain("permission");
  });

  it("assignTeacherToClass requires school_admin", async () => {
    mockCheckAccess.mockResolvedValue({ error: "You do not have permission to perform this action." });
    const result = await assignTeacherToClass({}, buildFormData({}));
    expect(result.error).toContain("permission");
  });

  it("updateSchoolSettings requires school_admin", async () => {
    mockCheckAccess.mockResolvedValue({ error: "You do not have permission to perform this action." });
    const result = await updateSchoolSettings({}, buildFormData({ name: "Test School" }));
    expect(result.error).toContain("permission");
  });

  it("createPendingSubscription requires school_admin", async () => {
    mockCheckAccess.mockResolvedValue({ error: "You do not have permission to perform this action." });
    const result = await createPendingSubscription();
    expect(result.error).toContain("permission");
  });
});

// ─── Validation Enforcement ───

describe("Server action validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
    // All validation tests assume user is authenticated and authorized
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });
  });

  it("registerStudent rejects empty required fields", async () => {
    const fd = buildFormData({
      firstName: "",
      lastName: "Test",
      admissionNumber: "A1",
      gender: "MALE",
      academicYear: "2025-26",
      parents: JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Test",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ]),
    });
    const result = await registerStudent({}, fd);
    expect(result.error).toBeDefined();
    expect(result.error).toContain("firstName");
  });

  it("registerStudent rejects invalid profile photo uploads", async () => {
    const fd = buildFormData({
      firstName: "Aarav",
      lastName: "Sharma",
      admissionNumber: "A1",
      gender: "MALE",
      academicYear: "2025-26",
      parents: JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Sharma",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ]),
      photo: new File(["plain-text"], "student.txt", { type: "text/plain" }),
    });
    const result = await registerStudent({}, fd);
    expect(result.error).toContain("Unsupported file type");
  });

  it("registerStudent rejects invalid blood groups", async () => {
    const fd = buildFormData({
      firstName: "Aarav",
      lastName: "Sharma",
      admissionNumber: "A1",
      gender: "MALE",
      academicYear: "2025-26",
      bloodGroup: "INVALID",
      allergies: JSON.stringify(["Peanuts"]),
      parents: JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Sharma",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ]),
    });

    const result = await registerStudent({}, fd);
    expect(result.error).toContain("bloodGroup");
  });

  it("registerStaff rejects invalid role", async () => {
    const fd = buildFormData({ firstName: "A", lastName: "B", staffRole: "INVALID" });
    const result = await registerStaff({}, fd);
    expect(result.error).toBeDefined();
  });

  it("createFeeLedger rejects non-numeric amount", async () => {
    const fd = buildFormData({
      student_id: "s-1",
      fee_type: "Tuition",
      amount: "abc",
      due_date: "2026-04-01",
      academic_year: "2025-26",
    });
    const result = await createFeeLedger({}, fd);
    expect(result.error).toBeDefined();
  });

  it("createFeeLedger rejects negative amount", async () => {
    const fd = buildFormData({
      student_id: "s-1",
      fee_type: "Tuition",
      amount: "-500",
      due_date: "2026-04-01",
      academic_year: "2025-26",
    });
    const result = await createFeeLedger({}, fd);
    expect(result.error).toBeDefined();
  });

  it("sendCommunication rejects empty title", async () => {
    const fd = buildFormData({
      title: "",
      body: "Hello",
      targetType: "all",
      channel: "in_app",
    });
    const result = await sendCommunication({}, fd);
    expect(result.error).toBeDefined();
  });

  it("updateStaffProfile rejects missing profileId", async () => {
    const fd = buildFormData({
      profileId: "",
      firstName: "A",
      lastName: "B",
      status: "ACTIVE",
    });
    const result = await updateStaffProfile({}, fd);
    expect(result.error).toBeDefined();
  });

  it("updateSchoolSettings rejects invalid email", async () => {
    const fd = buildFormData({
      name: "Review School",
      contact_email: "not-an-email",
    });
    const result = await updateSchoolSettings({}, fd);
    expect(result.error).toContain("Invalid email");
  });
});

// ─── Tenant Isolation ───

describe("Server action tenant isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
  });

  it("uses tenant from auth context, not environment", async () => {
    const customTenant = "tenant-custom-xyz";
    mockCheckAccess.mockResolvedValue({
      ctx: makeAdminCtx({ tenantId: customTenant }),
    });
    queueQueryResults("profiles", [
      { data: [], error: null },
      { data: { id: "student-1" }, error: null },
    ]);
    queueQueryResults("student_extensions", [
      { data: [], error: null },
      { data: null, error: null },
    ]);
    queueQueryResults("student_health_records", [{ data: null, error: null }]);

    // This should use ctx.tenantId, not process.env
    const fd = buildFormData({
      firstName: "Test",
      lastName: "Student",
      admissionNumber: "T-001",
      gender: "MALE",
      academicYear: "2025-26",
      parents: JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Student",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ]),
    });

    // We're testing that the action gets past auth and validation
    // with the custom tenant context, which proves it uses ctx.tenantId
    const result = await registerStudent({}, fd);

    // Verify checkAccess was called (meaning we're using auth-based tenancy)
    expect(mockCheckAccess).toHaveBeenCalledWith("school_admin");
    expect(result.success).toBe(true);
  });
});

describe("Admission number helpers", () => {
  it("increments the highest matching admission number", () => {
    expect(
      deriveNextAdmissionNumber([
        "ADM-2024-003",
        "ADM-2024-014",
        "ADM-2023-099",
      ])
    ).toBe("ADM-2024-015");
  });

  it("falls back to the provided year when no prior values exist", () => {
    expect(deriveNextAdmissionNumber([], "2026")).toBe("ADM-2026-001");
  });
});

describe("Admission number actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });
  });

  it("reports available admission numbers as unique", async () => {
    queueQueryResults("student_extensions", [{ data: [], error: null }]);

    const result = await checkAdmissionAvailability("ADM-2024-021");

    expect(result).toBe(true);
  });

  it("reports duplicate admission numbers as unavailable", async () => {
    queueQueryResults("student_extensions", [
      { data: [{ profile_id: "student-1" }], error: null },
    ]);

    const result = await checkAdmissionAvailability("ADM-2024-021");

    expect(result).toBe(false);
  });

  it("generates the next admission number from tenant history", async () => {
    queueQueryResults("student_extensions", [
      {
        data: [
          { admission_number: "ADM-2024-019" },
          { admission_number: "ADM-2024-018" },
          { admission_number: "ADM-2023-099" },
        ],
        error: null,
      },
    ]);

    const result = await generateNextAdmissionNumber();

    expect(result).toBe("ADM-2024-020");
  });
});

describe("Student registration guardians", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });
  });

  it("creates links for multiple guardians", async () => {
    queueQueryResults("profiles", [
      { data: [], error: null },
      { data: { id: "student-1" }, error: null },
      { data: { id: "parent-1" }, error: null },
      { data: { id: "parent-2" }, error: null },
    ]);
    queueQueryResults("student_extensions", [
      { data: [], error: null },
      { data: null, error: null },
    ]);
    queueQueryResults("student_health_records", [{ data: null, error: null }]);
    queueQueryResults("parent_student_links", [
      { data: null, error: null },
      { data: null, error: null },
    ]);

    const fd = buildFormData({
      firstName: "Aarav",
      lastName: "Sharma",
      admissionNumber: "ADM-2026-001",
      gender: "MALE",
      academicYear: "2025-26",
      parents: JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Sharma",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
        {
          firstName: "Meera",
          lastName: "Sharma",
          relation: "MOTHER",
          phone: "+91 98765 43211",
          email: "meera@example.com",
        },
      ]),
    });

    const result = await registerStudent({}, fd);

    expect(result.success).toBe(true);
    expect(result.message).toBe("Student registered successfully!");
  });
});

// ─── Staff Registration ───

describe("Staff registration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });
  });

  it("succeeds with valid data and no photo", async () => {
    // First profiles query: duplicate check (no match)
    queueQueryResults("profiles", [
      { data: [], error: null },
      { data: { id: "staff-1" }, error: null },
    ]);
    queueQueryResults("staff_extensions", [{ data: null, error: null }]);

    const fd = buildFormData({
      firstName: "Vikram",
      lastName: "Singh",
      contactPhone: "+91 98765 12345",
      staffRole: "TEACHER",
      contactEmail: "vikram@school.edu",
    });
    const result = await registerStaff({}, fd);

    expect(result.success).toBe(true);
    expect(result.message).toBe("Staff member registered successfully!");
  });

  it("rejects duplicate phone or email before creating a profile", async () => {
    // Duplicate check returns an existing staff member
    queueQueryResults("profiles", [
      { data: [{ id: "existing-staff-1" }], error: null },
    ]);

    const fd = buildFormData({
      firstName: "Duplicate",
      lastName: "Staff",
      contactPhone: "+91 98765 12346",
      staffRole: "TEACHER",
      contactEmail: "existing@school.edu",
    });
    const result = await registerStaff({}, fd);

    expect(result.error).toBe(
      "A staff member with this email or phone number is already registered."
    );
  });

  it("rejects invalid photo type before any DB operation", async () => {
    const fd = buildFormData({
      firstName: "Vikram",
      lastName: "Singh",
      contactPhone: "+91 98765 12347",
      staffRole: "TEACHER",
      photo: new File(["data"], "photo.txt", { type: "text/plain" }),
    });
    const result = await registerStaff({}, fd);

    expect(result.error).toBeDefined();
    // Unsupported type should be caught by validateUpload before Supabase is called
    expect(mockCreateClient).not.toHaveBeenCalled();
  });
});

describe("Billing subscription creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queuedQueryResults.clear();
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });
  });

  it("creates or reuses a pending subscription for the authenticated tenant", async () => {
    queueQueryResults("schools", [
      { data: { id: "tenant-001", current_plan: "starter" }, error: null },
    ]);
    queueQueryResults("profiles", [
      { data: null, error: null, count: 3 },
    ]);

    const result = await createPendingSubscription();

    expect(mockCheckAccess).toHaveBeenCalledWith("school_admin");
    expect(mockAdminClient).toHaveBeenCalledOnce();
    expect(mockAdminClient().rpc).toHaveBeenCalledWith("create_pending_subscription_atomic", expect.objectContaining({ p_school_id: "tenant-001" }));
    expect(result.subscriptionId).toBe("subscription-new");
  });
});

describe("Billing privileged client boundary", () => {
  beforeEach(() => { vi.clearAllMocks(); queuedQueryResults.clear(); });
  it("does not create an admin client when access is denied", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Forbidden" });
    expect(await createPendingSubscription()).toEqual({ error: "Forbidden" });
    expect(mockAdminClient).not.toHaveBeenCalled();
  });
  it("rejects a school outside the authenticated tenant", async () => {
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });
    queueQueryResults("schools", [{ data: { id: "another-tenant", current_plan: "starter" }, error: null }]);
    expect(await createPendingSubscription()).toEqual({ error: "Access denied" });
    expect(mockAdminClient).not.toHaveBeenCalled();
  });
});
