"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  GraduationCap,
  Users,
  ClipboardCheck,
  IndianRupee,
  MessageSquare,
  BarChart3,
  Shield,
  Settings,
  CreditCard,
  LogOut,
  Menu,
  X,
  Terminal,
} from "lucide-react";
import { useState } from "react";

type UserRole =
  | "platform_admin"
  | "internal_operator"
  | "school_admin"
  | "teacher"
  | "staff"
  | "parent"
  | "student";

const NAV_ITEMS = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, roles: ["platform_admin", "school_admin", "teacher", "staff"] },
  { label: "Students", href: "/dashboard/students", icon: GraduationCap, roles: ["platform_admin", "school_admin", "teacher"] },
  { label: "Staff", href: "/dashboard/staff", icon: Users, roles: ["platform_admin", "school_admin", "teacher", "staff"] },
  { label: "Attendance", href: "/dashboard/attendance", icon: ClipboardCheck, roles: ["platform_admin", "school_admin", "teacher"] },
  { label: "Fees", href: "/dashboard/fees", icon: IndianRupee, roles: ["platform_admin", "school_admin"] },
  { label: "Communications", href: "/dashboard/communications", icon: MessageSquare, roles: ["platform_admin", "school_admin"] },
  { label: "Parent Directory", href: "/dashboard/parents", icon: Users, roles: ["platform_admin", "school_admin", "teacher", "staff"] },
  { label: "Reports", href: "/dashboard/reports", icon: BarChart3, roles: ["platform_admin", "school_admin", "teacher"] },
  { label: "Audit Log", href: "/dashboard/audit", icon: Shield, roles: ["platform_admin", "school_admin"] },
  { label: "Settings", href: "/dashboard/settings", icon: Settings, roles: ["platform_admin", "school_admin"] },
  { label: "Billing", href: "/dashboard/billing", icon: CreditCard, roles: ["platform_admin", "school_admin"] },
  { label: "Internal Console", href: "/internal", icon: Terminal, roles: ["platform_admin", "internal_operator"] },
];

function visibleItems(role: UserRole) {
  return NAV_ITEMS.filter((item) => (item.roles as readonly string[]).includes(role));
}

export function Sidebar({ userRole }: { userRole: UserRole }) {
  const pathname = usePathname();
  const items = visibleItems(userRole);

  return (
    <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-indigo-brand text-white">
      {/* Brand */}
      <div className="flex h-16 items-center gap-2 px-6 border-b border-white/10">
        <div className="h-8 w-8 rounded-lg bg-saffron flex items-center justify-center font-bold text-indigo-brand text-sm">
          QR
        </div>
        <span className="text-lg font-semibold tracking-tight">QR-Ashram</span>
      </div>

      {/* Nav items */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {items.map((item) => {
          const isActive =
            item.href === "/dashboard"
              ? pathname === "/dashboard"
              : pathname.startsWith(item.href);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${isActive
                ? "bg-white/15 text-saffron"
                : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
            >
              <Icon className="h-5 w-5 shrink-0" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {/* Logout */}
      <div className="border-t border-white/10 px-3 py-4">
        <form action="/auth/logout" method="POST">
          <button
            type="submit"
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-white/70 hover:bg-white/10 hover:text-white transition-colors"
          >
            <LogOut className="h-5 w-5 shrink-0" />
            Sign Out
          </button>
        </form>
      </div>
    </aside>
  );
}

export function MobileNav({ userRole }: { userRole: UserRole }) {
  const pathname = usePathname();
  const items = visibleItems(userRole).slice(0, 5);

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 flex items-center justify-around border-t border-gray-200 bg-white px-2 py-1 lg:hidden">
      {items.map((item) => {
        const isActive =
          item.href === "/dashboard"
            ? pathname === "/dashboard"
            : pathname.startsWith(item.href);
        const Icon = item.icon;

        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex flex-col items-center gap-0.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${isActive
              ? "text-saffron font-semibold"
              : "text-gray-inst hover:text-indigo-brand"
              }`}
          >
            <Icon className="h-5 w-5" />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function TopBar({
  schoolName,
  userInitials,
  userRole,
}: {
  schoolName?: string;
  userInitials?: string;
  userRole: UserRole;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const pathname = usePathname();
  const items = visibleItems(userRole);

  return (
    <>
      <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b border-gray-200 bg-white px-4 lg:px-6">
        {/* Mobile menu button */}
        <button
          type="button"
          className="lg:hidden rounded-lg p-2 text-gray-inst hover:bg-gray-100"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
        >
          {mobileMenuOpen ? (
            <X className="h-5 w-5" />
          ) : (
            <Menu className="h-5 w-5" />
          )}
        </button>

        {/* School name */}
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-charcoal truncate max-w-[200px]">
            {schoolName ?? "QR Ashram Main Campus"}
          </span>
        </div>

        {/* Right side */}
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-full bg-indigo-brand/10 flex items-center justify-center">
            <span className="text-xs font-semibold text-indigo-brand">{userInitials ?? "QR"}</span>
          </div>
        </div>
      </header>

      {/* Mobile slide-out nav */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/30"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="absolute left-0 top-0 bottom-0 w-64 bg-indigo-brand text-white p-4 pt-16 space-y-1">
            {items.map((item) => {
              const isActive =
                item.href === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname.startsWith(item.href);
              const Icon = item.icon;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${isActive
                    ? "bg-white/15 text-saffron"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                    }`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  {item.label}
                </Link>
              );
            })}

            <div className="!mt-6 border-t border-white/10 pt-4">
              <form action="/auth/logout" method="POST">
                <button
                  type="submit"
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-white/70 hover:bg-white/10 hover:text-white transition-colors"
                >
                  <LogOut className="h-5 w-5 shrink-0" />
                  Sign Out
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
