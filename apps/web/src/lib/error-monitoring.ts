import { createClient } from "@supabase/supabase-js";
import { dispatchEscalatedAlert } from "@/lib/alert-delivery";

export type MonitoringErrorCategory =
  | "api_500"
  | "edge_function_failure"
  | "auth_failure"
  | "payment_error"
  | "rate_limit";

function getRequiredEnv(name: string): string | null {
  return process.env[name] ?? null;
}

function buildFingerprint(input: {
  category: MonitoringErrorCategory;
  sourceService: string;
  message: string;
}): string {
  return `${input.category}:${input.sourceService}:${input.message}`
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, "-")
    .slice(0, 180);
}

export async function recordMonitoringError(input: {
  category: MonitoringErrorCategory;
  sourceService: string;
  message: string;
  statusCode?: number;
  tenantId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const payload = {
    source_platform: "vercel",
    category: input.category,
    source_service: input.sourceService,
    fingerprint: buildFingerprint({
      category: input.category,
      sourceService: input.sourceService,
      message: input.message,
    }),
    message: input.message,
    status_code: input.statusCode ?? null,
    tenant_id: input.tenantId ?? null,
    metadata: input.metadata ?? {},
  };

  console.error("[error-monitoring]", payload);

  const supabaseUrl = getRequiredEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return;

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { error } = await supabase.from("error_monitoring_logs").insert(payload);
  if (error) {
    console.error("[error-monitoring] failed to persist", error);
  }

  // Delivery policy: classify runtime spikes as P2 warning alerts.
  if (
    input.category === "edge_function_failure" ||
    input.category === "api_500"
  ) {
    void dispatchEscalatedAlert({
      priority: "P2",
      alertType: `error_spike_${input.category}`,
      description: input.message,
      metrics: {
        service: input.sourceService,
        ...(input.statusCode ? { status_code: input.statusCode } : {}),
      },
    });
  }
}
