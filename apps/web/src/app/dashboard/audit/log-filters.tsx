"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type UserOption = {
  id: string;
  full_name: string;
};

export function LogFilters({
  users,
  startDate,
  endDate,
  userId,
}: {
  users: UserOption[];
  startDate?: string;
  endDate?: string;
  userId?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [start, setStart] = useState(startDate ?? "");
  const [end, setEnd] = useState(endDate ?? "");
  const [selectedUser, setSelectedUser] = useState(userId ?? "");

  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const params = new URLSearchParams(searchParams.toString());

    if (start) params.set("startDate", start);
    else params.delete("startDate");

    if (end) params.set("endDate", end);
    else params.delete("endDate");

    if (selectedUser) params.set("user", selectedUser);
    else params.delete("user");

    params.set("page", "1");

    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname);
  }

  return (
    <form onSubmit={applyFilters} className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:flex-row sm:items-end">
      <div>
        <label htmlFor="startDate" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-gray-inst">
          Start Date
        </label>
        <input
          id="startDate"
          type="date"
          value={start}
          onChange={(event) => setStart(event.target.value)}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
        />
      </div>

      <div>
        <label htmlFor="endDate" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-gray-inst">
          End Date
        </label>
        <input
          id="endDate"
          type="date"
          value={end}
          onChange={(event) => setEnd(event.target.value)}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
        />
      </div>

      <div className="sm:min-w-64">
        <label htmlFor="user" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-gray-inst">
          User
        </label>
        <select
          id="user"
          value={selectedUser}
          onChange={(event) => setSelectedUser(event.target.value)}
          className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
        >
          <option value="">All Users</option>
          {users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.full_name}
            </option>
          ))}
        </select>
      </div>

      <button
        type="submit"
        className="inline-flex items-center justify-center rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-brand/90"
      >
        Apply Filters
      </button>
    </form>
  );
}
