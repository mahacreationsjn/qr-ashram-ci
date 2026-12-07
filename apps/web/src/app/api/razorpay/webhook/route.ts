import { createClient } from "@supabase/supabase-js";
import { recordMonitoringError } from "@/lib/error-monitoring";
import { enforceRateLimit, getClientAddress } from "@/lib/request-rate-limit";
import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";

type AlertRpcResult = {
  alert_id: string | null;
  created: boolean;
};

async function sendAlertEmail(subject: string, text: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.ALERT_EMAIL_TO;
  const from = process.env.ALERT_EMAIL_FROM ?? "alerts@qr-ashram.local";
  if (!apiKey || !to) return;

  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text,
    }),
  });
}

async function createSystemAlert(
  supabase: any,
  input: {
    alertType: string;
    severity: "critical" | "high" | "medium" | "low";
    source: "webhook" | "reconciliation" | "governance" | "integrity";
    entityType: string;
    entityId: string | null;
    schoolId: string | null;
    message: string;
    metadata?: Record<string, unknown>;
  }
): Promise<AlertRpcResult | null> {
  const { data, error } = await supabase.rpc("create_system_alert_if_absent", {
    p_alert_type: input.alertType,
    p_severity: input.severity,
    p_source: input.source,
    p_entity_type: input.entityType,
    p_entity_id: input.entityId,
    p_school_id: input.schoolId,
    p_message: input.message,
    p_metadata: input.metadata ?? {},
  });

  if (error) return null;
  const rows = data as unknown;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows[0] as AlertRpcResult;
}

/**
 * Razorpay webhook endpoint.
 *
 * Governance guarantees (per forensic audit §6-§7):
 *  1. HMAC-SHA256 signature verification (timing-safe)
 *  2. Event persisted to billing_events BEFORE processing
 *  3. Idempotent — duplicate razorpay_event_id is safely skipped
 *  4. Failure recovery — processing_status tracks outcome
 *
 * SECURITY: Never trust frontend payment success. Only trust webhook
 * with verified Razorpay signature.
 */
