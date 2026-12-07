"use server";

import { createClient } from "@/lib/supabase/server";
import { checkAccess, getAuthContext, safeError, demoWriteGuard } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { uploadFile, deleteFile, validateUpload } from "@/lib/storage";
import { revalidatePath } from "next/cache";

const ALLOWED_TYPES = [
  "marksheet",
  "transfer_certificate",
  "birth_certificate",
  "id_proof",
  "medical_certificate",
  "other",
] as const;

export interface DocumentRecord {
  id: string;
  document_type: string;
  file_name: string;
  file_url: string;
  file_size: number | null;
  uploaded_at: string;
  uploaded_by_name: string;
}

// @validator:skip-zod
export async function uploadStudentDocument(
  formData: FormData
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  // Student documents (ID proofs, certificates) are admin-only (M1-1; the database enforces it too).
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const file = formData.get("file") as File | null;
  const studentId = formData.get("studentId") as string | null;
  const documentType = formData.get("documentType") as string | null;

  if (!file || !studentId || !documentType) {
    return { error: "Missing required fields." };
  }

  if (!ALLOWED_TYPES.includes(documentType as (typeof ALLOWED_TYPES)[number])) {
    return { error: "Invalid document type." };
  }

  if (file.size > 10 * 1024 * 1024) {
    return { error: "File must be under 10 MB." };
  }

  const mimeError = validateUpload("certificates", file);
  if (mimeError) return { error: mimeError };

  const supabase = await createClient();

  // Generate a document ID for the path
  const docId = crypto.randomUUID();
  const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
  const sanitizedName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

  const result = await uploadFile(
    ctx,
    "certificates",
    ["students", studentId, `${docId}.${ext}`],
    file
  );
  if (result.error) {
    return { error: safeError("Document upload failed", { message: result.error }) };
  }

  const { error } = await supabase.from("student_documents").insert({
    id: docId,
    tenant_id: ctx.tenantId,
    student_id: studentId,
    document_type: documentType,
    file_url: result.path,
    file_name: sanitizedName,
    file_size: file.size,
    uploaded_by: ctx.profileId,
  });

  if (error) {
    // Clean up uploaded file on DB failure
    await deleteFile(ctx, "certificates", result.path);
    return { error: safeError("Failed to save document record", error) };
  }

  await recordAudit(ctx, {
    action: "student.document.uploaded",
    entityType: "student_document",
    entityId: docId,
    metadata: { student_id: studentId, document_type: documentType },
  });

  revalidatePath(`/dashboard/students/${studentId}`);
  return {};
}

export async function deleteStudentDocument(
  documentId: string,
  studentId: string
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const supabase = await createClient();

  // Get document to find storage path
  const { data: doc } = await supabase
    .from("student_documents")
    .select("file_url")
    .eq("id", documentId)
    .eq("tenant_id", ctx.tenantId)
    .single();

  if (!doc) return { error: "Document not found." };

  // Delete from storage
  await deleteFile(ctx, "certificates", doc.file_url);

  // Delete DB record
  const { error } = await supabase
    .from("student_documents")
    .delete()
    .eq("id", documentId)
    .eq("tenant_id", ctx.tenantId);

  if (error) return { error: safeError("Failed to delete document", error) };

  await recordAudit(ctx, {
    action: "student.document.deleted",
    entityType: "student_document",
    entityId: documentId,
    metadata: { student_id: studentId },
  });

  revalidatePath(`/dashboard/students/${studentId}`);
  return {};
}

// @validator:read-only
export async function getStudentDocuments(
  studentId: string
): Promise<DocumentRecord[]> {
  const authCtx = await getAuthContext();
  if (!authCtx) return [];
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("student_documents")
    .select(
      `id, document_type, file_name, file_url, file_size, uploaded_at,
       uploaded_by_profile:profiles!student_documents_uploaded_by_fkey ( full_name )`
    )
    .eq("student_id", studentId)
    .order("uploaded_at", { ascending: false });

  if (error) return [];

  return (data ?? []).map((d: Record<string, unknown>) => ({
    id: d.id as string,
    document_type: d.document_type as string,
    file_name: d.file_name as string,
    file_url: d.file_url as string,
    file_size: d.file_size as number | null,
    uploaded_at: d.uploaded_at as string,
    uploaded_by_name:
      (d.uploaded_by_profile as { full_name: string } | null)?.full_name ?? "Unknown",
  }));
}
