// AUDIT-TKT-004: Magic-byte MIME detection tests
// validateUploadMagic() must reject spoofed files and pass genuine ones.

import { describe, test, expect, vi, beforeEach } from "vitest";
import { validateUpload, validateUploadMagic } from "@/lib/storage";

// ─── Mock file-type ───

const mockFileTypeFromBuffer = vi.fn();
vi.mock("file-type", () => ({
  fileTypeFromBuffer: (...args: unknown[]) => mockFileTypeFromBuffer(...args),
}));

// ─── Helpers ───

function makeFile(content: string, mimeType: string, fileName = "test.file"): File {
  return new File([content], fileName, { type: mimeType });
}

// ─── Tests ───

describe("validateUploadMagic — MIME spoofing detection (AUDIT-TKT-004)", () => {
  beforeEach(() => vi.clearAllMocks());

  // Acceptance criterion 1: PDF content with Content-Type: image/jpeg → error
  test("PDF uploaded as image/jpeg is rejected (magic byte mismatch)", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "pdf", mime: "application/pdf" });
    const file = makeFile("%PDF-1.4 spoofed", "image/jpeg", "payload.jpg");
    const result = await validateUploadMagic("profile-images", file);
    expect(result).toContain("application/pdf");
    expect(result).not.toBeNull();
  });

  // Acceptance criterion 2: Real JPEG with Content-Type: image/jpeg → passes
  test("genuine JPEG passes magic byte check", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "jpg", mime: "image/jpeg" });
    const file = makeFile("\xFF\xD8\xFF real image data", "image/jpeg", "photo.jpg");
    const result = await validateUploadMagic("profile-images", file);
    expect(result).toBeNull();
  });

  // JPEG passes for certificates bucket
  test("genuine JPEG passes for certificates bucket", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "jpg", mime: "image/jpeg" });
    const file = makeFile("jpeg-data", "image/jpeg", "cert.jpg");
    const result = await validateUploadMagic("certificates", file);
    expect(result).toBeNull();
  });

  // PDF passes for certificates bucket
  test("genuine PDF passes for certificates bucket", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "pdf", mime: "application/pdf" });
    const file = makeFile("%PDF-1.4", "application/pdf", "report.pdf");
    const result = await validateUploadMagic("certificates", file);
    expect(result).toBeNull();
  });

  // PDF rejected for profile-images (PDF not in allowedTypes)
  test("PDF is rejected for profile-images bucket", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "pdf", mime: "application/pdf" });
    const file = makeFile("%PDF-1.4", "image/jpeg", "evil.jpg");
    const result = await validateUploadMagic("profile-images", file);
    expect(result).not.toBeNull();
    expect(result).toContain("application/pdf");
  });

  // Executable disguised as PNG
  test("executable disguised as PNG is rejected", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "exe", mime: "application/x-msdownload" });
    const file = makeFile("MZ\x90\x00", "image/png", "logo.png");
    const result = await validateUploadMagic("profile-images", file);
    expect(result).not.toBeNull();
    expect(result).toContain("application/x-msdownload");
  });

  // Genuine PNG passes for school-assets
  test("genuine PNG passes for school-assets bucket", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "png", mime: "image/png" });
    const file = makeFile("\x89PNG\r\n\x1a\n", "image/png", "logo.png");
    const result = await validateUploadMagic("school-assets", file);
    expect(result).toBeNull();
  });

  // SVG is disabled for school assets.
  test("SVG with XML content is rejected", async () => {
    mockFileTypeFromBuffer.mockResolvedValue(undefined);
    const file = makeFile('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', "image/svg+xml", "icon.svg");
    expect(validateUpload("school-assets", file)).toContain("Unsupported file type");
    expect(await validateUploadMagic("school-assets", file)).not.toBeNull();
  });

  // SVG: file-type returns undefined — non-XML binary content → rejected
  test("binary file as image/svg+xml is rejected even when file-type returns undefined", async () => {
    mockFileTypeFromBuffer.mockResolvedValue(undefined);
    const file = makeFile("\x00\x01\x02binary", "image/svg+xml", "evil.svg");
    const result = await validateUploadMagic("school-assets", file);
    expect(result).not.toBeNull();
  });

  // SVG not allowed in certificates bucket — file-type returns undefined → rejected
  test("SVG upload rejected in certificates bucket (svg not in allowedTypes)", async () => {
    mockFileTypeFromBuffer.mockResolvedValue(undefined);
    const file = makeFile("<svg/>", "image/svg+xml", "cert.svg");
    const result = await validateUploadMagic("certificates", file);
    expect(result).not.toBeNull();
  });

  // Unrecognized binary (no magic bytes) → rejected
  test("unrecognized binary content is rejected when file-type returns undefined", async () => {
    mockFileTypeFromBuffer.mockResolvedValue(undefined);
    const file = makeFile("\x00\x00\x00\x00", "image/jpeg", "unknown.jpg");
    const result = await validateUploadMagic("profile-images", file);
    expect(result).not.toBeNull();
    expect(result).toContain("could not be verified");
  });

  // WEBP passes for school-assets
  test("genuine WEBP passes for school-assets bucket", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "webp", mime: "image/webp" });
    const file = makeFile("RIFFxxxxWEBP", "image/webp", "banner.webp");
    const result = await validateUploadMagic("school-assets", file);
    expect(result).toBeNull();
  });

  // JavaScript file disguised as PDF
  test("JavaScript file disguised as PDF is rejected for certificates", async () => {
    mockFileTypeFromBuffer.mockResolvedValue({ ext: "js", mime: "application/javascript" });
    const file = makeFile("alert(1)", "application/pdf", "legit.pdf");
    const result = await validateUploadMagic("certificates", file);
    expect(result).not.toBeNull();
    expect(result).toContain("application/javascript");
  });
});
