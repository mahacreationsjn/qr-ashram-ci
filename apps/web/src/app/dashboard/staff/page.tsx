import Link from "next/link";
import { UserPlus, Search } from "lucide-react";
import { StaffTable } from "./staff-table";
import { getStaff } from "@/lib/data/staff";
import { StaffCreatedSuccessToast } from "./created-success-toast";

type StaffSearchParams = {
  q?: string;
  role?: string;
  status?: string;
  page?: string;
  created?: string;
};

const PAGE_SIZE = 20;

export default async function StaffPage({
  searchParams,
}: {
  searchParams?: Promise<StaffSearchParams> | StaffSearchParams;
}) {
  const params = (await searchParams) ?? {};
  const query = (params.q ?? "").trim();
  const roleFilter = (params.role ?? "").trim().toUpperCase();
  const statusFilter = (params.status ?? "").trim().toUpperCase();
  const currentPage = Math.max(Number.parseInt(params.page ?? "1", 10) || 1, 1);

  const { staff, totalCount } = await getStaff({
    query: query || undefined,
    role: roleFilter || undefined,
    status: statusFilter || undefined,
    page: currentPage,
    limit: PAGE_SIZE,
  });

  return (
    <div className="space-y-6">
      {params.created === "1" && <StaffCreatedSuccessToast />}
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Staff Directory</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Manage staff profiles, roles, and class assignments
          </p>
        </div>
        <Link
          href="/dashboard/staff/new"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          <UserPlus className="h-4 w-4" />
          Add Staff
        </Link>
      </div>

      {/* Search + Filter bar */}
      <form method="get" className="flex flex-col gap-3 sm:flex-row">
        <input type="hidden" name="page" value="1" />
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-inst" />
          <input
            type="text"
            name="q"
            defaultValue={params.q ?? ""}
            placeholder="Search by name, phone, email, or QR hash..."
            aria-label="Search staff by name, phone, email, or QR hash"
            className="w-full rounded-lg border border-gray-300 py-2 pl-10 pr-4 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
          />
        </div>
        <select
          name="role"
          defaultValue={params.role ?? ""}
          aria-label="Filter staff by role"
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Roles</option>
          <option value="TEACHER">Teacher</option>
          <option value="SCHOOL_ADMIN">School Admin</option>
          <option value="STAFF_OPERATOR">Staff Operator</option>
        </select>
        <select
          name="status"
          defaultValue={params.status ?? ""}
          aria-label="Filter staff by status"
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Status</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>
        <button
          type="submit"
          className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          Apply
        </button>
      </form>

      {/* Staff table */}
      <StaffTable
        staff={staff}
        currentPage={currentPage}
        pageSize={PAGE_SIZE}
        totalCount={totalCount}
      />
    </div>
  );
}
