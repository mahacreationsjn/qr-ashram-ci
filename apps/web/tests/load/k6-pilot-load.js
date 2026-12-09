// QR-Ashram — k6 Load Test: Pilot School Simulation
// Simulates realistic pilot usage: 40 teachers + 15 staff + 300 parents
// Run: k6 run tests/load/k6-pilot-load.js --env BASE_URL=https://ashram.quantum-rishi.com

import http from "k6/http";
import { check, sleep, group } from "k6";
import { Rate, Trend } from "k6/metrics";

const errorRate = new Rate("errors");
const attendanceLatency = new Trend("attendance_latency");
const feeLatency = new Trend("fee_latency");
const dashboardLatency = new Trend("dashboard_latency");

function requireEnv(name) {
  const value = __ENV[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value.replace(/\/+$/, "");
}

const BASE_URL = requireEnv("BASE_URL");

// ─── Scenarios ───
// Pilot school: ~40 teachers, ~15 admin/staff, ~300 parents
// Peak concurrent: morning attendance (8:30-9:00 AM)

export const options = {
  scenarios: {
    // Teachers marking attendance (peak morning burst)
    teachers_attendance: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: 20 }, // ramp up
        { duration: "2m", target: 40 }, // peak: all teachers marking
        { duration: "30s", target: 0 }, // ramp down
      ],
      exec: "teacherAttendance",
    },

    // Staff collecting fees (spread throughout day)
    staff_fees: {
      executor: "constant-vus",
      vus: 15,
      duration: "3m",
      exec: "staffFees",
      startTime: "30s",
    },

    // Parents reading dashboard (constant background)
    parent_dashboard: {
      executor: "ramping-vus",
      startVUs: 10,
      stages: [
        { duration: "1m", target: 100 },
        { duration: "2m", target: 300 },
        { duration: "30s", target: 0 },
      ],
      exec: "parentDashboard",
      startTime: "15s",
    },
  },

  thresholds: {
    http_req_duration: ["p(95)<2000", "p(99)<5000"], // 95th < 2s, 99th < 5s
    errors: ["rate<0.05"], // < 5% error rate
    attendance_latency: ["p(95)<3000"], // attendance actions < 3s
    fee_latency: ["p(95)<3000"], // fee actions < 3s
    dashboard_latency: ["p(95)<1500"], // dashboard reads < 1.5s
  },
};

// ─── Teacher: Mark Attendance ───

export function teacherAttendance() {
  group("Teacher — Mark Attendance", () => {
    // 1. Load attendance page
    const dashRes = http.get(`${BASE_URL}/dashboard/attendance`);
    check(dashRes, { "attendance page loaded": (r) => r.status === 200 || r.status === 302 });
    dashboardLatency.add(dashRes.timings.duration);
    sleep(1);

    // 2. Load class list
    const classRes = http.get(`${BASE_URL}/dashboard/attendance?classId=test`);
    check(classRes, { "class list loaded": (r) => r.status === 200 || r.status === 302 });
    sleep(2);

    // 3. Submit attendance marks (simulated form post)
    const markRes = http.post(`${BASE_URL}/dashboard/attendance`, null, {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    check(markRes, { "attendance submitted": (r) => r.status < 500 });
    attendanceLatency.add(markRes.timings.duration);
    errorRate.add(markRes.status >= 500);

    sleep(Math.random() * 3 + 1); // 1-4s between actions
  });
}

// ─── Staff: Collect Fees ───

export function staffFees() {
  group("Staff — Collect Fee", () => {
    // 1. Load fees page
    const feesRes = http.get(`${BASE_URL}/dashboard/fees`);
    check(feesRes, { "fees page loaded": (r) => r.status === 200 || r.status === 302 });
    dashboardLatency.add(feesRes.timings.duration);
    sleep(2);

    // 2. Search for student ledger
    const searchRes = http.get(`${BASE_URL}/dashboard/fees?search=test`);
    check(searchRes, { "student search loaded": (r) => r.status === 200 || r.status === 302 });
    sleep(1);

    // 3. Submit payment
    const payRes = http.post(`${BASE_URL}/dashboard/fees`, null, {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    check(payRes, { "payment submitted": (r) => r.status < 500 });
    feeLatency.add(payRes.timings.duration);
    errorRate.add(payRes.status >= 500);

    sleep(Math.random() * 5 + 3); // 3-8s between payments
  });
}

// ─── Parent: View Dashboard ───

export function parentDashboard() {
  group("Parent — View Dashboard", () => {
    // 1. Load main dashboard
    const dashRes = http.get(`${BASE_URL}/dashboard`);
    check(dashRes, { "dashboard loaded": (r) => r.status === 200 || r.status === 302 });
    dashboardLatency.add(dashRes.timings.duration);
    sleep(2);

    // 2. View student profile
    const studentRes = http.get(`${BASE_URL}/dashboard/students`);
    check(studentRes, { "students page loaded": (r) => r.status === 200 || r.status === 302 });
    dashboardLatency.add(studentRes.timings.duration);
    sleep(3);

    // 3. Check attendance report
    const reportRes = http.get(`${BASE_URL}/dashboard/reports/attendance`);
    check(reportRes, { "attendance report loaded": (r) => r.status === 200 || r.status === 302 });
    dashboardLatency.add(reportRes.timings.duration);
    errorRate.add(reportRes.status >= 500);

    sleep(Math.random() * 10 + 5); // parents browse slowly: 5-15s
  });
}
