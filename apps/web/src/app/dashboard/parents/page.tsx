import { Search, Users } from "lucide-react";
import { getParents } from "@/lib/data/parent-profiles";
import { PaginationControls } from "./pagination-controls";

type ParentsSearchParams = {
  q?: string;
  page?: string;
};

const PAGE_SIZE = 20;

export default async function ParentsPage({
  searchParams,
}: {
  searchParams?: Promise<ParentsSearchParams> | ParentsSearchParams;
}) {
  const params = (await searchParams) ?? {};
  const query = (params.q ?? "").trim();
  const currentPage = Math.max(Number.parseInt(params.page ?? "1", 10) || 1, 1);

  const { parents, totalCount } = await getParents({
    query: query || undefined,
    page: currentPage,
    limit: PAGE_SIZE,
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Parents</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Parent contacts linked to enrolled students
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 shadow-sm">
          <Users className="h-5 w-5 text-indigo-brand" />
          <span className="text-sm font-medium text-charcoal">{totalCount} total</span>
        </div>
      </div>

      {/* Search bar */}
      <form method="get" className="flex gap-3">
        <input type="hidden" name="page" value="1" />
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-inst" />
          <input
            type="text"
            name="q"
            defaultValue={params.q ?? ""}
            placeholder="Search by name or phone..."
            className="w-full rounded-lg border border-gray-300 py-2 pl-10 pr-4 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          Search
        </button>
      </form>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
            <tr>
              <th className="px-4 py-3">Parent Name</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Linked Students</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {parents.map((parent) => (
              <tr key={parent.id} className="hover:bg-gray-50 transition-colors">
                <td className="px-4 py-3 font-medium text-charcoal">
                  {parent.full_name}
                </td>
                <td className="px-4 py-3 text-sm text-charcoal">
                  {parent.contact_phone || <span className="text-gray-300">—</span>}
                </td>
                <td className="px-4 py-3 text-sm text-gray-inst">
                  {parent.contact_email || <span className="text-gray-300">—</span>}
                </td>
                <td className="px-4 py-3">
                  {parent.student_names.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {parent.student_names.map((name) => (
                        <span
                          key={name}
                          className="inline-block rounded bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700"
                        >
                          {name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs text-gray-300">No students linked</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${parent.status === "ACTIVE"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-100 text-slate-500"
                      }`}
                  >
                    {parent.status}
                  </span>
                </td>
              </tr>
            ))}
            {parents.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-sm text-gray-inst"
                >
                  {query ? `No parents found matching "${query}".` : "No parent profiles found."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {totalCount > PAGE_SIZE && (
          <div className="border-t border-gray-100 px-4 py-3">
            <PaginationControls
              currentPage={currentPage}
              pageSize={PAGE_SIZE}
              totalCount={totalCount}
            />
          </div>
        )}
      </div>
    </div>
  );
}
