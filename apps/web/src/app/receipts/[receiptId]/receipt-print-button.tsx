"use client";

export function ReceiptPrintButton() {
  return (
    <button type="button" onClick={() => window.print()}
      className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white print:hidden">
      Print receipt
    </button>
  );
}
