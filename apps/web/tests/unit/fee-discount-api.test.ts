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
} = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockCreateClientForRequest: vi.fn(),
  mockExtractBearerToken: vi.fn(),
  mockCheckAccessFromRequest: vi.fn(),
  mockDemoWriteGuard: vi.fn(),
  mockSafeError: vi.fn((context: string) => `${context}. Please try again or contact support.`),
  mockLoggerInfo: vi.fn(),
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

import { POST as applyDiscountRoute } from "@/app/api/fees/[id]/discount/route";
import { DELETE as removeDiscountRoute } from "@/app/api/fees/discount/[discount_id]/route";

function makeRequest(url: string, init?: RequestInit) {
  return new Request(url, init) as unknown as NextRequest;
}

describe("fee discount API routes", () => {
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
    mockCreateClientForRequest.mockResolvedValue({
      rpc: (...args: unknown[]) => mockRpc(...args),
    });
  });

  it("Case 1: apply 10% discount returns reduced final amount", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        discount_id: "disc-1",
        ledger_id: "11111111-1111-4111-8111-111111111111",
        new_status: "pending",
        final_amount: 900,
      },
      error: null,
    });

    const response = await applyDiscountRoute(
      makeRequest("https://example.test/api/fees/11111111-1111-4111-8111-111111111111/discount", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "percentage",
          value: 10,
          reason: "Sibling concession",
          idempotencyKey: "discount-key-1",
        }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      finalAmount: 900,
      discountId: "disc-1",
    });
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.any(Object),
      expect.stringContaining("[DISCOUNT_API] action=apply status=success")
    );
  });

  it("Case 2: apply fixed discount returns correct deduction", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        discount_id: "disc-2",
        ledger_id: "22222222-2222-4222-8222-222222222222",
        new_status: "partial",
        final_amount: 850,
      },
      error: null,
    });

    const response = await applyDiscountRoute(
      makeRequest("https://example.test/api/fees/22222222-2222-4222-8222-222222222222/discount", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "fixed",
          value: 150,
          reason: "Scholarship",
          idempotencyKey: "discount-key-2",
        }),
      }),
      { params: Promise.resolve({ id: "22222222-2222-4222-8222-222222222222" }) }
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      finalAmount: 850,
      discountId: "disc-2",
    });
  });

  it("Case 3: percentage discount above 100 fails", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: false,
        code: "invalid_discount_value",
        error: "Percentage discount cannot exceed 100.",
      },
      error: null,
    });

    const response = await applyDiscountRoute(
      makeRequest("https://example.test/api/fees/33333333-3333-4333-8333-333333333333/discount", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "percentage",
          value: 125,
          idempotencyKey: "discount-key-3",
        }),
      }),
      { params: Promise.resolve({ id: "33333333-3333-4333-8333-333333333333" }) }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "invalid_discount_value",
    });
  });

  it("Case 5: remove discount returns recalculated final amount", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        removed_discount_id: "disc-5",
        ledger_id: "55555555-5555-4555-8555-555555555555",
        new_status: "pending",
        final_amount: 1000,
      },
      error: null,
    });

    const response = await removeDiscountRoute(
      makeRequest("https://example.test/api/fees/discount/disc-5", {
        method: "DELETE",
        headers: {
          authorization: "Bearer token-123",
        },
      }),
      { params: Promise.resolve({ discount_id: "55555555-5555-4555-8555-555555555555" }) }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      finalAmount: 1000,
    });
  });

  it("Case 6: discount after full payment fails", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: false,
        code: "discount_not_allowed_after_full_payment",
        error: "Discount cannot be applied after the fee is fully paid.",
      },
      error: null,
    });

    const response = await applyDiscountRoute(
      makeRequest("https://example.test/api/fees/66666666-6666-4666-8666-666666666666/discount", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "fixed",
          value: 100,
          idempotencyKey: "discount-key-6",
        }),
      }),
      { params: Promise.resolve({ id: "66666666-6666-4666-8666-666666666666" }) }
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: "discount_not_allowed_after_full_payment",
    });
  });

  it("Case 7: duplicate discount request is idempotent", async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        discount_id: "disc-7",
        ledger_id: "77777777-7777-4777-8777-777777777777",
        new_status: "partial",
        final_amount: 900,
        duplicate: true,
      },
      error: null,
    });

    const response = await applyDiscountRoute(
      makeRequest("https://example.test/api/fees/77777777-7777-4777-8777-777777777777/discount", {
        method: "POST",
        headers: {
          authorization: "Bearer token-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "percentage",
          value: 10,
          idempotencyKey: "discount-key-7",
        }),
      }),
      { params: Promise.resolve({ id: "77777777-7777-4777-8777-777777777777" }) }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      duplicate: true,
      finalAmount: 900,
    });
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.any(Object),
      expect.stringContaining("[DISCOUNT_API] action=apply status=duplicate")
    );
  });
});
