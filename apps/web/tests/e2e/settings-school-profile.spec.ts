import { expect, test, type Page } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import sharp from "sharp";

const url = process.env.SUPABASE_TEST_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const password = process.env.TEST_PASSWORD;
const adminEmail = process.env.ADMIN_EMAIL;
const teacherEmail = process.env.TEACHER_EMAIL;
const ledgerId = process.env.M8_E2E_LEDGER_ID;

test.describe.configure({ mode: "default" });

test.skip(!url || !anonKey || !password || !adminEmail || !teacherEmail || !ledgerId,
  "Requires the local Supabase stack with a test school, seeded ledger and admin/teacher accounts.");

function assertLocal(value: string) {
  expect(["127.0.0.1", "localhost"]).toContain(new URL(value).hostname);
}

// The local GoTrue service is HTTP-only. Use its real session with the
// normal Supabase SSR cookie format before exercising the dashboard.
async function login(page: Page, origin: string, email: string) {
  assertLocal(origin);
  assertLocal(url!);
  const browserCookies: { name: string; value: string; url: string }[] = [];
  const supabase = createServerClient(url!, anonKey!, {
    cookies: {
      getAll: () => [],
      setAll: (values) => {
        browserCookies.push(...values.map(({ name, value }) => ({ name, value, url: origin })));
      },
    },
  });
  const { data: { user }, error } = await supabase.auth.signInWithPassword({ email, password: password! });
  expect(error).toBeNull();
  expect(user).toBeTruthy();
  await page.context().addCookies(browserCookies);
  return { supabase, user: user! };
}

test("school admin changes the profile and sees who changed what", async ({ page, baseURL }, testInfo) => {
  const { supabase, user } = await login(page, baseURL!, adminEmail!);
  const { data: school } = await supabase.from("schools").select("is_test")
    .eq("id", user!.app_metadata.tenant_id).single();
  expect(school?.is_test).toBe(true);

  await page.goto("/dashboard/settings");
  await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("school-settings.png") });
  const name = page.getByLabel("Legal name");
  const oldName = await name.inputValue();
  const newName = `Settings E2E ${Date.now()}`;

  await name.fill(newName);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("School profile saved.")).toBeVisible();
  const entry = page.getByRole("region", { name: "Change history" })
    .getByRole("listitem").filter({ hasText: `${oldName} → ${newName}` }).first();
  await expect(entry).toContainText("Legal name");
  await expect(entry.locator("time")).toHaveAttribute("datetime", /\d{4}-\d{2}-\d{2}/);

  const { data: audit, error: auditError } = await supabase.from("audit_log")
    .select("user_id, metadata, created_at").eq("action", "school.profile.changed")
    .contains("metadata", { field: "name", new: newName }).single();
  expect(auditError).toBeNull();
  expect(audit?.user_id).toBe(user?.id);
  expect(audit?.metadata).toMatchObject({ field: "name", old: oldName, new: newName });

  await page.reload();
  await expect(name).toHaveValue(newName);
  await name.fill(oldName);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("School profile saved.")).toBeVisible();
});

test("private signature and seal render together on an issued receipt", async ({ page, baseURL }, testInfo) => {
  const { supabase, user } = await login(page, baseURL!, adminEmail!);
  const tenantId = user!.app_metadata.tenant_id;
  const { data: school } = await supabase.from("schools").select("is_test").eq("id", tenantId).single();
  expect(school?.is_test).toBe(true);
  const { data: profile } = await supabase.from("profiles").select("id").eq("user_id", user!.id).single();
  expect(profile?.id).toBeTruthy();
  await page.goto("/dashboard/settings");
  const colors = [{ r: 203, g: 27, b: 38 }, { r: 16, g: 104, b: 180 }];
  async function uploadMark(kind: "signature" | "seal", color: (typeof colors)[number]) {
    const buffer = await sharp({ create: { width: 80, height: 70, channels: 3, background: color } }).png().toBuffer();
    await page.getByLabel(`${kind} image`, { exact: false }).setInputFiles({
      name: `${kind}.png`, mimeType: "image/png", buffer,
    });
    await page.getByRole("button", { name: `Upload ${kind}` }).click();
    await expect(page.getByText(new RegExp(`${kind} image saved`, "i"))).toBeVisible();
  }
  await uploadMark("signature", colors[0]);
  await uploadMark("seal", colors[1]);

  const { data: payment, error: paymentError } = await supabase.rpc("record_fee_payment", {
    p_tenant_id: tenantId,
    p_ledger_id: ledgerId,
    p_amount: 1,
    p_payment_method: "cash",
    p_transaction_ref: "",
    p_received_by: profile!.id,
    p_idempotency_key: `m8-1-playwright-${crypto.randomUUID()}`,
  });
  expect(paymentError).toBeNull();
  expect(payment).toMatchObject({ success: true });

  const { data: paths } = await supabase.from("schools").select("signature_image_path, seal_image_path")
    .eq("id", tenantId).single();
  expect(paths?.signature_image_path).toBeTruthy();
  expect(paths?.seal_image_path).toBeTruthy();
  for (const path of [paths!.signature_image_path, paths!.seal_image_path]) {
    const { error: downloadError } = await supabase.storage.from("school-document-marks").download(path);
    expect(downloadError).toBeTruthy();
    const response = await page.request.get(`/api/storage/school-document-marks/${path}`);
    expect(response.ok()).toBe(false);
  }

  await page.reload();
  await uploadMark("signature", { r: 0, g: 110, b: 62 });

  await page.goto(`/dashboard/fees/${ledgerId}`);
  await page.locator(`a[href="/receipts/${payment.transaction_id}"]`).click();
  await expect(page.getByRole("heading", { name: `Fee receipt ${payment.receipt_number}` })).toBeVisible();
  const marks = page.getByRole("img", { name: `Signature and Seal for receipt ${payment.receipt_number}` });
  await expect(marks).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("numbered-receipt.png") });
  const source = await marks.getAttribute("src");
  expect(source).toMatch(/^data:image\/png;base64,/);
  const { data: pixels, info } = await sharp(Buffer.from(source!.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
  for (const { r, g, b } of colors) {
    expect(pixels.some((value, i) => i % info.channels === 0 && value === r && pixels[i + 1] === g && pixels[i + 2] === b)).toBe(true);
  }
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Print receipt" })).toBeHidden();
  await expect(marks).toBeVisible();

  await page.goto("/receipts/1d46e99f-028c-424e-ab90-e32680c121c9");
  await expect(page.getByText(/page could not be found/i)).toBeVisible();
  await expect(page.getByRole("img", { name: /signature|seal/i })).toHaveCount(0);
});

test("teacher cannot open school settings or upload document marks through the UI", async ({ page, baseURL }) => {
  await login(page, baseURL!, teacherEmail!);
  await page.goto("/dashboard/settings");
  await expect(page.getByText(/access denied|page could not be found/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: "School profile" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload signature" })).toHaveCount(0);
});
