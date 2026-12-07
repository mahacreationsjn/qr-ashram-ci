"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Search, X, Loader2 } from "lucide-react";
import type { ProfileSearchResult } from "@/app/api/profiles/search/route";
import { buildApiUrl } from "@/lib/api-base-url";

const ROLE_LABELS: Record<string, string> = {
  school_admin: "Admin",
  teacher: "Teacher",
  staff: "Staff",
  student: "Student",
  parent: "Parent",
};

interface RecipientSearchProps {
  /** The name attribute for the hidden input that holds the selected profile ID. */
  name: string;
  required?: boolean;
  /** Label shown above the input. Defaults to "Recipient". */
  label?: string;
}

export function RecipientSearch({
  name,
  required = false,
  label = "Recipient",
}: RecipientSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProfileSearchResult[]>([]);
  const [selected, setSelected] = useState<ProfileSearchResult | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const listboxId = `recipient-search-listbox-${name}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced search
  const search = useCallback((value: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.length < 2) {
      setResults([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(
          buildApiUrl(`/api/profiles/search?q=${encodeURIComponent(value)}`)
        );
        const data: ProfileSearchResult[] = await res.json();
        setResults(Array.isArray(data) ? data : []);
        setIsOpen(true);
      } catch {
        setResults([]);
      } finally {
        setIsLoading(false);
      }
    }, 300);
  }, []);

  useEffect(() => {
    if (!selected) {
      search(query);
    }
  }, [query, selected, search]);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function handleSelect(profile: ProfileSearchResult) {
    setSelected(profile);
    setQuery(profile.full_name);
    setIsOpen(false);
    setResults([]);
  }

  function handleClear() {
    setSelected(null);
    setQuery("");
    setResults([]);
    setIsOpen(false);
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    // If the user edits the field after a selection, clear the selection
    if (selected) setSelected(null);
    setQuery(e.target.value);
    if (e.target.value.length >= 2) setIsOpen(true);
    else setIsOpen(false);
  }

  const FIELD_CLASS =
    "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron";
  const LABEL_CLASS = "block text-sm font-medium text-charcoal";

  return (
    <div ref={containerRef} className="relative">
      {/* Hidden input carries the selected profile ID for form submission */}
      <input type="hidden" name={name} value={selected?.id ?? ""} />

      <label className={LABEL_CLASS}>
        {label} {required && <span className="text-red-500">*</span>}
      </label>

      <div className="relative mt-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-inst" />
        <input
          type="text"
          value={query}
          onChange={handleInputChange}
          onFocus={() => {
            if (results.length > 0) setIsOpen(true);
          }}
          placeholder="Type a name to search..."
          autoComplete="off"
          className={`${FIELD_CLASS} pl-9 pr-8`}
          aria-label={label}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          role="combobox"
          aria-autocomplete="list"
        />
        {isLoading && (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-gray-inst" />
        )}
        {selected && !isLoading && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-inst hover:text-charcoal"
            aria-label="Clear selection"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Dropdown */}
      {isOpen && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1 w-full rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
        >
          {results.length === 0 && query.length >= 2 && !isLoading && (
            <li className="px-3 py-2 text-sm text-gray-inst">
              No profiles found for &ldquo;{query}&rdquo;
            </li>
          )}
          {results.map((profile) => (
            <li
              key={profile.id}
              role="option"
              aria-selected={selected?.id === profile.id}
              onMouseDown={() => handleSelect(profile)}
              className="flex cursor-pointer items-center justify-between px-3 py-2 text-sm hover:bg-indigo-50"
            >
              <span className="font-medium text-charcoal">{profile.full_name}</span>
              <span className="ml-2 shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                {ROLE_LABELS[profile.role] ?? profile.role}
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* Validation hint when required and nothing selected on submit */}
      {required && !selected && query.length > 0 && (
        <p className="mt-1 text-xs text-amber-600">
          Select a recipient from the list.
        </p>
      )}
    </div>
  );
}
