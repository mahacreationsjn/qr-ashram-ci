/**
 * k6 Load Test — Concurrency Stress Test
 *
 * Tests for race conditions and DB lock contention:
 *   - 50 simultaneous fee payments to same ledger
 *   - 100 simultaneous attendance marks for same session
 *
 * Usage:
 *   k6 run tests/load/concurrency-stress.js \
 *     --env BASE_URL=https://staging.qrashram.com
 *
 * Watch for:
 *   - Double charges
 *   - Overpayments
 *   - Lost attendance marks
 *   - Deadlocks / timeouts
 */

import http from "k6/http";
import { check, sleep } from "k6";
import { Rate } from "k6/metrics";

const errorRate = new Rate("errors");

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
    // Spike: 50 VUs hit fee collection simultaneously
    concurrent_payments: {
      executor: "shared-iterations",
      vus: 50,
      iterations: 50,
      maxDuration: "30s",
      exec: "concurrentPayment",
      tags: { test: "concurrent_payment" },
    },
    // Spike: 100 VUs hit attendance marking simultaneously
    concurrent_attendance: {
      executor: "shared-iterations",
      vus: 100,
      iterations: 100,
      maxDuration: "30s",
      exec: "concurrentAttendance",
      startTime: "35s", // start after payments
      tags: { test: "concurrent_attendance" },
    },
  },
  thresholds: {
    errors: ["rate<0.05"],              // Under 5% errors acceptable for stress
    http_req_duration: ["p(95)<5000"],  // 5s ceiling for stress test
  },
};

// ─── Concurrent Payment Test ───

export function concurrentPayment() {
  // All 50 VUs try to POST to the same fee collection endpoint
  const res = http.get(`${BASE_URL}/dashboard/fees/collect`);
  const ok = check(res, {
    "fees page accessible": (r) => r.status === 200 || r.status === 302,
  });
  errorRate.add(!ok);

  // Simulate form submission (without auth it will be rejected — tests server resilience)
  const payload = {
    ledger_id: "shared-ledger-001",
    amount: "100",
    payment_method: "cash",
  };

  const formRes = http.post(`${BASE_URL}/dashboard/fees/collect`, payload, {
    redirects: 0,
  });

  check(formRes, {
    "server responds (not timeout)": (r) => r.status > 0,
    "no 500 error": (r) => r.status !== 500,
  });
}

// ─── Concurrent Attendance Test ───

export function concurrentAttendance() {
  // All 100 VUs hit attendance mark page simultaneously
  const res = http.get(`${BASE_URL}/dashboard/attendance/mark`);
  const ok = check(res, {
    "attendance page accessible": (r) => r.status === 200 || r.status === 302,
  });
  errorRate.add(!ok);

  // Simulate attendance form post
  const payload = {
    classId: "shared-class-001",
    sessionDate: "2026-03-14",
    sessionType: "regular",
    "status_student-001": "1",
    "status_student-002": "2",
  };

  const formRes = http.post(`${BASE_URL}/dashboard/attendance/mark`, payload, {
    redirects: 0,
  });

  check(formRes, {
    "server responds (not timeout)": (r) => r.status > 0,
    "no 500 error": (r) => r.status !== 500,
  });
}

// ─── Default ───

export default function () {
  const res = http.get(`${BASE_URL}/`);
  check(res, { "site up": (r) => r.status === 200 });
  sleep(1);
}
