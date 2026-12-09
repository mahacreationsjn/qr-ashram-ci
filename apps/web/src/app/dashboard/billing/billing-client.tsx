"use client";

import { useState } from "react";
import { createPendingSubscription, type BillingData } from "./actions";
import { buildApiUrl } from "@/lib/api-base-url";

const statusColors: Record<string, string> = {
  active: "bg-emerald-100 text-emerald-800",
  pending: "bg-amber-100 text-amber-800",
  expired: "bg-red-100 text-red-800",
  cancelled: "bg-gray-100 text-gray-600",
  trial: "bg-blue-100 text-blue-800",
  issued: "bg-emerald-100 text-emerald-800",
  void: "bg-gray-100 text-gray-600",
};

const planLabels: Record<string, string> = {
  starter: "Starter",
  professional: "Professional",
  enterprise: "Enterprise",
};

export function BillingClient({ data }: { data: BillingData }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubscribe() {
    setLoading(true);
    setError(null);

    const result = await createPendingSubscription();
    if (result.error) {
      setError(result.error);
      setLoading(false);
      return;
    }

    // Create Razorpay order
    const res = await fetch(buildApiUrl("/api/razorpay/create-order"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription_id: result.subscriptionId }),
    });

    if (!res.ok) {
      setError("Payment gateway is currently under setup. Please contact support to activate your subscription.");
      setLoading(false);
      return;
    }

    const order = await res.json();

    // Open Razorpay checkout
    const options = {
      key: order.key_id,
      amount: order.amount,
      currency: order.currency,
      name: "QR-Ashram",
      description: "Institutional Subscription + Setup Fee",
      order_id: order.order_id,
      handler: () => {
        // Webhook handles actual activation; just reload to check status
        window.location.reload();
      },
      theme: { color: "#1F2A44" },
    };

    const Razorpay = (window as unknown as Record<string, unknown>).Razorpay as
      | (new (opts: Record<string, unknown>) => { open: () => void; on: (event: string, cb: () => void) => void })
      | undefined;
    if (!Razorpay) {
      setError("Payment gateway failed to load. Please refresh and try again.");
      setLoading(false);
      return;
    }

    const rzp = new Razorpay(options);
    rzp.on("payment.failed", () => {
      setError("Payment failed. Please try again.");
      setLoading(false);
    });
    rzp.open();
    setLoading(false);
  }

  const school = data.school;
  const sub = data.subscription;
  const subStatus = sub?.status ?? school?.subscription_status ?? "trial";
  const isActive = subStatus === "active";

  return (
    <>
      {/* Razorpay checkout script */}
      <script src="https://checkout.razorpay.com/v1/checkout.js" async />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Current Plan */}
      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-gray-inst">
              Current Plan
            </p>
            <p className="mt-1 text-xl font-bold text-indigo-brand">
              {planLabels[school?.current_plan ?? "starter"] ?? "Starter"}
            </p>
            <span
              className={`mt-2 inline-block rounded-full px-3 py-0.5 text-xs font-semibold ${statusColors[subStatus] ?? statusColors.trial
                }`}
            >
              {subStatus.charAt(0).toUpperCase() + subStatus.slice(1)}
            </span>
          </div>

          {!isActive && (
            <button
              onClick={handleSubscribe}
              disabled={loading}
              className="rounded-full bg-saffron px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-saffron/90 disabled:opacity-50"
            >
              {loading ? "Processing…" : "Subscribe Now"}
            </button>
          )}
        </div>
      </div>

      {/* Subscription Details */}
      <div className="grid gap-6 sm:grid-cols-3">
        <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-inst">
            Students
          </p>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {sub?.student_count ?? school?.student_count ?? "—"}
          </p>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-inst">
            Annual Amount
          </p>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {sub?.annual_amount
              ? `₹${Number(sub.annual_amount).toLocaleString("en-IN")}`
              : "—"}
          </p>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-inst">
            Next Renewal
          </p>
          <p className="mt-1 text-2xl font-bold text-charcoal">
            {sub?.renewal_date
              ? new Date(sub.renewal_date).toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })
              : "—"}
          </p>
        </div>
      </div>

      {/* Payment History */}
      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-indigo-brand">
          Payment History
        </h2>
        {data.payments.length === 0 ? (
          <p className="mt-4 text-sm text-gray-inst">No payments yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                  <th className="pb-2 pr-4">Date</th>
                  <th className="pb-2 pr-4">Amount</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2">Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-4 text-charcoal">
                      {new Date(p.created_at).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </td>
                    <td className="py-2 pr-4 font-medium text-charcoal">
                      ₹{Number(p.amount).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2 pr-4">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusColors[p.status] ?? "bg-gray-100 text-gray-600"
                          }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-2 font-mono text-xs text-gray-inst">
                      {p.razorpay_payment_id ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Invoices */}
      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-indigo-brand">Invoices</h2>
        {data.invoices.length === 0 ? (
          <p className="mt-4 text-sm text-gray-inst">No invoices yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                  <th className="pb-2 pr-4">Invoice #</th>
                  <th className="pb-2 pr-4">Date</th>
                  <th className="pb-2 pr-4">Taxable</th>
                  <th className="pb-2 pr-4">GST (18%)</th>
                  <th className="pb-2 pr-4">Total</th>
                  <th className="pb-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2 pr-4 font-mono text-xs text-indigo-brand">
                      {inv.invoice_number}
                    </td>
                    <td className="py-2 pr-4 text-charcoal">
                      {new Date(inv.invoice_date).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </td>
                    <td className="py-2 pr-4 text-charcoal">
                      ₹{Number(inv.taxable_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 pr-4 text-charcoal">
                      ₹{Number(inv.gst_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2 pr-4 font-medium text-charcoal">
                      ₹{Number(inv.total_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusColors[inv.status] ?? "bg-gray-100 text-gray-600"}`}>
                        {inv.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
