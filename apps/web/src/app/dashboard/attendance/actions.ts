"use server";

import { createClient } from "@/lib/supabase/server";
import { checkAccess, safeError, demoWriteGuard } from "@/lib/rbac";
import { actionLogger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { z } from "zod/v4";
import { markAttendanceSchema, type MarkAttendanceInput, parseFormData } from "@/lib/validation";

// ─── Types ───

export interface AttendanceActionState {
  error?: string;
  success?: boolean;
  sessionId?: string;
}

export interface StudentMark {
  studentId: string;
  studentName: string;
  rollNumber: string | null;
  statusId: number;
  remarks: string;
}

// ─── Create session + save all marks in one action ───

export async function createSessionAndMarkAttendance(
  _prevState: AttendanceActionState,
  formData: FormData
): Promise<AttendanceActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin", "teacher");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  const supabase = await createClient();

  // Parse and validate input using Zod schema
  const classId = String(formData.get("classId") ?? "").trim();
  const sessionDate = String(formData.get("sessionDate") ?? "").trim();
  const sessionType = String(formData.get("sessionType") ?? "").trim() || "regular";
  // Use authenticated profile ID — not user-supplied
  const markedById = ctx.profileId;

  // Collect per-student marks from form
  // Format: status_{studentId} = statusId, remarks_{studentId} = text
  const rawMarks: MarkAttendanceInput["marks"] = [];
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("status_")) {
      const studentId = key.replace("status_", "");
      const statusId = parseInt(String(value), 10);
      const remarks = String(formData.get(`remarks_${studentId}`) ?? "").trim();
      const studentName = String(formData.get(`name_${studentId}`) ?? "Student").trim();
      const rollNumber = formData.get(`roll_${studentId}`);
      if (!isNaN(statusId)) {
        rawMarks.push({
          studentId,
          studentName,
          rollNumber: rollNumber ? String(rollNumber) : null,
          statusId,
          remarks,
        });
      }
    }
  }

  const parsed = markAttendanceSchema.safeParse({
    classId,
    sessionDate,
    sessionType,
    marks: rawMarks,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const { marks } = parsed.data;

  // 1. Create or get existing session
  const { data: existingSession } = await supabase
    .from("attendance_sessions")
    .select("id, status")
    .eq("tenant_id", tenantId)
    .eq("class_id", classId)
    .eq("session_date", sessionDate)
    .eq("session_type", sessionType)
    .single();

  if (existingSession) {
    if (existingSession.status === "finalized") {
      // Admin override: allow school_admin to edit finalized sessions if feature flag is enabled
      const canOverride =
        ctx.role === "school_admin" &&
        (await isFeatureEnabled(tenantId, "attendance_edit_after_lock"));

      if (!canOverride) {
        return { error: "This session has been finalized and cannot be edited." };
      }

      // Reopen for an admin correction. A4: only through the logged RPC, which
      // also checks the role, the school flag and the reason in the database.
      const { data: reopenResult, error: reopenError } = await supabase.rpc("reopen_attendance_session", {
        p_session_id: existingSession.id,
        p_reason: "Admin override for attendance correction",
      });
      const reopened = reopenResult as { success?: boolean; error?: string } | null;
      if (reopenError || !reopened?.success) {
        return {
          error: reopened?.error ?? safeError("Failed to reopen session", reopenError ?? { message: "No rows matched" }),
        };
      }

      actionLogger({ action: "reopenSession", tenantId, userId: ctx.userId })
        .info({ sessionId: existingSession.id }, "admin reopened finalized session");
    }
  }

  const { data: rpcResult, error: rpcError } = await supabase.rpc("save_attendance_session_marks", {
    p_tenant_id: tenantId,
    p_class_id: classId,
    p_session_date: sessionDate,
    p_session_type: sessionType,
    p_marked_by: markedById || null,
    // The RPC performs atomic writes including attendance_logs rows.
    p_marks: marks,
  });

  if (rpcError) {
    return { error: safeError("Failed to save attendance records", rpcError) };
  }

  const saveResult = rpcResult as { success?: boolean; error?: string; session_id?: string } | null;
  if (!saveResult?.success || !saveResult.session_id) {
    return { error: saveResult?.error ?? "Failed to save attendance records. Please try again or contact support." };
  }

  const sessionId = saveResult.session_id;

  actionLogger({ action: "markAttendance", tenantId, userId: ctx.userId })
    .info({ sessionId, markCount: marks.length }, "attendance marked");
  await recordAudit(ctx, { action: "markAttendance", entityType: "attendance", entityId: sessionId, metadata: { markCount: marks.length } });
  return { success: true, sessionId };
}

// ─── Finalize a session (lock it) ───

const finalizeSessionSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID"),
});

export async function finalizeSession(
  _prevState: AttendanceActionState,
  formData: FormData
): Promise<AttendanceActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin", "teacher");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  const parsed = parseFormData(finalizeSessionSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { sessionId } = parsed.data;

  const supabase = await createClient();

  // A4: finalize only through the logged RPC (no direct table writes).
  const { data: finalizeResult, error } = await supabase.rpc("finalize_attendance_session", {
    p_session_id: sessionId,
  });
  const finalized = finalizeResult as { success?: boolean; error?: string } | null;

  if (error || !finalized?.success) {
    return {
      error: finalized?.error ?? safeError("Failed to finalize session", error ?? { message: "No rows matched" }),
    };
  }

  actionLogger({ action: "finalizeSession", tenantId, userId: ctx.userId })
    .info({ sessionId }, "session finalized");
  // The audit row ("attendance.finalize") is written by the RPC itself.
  return { success: true, sessionId };
}
