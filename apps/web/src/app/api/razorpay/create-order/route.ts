import { createClient } from "@/lib/supabase/server";
import { recordMonitoringError } from "@/lib/error-monitoring";
import { enforceRateLimit } from "@/lib/request-rate-limit";
import { checkAccess, safeError } from "@/lib/rbac";
import { actionLogger } from "@/lib/logger";
import { NextResponse } from "next/server";
import { z } from "zod/v4";

const orderSchema = z.object({
  subscription_id: z.string().uuid(),
});

export async function POST(request: Request) {
  const access = await checkAccess("school_admin");
  if ("error" in access) {
    return NextResponse.json({ error: access.error }, { status: 403 });
  }

  const { ctx } = access;
  const rateLimit = await enforceRateLimit({
    scope: "api.razorpay.create-order",
    identifier: `${ctx.tenantId}:${ctx.userId}`,
    windowSeconds: 600,
    maxRequests: 5,
    sourceService: "api.razorpay.create-order",
    tenantId: ctx.tenantId,
    metadata: { route: "/api/razorpay/create-order" },
  });

  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: "Too many payment order attempts. Please wait before retrying.",
        retry_after_seconds: rateLimit.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      }
    );
  }

  const supabase = await createClient();
  const log = actionLogger({ action: "createRazorpayOrder", tenantId: ctx.tenantId, userId: ctx.userId });

  const body = await request.json();
  const parsed = orderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Fetch subscription — verify it belongs to user's school
  const { data: subscription, error: subErr } = await supabase
    .from("subscriptions")
    .select("id, school_id, annual_amount, status")
    .eq("id", parsed.data.subscription_id)
    .eq("school_id", ctx.tenantId)
    .single();

  if (subErr || !subscription) {
    return NextResponse.json({ error: "Subscription not found" }, { status: 404 });
  }

  if (subscription.status === "active") {
    return NextResponse.json({ error: "Subscription is already active" }, { status: 400 });
  }
  if (subscription.status !== "pending") {
    return NextResponse.json({ error: "Subscription is not awaiting payment" }, { status: 400 });
  }

  // Add setup fee for first payment
  const setupFee = 299900; // ₹2,999 in paise
  const subscriptionAmount = Math.round(subscription.annual_amount * 100); // convert to paise
  const totalAmount = subscriptionAmount + setupFee;

  // Create Razorpay order
  const razorpayKeyId = process.env.RAZORPAY_KEY_ID;
  const razorpaySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!razorpayKeyId || !razorpaySecret) {
    await recordMonitoringError({
      category: "payment_error",
      sourceService: "api.razorpay.create-order",
      message: "Payment gateway not configured",
      statusCode: 503,
      tenantId: ctx.tenantId,
    });
    return NextResponse.json(
      { error: "Payment gateway not configured" },
      { status: 503 }
    );
  }

  // M1-1d: at most one pending payment per subscription (unique index). An earlier,
  // abandoned checkout is reused, but only when its amount is still the amount due.
  const { data: existingPayment, error: existingError } = await supabase
    .from("payments")
    .select("id, razorpay_order_id, amount, currency")
    .eq("subscription_id", subscription.id)
    .eq("school_id", subscription.school_id)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingError) {
    return NextResponse.json(
      { error: safeError("Failed to check pending payment order", existingError) },
      { status: 500 }
    );
  }

  if (existingPayment) {
    const reusedAmount = Math.round(Number(existingPayment.amount) * 100);
    if (!existingPayment.razorpay_order_id || reusedAmount !== totalAmount || existingPayment.currency !== "INR") {
      await recordMonitoringError({
        category: "payment_error",
        sourceService: "api.razorpay.create-order",
        message: "Pending payment order does not match the amount due",
        statusCode: 409,
        tenantId: ctx.tenantId,
        metadata: { subscriptionId: subscription.id, paymentId: existingPayment.id, pendingAmount: reusedAmount, amountDue: totalAmount },
      });
      return NextResponse.json(
        { error: "A payment for a different amount is already pending for this subscription. Please contact support." },
        { status: 409 }
      );
    }
    log.info({ subscriptionId: subscription.id, paymentId: existingPayment.id }, "reusing pending payment order");
    return NextResponse.json({
      order_id: existingPayment.razorpay_order_id,
      amount: reusedAmount,
      currency: existingPayment.currency,
      key_id: razorpayKeyId,
    });
  }

  const credentials = Buffer.from(`${razorpayKeyId}:${razorpaySecret}`).toString("base64");

  const orderRes = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${credentials}`,
    },
    body: JSON.stringify({
      amount: totalAmount,
      currency: "INR",
      receipt: `sub_${subscription.id.slice(0, 8)}`,
      notes: {
        subscription_id: subscription.id,
        school_id: subscription.school_id,
      },
    }),
  });

  if (!orderRes.ok) {
    await recordMonitoringError({
      category: "payment_error",
      sourceService: "api.razorpay.create-order",
      message: "Failed to create payment order",
      statusCode: 502,
      tenantId: ctx.tenantId,
      metadata: { subscriptionId: subscription.id },
    });
    return NextResponse.json(
      { error: "Failed to create payment order" },
      { status: 502 }
    );
  }

  const order = await orderRes.json();

  // Record the pending payment. M1-1c/M1-1d: only through record_payment_order(),
  // which re-checks the caller (active school admin of this school) in the
  // database, always writes status 'pending', takes the amount from the
  // subscription and writes the row only when it equals this order's amount.
  const { data: recordResult, error: paymentError } = await supabase.rpc("record_payment_order", {
    p_subscription_id: subscription.id,
    p_razorpay_order_id: order.id,
    p_expected_amount_paise: totalAmount,
  });
  const recorded = recordResult as {
    success?: boolean;
    error?: string;
    code?: string;
    payment_id?: string;
    amount_paise?: number;
  } | null;
  const payment = recorded?.success && recorded.payment_id ? { id: recorded.payment_id } : null;

  if (!payment && (recorded?.code === "amount_mismatch" || recorded?.code === "pending_exists")) {
    // Nothing was written. The order just created at the gateway is never returned,
    // so it cannot be paid.
    await recordMonitoringError({
      category: "payment_error",
      sourceService: "api.razorpay.create-order",
      message: recorded.code === "amount_mismatch"
        ? "Payment order amount does not match the amount due"
        : "A payment order is already pending for this subscription",
      statusCode: 409,
      tenantId: ctx.tenantId,
      metadata: { subscriptionId: subscription.id, orderAmount: totalAmount, amountDue: recorded.amount_paise ?? null },
    });
    return NextResponse.json(
      {
        error: recorded.code === "amount_mismatch"
          ? "The payment amount changed. Please refresh the page and try again."
          : "A payment is already in progress for this subscription. Please refresh the page and try again.",
      },
      { status: 409 }
    );
  }

  if (paymentError || !payment) {
    await recordMonitoringError({
      category: "api_500",
      sourceService: "api.razorpay.create-order",
      message: "Failed to record payment order",
      statusCode: 500,
      tenantId: ctx.tenantId,
      metadata: { subscriptionId: subscription.id, paymentError: paymentError?.message ?? recorded?.error ?? null },
    });
    return NextResponse.json(
      { error: safeError("Failed to record payment order", paymentError ?? { message: recorded?.error ?? "No rows matched" }) },
      { status: 500 }
    );
  }

  log.info({ subscriptionId: subscription.id, paymentId: payment.id, orderId: order.id }, "payment order created");

  return NextResponse.json({
    order_id: order.id,
    amount: totalAmount,
    currency: "INR",
    key_id: razorpayKeyId,
  });
}
