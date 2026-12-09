/**
 * E2E smoke — fee discount lifecycle.
 *
 * Flow:
 *   1. Create a unique fee ledger via the existing fee-creation RPC.
 *   2. Apply a fixed discount from the fee detail page.
 *   3. Record a payment equal to the discounted final amount.
 *   4. Confirm discount removal is rejected after full payment.
 *
 * Prerequisites:
 *   - SUPABASE_TEST_URL and SUPABASE_TEST_SERVICE_KEY
 *   - A working school_admin login via E2E_EMAIL/E2E_PASSWORD
 *     or the existing smoke defaults.
 */

import { test, expect, type Page } from "@playwright/test";
import { getTestClient, isIntegrationAvailable } from "../int-helpers";

const DEFAULT_EMAIL = "test@quantum-rishi.com";
const DEFAULT_PASSWORD = "ReviewTest2026!";
const ACADEMIC_YEAR = "2026-27";
const DISCOUNT_REASON = "Playwright E2E concession";
const DISCOUNT_VALUE = 100;
const BASE_AMOUNT = 1000;
const FINAL_AMOUNT = BASE_AMOUNT - DISCOUNT_VALUE;

type E2ESetup = {
  ledgerId: string;
  feeType: string;
  studentName: string;
};

async function loginAsAdmin(page: Page) {
  const email = process.env.E2E_EMAIL ?? DEFAULT_EMAIL;
  const password = process.env.E2E_PASSWORD ?? DEFAULT_PASSWORD;

  await page.goto("/login");
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard**", { timeout: 15_000 });
}

function dueDateThirtyDaysOut() {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return date.toISOString().slice(0, 10);
}

async function resolveTenantStudentAndCreateLedger(): Promise<E2ESetup> {
  const supabase = getTestClient();
  const email = (process.env.E2E_EMAIL ?? DEFAULT_EMAIL).toLowerCase();

  const usersResponse = await supabase.auth.admin.listUsers();
  if (usersResponse.error) {
    throw usersResponse.error;
  }

  const authUser = usersResponse.data.users.find((user) => user.email?.toLowerCase() === email);
  if (!authUser) {
    throw new Error(`Unable to find auth user for ${email}`);
  }

  const { data: adminProfile, error: adminProfileError } = await supabase
    .from("profiles")
    .select("id, tenant_id")
    .eq("user_id", authUser.id)
    .limit(1)
    .maybeSingle();

  if (adminProfileError) {
    throw adminProfileError;
  }

  if (!adminProfile?.tenant_id) {
    throw new Error(`Unable to resolve tenant for ${email}`);
  }

  const { data: student, error: studentError } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("tenant_id", adminProfile.tenant_id)
    .eq("role", "student")
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();

  if (studentError) {
    throw studentError;
  }

  if (!student?.id) {
    throw new Error(`No active student found for tenant ${adminProfile.tenant_id}`);
  }

  const uniqueSuffix = `${Date.now()}`;
  const feeType = `e2e-discount-${uniqueSuffix}`;
  const idempotencyKey = `e2e-discount-${uniqueSuffix}`;

  const { data: createLedgerResult, error: createLedgerError } = await supabase.rpc("create_fee_ledger_atomic", {
    p_tenant_id: adminProfile.tenant_id,
    p_student_id: student.id,
    p_fee_type: feeType,
    p_amount: BASE_AMOUNT,
    p_due_date: dueDateThirtyDaysOut(),
    p_academic_year: ACADEMIC_YEAR,
    p_idempotency_key: idempotencyKey,
  });

  if (createLedgerError) {
    throw createLedgerError;
  }

  const payload = createLedgerResult as { success?: boolean; ledger_id?: string; error?: string } | null;
  if (!payload?.success || !payload.ledger_id) {
    throw new Error(payload?.error ?? "Failed to create fee ledger for E2E flow.");
  }

  return {
    ledgerId: payload.ledger_id,
    feeType,
    studentName: student.full_name ?? "Unknown Student",
  };
}

test.describe.serial("Fee discount lifecycle", () => {
  test.skip(!isIntegrationAvailable(), "Requires SUPABASE_TEST_URL and SUPABASE_TEST_SERVICE_KEY.");

  test("apply discount, pay discounted amount, and reject discount removal after full payment", async ({ page }) => {
    const { ledgerId, studentName } = await resolveTenantStudentAndCreateLedger();

    await loginAsAdmin(page);
    await page.goto(`/dashboard/fees/${ledgerId}`);

    await expect(page.locator("h1")).toContainText(studentName);
    await expect(page.getByText("Final Amount")).toBeVisible();
    await expect(page.getByText(`₹${BASE_AMOUNT.toLocaleString("en-IN")}`)).toBeVisible();

    const applyDiscountResponse = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/fees/${ledgerId}/discount`) &&
        response.request().method() === "POST" &&
        response.status() === 201
    );

    await page.selectOption("#discount-type", "fixed");
    await page.fill("#discount-value", String(DISCOUNT_VALUE));
    await page.fill("#discount-reason", DISCOUNT_REASON);
    await page.getByRole("button", { name: /Apply Discount/i }).click();

    await applyDiscountResponse;
    await expect(page.getByText(DISCOUNT_REASON)).toBeVisible();
    await expect(page.getByText(`₹${FINAL_AMOUNT.toLocaleString("en-IN")}`)).toBeVisible();

    await page.getByRole("link", { name: /Pay Now/i }).click();
    await page.waitForURL("**/dashboard/fees/collect", { timeout: 15_000 });

    await page.selectOption('select[name="ledger_id"]', ledgerId);
    await page.fill('input[name="amount"]', String(FINAL_AMOUNT));
    await page.selectOption('select[name="payment_method"]', "cash");
    await page.fill('input[name="transaction_ref"]', `E2E-${ledgerId.slice(0, 8)}`);
    await page.getByRole("button", { name: /Record Payment/i }).click();

    await page.waitForURL(`**/dashboard/fees/${ledgerId}`, { timeout: 20_000 });
    await expect(page.getByText("Paid").first()).toBeVisible();
    await expect(page.getByText(`₹${FINAL_AMOUNT.toLocaleString("en-IN")}`).first()).toBeVisible();
    await expect(page.getByText("₹0").first()).toBeVisible();

    await page.getByRole("button", { name: /^Remove$/ }).first().click();
    await expect(
      page.getByText("Discount can be removed only before payment or while the fee is partially paid.")
    ).toBeVisible();
  });
});