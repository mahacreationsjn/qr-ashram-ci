// @ts-nocheck
import { createClient } from "@supabase/supabase-js";
import { dispatchEscalatedAlert } from "@/lib/alert-delivery";
import { recordMonitoringError } from "@/lib/error-monitoring";
import { enforceRateLimit, getClientAddress } from "@/lib/request-rate-limit";
import { NextResponse } from "next/server";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const GOVERNANCE_WINDOW_SECONDS = 900;
const GOVERNANCE_MAX_REQUESTS = 12;

type Json = Record<string, unknown>;

type AlertResult = {
  alert_id: string | null;
  created: boolean;
};

type HighAlertRow = {
  id: string;
  severity?: string;
  source?: string;
  alert_type: string;
  entity_type: string;
  entity_id: string | null;
  message: string;
  created_at: string;
};

type GovernanceErrorEntry = {
  step: string;
  message: string;
};

type GovernanceStepState = {
  status: "ok" | "degraded";
  reason?: string;
};

function getRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env: ${name}`);
  return value;
}

function basicAuthHeader(): string {
  const keyId = getRequiredEnv("RAZORPAY_KEY_ID");
  const keySecret = getRequiredEnv("RAZORPAY_KEY_SECRET");
  const token = btoa(`${keyId}:${keySecret}`);
  return `Basic ${token}`;
}

function tryBasicAuthHeader(): string | null {
  try {
    return basicAuthHeader();
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth) return null;
  if (!auth.toLowerCase().startsWith("bearer ")) return "";
  return auth.slice(7).trim();
}

function validateAuth(req: Request): { ok: boolean; status?: number; error?: string } {
  const token = extractBearerToken(req);
  if (token === null) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  const expected = process.env.BILLING_CRON_SECRET;
  if (!expected) {
    return { ok: false, status: 503, error: "Service not configured" };
  }

  if (!token || token !== expected) {
    return { ok: false, status: 403, error: "Forbidden" };
  }

  return { ok: true };
}

async function enforceGovernanceRateLimit(req: Request): Promise<NextResponse | null> {
  const rateLimit = await enforceRateLimit({
    scope: "api.billing-governance",
    identifier: getClientAddress(req.headers),
    windowSeconds: GOVERNANCE_WINDOW_SECONDS,
    maxRequests: GOVERNANCE_MAX_REQUESTS,
    sourceService: "api.billing-governance",
    metadata: { route: "/api/billing-governance" },
  });

  if (rateLimit.allowed) return null;

  return NextResponse.json(
    {
      error: "Too many governance requests",
      retry_after_seconds: rateLimit.retryAfterSeconds,
    },
    {
      status: 429,
      headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
    }
  );
}

async function recordBillingGovernanceApiError(input: {
  category: "api_500" | "auth_failure";
  message: string;
  statusCode?: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await recordMonitoringError({
    category: input.category,
    sourceService: "api.billing-governance",
    message: input.message,
    statusCode: input.statusCode,
    metadata: input.metadata,
  });
}

function getSupabaseAdminClient() {
  const supabaseUrl = getRequiredEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRole = getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(supabaseUrl, serviceRole, {
    auth: { persistSession: false },
  });
}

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

async function sendAlertEmailStrict(subject: string, text: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.ALERT_EMAIL_TO;
  const from = process.env.ALERT_EMAIL_FROM ?? "alerts@qr-ashram.local";

  if (!apiKey || !to) {
    throw new Error("High-severity dispatcher email is not configured");
  }

  const res = await fetch("https://api.resend.com/emails", {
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

  if (!res.ok) {
    const msg = await res.text();
    throw new Error(`High-severity dispatcher email failed (${res.status}): ${msg}`);
  }
}

function formatHighAlertEmail(alerts: HighAlertRow[]): { subject: string; body: string } {
  const details = alerts.map((alert, idx) => {
    const entityId = alert.entity_id ?? "n/a";
    const severity = alert.severity ?? "high";
    const source = alert.source ?? "governance";
    return [
      `${idx + 1}. [${severity.toUpperCase()}] [${alert.alert_type}] (${source}) ${alert.entity_type}: ${entityId}`,
      `   Time: ${alert.created_at}`,
      `   Message: ${alert.message}`,
    ].join("\n");
  });

  return {
    subject: `[QR-Ashram Alert] High Severity Issues Detected (${alerts.length} alerts)`,
    body: [
      `Total Alerts: ${alerts.length}`,
      "Time Window: last 10 minutes",
      "",
      "Details:",
      ...details,
    ].join("\n"),
  };
}

async function runHighSeverityDispatcher(
  supabase: ReturnType<typeof createClient>
): Promise<{ selected: number; sent: number; updated: number; skipped: boolean; reason?: string }> {
  try {
    const { data, error } = await supabase.rpc("fetch_high_alerts_for_dispatch", {
      p_batch_limit: 20,
      p_min_age: "5 minutes",
      p_repeat_cooldown: "4 hours",
    });

    if (error) throw error;

    const alerts = (data ?? []) as HighAlertRow[];
    if (alerts.length === 0) {
      return { selected: 0, sent: 0, updated: 0, skipped: true, reason: "no_eligible_alerts" };
    }

    const { subject, body } = formatHighAlertEmail(alerts);

    // Send only when alerts exist; if it fails, do not update notification state.
    await sendAlertEmailStrict(subject, body);

    const alertIds = alerts.map((a) => a.id);
    const { data: updatedCount, error: markErr } = await supabase.rpc("mark_alerts_dispatched", {
      p_alert_ids: alertIds,
    });
    if (markErr) throw markErr;

    return {
      selected: alerts.length,
      sent: alerts.length,
      updated: Number(updatedCount ?? 0),
      skipped: false,
    };
  } catch (error) {
    console.error("Dispatcher failed", error);
    return { selected: 0, sent: 0, updated: 0, skipped: true, reason: "dispatch_failed" };
  }
}

async function runRenewalReminders(
  supabase: ReturnType<typeof createClient>
): Promise<{ checked: number; sent: number; skipped: number }> {
  const today = new Date().toISOString().slice(0, 10);
  const windowStart = new Date(Date.now() + 25 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const windowEnd = new Date(Date.now() + 35 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const lookback = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();

  const { data: upcoming, error } = await supabase
    .from("subscriptions")
    .select("id, school_id, plan, renewal_date, schools(name)")
    .eq("status", "active")
    .gte("renewal_date", windowStart)
    .lte("renewal_date", windowEnd);

  if (error || !upcoming) return { checked: 0, sent: 0, skipped: 0 };

  let sent = 0;
  let skipped = 0;

  for (const sub of upcoming) {
    const schoolId = sub.school_id as string;

    const { count: alreadySent } = await supabase
      .from("billing_events")
      .select("id", { count: "exact", head: true })
      .eq("school_id", schoolId)
      .eq("event_type", "subscription.renewal_reminder")
      .gte("created_at", lookback);

    if ((alreadySent ?? 0) > 0) {
      skipped += 1;
      continue;
    }

    const { data: emailRow } = await supabase.rpc("get_school_admin_email", {
      p_school_id: schoolId,
    });
    const adminEmail = typeof emailRow === "string" ? emailRow : null;
    const schoolName = ((sub as Record<string, unknown>).schools as Record<string, unknown>)?.name as string ?? "Your School";
    const renewalDate = new Date(sub.renewal_date as string).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

    await supabase.from("billing_events").insert({
      school_id: schoolId,
      event_source: "system_cron",
      event_type: "subscription.renewal_reminder",
      payload: {
        subscription_id: sub.id,
        renewal_date: sub.renewal_date,
        plan: sub.plan,
        reminder_sent_to: adminEmail ?? "unknown",
        as_of_date: today,
      },
      processing_status: "processed",
      processed_at: new Date().toISOString(),
    });

    if (adminEmail) {
      await sendAlertEmail(
        `[QR-Ashram] Your subscription renews on ${renewalDate}`,
        [
          `Dear ${schoolName} Administrator,`,
          "",
          `Your QR-Ashram subscription is due for renewal on ${renewalDate}.`,
          `Plan: ${sub.plan}`,
          "",
          `Review billing: ${process.env.NEXT_PUBLIC_APP_URL ?? "https://ashram.quantum-rishi.com"}/dashboard/billing`,
          "",
          "- QR-Ashram Platform",
        ].join("\n")
      );
    }

    sent += 1;
  }

  return { checked: upcoming.length, sent, skipped };
}

async function runRetryQueue(
  supabase: ReturnType<typeof createClient>
): Promise<{ attempted: number; recovered: number; failed: number; promoted_dlq: number }> {
  const { data: retryable, error } = await supabase.rpc("get_retryable_billing_events", {
    p_limit: 20,
  });

  if (error || !retryable) {
    return { attempted: 0, recovered: 0, failed: 0, promoted_dlq: 0 };
  }

  let recovered = 0;
  let failed = 0;
  let promoted_dlq = 0;

  for (const event of retryable as Array<Record<string, unknown>>) {
    const eventId = event.id as string;
    const eventType = event.event_type as string;
    const retryCount = (event.retry_count as number) + 1;
    const maxRetries = event.max_retries as number;

    if (eventType !== "payment.captured") {
      await supabase
        .from("billing_events")
        .update({ processing_status: "skipped", processed_at: new Date().toISOString() })
        .eq("id", eventId);
      continue;
    }

    const { data: result, error: retryErr } = await supabase.rpc(
      "retry_payment_captured_event",
      { p_billing_event_id: eventId }
    );
    const outcome = result as { error?: string } | null;

    if (!retryErr && !outcome?.error) {
      recovered += 1;
      continue;
    }

    const backoffMinutes = Math.pow(5, Math.min(retryCount, 3));
    const nextRetry = new Date(Date.now() + backoffMinutes * 60 * 1000).toISOString();

    if (retryCount >= maxRetries) {
      await supabase.rpc("mark_billing_event_dead_letter", { p_event_id: eventId });
      await createAlert(supabase, {
        alertType: "billing_event_dead_letter",
        severity: "high",
        source: "governance",
        entityType: "billing_event",
        entityId: eventId,
        schoolId: null,
        message: `Billing event moved to DLQ after ${maxRetries} retries: ${eventType}`,
        metadata: { event_type: eventType, retry_count: retryCount },
      });
      promoted_dlq += 1;
    } else {
      await supabase
        .from("billing_events")
        .update({ next_retry_at: nextRetry })
        .eq("id", eventId);
      failed += 1;
    }
  }

  return { attempted: retryable.length, recovered, failed, promoted_dlq };
}

async function createAlert(
  supabase: ReturnType<typeof createClient>,
  input: {
    alertType: string;
    severity: "critical" | "high" | "medium" | "low";
    source: "governance" | "reconciliation" | "webhook" | "integrity";
    entityType: string;
    entityId: string | null;
    schoolId: string | null;
    message: string;
    metadata?: Record<string, unknown>;
  }
): Promise<AlertResult | null> {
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
  return Array.isArray(data) && data.length > 0 ? (data[0] as AlertResult) : null;
}

async function createMonitoringAlertIfNeeded(
  supabase: ReturnType<typeof createClient>,
  input: {
    alertType: string;
    severity: "critical" | "high";
    message: string;
  }
): Promise<boolean> {
  const dedupThreshold = new Date(Date.now() - 10 * 60 * 1000).toISOString();

  const { data: existing, error: existingErr } = await supabase
    .from("system_alerts")
    .select("id")
    .eq("alert_type", input.alertType)
    .eq("status", "open")
    .gt("created_at", dedupThreshold)
    .limit(1);

  if (existingErr) throw existingErr;
  if ((existing ?? []).length > 0) return false;

  const { error: insertErr } = await supabase.from("system_alerts").insert({
    alert_type: input.alertType,
    severity: input.severity,
    message: input.message,
    source: "governance",
    status: "open",
    created_at: new Date().toISOString(),
    entity_type: "system",
    entity_id: "billing-governance",
    school_id: null,
    metadata: {},
  });

  if (insertErr) {
    // Existing open dedup constraints can also block insert; treat as duplicate.
    if (insertErr.code === "23505") return false;
    throw insertErr;
  }

  return true;
}

function normalizeGovernanceErrors(
  errors: unknown,
  stepStates: Record<string, GovernanceStepState>
): GovernanceErrorEntry[] {
  const normalized = Array.isArray(errors)
    ? errors
      .map((entry) => {
        const step = typeof entry?.step === "string" ? entry.step : null;
        const message = typeof entry?.message === "string" ? entry.message : null;
        if (!step || !message) return null;
        return { step, message };
      })
      .filter(Boolean)
    : [];

  const existingSteps = new Set(normalized.map((entry) => entry.step));

  for (const [step, state] of Object.entries(stepStates)) {
    if (state.status === "ok" || existingSteps.has(step)) continue;
    normalized.push({
      step,
      message: state.reason ?? "step_not_ok",
    });
  }

  return normalized;
}

function buildStepStatesSummary(stepStates: Record<string, GovernanceStepState>) {
  const entries = Object.entries(stepStates);
  const nonOkSteps = entries
    .filter(([, state]) => state.status !== "ok")
    .map(([step, state]) => ({
      step,
      status: state.status,
      reason: state.reason ?? null,
    }));

  return {
    total: entries.length,
    ok: entries.length - nonOkSteps.length,
    degraded: nonOkSteps.length,
    statuses: Object.fromEntries(entries.map(([step, state]) => [step, state.status])),
    nonOkSteps,
  };
}

function getGovernanceRunOk(
  errors: GovernanceErrorEntry[],
  stepStatesSummary: ReturnType<typeof buildStepStatesSummary>
) {
  return errors.length === 0 && stepStatesSummary.degraded === 0;
}

async function recordGovernanceRunObservability(
  supabase: ReturnType<typeof createClient>,
  input: {
    mode: string;
    errors: unknown;
    stepStates: Record<string, GovernanceStepState>;
    emitAlert?: boolean;
  }
): Promise<void> {
  const errors = normalizeGovernanceErrors(input.errors, input.stepStates);
  const stepStatesSummary = buildStepStatesSummary(input.stepStates);
  const ok = getGovernanceRunOk(errors, stepStatesSummary);
  const runTimestamp = new Date().toISOString();

  const { data: insertedRows, error: insertErr } = await supabase
    .from("billing_governance_run_logs")
    .insert({
      run_timestamp: runTimestamp,
      mode: input.mode,
      ok,
      errors,
      step_states_summary: stepStatesSummary,
    })
    .select("id")
    .limit(1);

  if (insertErr) {
    console.error("Failed to record billing governance observability", insertErr);
    return;
  }

  const shouldAlert = !ok || errors.length > 0 || stepStatesSummary.degraded > 0;
  if (!shouldAlert || input.emitAlert === false) return;

  await createAlert(supabase, {
    alertType: "governance_run_degraded",
    severity: "high",
    source: "governance",
    entityType: "governance_run",
    entityId: insertedRows?.[0]?.id ?? null,
    schoolId: null,
    message: `Billing governance scheduler run requires attention (${input.mode})`,
    metadata: {
      run_timestamp: runTimestamp,
      ok,
      errors,
      step_states_summary: stepStatesSummary,
    },
  });

  // Delivery policy: scheduler failure is P1 critical.
  void dispatchEscalatedAlert({
    priority: "P1",
    alertType: "scheduler_failure",
    description: `Billing governance run requires attention (mode: ${input.mode})`,
    metrics: {
      ok: String(ok),
      errors: errors.length,
      degraded_steps: stepStatesSummary.degraded ?? 0,
    },
  });
}

async function getGovernanceRunHistory(): Promise<Json> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from("billing_governance_run_logs")
    .select("id, run_timestamp, mode, ok, errors, step_states_summary")
    .order("run_timestamp", { ascending: false })
    .limit(10);

  if (error) throw error;

  const runs = (data ?? []).map((row) => ({
    id: row.id,
    timestamp: row.run_timestamp,
    mode: row.mode,
    ok: row.ok,
    errors: row.errors,
    stepStatesSummary: row.step_states_summary,
  }));

  return {
    ok: true,
    mode: "history",
    runs,
    summary: {
      totalRuns: runs.length,
      successCount: runs.filter((run) => run.ok).length,
      failureCount: runs.filter((run) => !run.ok).length,
      lastSuccessAt: runs.find((run) => run.ok)?.timestamp ?? null,
      lastFailureAt: runs.find((run) => !run.ok)?.timestamp ?? null,
    },
  };
}

async function executeBillingIntegrityChecks(input?: {
  supabase?: ReturnType<typeof createClient>;
  emitAlerts?: boolean;
}): Promise<Json> {
  const supabase = input?.supabase ?? getSupabaseAdminClient();
  let alertsCreated = 0;

  const [successfulPaymentsResult, invoicesResult, retryableEventsResult, deadLetterResult] = await Promise.all([
    supabase
      .from("payments")
      .select("id")
      .eq("status", "success")
      .not("razorpay_payment_id", "ilike", "test\\_%")
      .not("razorpay_payment_id", "ilike", "%DRILL%")
      .not("razorpay_payment_id", "ilike", "%SYNTHETIC%")
      .not("razorpay_payment_id", "ilike", "pay\\_validation%"),
    supabase.from("invoices").select("payment_id, billing_event_id"),
    supabase
      .from("billing_events")
      .select("id, retry_count, max_retries, processing_status")
      .in("processing_status", ["failed", "retrying"]),
    supabase
      .from("billing_events")
      .select("id", { count: "exact", head: true })
      .eq("processing_status", "dead_letter")
      .not("school_id", "is", null),
  ]);

  if (successfulPaymentsResult.error) throw successfulPaymentsResult.error;
  if (invoicesResult.error) throw invoicesResult.error;
  if (retryableEventsResult.error) throw retryableEventsResult.error;
  if (deadLetterResult.error) throw deadLetterResult.error;

  const successfulPayments = successfulPaymentsResult.data ?? [];
  const invoices = invoicesResult.data ?? [];
  const retryableEvents = retryableEventsResult.data ?? [];

  const invoicedPaymentIds = new Set(
    invoices
      .map((invoice) => invoice.payment_id)
      .filter((paymentId): paymentId is string => typeof paymentId === "string")
  );
  const successfulPaymentsWithoutInvoice = successfulPayments.filter(
    (payment) => !invoicedPaymentIds.has(payment.id)
  ).length;

  const invoiceCountsByEventId = new Map<string, number>();
  for (const invoice of invoices) {
    if (!invoice.billing_event_id || typeof invoice.billing_event_id !== "string") continue;
    invoiceCountsByEventId.set(
      invoice.billing_event_id,
      (invoiceCountsByEventId.get(invoice.billing_event_id) ?? 0) + 1
    );
  }
  const duplicateInvoices = Array.from(invoiceCountsByEventId.values()).filter((count) => count > 1)
    .length;

  const retryableFailedBillingEvents = retryableEvents.filter((event) => {
    const retryCount = typeof event.retry_count === "number" ? event.retry_count : 0;
    const maxRetries = typeof event.max_retries === "number" ? event.max_retries : 0;
    return retryCount < maxRetries;
  }).length;

  const deadLetterEvents = deadLetterResult.count ?? 0;

  const metrics = {
    successfulPaymentsWithoutInvoice: {
      value: successfulPaymentsWithoutInvoice,
      highlighted: successfulPaymentsWithoutInvoice > 0,
      status: successfulPaymentsWithoutInvoice > 0 ? "failed" : "ok",
    },
    duplicateInvoices: {
      value: duplicateInvoices,
      highlighted: duplicateInvoices > 0,
      status: duplicateInvoices > 0 ? "failed" : "ok",
    },
    retryableFailedBillingEvents: {
      value: retryableFailedBillingEvents,
      highlighted: retryableFailedBillingEvents > 0,
      status: retryableFailedBillingEvents > 0 ? "failed" : "ok",
    },
    deadLetterEvents: {
      value: deadLetterEvents,
      highlighted: deadLetterEvents > 0,
      status: deadLetterEvents > 0 ? "failed" : "ok",
    },
  };

  const nonZeroChecks = Object.entries(metrics)
    .filter(([, metric]) => metric.value > 0)
    .map(([name, metric]) => ({ name, value: metric.value }));

  if (input?.emitAlerts !== false) {
    if (successfulPaymentsWithoutInvoice > 0) {
      const created = await createMonitoringAlertIfNeeded(supabase, {
        alertType: "billing_integrity_missing_invoice",
        severity: "high",
        message: `${successfulPaymentsWithoutInvoice} successful payments have no invoice`,
      });
      if (created) alertsCreated += 1;
    }

    if (duplicateInvoices > 0) {
      const created = await createMonitoringAlertIfNeeded(supabase, {
        alertType: "billing_integrity_duplicate_invoices",
        severity: "high",
        message: `${duplicateInvoices} billing events have duplicate invoices`,
      });
      if (created) alertsCreated += 1;
    }

    if (retryableFailedBillingEvents > 0) {
      const created = await createMonitoringAlertIfNeeded(supabase, {
        alertType: "billing_integrity_retryable_failures",
        severity: "high",
        message: `${retryableFailedBillingEvents} billing events are still retryable`,
      });
      if (created) alertsCreated += 1;
    }

    if (deadLetterEvents > 0) {
      const created = await createMonitoringAlertIfNeeded(supabase, {
        alertType: "billing_integrity_dead_letter",
        severity: "high",
        message: `${deadLetterEvents} billing events are in dead-letter state`,
      });
      if (created) alertsCreated += 1;
    }

    // Delivery policy: grouped billing integrity issue is P1 critical.
    if (nonZeroChecks.length > 0) {
      void dispatchEscalatedAlert({
        priority: "P1",
        alertType: "billing_integrity_grouped",
        description: `${nonZeroChecks.length} billing integrity check(s) failed`,
        metrics: Object.fromEntries(nonZeroChecks.map((c) => [c.name, c.value])),
      });
    }
  }

  return {
    ok: nonZeroChecks.length === 0,
    mode: "integrity",
    checkedAt: new Date().toISOString(),
    metrics,
    summary: {
      hasIssues: nonZeroChecks.length > 0,
      successCount: Object.keys(metrics).length - nonZeroChecks.length,
      failureCount: nonZeroChecks.length,
      nonZeroChecks,
    },
    alerts_created: alertsCreated,
  };
}

async function executeMonitoring(): Promise<Json> {
  const supabase = getSupabaseAdminClient();
  const checks: Record<string, "ok" | "failed"> = {
    dispatcher: "ok",
    backlog: "ok",
    dispatch_failure: "ok",
    reconciliation: "ok",
    sla_critical: "ok",
    sla_high: "ok",
    integrity: "ok",
  };

  let alertsCreated = 0;

  // A) Dispatcher Health
  // Reads alert_delivery_state.last_sent_at — the authoritative dispatch heartbeat.
  // system_alerts.last_notified_at is not updated for deduplicated open alerts, making
  // it an unreliable proxy. alert_delivery_state is updated on every successful dispatch cycle.
  const dispatcherThreshold = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data: lastDispatchRows, error: dispatcherErr } = await supabase
    .from("alert_delivery_state")
    .select("last_sent_at")
    .order("last_sent_at", { ascending: false })
    .limit(1);

  if (dispatcherErr) throw dispatcherErr;

  const lastDispatch = lastDispatchRows?.[0]?.last_sent_at as string | null | undefined;
  if (!lastDispatch || lastDispatch < dispatcherThreshold) {
    checks.dispatcher = "failed";
    const created = await createMonitoringAlertIfNeeded(supabase, {
      alertType: "dispatcher_stuck",
      severity: "high",
      message: "No alerts dispatched in last 60 minutes",
    });
    if (created) alertsCreated += 1;
  }

  // B) Alert Backlog
  const backlogThreshold = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count: backlogCount, error: backlogErr } = await supabase
    .from("system_alerts")
    .select("id", { count: "exact", head: true })
    .eq("severity", "high")
    .eq("status", "open")
    .is("last_notified_at", null)
    .lt("created_at", backlogThreshold);

  if (backlogErr) throw backlogErr;

  if ((backlogCount ?? 0) > 0) {
    checks.backlog = "failed";
    const created = await createMonitoringAlertIfNeeded(supabase, {
      alertType: "alert_backlog",
      severity: "high",
      message: "High severity alerts pending dispatch",
    });
    if (created) alertsCreated += 1;
  }

  // C) Dispatch Failure
  const failureThreshold = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { count: failedCount, error: failedErr } = await supabase
    .from("system_alerts")
    .select("id", { count: "exact", head: true })
    .eq("severity", "high")
    .eq("notification_count", 0)
    .lt("created_at", failureThreshold);

  if (failedErr) throw failedErr;

  if ((failedCount ?? 0) > 0) {
    checks.dispatch_failure = "failed";
    const created = await createMonitoringAlertIfNeeded(supabase, {
      alertType: "dispatch_failure",
      severity: "critical",
      message: "Alerts not delivered after 15 minutes",
    });
    if (created) alertsCreated += 1;
  }

  // D) Reconciliation Status
  const { data: latestRuns, error: recErr } = await supabase
    .from("billing_reconciliation_runs")
    .select("status")
    .order("created_at", { ascending: false })
    .limit(1);

  if (recErr) throw recErr;

  const latestStatus = (latestRuns?.[0]?.status as string | undefined) ?? null;
  const RECONCILIATION_OK_STATUSES = ["success", "completed"] as const;
  if (!latestStatus || !(RECONCILIATION_OK_STATUSES as readonly string[]).includes(latestStatus)) {
    checks.reconciliation = "failed";
    const created = await createMonitoringAlertIfNeeded(supabase, {
      alertType: "reconciliation_failed",
      severity: "critical",
      message: "Latest reconciliation run failed",
    });
    if (created) alertsCreated += 1;
  }

  // E) Critical SLA Breach
  const criticalSlaThreshold = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { count: criticalBreachCount, error: criticalSlaErr } = await supabase
    .from("system_alerts")
    .select("id", { count: "exact", head: true })
    .eq("severity", "critical")
    .eq("status", "open")
    .lt("created_at", criticalSlaThreshold);

  if (criticalSlaErr) throw criticalSlaErr;

  if ((criticalBreachCount ?? 0) > 0) {
    checks.sla_critical = "failed";
    const created = await createMonitoringAlertIfNeeded(supabase, {
      alertType: "sla_critical_breach",
      severity: "critical",
      message: "Critical alerts not resolved within SLA (5 minutes)",
    });
    if (created) alertsCreated += 1;
  }

  // F) High SLA Breach
  const highSlaThreshold = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { count: highBreachCount, error: highSlaErr } = await supabase
    .from("system_alerts")
    .select("id", { count: "exact", head: true })
    .eq("severity", "high")
    .eq("status", "open")
    .lt("created_at", highSlaThreshold);

  if (highSlaErr) throw highSlaErr;

  if ((highBreachCount ?? 0) > 0) {
    checks.sla_high = "failed";
    const created = await createMonitoringAlertIfNeeded(supabase, {
      alertType: "sla_high_breach",
      severity: "high",
      message: "High alerts not resolved within SLA (15 minutes)",
    });
    if (created) alertsCreated += 1;
  }

  const integrity = await executeBillingIntegrityChecks({
    supabase,
    emitAlerts: true,
  });

  if (integrity.ok !== true) {
    checks.integrity = "failed";
  }

  // Delivery policy: send one daily informational monitor summary.
  void dispatchEscalatedAlert({
    priority: "P3",
    alertType: "monitor_summary_daily",
    description: "Billing governance monitor summary",
    metrics: {
      failed_checks: Object.values(checks).filter((status) => status === "failed").length,
      alerts_created: alertsCreated,
      integrity_ok: String(integrity.ok === true),
    },
  });

  return {
    ok: true,
    mode: "monitor",
    checks,
    billingIntegrity: integrity,
    alerts_created: alertsCreated,
  };
}

async function executeGovernance(mode: string): Promise<Json> {
  const supabase = getSupabaseAdminClient();
  const errors: Array<{ step: string; message: string }> = [];
  const stepStates: Record<string, { status: "ok" | "degraded"; reason?: string }> = {};
  const result: Json = {
    mode,
    lifecycle: null,
    reconciliation: null,
    externalChecks: null,
    dispatch: null,
    reminders: null,
    retry: null,
    stepStates,
    errors,
  };

  function recordStepFailure(step: string, error: unknown, reason: string) {
    console.error(`billing-governance step failed: ${step}`, error);
    stepStates[step] = { status: "degraded", reason };
    if (mode !== "all") {
      errors.push({ step, message: reason });
    }
  }

  // Governance schedule drift detector (missed run)
  try {
    await supabase.rpc("check_governance_schedule_health", {
      p_expected_interval: "30 minutes",
    });
    stepStates.schedule_health = { status: "ok" };
  } catch (error) {
    recordStepFailure("schedule_health", error, "schedule_health_check_failed");
  }

  if (mode === "all" || mode === "expire") {
    try {
      const { data, error } = await supabase.rpc("process_subscription_expiry", {
        p_as_of_date: new Date().toISOString().slice(0, 10),
      });
      if (error) throw error;
      result.lifecycle = data;
      stepStates.expire = { status: "ok" };
    } catch (error) {
      recordStepFailure("expire", error, "expiry_processing_failed");
    }
  }

  if (mode === "all" || mode === "reconcile") {
    try {
      const { data: runData, error: runErr } = await supabase.rpc("run_billing_reconciliation", {
        p_pending_stale_after: "2 days",
      });
      if (runErr) {
        const alert = await createAlert(supabase, {
          alertType: "governance_job_failed",
          severity: "critical",
          source: "governance",
          entityType: "system",
          entityId: "billing-governance",
          schoolId: null,
          message: "Billing governance reconcile run failed",
          metadata: { reason: runErr.message ?? "unknown" },
        });
        if (alert?.created) {
          await dispatchEscalatedAlert({
            priority: "P1",
            alertType: "scheduler_failure_reconcile",
            description: "Billing governance reconcile run failed",
            metrics: { reason: runErr.message ?? "unknown" },
          });
        }
        throw runErr;
      }
      const runId = runData?.[0]?.run_id as string | undefined;
      if (!runId) {
        throw new Error("run_billing_reconciliation did not return run_id");
      }
      result.reconciliation = runData;

      // Create alerts (skips test tenants, enriches payload, dedup by run_id).
      await supabase.rpc("create_reconciliation_alerts_for_run", { p_run_id: runId });

      // Deferred dispatch: do NOT send P1 immediately.
      // The high-severity dispatcher (5-min validation window) will re-validate
      // that issues are still unresolved before sending.
      const { data: validationResult } = await supabase.rpc(
        "revalidate_reconciliation_alerts",
        { p_run_id: runId }
      );
      const validation = Array.isArray(validationResult)
        ? validationResult[0]
        : validationResult;
      const productionCount = (validation as Record<string, unknown>)?.production_only ?? 0;
      const testSkipped = (validation as Record<string, unknown>)?.test_only ?? 0;
      const autoResolved = (validation as Record<string, unknown>)?.auto_resolved ?? 0;
      const severityMap = (validation as Record<string, unknown>)?.severity_map ?? {};
      result.reconciliation_validation = {
        run_id: runId,
        production_unresolved: productionCount,
        test_skipped: testSkipped,
        auto_resolved: autoResolved,
        severity_map: severityMap,
        dispatch_deferred: Number(productionCount) > 0,
      };

      // External reconciliation: compare Razorpay order-payment truth vs DB payment status.
      const { data: recentPayments, error: fetchErr } = await supabase
        .from("payments")
        .select("id, school_id, subscription_id, status, razorpay_order_id, razorpay_payment_id, created_at")
        .not("razorpay_order_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(100);

      if (fetchErr) throw fetchErr;

      let externalIssues = 0;
      const authHeader = tryBasicAuthHeader();

      if (!authHeader) {
        result.externalChecks = {
          checkedPayments: recentPayments?.length ?? 0,
          externalIssues: 0,
          skipped: "razorpay_credentials_missing",
        };
      } else {
        for (const payment of recentPayments ?? []) {
          const orderId = payment.razorpay_order_id as string | null;
          if (!orderId) continue;

          let rzRes: Response;
          try {
            rzRes = await fetch(`https://api.razorpay.com/v1/orders/${orderId}/payments`, {
              method: "GET",
              headers: {
                Authorization: authHeader,
                "Content-Type": "application/json",
              },
            });
          } catch (networkErr) {
            externalIssues += 1;
            await supabase.from("billing_reconciliation_issues").insert({
              run_id: runId,
              school_id: payment.school_id,
              payment_id: payment.id,
              subscription_id: payment.subscription_id,
              issue_code: "razorpay_api_fetch_network_error",
              severity: "warning",
              details: {
                order_id: orderId,
                reason: networkErr instanceof Error ? networkErr.message : "network_error",
              },
            });
            continue;
          }

          if (!rzRes.ok) {
            externalIssues += 1;
            await supabase.from("billing_reconciliation_issues").insert({
              run_id: runId,
              school_id: payment.school_id,
              payment_id: payment.id,
              subscription_id: payment.subscription_id,
              issue_code: "razorpay_api_fetch_failed",
              severity: "warning",
              details: {
                order_id: orderId,
                http_status: rzRes.status,
              },
            });
            continue;
          }

          const payload = await rzRes.json();
          const items = Array.isArray(payload?.items) ? payload.items : [];
          const hasCaptured = items.some((item: Record<string, unknown>) => item.status === "captured");
          const dbStatus = payment.status as string;

          // Razorpay says captured but DB does not.
          if (hasCaptured && dbStatus !== "success") {
            externalIssues += 1;
            await supabase.from("billing_reconciliation_issues").insert({
              run_id: runId,
              school_id: payment.school_id,
              payment_id: payment.id,
              subscription_id: payment.subscription_id,
              issue_code: "razorpay_captured_db_not_success",
              severity: "critical",
              details: {
                order_id: orderId,
                db_status: dbStatus,
              },
            });
          }

          // DB says success but Razorpay has no captured payment for the order.
          if (!hasCaptured && dbStatus === "success") {
            externalIssues += 1;
            await supabase.from("billing_reconciliation_issues").insert({
              run_id: runId,
              school_id: payment.school_id,
              payment_id: payment.id,
              subscription_id: payment.subscription_id,
              issue_code: "db_success_razorpay_not_captured",
              severity: "critical",
              details: {
                order_id: orderId,
              },
            });
          }
        }

        await supabase.from("billing_events").insert({
          event_source: "system_cron",
          event_type: "billing.reconciliation.external_check.completed",
          payload: {
            checked_payments: recentPayments?.length ?? 0,
            external_issues: externalIssues,
          },
          processing_status: "processed",
          processed_at: new Date().toISOString(),
        });

        result.externalChecks = {
          checkedPayments: recentPayments?.length ?? 0,
          externalIssues,
        };
        stepStates.reconcile = { status: "ok" };
      }
    } catch (error) {
      result.reconciliation = {
        status: "degraded",
        reason: "reconciliation_failed",
      };
      recordStepFailure("reconcile", error, "reconciliation_failed");
    }
  }

  if (mode === "all" || mode === "dispatch") {
    try {
      result.dispatch = await runHighSeverityDispatcher(supabase);
      stepStates.dispatch = { status: "ok" };
    } catch (error) {
      result.dispatch = {
        selected: 0,
        sent: 0,
        updated: 0,
        skipped: true,
        reason: "dispatch_failed",
      };
      recordStepFailure("dispatch", error, "dispatch_failed");
    }
  }

  if (mode === "all" || mode === "reminders") {
    try {
      result.reminders = await runRenewalReminders(supabase);
      stepStates.reminders = { status: "ok" };
    } catch (error) {
      result.reminders = {
        checked: 0,
        sent: 0,
        skipped: 0,
        reason: "reminders_failed",
      };
      recordStepFailure("reminders", error, "reminders_failed");
    }
  }

  if (mode === "all" || mode === "retry") {
    try {
      result.retry = await runRetryQueue(supabase);
      stepStates.retry = { status: "ok" };
    } catch (error) {
      result.retry = {
        attempted: 0,
        recovered: 0,
        failed: 0,
        promoted_dlq: 0,
        reason: "retry_failed",
      };
      recordStepFailure("retry", error, "retry_failed");
    }
  }

  return result;
}

