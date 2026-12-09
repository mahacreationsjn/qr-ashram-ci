import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  changeStudentLifecycle,
  StudentLifecycleError,
  type EnrollmentStatus,
} from "@/lib/data/student-lifecycle";
import { checkAccessFromRequest, demoWriteGuard } from "@/lib/rbac";
import { createClientForRequest } from "@/lib/supabase/server";

const lifecycleBodySchema = z
  .object({
    targetStatus: z.enum(["ACTIVE", "LEFT", "SUSPENDED"]),
    reason: z.string().trim().max(500, "reason is too long").optional().default(""),
    effectiveDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "effectiveDate must be YYYY-MM-DD")
      .optional(),
  })
  .superRefine((value, ctx) => {
    const requiresReason = value.targetStatus === "LEFT" || value.targetStatus === "SUSPENDED";
    if (requiresReason && value.reason.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "reason is required for LEFT and SUSPENDED transitions",
      });
    }
  });

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  console.info("LIFECYCLE API HIT", { path: request.nextUrl.pathname });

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

  const parsed = lifecycleBodySchema.safeParse(body);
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

  const targetStatus = parsed.data.targetStatus as EnrollmentStatus;
  const reason = parsed.data.reason.trim();
  const effectiveDate = parsed.data.effectiveDate ?? todayIsoDate();

  try {
    const result = await changeStudentLifecycle(
      id,
      targetStatus,
      reason,
      effectiveDate,
      supabase,
      access.ctx.tenantId,
      idempotencyKey
    );

    return NextResponse.json(
      {
        success: true,
        previousStatus: result.previousStatus,
        currentStatus: result.currentStatus,
        effectiveDate: result.effectiveDate,
        classAssignmentCleared: result.classAssignmentCleared,
        duplicate: result.duplicate ?? false,
      },
      { status: result.duplicate ? 200 : 201 }
    );
  } catch (error) {
    if (error instanceof StudentLifecycleError) {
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