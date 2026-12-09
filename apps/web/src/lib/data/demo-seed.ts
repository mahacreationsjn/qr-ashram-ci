// Demo Seed Data — Static sample data for demo mode
// Returns data structures matching the real data layer functions

const today = new Date().toISOString().slice(0, 10);

// ─── Students ───

export const DEMO_STUDENTS = [
  { id: "demo-s1", full_name: "Aarav Sharma", admission_number: "ADM-2024-001", roll_number: "01", gender: "MALE", class_name: "Grade 5", section: "A", qr_hash: "qr_aarav_001", status: "ACTIVE", parent_name: "Rajesh Sharma", parent_phone: "+91 98765 43210", alert_flag: false },
  { id: "demo-s2", full_name: "Ananya Patel", admission_number: "ADM-2024-002", roll_number: "02", gender: "FEMALE", class_name: "Grade 6", section: "A", qr_hash: "qr_ananya_002", status: "ACTIVE", parent_name: "Meena Patel", parent_phone: "+91 98765 43211", alert_flag: false },
  { id: "demo-s3", full_name: "Ishaan Reddy", admission_number: "ADM-2024-003", roll_number: "03", gender: "MALE", class_name: "Grade 5", section: "B", qr_hash: "qr_ishaan_003", status: "ACTIVE", parent_name: "Srinivas Reddy", parent_phone: "+91 98765 43212", alert_flag: true },
  { id: "demo-s4", full_name: "Diya Gupta", admission_number: "ADM-2024-004", roll_number: "04", gender: "FEMALE", class_name: "Grade 7", section: "A", qr_hash: "qr_diya_004", status: "ACTIVE", parent_name: "Priya Gupta", parent_phone: "+91 98765 43213", alert_flag: false },
  { id: "demo-s5", full_name: "Arjun Singh", admission_number: "ADM-2024-005", roll_number: "05", gender: "MALE", class_name: "Grade 6", section: "B", qr_hash: "qr_arjun_005", status: "ACTIVE", parent_name: "Harpreet Singh", parent_phone: "+91 98765 43214", alert_flag: false },
  { id: "demo-s6", full_name: "Kavya Nair", admission_number: "ADM-2024-006", roll_number: "06", gender: "FEMALE", class_name: "Grade 8", section: "A", qr_hash: "qr_kavya_006", status: "ACTIVE", parent_name: "Lakshmi Nair", parent_phone: "+91 98765 43215", alert_flag: false },
  { id: "demo-s7", full_name: "Rohan Joshi", admission_number: "ADM-2024-007", roll_number: "07", gender: "MALE", class_name: "Grade 7", section: "B", qr_hash: "qr_rohan_007", status: "ACTIVE", parent_name: "Sanjay Joshi", parent_phone: "+91 98765 43216", alert_flag: false },
  { id: "demo-s8", full_name: "Meera Iyer", admission_number: "ADM-2024-008", roll_number: "08", gender: "FEMALE", class_name: "Grade 5", section: "A", qr_hash: "qr_meera_008", status: "ACTIVE", parent_name: "Venkat Iyer", parent_phone: "+91 98765 43217", alert_flag: false },
  { id: "demo-s9", full_name: "Vivaan Kapoor", admission_number: "ADM-2024-009", roll_number: "09", gender: "MALE", class_name: "Grade 8", section: "B", qr_hash: "qr_vivaan_009", status: "ACTIVE", parent_name: "Neha Kapoor", parent_phone: "+91 98765 43218", alert_flag: false },
  { id: "demo-s10", full_name: "Saanvi Mishra", admission_number: "ADM-2024-010", roll_number: "10", gender: "FEMALE", class_name: "Grade 6", section: "A", qr_hash: "qr_saanvi_010", status: "ACTIVE", parent_name: "Alok Mishra", parent_phone: "+91 98765 43219", alert_flag: true },
  { id: "demo-s11", full_name: "Aditya Rao", admission_number: "ADM-2024-011", roll_number: "11", gender: "MALE", class_name: "Grade 7", section: "A", qr_hash: "qr_aditya_011", status: "ACTIVE", parent_name: "Sunita Rao", parent_phone: "+91 98765 43220", alert_flag: false },
  { id: "demo-s12", full_name: "Prisha Verma", admission_number: "ADM-2024-012", roll_number: "12", gender: "FEMALE", class_name: "Grade 5", section: "B", qr_hash: "qr_prisha_012", status: "INACTIVE", parent_name: "Deepak Verma", parent_phone: "+91 98765 43221", alert_flag: false },
];