export async function GET(request: Request) {
  const rateLimitResponse = await enforceGovernanceRateLimit(request);
  if (rateLimitResponse) return rateLimitResponse;

  const auth = validateAuth(request);
  if (!auth.ok) {
    await recordBillingGovernanceApiError({
      category: "auth_failure",
      message: auth.error ?? "Unauthorized",
      statusCode: auth.status,
      metadata: { method: "GET" },
    });
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const mode = new URL(request.url).searchParams.get("mode") ?? "health";
  if (mode === "history") {
    try {
      const result = await getGovernanceRunHistory();
      return NextResponse.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      await recordBillingGovernanceApiError({
        category: "api_500",
        message,
        statusCode: 500,
        metadata: { method: "GET", mode: "history" },
      });
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  }

  if (mode === "integrity") {
    try {
      const result = await executeBillingIntegrityChecks({ emitAlerts: true });
      return NextResponse.json(result, { status: 200 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      await recordBillingGovernanceApiError({
        category: "api_500",
        message,
        statusCode: 500,
        metadata: { method: "GET", mode: "integrity" },
      });
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  }

  if (mode === "monitor") {
    try {
      const result = await executeMonitoring();
      return NextResponse.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      await recordBillingGovernanceApiError({
        category: "api_500",
        message,
        statusCode: 500,
        metadata: { method: "GET", mode: "monitor" },
      });
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  }

  if (mode !== "health") {
    try {
      const supabase = getSupabaseAdminClient();
      const result = await executeGovernance(mode);
      await recordGovernanceRunObservability(supabase, {
        mode,
        errors: result.errors,
        stepStates: result.stepStates as Record<string, GovernanceStepState>,
      });
      return NextResponse.json({ ok: true, ...result }, { status: 200 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";

      try {
        const supabase = getSupabaseAdminClient();
        await recordGovernanceRunObservability(supabase, {
          mode,
          errors: [{ step: "governance", message }],
          stepStates: {},
          emitAlert: false,
        });
      } catch {
        // Preserve original error response if observability logging fails.
      }

      return NextResponse.json({ ok: false, mode, error: message }, { status: 200 });
    }
  }

  return NextResponse.json({
    ok: true,
    service: "billing-governance",
    status: "healthy",
    mode: "health",
  });
}

export async function POST(request: Request) {
  const rateLimitResponse = await enforceGovernanceRateLimit(request);
  if (rateLimitResponse) return rateLimitResponse;

  const auth = validateAuth(request);
  if (!auth.ok) {
    await recordBillingGovernanceApiError({
      category: "auth_failure",
      message: auth.error ?? "Unauthorized",
      statusCode: auth.status,
      metadata: { method: "POST" },
    });
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const mode = new URL(request.url).searchParams.get("mode") ?? "all";

  if (mode === "integrity") {
    try {
      const result = await executeBillingIntegrityChecks({ emitAlerts: true });
      return NextResponse.json(result, { status: 200 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      await recordBillingGovernanceApiError({
        category: "api_500",
        message,
        statusCode: 500,
        metadata: { method: "POST", mode: "integrity" },
      });
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  }

  if (mode === "monitor") {
    try {
      const result = await executeMonitoring();
      return NextResponse.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      await recordBillingGovernanceApiError({
        category: "api_500",
        message,
        statusCode: 500,
        metadata: { method: "POST", mode: "monitor" },
      });
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  }

  try {
    const supabase = getSupabaseAdminClient();
    const result = await executeGovernance(mode);
    await recordGovernanceRunObservability(supabase, {
      mode,
      errors: result.errors,
      stepStates: result.stepStates as Record<string, GovernanceStepState>,
    });
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";

    try {
      const supabase = getSupabaseAdminClient();
      await recordGovernanceRunObservability(supabase, {
        mode,
        errors: [{ step: "governance", message }],
        stepStates: {},
        emitAlert: false,
      });

      const alert = await createAlert(supabase, {
        alertType: "governance_job_failed",
        severity: "critical",
        source: "governance",
        entityType: "system",
        entityId: "billing-governance",
        schoolId: null,
        message: "Billing governance function execution failed",
        metadata: { reason: message },
      });

      if (alert?.created) {
        await dispatchEscalatedAlert({
          priority: "P1",
          alertType: "scheduler_failure_governance_function",
          description: "Billing governance function execution failed",
          metrics: { reason: message },
        });
      }
    } catch {
      // Preserve original failure response even if fallback alerting fails.
    }

    return NextResponse.json({ ok: false, mode, error: message }, { status: 200 });
  }
}
