import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/rbac";
import { redirect } from "next/navigation";

type HealthLevel = "ok" | "warning" | "critical";

type SchedulerStatus = {
  level: HealthLevel;
  label: string;
  details: string;
};

type IntegrityStatus = {
  level: HealthLevel;
  label: string;
  details: string;
};

type ErrorStatus = {
  level: HealthLevel;
  label: string;
  details: string;
};

type SentryStatus = {
  level: HealthLevel;
  label: string;
  details: string;
};

type AlertStatus = {
  level: HealthLevel;
  label: string;
  details: string;
};

function levelClasses(level: HealthLevel): string {
  if (level === "ok") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (level === "warning") return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-red-50 text-red-700 border-red-200";
}

async function getSchedulerStatus(supabase: Awaited<ReturnType<typeof createClient>>): Promise<SchedulerStatus> {
  const { data } = await supabase
    .from("billing_governance_run_logs")
    .select("run_timestamp, ok, mode")
    .order("run_timestamp", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data) {
    return {
      level: "warning",
      label: "No run recorded",
      details: "No scheduler execution found in billing_governance_run_logs.",
    };
  }

  const level: HealthLevel = data.ok ? "ok" : "critical";
  const label = data.ok ? "Success" : "Failure";

  return {
    level,
    label,
    details: `Last run: ${new Date(data.run_timestamp).toLocaleString("en-IN")} (mode: ${data.mode})`,
  };
}

async function getIntegrityStatus(supabase: Awaited<ReturnType<typeof createClient>>): Promise<IntegrityStatus> {
  const [
    paymentsWithoutInvoiceResult,
    invoicesWithBillingEventResult,
    retryableEventsResult,
    deadLetterEventsResult,
  ] = await Promise.all([
    supabase
      .from("payments")
      .select("id, invoices!left(id)")
      .eq("status", "success")
      .is("invoices.id", null)
      .limit(5000),
    supabase
      .from("invoices")
      .select("billing_event_id")
      .not("billing_event_id", "is", null)
      .limit(5000),
    supabase
      .from("billing_events")
      .select("id", { count: "exact", head: true })
      .in("processing_status", ["failed", "retrying"]),
    supabase
      .from("billing_events")
      .select("id", { count: "exact", head: true })
      .eq("processing_status", "dead_letter"),
  ]);

  const paymentsWithoutInvoice = (paymentsWithoutInvoiceResult.data ?? []).length;

  const invoiceRows = invoicesWithBillingEventResult.data ?? [];
  const byEventId = new Map<string, number>();
  for (const row of invoiceRows) {
    const eventId = row.billing_event_id as string | null;
    if (!eventId) continue;
    byEventId.set(eventId, (byEventId.get(eventId) ?? 0) + 1);
  }
  let duplicateInvoices = 0;
  for (const count of byEventId.values()) {
    if (count > 1) duplicateInvoices += count - 1;
  }

  const retryableFailedEvents = retryableEventsResult.count ?? 0;
  const deadLetterEvents = deadLetterEventsResult.count ?? 0;

  const allZero =
    paymentsWithoutInvoice === 0 &&
    duplicateInvoices === 0 &&
    retryableFailedEvents === 0 &&
    deadLetterEvents === 0;

  return {
    level: allZero ? "ok" : "critical",
    label: allZero ? "All checks zero" : "Non-zero checks detected",
    details:
      `payments_without_invoice=${paymentsWithoutInvoice}, ` +
      `duplicate_invoices=${duplicateInvoices}, ` +
      `retryable_failed_events=${retryableFailedEvents}, ` +
      `dead_letter_events=${deadLetterEvents}`,
  };
}

async function getErrorStatus(supabase: Awaited<ReturnType<typeof createClient>>, tenantId: string, role: string): Promise<ErrorStatus> {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const logsQuery = supabase
    .from("error_monitoring_logs")
    .select("fingerprint, category, error_timestamp")
    .gte("error_timestamp", since24h)
    .order("error_timestamp", { ascending: false })
    .limit(300);

  if (role !== "platform_admin") {
    logsQuery.or(`tenant_id.is.null,tenant_id.eq.${tenantId}`);
  }

  const { data } = await logsQuery;
  const logs = data ?? [];

  const recurringMap = new Map<string, number>();
  for (const log of logs) {
    recurringMap.set(log.fingerprint, (recurringMap.get(log.fingerprint) ?? 0) + 1);
  }
  const recurring = Array.from(recurringMap.values()).filter((count) => count >= 3).length;

  const total = logs.length;
  const hasCriticalCategory = logs.some((log) => log.category === "edge_function_failure" || log.category === "api_500");

  let level: HealthLevel = "ok";
  let label = "Low";
  if (total > 0) {
    level = "warning";
    label = "Medium";
  }
  if (total >= 20 || recurring > 0 || hasCriticalCategory) {
    level = "critical";
    label = "High";
  }

  return {
    level,
    label,
    details: `last_24h_errors=${total}, recurring_fingerprints(>=3)=${recurring}`,
  };
}

