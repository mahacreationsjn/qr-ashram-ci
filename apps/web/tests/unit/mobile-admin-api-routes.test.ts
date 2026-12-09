import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const {
  mockRpc,
  mockCreateClientForRequest,
  mockExtractBearerToken,
  mockCheckAccessFromRequest,
  mockDemoWriteGuard,
  mockSafeError,
  mockLoggerInfo,
  mockProfileLookup,
  mockCommunicationsInsert,
  mockPushTokenUpsert,
  mockProfilesList,
  mockClassStudentsSelect,
  mockParentStudentLinksSelect,
  mockNotificationInboxSelect,
  mockNotificationRecipientOwnershipSelect,
  mockNotificationReadUpdate,
  mockNotificationPreferencesSelect,
  mockNotificationPreferencesUpsert,
  mockStudentLookup,
  mockProfileInsert,
  mockProfileDelete,
  mockStudentExtensionInsert,
  mockProfileUpdate,
  mockStudentExtensionUpdate,
  mockStaffExtensionInsert,
  mockStaffExtensionUpdate,
} = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockCreateClientForRequest: vi.fn(),
  mockExtractBearerToken: vi.fn(),
  mockCheckAccessFromRequest: vi.fn(),
  mockDemoWriteGuard: vi.fn(),
  mockSafeError: vi.fn((context: string) => `${context}. Please try again or contact support.`),
  mockLoggerInfo: vi.fn(),
  mockProfileLookup: vi.fn(),
  mockCommunicationsInsert: vi.fn(),
  mockPushTokenUpsert: vi.fn(),
  mockProfilesList: vi.fn(),
  mockClassStudentsSelect: vi.fn(),
  mockParentStudentLinksSelect: vi.fn(),
  mockNotificationInboxSelect: vi.fn(),
  mockNotificationRecipientOwnershipSelect: vi.fn(),
  mockNotificationReadUpdate: vi.fn(),
  mockNotificationPreferencesSelect: vi.fn(),
  mockNotificationPreferencesUpsert: vi.fn(),
  mockStudentLookup: vi.fn(),
  mockProfileInsert: vi.fn(),
  mockProfileDelete: vi.fn(),
  mockStudentExtensionInsert: vi.fn(),
  mockProfileUpdate: vi.fn(),
  mockStudentExtensionUpdate: vi.fn(),
  mockStaffExtensionInsert: vi.fn(),
  mockStaffExtensionUpdate: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClientForRequest: (...args: unknown[]) => mockCreateClientForRequest(...args),
  extractBearerToken: (...args: unknown[]) => mockExtractBearerToken(...args),
}));

vi.mock("@/lib/rbac", () => ({
  checkAccessFromRequest: (...args: unknown[]) => mockCheckAccessFromRequest(...args),
  demoWriteGuard: (...args: unknown[]) => mockDemoWriteGuard(...args),
  safeError: (context: string, _err: unknown) => mockSafeError(context),
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    info: (...args: unknown[]) => mockLoggerInfo(...args),
  },
}));

import { POST as attendanceQrRoute } from "@/app/api/attendance/qr/route";
import { POST as communicationsRoute } from "@/app/api/communications/route";
import { GET as notificationInboxRoute } from "@/app/api/notifications/inbox/route";
import {
  GET as notificationPreferencesGetRoute,
  PATCH as notificationPreferencesPatchRoute,
} from "@/app/api/notifications/preferences/route";
import { PATCH as notificationReadRoute } from "@/app/api/notifications/read/route";
import { POST as pushTokenRoute } from "@/app/api/notifications/tokens/route";
import { POST as createStudentRoute } from "@/app/api/students/route";
import { PUT as updateStudentRoute } from "@/app/api/students/[id]/route";
import { POST as createStaffRoute } from "@/app/api/staff/route";
import { PUT as updateStaffRoute } from "@/app/api/staff/[id]/route";

function makeRequest(url: string, init?: RequestInit) {
  return new Request(url, init) as unknown as NextRequest;
}

function createAwaitableChain<T>(executor: () => Promise<T>) {
  const chain = {
    eq: () => chain,
    then: (onFulfilled?: (value: T) => unknown, onRejected?: (reason: unknown) => unknown) =>
      executor().then(onFulfilled, onRejected),
  };

  return chain;
}

function createInsertChain<T>(executor: () => Promise<T>) {
  const chain = {
    select: () => ({
      single: () => executor(),
    }),
    then: (onFulfilled?: (value: T) => unknown, onRejected?: (reason: unknown) => unknown) =>
      executor().then(onFulfilled, onRejected),
  };

  return chain;
}

