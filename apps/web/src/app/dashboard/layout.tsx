import { Sidebar, TopBar, MobileNav } from "@/components/shell/navigation";
import { getAuthContext, hasPermission } from "@/lib/rbac";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { isDemoMode } from "@/lib/demo";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

function initialsFromName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  if (parts.length === 0) return "QR";
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("");
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getAuthContext();

  // Not authenticated — redirect to login
  if (!ctx) redirect("/login");

  const demo = await isDemoMode();

  // Check route-level RBAC
  const hdrs = await headers();
  const pathname = hdrs.get("x-pathname") ?? "/dashboard";
  if (!hasPermission(ctx.role, pathname)) {
    return (
      <div className="min-h-screen bg-ivory flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-institutional-indigo mb-2">
            Access Denied
          </h1>
          <p className="text-slate-600">
            You do not have permission to view this page.
          </p>
        </div>
      </div>
    );
  }

  // Subscription gating — check if school has active subscription
  let subscriptionStatus: string | null = null;
  let schoolName: string | null = null;
  if (!demo && ctx.tenantId) {
    const supabase = await createClient();
    const { data: school } = await supabase
      .from("schools")
      .select("name, subscription_status")
      .eq("id", ctx.tenantId)
      .single();
    schoolName = school?.name ?? null;
    subscriptionStatus = school?.subscription_status ?? null;
  }

  // If subscription is expired/suspended/cancelled → redirect to billing
  // (unless already on billing page or in demo mode)
  const isBillingPage = pathname === "/dashboard/billing";
  const isExpired =
    subscriptionStatus === "expired" ||
    subscriptionStatus === "suspended" ||
    subscriptionStatus === "cancelled";

  if (isExpired && !isBillingPage && !demo) {
    redirect("/dashboard/billing");
  }

  // Show banner for trial/pending — not blocking, just informational
  const showSubscriptionBanner =
    !demo && subscriptionStatus && subscriptionStatus !== "active";

  return (
    <div className="min-h-screen bg-ivory">
      {demo && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-sm text-amber-800 flex items-center justify-center gap-3">
          <span>You are viewing a demo with sample data.</span>
          <form action="/auth/demo-exit" method="POST" className="inline">
            <button
              type="submit"
              className="rounded bg-amber-600 px-3 py-0.5 text-xs font-medium text-white hover:bg-amber-700 transition-colors"
            >
              Exit Demo
            </button>
          </form>
        </div>
      )}

      {showSubscriptionBanner && (
        <div className="bg-indigo-brand/5 border-b border-indigo-brand/10 px-4 py-2 text-center text-sm text-indigo-brand flex items-center justify-center gap-3">
          <span>
            {subscriptionStatus === "trial"
              ? "You are on a trial. Subscribe to unlock full access."
              : "Your subscription requires attention."}
          </span>
          <Link
            href="/dashboard/billing"
            className="rounded bg-saffron px-3 py-0.5 text-xs font-medium text-white hover:bg-saffron/90 transition-colors"
          >
            Go to Billing
          </Link>
        </div>
      )}

      {/* Desktop sidebar */}
      <Sidebar userRole={ctx.role} />

      {/* Main content area (offset for sidebar on desktop) */}
      <div className="lg:pl-64">
        <TopBar
          schoolName={schoolName ?? undefined}
          userInitials={initialsFromName(ctx.fullName)}
          userRole={ctx.role}
        />
        <main className="px-4 py-6 lg:px-6 pb-20 lg:pb-6">{children}</main>
      </div>

      {/* Mobile bottom nav */}
      <MobileNav userRole={ctx.role} />
    </div>
  );
}
