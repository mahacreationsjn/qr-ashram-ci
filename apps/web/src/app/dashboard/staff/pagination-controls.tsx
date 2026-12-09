"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

interface PaginationControlsProps {
  currentPage: number;
  pageSize: number;
  totalCount: number;
}

export function PaginationControls({
  currentPage,
  pageSize,
  totalCount,
}: PaginationControlsProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const canGoPrevious = currentPage > 1;
  const canGoNext = currentPage < totalPages;

  function updatePage(nextPage: number) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", String(nextPage));
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-gray-inst">
        Page {currentPage} of {totalPages}
        {totalCount > 0 && (
          <span className="ml-1 text-gray-400">({totalCount} total)</span>
        )}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => updatePage(currentPage - 1)}
          disabled={!canGoPrevious}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-charcoal transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          Previous
        </button>
        <button
          type="button"
          onClick={() => updatePage(currentPage + 1)}
          disabled={!canGoNext}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-charcoal transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </div>
  );
}
