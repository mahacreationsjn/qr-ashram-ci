import { notFound } from "next/navigation";
import { getStaffById } from "@/lib/data/staff";
import { EditStaffForm } from "./edit-staff-form";

export default async function EditStaffPage({
  params,
}: {
  params: Promise<{ staffId: string }>;
}) {
  const { staffId } = await params;

  let staff;
  try {
    staff = await getStaffById(staffId);
  } catch {
    notFound();
  }

  if (!staff) notFound();

  return (
    <EditStaffForm
      staff={{
        id: staff.id,
        first_name: staff.first_name ?? "",
        last_name: staff.last_name ?? "",
        contact_phone: staff.contact_phone,
        contact_email: staff.contact_email,
        designation: staff.designation,
        department: staff.department,
        status: staff.status as "ACTIVE" | "INACTIVE",
      }}
    />
  );
}
