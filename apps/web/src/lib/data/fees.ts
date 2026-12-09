import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_LEDGERS, getDemoLedgerById } from "@/lib/data/demo-seed";

function isMissingComputeFinalAmountError(error: { code?: string; message?: string } | null) {
  return error?.code === "PGRST202" && error.message?.includes("compute_final_amount");
}

async function loadFinalAmount(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ledgerId: string,
  fallbackAmount: number
) {
  const { data, error } = await supabase.rpc("compute_final_amount", {
    p_ledger_id: ledgerId,
  });

  if (error) {
    if (isMissingComputeFinalAmountError(error)) {
      return fallbackAmount;
    }

    throw error;
  }

  return Number(data ?? fallbackAmount);
}

function resolveInstallmentStatus(
  amount: number,
  paidAmount: number,
  dueDate: string,
  nowTimestamp: number = Date.now()
) {
  const dueAt = new Date(dueDate).getTime();
  const isOverdue = Number.isFinite(dueAt) && dueAt < nowTimestamp;

  if (paidAmount >= amount) {
    return "paid";
  }

  if (isOverdue) {
    return "overdue";
  }

  if (paidAmount === 0) {
    return "pending";
  }

  return "partial";
}

export interface GetLedgersParams {
  q?: string;
  status?: string;
  type?: string;
}

export type FeeLedgerStatus = "paid" | "partial" | "pending" | "overdue" | "cancelled";

export interface FeeDiscountRecord {
  id: string;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  reason: string | null;
  created_at: string;
  created_by_name: string;
}

export interface FeeInstallmentAllocationRecord {
  transaction_id: string;
  amount: number;
  receipt_number: string | null;
  received_at: string | null;
}

export interface FeeTransactionInstallmentAllocationRecord {
  installment_id: string;
  sequence: number;
  amount: number;
}

export interface FeeInstallmentRecord {
  id: string;
  sequence: number;
  amount: number;
  paid_amount: number;
  due_date: string;
  status: "pending" | "partial" | "paid" | "overdue";
  created_at: string;
  allocations: FeeInstallmentAllocationRecord[];
}

function unwrapJoinedRow<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

export async function getLedgers(params: GetLedgersParams = {}) {
  const q = params.q?.trim() ?? "";
  const status = params.status?.trim() ?? "";
  const type = params.type?.trim() ?? "";

  if (await isDemoMode()) {
    return DEMO_LEDGERS.filter((ledger) => {
      const matchesQuery = q
        ? ledger.student_name.toLowerCase().includes(q.toLowerCase())
        : true;
      const matchesStatus = status ? ledger.status === status : true;
      const matchesType = type ? ledger.fee_type === type : true;
      return matchesQuery && matchesStatus && matchesType;
    });
  }
  const supabase = await createClient();

  let ledgersQuery = supabase
    .from("fee_ledgers")
    .select(`
      id,
      student_id,
      fee_type,
      amount,
      due_date,
      academic_year,
      status,
      paid_amount,
      student:profiles!fee_ledgers_tenant_id_student_id_fkey!inner (
        full_name
      )
    `)
    .order("created_at", { ascending: false });

  if (q) {
    ledgersQuery = ledgersQuery.ilike("student.full_name", `%${q}%`);
  }
  if (status) {
    ledgersQuery = ledgersQuery.eq("status", status);
  }
  if (type) {
    ledgersQuery = ledgersQuery.eq("fee_type", type);
  }

  const { data, error } = await ledgersQuery;

  if (error) throw error;

  const finalAmountMap = new Map<string, number>();
  await Promise.all(
    (data ?? []).map(async (ledger) => {
      const fallbackAmount = Number(ledger.amount ?? 0);
      const finalAmount = await loadFinalAmount(supabase, ledger.id, fallbackAmount);
      finalAmountMap.set(ledger.id, finalAmount);
    })
  );

  // Get class info for each student
  const studentIds = (data ?? [])
    .map((l) => {
      const s = l.student as unknown as { full_name: string } | null;
      return s ? l.student_id : null;
    })
    .filter(Boolean);

  const allStudentIds = [...new Set(studentIds)];

  const { data: classAssignments } = await supabase
    .from("class_students")
    .select(`
      student_profile_id,
      classes ( name, section )
    `)
    .in("student_profile_id", allStudentIds.length > 0 ? allStudentIds : ["__none__"])
    .is("deleted_at", null);

  const classMap = new Map<string, string>();
  for (const ca of classAssignments ?? []) {
    const cls = ca.classes as unknown as { name: string; section: string } | null;
    if (cls) classMap.set(ca.student_profile_id, `${cls.name} ${cls.section}`);
  }

  return (data ?? []).map((l) => {
    const student = l.student as unknown as { full_name: string } | null;
    const spId = l.student_id;

    return {
      id: l.id,
      student_name: student?.full_name ?? "",
      class_name: classMap.get(spId) ?? "",
      fee_type: l.fee_type,
      amount: Number(l.amount),
      final_amount: finalAmountMap.get(l.id) ?? Number(l.amount),
      due_date: l.due_date,
      academic_year: l.academic_year,
      status: l.status as FeeLedgerStatus,
      paid_amount: Number(l.paid_amount ?? 0),
      balance_due: Math.max((finalAmountMap.get(l.id) ?? Number(l.amount)) - Number(l.paid_amount ?? 0), 0),
    };
  });
}

