import { NextRequest, NextResponse } from "next/server";
import { StorageClient } from "@supabase/storage-js";
import { recordAudit } from "@/lib/audit";
import { BUCKET_LIMITS } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";
import {
  getSupabaseAnonKey,
  getSupabaseServiceRoleKey,
  getSupabaseStorageUrl,
  getSupabaseUrl,
} from "@/lib/supabase/env";

/**
 * Proxies file downloads from Supabase Storage to the browser.
 * The storage container is not exposed publicly, so this route
 * acts as a gateway.  Requires an authenticated session.
 *
 * Usage: /api/storage/[bucket]/[tenantId]/[...rest]
 */

const STORAGE_REFERENCES = {
  "profile-images": { table: "profiles", column: "photo_path" },
  certificates: { table: "student_documents", column: "file_url" },
  "school-assets": { table: "schools", column: "logo_path" },
} as const;

function isAllowedBucket(bucket: string): bucket is keyof typeof STORAGE_REFERENCES {
  return Object.hasOwn(STORAGE_REFERENCES, bucket);
}

function fileNotFound() {
  return NextResponse.json({ error: "File not found" }, { status: 404 });
}

function storageDownloadClient() {
  const url = getSupabaseStorageUrl() ?? `${getSupabaseUrl()}/storage/v1`;
  const key = getSupabaseServiceRoleKey() ?? getSupabaseAnonKey();
  return new StorageClient(url, {
    Authorization: `Bearer ${key}`,
    apikey: key,
  });
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;
  if (!path || path.length < 3 || path.some(
    (segment) => !segment || segment === "." || segment === ".." || segment.includes("/") || segment.includes("\\") || segment.includes("\0")
  )) {
    return NextResponse.json({ error: "Invalid path" }, { status: 400 });
  }

  const [bucket, ...rest] = path;
  const filePath = rest.join("/");

  // Validate bucket name
  if (!isAllowedBucket(bucket)) {
    return NextResponse.json({ error: "Invalid bucket" }, { status: 400 });
  }

  // Authenticate: require valid session
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Tenant isolation: the first path segment is the tenant ID.
  // Verify it matches the user's tenant.
  const userTenantId = user.app_metadata?.tenant_id;
  const pathTenantId = rest[0];
  if (!pathTenantId || pathTenantId !== userTenantId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // S2: the caller must have an ACTIVE profile in this tenant, read from the
  // database now, before the service key touches storage.
  const { data: actor, error: actorError } = await supabase
    .from("profiles")
    .select("id")
    .eq("user_id", user.id)
    .eq("tenant_id", pathTenantId)
    .eq("status", "ACTIVE")
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  if (actorError || !actor) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { table, column } = STORAGE_REFERENCES[bucket];
  const { data: reference, error: referenceError } = await supabase
    .from(table)
    .select("id")
    .eq(column, filePath)
    .limit(1)
    .maybeSingle();

  if (referenceError || !reference) return fileNotFound();

  const storage = storageDownloadClient();
  const { data, error } = await storage
    .from(bucket)
    .download(filePath);

  if (error || !data) return fileNotFound();

  const contentType = BUCKET_LIMITS[bucket].allowedTypes.includes(data.type)
    ? data.type
    : "application/octet-stream";
  const isCertificate = bucket === "certificates";
  const arrayBuffer = await data.arrayBuffer();

  if (isCertificate) {
    await recordAudit(
      { tenantId: pathTenantId, userId: user.id, profileId: actor.id },
      { action: "storage.download", entityType: "student_document", metadata: { bucket } }
    );
  }

  return new NextResponse(arrayBuffer, {
    headers: {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": isCertificate ? "private, no-store" : "private, max-age=300",
      "Content-Disposition": isCertificate && !contentType.startsWith("image/") ? "attachment" : "inline",
      "Content-Length": String(arrayBuffer.byteLength),
    },
  });
}
