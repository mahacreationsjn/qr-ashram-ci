"use client";

import { useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";

interface TagInputProps {
  id?: string;
  onChange: (nextTags: string[]) => void;
  placeholder?: string;
  tags: string[];
}

export function TagInput({ id, onChange, placeholder, tags }: TagInputProps) {
  const [draft, setDraft] = useState("");

  function commitDraft() {
    const nextTag = draft.trim();
    if (!nextTag) {
      setDraft("");
      return;
    }

    if (tags.some((tag) => tag.toLowerCase() === nextTag.toLowerCase())) {
      setDraft("");
      return;
    }

    onChange([...tags, nextTag]);
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") {
      return;
    }

    event.preventDefault();
    commitDraft();
  }

  function handleRemove(tagToRemove: string) {
    onChange(tags.filter((tag) => tag !== tagToRemove));
  }

  return (
    <div className="mt-1 rounded-lg border border-gray-300 px-3 py-2 shadow-sm focus-within:border-saffron focus-within:ring-1 focus-within:ring-saffron">
      <div className="flex flex-wrap gap-2">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
          >
            {tag}
            <button
              type="button"
              onClick={() => handleRemove(tag)}
              className="ml-1 rounded-full p-0.5 text-amber-800 transition-colors hover:bg-amber-100"
              aria-label={`Remove ${tag}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}

        <input
          id={id}
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={commitDraft}
          placeholder={placeholder}
          className="min-w-32 flex-1 border-0 bg-transparent px-0 py-1 text-sm text-charcoal outline-none placeholder:text-gray-inst"
        />
      </div>
    </div>
  );
}
