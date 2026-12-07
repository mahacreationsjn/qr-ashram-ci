import { getAuthContext } from "@/lib/rbac";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { BarChart3, Wand2, LifeBuoy, IndianRupee, Users, Flag, ChevronRight } from "lucide-react";

const CONSOLE_NAV = [
  {
    label: "Analytics",
    href: "/internal/analytics",
    icon: BarChart3,
    description: "Read-only platform metrics",
  },
  {
    label: "Onboarding",
    href: "/internal/onboarding",
    icon: Wand2,
    description: "School setup wizard",
  },
  {
    label: "Support",
    href: "/internal/support",
    icon: LifeBuoy,
    description: "File a support ticket",
  },
  {
    label: "Payments",
    href: "/internal/payments",
    icon: IndianRupee,
    description: "Reconciliation & billing",
  },
  {
    label: "CRM",
    href: "/internal/crm",
    icon: Users,
    description: "Leads & school pipeline",
  },
  {
    label: "Feature Flags",
    href: "/internal/flags",
    icon: Flag,
    description: "Per-tenant flags",
  },
];

export default async function InternalConsoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");

  // RBAC gate — platform_admin and internal_operator only
  if (ctx.role !== "platform_admin" && ctx.role !== "internal_operator") notFound();

  // Feature-flag gate. Only platform_admin and internal_operator get past the
  // role gate above, and both are always allowed, so the flag lookup below is
  // not reached today. The role comes from the database (getAuthContext).
  const enabled =
    ctx.role === "platform_admin" ||
    ctx.role === "internal_operator" ||
    (await isFeatureEnabled(ctx.tenantId, "internal_backend_enabled"));
  if (!enabled) notFound();

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <Link
            href="/dashboard"
            className="text-xs font-medium text-slate-500 hover:text-slate-700"
          >
            Dashboard
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="text-xs font-semibold text-institutional-indigo">
            Internal Console
          </span>
          <span className="ml-auto rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
            platform_admin only
          </span>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:flex lg:gap-8">
        {/* Sidebar nav */}
        <nav className="mb-6 lg:mb-0 lg:w-56 lg:shrink-0">
          <ul className="space-y-1">
            {CONSOLE_NAV.map(({ label, href, icon: Icon, description }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="group flex items-start gap-3 rounded-lg px-3 py-3 text-sm transition-colors hover:bg-slate-100"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 group-hover:text-institutional-indigo" />
                  <span>
                    <span className="block font-medium text-charcoal">
                      {label}
                    </span>
                    <span className="block text-xs text-slate-400">
                      {description}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Page content */}
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
