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
  mockLedgerLookup,
} = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockCreateClientForRequest: vi.fn(),
  mockExtractBearerToken: vi.fn(),
  mockCheckAccessFromRequest: vi.fn(),
  mockDemoWriteGuard: vi.fn(),
  mockSafeError: vi.fn((context: string) => `${context}. Please try again or contact support.`),
  mockLoggerInfo: vi.fn(),
  mockProfileLookup: vi.fn(),
  mockLedgerLookup: vi.fn(),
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

import { POST as recordPaymentRoute } from "@/app/api/payments/route";
import { POST as applyDiscountRoute } from "@/app/api/discounts/route";
import { POST as createInstallmentsRoute } from "@/app/api/installments/route";

function makeRequest(url: string, init?: RequestInit) {
  return new Request(url, init) as unknown as NextRequest;
}

function makeSupabaseClient() {
  return {
    from: (table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                limit: () => ({
                  maybeSingle: () => mockProfileLookup(),
                }),
              }),
            }),
          }),
        };
      }

      if (table === "fee_ledgers") {
        return {
          select: () => ({
            eq: () => ({
              limit: () => ({
                maybeSingle: () => mockLedgerLookup(),
              }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table lookup: ${table}`);
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
  };
}

describe("mobile financial API routes", () => {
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
    mockProfileLookup.mockResolvedValue({ data: { id: "profile-admin" }, error: null });
    mockLedgerLookup.mockResolvedValue({ data: { id: "ledger-1", status: "pending" }, error: null });
  });

  it("records payments through POST /api/payments", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        ledger_id: "11111111-1111-4111-8111-111111111111",
        transaction_id: "txn-1",
        duplicate: false,
      },
      error: null,
    });

    const response = await recordPaymentRoute(
      makeRequest("https://example.test/api/payments", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ledgerId: "11111111-1111-4111-8111-111111111111",
          amount: 5000,
          paymentMethod: "cash",
          transactionRef: "MOBILE-123",
          idempotencyKey: "pay-key-1",
        }),
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      ledgerId: "11111111-1111-4111-8111-111111111111",
      transactionId: "txn-1",
    });
    expect(mockRpc).toHaveBeenCalledWith("record_fee_payment", expect.objectContaining({
      p_ledger_id: "11111111-1111-4111-8111-111111111111",
      p_amount: 5000,
    }));
  });

  it("applies discounts through POST /api/discounts", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        discount_id: "disc-1",
        ledger_id: "22222222-2222-4222-8222-222222222222",
        new_status: "pending",
        final_amount: 900,
      },
      error: null,
    });

    const response = await applyDiscountRoute(
      makeRequest("https://example.test/api/discounts", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ledgerId: "22222222-2222-4222-8222-222222222222",
          type: "percentage",
          value: 10,
          reason: "Sibling concession",
          idempotencyKey: "discount-key-1",
        }),
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      discountId: "disc-1",
      finalAmount: 900,
    });
    expect(mockRpc).toHaveBeenCalledWith("apply_fee_discount", expect.objectContaining({
      p_ledger_id: "22222222-2222-4222-8222-222222222222",
      p_value: 10,
    }));
  });

  it("creates installment schedules through POST /api/installments", async () => {
    mockRpc.mockImplementation((fn: string) => {
      if (fn === "compute_final_amount") {
        return Promise.resolve({ data: 1000, error: null });
      }

      if (fn === "create_fee_installment_schedule") {
        return Promise.resolve({
          data: {
            success: true,
            items: [
              { id: "inst-1", sequence: 1, amount: 400 },
              { id: "inst-2", sequence: 2, amount: 600 },
            ],
          },
          error: null,
        });
      }

      return Promise.reject(new Error(`Unexpected RPC ${fn}`));
    });

    const response = await createInstallmentsRoute(
      makeRequest("https://example.test/api/installments", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ledgerId: "33333333-3333-4333-8333-333333333333",
          installments: [
            { sequence: 1, amount: 400, dueDate: "2026-05-01T00:00:00.000Z" },
            { sequence: 2, amount: 600, dueDate: "2026-06-01T00:00:00.000Z" },
          ],
        }),
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      ledgerId: "33333333-3333-4333-8333-333333333333",
      finalAmount: 1000,
    });
    expect(mockRpc).toHaveBeenCalledWith("create_fee_installment_schedule", expect.objectContaining({
      p_ledger_id: "33333333-3333-4333-8333-333333333333",
    }));
  });
});