export async function POST(request: Request) {
  const rateLimit = await enforceRateLimit({
    scope: "api.razorpay.webhook",
    identifier: getClientAddress(request.headers),
    windowSeconds: 60,
    maxRequests: 120,
    sourceService: "api.razorpay.webhook",
    metadata: { route: "/api/razorpay/webhook" },
  });

  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: "Too many webhook requests",
        retry_after_seconds: rateLimit.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      }
    );
  }

  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    await recordMonitoringError({
      category: "payment_error",
      sourceService: "api.razorpay.webhook",
      message: "Webhook secret not configured",
      statusCode: 503,
    });
    return NextResponse.json(
      { error: "Webhook secret not configured" },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature");

  if (!signature) {
    await recordMonitoringError({
      category: "auth_failure",
      sourceService: "api.razorpay.webhook",
      message: "Missing webhook signature",
      statusCode: 400,
    });
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  // Verify Razorpay webhook signature (timing-safe comparison)
  const expectedSignature = createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");

  const sigBuffer = Buffer.from(signature, "hex");
  const expectedBuffer = Buffer.from(expectedSignature, "hex");
  if (
    sigBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(sigBuffer, expectedBuffer)
  ) {
    await recordMonitoringError({
      category: "auth_failure",
      sourceService: "api.razorpay.webhook",
      message: "Invalid webhook signature",
      statusCode: 401,
    });
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  // ── Parse event ──
  const event = JSON.parse(rawBody);
  const eventType: string = event.event ?? "unknown";

  // ── Supabase service client (bypasses RLS — webhook has no user session) ──
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    await recordMonitoringError({
      category: "api_500",
      sourceService: "api.razorpay.webhook",
      message: "Database not configured",
      statusCode: 503,
    });
    return NextResponse.json(
      { error: "Database not configured" },
      { status: 503 }
    );
  }
  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // ── Persist event BEFORE processing (reconciliation + failure recovery) ──
  const payment = event.payload?.payment?.entity;
  const razorpayOrderId: string | undefined = payment?.order_id;
  const razorpayPaymentId: string | undefined = payment?.id;

  const { data: billingEvent, error: insertErr } = await supabase
    .from("billing_events")
    .insert({
      event_source: "razorpay_webhook",
      event_type: event.event ?? "unknown",
      razorpay_event_id: razorpayPaymentId ?? null,
      razorpay_payment_id: razorpayPaymentId ?? null,
      razorpay_order_id: razorpayOrderId ?? null,
      payload: event,
    })
    .select("id")
    .single();

  // Duplicate event (unique constraint on razorpay_event_id) → already processed
  if (insertErr?.code === "23505") {
    return NextResponse.json({ status: "duplicate_skipped" });
  }

  const eventId = billingEvent?.id;

  // Helper: mark billing event outcome
  async function markEvent(
    status: "processed" | "failed" | "skipped",
    errorMessage?: string
  ) {
    if (!eventId) return;
    await supabase
      .from("billing_events")
      .update({
        processing_status: status,
        processed_at: new Date().toISOString(),
        error_message: errorMessage ?? null,
      })
      .eq("id", eventId);
  }

  async function createWebhookFailureAlert(
    message: string,
    metadata: Record<string, unknown>,
    schoolId: string | null
  ) {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count } = await supabase
      .from("billing_events")
      .select("id", { count: "exact", head: true })
      .eq("event_source", "razorpay_webhook")
      .eq("event_type", eventType)
      .eq("processing_status", "failed")
      .gte("created_at", tenMinutesAgo);

    const repeatedFailures = (count ?? 0) > 3;
    const alert = await createSystemAlert(supabase, {
      alertType: repeatedFailures ? "webhook_repeated_failures" : "webhook_processing_failed",
      severity: repeatedFailures ? "high" : "medium",
      source: "webhook",
      entityType: "payment",
      entityId: razorpayOrderId ?? razorpayPaymentId ?? eventId ?? null,
      schoolId,
      message,
      metadata: {
        event_type: eventType,
        failure_count_10m: count ?? 0,
        ...metadata,
      },
    });

    // High severity is captured in system_alerts; batched delivery is handled separately.
  }

  // ── Only process payment.captured ──
  if (event.event !== "payment.captured") {
    await markEvent("skipped");
    return NextResponse.json({ status: "ignored" });
  }

  if (!payment || !razorpayOrderId || !razorpayPaymentId) {
    await recordMonitoringError({
      category: "payment_error",
      sourceService: "api.razorpay.webhook",
      message: "Webhook payload missing payment entity",
      statusCode: 400,
      metadata: { eventType },
    });
    await markEvent("failed", "Invalid payload — missing payment entity");
    await createWebhookFailureAlert("Webhook payload missing required payment fields", {
      reason: "invalid_payload",
    }, null);
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  // ── Find the pending payment by order_id ──
  const { data: paymentRecord, error: payErr } = await supabase
    .from("payments")
    .select("id, subscription_id, school_id, status")
    .eq("razorpay_order_id", razorpayOrderId)
    .single();

  if (payErr || !paymentRecord) {
    await recordMonitoringError({
      category: "payment_error",
      sourceService: "api.razorpay.webhook",
      message: "Payment record not found for webhook order",
      statusCode: 404,
      metadata: { razorpayOrderId, eventType },
    });
    await markEvent("failed", "Payment record not found for order");
    await createWebhookFailureAlert("Payment record not found for webhook order", {
      reason: "payment_record_not_found",
      razorpay_order_id: razorpayOrderId,
    }, null);
    return NextResponse.json(
      { error: "Payment record not found" },
      { status: 404 }
    );
  }

  // Already processed (idempotent — safe to return 200)
  if (paymentRecord.status === "success") {
    try {
      const { data: invoiceData, error: invoiceErr } = await supabase.rpc("generate_invoice_for_payment", {
        p_payment_id: paymentRecord.id,
        p_billing_event_id: eventId ?? null,
      });
      if (invoiceErr) {
        throw invoiceErr;
      }
      const invoiceResult = invoiceData as { error?: string } | null;
      if (invoiceResult?.error) {
        throw new Error(invoiceResult.error);
      }

      await markEvent("processed", "Payment already marked success; invoice ensured");
      return NextResponse.json({ status: "already_processed" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to ensure invoice";
      await recordMonitoringError({
        category: "payment_error",
        sourceService: "api.razorpay.webhook",
        message: msg,
        statusCode: 500,
        tenantId: paymentRecord.school_id,
        metadata: { phase: "ensure_invoice", razorpayOrderId, razorpayPaymentId },
      });
      await markEvent("failed", msg);
      await createWebhookFailureAlert("Webhook invoice ensure failed", {
        reason: msg,
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: razorpayPaymentId,
      }, paymentRecord.school_id);
      return NextResponse.json({ error: "Processing failed" }, { status: 500 });
    }
  }

  // Update billing_event with the resolved school
  if (eventId) {
    await supabase
      .from("billing_events")
      .update({ school_id: paymentRecord.school_id })
      .eq("id", eventId);
  }

  // ── Process payment ──
  try {
    const now = new Date().toISOString().split("T")[0]; // YYYY-MM-DD
    const renewalDate = new Date();
    renewalDate.setFullYear(renewalDate.getFullYear() + 1);
    const renewal = renewalDate.toISOString().split("T")[0];

    // Update payment status
    const { error: payUpdateErr } = await supabase
      .from("payments")
      .update({
        razorpay_payment_id: razorpayPaymentId,
        status: "success",
        payment_method: payment.method ?? null,
      })
      .eq("id", paymentRecord.id);

    if (payUpdateErr) throw payUpdateErr;

    // Activate subscription
    const { error: subErr } = await supabase
      .from("subscriptions")
      .update({
        status: "active",
        start_date: now,
        renewal_date: renewal,
        updated_at: new Date().toISOString(),
      })
      .eq("id", paymentRecord.subscription_id);

    if (subErr) throw subErr;

    // Update school subscription_status
    const { error: schoolErr } = await supabase
      .from("schools")
      .update({
        subscription_status: "active",
        updated_at: new Date().toISOString(),
      })
      .eq("id", paymentRecord.school_id);

    if (schoolErr) throw schoolErr;

    // Generate GST-ready invoice (idempotent via DB unique index on payment_id).
    // Treat function-level errors (JSON payload) as processing failures so retries can recover.
    const { data: invoiceData, error: invoiceErr } = await supabase.rpc("generate_invoice_for_payment", {
      p_payment_id: paymentRecord.id,
      p_billing_event_id: eventId ?? null,
    });
    if (invoiceErr) {
      throw invoiceErr;
    }
    const invoiceResult = invoiceData as { error?: string } | null;
    if (invoiceResult?.error) {
      throw new Error(invoiceResult.error);
    }

    await markEvent("processed");

    return NextResponse.json({ status: "ok" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown processing error";
    await recordMonitoringError({
      category: "payment_error",
      sourceService: "api.razorpay.webhook",
      message: msg,
      statusCode: 500,
      tenantId: paymentRecord.school_id,
      metadata: { phase: "process_payment", razorpayOrderId, razorpayPaymentId },
    });
    await markEvent("failed", msg);
    await createWebhookFailureAlert("Webhook processing failed", {
      reason: msg,
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
    }, paymentRecord.school_id);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
