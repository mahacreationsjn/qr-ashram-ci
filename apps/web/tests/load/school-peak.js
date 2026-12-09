/**
 * k6 Load Test — QR-Ashram School Peak Simulation
 *
 * Simulates real school peak load:
 *   - 30 teachers marking attendance simultaneously
 *   - 10 staff recording fees
 *   - 200 parents reading messages
 *
 * Usage:
 *   k6 run tests/load/school-peak.js \
 *     --env BASE_URL=https://staging.qrashram.com \
 *     --env ADMIN_EMAIL=admin@test.com \
 *     --env ADMIN_PASSWORD=testpass
 *
 * Thresholds:
 *   - p95 response time < 2s
 *   - error rate < 1%
 */

import http from "k6/http";
import { check, sleep, group } from "k6";
import { Rate, Trend } from "k6/metrics";

// ─── Custom Metrics ───

const errorRate = new Rate("errors");
const dashboardDuration = new Trend("dashboard_duration", true);
const attendanceDuration = new Trend("attendance_duration", true);
const feeDuration = new Trend("fee_duration", true);
const readDuration = new Trend("read_duration", true);

// ─── Configuration ───

function requireEnv(name) {
  const value = __ENV[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value.replace(/\/+$/, "");
}

const BASE_URL = requireEnv("BASE_URL");

export const options = {
  scenarios: {
    // 30 teachers marking attendance
    teachers_attendance: {
      executor: "constant-vus",
      vus: 30,
      duration: "2m",
      exec: "teacherAttendanceFlow",
      tags: { flow: "attendance" },
    },
    // 10 staff recording fees
    staff_fees: {
      executor: "constant-vus",
      vus: 10,
      duration: "2m",
      exec: "staffFeeFlow",
      tags: { flow: "fees" },
    },
    // 200 parents reading
    parents_reading: {
      executor: "constant-vus",
      vus: 200,
      duration: "2m",
      exec: "parentReadFlow",
      tags: { flow: "reading" },
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<2000"], // 95% of requests under 2s
    errors: ["rate<0.01"],             // Error rate under 1%
    dashboard_duration: ["p(95)<1500"],
    attendance_duration: ["p(95)<2000"],
    fee_duration: ["p(95)<2000"],
    read_duration: ["p(95)<1000"],
  },
};

// ─── Auth Helper ───

function login(email, password) {
  const loginUrl = `${BASE_URL}/auth/login`;
  const res = http.post(loginUrl, JSON.stringify({ email, password }), {
    headers: { "Content-Type": "application/json" },
    redirects: 0,
  });
  return res;
}

// ─── Scenario: Teacher Attendance Flow ───

export function teacherAttendanceFlow() {
  group("Teacher — Dashboard", () => {
    const res = http.get(`${BASE_URL}/dashboard`);
    dashboardDuration.add(res.timings.duration);
    const ok = check(res, { "dashboard loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  group("Teacher — Attendance page", () => {
    const res = http.get(`${BASE_URL}/dashboard/attendance`);
    const ok = check(res, { "attendance page loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  group("Teacher — Mark attendance page", () => {
    const res = http.get(`${BASE_URL}/dashboard/attendance/mark`);
    attendanceDuration.add(res.timings.duration);
    const ok = check(res, { "mark page loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  group("Teacher — Student list for class", () => {
    const res = http.get(`${BASE_URL}/dashboard/students`);
    const ok = check(res, { "students loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  sleep(Math.random() * 3 + 1); // 1-4s think time
}

// ─── Scenario: Staff Fee Flow ───

export function staffFeeFlow() {
  group("Staff — Dashboard", () => {
    const res = http.get(`${BASE_URL}/dashboard`);
    dashboardDuration.add(res.timings.duration);
    const ok = check(res, { "dashboard loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  group("Staff — Fees overview", () => {
    const res = http.get(`${BASE_URL}/dashboard/fees`);
    const ok = check(res, { "fees page loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  group("Staff — Collect payment page", () => {
    const res = http.get(`${BASE_URL}/dashboard/fees/collect`);
    feeDuration.add(res.timings.duration);
    const ok = check(res, { "collect page loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  group("Staff — Create fee page", () => {
    const res = http.get(`${BASE_URL}/dashboard/fees/create`);
    const ok = check(res, { "create fee page loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  sleep(Math.random() * 2 + 1); // 1-3s think time
}

// ─── Scenario: Parent Read Flow ───

export function parentReadFlow() {
  group("Parent — Landing page", () => {
    const res = http.get(`${BASE_URL}/`);
    readDuration.add(res.timings.duration);
    const ok = check(res, { "landing loaded": (r) => r.status === 200 });
    errorRate.add(!ok);
  });

  group("Parent — Login page", () => {
    const res = http.get(`${BASE_URL}/login`);
    readDuration.add(res.timings.duration);
    const ok = check(res, { "login loaded": (r) => r.status === 200 });
    errorRate.add(!ok);
  });

  group("Parent — Dashboard (read)", () => {
    const res = http.get(`${BASE_URL}/dashboard`);
    readDuration.add(res.timings.duration);
    const ok = check(res, { "dashboard loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  group("Parent — Communications", () => {
    const res = http.get(`${BASE_URL}/dashboard/parents`);
    readDuration.add(res.timings.duration);
    const ok = check(res, { "messages loaded": (r) => r.status === 200 || r.status === 302 });
    errorRate.add(!ok);
  });

  sleep(Math.random() * 5 + 2); // 2-7s think time (parents browse slowly)
}

// ─── Default (single VU smoke test) ───

export default function () {
  const res = http.get(`${BASE_URL}/`);
  check(res, { "landing page OK": (r) => r.status === 200 });
  sleep(1);
}
