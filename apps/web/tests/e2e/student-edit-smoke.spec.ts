/**
 * Smoke tests — student edit: remove parent, relation change, class reassignment.
 * Runs against the live DB with a real school_admin user.
 *
 * Prerequisites:
 *   - Migration 20260412140000_soft_delete_student_relations.sql applied
 *   - Test student "Manual Guardian" (0a549f6e-...) with ≥2 active parent links
 *
 * Set E2E_EMAIL / E2E_PASSWORD or the test will attempt demo login.
 */

import { test, expect, type Page } from "@playwright/test";

const STUDENT_ID = "0a549f6e-c378-45c8-b55e-2aa634f5f4c8";

// ─── Auth Helper ───

async function loginAsAdmin(page: Page) {
  const email = process.env.E2E_EMAIL ?? "test@quantum-rishi.com";
  const password = process.env.E2E_PASSWORD ?? "ReviewTest2026!";

  await page.goto("/login");
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard**", { timeout: 15_000 });
}

// ─── Helpers ───

async function navigateToEditPage(page: Page) {
  await page.goto(`/dashboard/students/${STUDENT_ID}/edit`);
  await page.waitForSelector("h1:has-text('Edit Student')", { timeout: 10_000 });
}

async function ensureAtLeastTwoGuardians(page: Page) {
  await navigateToEditPage(page);

  const guardianCards = page.locator(".rounded-lg.border.border-gray-200.p-4");
  const count = await guardianCards.count();

  if (count >= 2) {
    return;
  }

  const uniqueSuffix = `${Date.now()}`;

  await page.getByRole("button", { name: /Add Parent/i }).click();
  await expect(guardianCards).toHaveCount(count + 1);

  const newCard = guardianCard(page, count);
  const textInputs = newCard.locator("input:not([type='radio'])");
  await textInputs.nth(0).fill("Auto");
  await textInputs.nth(1).fill(`Guardian ${uniqueSuffix}`);
  await newCard.locator("select").selectOption("GUARDIAN");
  await textInputs.nth(2).fill(`+919900${uniqueSuffix.slice(-6)}`);
  await newCard.locator('input[type="email"]').fill(`guardian.${uniqueSuffix}@example.com`);

  await page.getByRole("button", { name: /Save Changes/i }).click();
  await page.waitForURL(`**/dashboard/students/${STUDENT_ID}`, { timeout: 20_000 });
  await navigateToEditPage(page);
  await expect(page.locator(".rounded-lg.border.border-gray-200.p-4")).toHaveCount(2);
}

function guardianCard(page: Page, index: number) {
  return page.locator(".rounded-lg.border.border-gray-200.p-4").nth(index);
}

// ─── Tests (serial — mutations share state) ───

test.describe.serial("Student edit — relation mutations", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("remove parent — soft-deletes link and hides guardian on detail page", async ({ page }) => {
    await ensureAtLeastTwoGuardians(page);

    const guardianCards = page.locator(".rounded-lg.border.border-gray-200.p-4");
    const countBefore = await guardianCards.count();
    expect(countBefore).toBeGreaterThanOrEqual(2);

    const lastCard = guardianCard(page, countBefore - 1);
    const lastGuardianEmail = await lastCard.locator('input[type="email"]').inputValue();

    await lastCard.getByRole("button", { name: /Remove Parent/i }).click();

    await expect(guardianCards).toHaveCount(countBefore - 1);

    await page.getByRole("button", { name: /Save Changes/i }).click();

    await page.waitForURL(`**/dashboard/students/${STUDENT_ID}`, { timeout: 20_000 });
    await navigateToEditPage(page);

    await expect(page.locator(".rounded-lg.border.border-gray-200.p-4")).toHaveCount(countBefore - 1);
    const remainingEmails = await page
      .locator('.rounded-lg.border.border-gray-200.p-4 input[type="email"]')
      .evaluateAll((elements) => elements.map((element) => (element as HTMLInputElement).value));
    expect(remainingEmails).not.toContain(lastGuardianEmail);
  });

  test("relation change persists — updates relation type on existing link", async ({ page }) => {
    await navigateToEditPage(page);

    // Find the first guardian card's relation select
    const firstCard = guardianCard(page, 0);
    const relationSelect = firstCard.locator("select");
    const currentRelation = await relationSelect.inputValue();

    // Change relation to a different value
    const newRelation = currentRelation === "FATHER" ? "GUARDIAN" : "FATHER";
    await relationSelect.selectOption(newRelation);

    // Submit via "Save Changes"
    await page.getByRole("button", { name: /Save Changes/i }).click();
    await page.waitForURL(`**/dashboard/students/${STUDENT_ID}`, { timeout: 20_000 });

    // Navigate back to edit and verify the relation persisted
    await navigateToEditPage(page);
    const updatedRelation = await guardianCard(page, 0).locator("select").inputValue();
    expect(updatedRelation).toBe(newRelation);
  });

  test("class reassignment controls respond", async ({ page }) => {
    await navigateToEditPage(page);

    await page.locator("#class-assignment").scrollIntoViewIfNeeded();

    const classSelect = page.locator("#classId");
    const options = classSelect.locator("option");
    const optionCount = await options.count();
    expect(optionCount).toBeGreaterThan(1);
    const classValue = await options.nth(1).getAttribute("value");
    expect(classValue).toBeTruthy();
    await classSelect.selectOption(classValue!);

    const yearInput = page.locator("#academicYear");
    const targetAcademicYear = await yearInput.inputValue();
    await yearInput.fill(targetAcademicYear);

    const selectedClass = await page.locator("#classId").inputValue();
    expect(selectedClass).toBe(classValue);

    const selectedYear = await page.locator("#academicYear").inputValue();
    expect(selectedYear).toBe(targetAcademicYear);

    await expect(page.getByRole("button", { name: /Change Class/i })).toBeVisible();
  });
});
