const fieldLabels: Record<string, string> = {
  name: "Legal name",
  telugu_name: "Telugu name",
  address: "Address",
  udise_code: "UDISE code",
  recognition_number: "Recognition number",
  board_affiliation: "Board",
  medium: "Medium of instruction",
  principal_name: "Principal's name",
  contact_email: "Contact email",
  contact_phone: "Contact phone",
  logo_path: "School logo",
  school_type: "School type",
  signature_image_path: "Signature image",
  seal_image_path: "Seal image",
  language: "School default language",
};

function displayValue(field: string, value: unknown, imageLabel: string) {
  if (typeof value !== "string" || !value) return "—";
  if (field.endsWith("_path")) return imageLabel;
  if (field === "language") return value === "te" ? "Telugu" : "English";
  return value;
}

export function describeSettingsChange(metadata: { field: string; old: unknown; new: unknown }) {
  return {
    field: fieldLabels[metadata.field] ?? metadata.field,
    oldValue: displayValue(metadata.field, metadata.old, "Previous image"),
    newValue: displayValue(metadata.field, metadata.new, "Uploaded image"),
  };
}
