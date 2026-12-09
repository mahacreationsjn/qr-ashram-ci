import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkAccessFromRequest, demoWriteGuard } from "@/lib/rbac";
import { ClassMovementError, moveStudent } from "@/lib/data/class-movements";
import { createClientForRequest } from "@/lib/supabase/server";

const moveBodySchema = z
  .object({
    type: z.enum(["SECTION_CHANGE", "CLASS_CHANGE", "ACADEMIC_PROMOTION"]),
    targetClassId: z.string().uuid("targetClassId must be a valid UUID"),
    reason: z.string().trim().min(1, "reason is required").max(500, "reason is too long"),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "effectiveDate must be YYYY-MM-DD"),
    toAcademicYear: z
      .string()
      .regex(/^\d{4}-\d{2}$/, "toAcademicYear must match YYYY-YY")
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === "ACADEMIC_PROMOTION" && !value.toAcademicYear) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["toAcademicYear"],
        message: "toAcademicYear is required for academic promotion",
      });
    }

    if (value.type !== "ACADEMIC_PROMOTION" && value.toAcademicYear) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["toAcademicYear"],
        message: "toAcademicYear is only allowed for academic promotion",
      });
    }
  });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) {
    return NextResponse.json({ error: demoBlock }, { status: 403 });
  }

  const access = await checkAccessFromRequest(request, "school_admin", "platform_admin");
  if ("error" in access) {
    const status = access.error === "Not authenticated." ? 401 : 403;
    return NextResponse.json({ error: access.error }, { status });
  }

  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = moveBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  const idempotencyKey = request.headers.get("x-idempotency-key")?.trim() || undefined;
  const supabase = await createClientForRequest(request);

  try {
    const result = await moveStudent(
      id,
      parsed.data.type,
      parsed.data.targetClassId,
      parsed.data.reason,
      parsed.data.effectiveDate,
      supabase,
      parsed.data.toAcademicYear,
      idempotencyKey
    );

    return NextResponse.json(
      {
        movementId: result.movementId,
        previousClass: result.previousClass,
        currentClass: result.currentClass,
        duplicate: result.duplicate ?? false,
      },
      { status: result.duplicate ? 200 : 201 }
    );
  } catch (error) {
    if (error instanceof ClassMovementError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
        },
        { status: error.status }
      );
    }

    return NextResponse.json(
      {
        error: "Unexpected server error",
        code: "server_error",
      },
      { status: 500 }
    );
  }
}
