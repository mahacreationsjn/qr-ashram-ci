// @vitest-environment node

import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/storage/[...path]/route";

const mocks = vi.hoisted(() => {
  const profile = { maybeSingle: vi.fn() };
  const reference = { maybeSingle: vi.fn() };
  const query = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), limit: vi.fn() };
  const state = { actorLookup: false };
  return {
    state,
    profile,
    reference,
    query,
    getUser: vi.fn(),
    from: vi.fn(),
    download: vi.fn(),
    recordAudit: vi.fn(),
  };
});

vi.mock("@supabase/storage-js", () => ({
  StorageClient: class { from() { return { download: mocks.download }; } },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from }),
}));
vi.mock("@/lib/audit", () => ({ recordAudit: mocks.recordAudit }));
vi.mock("@/lib/supabase/env", () => ({
  getSupabaseStorageUrl: () => "https://storage.example.invalid",
  getSupabaseServiceRoleKey: () => undefined,
  getSupabaseAnonKey: () => "test-key",
}));

function fetchPath(...path: string[]) {
  return GET(new NextRequest("http://localhost/api/storage"), { params: Promise.resolve({ path }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user", app_metadata: { tenant_id: "tenant" } } } });
  // from() starts a new query; a query filtered by user_id is the S2 actor
  // lookup, any other query is the owner-row (reference) lookup.
  mocks.from.mockImplementation(() => {
    mocks.state.actorLookup = false;
    return mocks.query;
  });
  mocks.query.select.mockReturnValue(mocks.query);
  mocks.query.is.mockReturnValue(mocks.query);
  mocks.query.eq.mockImplementation((column: string) => {
    if (column === "user_id") mocks.state.actorLookup = true;
    return mocks.query;
  });
  mocks.query.limit.mockImplementation(() => (mocks.state.actorLookup ? mocks.profile : mocks.reference));
  mocks.reference.maybeSingle.mockResolvedValue({ data: { id: "reference" }, error: null });
  mocks.profile.maybeSingle.mockResolvedValue({ data: { id: "actor" }, error: null });
  mocks.download.mockResolvedValue({ data: new Blob(["test"], { type: "application/pdf" }), error: null });
});

it.each(["", ".", "..", "nested/../file", "file\\name", "file\0name"])("rejects unsafe route segment %j", async (segment) => {
  expect((await fetchPath("profile-images", "tenant", segment)).status).toBe(400);
  expect(mocks.getUser).not.toHaveBeenCalled();
});

it("uses the verified tenant even when the dev tenant override is set", async () => {
  vi.stubEnv("NEXT_PUBLIC_DEV_TENANT_ID", "other");
  try {
    expect((await fetchPath("profile-images", "other", "image.jpg")).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([null, { code: "42501" }])("returns 404 for a missing or unreadable owner row (%j)", async (error) => {
  mocks.reference.maybeSingle.mockResolvedValue({ data: null, error });
  const response = await fetchPath("profile-images", "tenant", "users", "image.jpg");
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "File not found" });
  expect(mocks.from).toHaveBeenCalledWith("profiles");
  expect(mocks.query.select).toHaveBeenCalledWith("id");
  expect(mocks.query.eq).toHaveBeenCalledWith("photo_path", "tenant/users/image.jpg");
  expect(mocks.query.limit).toHaveBeenCalledWith(1);
  expect(mocks.download).not.toHaveBeenCalled();
});

it("returns the same 404 when a visible school logo path is missing from storage", async () => {
  mocks.download.mockResolvedValue({ data: null, error: { message: "Missing object" } });
  const response = await fetchPath("school-assets", "tenant", "missing.jpg");
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "File not found" });
  expect(mocks.from).toHaveBeenCalledWith("schools");
  expect(mocks.query.eq).toHaveBeenCalledWith("logo_path", "tenant/missing.jpg");
});

it.each([
  ["application/pdf", "application/pdf", "attachment"],
  ["image/png", "image/png", "inline"],
  ["image/svg+xml", "application/octet-stream", "attachment"],
])("sets safe certificate headers for %s and audits the bucket", async (mime, contentType, disposition) => {
  mocks.download.mockResolvedValue({ data: new Blob(["test"], { type: mime }), error: null });
  const response = await fetchPath("certificates", "tenant", "document.pdf");
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("test");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("Content-Type")).toBe(contentType);
  expect(response.headers.get("Content-Disposition")).toBe(disposition);
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(mocks.from).toHaveBeenCalledWith("student_documents");
  expect(mocks.query.eq).toHaveBeenCalledWith("file_url", "tenant/document.pdf");
  expect(mocks.recordAudit).toHaveBeenCalledWith(
    { tenantId: "tenant", userId: "user", profileId: "actor" },
    { action: "storage.download", entityType: "student_document", metadata: { bucket: "certificates" } },
  );
});

it("serves a visible profile image with a short private cache lifetime", async () => {
  mocks.download.mockResolvedValue({ data: new Blob(["test"], { type: "image/jpeg" }), error: null });
  const response = await fetchPath("profile-images", "tenant", "photo.jpg");
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, max-age=300");
  expect(response.headers.get("Content-Disposition")).toBe("inline");
  expect(mocks.recordAudit).not.toHaveBeenCalled();
});

it("checks for an ACTIVE, not-deleted profile in the path tenant before using the service key", async () => {
  const response = await fetchPath("profile-images", "tenant", "photo.jpg");
  expect(response.status).toBe(200);
  expect(mocks.query.eq).toHaveBeenCalledWith("user_id", "user");
  expect(mocks.query.eq).toHaveBeenCalledWith("tenant_id", "tenant");
  expect(mocks.query.eq).toHaveBeenCalledWith("status", "ACTIVE");
  expect(mocks.query.is).toHaveBeenCalledWith("deleted_at", null);
});

it.each([
  ["inactive or deleted (no row)", { data: null, error: null }],
  ["unreadable", { data: null, error: { code: "42501" } }],
])("returns 403 and never downloads when the caller's profile is %s (S2)", async (_kind, result) => {
  mocks.profile.maybeSingle.mockResolvedValue(result);
  const response = await fetchPath("certificates", "tenant", "document.pdf");
  expect(response.status).toBe(403);
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.recordAudit).not.toHaveBeenCalled();
});

it("returns 401 and never downloads when the session cannot be verified", async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid JWT" } });
  const response = await fetchPath("certificates", "tenant", "document.pdf");
  expect(response.status).toBe(401);
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.download).not.toHaveBeenCalled();
});
