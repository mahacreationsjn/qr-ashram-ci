// E2E Tests — Complete user workflow verification
// Run with: npm run test:e2e
// Requires: dev server running at E2E_BASE_URL

import { test, expect } from "@playwright/test";

// ─── Public Pages ───

test.describe("Public pages", () => {
  test("landing page keeps public entry contract and key sections", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/QR-Ashram/i);

    await expect(
      page.getByRole("heading", {
        name: /Governance-grade school operations without the bloat of a legacy ERP/i,
      }),
    ).toBeVisible();

    await expect(page.getByRole("link", { name: /^Sign In$/ }).first()).toHaveAttribute(
      "href",
      "/login",
    );

    await expect(page.locator("form[action='/auth/demo'] button", { hasText: "Try Demo" }).first()).toBeVisible();

    await expect(
      page.getByRole("heading", {
        name: /Why schools outgrow legacy ERP stacks/i,
      }),
    ).toBeVisible();

    await expect(
      page.getByRole("heading", {
        name: /Platform spine, governed plugins/i,
      }),
    ).toBeVisible();

    await expect(
      page.getByRole("heading", {
        name: /Core modules for daily operations/i,
      }),
    ).toBeVisible();
  });

  test("login page loads", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator("form[action='/auth/login']")).toBeVisible();
  });

  test("unauthenticated user is redirected to login", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
});