export function getDemoStudentById(studentId: string) {
  const s = DEMO_STUDENTS.find((st) => st.id === studentId);
  if (!s) return null;
  const [firstName, ...rest] = s.full_name.split(" ");
  const lastName = rest.join(" ");
  return {
    id: s.id,
    full_name: s.full_name,
    first_name: firstName,
    last_name: lastName,
    contact_phone: s.parent_phone,
    contact_email: null as string | null,
    qr_hash: s.qr_hash,
    status: s.status,
    created_at: "2024-01-15T10:00:00Z",
    admission_number: s.admission_number,
    roll_number: s.roll_number,
    gender: s.gender,
    aadhaar_last4: null as string | null,
    aadhaar_verified_at: null as string | null,
    religion: null as string | null,
    social_category: null as string | null,
    emergency_contact: s.parent_phone,
    dob: "2013-06-15",
    enrollment_date: "2024-04-01",
    academic_year: "2024-25",
    blood_group: "B+" as string | null,
    allergies: [] as string[],
    chronic_conditions: null as string | null,
    medications: null as string | null,
    learning_accommodations: null as string | null,
    special_instructions: null as string | null,
    alert_flag: s.alert_flag,
    photo_path: null as string | null,
    previous_school: null as string | null,
    transport_mode: null as string | null,
    transport_route: null as string | null,
    transport_pickup_point: null as string | null,
    enrollment_status: "ACTIVE",
    enrollment_status_reason: null as string | null,
    enrollment_status_date: null as string | null,
    class_id: `demo-c-${s.class_name.toLowerCase().replace(" ", "")}`,
    class_name: s.class_name,
    section: s.section,
    class_academic_year: "2024-25",
    parents: [
      {
        link_id: `demo-pl-${s.id}`,
        id: `demo-p-${s.id}`,
        full_name: s.parent_name,
        first_name: s.parent_name.split(" ")[0],
        last_name: s.parent_name.split(" ").slice(1).join(" "),
        contact_phone: s.parent_phone,
        contact_email: null as string | null,
        relation: "Father",
        is_emergency_contact: true,
      },
    ],
    siblings: [] as { id: string; full_name: string; admission_number: string }[],
    parent: {
      id: `demo-p-${s.id}`,
      full_name: s.parent_name,
      contact_phone: s.parent_phone,
      contact_email: null as string | null,
      relation: "Father",
      is_emergency_contact: true,
    },
  };
}

// ─── Staff ───

