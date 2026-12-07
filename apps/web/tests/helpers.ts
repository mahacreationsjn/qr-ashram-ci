// Shared test helpers for server action tests
// Provides mock factories for Supabase client and AuthContext

import { vi } from "vitest";
import type { AuthContext } from "@/lib/rbac";

// ─── Auth Context Factories ───

export function makeAdminCtx(overrides?: Partial<AuthContext>): AuthContext {
  return {
    userId: "user-admin",
    profileId: "profile-admin",
    tenantId: "tenant-001",
    role: "school_admin",
    fullName: "Test Admin",
    ...overrides,
  };
}

export function makeTeacherCtx(overrides?: Partial<AuthContext>): AuthContext {
  return {
    userId: "user-teacher",
    profileId: "profile-teacher",
    tenantId: "tenant-001",
    role: "teacher",
    fullName: "Test Teacher",
    ...overrides,
  };
}

export function makeParentCtx(overrides?: Partial<AuthContext>): AuthContext {
  return {
    userId: "user-parent",
    profileId: "profile-parent",
    tenantId: "tenant-001",
    role: "parent",
    fullName: "Test Parent",
    ...overrides,
  };
}

// ─── Mock Supabase Query Chain Builder ───

export type MockChain = {
  select: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  in: ReturnType<typeof vi.fn>;
  is: ReturnType<typeof vi.fn>;
  single: ReturnType<typeof vi.fn>;
};

/**
 * Creates a fluent Supabase mock chain that resolves to given data.
 * Usage: mockFrom.mockReturnValue(mockChain({ data: [...], error: null }))
 */
export function mockChain(result: { data?: unknown; error?: unknown; count?: number }) {
  const chain: Record<string, unknown> = {};

  const self = () =>
    new Proxy(chain, {
      get(_target, prop) {
        if (prop === "then") return undefined; // prevent Promise detection
        if (typeof prop !== "string") return undefined;
        // Terminal methods
        if (prop === "single") return vi.fn().mockResolvedValue(result);
        // Return self for chaining
        return vi.fn().mockReturnValue(self());
      },
    });

  return self();
}

// ─── FormData Builder ───

export function buildFormData(fields: Record<string, string | File>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    fd.set(key, value);
  }
  return fd;
}
