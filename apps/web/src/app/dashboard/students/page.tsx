import Link from "next/link";
import { UserPlus, Search } from "lucide-react";
import { StudentTable } from "./student-table";
import { getStudentClassOptions, getStudents } from "@/lib/data/students";

type StudentSearchParams = {
  page?: string;
  q?: string;
  class?: string;
  status?: string;
};

const PAGE_SIZE = 10;

export default async function StudentsPage({
  searchParams,
}: {
  searchParams?: Promise<StudentSearchParams> | StudentSearchParams;
}) {
  const params = (await searchParams) ?? {};
  const query = (params.q ?? "").trim();
  const classFilter = (params.class ?? "").trim();
  const statusFilter = (params.status ?? "").trim().toUpperCase();
  const currentPage = Math.max(Number.parseInt(params.page ?? "1", 10) || 1, 1);

  const [{ students, totalCount }, classOptions] = await Promise.all([
    getStudents({
      classId: classFilter || undefined,
      page: currentPage,
      pageSize: PAGE_SIZE,
      query: query || undefined,
      status: statusFilter || undefined,
    }),
    getStudentClassOptions(),
  ]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Students</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Manage all enrolled students
          </p>
        </div>
        <Link
          href="/dashboard/students/new"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          <UserPlus className="h-4 w-4" />
          Register Student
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
            placeholder="Search by name, admission number, or QR hash..."
            className="w-full rounded-lg border border-gray-300 py-2 pl-10 pr-4 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
          />
        </div>
        <select
          name="class"
          defaultValue={params.class ?? ""}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Classes</option>
          {classOptions.map((classOption) => (
            <option key={classOption.id} value={classOption.id}>
              {classOption.name}{classOption.section ? ` — ${classOption.section}` : ""}
            </option>
          ))}
        </select>
        <select
          name="status"
          defaultValue={params.status ?? ""}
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

      {/* Student table */}
      <StudentTable
        currentPage={currentPage}
        pageSize={PAGE_SIZE}
        students={students}
        totalCount={totalCount}
      />
    </div>
  );
}
