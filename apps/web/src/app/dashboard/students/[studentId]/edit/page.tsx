import { notFound } from "next/navigation";
import { getStudentById, getStudentClassOptions } from "@/lib/data/students";
import { EditStudentForm } from "./edit-student-form";

export default async function EditStudentPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const { studentId } = await params;

  let student;
  try {
    student = await getStudentById(studentId);
  } catch {
    notFound();
  }

  if (!student) notFound();

  const classOptions = await getStudentClassOptions();

  return (
    <EditStudentForm
      classes={classOptions}
      student={{
        id: student.id,
        first_name: student.first_name ?? "",
        last_name: student.last_name ?? "",
        roll_number: student.roll_number,
        gender: student.gender,
        dob: student.dob,
        contact_phone: student.contact_phone,
        contact_email: student.contact_email,
        aadhaar_last4: student.aadhaar_last4,
        religion: student.religion,
        social_category: student.social_category,
        emergency_contact: student.emergency_contact,
        previous_school: student.previous_school,
        transport_mode: student.transport_mode,
        transport_route: student.transport_route,
        transport_pickup_point: student.transport_pickup_point,
        blood_group: student.blood_group,
        allergies: student.allergies,
        chronic_conditions: student.chronic_conditions,
        medications: student.medications,
        learning_accommodations: student.learning_accommodations,
        special_instructions: student.special_instructions,
        alert_flag: student.alert_flag,
        status: student.status,
        class_id: student.class_id,
        academic_year: student.class_academic_year || student.academic_year,
        parents: student.parents.map((parent) => ({
          id: parent.id,
          first_name: parent.first_name,
          last_name: parent.last_name,
          relation: parent.relation,
          contact_phone: parent.contact_phone,
          contact_email: parent.contact_email,
          is_emergency_contact: parent.is_emergency_contact,
        })),
      }}
    />
  );
}