export const DEMO_STAFF = [
  { id: "demo-t1", full_name: "Dr. Priya Mehta", role: "school_admin", staff_role: "school_admin", qr_hash: "qr_priya_t1", status: "ACTIVE", contact_phone: "+91 99887 76650", contact_email: "priya@greenvalley.edu.in", designation: "Principal", department: "Administration", joined_date: "2019-04-01", classes: ["Grade 5 — A", "Grade 5 — B"] },
  { id: "demo-t2", full_name: "Rajendra Kumar", role: "teacher", staff_role: "teacher", qr_hash: "qr_rajendra_t2", status: "ACTIVE", contact_phone: "+91 99887 76651", contact_email: "rajendra@greenvalley.edu.in", designation: "Senior Teacher", department: "Mathematics", joined_date: "2020-07-15", classes: ["Grade 6 — A", "Grade 6 — B"] },
  { id: "demo-t3", full_name: "Sunita Deshmukh", role: "teacher", staff_role: "teacher", qr_hash: "qr_sunita_t3", status: "ACTIVE", contact_phone: "+91 99887 76652", contact_email: "sunita@greenvalley.edu.in", designation: "Teacher", department: "Science", joined_date: "2021-01-10", classes: ["Grade 7 — A", "Grade 7 — B"] },
  { id: "demo-t4", full_name: "Amit Sharma", role: "teacher", staff_role: "teacher", qr_hash: "qr_amit_t4", status: "ACTIVE", contact_phone: "+91 99887 76653", contact_email: "amit@greenvalley.edu.in", designation: "Teacher", department: "English", joined_date: "2022-03-20", classes: ["Grade 8 — A", "Grade 8 — B"] },
  { id: "demo-t5", full_name: "Deepa Nair", role: "teacher", staff_role: "teacher", qr_hash: "qr_deepa_t5", status: "ACTIVE", contact_phone: "+91 99887 76654", contact_email: "deepa@greenvalley.edu.in", designation: "Teacher", department: "Hindi", joined_date: "2021-06-01", classes: ["Grade 5 — A"] },
  { id: "demo-t6", full_name: "Ravi Patil", role: "staff", staff_role: "staff", qr_hash: "qr_ravi_t6", status: "ACTIVE", contact_phone: "+91 99887 76655", contact_email: "ravi@greenvalley.edu.in", designation: "Accountant", department: "Finance", joined_date: "2020-08-15", classes: [] as string[] },
  { id: "demo-t7", full_name: "Monica George", role: "staff", staff_role: "staff", qr_hash: "qr_monica_t7", status: "ACTIVE", contact_phone: "+91 99887 76656", contact_email: "monica@greenvalley.edu.in", designation: "Office Coordinator", department: "Administration", joined_date: "2023-01-05", classes: [] as string[] },
];

export function getDemoStaffById(staffId: string) {
  const s = DEMO_STAFF.find((st) => st.id === staffId);
  if (!s) return null;
  const [firstName, ...rest] = s.full_name.split(" ");
  return {
    ...s,
    first_name: firstName,
    last_name: rest.join(" "),
    created_at: s.joined_date,
    photo_path: null as string | null,
    email: `${firstName.toLowerCase()}@greenvalley.edu.in`,
    classes: s.classes.map((label, i) => {
      const [name, section] = label.split(" — ");
      return {
        assignment_id: `${s.id}-ct${i}`,
        class_id: `${s.id}-c${i}`,
        class_name: name,
        section: section ?? "",
        is_class_teacher: i === 0,
      };
    }),
  };
}

// ─── Attendance ───

export const DEMO_ATTENDANCE_SESSIONS = [
  { id: "demo-as1", session_date: today, class_name: "Grade 5", section: "A", marker_name: "Dr. Priya Mehta", status: "finalized" as const, total: 4, present: 3 },
  { id: "demo-as2", session_date: today, class_name: "Grade 6", section: "A", marker_name: "Rajendra Kumar", status: "finalized" as const, total: 3, present: 3 },
  { id: "demo-as3", session_date: today, class_name: "Grade 7", section: "A", marker_name: "Sunita Deshmukh", status: "open" as const, total: 2, present: 1 },
  { id: "demo-as4", session_date: today, class_name: "Grade 8", section: "A", marker_name: "Amit Sharma", status: "finalized" as const, total: 1, present: 1 },
  { id: "demo-as5", session_date: today, class_name: "Grade 5", section: "B", marker_name: "Deepa Nair", status: "open" as const, total: 2, present: 1 },
];

export const DEMO_ATTENDANCE_SUMMARY = {
  totalSessions: 5,
  presentPct: 82,
  absentCount: 3,
  pendingSessions: 2,
};

// ─── Fees ───

