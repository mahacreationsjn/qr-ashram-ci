"use client";

import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { AlertTriangle } from "lucide-react";
import { PaginationControls } from "./pagination-controls";
import type { StudentListItem } from "@/lib/data/students";

export function StudentTable({
  currentPage,
  pageSize,
  students,
  totalCount,
}: {
  currentPage: number;
  pageSize: number;
  students: StudentListItem[];
  totalCount: number;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                Student
              </th>
              <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                Admission #
              </th>
              <th className="hidden px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst sm:table-cell">
                Class & Section
              </th>
              <th className="hidden px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst md:table-cell">
                Parent
              </th>
              <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                QR
              </th>
              <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {students.map((student) => (
              <tr key={student.id} className="hover:bg-gray-50 transition-colors">
                <td className="whitespace-nowrap px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-brand/10 text-xs font-semibold text-indigo-brand">
                      {student.full_name
                        .split(" ")
                        .map((n) => n[0])
                        .join("")}
                    </div>
                    <div>
                      <Link
                        href={`/dashboard/students/${student.id}`}
                        className="text-sm font-medium text-indigo-brand hover:underline"
                      >
                        {student.full_name}
                      </Link>
                      <p className="text-xs text-gray-inst">
                        {student.roll_number}
                      </p>
                    </div>
                    {student.alert_flag && (
                      <AlertTriangle className="h-4 w-4 text-amber-500" />
                    )}
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-sm text-charcoal">
                  {student.admission_number}
                </td>
                <td className="hidden whitespace-nowrap px-4 py-3 text-sm text-charcoal sm:table-cell">
                  {student.class_name}{student.section ? ` — ${student.section}` : ""}
                </td>
                <td className="hidden whitespace-nowrap px-4 py-3 md:table-cell">
                  <p className="text-sm text-charcoal">{student.parent_name}</p>
                  <p className="text-xs text-gray-inst">
                    {student.parent_phone}
                  </p>
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  {student.qr_hash ? (
                    <div className="flex items-center gap-2">
                      <QRCodeSVG
                        value={student.qr_hash}
                        size={32}
                        bgColor="transparent"
                      />
                      <span className="font-mono text-xs text-gray-inst">
                        {student.qr_hash}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs text-gray-300">—</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${student.status === "ACTIVE"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-100 text-slate-500"
                      }`}
                  >
                    {student.status}
                  </span>
                </td>
              </tr>
            ))}
            {students.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-gray-inst">
                  No students found. Register your first student to get started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Footer */}
      <div className="border-t border-gray-200 bg-gray-50 px-4 py-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-gray-inst">
            Showing {students.length} of {totalCount} student{totalCount !== 1 ? "s" : ""}
          </p>
          <PaginationControls
            currentPage={currentPage}
            pageSize={pageSize}
            totalCount={totalCount}
          />
        </div>
      </div>
    </div>
  );
}
