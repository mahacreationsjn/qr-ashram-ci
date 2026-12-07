"use client";

import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function ReportFilterBar({
  startDate,
  endDate,
  studentId,
  showStudentId = false,
  studentOptions = [],
}: {
  startDate?: string;
  endDate?: string;
  studentId?: string;
  showStudentId?: boolean;
  studentOptions?: Array<{ id: string; fullName: string }>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [start, setStart] = useState(startDate ?? "");
  const [end, setEnd] = useState(endDate ?? "");
  const [student, setStudent] = useState(studentId ?? "");

  const hasFilters = useMemo(() => Boolean(start || end || student), [end, start, student]);

  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams(searchParams.toString());

    if (start) params.set("startDate", start);
    else params.delete("startDate");

    if (end) params.set("endDate", end);
    else params.delete("endDate");

    if (showStudentId && student) params.set("studentId", student);
    else params.delete("studentId");

    params.delete("page");

    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname);
  }

  function clearFilters() {
    setStart("");
    setEnd("");
    setStudent("");
    const params = new URLSearchParams(searchParams.toString());
    params.delete("startDate");
    params.delete("endDate");
    params.delete("studentId");
    params.delete("page");
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname);
  }

  return (
    <form onSubmit={applyFilters} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div>
        <label htmlFor="startDate" className="mb-1 block text-xs font-medium uppercase tracking-wider text-gray-inst">
          Start Date
        </label>
        <input
          id="startDate"
          type="date"
          name="startDate"
          value={start}
          onChange={(event) => setStart(event.target.value)}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
        />
      </div>

      <div>
        <label htmlFor="endDate" className="mb-1 block text-xs font-medium uppercase tracking-wider text-gray-inst">
          End Date
        </label>
        <input
          id="endDate"
          type="date"
          name="endDate"
          value={end}
          onChange={(event) => setEnd(event.target.value)}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
        />
      </div>

      {showStudentId && (
        <div>
          <label htmlFor="studentId" className="mb-1 block text-xs font-medium uppercase tracking-wider text-gray-inst">
            Student
          </label>
          <select
            id="studentId"
            name="studentId"
            value={student}
            onChange={(event) => setStudent(event.target.value)}
            className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          >
            <option value="">All students</option>
            {studentOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.fullName}
              </option>
            ))}
          </select>
        </div>
      )}

      <button
        type="submit"
        className="inline-flex items-center justify-center rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-brand/90"
      >
        Apply Range
      </button>

      {hasFilters && (
        <button
          type="button"
          onClick={clearFilters}
          className="inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-charcoal transition-colors hover:bg-gray-50"
        >
          Clear
        </button>
      )}
    </form>
  );
}
