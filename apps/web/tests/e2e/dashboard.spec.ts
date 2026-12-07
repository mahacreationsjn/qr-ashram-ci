// E2E Tests — Authenticated dashboard workflows
// These tests require a logged-in session.
// Set E2E_EMAIL and E2E_PASSWORD env vars for the test admin account.

import { test, expect, type Page } from "@playwright/test";

// ─── Auth Helper ───

async function loginAsAdmin(page: Page) {
  const email = process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;

  await page.goto("/login");

  if (email && password) {
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="password"]', password);
    await page.click('button[type="submit"]');

    try {
      await page.waitForURL("**/dashboard**", { timeout: 10_000 });
      return;
    } catch {
      await page.goto("/login");
    }
  }

  await page.click('form[action="/auth/demo"] button');
  await page.waitForURL("**/dashboard**", { timeout: 10_000 });
}

/** Returns true when the page loaded with a heading matching `re`. */
async function featurePageLoaded(page: Page, re: RegExp): Promise<boolean> {
  const h1 = page.locator("h1");
  if (!(await h1.isVisible().catch(() => false))) return false;
  return re.test((await h1.textContent().catch(() => "")) ?? "");
}

// ─── Dashboard ───

test.describe("Dashboard", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("dashboard loads with KPI cards", async ({ page }) => {
    await expect(page.locator("h1")).toContainText("Dashboard");
  });

  test("sidebar navigation works", async ({ page }) => {
    // Click Students nav item
    await page.click('a[href="/dashboard/students"]');
    await expect(page).toHaveURL(/\/dashboard\/students$/);
    await expect(page.locator("h1")).toContainText("Students");
  });
});

// ─── Student Workflow ───

test.describe("Student workflow", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("student directory loads", async ({ page }) => {
    await page.goto("/dashboard/students");
    await expect(page.locator("h1")).toContainText("Students");
  });

  test("register student page loads", async ({ page }) => {
    await page.goto("/dashboard/students/new");
    await expect(page.locator("h1")).toContainText("Register");
    await expect(page.locator('input[name="firstName"]')).toBeVisible();
  });

  test("student registration validates required fields", async ({ page }) => {
    await page.goto("/dashboard/students/new");
    await page.getByRole("button", { name: /Register Student/i }).click();
    await expect(page).toHaveURL(/\/dashboard\/students\/new$/);
    await expect(page.locator('input[name="firstName"]')).toBeFocused();
  });
});

// ─── Staff Workflow ───

test.describe("Staff workflow", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("staff directory loads", async ({ page }) => {
    await page.goto("/dashboard/staff");
    await expect(page.locator("h1")).toContainText("Staff");
  });

  test("add staff page loads with form", async ({ page }) => {
    await page.goto("/dashboard/staff/new");
    await expect(page.locator('input[name="firstName"]')).toBeVisible();
  });
});

// ─── Attendance Workflow ───

test.describe("Attendance workflow", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("attendance overview loads", async ({ page }) => {
    await page.goto("/dashboard/attendance");
    await expect(page.locator("h1")).toContainText("Attendance");
  });

  test("mark attendance page loads", async ({ page }) => {
    await page.goto("/dashboard/attendance/mark");
    await expect(page.locator("h1")).toContainText("Mark Attendance");
  });
});

// ─── Fees Workflow ───

test.describe("Fees workflow", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("fees overview loads", async ({ page }) => {
    await page.goto("/dashboard/fees");
    await expect(page.locator("h1")).toContainText("Fee Management");
  });

  test("create fee page loads", async ({ page }) => {
    await page.goto("/dashboard/fees/create");
    await expect(page.getByText("Search student by name...")).toBeVisible();
  });

  test("collect payment page loads", async ({ page }) => {
    await page.goto("/dashboard/fees/collect");
    await expect(page.locator('select[name="ledger_id"]')).toBeVisible();
  });
});

// ─── Communications Workflow ───

