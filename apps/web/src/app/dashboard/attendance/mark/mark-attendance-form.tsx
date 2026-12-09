"use client";

import { useActionState, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Users } from "lucide-react";
import { createSessionAndMarkAttendance, type AttendanceActionState } from "../actions";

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

const STATUS_OPTIONS = [
  { id: 1, code: "P", label: "Present", color: "bg-emerald-500" },
  { id: 2, code: "A", label: "Absent", color: "bg-red-500" },
  { id: 3, code: "L", label: "Late", color: "bg-amber-500" },
  { id: 4, code: "H", label: "Half-Day", color: "bg-amber-400" },
  { id: 5, code: "E", label: "Excused", color: "bg-blue-500" },
];

const BADGE_COLORS: Record<number, string> = {
  1: "bg-emerald-100 text-emerald-800 border-emerald-300",
  2: "bg-red-100 text-red-800 border-red-300",
  3: "bg-amber-100 text-amber-800 border-amber-300",
  4: "bg-amber-100 text-amber-800 border-amber-300",
  5: "bg-blue-100 text-blue-800 border-blue-300",
};

export function MarkAttendanceForm({
  classes,
  classStudents,
}: {
  classes: ClassOption[];
  classStudents: Record<string, ClassStudent[]>;
}) {
  const router = useRouter();
  const [state, formAction, isPending] = useActionState<AttendanceActionState, FormData>(
    createSessionAndMarkAttendance,
    {}
  );

  useEffect(() => {
    if (state.success && state.sessionId) {
      toast.success("Attendance saved successfully");
      router.push(`/dashboard/attendance/${state.sessionId}`);
    }
  }, [state.success, state.sessionId, router]);

  const [selectedClassId, setSelectedClassId] = useState("");
  const [studentStatuses, setStudentStatuses] = useState<Record<string, number>>({});

  const students = selectedClassId ? classStudents[selectedClassId] ?? [] : [];

  const today = new Date().toISOString().split("T")[0];

  function handleClassChange(classId: string) {
    setSelectedClassId(classId);
    const newStudents = classStudents[classId] ?? [];
    const defaults: Record<string, number> = {};
    newStudents.forEach((student) => {
      defaults[student.id] = 1;
    });
    setStudentStatuses(defaults);
  }

  function handleMarkAllPresent() {
    const updated: Record<string, number> = {};
    students.forEach((student) => {
      updated[student.id] = 1;
    });
    setStudentStatuses(updated);
  }

  function handleStatusChange(studentId: string, statusId: number) {
    setStudentStatuses((prev) => ({ ...prev, [studentId]: statusId }));
  }

  const statusCounts = students.reduce(
    (acc, student) => {
      const statusId = studentStatuses[student.id] ?? 1;
      const code = STATUS_OPTIONS.find((option) => option.id === statusId)?.code ?? "P";
      acc[code] = (acc[code] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>
  );

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex items-center gap-3">
        <Link
          href="/dashboard/attendance"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Mark Attendance</h1>
          <p className="text-sm text-gray-inst">Select a class, then mark each student</p>
        </div>
      </div>

      {state.error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {state.error}
        </div>
      )}

      <form action={formAction} className="space-y-6">
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold text-charcoal">Session Details</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="classId" className="block text-sm font-medium text-charcoal">
                Class <span className="text-red-500">*</span>
              </label>
              <select
                id="classId"
                name="classId"
                required
                value={selectedClassId}
                onChange={(e) => handleClassChange(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              >
                <option value="">Select class...</option>
                {classes.map((classItem) => (
                  <option key={classItem.id} value={classItem.id}>
                    {classItem.name} — {classItem.section}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sessionDate" className="block text-sm font-medium text-charcoal">
                Date <span className="text-red-500">*</span>
              </label>
              <input
                id="sessionDate"
                name="sessionDate"
                type="date"
                required
                defaultValue={today}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              />
            </div>
            <div>
              <label htmlFor="sessionType" className="block text-sm font-medium text-charcoal">
                Type
              </label>
              <select
                id="sessionType"
                name="sessionType"
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              >
                <option value="regular">Regular</option>
                <option value="exam">Exam</option>
                <option value="event">Event</option>
              </select>
            </div>
          </div>
        </section>

        {selectedClassId && students.length > 0 && (
          <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
            <div className="flex flex-col gap-3 border-b border-gray-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-sm text-gray-inst">
                <Users className="h-4 w-4" />
                <span>
                  {students.length} student{students.length !== 1 && "s"}
                </span>
              </div>

              <div className="flex items-center gap-3">
                {STATUS_OPTIONS.map((option) => {
                  const count = statusCounts[option.code] ?? 0;
                  if (count === 0) return null;
                  return (
                    <span
                      key={option.code}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${BADGE_COLORS[option.id]}`}
                    >
                      {option.code}: {count}
                    </span>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleMarkAllPresent}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 transition-colors"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Mark All Present
              </button>
            </div>

            <div className="divide-y divide-gray-100">
              {students.map((student, index) => {
                const currentStatus = studentStatuses[student.id] ?? 1;
                return (
                  <div
                    key={student.id}
                    className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center"
                  >
                    <div className="flex items-center gap-3 sm:w-56">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-brand/10 text-xs font-semibold text-indigo-brand">
                        {index + 1}
                      </div>
                      <div>
                        <p className="text-sm font-medium text-charcoal">{student.full_name}</p>
                        <p className="text-xs text-gray-inst">{student.roll_number}</p>
                      </div>
                    </div>

                    <div className="flex flex-1 flex-wrap gap-2">
                      {STATUS_OPTIONS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => handleStatusChange(student.id, option.id)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${currentStatus === option.id
                              ? `${BADGE_COLORS[option.id]} border-current shadow-sm`
                              : "border-gray-200 bg-white text-gray-inst hover:border-gray-300"
                            }`}
                        >
                          {option.label}
                        </button>
                      ))}

                      <input type="hidden" name={`status_${student.id}`} value={currentStatus} />
                      <input type="hidden" name={`name_${student.id}`} value={student.full_name} />
                      <input type="hidden" name={`roll_${student.id}`} value={student.roll_number} />
                    </div>

                    <input
                      type="text"
                      name={`remarks_${student.id}`}
                      placeholder="Remarks..."
                      className="w-full rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-charcoal placeholder:text-gray-300 focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron sm:w-40"
                    />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {selectedClassId && students.length === 0 && (
          <div className="rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
            <Users className="mx-auto h-8 w-8 text-gray-inst" />
            <p className="mt-2 text-sm text-gray-inst">No students enrolled in this class.</p>
          </div>
        )}

        {!selectedClassId && (
          <div className="rounded-xl border border-dashed border-gray-300 bg-white/50 p-12 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-gray-300" />
            <p className="mt-3 text-sm font-medium text-gray-inst">
              Select a class to begin marking attendance
            </p>
          </div>
        )}

        {selectedClassId && students.length > 0 && (
          <div className="flex justify-end gap-3">
            <Link
              href="/dashboard/attendance"
              className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-charcoal hover:bg-gray-50 transition-colors"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={isPending}
              className="rounded-lg bg-indigo-brand px-6 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors disabled:opacity-50"
            >
              {isPending ? "Saving..." : "Save Attendance"}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