export async function getLedgerById(ledgerId: string) {
  if (await isDemoMode()) return getDemoLedgerById(ledgerId);
  const supabase = await createClient();

  const { data: ledger, error } = await supabase
    .from("fee_ledgers")
    .select(`
      id,
      student_id,
      fee_type,
      amount,
      due_date,
      academic_year,
      status,
      paid_amount,
      created_at,
      student:profiles!fee_ledgers_tenant_id_student_id_fkey (
        full_name,
        contact_phone
      )
    `)
    .eq("id", ledgerId)
    .single();

  if (error) throw error;

  const { data: classAssignment, error: classError } = await supabase
    .from("class_students")
    .select(`
      classes (
        name,
        section
      )
    `)
    .eq("student_profile_id", ledger.student_id)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();

  if (classError) throw classError;

  // Get payment history
  const { data: transactions } = await supabase
    .from("fee_transactions")
    .select("id, amount, payment_method, transaction_ref, receipt_number, received_at, received_by, transaction_type")
    .eq("ledger_id", ledgerId)
    .order("created_at", { ascending: false });

  const { data: installments, error: installmentError } = await supabase
    .from("fee_installments")
    .select("id, sequence, amount, paid_amount, due_date, status, created_at")
    .eq("ledger_id", ledgerId)
    .order("sequence", { ascending: true });

  if (installmentError) throw installmentError;

  const transactionIds = [...new Set((transactions ?? []).map((transaction) => transaction.id).filter(Boolean))] as string[];
  const installmentIds = [...new Set((installments ?? []).map((installment) => installment.id).filter(Boolean))] as string[];

  let allocationRows: Array<{
    transaction_id: string;
    installment_id: string;
    amount: number;
    installment: { id: string; sequence: number } | { id: string; sequence: number }[] | null;
    transaction:
      | { id: string; receipt_number: string | null; received_at: string | null }
      | { id: string; receipt_number: string | null; received_at: string | null }[]
      | null;
  }> = [];

  if (transactionIds.length > 0 && installmentIds.length > 0) {
    const { data: allocations, error: allocationsError } = await supabase
      .from("fee_installment_allocations")
      .select(`
        transaction_id,
        installment_id,
        amount,
        installment:fee_installments!fee_installment_allocations_installment_id_fkey (
          id,
          sequence
        ),
        transaction:fee_transactions!fee_installment_allocations_transaction_id_fkey (
          id,
          receipt_number,
          received_at
        )
      `)
      .in("transaction_id", transactionIds)
      .in("installment_id", installmentIds);

    if (allocationsError) throw allocationsError;

    allocationRows = (allocations ?? []) as typeof allocationRows;
  }

  const { data: discounts, error: discountError } = await supabase
    .from("fee_discounts")
    .select("id, discount_type, discount_value, reason, created_at, created_by")
    .eq("ledger_id", ledgerId)
    .order("created_at", { ascending: false });

  if (discountError) throw discountError;

  const receiverIds = [...new Set((transactions ?? []).map((transaction) => transaction.received_by).filter(Boolean))] as string[];
  const discountCreatorIds = [...new Set((discounts ?? []).map((discount) => discount.created_by).filter(Boolean))] as string[];
  const profileIds = [...new Set([...receiverIds, ...discountCreatorIds])];

  let profileNameMap = new Map<string, string>();
  if (profileIds.length > 0) {
    const { data: receivers, error: receiverError } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", profileIds);

    if (receiverError) throw receiverError;

    profileNameMap = new Map((receivers ?? []).map((receiver) => [receiver.id, receiver.full_name]));
  }

  const finalAmount = await loadFinalAmount(supabase, ledgerId, Number(ledger.amount ?? 0));
  const paidAmount = Number(ledger.paid_amount ?? 0);
  const balanceDue = Math.max(finalAmount - paidAmount, 0);

  const student = ledger.student as unknown as { full_name: string; contact_phone: string | null } | null;
  const cls = classAssignment?.classes as unknown as { name: string; section: string | null } | null;
  const nowTimestamp = Date.now();
  const orderedInstallments = (installments ?? []).map((installment) => {
    const amount = Number(installment.amount);
    const paidAmount = Number(installment.paid_amount ?? 0);

    return {
      id: installment.id,
      sequence: Number(installment.sequence),
      amount,
      paid_amount: paidAmount,
      due_date: installment.due_date,
      status: resolveInstallmentStatus(
        amount,
        paidAmount,
        installment.due_date,
        nowTimestamp
      ),
      created_at: installment.created_at,
    };
  });

  const installmentAllocations = new Map<string, FeeInstallmentAllocationRecord[]>();
  const transactionAllocations = new Map<string, FeeTransactionInstallmentAllocationRecord[]>();

  for (const allocation of allocationRows
    .map((row) => ({
      transaction_id: row.transaction_id,
      installment_id: row.installment_id,
      amount: Number(row.amount ?? 0),
      installment: unwrapJoinedRow(row.installment),
      transaction: unwrapJoinedRow(row.transaction),
    }))
    .filter(
      (row): row is {
        transaction_id: string;
        installment_id: string;
        amount: number;
        installment: { id: string; sequence: number };
        transaction: { id: string; receipt_number: string | null; received_at: string | null };
      } => Boolean(row.installment && row.transaction)
    )
    .sort((left, right) => {
      const leftReceivedAt = left.transaction.received_at ? new Date(left.transaction.received_at).getTime() : 0;
      const rightReceivedAt = right.transaction.received_at ? new Date(right.transaction.received_at).getTime() : 0;

      if (leftReceivedAt !== rightReceivedAt) {
        return leftReceivedAt - rightReceivedAt;
      }

      if (left.installment.sequence !== right.installment.sequence) {
        return left.installment.sequence - right.installment.sequence;
      }

      return left.transaction_id.localeCompare(right.transaction_id);
    })) {
    const installmentEntry: FeeInstallmentAllocationRecord = {
      transaction_id: allocation.transaction_id,
      amount: allocation.amount,
      receipt_number: allocation.transaction.receipt_number,
      received_at: allocation.transaction.received_at,
    };
    const transactionEntry: FeeTransactionInstallmentAllocationRecord = {
      installment_id: allocation.installment_id,
      sequence: Number(allocation.installment.sequence),
      amount: allocation.amount,
    };

    installmentAllocations.set(allocation.installment_id, [
      ...(installmentAllocations.get(allocation.installment_id) ?? []),
      installmentEntry,
    ]);
    transactionAllocations.set(allocation.transaction_id, [
      ...(transactionAllocations.get(allocation.transaction_id) ?? []),
      transactionEntry,
    ]);
  }

  return {
    id: ledger.id,
    student_name: student?.full_name ?? "",
    student_phone: student?.contact_phone ?? "",
    class_name: cls ? `${cls.name}${cls.section ? ` — ${cls.section}` : ""}` : "",
    fee_type: ledger.fee_type,
    amount: Number(ledger.amount),
    final_amount: finalAmount,
    due_date: ledger.due_date,
    academic_year: ledger.academic_year,
    status: ledger.status as FeeLedgerStatus,
    paid_amount: paidAmount,
    balance_due: balanceDue,
    created_at: ledger.created_at,
    installments: orderedInstallments.map((installment) => ({
      ...installment,
      allocations: installmentAllocations.get(installment.id) ?? [],
    })),
    discounts: (discounts ?? []).map((discount) => ({
      id: discount.id,
      discount_type: discount.discount_type as "percentage" | "fixed",
      discount_value: Number(discount.discount_value),
      reason: discount.reason,
      created_at: discount.created_at,
      created_by_name: discount.created_by ? profileNameMap.get(discount.created_by) ?? "Unknown" : "System",
    })),
    transactions: (transactions ?? []).map((t) => ({
      id: t.id,
      amount: Number(t.amount),
      payment_method: t.payment_method,
      transaction_ref: t.transaction_ref,
      receipt_number: t.receipt_number,
      received_at: t.received_at,
      received_by_name: profileNameMap.get(t.received_by) ?? "Unknown",
      transaction_type: t.transaction_type ?? "payment",
      allocations: transactionAllocations.get(t.id) ?? [],
    })),
  };
}
