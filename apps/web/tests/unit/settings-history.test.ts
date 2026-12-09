import { describe, expect, it } from "vitest";
import { describeSettingsChange } from "@/app/dashboard/settings/settings-history";

describe("settings change history", () => {
  it("shows the audited field and the old and new values", () => {
    expect(describeSettingsChange({ field: "name", old: "Old School", new: "New School" })).toEqual({
      field: "Legal name",
      oldValue: "Old School",
      newValue: "New School",
    });
  });

  it("shows document mark replacements without revealing a storage reference", () => {
    expect(describeSettingsChange({
      field: "signature_image_path",
      old: "school/signature/old.png",
      new: "school/signature/new.png",
    })).toEqual({ field: "Signature image", oldValue: "Previous image", newValue: "Uploaded image" });
  });
});
