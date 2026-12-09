import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_STUDENTS } from "@/lib/data/demo-seed";
import { MarkAttendanceForm } from "./mark-attendance-form";

type ClassOption = {
  id: string;
  name: string;
  section: string;
};

type ClassStudent = {
  id: string;
  full_name: string;
  roll_number: string;
};

async function getAttendanceMarkingData(): Promise<{
  classes: ClassOption[];
  classStudents: Record<string, ClassStudent[]>;
}> {
  if (await isDemoMode()) {
    const classKeyToId = new Map<string, string>();
    const classes: ClassOption[] = [];
    const classStudents: Record<string, ClassStudent[]> = {};

    for (const student of DEMO_STUDENTS) {
      const key = `${student.class_name}::${student.section}`;
      if (!classKeyToId.has(key)) {
        const classId = `demo-class-${classes.length + 1}`;
        classKeyToId.set(key, classId);
        classes.push({ id: classId, name: student.class_name, section: student.section });
        classStudents[classId] = [];
      }

      const classId = classKeyToId.get(key)!;
      classStudents[classId].push({
        id: student.id,
        full_name: student.full_name,
        roll_number: student.roll_number,
      });
    }

    return { classes, classStudents };
  }

  const supabase = await createClient();

  const { data: classesData, error: classesError } = await supabase
    .from("classes")
    .select("id, name, section")
    .is("deleted_at", null)
    .order("name", { ascending: true })
    .order("section", { ascending: true });

  if (classesError) throw classesError;

  const classes = (classesData ?? []) as ClassOption[];
  const classIds = classes.map((classItem) => classItem.id);

  const { data: assignments, error: assignmentsError } = await supabase
    .from("class_students")
    .select("class_id, student_profile_id")
    .in("class_id", classIds.length > 0 ? classIds : ["__none__"])
    .is("deleted_at", null);

  if (assignmentsError) throw assignmentsError;

  const studentIds = [...new Set((assignments ?? []).map((assignment) => assignment.student_profile_id))];

  const { data: profiles, error: profilesError } = await supabase
    .from("profiles")
    .select("id, full_name")
    .in("id", studentIds.length > 0 ? studentIds : ["__none__"])
    .eq("role", "student")
    .is("deleted_at", null);

  if (profilesError) throw profilesError;

  const { data: studentExtensions, error: extensionsError } = await supabase
    .from("student_extensions")
    .select("profile_id, roll_number")
    .in("profile_id", studentIds.length > 0 ? studentIds : ["__none__"]);

  if (extensionsError) throw extensionsError;

  const profileMap = new Map((profiles ?? []).map((profile) => [profile.id, profile.full_name]));
  const rollMap = new Map((studentExtensions ?? []).map((extension) => [extension.profile_id, extension.roll_number ?? ""]));

  const classStudents: Record<string, ClassStudent[]> = {};
  for (const classItem of classes) {
    classStudents[classItem.id] = [];
  }

  for (const assignment of assignments ?? []) {
    const fullName = profileMap.get(assignment.student_profile_id);
    if (!fullName) continue;

    classStudents[assignment.class_id] ??= [];
    classStudents[assignment.class_id].push({
      id: assignment.student_profile_id,
      full_name: fullName,
      roll_number: rollMap.get(assignment.student_profile_id) ?? "",
    });
  }

  for (const classId of Object.keys(classStudents)) {
    classStudents[classId].sort((a, b) => a.full_name.localeCompare(b.full_name));
  }

  return { classes, classStudents };
}

export default async function MarkAttendancePage() {
  const { classes, classStudents } = await getAttendanceMarkingData();
  return <MarkAttendanceForm classes={classes} classStudents={classStudents} />;
}