export const DEMO_LEDGERS = [
  { id: "demo-fl1", student_name: "Aarav Sharma", class_name: "Grade 5 — A", fee_type: "tuition", amount: 45000, final_amount: 45000, balance_due: 0, paid_amount: 45000, status: "paid" as const, due_date: "2024-03-31", academic_year: "2024-25" },
  { id: "demo-fl2", student_name: "Ananya Patel", class_name: "Grade 6 — A", fee_type: "tuition", amount: 48000, final_amount: 43200, balance_due: 19200, paid_amount: 24000, status: "partial" as const, due_date: "2024-03-31", academic_year: "2024-25" },
  { id: "demo-fl3", student_name: "Ishaan Reddy", class_name: "Grade 5 — B", fee_type: "tuition", amount: 45000, final_amount: 45000, balance_due: 45000, paid_amount: 0, status: "pending" as const, due_date: "2024-04-15", academic_year: "2024-25" },
  { id: "demo-fl4", student_name: "Diya Gupta", class_name: "Grade 7 — A", fee_type: "transport", amount: 12000, final_amount: 12000, balance_due: 0, paid_amount: 12000, status: "paid" as const, due_date: "2024-03-31", academic_year: "2024-25" },
  { id: "demo-fl5", student_name: "Arjun Singh", class_name: "Grade 6 — B", fee_type: "tuition", amount: 48000, final_amount: 48000, balance_due: 48000, paid_amount: 0, status: "overdue" as const, due_date: "2024-02-28", academic_year: "2024-25" },
  { id: "demo-fl6", student_name: "Kavya Nair", class_name: "Grade 8 — A", fee_type: "exam", amount: 5000, final_amount: 5000, balance_due: 0, paid_amount: 5000, status: "paid" as const, due_date: "2024-03-15", academic_year: "2024-25" },
  { id: "demo-fl7", student_name: "Rohan Joshi", class_name: "Grade 7 — B", fee_type: "tuition", amount: 50000, final_amount: 47000, balance_due: 22000, paid_amount: 25000, status: "partial" as const, due_date: "2024-04-30", academic_year: "2024-25" },
  { id: "demo-fl8", student_name: "Vivaan Kapoor", class_name: "Grade 8 — B", fee_type: "lab", amount: 8000, final_amount: 8000, balance_due: 0, paid_amount: 8000, status: "paid" as const, due_date: "2024-03-31", academic_year: "2024-25" },
];

