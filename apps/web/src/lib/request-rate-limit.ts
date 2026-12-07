import { createClient } from "@supabase/supabase-js";
import { recordMonitoringError } from "@/lib/error-monitoring";

export type RateLimitPolicy = {
  scope: string;
  identifier: string;
  windowSeconds: number;
  maxRequests: number;
  sourceService: string;
  tenantId?: string | null;
  metadata?: Record<string, unknown>;
};

type ConsumeRateLimitRow = {
  allowed: boolean;
  remaining: number;
  retry_after_seconds: number;
  current_count: number;
  window_started_at: string;
};

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  currentCount: number;
  windowStartedAt: string | null;
};

async function reportRateLimitFailOpen(input: {
  policy: RateLimitPolicy;
  reason: string;
  statusCode?: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  console.warn("[rate-limit] fail-open", {
    scope: input.policy.scope,
    sourceService: input.policy.sourceService,
    reason: input.reason,
    ...(input.metadata ?? {}),
  });

  try {
    await recordMonitoringError({
      category: "rate_limit",
      sourceService: input.policy.sourceService,
      message: `Rate limiting degraded (fail-open): ${input.reason}`,
      statusCode: input.statusCode,
      tenantId: input.policy.tenantId,
      metadata: {
        scope: input.policy.scope,
        fail_open: true,
        ...(input.metadata ?? {}),
      },
    });
  } catch (error) {
    console.warn("[rate-limit] fail-open monitoring log failed", {
      scope: input.policy.scope,
      sourceService: input.policy.sourceService,
      reason: input.reason,
      error,
    });
  }
}

function getRequiredEnv(name: string): string | null {
  return process.env[name] ?? null;
}

export function sanitizeRateLimitIdentifier(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9:._-]+/g, "-").slice(0, 180);
}

export function getClientAddress(headers: Headers): string {
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }

  const directHeaders = ["x-real-ip", "cf-connecting-ip", "fly-client-ip"];
  for (const name of directHeaders) {
    const value = headers.get(name)?.trim();
    if (value) return value;
  }

  return "unknown";
}

export async function enforceRateLimit(policy: RateLimitPolicy): Promise<RateLimitResult> {
  const supabaseUrl = getRequiredEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    await reportRateLimitFailOpen({
      policy,
      reason: "missing_supabase_configuration",
      statusCode: 503,
      metadata: {
        has_supabase_url: Boolean(supabaseUrl),
        has_service_role_key: Boolean(serviceRoleKey),
      },
    });

    return {
      allowed: true,
      remaining: policy.maxRequests,
      retryAfterSeconds: 0,
      currentCount: 0,
      windowStartedAt: null,
    };
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  let data: unknown;
  let error: { message: string } | null = null;
  try {
    const result = await supabase.rpc("consume_request_rate_limit", {
      p_scope: policy.scope,
      p_identifier: sanitizeRateLimitIdentifier(policy.identifier),
      p_window_seconds: policy.windowSeconds,
      p_max_requests: policy.maxRequests,
      p_metadata: policy.metadata ?? {},
    });
    data = result.data;
    error = result.error;
  } catch (rpcError) {
    const message = rpcError instanceof Error ? rpcError.message : "unknown_rpc_error";
    await reportRateLimitFailOpen({
      policy,
      reason: "rpc_exception",
      statusCode: 503,
      metadata: { error: message },
    });

    return {
      allowed: true,
      remaining: policy.maxRequests,
      retryAfterSeconds: 0,
      currentCount: 0,
      windowStartedAt: null,
    };
  }

  if (error) {
    await reportRateLimitFailOpen({
      policy,
      reason: "rpc_error",
      statusCode: 503,
      metadata: { error: error.message },
    });

    return {
      allowed: true,
      remaining: policy.maxRequests,
      retryAfterSeconds: 0,
      currentCount: 0,
      windowStartedAt: null,
    };
  }

  const row = Array.isArray(data) ? (data[0] as ConsumeRateLimitRow | undefined) : undefined;
  if (!row) {
    await reportRateLimitFailOpen({
      policy,
      reason: "rpc_empty_response",
    });

    return {
      allowed: true,
      remaining: policy.maxRequests,
      retryAfterSeconds: 0,
      currentCount: 0,
      windowStartedAt: null,
    };
  }

  if (!row.allowed) {
    await recordMonitoringError({
      category: "rate_limit",
      sourceService: policy.sourceService,
      message: `Rate limit exceeded for ${policy.scope}`,
      statusCode: 429,
      tenantId: policy.tenantId,
      metadata: {
        scope: policy.scope,
        identifier: sanitizeRateLimitIdentifier(policy.identifier),
        retry_after_seconds: row.retry_after_seconds,
        current_count: row.current_count,
      },
    });
  }

  return {
    allowed: row.allowed,
    remaining: row.remaining,
    retryAfterSeconds: row.retry_after_seconds,
    currentCount: row.current_count,
    windowStartedAt: row.window_started_at ?? null,
  };
}