function makeSupabaseClient() {
  return {
    from: (table: string) => {
      if (table === "profiles") {
        const filters = new Map<string, unknown>();
        const selectChain = {
          eq: (column: string, value: unknown) => {
            filters.set(column, value);
            return selectChain;
          },
          is: () => selectChain,
          limit: () => ({
            maybeSingle: () => mockProfileLookup(),
          }),
          single: () => mockProfileLookup(),
          then: (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => {
            const executor = filters.has("role") || filters.has("id")
              ? mockProfilesList
              : mockProfileLookup;
            return executor().then(onFulfilled, onRejected);
          },
        };

        return {
          select: () => selectChain,
          insert: () => createInsertChain(() => mockProfileInsert()),
          update: () => createAwaitableChain(() => mockProfileUpdate()),
          delete: () => createAwaitableChain(() => mockProfileDelete()),
        };
      }

      if (table === "communications") {
        return {
          insert: () => createInsertChain(() => mockCommunicationsInsert()),
        };
      }

      if (table === "push_device_tokens") {
        return {
          upsert: () => createInsertChain(() => mockPushTokenUpsert()),
        };
      }

      if (table === "notification_recipients") {
        const makeFilterChain = (executor: () => Promise<unknown>) => {
          const chain = {
            eq: () => chain,
            in: () => chain,
            is: () => chain,
            order: () => chain,
            range: () => chain,
            select: () => chain,
            then: (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
              executor().then(onFulfilled, onRejected),
          };

          return chain;
        };

        return {
          select: (columns?: string) => {
            if ((columns ?? "").includes("notification_events!inner")) {
              return makeFilterChain(() => mockNotificationInboxSelect());
            }

            return makeFilterChain(() => mockNotificationRecipientOwnershipSelect());
          },
          update: () => makeFilterChain(() => mockNotificationReadUpdate()),
        };
      }

      if (table === "notification_preferences") {
        const makeFilterChain = (executor: () => Promise<unknown>) => {
          const chain = {
            eq: () => chain,
            in: () => chain,
            then: (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
              executor().then(onFulfilled, onRejected),
          };

          return chain;
        };

        return {
          select: () => makeFilterChain(() => mockNotificationPreferencesSelect()),
          upsert: () => createAwaitableChain(() => mockNotificationPreferencesUpsert()),
        };
      }

      if (table === "class_students") {
        const chain = {
          eq: () => chain,
          is: () => chain,
          then: (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
            mockClassStudentsSelect().then(onFulfilled, onRejected),
        };

        return {
          select: () => chain,
        };
      }

      if (table === "parent_student_links") {
        const chain = {
          eq: () => chain,
          in: () => chain,
          is: () => chain,
          then: (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
            mockParentStudentLinksSelect().then(onFulfilled, onRejected),
        };

        return {
          select: () => chain,
        };
      }

      if (table === "student_extensions") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                limit: () => ({
                  maybeSingle: () => mockStudentLookup(),
                }),
              }),
            }),
          }),
          insert: () => createAwaitableChain(() => mockStudentExtensionInsert()),
          update: () => createAwaitableChain(() => mockStudentExtensionUpdate()),
        };
      }

      if (table === "staff_extensions") {
        return {
          insert: () => createAwaitableChain(() => mockStaffExtensionInsert()),
          update: () => createAwaitableChain(() => mockStaffExtensionUpdate()),
        };
      }

      throw new Error(`Unexpected table lookup: ${table}`);
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
  };
}

