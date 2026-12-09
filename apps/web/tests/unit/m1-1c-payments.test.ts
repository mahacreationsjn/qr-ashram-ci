// @vitest-environment node
// M1-1c (owner decision 2026-11-25, PR #23): /api/razorpay/create-order records the
// payment only through record_payment_order(), which checks the caller in the
// database, always writes status 'pending' and takes the amount from the
// subscription. The route never inserts into payments and never sends a status
// to the database. M1-1d: the route sends the gateway order's amount as a guard;
// the database writes the row only when it matches. One pending payment per
// subscription: an earlier checkout is reused only if its amount is still due.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkAccess: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  monitoring: vi.fn(),
}));

vi.mock("@/lib/rbac", () => ({
  checkAccess: mocks.checkAccess,
  safeError: (context: string) => `${context}. Please try again or contact support.`,
}));
vi.mock("@/lib/request-rate-limit", () => ({ enforceRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }) }));
vi.mock("@/lib/error-monitoring", () => ({ recordMonitoringError: mocks.monitoring }));
vi.mock("@/lib/logger", () => ({ actionLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: mocks.from, rpc: mocks.rpc }) }));

import { POST } from "@/app/api/razorpay/create-order/route";

const SUB_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN = { ctx: { userId: "u", profileId: "p", tenantId: "school-A", role: "school_admin", fullName: "A" } };

function chain(result: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "not", "order", "limit"]) q[m] = () => q;
  q.single = async () => result;
  q.maybeSingle = async () => result;
  q.insert = (...args: unknown[]) => { mocks.insert(...args); return q; };
  return q;
}

function request(body: unknown) {
  return new Request("http://localhost/api/razorpay/create-order", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

function setPending(pending: null | { id: string; razorpay_order_id: string | null; amount: number; currency: string }) {
  mocks.from.mockImplementation((table: string) =>
    table === "subscriptions"
      ? chain({ data: { id: SUB_ID, school_id: "school-A", annual_amount: 1800, status: "pending" }, error: null })
      : chain({ data: pending, error: null }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_key");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "test-secret-not-real");
  setPending(null);
  fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "order_TEST1" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("/api/razorpay/create-order (M1-1c)", () => {
  it("school admin: order created and recorded through record_payment_order (status pending in the database)", async () => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    mocks.rpc.mockResolvedValue({ data: { success: true, payment_id: "pay-row-1", amount: 4799, amount_paise: 479900 }, error: null });
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ order_id: "order_TEST1", amount: 479900, currency: "INR", key_id: "rzp_test_key" });
    expect(mocks.checkAccess).toHaveBeenCalledWith("school_admin");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("record_payment_order", {
      p_subscription_id: SUB_ID,
      p_razorpay_order_id: "order_TEST1",
      p_expected_amount_paise: 479900,
    });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it.each([
    ["teacher", "You do not have permission to perform this action."],
    ["parent", "You do not have permission to perform this action."],
    ["student", "You do not have permission to perform this action."],
    ["staff", "You do not have permission to perform this action."],
    ["stale role or deactivated user", "Not authenticated."],
  ])("%s: refused before any order or database write", async (_who, message) => {
    mocks.checkAccess.mockResolvedValue({ error: message });
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("cannot set success or an amount: extra body fields never reach the database", async () => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    mocks.rpc.mockResolvedValue({ data: { success: true, payment_id: "pay-row-1", amount: 4799, amount_paise: 479900 }, error: null });
    const res = await POST(request({ subscription_id: SUB_ID, status: "success", amount: 1, school_id: "school-B", razorpay_payment_id: "pay_FAKE" }));
    expect(res.status).toBe(200);
    const [, args] = mocks.rpc.mock.calls[0];
    expect(Object.keys(args).sort()).toEqual(["p_expected_amount_paise", "p_razorpay_order_id", "p_subscription_id"]);
    // The guard amount is the server-side amount (1800 + 2999), not the body's 1.
    expect(args.p_expected_amount_paise).toBe(479900);
    expect(JSON.stringify(args)).not.toMatch(/success|pay_FAKE|school-B/);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("database refusal (stale role, other school) -> 500, no order details returned", async () => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Access denied" } });
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.order_id).toBeUndefined();
    expect(body.error).toMatch(/Failed to record payment order/);
  });

  it("M1-1d: amount mismatch -> 409; the database wrote no row and the order is not returned", async () => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    mocks.rpc.mockResolvedValue({ data: { error: "The payment amount changed", code: "amount_mismatch", amount_paise: 100 }, error: null });
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.order_id).toBeUndefined();
    expect(body.error).toMatch(/amount changed/);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("M1-1d: a pending order added in between -> 409, order not returned", async () => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    mocks.rpc.mockResolvedValue({ data: { error: "A payment order is already pending for this subscription", code: "pending_exists" }, error: null });
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(409);
    expect((await res.json()).order_id).toBeUndefined();
  });

  it("M1-1d: an earlier checkout with the right amount is reused (no new order, no new row)", async () => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    setPending({ id: "pay-row-0", razorpay_order_id: "order_EARLIER1", amount: 4799, currency: "INR" });
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ order_id: "order_EARLIER1", amount: 479900, currency: "INR", key_id: "rzp_test_key" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["a different amount", { id: "pay-row-0", razorpay_order_id: "order_EARLIER1", amount: 1, currency: "INR" }],
    ["no order id", { id: "pay-row-0", razorpay_order_id: null, amount: 4799, currency: "INR" }],
    ["another currency", { id: "pay-row-0", razorpay_order_id: "order_EARLIER1", amount: 4799, currency: "USD" }],
  ])("M1-1d: a pending payment with %s is refused, not reused (409)", async (_kind, pending) => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    setPending(pending);
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(409);
    expect((await res.json()).order_id).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses a subscription that is not pending, before creating an order", async () => {
    mocks.checkAccess.mockResolvedValue(ADMIN);
    mocks.from.mockImplementation(() => chain({ data: { id: SUB_ID, school_id: "school-A", annual_amount: 1800, status: "expired" }, error: null }));
    const res = await POST(request({ subscription_id: SUB_ID }));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("the route source never inserts into payments directly", () => {
    const source = readFileSync(join(__dirname, "../../src/app/api/razorpay/create-order/route.ts"), "utf8");
    expect(source).not.toMatch(/from\("payments"\)\s*\.insert/);
    expect(source).toContain('rpc("record_payment_order"');
  });
});