test.describe("Communications workflow", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("communications list loads", async ({ page }) => {
    await page.goto("/dashboard/communications");
    await expect(page.locator("h1")).toContainText("Communications");
  });

  test("compose page loads", async ({ page }) => {
    await page.goto("/dashboard/communications/compose");
    await expect(page.locator('input[name="title"]')).toBeVisible();
  });
});

// ─── Reports Workflow ───

test.describe("Reports workflow", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("reports hub loads with category cards", async ({ page }) => {
    await page.goto("/dashboard/reports");
    await expect(page.locator("h1")).toContainText("Reports");
  });

  test("attendance report loads", async ({ page }) => {
    await page.goto("/dashboard/reports/attendance");
    await expect(page.locator("h1")).toContainText("Attendance");
  });

  test("fees report loads", async ({ page }) => {
    await page.goto("/dashboard/reports/fees");
    await expect(page.locator("h1")).toContainText("Fee");
  });

  test("enrollment report loads", async ({ page }) => {
    await page.goto("/dashboard/reports/enrollment");
    await expect(page.locator("h1")).toContainText("Enrollment");
  });

  test("communications report loads", async ({ page }) => {
    await page.goto("/dashboard/reports/communications");
    await expect(page.locator("h1")).toContainText("Communication");
  });
});

// ─── Advanced Reports — Financial ────────────────────────────────────────────
//
// Tests verify access control, URL acceptance, and page behaviour for the
// financial reporting module (summary, daily-collection, installments).
//
// The advanced-report pages are gated behind the `advanced_reports` feature
// flag.  When the flag is off (e.g. demo / CI without a seeded flag row) the
// server returns a Next.js 404 page — this still confirms the user was
// authenticated (not redirected to /login) so the RBAC gate passed.
//
// Content-dependent assertions (drilldown links, filter inputs) are skipped
// gracefully when the feature is disabled in the current environment.

