"use client";

import { useState, useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { buildApiUrl } from "@/lib/api-base-url";

type MovementType = "SECTION_CHANGE" | "CLASS_CHANGE" | "ACADEMIC_PROMOTION";
type Step = "closed" | "type" | "class" | "reason" | "preview" | "submitting";

interface ClassOption {
  id: string;
  name: string;
  section: string;
}

interface MovementHistoryItem {
  movementId: string;
  type: MovementType;
  fromClass: { name: string; section: string; academicYear: string };
  toClass: { name: string; section: string; academicYear: string };
  reason: string;
  effectiveDate: string;
  createdAt: string;
  actor: { fullName: string };
}

const TYPE_LABELS: Record<MovementType, string> = {
  SECTION_CHANGE: "Section Change",
  CLASS_CHANGE: "Class Change",
  ACADEMIC_PROMOTION: "Academic Promotion",
};

const TYPE_DESCRIPTIONS: Record<MovementType, string> = {
  SECTION_CHANGE: "Move to a different section within the same class level",
  CLASS_CHANGE: "Move to a different class within the same academic year",
  ACADEMIC_PROMOTION: "Promote to a new class in the next academic year",
};

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function ClassChangeForm({
  studentId,
  currentClassName,
  currentSection,
  currentAcademicYear,
  classOptions,
}: {
  studentId: string;
  currentClassName: string;
  currentSection: string;
  currentAcademicYear: string;
  classOptions: ClassOption[];
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("closed");
  const [moveType, setMoveType] = useState<MovementType | "">("");
  const [targetClassId, setTargetClassId] = useState("");
  const [reason, setReason] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayISO());
  const [toAcademicYear, setToAcademicYear] = useState("");
  const [error, setError] = useState("");
  const [history, setHistory] = useState<MovementHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  const targetClass = classOptions.find((c) => c.id === targetClassId);

  const reset = useCallback(() => {
    setStep("closed");
    setMoveType("");
    setTargetClassId("");
    setReason("");
    setEffectiveDate(todayISO());
    setToAcademicYear("");
    setError("");
  }, []);

  const fetchHistory = useCallback((signal?: AbortSignal) => {
    void fetch(buildApiUrl(`/api/students/${studentId}/movements`), { signal })
      .then(async (response) => {
        if (response.ok) {
          const data = await response.json();
          if (!signal?.aborted) setHistory(data.items ?? []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!signal?.aborted) setHistoryLoading(false);
      });
  }, [studentId]);

  useEffect(() => {
    const controller = new AbortController();
    fetchHistory(controller.signal);
    return () => controller.abort();
  }, [fetchHistory]);

  async function handleSubmit() {
    setError("");
    setStep("submitting");

    const body: Record<string, string> = {
      type: moveType as string,
      targetClassId,
      reason: reason.trim(),
      effectiveDate,
    };
    if (moveType === "ACADEMIC_PROMOTION" && toAcademicYear) {
      body.toAcademicYear = toAcademicYear;
    }

    try {
      const res = await fetch(buildApiUrl(`/api/students/${studentId}/move`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Move failed");
        setStep("preview");
        return;
      }

      reset();
      setHistoryLoading(true);
      fetchHistory();
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
      setStep("preview");
    }
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-charcoal mb-4">
        Current Class
      </h2>

      {currentClassName ? (
        <div className="rounded-lg border border-indigo-100 bg-indigo-50 p-4">
          <p className="text-sm font-medium text-indigo-800">
            {currentClassName}
            {currentSection ? ` — ${currentSection}` : ""}
          </p>
          <p className="text-xs text-indigo-600 mt-1">
            Academic Year: {currentAcademicYear}
          </p>
        </div>
      ) : (
        <p className="text-sm text-gray-inst">No class assigned.</p>
      )}

      {/* Move Student trigger */}
      {step === "closed" && (
        <button
          type="button"
          onClick={() => setStep("type")}
          className="mt-4 inline-flex items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-100"
        >
          Move Student
        </button>
      )}

      {/* Step 1: Select Type */}
      {step === "type" && (
        <div className="mt-4 space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/30 p-4">
          <p className="text-xs font-medium text-gray-inst uppercase">Step 1 — Select Movement Type</p>
          <div className="space-y-2">
            {(Object.keys(TYPE_LABELS) as MovementType[]).map((t) => (
              <label
                key={t}
                className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${moveType === t
                  ? "border-indigo-400 bg-indigo-50"
                  : "border-gray-200 bg-white hover:bg-gray-50"
                  }`}
              >
                <input
                  type="radio"
                  name="moveType"
                  value={t}
                  checked={moveType === t}
                  onChange={() => setMoveType(t)}
                  className="mt-0.5"
                />
                <div>
                  <p className="text-sm font-medium text-charcoal">{TYPE_LABELS[t]}</p>
                  <p className="text-xs text-gray-inst">{TYPE_DESCRIPTIONS[t]}</p>
                </div>
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              disabled={!moveType}
              onClick={() => setStep("class")}
              className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech disabled:opacity-50"
            >
              Next
            </button>
            <button
              type="button"
              onClick={reset}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Select Class */}
      {step === "class" && (
        <div className="mt-4 space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/30 p-4">
          <p className="text-xs font-medium text-gray-inst uppercase">
            Step 2 — Select Target Class
            <span className="ml-2 text-indigo-600 normal-case">({TYPE_LABELS[moveType as MovementType]})</span>
          </p>
          <div className="max-h-48 overflow-y-auto space-y-1 rounded-md border border-gray-200 bg-white p-2">
            {classOptions.map((cls) => (
              <button
                key={cls.id}
                type="button"
                onClick={() => setTargetClassId(cls.id)}
                className={`w-full text-left rounded-md px-3 py-2 text-sm transition-colors ${targetClassId === cls.id
                  ? "bg-indigo-100 text-indigo-800 font-medium border border-indigo-300"
                  : "hover:bg-gray-50 text-charcoal"
                  }`}
              >
                {cls.name} — {cls.section}
              </button>
            ))}
          </div>

          {moveType === "ACADEMIC_PROMOTION" && (
            <div>
              <label className="text-xs font-medium text-gray-inst uppercase">Target Academic Year</label>
              <input
                value={toAcademicYear}
                onChange={(e) => setToAcademicYear(e.target.value)}
                placeholder="e.g. 2026-27"
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setStep("type")}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Back
            </button>
            <button
              type="button"
              disabled={!targetClassId || (moveType === "ACADEMIC_PROMOTION" && !toAcademicYear)}
              onClick={() => setStep("reason")}
              className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech disabled:opacity-50"
            >
              Next
            </button>
            <button
              type="button"
              onClick={reset}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Enter Reason */}
      {step === "reason" && (
        <div className="mt-4 space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/30 p-4">
          <p className="text-xs font-medium text-gray-inst uppercase">Step 3 — Reason for Move</p>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Enter reason for this class movement…"
            rows={3}
            maxLength={500}
            className="block w-full rounded-md border border-gray-300 px-3 py-2 text-sm resize-none"
          />
          <p className="text-xs text-gray-inst">{reason.length}/500</p>

          <div>
            <label className="text-xs font-medium text-gray-inst uppercase">Effective Date</label>
            <input
              type="date"
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setStep("class")}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Back
            </button>
            <button
              type="button"
              disabled={reason.trim().length === 0}
              onClick={() => setStep("preview")}
              className="rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech disabled:opacity-50"
            >
              Preview
            </button>
            <button
              type="button"
              onClick={reset}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Preview & Confirm */}
      {(step === "preview" || step === "submitting") && (
        <div className="mt-4 space-y-3 rounded-lg border border-amber-200 bg-amber-50/30 p-4">
          <p className="text-xs font-semibold text-amber-700 uppercase">Review &amp; Confirm</p>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs text-gray-inst">Type</p>
              <p className="font-medium text-charcoal">{TYPE_LABELS[moveType as MovementType]}</p>
            </div>
            <div>
              <p className="text-xs text-gray-inst">Effective Date</p>
              <p className="font-medium text-charcoal">{effectiveDate}</p>
            </div>
            <div>
              <p className="text-xs text-gray-inst">From</p>
              <p className="font-medium text-charcoal">
                {currentClassName}{currentSection ? ` — ${currentSection}` : ""}{" "}
                <span className="text-xs text-gray-inst">({currentAcademicYear})</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-inst">To</p>
              <p className="font-medium text-charcoal">
                {targetClass ? `${targetClass.name} — ${targetClass.section}` : "—"}{" "}
                {moveType === "ACADEMIC_PROMOTION" && toAcademicYear && (
                  <span className="text-xs text-gray-inst">({toAcademicYear})</span>
                )}
              </p>
            </div>
            <div className="col-span-2">
              <p className="text-xs text-gray-inst">Reason</p>
              <p className="font-medium text-charcoal">{reason}</p>
            </div>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setStep("reason")}
              disabled={step === "submitting"}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50 disabled:opacity-50"
            >
              Back
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={step === "submitting"}
              className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
            >
              {step === "submitting" ? "Moving…" : "Confirm Move"}
            </button>
            <button
              type="button"
              onClick={reset}
              disabled={step === "submitting"}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-charcoal hover:bg-gray-50 disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Movement Timeline */}
      {history.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-semibold text-charcoal mb-3">Movement Timeline</h3>
          <div className="space-y-3">
            {history.map((m) => (
              <div
                key={m.movementId}
                className="flex gap-3 rounded-lg border border-gray-100 bg-gray-50 p-3 text-sm"
              >
                <div className="mt-0.5 h-2 w-2 flex-shrink-0 rounded-full bg-indigo-400" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-charcoal">
                    {TYPE_LABELS[m.type]}
                  </p>
                  <p className="text-xs text-gray-inst">
                    {m.fromClass.name} {m.fromClass.section} → {m.toClass.name} {m.toClass.section}
                  </p>
                  <p className="text-xs text-gray-inst mt-1">{m.reason}</p>
                  <p className="text-xs text-gray-inst mt-1">
                    {new Date(m.createdAt).toLocaleDateString()} · by {m.actor.fullName}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {historyLoading && (
        <p className="mt-4 text-xs text-gray-inst">Loading history…</p>
      )}
    </div>
  );
}
