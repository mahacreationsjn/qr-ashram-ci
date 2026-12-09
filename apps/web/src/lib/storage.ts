// Storage helpers — upload, download, delete files from Supabase Storage
// Uses the storage container directly (Traefik does not proxy /storage/v1).
// Service role key bypasses storage RLS; RBAC is enforced at the action layer.

import sharp from "sharp";
import { fileTypeFromBuffer } from "file-type";
import { StorageClient } from "@supabase/storage-js";
import type { AuthContext } from "@/lib/rbac";
import { serviceKeyFetch } from "@/lib/supabase/admin";
import {
  getSupabaseServiceRoleKey,
  getSupabaseStorageUrl,
  getSupabaseUrl,
} from "@/lib/supabase/env";

export type StorageBucket = "profile-images" | "certificates" | "school-assets" | "school-document-marks";

// ─── Bucket limits (mirrored from Supabase bucket config) ───

export interface BucketLimits {
  maxSize: number;
  allowedTypes: string[];
}

export const BUCKET_LIMITS: Record<StorageBucket, BucketLimits> = {
  "profile-images": {
    maxSize: 2 * 1024 * 1024,
    allowedTypes: ["image/jpeg", "image/png", "image/webp"],
  },
  certificates: {
    maxSize: 10 * 1024 * 1024,
    allowedTypes: ["application/pdf", "image/jpeg", "image/png"],
  },
  "school-document-marks": {
    maxSize: 5 * 1024 * 1024,
    allowedTypes: ["image/jpeg", "image/png", "image/webp"],
  },
  "school-assets": {
    maxSize: 5 * 1024 * 1024,
    allowedTypes: ["image/jpeg", "image/png", "image/webp"],
  },
};

/** Validate a file against bucket limits before upload. Returns error string or null. */
export function validateUpload(bucket: StorageBucket, file: File): string | null {
  const limits = BUCKET_LIMITS[bucket];
  if (file.size > limits.maxSize) {
    const maxMB = Math.round(limits.maxSize / (1024 * 1024));
    return `File exceeds ${maxMB} MB limit.`;
  }
  if (!limits.allowedTypes.includes(file.type)) {
    const types = limits.allowedTypes
      .map((t) => t.split("/")[1].toUpperCase())
      .join(", ");
    return `Unsupported file type. Allowed: ${types}.`;
  }
  return null;
}

/**
 * Magic-byte MIME detection — validates file content against declared type.
 * Catches MIME spoofing (e.g. an EXE named as image.jpg with Content-Type:image/jpeg).
 * Returns an error string if content does not match, or null if valid.
 */
export async function validateUploadMagic(bucket: StorageBucket, file: File): Promise<string | null> {
  const arrayBuffer = await file.arrayBuffer();
  const detected = await fileTypeFromBuffer(arrayBuffer).catch(() => undefined);
  const limits = BUCKET_LIMITS[bucket];

  if (!detected) {
    return "File content could not be verified. Please upload a supported format.";
  }

  if (detected.mime !== file.type || !limits.allowedTypes.includes(detected.mime)) {
    return `File content does not match declared type. Detected: ${detected.mime}.`;
  }

  return null;
}

/** Re-encode supported images without retaining source metadata. */
export async function sanitizeImage(file: File, mime: string): Promise<File> {
  if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") {
    return file;
  }

  try {
    const image = sharp(await file.arrayBuffer(), { limitInputPixels: 40_000_000 }).rotate();
    if (mime === "image/jpeg") image.jpeg({ quality: 85 });
    else if (mime === "image/webp") image.webp({ quality: 85 });
    else image.png();

    const output = await image.toBuffer();
    return new File([new Uint8Array(output)], file.name, { type: mime });
  } catch {
    throw new Error("Image could not be read.");
  }
}

/** Map storage errors to user-friendly messages */
export function storageErrorMessage(error: unknown): string {
  const msg = (error as { message?: string })?.message?.toLowerCase() ?? "";
  if (msg.includes("mime") || msg.includes("content type") || msg.includes("not allowed"))
    return "Unsupported file type. Please upload a supported format.";
  if (msg.includes("size") || msg.includes("too large") || msg.includes("payload"))
    return "File too large. Please reduce the file size.";
  if (msg.includes("policy") || msg.includes("permission") || msg.includes("denied"))
    return "Permission denied. You don't have access to upload here.";
  if (msg.includes("bucket") || msg.includes("not found"))
    return "Storage configuration error. Please contact support.";
  if (msg.includes("timeout") || msg.includes("network"))
    return "Upload timed out. Please check your connection and try again.";
  return "Upload failed. Please try again or contact support.";
}