function getSentryStatus(): SentryStatus {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) {
    return {
      level: "critical",
      label: "Missing DSN",
      details: "NEXT_PUBLIC_SENTRY_DSN is not configured for this runtime.",
    };
  }

  try {
    const url = new URL(dsn);
    return {
      level: "ok",
      label: "Configured",
      details: `Events will be sent to ${url.host} via the Next.js Sentry SDK.`,
    };
  } catch {
    return {
      level: "warning",
      label: "Invalid DSN",
      details: "NEXT_PUBLIC_SENTRY_DSN is set but is not a valid URL.",
    };
  }
}

async function getAlertStatus(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tenantId: string,
  role: string
): Promise<AlertStatus> {
  const query = supabase
    .from("system_alerts")
    .select("id", { count: "exact", head: true })
    .eq("status", "open");

  if (role !== "platform_admin") {
    query.eq("school_id", tenantId);
  }

  const { count } = await query;
  const openAlerts = count ?? 0;

  if (openAlerts === 0) {
    return {
      level: "ok",
      label: "Clear",
      details: "No open operational alerts.",
    };
  }

  return {
    level: openAlerts >= 5 ? "critical" : "warning",
    label: `${openAlerts} open`,
    details: "Resolve or acknowledge open system alerts before expanding scope.",
  };
}

export default async function HealthSummaryPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");

  if (ctx.role !== "platform_admin" && ctx.role !== "school_admin") {
    redirect("/dashboard");
  }

  const supabase = await createClient();

  const [schedulerStatus, integrityStatus, errorStatus, alertStatus] = await Promise.all([
    getSchedulerStatus(supabase),
    getIntegrityStatus(supabase),
    getErrorStatus(supabase, ctx.tenantId, ctx.role),
    getAlertStatus(supabase, ctx.tenantId, ctx.role),
  ]);
  const sentryStatus = getSentryStatus();

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-charcoal">Internal Health Summary</h1>
        <p className="mt-1 text-sm text-gray-inst">Simple status snapshot for scheduler, billing integrity, and errors.</p>
      </div>

      <div className="rounded-lg border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-gray-inst">
              <th className="px-4 py-3 font-medium">Area</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Details</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-gray-100">
              <td className="px-4 py-3 font-medium text-charcoal">Scheduler</td>
              <td className="px-4 py-3">
                <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${levelClasses(schedulerStatus.level)}`}>
                  {schedulerStatus.label}
                </span>
              </td>
              <td className="px-4 py-3 text-gray-inst">{schedulerStatus.details}</td>
            </tr>
            <tr className="border-b border-gray-100">
              <td className="px-4 py-3 font-medium text-charcoal">Billing integrity</td>
              <td className="px-4 py-3">
                <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${levelClasses(integrityStatus.level)}`}>
                  {integrityStatus.label}
                </span>
              </td>
              <td className="px-4 py-3 text-gray-inst">{integrityStatus.details}</td>
            </tr>
            <tr className="border-b border-gray-100">
              <td className="px-4 py-3 font-medium text-charcoal">Sentry</td>
              <td className="px-4 py-3">
                <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${levelClasses(sentryStatus.level)}`}>
                  {sentryStatus.label}
                </span>
              </td>
              <td className="px-4 py-3 text-gray-inst">{sentryStatus.details}</td>
            </tr>
            <tr className="border-b border-gray-100">
              <td className="px-4 py-3 font-medium text-charcoal">Open alerts</td>
              <td className="px-4 py-3">
                <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${levelClasses(alertStatus.level)}`}>
                  {alertStatus.label}
                </span>
              </td>
              <td className="px-4 py-3 text-gray-inst">{alertStatus.details}</td>
            </tr>
            <tr>
              <td className="px-4 py-3 font-medium text-charcoal">Error level</td>
              <td className="px-4 py-3">
                <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${levelClasses(errorStatus.level)}`}>
                  {errorStatus.label}
                </span>
              </td>
              <td className="px-4 py-3 text-gray-inst">{errorStatus.details}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
