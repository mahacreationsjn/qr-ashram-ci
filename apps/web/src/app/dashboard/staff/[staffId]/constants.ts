export type StaffRole = "TEACHER" | "SCHOOL_ADMIN" | "STAFF_OPERATOR";
export type ProfileStatus = "ACTIVE" | "INACTIVE";

export const STAFF_ROLE_BADGE_COLORS: Record<string, string> = {
  TEACHER: "bg-indigo-100 text-indigo-800",
  SCHOOL_ADMIN: "bg-emerald-100 text-emerald-800",
  STAFF_OPERATOR: "bg-slate-100 text-slate-800",
};

export const STATUS_COLORS: Record<string, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800",
  INACTIVE: "bg-slate-100 text-slate-500",
};
