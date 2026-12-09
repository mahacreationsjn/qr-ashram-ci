"use client";

import { useRef, useState, useTransition } from "react";
import { Building2, Loader2, X } from "lucide-react";
import { uploadSchoolLogo } from "./actions";

interface SchoolLogoUploadProps {
  currentLogoUrl: string | null;
}

export function SchoolLogoUpload({ currentLogoUrl }: SchoolLogoUploadProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(currentLogoUrl);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    setSuccess(false);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setError("File must be under 5 MB");
      return;
    }
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(
        file.type
      )
    ) {
      setError("Only JPG, PNG, or WebP files are allowed");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setPreview(reader.result as string);
    reader.readAsDataURL(file);

    const formData = new FormData();
    formData.append("file", file);

    startTransition(async () => {
      const result = await uploadSchoolLogo(formData);
      if (result.error) {
        setError(result.error);
        setPreview(currentLogoUrl);
      } else {
        setSuccess(true);
      }
    });
  }

  return (
    <div className="flex items-center gap-4">
      <div className="relative">
        <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border-2 border-gray-200 bg-gray-100">
          {preview ? (
            <img
              src={preview}
              alt="School logo"
              className="h-full w-full object-contain p-1"
            />
          ) : (
            <Building2 className="h-8 w-8 text-gray-400" />
          )}
          {isPending && (
            <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/30">
              <Loader2 className="h-6 w-6 animate-spin text-white" />
            </div>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={isPending}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-charcoal transition-colors hover:bg-gray-50 disabled:opacity-50"
        >
          {preview ? "Change Logo" : "Upload Logo"}
        </button>
        <p className="text-xs text-gray-inst">
          JPG, PNG, or WebP · Max 5 MB
        </p>
        {error && <p className="text-xs text-red-600">{error}</p>}
        {success && (
          <p className="text-xs text-emerald-600">Logo updated successfully.</p>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileChange}
        className="hidden"
      />
    </div>
  );
}
