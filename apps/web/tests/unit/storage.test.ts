// @vitest-environment node

import sharp from "sharp";
import { expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/rbac";
import { deleteFile, sanitizeImage, uploadFile } from "@/lib/storage";

const { from, upload } = vi.hoisted(() => {
  const upload = vi.fn().mockResolvedValue({ error: null });
  return { upload, from: vi.fn(() => ({ upload })) };
});

vi.mock("@supabase/storage-js", () => ({ StorageClient: class { from = from; } }));
vi.mock("@/lib/supabase/env", () => ({
  getSupabaseStorageUrl: () => "https://storage.example.invalid",
  getSupabaseServiceRoleKey: () => undefined,
  getSupabaseAnonKey: () => "test-key",
}));

const ctx: AuthContext = {
  tenantId: "tenant",
  userId: "user",
  profileId: "profile",
  role: "school_admin",
  fullName: "Test User",
};

it.each(["", ".", "..", "a/b", "a\\b", "a\0b", "file name", "%2e%2e"])(
  "rejects unsafe upload segment %j before contacting storage",
  async (segment) => {
    const file = new File(["%PDF-1.7"], "file.pdf", { type: "application/pdf" });
    expect(await uploadFile(ctx, "certificates", [segment], file))
      .toEqual({ path: "", error: "Invalid storage path." });
    expect(from).not.toHaveBeenCalled();
  }
);

it.each(["other/file.jpg", "tenant/../file.jpg"])("rejects unsafe deletion path %j", async (path) => {
  expect(await deleteFile(ctx, "profile-images", path)).toEqual({ error: "Invalid storage path." });
  expect(from).not.toHaveBeenCalled();
});

it("strips EXIF when sanitizing and uploading a JPEG", async () => {
  const original = await sharp({ create: { width: 4, height: 2, channels: 3, background: "white" } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Artist: "Test Artist" } }, orientation: 6 })
    .toBuffer();
  expect((await sharp(original).metadata()).exif).toBeDefined();

  const file = new File([new Uint8Array(original)], "photo.jpg", { type: "image/jpeg" });
  const sanitized = await sanitizeImage(file, file.type);
  expect(await sharp(await sanitized.arrayBuffer()).metadata()).toMatchObject({ width: 2, height: 4 });
  expect((await sharp(await sanitized.arrayBuffer()).metadata()).exif).toBeUndefined();

  expect(await uploadFile(ctx, "profile-images", ["photo.jpg"], file)).toEqual({ path: "tenant/photo.jpg" });
  expect(upload).toHaveBeenCalledWith("tenant/photo.jpg", expect.any(File), { upsert: true });
  const uploaded = upload.mock.calls[0][1] as File;
  expect((await sharp(await uploaded.arrayBuffer()).metadata()).exif).toBeUndefined();
});

it("rejects SVG and corrupt JPEG uploads", async () => {
  from.mockClear();
  const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
  expect((await uploadFile(ctx, "school-assets", ["logo.svg"], svg)).error).toContain("Unsupported file type");
  const jpeg = new File([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)], "photo.jpg", { type: "image/jpeg" });
  await expect(sanitizeImage(jpeg, jpeg.type)).rejects.toThrow("Image could not be read.");
  expect(await uploadFile(ctx, "profile-images", ["photo.jpg"], jpeg))
    .toEqual({ path: "", error: "Image could not be read." });
  expect(from).not.toHaveBeenCalled();
});
