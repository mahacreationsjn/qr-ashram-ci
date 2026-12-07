export const STUDENT_PHOTO_MAX_SIZE = 2 * 1024 * 1024;
export const STUDENT_PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function validateStudentPhotoFile(file: File): string | null {
  if (file.size > STUDENT_PHOTO_MAX_SIZE) {
    return "File must be under 2 MB";
  }

  if (!ALLOWED_TYPES.has(file.type)) {
    return "Only JPG, PNG, or WebP files are allowed";
  }

  return null;
}
