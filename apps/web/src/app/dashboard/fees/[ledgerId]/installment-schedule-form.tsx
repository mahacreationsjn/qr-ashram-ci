"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createInstallmentSchedule, type FeeInstallmentActionState } from "../actions";

type InstallmentScheduleFormProps = {
  ledgerId: string;
  finalAmount: number;
  defaultDueDate: string;
};

type CustomScheduleRow = {
  sequence: number;
  amount: string;
  dueDate: string;
};

function toIsoStartOfDay(value: string) {
  return new Date(`${value}T00:00:00.000Z`).toISOString();
}

function addMonths(value: string, monthOffset: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + monthOffset);
  return date.toISOString().slice(0, 10);
}

function buildSplitSchedule(count: number, finalAmount: number, startDate: string) {
  const totalPaise = Math.round(finalAmount * 100);
  const basePaise = Math.floor(totalPaise / count);
  const remainderPaise = totalPaise - basePaise * count;

  return Array.from({ length: count }, (_, index) => ({
    sequence: index + 1,
    amount: Number(((basePaise + (index === count - 1 ? remainderPaise : 0)) / 100).toFixed(2)),
    dueDate: toIsoStartOfDay(addMonths(startDate, index)),
  }));
}

export function InstallmentScheduleForm({
  ledgerId,
  finalAmount,
  defaultDueDate,
}: InstallmentScheduleFormProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [mode, setMode] = useState<"split" | "custom">("split");
  const [splitCount, setSplitCount] = useState("3");
  const [splitStartDate, setSplitStartDate] = useState(defaultDueDate.slice(0, 10));
  const [clientError, setClientError] = useState<string | null>(null);
  const [customRows, setCustomRows] = useState<CustomScheduleRow[]>([
    { sequence: 1, amount: "", dueDate: defaultDueDate.slice(0, 10) },
  ]);
  const [state, formAction, isPending] = useActionState<FeeInstallmentActionState, FormData>(
    createInstallmentSchedule,
    {}
  );

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      router.refresh();
    }
  }, [router, state.success]);

  function updateCustomRow(index: number, patch: Partial<CustomScheduleRow>) {
    setCustomRows((rows) =>
      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row))
    );
  }

  function addCustomRow() {
    setCustomRows((rows) => [
      ...rows,
      {
        sequence: rows.length + 1,
        amount: "",
        dueDate: defaultDueDate.slice(0, 10),
      },
    ]);
  }

  function removeCustomRow(index: number) {
    setCustomRows((rows) =>
      rows
        .filter((_, rowIndex) => rowIndex !== index)
        .map((row, rowIndex) => ({ ...row, sequence: rowIndex + 1 }))
    );
  }

  function buildCustomSchedule() {
    return customRows.map((row, index) => ({
      sequence: index + 1,
      amount: Number.parseFloat(row.amount),
      dueDate: toIsoStartOfDay(row.dueDate),
    }));
  }

  async function submitSchedule(formData: FormData) {
    setClientError(null);

    let schedule: Array<{ sequence: number; amount: number; dueDate: string }>;
    if (mode === "split") {
      const count = Number.parseInt(splitCount, 10);
      if (!Number.isInteger(count) || count <= 0) {
        setClientError("Installment count must be a positive whole number.");
        return;
      }

      if (!splitStartDate) {
        setClientError("Start date is required.");
        return;
      }

      schedule = buildSplitSchedule(count, finalAmount, splitStartDate);
    } else {
      if (customRows.some((row) => !row.amount || Number.parseFloat(row.amount) <= 0 || !row.dueDate)) {
        setClientError("Each custom installment needs a positive amount and due date.");
        return;
      }

      schedule = buildCustomSchedule();
    }

    formData.set("schedule_json", JSON.stringify(schedule));
    return formAction(formData);
  }

  const splitPreview = (() => {
    const count = Number.parseInt(splitCount, 10);
    if (!Number.isInteger(count) || count <= 0 || !splitStartDate) {
      return [] as Array<{ sequence: number; amount: number; dueDate: string }>;
    }

    return buildSplitSchedule(count, finalAmount, splitStartDate);
  })();

  return (
    <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-6 py-4">
        <h2 className="text-lg font-semibold text-charcoal">Create Installment Schedule</h2>
        <p className="text-sm text-gray-inst">
          Build an even split or define a custom due-date schedule for this fee.
        </p>
      </div>

      <form ref={formRef} action={submitSchedule} className="space-y-5 px-6 py-5">
        <input type="hidden" name="ledger_id" value={ledgerId} />
        <input type="hidden" name="schedule_json" value="[]" />

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode("split")}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              mode === "split"
                ? "bg-indigo-brand text-white"
                : "border border-gray-200 bg-white text-charcoal hover:bg-gray-50"
            }`}
          >
            Split into N installments
          </button>
          <button
            type="button"
            onClick={() => setMode("custom")}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              mode === "custom"
                ? "bg-indigo-brand text-white"
                : "border border-gray-200 bg-white text-charcoal hover:bg-gray-50"
            }`}
          >
            Custom schedule
          </button>
        </div>

        {mode === "split" ? (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="split-count" className="text-sm font-medium text-charcoal">
                  Number of installments
                </label>
                <input
                  id="split-count"
                  type="number"
                  min="1"
                  value={splitCount}
                  onChange={(event) => setSplitCount(event.target.value)}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="split-start-date" className="text-sm font-medium text-charcoal">
                  First due date
                </label>
                <input
                  id="split-start-date"
                  type="date"
                  value={splitStartDate}
                  onChange={(event) => setSplitStartDate(event.target.value)}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-lg border border-blue-100 bg-blue-50 p-4">
              <p className="text-sm font-medium text-blue-800">Preview</p>
              <div className="mt-3 space-y-2">
                {splitPreview.map((item) => (
                  <div key={item.sequence} className="flex items-center justify-between text-sm text-blue-900">
                    <span>Installment {item.sequence}</span>
                    <span>
                      ₹{item.amount.toLocaleString("en-IN")} · {new Date(item.dueDate).toLocaleDateString("en-IN")}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {customRows.map((row, index) => (
              <div key={row.sequence} className="grid gap-3 rounded-lg border border-gray-200 p-4 sm:grid-cols-[80px_1fr_1fr_auto]">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium uppercase tracking-wide text-gray-inst">Seq</label>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-charcoal">
                    {index + 1}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium uppercase tracking-wide text-gray-inst">Amount</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={row.amount}
                    onChange={(event) => updateCustomRow(index, { amount: event.target.value })}
                    className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium uppercase tracking-wide text-gray-inst">Due date</label>
                  <input
                    type="date"
                    value={row.dueDate}
                    onChange={(event) => updateCustomRow(index, { dueDate: event.target.value })}
                    className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => removeCustomRow(index)}
                    disabled={customRows.length === 1}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={addCustomRow}
              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Add installment row
            </button>
          </div>
        )}

        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-inst">
          Final amount to schedule: <span className="font-semibold text-charcoal">₹{finalAmount.toLocaleString("en-IN")}</span>
        </div>

        {(clientError || state.error) && (
          <p className="text-sm text-red-600">{clientError ?? state.error}</p>
        )}

        <button
          type="submit"
          disabled={isPending}
          className="inline-flex items-center justify-center rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-brand/90 disabled:opacity-50"
        >
          {isPending ? "Creating schedule..." : "Create Installment Schedule"}
        </button>
      </form>
    </div>
  );
}