"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext, checkAccess, demoWriteGuard, safeError } from "@/lib/rbac";
import { isDemoMode } from "@/lib/demo";
import { actionLogger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";

export interface BillingData {
  school: {
    name: string;
    student_count: number | null;
    current_plan: string | null;
    subscription_status: string;
  } | null;
  subscription: {
    id: string;
    plan: string;
    student_count: number;
    price_per_student: number;
    annual_amount: number;
    status: string;
    start_date: string | null;
    renewal_date: string | null;
  } | null;
  payments: Array<{
    id: string;
    amount: number;
    status: string;
    created_at: string;
    razorpay_payment_id: string | null;
  }>;
  invoices: Array<{
    id: string;
    invoice_number: string;
    invoice_date: string;
    taxable_amount: number;
    gst_rate: number;
    gst_amount: number;
    total_amount: number;
    status: string;
  }>;
}

export async function getBillingData(): Promise<BillingData> {
  const ctx = await getAuthContext();
  if (!ctx) return { school: null, subscription: null, payments: [], invoices: [] };

  if (await isDemoMode()) {
    return {
      school: {
        name: "Demo School",
        student_count: 420,
        current_plan: "professional",
        subscription_status: "active",
      },
      subscription: {
        id: "demo-sub-1",
        plan: "professional",
        student_count: 420,
        price_per_student: 180,
        annual_amount: 75600,
        status: "active",
        start_date: "2026-04-01",
        renewal_date: "2027-04-01",
      },
      payments: [
        {
          id: "demo-pay-1",
          amount: 75600,
          status: "captured",
          created_at: "2026-04-01T10:00:00Z",
          razorpay_payment_id: "pay_demo_001",
        },
      ],
      invoices: [
        {
          id: "demo-inv-1",
          invoice_number: "INV-2026-0001",
          invoice_date: "2026-04-01",
          taxable_amount: 64068,
          gst_rate: 18,
          gst_amount: 11532,
          total_amount: 75600,
          status: "paid",
        },
      ],
    };
  }

  const supabase = await createClient();

  const [invoiceRes, schoolRes, subRes, payRes, studentCountRes] = await Promise.all([
    supabase
      .from("invoices")
      .select("id, invoice_number, invoice_date, taxable_amount, gst_rate, gst_amount, total_amount, status")
      .eq("school_id", ctx.tenantId)
      .order("invoice_date", { ascending: false })
      .limit(10),
    supabase
      .from("schools")
      .select("name, student_count, current_plan, subscription_status")
      .eq("id", ctx.tenantId)
      .single(),
    supabase
      .from("subscriptions")
      .select("id, plan, student_count, price_per_student, annual_amount, status, start_date, renewal_date")
      .eq("school_id", ctx.tenantId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("payments")
      .select("id, amount, status, created_at, razorpay_payment_id")
      .eq("school_id", ctx.tenantId)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", ctx.tenantId)
      .eq("role", "student")
      .is("deleted_at", null),
  ]);

  const currentStudentCount = typeof studentCountRes.count === "number" ? studentCountRes.count : undefined;

  const subscription = subRes.data
    ? {
      ...subRes.data,
      student_count:
        subRes.data.status === "pending"
          ? (currentStudentCount ?? subRes.data.student_count)
          : subRes.data.student_count,
      annual_amount:
        subRes.data.status === "pending"
          ? (currentStudentCount ?? subRes.data.student_count) * Number(subRes.data.price_per_student)
          : subRes.data.annual_amount,
    }
    : null;

  return {
    school: schoolRes.data
      ? {
        ...schoolRes.data,
        student_count: currentStudentCount ?? schoolRes.data.student_count,
      }
      : null,
    subscription,
    payments: payRes.data ?? [],
    invoices: invoiceRes.data ?? [],
  };
}

export async function createPendingSubscription(): Promise<{
  subscriptionId?: string;
  error?: string;
}> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const supabase = await createClient();
  const log = actionLogger({ action: "createPendingSubscription", tenantId: ctx.tenantId, userId: ctx.userId });

  // Get school info for plan calculation
  const { data: school, error: schoolError } = await supabase
    .from("schools")
    .select("id, current_plan")
    .eq("id", ctx.tenantId)
    .single();

  if (schoolError || !school) {
    return { error: safeError("Failed to load billing school", schoolError ?? { message: "School not found" }) };
  }

  if (school.id !== ctx.tenantId) return { error: "Access denied" };

  const { count: liveStudentCount, error: countError } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", ctx.tenantId)
    .eq("role", "student")
    .is("deleted_at", null);

  if (countError) {
    return { error: safeError("Failed to calculate student count", countError) };
  }

  const studentCount = liveStudentCount ?? 0;
  const plan = school.current_plan ?? "starter";
  const pricePerStudent = 180;

  const { data: rpcResult, error } = await createAdminClient().rpc("create_pending_subscription_atomic", {
    p_school_id: school.id,
    p_plan: plan,
    p_student_count: studentCount,
    p_price_per_student: pricePerStudent,
  });

  if (error) return { error: safeError("Failed to create subscription", error) };

  const result = rpcResult as {
    success?: boolean;
    error?: string;
    subscription_id?: string;
    reused?: boolean;
  } | null;

  if (!result?.success || !result.subscription_id) {
    return { error: result?.error ?? "Failed to create subscription" };
  }

  log.info({ subscriptionId: result.subscription_id, reused: result.reused ?? false }, "pending subscription resolved");
  await recordAudit(ctx, {
    action: result.reused ? "billing.subscription.pending_reused" : "billing.subscription.pending_created",
    entityType: "subscription",
    entityId: result.subscription_id,
    metadata: { plan, studentCount, reused: result.reused ?? false },
  });

  return { subscriptionId: result.subscription_id };
}

// ── Plan change (upgrade / downgrade) ──
// M1-1c: hidden until M7. The old action matched no rows under row-level security,
// its other writes were refused, and it still reported success. Plan changes come
// back in M7 as a checked database function, after the owner sets prices.
const PLAN_CHANGE_UNAVAILABLE = "Plan changes are not available yet.";

export async function updateSubscriptionPlan(_formData: FormData): Promise<{
  error?: string;
  success?: boolean;
}> {
  // The login and role are still checked first (S2: every action verifies the session).
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  return { error: PLAN_CHANGE_UNAVAILABLE };
}