export function getDemoLedgerById(ledgerId: string) {
  const l = DEMO_LEDGERS.find((le) => le.id === ledgerId);
  if (!l) return null;
  return {
    ...l,
    student_id: `demo-s${DEMO_LEDGERS.indexOf(l) + 1}`,
    installments:
      l.id === "demo-fl2"
        ? [
            {
              id: "demo-installment-1",
              sequence: 1,
              amount: 21600,
              paid_amount: 21600,
              due_date: "2024-03-15T00:00:00Z",
              status: "paid" as const,
              created_at: "2024-03-01T08:00:00Z",
              allocations: [
                {
                  transaction_id: `demo-tx-${l.id}`,
                  amount: 21600,
                  receipt_number: `RCP-2024-${String(DEMO_LEDGERS.indexOf(l) + 1).padStart(3, "0")}`,
                  received_at: "2024-03-10T10:30:00Z",
                },
              ],
            },
            {
              id: "demo-installment-2",
              sequence: 2,
              amount: 21600,
              paid_amount: 2400,
              due_date: "2024-04-15T00:00:00Z",
              status: "partial" as const,
              created_at: "2024-03-01T08:00:00Z",
              allocations: [
                {
                  transaction_id: `demo-tx-${l.id}`,
                  amount: 2400,
                  receipt_number: `RCP-2024-${String(DEMO_LEDGERS.indexOf(l) + 1).padStart(3, "0")}`,
                  received_at: "2024-03-10T10:30:00Z",
                },
              ],
            },
          ]
        : l.id === "demo-fl7"
          ? [
              {
                id: "demo-installment-3",
                sequence: 1,
                amount: 23500,
                paid_amount: 23500,
                due_date: "2024-03-20T00:00:00Z",
                status: "paid" as const,
                created_at: "2024-03-05T09:00:00Z",
                allocations: [
                  {
                    transaction_id: `demo-tx-${l.id}`,
                    amount: 23500,
                    receipt_number: `RCP-2024-${String(DEMO_LEDGERS.indexOf(l) + 1).padStart(3, "0")}`,
                    received_at: "2024-03-10T10:30:00Z",
                  },
                ],
              },
              {
                id: "demo-installment-4",
                sequence: 2,
                amount: 23500,
                paid_amount: 1500,
                due_date: "2024-04-20T00:00:00Z",
                status: "partial" as const,
                created_at: "2024-03-05T09:00:00Z",
                allocations: [
                  {
                    transaction_id: `demo-tx-${l.id}`,
                    amount: 1500,
                    receipt_number: `RCP-2024-${String(DEMO_LEDGERS.indexOf(l) + 1).padStart(3, "0")}`,
                    received_at: "2024-03-10T10:30:00Z",
                  },
                ],
              },
            ]
          : [],
    discounts:
      l.id === "demo-fl2"
        ? [
            {
              id: "demo-discount-1",
              discount_type: "percentage" as const,
              discount_value: 10,
              reason: "Sibling concession",
              created_at: "2024-03-05T09:30:00Z",
              created_by_name: "Ravi Patil",
            },
          ]
        : l.id === "demo-fl7"
          ? [
              {
                id: "demo-discount-2",
                discount_type: "fixed" as const,
                discount_value: 3000,
                reason: "Merit support",
                created_at: "2024-03-08T12:15:00Z",
                created_by_name: "Ravi Patil",
              },
            ]
          : [],
    transactions: [
      ...(l.paid_amount > 0 ? [{
        id: `demo-tx-${l.id}`,
        amount: l.paid_amount,
        payment_method: "upi" as const,
        transaction_type: "payment" as const,
        transaction_ref: `UPI-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
        receipt_number: `RCP-2024-${String(DEMO_LEDGERS.indexOf(l) + 1).padStart(3, "0")}`,
        received_at: "2024-03-10T10:30:00Z",
        received_by_name: "Ravi Patil",
        allocations:
          l.id === "demo-fl2"
            ? [
                { installment_id: "demo-installment-1", sequence: 1, amount: 21600 },
                { installment_id: "demo-installment-2", sequence: 2, amount: 2400 },
              ]
            : l.id === "demo-fl7"
              ? [
                  { installment_id: "demo-installment-3", sequence: 1, amount: 23500 },
                  { installment_id: "demo-installment-4", sequence: 2, amount: 1500 },
                ]
              : [],
      }] : []),
    ],
  };
}

// ─── Parents / Communications ───

export const DEMO_COMMUNICATIONS = [
  { id: "demo-c1", title: "Parent-Teacher Meeting — March 2024", channel: "in_app" as const, target_type: "all" as const, target_value: null, status: "sent" as const, sent_at: "2024-03-08T09:00:00Z", body: "Dear Parents, you are invited to the PTM on 15th March.", total_recipients: 300, delivered: 290, read: 245 },
  { id: "demo-c2", title: "Annual Day Rehearsal Schedule", channel: "sms" as const, target_type: "class" as const, target_value: "Grade 5 — A", status: "sent" as const, sent_at: "2024-03-06T14:00:00Z", body: "Rehearsal starts at 3 PM every Friday.", total_recipients: 42, delivered: 42, read: 38 },
  { id: "demo-c3", title: "Fee Payment Reminder", channel: "in_app" as const, target_type: "all" as const, target_value: null, status: "sent" as const, sent_at: "2024-03-04T11:00:00Z", body: "Kindly clear outstanding fee dues by 15th March.", total_recipients: 300, delivered: 295, read: 210 },
  { id: "demo-c4", title: "Holiday Notice — Holi", channel: "in_app" as const, target_type: "all" as const, target_value: null, status: "sent" as const, sent_at: "2024-03-01T08:00:00Z", body: "School will remain closed on 25th March for Holi.", total_recipients: 300, delivered: 300, read: 280 },
  { id: "demo-c5", title: "Science Fair Invitation", channel: "email" as const, target_type: "class" as const, target_value: "Grade 7 — A", status: "draft" as const, sent_at: null, body: "You are invited to participate in the Science Fair.", total_recipients: 0, delivered: 0, read: 0 },
];

export const DEMO_COMM_SUMMARY = {
  totalSent: 4,
  drafts: 1,
  totalRecipients: 942,
  readRate: 78,
};

// ─── Dashboard KPIs ───

export const DEMO_DASHBOARD_KPIS = {
  totalStudents: 12,
  totalStaff: 7,
  attendancePct: 82,
  presentCount: 9,
  totalRecords: 12,
  pendingFees: 117000,
};

export const DEMO_RECENT_ACTIVITY = [
  { id: "demo-al1", action: "marked attendance for", entity_type: "Grade 5 — A", actor_name: "Dr. Priya Mehta", metadata: null, created_at: new Date().toISOString() },
  { id: "demo-al2", action: "collected fee from", entity_type: "Aarav Sharma", actor_name: "Ravi Patil", metadata: null, created_at: new Date(Date.now() - 3600000).toISOString() },
  { id: "demo-al3", action: "sent communication", entity_type: "Parent-Teacher Meeting", actor_name: "Dr. Priya Mehta", metadata: null, created_at: new Date(Date.now() - 7200000).toISOString() },
  { id: "demo-al4", action: "registered new student", entity_type: "Saanvi Mishra", actor_name: "Monica George", metadata: null, created_at: new Date(Date.now() - 86400000).toISOString() },
  { id: "demo-al5", action: "finalized attendance for", entity_type: "Grade 8 — A", actor_name: "Amit Sharma", metadata: null, created_at: new Date(Date.now() - 90000000).toISOString() },
];

export const DEMO_ATTENDANCE_OVERVIEW = [
  { className: "Grade 5 — A", date: today, present: 3, total: 4, status: "finalized" },
  { className: "Grade 6 — A", date: today, present: 3, total: 3, status: "finalized" },
  { className: "Grade 7 — A", date: today, present: 1, total: 2, status: "open" },
  { className: "Grade 8 — A", date: today, present: 1, total: 1, status: "finalized" },
  { className: "Grade 5 — B", date: today, present: 1, total: 2, status: "open" },
];

// ─── Reports ───

export const DEMO_ATTENDANCE_REPORT = {
  classStats: [
    { class_name: "Grade 5 — A", total_sessions: 22, avg_present: 92, avg_absent: 5, avg_late: 3, students: 4 },
    { class_name: "Grade 5 — B", total_sessions: 22, avg_present: 85, avg_absent: 10, avg_late: 5, students: 2 },
    { class_name: "Grade 6 — A", total_sessions: 21, avg_present: 96, avg_absent: 3, avg_late: 1, students: 3 },
    { class_name: "Grade 6 — B", total_sessions: 21, avg_present: 88, avg_absent: 8, avg_late: 4, students: 1 },
    { class_name: "Grade 7 — A", total_sessions: 20, avg_present: 78, avg_absent: 15, avg_late: 7, students: 2 },
    { class_name: "Grade 7 — B", total_sessions: 20, avg_present: 90, avg_absent: 7, avg_late: 3, students: 1 },
    { class_name: "Grade 8 — A", total_sessions: 19, avg_present: 94, avg_absent: 4, avg_late: 2, students: 1 },
    { class_name: "Grade 8 — B", total_sessions: 19, avg_present: 91, avg_absent: 6, avg_late: 3, students: 1 },
  ],
  totalSessions: 164,
  avgAttendance: 89,
  totalClasses: 8,
};

export const DEMO_FEE_REPORT = {
  collection: { total_demand: 261000, total_collected: 119000, outstanding: 142000, collection_rate: 46, overdue_count: 1 },
  byType: [
    { type: "tuition", demand: 236000, collected: 94000, outstanding: 142000 },
    { type: "transport", demand: 12000, collected: 12000, outstanding: 0 },
    { type: "exam", demand: 5000, collected: 5000, outstanding: 0 },
    { type: "lab", demand: 8000, collected: 8000, outstanding: 0 },
  ],
  byMethod: [
    { method: "UPI", amount: 95000, count: 5 },
    { method: "Cash", amount: 19000, count: 2 },
    { method: "Cheque", amount: 5000, count: 1 },
  ],
};

export const DEMO_ENROLLMENT_REPORT = {
  enrollment: { total_students: 12, active: 11, inactive: 1, new_this_year: 12, male: 6, female: 6 },
  byClass: [
    { class_name: "Grade 5 — A", students: 2, male: 1, female: 1 },
    { class_name: "Grade 5 — B", students: 2, male: 1, female: 1 },
    { class_name: "Grade 6 — A", students: 2, male: 0, female: 2 },
    { class_name: "Grade 6 — B", students: 1, male: 1, female: 0 },
    { class_name: "Grade 7 — A", students: 1, male: 0, female: 1 },
    { class_name: "Grade 7 — B", students: 1, male: 1, female: 0 },
    { class_name: "Grade 8 — A", students: 1, male: 0, female: 1 },
    { class_name: "Grade 8 — B", students: 1, male: 1, female: 0 },
  ],
};

export const DEMO_COMMUNICATIONS_REPORT = {
  stats: { total_sent: 4, total_recipients: 942, delivered: 927, read: 773, delivery_rate: 98, read_rate: 82 },
  byChannel: [
    { channel: "In-App", sent: 3, delivered: 885, read: 735 },
    { channel: "SMS", sent: 1, delivered: 42, read: 38 },
    { channel: "Email", sent: 0, delivered: 0, read: 0 },
  ],
  recent: [
    { title: "Parent-Teacher Meeting — March 2024", target: "All Parents", channel: "In-App", sent_at: "2024-03-08T09:00:00Z", recipients: 300, delivered: 290, read: 245 },
    { title: "Annual Day Rehearsal Schedule", target: "Grade 5 — A", channel: "SMS", sent_at: "2024-03-06T14:00:00Z", recipients: 42, delivered: 42, read: 38 },
    { title: "Fee Payment Reminder", target: "All Parents", channel: "In-App", sent_at: "2024-03-04T11:00:00Z", recipients: 300, delivered: 295, read: 210 },
    { title: "Holiday Notice — Holi", target: "All Parents", channel: "In-App", sent_at: "2024-03-01T08:00:00Z", recipients: 300, delivered: 300, read: 280 },
  ],
};

// ─── Audit Logs (demo) ───

export const DEMO_AUDIT_LOGS = [
  { id: "demo-audit-1", action: "student.register", entity_type: "profile", entity_id: "demo-s10", actor_name: "Monica George", metadata: { student_name: "Saanvi Mishra" }, created_at: new Date(Date.now() - 86400000).toISOString() },
  { id: "demo-audit-2", action: "attendance.mark", entity_type: "attendance_session", entity_id: "demo-as1", actor_name: "Dr. Priya Mehta", metadata: { class: "Grade 5 — A" }, created_at: new Date().toISOString() },
  { id: "demo-audit-3", action: "fee.collect", entity_type: "fee_ledger", entity_id: "demo-fl1", actor_name: "Ravi Patil", metadata: { student: "Aarav Sharma", amount: 45000 }, created_at: new Date(Date.now() - 3600000).toISOString() },
  { id: "demo-audit-4", action: "communication.send", entity_type: "communication", entity_id: "demo-c1", actor_name: "Dr. Priya Mehta", metadata: { title: "Parent-Teacher Meeting" }, created_at: new Date(Date.now() - 7200000).toISOString() },
  { id: "demo-audit-5", action: "staff.update", entity_type: "profile", entity_id: "demo-t4", actor_name: "Dr. Priya Mehta", metadata: { staff_name: "Amit Sharma" }, created_at: new Date(Date.now() - 172800000).toISOString() },
];
