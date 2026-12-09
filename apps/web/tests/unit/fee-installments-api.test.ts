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
  mockFrom,
} = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockCreateClientForRequest: vi.fn(),
  mockExtractBearerToken: vi.fn(),
  mockCheckAccessFromRequest: vi.fn(),
  mockDemoWriteGuard: vi.fn(),
  mockSafeError: vi.fn((context: string) => `${context}. Please try again or contact support.`),
  mockLoggerInfo: vi.fn(),
  mockFrom: vi.fn(),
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

import { GET as getInstallmentsRoute, POST as createInstallmentsRoute } from "@/app/api/fees/[id]/installments/route";

function makeRequest(url: string, init?: RequestInit) {
  return new Request(url, init) as unknown as NextRequest;
}

describe("fee installments API routes", () => {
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

    mockFrom.mockImplementation((table: string) => {
      if (table === "fee_ledgers") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              limit: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: { id: "ledger-1", status: "pending" }, error: null }),
              }),
            }),
          }),
        };
      }

      if (table === "fee_installments") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: "inst-1",
                    ledger_id: "ledger-1",
                    sequence: 1,
                    amount: 300,
                    paid_amount: 0,
                    due_date: "2026-04-01T00:00:00Z",
                    status: "pending",
                    created_at: "2026-03-01T00:00:00Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
          insert: vi.fn(() => {
            throw new Error("Direct installment insert should not be called");
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    mockCreateClientForRequest.mockResolvedValue({
      from: (...args: unknown[]) => mockFrom(...args),
      rpc: (...args: unknown[]) => mockRpc(...args),
    });
  });

  it("Case 1: create 3 installments when sum is correct", async () => {
    mockRpc.mockImplementation((fn: string) => {
      if (fn === "compute_final_amount") {
        return Promise.resolve({ data: 900, error: null });
      }

      if (fn === "create_fee_installment_schedule") {
        return Promise.resolve({
          data: {
            success: true,
            ledger_id: "11111111-1111-4111-8111-111111111111",
            final_amount: 900,
            items: [
              { id: "inst-1", sequence: 1, amount: 300, paid_amount: 0, due_date: "2026-05-01T00:00:00Z", status: "pending", created_at: "2026-04-16T10:00:00Z" },
              { id: "inst-2", sequence: 2, amount: 300, paid_amount: 0, due_date: "2026-06-01T00:00:00Z", status: "pending", created_at: "2026-04-16T10:00:00Z" },
              { id: "inst-3", sequence: 3, amount: 300, paid_amount: 0, due_date: "2026-07-01T00:00:00Z", status: "pending", created_at: "2026-04-16T10:00:00Z" },
            ],
          },
          error: null,
        });
      }

      throw new Error(`Unexpected RPC: ${fn}`);
    });

    const response = await createInstallmentsRoute(
      makeRequest("https://example.test/api/fees/11111111-1111-4111-8111-111111111111/installments", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          installments: [
            { sequence: 1, amount: 300, dueDate: "2026-05-01T00:00:00Z" },
            { sequence: 2, amount: 300, dueDate: "2026-06-01T00:00:00Z" },
            { sequence: 3, amount: 300, dueDate: "2026-07-01T00:00:00Z" },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      finalAmount: 900,
      items: expect.arrayContaining([
        expect.objectContaining({ sequence: 1, amount: 300 }),
        expect.objectContaining({ sequence: 2, amount: 300 }),
        expect.objectContaining({ sequence: 3, amount: 300 }),
      ]),
    });
    expect(mockRpc).toHaveBeenCalledWith("create_fee_installment_schedule", {
      p_ledger_id: "11111111-1111-4111-8111-111111111111",
      p_installments: [
        { sequence: 1, amount: 300, dueDate: "2026-05-01T00:00:00.000Z" },
        { sequence: 2, amount: 300, dueDate: "2026-06-01T00:00:00.000Z" },
        { sequence: 3, amount: 300, dueDate: "2026-07-01T00:00:00.000Z" },
      ],
    });
  });

  it("Case 5: discount plus installments uses discounted final total", async () => {
    mockRpc.mockImplementation((fn: string) => {
      if (fn === "compute_final_amount") {
        return Promise.resolve({ data: 850, error: null });
      }

      if (fn === "create_fee_installment_schedule") {
        return Promise.resolve({
          data: {
            success: true,
            ledger_id: "ledger-1",
            final_amount: 850,
            items: [
              { id: "inst-1", sequence: 1, amount: 425, paid_amount: 0, due_date: "2026-05-01T00:00:00Z", status: "pending", created_at: "2026-04-16T10:00:00Z" },
              { id: "inst-2", sequence: 2, amount: 425, paid_amount: 0, due_date: "2026-06-01T00:00:00Z", status: "pending", created_at: "2026-04-16T10:00:00Z" },
            ],
          },
          error: null,
        });
      }

      throw new Error(`Unexpected RPC: ${fn}`);
    });

    const response = await createInstallmentsRoute(
      makeRequest("https://example.test/api/fees/11111111-1111-4111-8111-111111111111/installments", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          installments: [
            { sequence: 1, amount: 425, dueDate: "2026-05-01T00:00:00Z" },
            { sequence: 2, amount: 425, dueDate: "2026-06-01T00:00:00Z" },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ success: true, finalAmount: 850 });
  });

  it("lists installments with backend-computed statuses", async () => {
    mockRpc.mockImplementation((fn: string, params: Record<string, unknown>) => {
      if (fn === "compute_installment_status") {
        return Promise.resolve({
          data: params.p_installment_id === "inst-1" ? "overdue" : "pending",
          error: null,
        });
      }

      throw new Error(`Unexpected RPC: ${fn}`);
    });

    const response = await getInstallmentsRoute(
      makeRequest("https://example.test/api/fees/11111111-1111-4111-8111-111111111111/installments", {
        method: "GET",
        headers: { authorization: "Bearer token-123" },
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      items: [expect.objectContaining({ id: "inst-1", status: "overdue" })],
    });
  });
});
