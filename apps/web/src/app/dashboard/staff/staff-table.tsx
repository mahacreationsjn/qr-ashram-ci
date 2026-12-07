"use client";

import { QRCodeSVG } from "qrcode.react";
import Link from "next/link";
import { PaginationControls } from "./pagination-controls";

const STAFF_ROLE_BADGE_COLORS: Record<string, string> = {
  TEACHER: "bg-indigo-100 text-indigo-800",
  SCHOOL_ADMIN: "bg-emerald-100 text-emerald-800",
  STAFF_OPERATOR: "bg-slate-100 text-slate-800",
};

const STATUS_COLORS: Record<string, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800",
  INACTIVE: "bg-slate-100 text-slate-500",
};

interface StaffMember {
  id: string;
  full_name: string;
  role: string;
  qr_hash: string;
  status: string;
  contact_phone: string;
  contact_email: string;
  staff_role: string;
  designation: string;
  department: string;
  classes: string[];
}

export function StaffTable({
  staff,
  currentPage,
  pageSize,
  totalCount,
}: {
  staff: StaffMember[];
  currentPage: number;
  pageSize: number;
  totalCount: number;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
          <tr>
            <th className="px-4 py-3">Staff</th>
            <th className="px-4 py-3">Role</th>
            <th className="px-4 py-3">Department</th>
            <th className="px-4 py-3">Contact</th>
            <th className="px-4 py-3">Classes</th>
            <th className="px-4 py-3">QR Hash</th>
            <th className="px-4 py-3">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {staff.map((member) => (
            <tr
              key={member.id}
              className="hover:bg-gray-50 transition-colors"
            >
              <td className="px-4 py-3">
                <Link
                  href={`/dashboard/staff/${member.id}`}
                  className="font-medium text-indigo-brand hover:underline"
                >
                  {member.full_name}
                </Link>
                <p className="text-xs text-gray-inst">{member.designation}</p>
              </td>
              <td className="px-4 py-3">
                <span
                  aria-label={`Role: ${member.staff_role}`}
                  title={`Role: ${member.staff_role}`}
                  className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STAFF_ROLE_BADGE_COLORS[member.staff_role] ?? "bg-gray-100 text-gray-800"}`}
                >
                  {member.staff_role}
                </span>
              </td>
              <td className="px-4 py-3 text-charcoal">{member.department}</td>
              <td className="px-4 py-3">
                <p className="text-xs text-charcoal">{member.contact_phone}</p>
                <p className="text-xs text-gray-inst">{member.contact_email}</p>
              </td>
              <td className="px-4 py-3">
                {member.classes.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {member.classes.map((c) => (
                      <span
                        key={c}
                        className="inline-block rounded bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-xs text-gray-300">—</span>
                )}
              </td>
              <td className="px-4 py-3">
                {member.qr_hash ? (
                  <div className="flex items-center gap-2">
                    <QRCodeSVG
                      value={member.qr_hash}
                      size={28}
                      bgColor="transparent"
                    />
                    <span className="font-mono text-xs text-charcoal">
                      {member.qr_hash}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-gray-300">—</span>
                )}
              </td>
              <td className="px-4 py-3">
                <span
                  aria-label={`Status: ${member.status}`}
                  title={`Status: ${member.status}`}
                  className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLORS[member.status] ?? "bg-gray-100 text-gray-800"}`}
                >
                  {member.status}
                </span>
              </td>
            </tr>
          ))}
          {staff.length === 0 && (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-inst">
                No staff members found.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {totalCount > pageSize && (
        <div className="border-t border-gray-100 px-4 py-3">
          <PaginationControls
            currentPage={currentPage}
            pageSize={pageSize}
            totalCount={totalCount}
          />
        </div>
      )}
    </div>
  );
}
