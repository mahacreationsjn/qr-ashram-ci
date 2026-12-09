"use client";

import { useRef, useState, useTransition } from "react";
import { Camera, Loader2, X } from "lucide-react";
import { uploadProfilePhoto, removeProfilePhoto } from "../../settings/actions";

const PHOTO_MAX_SIZE = 2 * 1024 * 1024;
const ALLOWED_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

interface StaffPhotoUploadProps {
  currentPhotoUrl: string | null;
  profileId: string;
}

export function StaffPhotoUpload({
  currentPhotoUrl,
  profileId,
}: StaffPhotoUploadProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(currentPhotoUrl);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    setSuccess(false);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > PHOTO_MAX_SIZE) {
      setError("Photo must be under 2 MB.");
      e.target.value = "";
      return;
    }
    if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
      setError("Only JPG, PNG, or WebP files are allowed.");
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setPreview(reader.result as string);
    reader.readAsDataURL(file);

    const formData = new FormData();
    formData.append("file", file);
    formData.append("profileId", profileId);

    startTransition(async () => {
      const result = await uploadProfilePhoto(formData);
      if (fileRef.current) fileRef.current.value = "";
      if (result.error) {
        setError(`${result.error} You can retry with the same file once the issue is resolved.`);
        setPreview(currentPhotoUrl);
      } else {
        setSuccess(true);
      }
    });
  }

  function handleRemove() {
    setError(null);
    setSuccess(false);
    startTransition(async () => {
      const result = await removeProfilePhoto(profileId);
      if (result.error) {
        setError(result.error);
      } else {
        setPreview(null);
        setSuccess(true);
      }
    });
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative">
        <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-xl border-2 border-gray-200 bg-gray-100">
          {preview ? (
            <img
              src={preview}
              alt="Staff photo"
              className="h-full w-full object-cover"
            />
          ) : (
            <Camera className="h-10 w-10 text-gray-400" />
          )}
          {isPending && (
            <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/30">
              <Loader2 className="h-6 w-6 animate-spin text-white" />
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={isPending}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-charcoal transition-colors hover:bg-gray-50 disabled:opacity-50"
        >
          {preview ? "Change Photo" : "Upload Photo"}
        </button>
        {preview && (
          <button
            type="button"
            onClick={handleRemove}
            disabled={isPending}
            className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
          >
            <X className="inline h-3 w-3" /> Remove
          </button>
        )}
      </div>
      <p className="text-xs text-gray-inst">JPG, PNG, or WebP · Max 2 MB</p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {success && <p className="text-xs text-emerald-600">Photo updated.</p>}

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
