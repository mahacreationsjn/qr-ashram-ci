"use server";

import { z } from "zod";
import { checkAccess, safeError } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

export interface SchoolLead {
  id: string;
  name: string;
  subscription_status: string;
  created_at: string;
}

export interface LeadNote {
  id: string;
  school_id: string;
  note: string;
  created_at: string;
}

const addNoteSchema = z.object({
  schoolId: z.string().uuid(),
  message: z.string().min(1).max(2000),
});

/** Schools as CRM leads, ordered by newest first. */
export async function getLeads(): Promise<
  { data: { leads: SchoolLead[]; notes: LeadNote[] } } | { error: string }
> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const supabase = createAdminClient();

  const [leads, notes] = await Promise.all([
    supabase
      .from("schools")
      .select("id, name, subscription_status, created_at")
      .order("created_at", { ascending: false })
      .limit(50),
    // X3: our notes about schools are in their own table, for our staff only.
    supabase
      .from("internal_notes")
      .select("id, school_id, note, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  if (leads.error) return { error: safeError("crm:leads", leads.error) };
  if (notes.error) return { error: safeError("crm:notes", notes.error) };

  await recordAudit(ctx, {
    action: "viewLeads",
    entityType: "platform",
    metadata: { leadCount: leads.data?.length, noteCount: notes.data?.length },
  });

  return {
    data: {
      leads: (leads.data ?? []) as SchoolLead[],
      notes: (notes.data ?? []) as LeadNote[],
    },
  };
}

/** Add a CRM note for a school lead. */
export async function addLeadNote(
  input: z.infer<typeof addNoteSchema>
): Promise<{ success: true } | { error: string }> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = addNoteSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid input." };

  const supabase = createAdminClient();

  const { error } = await supabase.from("internal_notes").insert({
    school_id: parsed.data.schoolId,
    note: parsed.data.message,
    author_user_id: ctx.userId,
  });

  if (error) return { error: safeError("crm:addNote", error) };

  await recordAudit(ctx, {
    action: "addLeadNote",
    entityType: "school",
    entityId: parsed.data.schoolId,
    metadata: { messageLength: parsed.data.message.length },
  });

  return { success: true };
}
