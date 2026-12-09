// Audit Logger — writes structured audit entries to audit_log table
// Used alongside Pino for queryable dashboard visibility.

import { createClient } from "@/lib/supabase/server";
import type { AuthContext } from "@/lib/rbac";
import { redactSensitive } from "@/lib/redact";
import * as Sentry from "@sentry/nextjs";

export interface AuditEntry {
  action: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Record an audit log entry for the current authenticated user.
 * Non-blocking — errors are logged but don't break the caller. Returns true when
 * the row was written; callers that must not proceed without an audit row (the
 * report export, G4) check the result and fail closed.
 */
export async function recordAudit(
  ctx: Pick<AuthContext, "tenantId" | "userId"> & { profileId: string | null },
  entry: AuditEntry
): Promise<boolean> {
  try {
    // X2: audit rows are written only by the record_audit() database function,
    // which takes the actor, profile and school from the verified login. The
    // ctx values are not sent: they cannot be used to write in another name.
    const supabase = await createClient();
    const { error } = await supabase.rpc("record_audit", {
      p_action: entry.action,
      p_entity_type: entry.entityType ?? null,
      p_entity_id: entry.entityId ?? null,
      p_metadata: redactSensitive(entry.metadata ?? {}),
    });
    if (error) throw new Error(`record_audit failed: ${error.code ?? ""} ${error.message}`);
    return true;
  } catch (err) {
    console.error("[QR-Ashram] Audit log write failed:", redactSensitive(err));
    Sentry.captureException(err instanceof Error ? err : new Error("Audit log write failed"), {
      tags: { alert_type: "audit_write_failed" },
      extra: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        action: entry.action,
      },
    });
    return false;
  }
}