describe("mobile admin API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockExtractBearerToken.mockReturnValue("token-123");
    mockDemoWriteGuard.mockResolvedValue(null);
    mockCheckAccessFromRequest.mockResolvedValue({
      ctx: {
        userId: "user-admin",
        profileId: "profile-admin",
        tenantId: "tenant-001",
        role: "school_admin",
        fullName: "Admin User",
      },
    });
    mockCreateClientForRequest.mockResolvedValue(makeSupabaseClient());
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        communication_id: "comm-1",
      },
      error: null,
    });
    mockProfileLookup.mockResolvedValue({ data: { id: "profile-admin" }, error: null });
    mockCommunicationsInsert.mockResolvedValue({ data: { id: "comm-1" }, error: null });
    mockPushTokenUpsert.mockResolvedValue({
      data: {
        id: "push-token-1",
        device_id: "mob-device-1",
        platform: "android",
        permission_state: "granted",
      },
      error: null,
    });
    mockProfilesList.mockResolvedValue({ data: [{ id: "parent-1" }, { id: "parent-2" }], error: null });
    mockClassStudentsSelect.mockResolvedValue({ data: [], error: null });
    mockParentStudentLinksSelect.mockResolvedValue({ data: [], error: null });
    mockNotificationInboxSelect.mockResolvedValue({
      data: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          read_at: null,
          route_target: "/communications/comm-1",
          notification_events: {
            event_type: "communication.sent",
            event_version: 1,
            payload: {
              title: "Fee reminder",
              message: "Please review pending dues.",
              metadata: { communication_id: "comm-1" },
            },
            created_at: "2026-04-21T10:00:00.000Z",
          },
        },
      ],
      error: null,
    });
    mockNotificationRecipientOwnershipSelect.mockResolvedValue({
      data: [{ id: "11111111-1111-4111-8111-111111111111" }],
      error: null,
    });
    mockNotificationReadUpdate.mockResolvedValue({
      data: [{ id: "11111111-1111-4111-8111-111111111111" }],
      error: null,
    });
    mockNotificationPreferencesSelect.mockResolvedValue({
      data: [
        {
          event_type: "communication.sent",
          channel: "push",
          enabled: false,
        },
      ],
      error: null,
    });
    mockNotificationPreferencesUpsert.mockResolvedValue({ error: null });
    mockStudentLookup.mockResolvedValue({ data: null, error: null });
    mockProfileInsert.mockResolvedValue({ data: { id: "profile-new" }, error: null });
    mockProfileDelete.mockResolvedValue({ error: null });
    mockStudentExtensionInsert.mockResolvedValue({ error: null });
    mockProfileUpdate.mockResolvedValue({ error: null });
    mockStudentExtensionUpdate.mockResolvedValue({ error: null });
    mockStaffExtensionInsert.mockResolvedValue({ error: null });
    mockStaffExtensionUpdate.mockResolvedValue({ error: null });
  });

  it("submits attendance through POST /api/attendance/qr", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        session_id: "session-1",
        record_id: "record-1",
        student_id: "student-1",
        student_name: "Student One",
        duplicate: false,
      },
      error: null,
    });

    const response = await attendanceQrRoute(
      makeRequest("https://example.test/api/attendance/qr", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
          "x-idempotency-key": "att-key-1",
        },
        body: JSON.stringify({
          classId: "11111111-1111-4111-8111-111111111111",
          sessionDate: "2026-04-01",
          sessionType: "regular",
          qrHash: "qr-001",
          statusCode: "P",
          recordedAt: "2026-04-01T08:30:00.000Z",
          payloadHash: "payload-hash",
        }),
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      student_name: "Student One",
    });
    expect(mockRpc).toHaveBeenCalledWith("mark_mobile_attendance_by_qr", expect.objectContaining({
      p_class_id: "11111111-1111-4111-8111-111111111111",
      p_status_code: "P",
    }));
  });

  it("sends communications through POST /api/communications", async () => {
    const response = await communicationsRoute(
      makeRequest("https://example.test/api/communications", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
          "x-idempotency-key": "comm-key-1",
        },
        body: JSON.stringify({
          title: "Fee reminder",
          body: "Please review pending dues.",
          targetType: "all",
          channel: "in_app",
        }),
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      communicationId: "comm-1",
    });
    expect(mockRpc).toHaveBeenCalledWith(
      "send_communication_atomic",
      expect.objectContaining({
        p_target_type: "all",
        p_channel: "in_app",
        p_recipient_ids: ["parent-1", "parent-2"],
        p_idempotency_key: "comm-key-1",
      })
    );
  });

  it("registers push tokens through POST /api/notifications/tokens", async () => {
    const response = await pushTokenRoute(
      makeRequest("https://example.test/api/notifications/tokens", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          token: "fcm-token-123",
          deviceId: "mob-device-1",
          platform: "android",
          permissionState: "granted",
          appVersion: "0.1.0",
        }),
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      tokenId: "push-token-1",
      deviceId: "mob-device-1",
      platform: "android",
      permissionState: "granted",
    });
  });

  it("loads notification inbox through GET /api/notifications/inbox", async () => {
    const response = await notificationInboxRoute(
      makeRequest("https://example.test/api/notifications/inbox", {
        method: "GET",
        headers: {
          authorization: "Bearer token-123",
        },
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      items: [
        {
          notificationRecipientId: "11111111-1111-4111-8111-111111111111",
          eventType: "communication.sent",
          eventVersion: 1,
          payload: {
            title: "Fee reminder",
          },
          createdAt: "2026-04-21T10:00:00.000Z",
          readAt: null,
        },
      ],
    });
  });

  it("acknowledges notifications through PATCH /api/notifications/read", async () => {
    const response = await notificationReadRoute(
      makeRequest("https://example.test/api/notifications/read", {
        method: "PATCH",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          notification_recipient_ids: ["11111111-1111-4111-8111-111111111111"],
        }),
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      acknowledgedCount: 1,
    });
    expect(mockNotificationReadUpdate).toHaveBeenCalledTimes(1);
  });

  it("loads notification preferences through GET /api/notifications/preferences", async () => {
    const response = await notificationPreferencesGetRoute(
      makeRequest("https://example.test/api/notifications/preferences", {
        method: "GET",
        headers: {
          authorization: "Bearer token-123",
        },
      })
    );

    expect(response!.status).toBe(200);
    const body = await response!.json();
    expect(body.success).toBe(true);
    expect(body.preferences).toEqual(
      expect.arrayContaining([
        {
          eventType: "fee.created",
          channel: "push",
          enabled: true,
        },
        {
          eventType: "communication.sent",
          channel: "push",
          enabled: false,
        },
      ])
    );
  });

  it("updates notification preferences through PATCH /api/notifications/preferences", async () => {
    const response = await notificationPreferencesPatchRoute(
      makeRequest("https://example.test/api/notifications/preferences", {
        method: "PATCH",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          preferences: [
            {
              eventType: "communication.sent",
              channel: "push",
              enabled: false,
            },
          ],
        }),
      })
    );

    expect(response!.status).toBe(200);
    const body = await response!.json();
    expect(body.success).toBe(true);
    expect(body.preferences).toEqual(
      expect.arrayContaining([
        {
          eventType: "communication.sent",
          channel: "push",
          enabled: false,
        },
      ])
    );
    expect(mockNotificationPreferencesUpsert).toHaveBeenCalledTimes(1);
  });

  it("rejects notification read acknowledgments for notifications outside the actor profile", async () => {
    mockNotificationRecipientOwnershipSelect.mockResolvedValueOnce({
      data: [],
      error: null,
    });

    const response = await notificationReadRoute(
      makeRequest("https://example.test/api/notifications/read", {
        method: "PATCH",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          notification_recipient_ids: ["11111111-1111-4111-8111-111111111111"],
        }),
      })
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "notification_ownership_mismatch",
    });
    expect(mockNotificationReadUpdate).not.toHaveBeenCalled();
  });

  it("rejects notification read acknowledgments above the 50 item batch limit", async () => {
    const notificationRecipientIds = Array.from({ length: 51 }, (_, index) => {
      const suffix = String(index + 1).padStart(12, "0");
      return `11111111-1111-4111-8111-${suffix}`;
    });

    const response = await notificationReadRoute(
      makeRequest("https://example.test/api/notifications/read", {
        method: "PATCH",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          notification_recipient_ids: notificationRecipientIds,
        }),
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "validation_failed",
      details: [
        expect.objectContaining({
          path: "notification_recipient_ids",
          message: "A maximum of 50 notification recipient ids may be acknowledged at once",
        }),
      ],
    });
    expect(mockNotificationRecipientOwnershipSelect).not.toHaveBeenCalled();
    expect(mockNotificationReadUpdate).not.toHaveBeenCalled();
  });

  it("creates students through POST /api/students", async () => {
    const response = await createStudentRoute(
      makeRequest("https://example.test/api/students", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          fullName: "Student One",
          admissionNumber: "ADM-001",
          rollNumber: "12",
        }),
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      studentId: "profile-new",
    });
  });

  it("updates students through PUT /api/students/[id]", async () => {
    const response = await updateStudentRoute(
      makeRequest("https://example.test/api/students/student-1", {
        method: "PUT",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          fullName: "Student Updated",
          admissionNumber: "ADM-001",
          rollNumber: "14",
          gender: "OTHER",
          academicYear: "2025-26",
        }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      studentId: "11111111-1111-4111-8111-111111111111",
    });
  });

  it("creates staff through POST /api/staff", async () => {
    const response = await createStaffRoute(
      makeRequest("https://example.test/api/staff", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          fullName: "Teacher One",
          staffRole: "teacher",
          designation: "Teacher",
          department: "Science",
          contactPhone: "+910000000001",
          contactEmail: "teacher@example.test",
        }),
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      staffId: "profile-new",
    });
  });

  it("updates staff through PUT /api/staff/[id]", async () => {
    const response = await updateStaffRoute(
      makeRequest("https://example.test/api/staff/staff-1", {
        method: "PUT",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          fullName: "Admin Updated",
          staffRole: "school_admin",
          designation: "Principal",
          department: "Leadership",
          contactPhone: "+910000000009",
          contactEmail: "admin@example.test",
        }),
      }),
      { params: Promise.resolve({ id: "22222222-2222-4222-8222-222222222222" }) }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      staffId: "22222222-2222-4222-8222-222222222222",
    });
  });
});
