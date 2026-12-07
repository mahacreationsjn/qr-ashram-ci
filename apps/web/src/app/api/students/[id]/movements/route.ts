import { NextResponse } from "next/server";
import { checkAccessFromRequest } from "@/lib/rbac";
import { ClassMovementError, getStudentMovements } from "@/lib/data/class-movements";
import { createClientForRequest } from "@/lib/supabase/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await checkAccessFromRequest(request, "school_admin", "teacher", "staff", "platform_admin");
  if ("error" in access) {
    const status = access.error === "Not authenticated." ? 401 : 403;
    return NextResponse.json({ error: access.error }, { status });
  }

  const { id } = await params;
  const supabase = await createClientForRequest(request);

  try {
    const items = await getStudentMovements(id, supabase);
    return NextResponse.json({ items });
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
