"use server";

import { z } from "zod";
import { checkAccess, safeError } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

export interface FeatureFlag {
  id: string;
  tenant_id: string;
  flag_key: string;
  enabled: boolean;
  description: string | null;
  updated_at: string;
}

const toggleSchema = z.object({
  flagId: z.string().uuid(),
  enabled: z.boolean(),
});

export async function getFeatureFlags(): Promise<
  { data: FeatureFlag[] } | { error: string }
> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from("feature_flags")
    .select("id, tenant_id, flag_key, enabled, description, updated_at")
    .order("flag_key", { ascending: true })
    .limit(200);

  if (error) return { error: safeError("flags:list", error) };

  await recordAudit(ctx, {
    action: "viewFeatureFlags",
    entityType: "platform",
    metadata: { count: data?.length },
  });

  return { data: (data ?? []) as FeatureFlag[] };
}

export async function toggleFeatureFlag(
  input: z.infer<typeof toggleSchema>
): Promise<{ success: true } | { error: string }> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = toggleSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid input." };

  const supabase = createAdminClient();

  const { error } = await supabase
    .from("feature_flags")
    .update({ enabled: parsed.data.enabled, updated_at: new Date().toISOString() })
    .eq("id", parsed.data.flagId);

  if (error) return { error: safeError("flags:toggle", error) };

  await recordAudit(ctx, {
    action: "toggleFeatureFlag",
    entityType: "feature_flag",
    entityId: parsed.data.flagId,
    metadata: { enabled: parsed.data.enabled },
  });

  return { success: true };
}
