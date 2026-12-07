import type { SupabaseClient } from "@supabase/supabase-js";
import { safeError } from "@/lib/rbac";

export type MovementType = "SECTION_CHANGE" | "CLASS_CHANGE" | "ACADEMIC_PROMOTION";

export interface ClassSnapshot {
  id: string;
  name: string;
  section: string;
  academicYear: string;
}

export interface MoveStudentResult {
  movementId: string;
  previousClass: ClassSnapshot;
  currentClass: ClassSnapshot;
  duplicate?: boolean;
}

interface MoveStudentRpcResult {
  success?: boolean;
  duplicate?: boolean;
  code?: string;
  error?: string;
  movement_id?: string;
  previous_class?: {
    id?: string;
    name?: string;
    section?: string;
    academicYear?: string;
  };
  current_class?: {
    id?: string;
    name?: string;
    section?: string;
    academicYear?: string;
  };
}

interface StudentClassMovementRow {
  id: string;
  movement_type: MovementType;
  from_class_id: string;
  to_class_id: string;
  from_academic_year: string;
  to_academic_year: string;
  reason: string;
  moved_by: string;
  effective_date: string;
  created_at: string;
}

interface ClassRow {
  id: string;
  name: string;
  section: string;
  academic_year: string;
}

interface ActorRow {
  id: string;
  full_name: string;
}

export interface StudentMovementItem {
  movementId: string;
  type: MovementType;
  fromClass: ClassSnapshot;
  toClass: ClassSnapshot;
  reason: string;
  effectiveDate: string;
  createdAt: string;
  actor: {
    id: string;
    fullName: string;
  };
}

export class ClassMovementError extends Error {
  status: number;
  code: string;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function statusFromCode(code?: string): number {
  if (!code) return 500;
  if (code === "student_not_found" || code === "invalid_class") return 404;
  if (
    code === "same_class" ||
    code === "invalid_type" ||
    code === "reason_required" ||
    code === "invalid_section_change" ||
    code === "invalid_section_year" ||
    code === "invalid_class_change_year" ||
    code === "invalid_promotion_year" ||
    code === "promotion_year_mismatch"
  ) {
    return 422;
  }
  if (
    code === "promotion_exists" ||
    code === "missing_assignment" ||
    code === "request_in_progress"
  ) {
    return 409;
  }
  if (code === "auth_required") return 401;
  if (code === "forbidden") return 403;
  return 500;
}

function toClassSnapshot(value: MoveStudentRpcResult["previous_class"]): ClassSnapshot {
  return {
    id: value?.id ?? "",
    name: value?.name ?? "",
    section: value?.section ?? "",
    academicYear: value?.academicYear ?? "",
  };
}

export async function moveStudent(
  studentId: string,
  type: MovementType,
  targetClassId: string,
  reason: string,
  effectiveDate: string,
  supabase: SupabaseClient,
  toAcademicYear?: string,
  idempotencyKey?: string
): Promise<MoveStudentResult> {
  const { data, error } = await supabase.rpc("move_student_atomic", {
    p_student_id: studentId,
    p_type: type,
    p_target_class_id: targetClassId,
    p_reason: reason,
    p_effective_date: effectiveDate,
    p_to_academic_year: toAcademicYear ?? null,
    p_idempotency_key: idempotencyKey ?? null,
  });

  if (error) {
    throw new ClassMovementError(
      "server_error",
      safeError("Failed to move student", error),
      500
    );
  }

  const result = (data ?? null) as MoveStudentRpcResult | null;

  if (!result?.success) {
    throw new ClassMovementError(
      result?.code ?? "move_failed",
      result?.error ?? "Failed to move student.",
      statusFromCode(result?.code)
    );
  }

  if (!result.movement_id) {
    throw new ClassMovementError(
      "invalid_response",
      "Movement completed but no movement id was returned.",
      500
    );
  }

  return {
    movementId: result.movement_id,
    previousClass: toClassSnapshot(result.previous_class),
    currentClass: toClassSnapshot(result.current_class),
    duplicate: Boolean(result.duplicate),
  };
}

export async function getStudentMovements(
  studentId: string,
  supabase: SupabaseClient
): Promise<StudentMovementItem[]> {

  const { data, error } = await supabase
    .from("student_class_movements")
    .select(
      "id, movement_type, from_class_id, to_class_id, from_academic_year, to_academic_year, reason, moved_by, effective_date, created_at"
    )
    .eq("student_id", studentId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new ClassMovementError(
      "server_error",
      safeError("Failed to fetch movement history", error),
      500
    );
  }

  const rows = (data ?? []) as StudentClassMovementRow[];
  if (rows.length === 0) {
    return [];
  }

  const classIds = Array.from(
    new Set(rows.flatMap((row) => [row.from_class_id, row.to_class_id]))
  );
  const actorIds = Array.from(new Set(rows.map((row) => row.moved_by)));

  const classMap = new Map<string, ClassRow>();
  const actorMap = new Map<string, ActorRow>();

  if (classIds.length > 0) {
    const { data: classesData, error: classesError } = await supabase
      .from("classes")
      .select("id, name, section, academic_year")
      .in("id", classIds);

    if (classesError) {
      throw new ClassMovementError(
        "server_error",
        safeError("Failed to fetch classes for movement history", classesError),
        500
      );
    }

    for (const cls of (classesData ?? []) as ClassRow[]) {
      classMap.set(cls.id, cls);
    }
  }

  if (actorIds.length > 0) {
    const { data: actorsData, error: actorsError } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", actorIds);

    if (actorsError) {
      throw new ClassMovementError(
        "server_error",
        safeError("Failed to fetch actors for movement history", actorsError),
        500
      );
    }

    for (const actor of (actorsData ?? []) as ActorRow[]) {
      actorMap.set(actor.id, actor);
    }
  }

  return rows.map((row) => {
    const fromClass = classMap.get(row.from_class_id);
    const toClass = classMap.get(row.to_class_id);
    const actor = actorMap.get(row.moved_by);

    return {
      movementId: row.id,
      type: row.movement_type,
      fromClass: {
        id: row.from_class_id,
        name: fromClass?.name ?? "",
        section: fromClass?.section ?? "",
        academicYear: row.from_academic_year,
      },
      toClass: {
        id: row.to_class_id,
        name: toClass?.name ?? "",
        section: toClass?.section ?? "",
        academicYear: row.to_academic_year,
      },
      reason: row.reason,
      effectiveDate: row.effective_date,
      createdAt: row.created_at,
      actor: {
        id: row.moved_by,
        fullName: actor?.full_name ?? "",
      },
    };
  });
}
