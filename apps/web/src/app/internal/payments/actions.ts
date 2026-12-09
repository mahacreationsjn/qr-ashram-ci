"use server";

import { checkAccess, safeError } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

export interface ReconciliationRun {
  id: string;
  started_at: string;
  completed_at: string | null;
  status: string;
  summary: Record<string, unknown> | null;
  error_message: string | null;
}

export interface ReconciliationIssue {
  id: string;
  run_id: string;
  school_id: string;
  payment_id: string | null;
  subscription_id: string | null;
  issue_code: string;
  severity: string;
  details: Record<string, unknown> | null;
  resolved: boolean;
}

export async function getPaymentReconciliation(): Promise<
  { data: { runs: ReconciliationRun[]; issues: ReconciliationIssue[] } } | { error: string }
> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const supabase = createAdminClient();

  const [runs, issues] = await Promise.all([
    supabase
      .from("billing_reconciliation_runs")
      .select("id, started_at, completed_at, status, summary, error_message")
      .order("started_at", { ascending: false })
      .limit(20),
    supabase
      .from("billing_reconciliation_issues")
      .select("id, run_id, school_id, payment_id, subscription_id, issue_code, severity, details, resolved")
      .eq("resolved", false)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  if (runs.error) return { error: safeError("reconciliation:runs", runs.error) };
  if (issues.error) return { error: safeError("reconciliation:issues", issues.error) };

  await recordAudit(ctx, {
    action: "viewPaymentReconciliation",
    entityType: "platform",
    metadata: { runCount: runs.data?.length, issueCount: issues.data?.length },
  });

  return {
    data: {
      runs: (runs.data ?? []) as ReconciliationRun[],
      issues: (issues.data ?? []) as ReconciliationIssue[],
    },
  };
}

export async function replayWebhook(
  eventId: string
): Promise<{ success: true; message: string } | { error: string }> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  if (!eventId || typeof eventId !== "string" || eventId.length > 100) {
    return { error: "Invalid event ID." };
  }

  const supabase = createAdminClient();

  // Look up the billing event
  const { data: event, error: fetchErr } = await supabase
    .from("billing_events")
    .select("id, razorpay_event_id, school_id, event_type, payload")
    .eq("id", eventId)
    .single();

  if (fetchErr || !event) {
    return { error: safeError("replay-webhook:fetch", fetchErr ?? { message: "Event not found" }) };
  }

  // Check for idempotency — if a duplicate event already exists, skip
  if (event.razorpay_event_id) {
    const { count } = await supabase
      .from("billing_events")
      .select("id", { count: "exact", head: true })
      .eq("razorpay_event_id", event.razorpay_event_id);

    if (count && count > 1) {
      await recordAudit(ctx, {
        action: "replayWebhook",
        entityType: "billing_event",
        entityId: eventId,
        metadata: { result: "duplicate_skipped", razorpay_event_id: event.razorpay_event_id },
      });
      return { success: true, message: "duplicate_skipped" };
    }
  }

  await recordAudit(ctx, {
    action: "replayWebhook",
    entityType: "billing_event",
    entityId: eventId,
    metadata: { event_type: event.event_type, school_id: event.school_id },
  });

  return { success: true, message: "replay_queued" };
}
