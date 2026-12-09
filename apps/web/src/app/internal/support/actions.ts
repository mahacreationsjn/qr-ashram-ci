"use server";

import { z } from "zod";
import { checkAccess, safeError } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { parseFormData } from "@/lib/validation";
import { createAdminClient } from "@/lib/supabase/admin";

// ─── Schema ─────────────────────────────────────────────────────────────────

// Not exported: a "use server" file may export only async functions (an
// exported object made the whole module fail to load).
const supportTicketSchema = z.object({
  subject: z.string().trim().min(5, "Subject must be at least 5 characters").max(200),
  category: z.enum(["billing", "access", "data", "performance", "other"] as const, {
    message: "Select a category",
  }),
  priority: z.enum(["low", "medium", "high", "critical"] as const, {
    message: "Select a priority",
  }),
  description: z
    .string()
    .trim()
    .min(20, "Description must be at least 20 characters")
    .max(4000),
  school_id: z.string().uuid("Invalid school ID").optional().or(z.literal("")),
});

export type SupportTicketState =
  | { status: "idle" }
  | { status: "success"; ticketRef: string }
  | { status: "error"; error: string };

// ─── Action ─────────────────────────────────────────────────────────────────

export async function submitSupportTicket(
  _prev: SupportTicketState,
  formData: FormData
): Promise<SupportTicketState> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { status: "error", error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(supportTicketSchema, formData);
  if (!parsed.success) return { status: "error", error: parsed.error };

  const { subject, category, priority, description, school_id } = parsed.data;

  const supabase = createAdminClient();

  // X3: tickets live in their own table, for our staff only (service key behind
  // the role check above). system_alerts is readable by school admins.
  const { data: alert, error: alertErr } = await supabase
    .from("support_tickets")
    .insert({
      school_id: school_id || null,
      subject,
      category,
      priority,
      description,
      filed_by_profile_id: ctx.profileId,
    })
    .select("id")
    .single();

  if (alertErr || !alert) {
    return {
      status: "error",
      error: safeError("support-ticket:insert", alertErr ?? { message: "No data returned" }),
    };
  }

  const ticketRef = `SUP-${alert.id.slice(0, 8).toUpperCase()}`;

  await recordAudit(ctx, {
    action: "submitSupportTicket",
    entityType: "support_ticket",
    entityId: alert.id,
    metadata: { subject, category, priority, ticketRef },
  });

  return { status: "success", ticketRef };
}