/**
 * Create a StorageClient pointed at the storage container.
 * The Supabase JS client adds a /storage/v1 prefix, but the storage
 * container serves routes at root (/bucket, /object/...).
 * Using StorageClient directly avoids that prefix mismatch.
 */
function storageClient() {
  const url = getSupabaseStorageUrl() ?? `${getSupabaseUrl()}/storage/v1`;
  const key = getSupabaseServiceRoleKey();
  return new StorageClient(
    url,
    {
      Authorization: `Bearer ${key}`,
      apikey: key,
    },
    serviceKeyFetch
  );
}

/** Build tenant-scoped storage path */
export function storagePath(
  tenantId: string,
  ...segments: string[]
): string {
  return [tenantId, ...segments].join("/");
}

/** Upload a file to a tenant-scoped bucket. Returns the storage path. */
export async function uploadFile(
  ctx: AuthContext,
  bucket: StorageBucket,
  pathSegments: string[],
  file: File
): Promise<{ path: string; error?: string }> {
  if (pathSegments.length === 0 || [ctx.tenantId, ...pathSegments].some(
    (segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === "." || segment === ".."
  )) {
    return { path: "", error: "Invalid storage path." };
  }

  const validationError = validateUpload(bucket, file) ?? await validateUploadMagic(bucket, file);
  if (validationError) return { path: "", error: validationError };

  let upload: File;
  try {
    upload = await sanitizeImage(file, file.type);
  } catch {
    return { path: "", error: "Image could not be read." };
  }
  const sizeError = validateUpload(bucket, upload);
  if (sizeError) return { path: "", error: sizeError };

  const storage = storageClient();
  const fullPath = storagePath(ctx.tenantId, ...pathSegments);

  const { error } = await storage
    .from(bucket)
    .upload(fullPath, upload, { upsert: true });

  if (error) {
    return { path: "", error: error.message };
  }

  return { path: fullPath };
}

/** Delete a file from storage */
export async function deleteFile(
  ctx: AuthContext,
  bucket: StorageBucket,
  path: string
): Promise<{ error?: string }> {
  if (!path.startsWith(`${ctx.tenantId}/`) || path.split("/").includes("..")) {
    return { error: "Invalid storage path." };
  }
  const storage = storageClient();
  const { error } = await storage.from(bucket).remove([path]);
  if (error) return { error: error.message };
  return {};
}

/** Read an image referenced by a numbered receipt after authorizing its viewer. */
export async function readIssuedSchoolImage(
  ctx: AuthContext,
  kind: "logo" | "signature" | "seal",
  path: string | null
): Promise<Buffer | null> {
  if (!path) return null;
  const prefix = `${ctx.tenantId}/`;
  const relative = path.slice(prefix.length);
  const revisionPrefix = `${kind}/`;
  const isRevision = relative.startsWith(revisionPrefix) &&
    /^[0-9a-f-]{36}\.(png|jpg|webp)$/.test(relative.slice(revisionPrefix.length));
  const isLegacyLogo = kind === "logo" && /^logo\.(png|jpg|webp)$/.test(relative);
  if (!path.startsWith(prefix) || (!isRevision && !isLegacyLogo)) return null;

  const bucket = kind === "logo" ? "school-assets" : "school-document-marks";
  const { data, error } = await storageClient().from(bucket).download(path);
  if (error || !data) throw new Error("Document image unavailable.");
  return Buffer.from(await data.arrayBuffer());
}

/** Return the authenticated proxy URL, which checks access on every request. */
export async function getSignedUrl(
  bucket: StorageBucket,
  path: string,
  _expiresIn = 3600
): Promise<string | null> {
  if (!path || bucket === "school-document-marks") return null;
  // Route through the Next.js API proxy since the storage container
  // is not directly accessible from the browser.
  return `/api/storage/${encodeURIComponent(bucket)}/${path.split("/").map(encodeURIComponent).join("/")}`;
}
