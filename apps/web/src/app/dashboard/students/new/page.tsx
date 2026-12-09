import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { StudentForm } from "./student-form";

export default async function NewStudentPage() {
  let classes: { id: string; name: string; section: string }[] = [];

  if (!(await isDemoMode())) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("classes")
      .select("id, name, section")
      .is("deleted_at", null)
      .order("name")
      .order("section");
    classes = data ?? [];
  }

  return <StudentForm classes={classes} />;
}
