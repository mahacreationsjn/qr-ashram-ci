import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_STUDENTS } from "@/lib/data/demo-seed";
import { ComposeForm } from "./compose-form";

type ClassOption = {
  id: string;
  name: string;
  section: string;
};

async function getClassOptions(): Promise<ClassOption[]> {
  if (await isDemoMode()) {
    const classMap = new Map<string, ClassOption>();
    for (const student of DEMO_STUDENTS) {
      const key = `${student.class_name}::${student.section}`;
      if (!classMap.has(key)) {
        classMap.set(key, {
          id: `demo-class-${classMap.size + 1}`,
          name: student.class_name,
          section: student.section,
        });
      }
    }
    return Array.from(classMap.values()).sort((a, b) => {
      const left = `${a.name} ${a.section}`;
      const right = `${b.name} ${b.section}`;
      return left.localeCompare(right);
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("classes")
    .select("id, name, section")
    .is("deleted_at", null)
    .order("name", { ascending: true })
    .order("section", { ascending: true });

  if (error) throw error;
  return (data ?? []) as ClassOption[];
}

export default async function ComposePage() {
  const classes = await getClassOptions();
  return <ComposeForm classes={classes} />;
}