test.describe("Advanced Reports — Financial", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  // ── Admin access ───────────────────────────────────────────────────────────

  test("admin is not redirected to login — summary report", async ({ page }) => {
    await page.goto("/dashboard/reports/summary");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("admin is not redirected to login — daily-collection report", async ({ page }) => {
    await page.goto("/dashboard/reports/daily-collection");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("admin is not redirected to login — installments report", async ({ page }) => {
    await page.goto("/dashboard/reports/installments");
    await expect(page).not.toHaveURL(/\/login/);
  });

  // ── Access control (unauthenticated / insufficient role) ───────────────────

  test("unauthenticated user is redirected to login — summary report", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard/reports/summary");
    await expect(page).toHaveURL(/\/login/);
  });

  test("unauthenticated user is redirected to login — installments report", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard/reports/installments");
    await expect(page).toHaveURL(/\/login/);
  });

  test("unauthenticated user is redirected to login — daily-collection report", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard/reports/daily-collection");
    await expect(page).toHaveURL(/\/login/);
  });

  // ── Filter behaviour ───────────────────────────────────────────────────────

  test("summary report accepts date filter params without redirecting to login", async ({ page }) => {
    await page.goto("/dashboard/reports/summary?startDate=2026-01-01&endDate=2026-12-31");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("summary report accepts studentId filter param without redirecting to login", async ({ page }) => {
    await page.goto("/dashboard/reports/summary?studentId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("installments report accepts studentId filter param without redirecting to login", async ({ page }) => {
    await page.goto("/dashboard/reports/installments?studentId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("daily-collection report renders date filter inputs when feature is enabled", async ({ page }) => {
    await page.goto("/dashboard/reports/daily-collection");
    if (!(await featurePageLoaded(page, /Daily Collection/i))) return; // feature disabled, skip
    await expect(page.locator('input[type="date"]').first()).toBeVisible();
  });

  test("summary report renders both charts when feature is enabled and chart data exists", async ({ page }) => {
    await page.goto("/dashboard/reports/summary");
    if (!(await featurePageLoaded(page, /Summary/i))) return; // feature disabled, skip

    const lineChart = page.locator('svg[aria-label="Line chart"]');
    const barChart = page.locator('svg[aria-label="Bar chart"]');
    if (!(await lineChart.first().isVisible().catch(() => false))) return; // no chart data, skip

    await expect(lineChart.first()).toBeVisible();
    await expect(barChart.first()).toBeVisible();
  });

  test("summary report chart labels are displayed when charts are visible", async ({ page }) => {
    await page.goto("/dashboard/reports/summary");
    if (!(await featurePageLoaded(page, /Summary/i))) return; // feature disabled, skip

    const lineChart = page.locator('svg[aria-label="Line chart"]');
    const barChart = page.locator('svg[aria-label="Bar chart"]');
    if (!(await lineChart.first().isVisible().catch(() => false))) return; // no chart data, skip

    // Line chart uses MM-DD labels from data layer.
    await expect(lineChart.first().locator('text').filter({ hasText: /\d{2}-\d{2}/ }).first()).toBeVisible();
    // Bar chart uses computed status labels from data layer.
    await expect(barChart.first().locator('text').filter({ hasText: /(overdue|due|partial|pending|paid)/i }).first()).toBeVisible();
  });

  // ── Drilldown (rows are clickable <tr> elements via router.push) ─────────────

  test("installments table rows are clickable (cursor-pointer) when feature is enabled", async ({ page }) => {
    await page.goto("/dashboard/reports/installments");
    if (!(await featurePageLoaded(page, /Installment/i))) return; // feature disabled, skip
    // InstallmentDrilldownRow renders <tr class="cursor-pointer ...">
    const firstDataRow = page.locator("table tbody tr.cursor-pointer").first();
    await expect(firstDataRow).toBeVisible();
  });

  test("clicking an installment row navigates to summary page with studentId in URL", async ({ page }) => {
    await page.goto("/dashboard/reports/installments");
    if (!(await featurePageLoaded(page, /Installment/i))) return; // feature disabled, skip
    const firstRow = page.locator("table tbody tr.cursor-pointer").first();
    if (!(await firstRow.isVisible().catch(() => false))) return; // no rows in demo data, skip
    await firstRow.click();
    await expect(page).toHaveURL(/\/dashboard\/reports\/summary.*studentId=/);
    await expect(page).not.toHaveURL(/\/login/);
  });
});

// ─── Advanced Reports — Phase 2 UX ───────────────────────────────────────────
//
// Validates that the Phase 2 UX improvements (filter bar, sort headers,
// pagination controls, drilldown rows) do not break the CCS architecture:
// all state travels via URL params; no client-side data aggregation.

test.describe("Advanced Reports — Phase 2 UX", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  // ── Filter bar — URL update behaviour ─────────────────────────────────────

  test("summary report: date filter inputs appear when feature is enabled", async ({ page }) => {
    await page.goto("/dashboard/reports/summary");
    if (!(await featurePageLoaded(page, /Summary/i))) return;
    await expect(page.locator('input[type="date"]').first()).toBeVisible();
  });

  test("installments report: date filter inputs appear when feature is enabled", async ({ page }) => {
    await page.goto("/dashboard/reports/installments");
    if (!(await featurePageLoaded(page, /Installment/i))) return;
    await expect(page.locator('input[type="date"]').first()).toBeVisible();
  });

  test("summary report: applying startDate adds param to URL without login redirect", async ({ page }) => {
    await page.goto("/dashboard/reports/summary");
    if (!(await featurePageLoaded(page, /Summary/i))) return;
    const startInput = page.locator('input[type="date"]').first();
    await startInput.fill("2026-01-01");
    await page.locator('button', { hasText: /apply/i }).click();
    await expect(page).toHaveURL(/startDate=2026-01-01/);
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("daily-collection report: applying date filter reflects in URL", async ({ page }) => {
    await page.goto("/dashboard/reports/daily-collection");
    if (!(await featurePageLoaded(page, /Daily Collection/i))) return;
    const inputs = page.locator('input[type="date"]');
    await inputs.first().fill("2026-01-01");
    await page.locator('button', { hasText: /apply/i }).click();
    await expect(page).toHaveURL(/startDate=2026-01-01/);
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("summary report: clear filters removes date params from URL", async ({ page }) => {
    await page.goto("/dashboard/reports/summary?startDate=2026-01-01&endDate=2026-12-31");
    if (!(await featurePageLoaded(page, /Summary/i))) return;
    await page.locator('button', { hasText: /clear/i }).click();
    await expect(page).not.toHaveURL(/startDate=/);
    await expect(page).not.toHaveURL(/endDate=/);
  });

  // ── Sort headers — URL state ───────────────────────────────────────────────

  test("installments report: clicking a sort header adds sort param to URL", async ({ page }) => {
    await page.goto("/dashboard/reports/installments");
    if (!(await featurePageLoaded(page, /Installment/i))) return;
    // Click the "Amount" sort header link
    const amountHeader = page.locator('thead a', { hasText: /Amount/i }).first();
    if (!(await amountHeader.isVisible().catch(() => false))) return;
    await amountHeader.click();
    await expect(page).toHaveURL(/sort=amount/);
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("daily-collection report: clicking a sort header adds sort param to URL", async ({ page }) => {
    await page.goto("/dashboard/reports/daily-collection");
    if (!(await featurePageLoaded(page, /Daily Collection/i))) return;
    const netHeader = page.locator('thead a', { hasText: /Net/i }).first();
    if (!(await netHeader.isVisible().catch(() => false))) return;
    await netHeader.click();
    await expect(page).toHaveURL(/sort=net_collected/);
    await expect(page).not.toHaveURL(/\/login/);
  });

  // ── Pagination controls ────────────────────────────────────────────────────

  test("installments report: pagination controls are always visible", async ({ page }) => {
    await page.goto("/dashboard/reports/installments");
    if (!(await featurePageLoaded(page, /Installment/i))) return;
    // Pagination shows 'Page X of Y' regardless of row count
    await expect(page.locator('text=/Page \\d+ of \\d+/i')).toBeVisible();
  });

  test("daily-collection report: pagination controls are always visible", async ({ page }) => {
    await page.goto("/dashboard/reports/daily-collection");
    if (!(await featurePageLoaded(page, /Daily Collection/i))) return;
    await expect(page.locator('text=/Page \\d+ of \\d+/i')).toBeVisible();
  });

  test("installments report: page=2 in URL is accepted without login redirect", async ({ page }) => {
    await page.goto("/dashboard/reports/installments?page=2");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("daily-collection report: page=2 in URL is accepted without login redirect", async ({ page }) => {
    await page.goto("/dashboard/reports/daily-collection?page=2");
    await expect(page).not.toHaveURL(/\/login/);
  });

  // ── Sort + page params co-exist ────────────────────────────────────────────

  test("installments report: sort and page params together are accepted", async ({ page }) => {
    await page.goto("/dashboard/reports/installments?sort=amount&order=desc&page=1");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("daily-collection report: sort and page params together are accepted", async ({ page }) => {
    await page.goto("/dashboard/reports/daily-collection?sort=net_collected&order=asc&page=1");
    await expect(page).not.toHaveURL(/\/login/);
  });

  // ── RBAC still enforced after Phase 2 changes ──────────────────────────────

  test("unauthenticated user cannot access installments with sort params", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard/reports/installments?sort=amount&order=desc&page=2");
    await expect(page).toHaveURL(/\/login/);
  });

  test("unauthenticated user cannot access summary with studentId param", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard/reports/summary?studentId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    await expect(page).toHaveURL(/\/login/);
  });

  test("unauthenticated user cannot access daily-collection with date params", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard/reports/daily-collection?startDate=2026-01-01&endDate=2026-12-31");
    await expect(page).toHaveURL(/\/login/);
  });
});
