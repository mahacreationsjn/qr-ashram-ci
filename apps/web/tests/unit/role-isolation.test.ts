// Role-isolation tests for /internal/* routes
// Verifies: school_admin, teacher, staff, parent, student are ALL blocked from internal routes
// Verifies: platform_admin and internal_operator ARE allowed

import { describe, it, expect } from "vitest";
import { hasPermission } from "@/lib/rbac";

const INTERNAL_ROUTES = [
  "/internal",
  "/internal/analytics",
  "/internal/onboarding",
  "/internal/payments",
  "/internal/crm",
  "/internal/support",
  "/internal/flags",
];

const BLOCKED_ROLES = [
  "school_admin",
  "teacher",
  "staff",
  "parent",
  "student",
] as const;

const ALLOWED_ROLES = ["platform_admin", "internal_operator"] as const;

describe("Role isolation — /internal/* routes", () => {
  for (const role of BLOCKED_ROLES) {
    for (const route of INTERNAL_ROUTES) {
      it(`blocks ${role} from ${route}`, () => {
        expect(hasPermission(role, route)).toBe(false);
      });
    }
  }

  for (const role of ALLOWED_ROLES) {
    for (const route of INTERNAL_ROUTES) {
      it(`allows ${role} on ${route}`, () => {
        expect(hasPermission(role, route)).toBe(true);
      });
    }
  }
});

describe("Role isolation — /dashboard routes", () => {
  const DASHBOARD_ACCESS: Record<string, string[]> = {
    "/dashboard": ["school_admin", "teacher", "staff"],
    "/dashboard/students": ["school_admin", "teacher"],
    "/dashboard/students/new": ["school_admin"],
    "/dashboard/staff": ["school_admin", "teacher", "staff"],
    "/dashboard/staff/new": ["school_admin"],
    "/dashboard/attendance": ["school_admin", "teacher"],
    "/dashboard/fees": ["school_admin"],
    "/dashboard/fees/create": ["school_admin"],
    "/dashboard/communications": ["school_admin"],
    "/dashboard/settings": ["school_admin"],
    "/dashboard/billing": ["school_admin"],
    "/dashboard/audit": ["school_admin"],
  };

  for (const [route, allowedRoles] of Object.entries(DASHBOARD_ACCESS)) {
    for (const role of allowedRoles) {
      it(`allows ${role} on ${route}`, () => {
        expect(hasPermission(role as Parameters<typeof hasPermission>[0], route)).toBe(true);
      });
    }
  }

  // Verify blocked combinations (regression check)
  const DASHBOARD_BLOCKED: Array<[string, string]> = [
    ["/dashboard/students/new", "teacher"],
    ["/dashboard/fees", "teacher"],
    ["/dashboard/fees/create", "teacher"],
    ["/dashboard/settings", "teacher"],
    ["/dashboard/billing", "teacher"],
    ["/dashboard/audit", "teacher"],
    ["/dashboard/students", "staff"],
    ["/dashboard/attendance", "staff"],
    ["/dashboard/fees", "staff"],
    ["/dashboard/communications", "staff"],
    ["/dashboard/settings", "staff"],
    ["/dashboard", "parent"],
    ["/dashboard", "student"],
  ];

  for (const [route, role] of DASHBOARD_BLOCKED) {
    it(`blocks ${role} from ${route}`, () => {
      expect(hasPermission(role as Parameters<typeof hasPermission>[0], route)).toBe(false);
    });
  }

  // internal_operator must NOT access dashboard routes
  it("blocks internal_operator from /dashboard", () => {
    expect(hasPermission("internal_operator", "/dashboard")).toBe(false);
  });

  it("blocks internal_operator from /dashboard/students", () => {
    expect(hasPermission("internal_operator", "/dashboard/students")).toBe(false);
  });

  it("blocks internal_operator from /dashboard/settings", () => {
    expect(hasPermission("internal_operator", "/dashboard/settings")).toBe(false);
  });
});
