"use client";

import { useEffect, useMemo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Command } from "cmdk";
import { Check, ChevronDown, Loader2, Search } from "lucide-react";
import { buildApiUrl } from "@/lib/api-base-url";

type ProfileSearchResult = {
  id: string;
  full_name: string;
  role: string;
};

export function StudentAsyncSelect({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<ProfileSearchResult[]>([]);
  const [selected, setSelected] = useState<ProfileSearchResult | null>(null);

  const searchTerm = useMemo(() => query.trim(), [query]);

  useEffect(() => {
    if (searchTerm.length < 2) return;
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(
          buildApiUrl(`/api/profiles/search?q=${encodeURIComponent(searchTerm)}&role=student&limit=5`),
          { signal: controller.signal }
        );
        if (!response.ok) {
          setResults([]);
          return;
        }
        const payload = (await response.json()) as ProfileSearchResult[];
        if (!controller.signal.aborted) setResults(payload);
      } catch {
        if (!controller.signal.aborted) setResults([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm]);

  function changeQuery(value: string) {
    setQuery(value);
    if (value.trim().length < 2) {
      setResults([]);
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <input type="hidden" name={name} value={selected?.id ?? ""} />

      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
            aria-expanded={open}
          >
            <span className={selected ? "text-charcoal" : "text-gray-inst"}>
              {selected ? selected.full_name : "Search student by name..."}
            </span>
            <ChevronDown className="h-4 w-4 text-gray-inst" />
          </button>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            align="start"
            className="z-50 w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            <Command shouldFilter={false} className="w-full">
              <div className="flex items-center gap-2 rounded-md border border-gray-200 px-2">
                <Search className="h-4 w-4 text-gray-inst" />
                <Command.Input
                  value={query}
                  onValueChange={changeQuery}
                  placeholder="Type at least 2 characters..."
                  className="h-9 w-full bg-transparent text-sm text-charcoal outline-none placeholder:text-gray-inst"
                />
              </div>

              <Command.List className="mt-1 max-h-60 overflow-y-auto">
                {loading && (
                  <div className="flex items-center gap-2 px-3 py-2 text-sm text-gray-inst">
                    <Loader2 className="h-4 w-4 animate-spin" /> Searching...
                  </div>
                )}

                {!loading && searchTerm.length < 2 && (
                  <div className="px-3 py-2 text-sm text-gray-inst">
                    Enter at least 2 characters.
                  </div>
                )}

                {!loading && searchTerm.length >= 2 && results.length === 0 && (
                  <Command.Empty className="px-3 py-2 text-sm text-gray-inst">
                    No matching students found.
                  </Command.Empty>
                )}

                {results.map((student) => (
                  <Command.Item
                    key={student.id}
                    value={student.id}
                    onSelect={() => {
                      setSelected(student);
                      setOpen(false);
                    }}
                    className="flex cursor-pointer items-center justify-between rounded-md px-3 py-2 text-sm text-charcoal aria-selected:bg-gray-100"
                  >
                    <span>{student.full_name}</span>
                    {selected?.id === student.id && <Check className="h-4 w-4 text-emerald-600" />}
                  </Command.Item>
                ))}
              </Command.List>
            </Command>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {selected && (
        <button
          type="button"
          onClick={() => {
            setSelected(null);
            setQuery("");
            setResults([]);
          }}
          className="text-xs font-medium text-indigo-brand hover:underline"
        >
          Clear selection
        </button>
      )}
    </div>
  );
}
