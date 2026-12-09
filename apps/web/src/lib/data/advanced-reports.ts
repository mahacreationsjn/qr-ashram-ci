import { z } from "zod";
import { checkAccess } from "@/lib/rbac";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { createClient } from "@/lib/supabase/server";

const dateValueSchema = z.string().date();
const studentIdSchema = z.string().uuid();

const financialSummarySchema = z.object({
  tenant_id: z.string().uuid(),
  total_fees: z.number().int().nonnegative(),
  total_base_amount: z.number().nonnegative(),
  total_collected: z.number().nonnegative(),
  total_outstanding: z.number().nonnegative(),
  total_fixed_discounts: z.number().nonnegative(),
  total_percentage_discounts: z.number().nonnegative(),
  /** Pre-summed in data layer from view columns. Not computed in UI. */
  total_discounts: z.number().nonnegative(),
});

const installmentStatusSchema = z.object({
  installment_id: z.string().uuid(),
  ledger_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  student_id: z.string().uuid(),
  sequence: z.number().int().positive(),
  due_date: z.string(),
  amount: z.number().nonnegative(),
  paid_amount: z.number().nonnegative(),
  status: z.enum(["pending", "partial", "paid", "overdue"]),
  outstanding_amount: z.number().nonnegative(),
  computed_status: z.enum(["pending", "partial", "paid", "overdue", "due"]),
  created_at: z.string().optional(),
});

const studentLedgerSchema = z.object({
  student_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  full_name: z.string(),
  first_name: z.string(),
  last_name: z.string(),
  fee_count: z.number().int().nonnegative(),
  total_fee_amount: z.number().nonnegative(),
  total_paid_amount: z.number().nonnegative(),
  total_outstanding: z.number().nonnegative(),
  installment_count: z.number().int().nonnegative(),
  paid_installments_amount: z.number().nonnegative(),
  outstanding_installments_amount: z.number().nonnegative(),
  total_payments: z.number().nonnegative(),
  total_refunds: z.number().nonnegative(),
  transaction_count: z.number().int().nonnegative(),
  allocation_count: z.number().int().nonnegative(),
  last_fee_update: z.string().nullable(),
  last_transaction_date: z.string().nullable(),
});

const dailyCollectionSchema = z.object({
  collection_date: z.string(),
  tenant_id: z.string().uuid(),
  payment_method: z.enum(["cash", "upi", "bank_transfer", "card", "cheque"]),
  transaction_count: z.number().int().nonnegative(),
  total_collected: z.number().nonnegative(),
  total_refunded: z.number().nonnegative(),
  net_collected: z.number().nonnegative(),
});

export type AdvancedReportsAccessResult =
  | { ok: true; tenantId: string }
  | { ok: false; reason: "unauthenticated" | "forbidden" | "feature_disabled" };

export type AdvancedReportsAccessFailureReason = Extract<
  AdvancedReportsAccessResult,
  { ok: false }
>["reason"];

export type AdvancedReportFilters = {
  startDate?: string;
  endDate?: string;
  studentId?: string;
};

export type StudentOption = {
  id: string;
  fullName: string;
};

export type SortDirection = "asc" | "desc";

export type InstallmentsSortKey =
  | "due_date"
  | "sequence"
  | "amount"
  | "paid_amount"
  | "outstanding_amount"
  | "computed_status";

export type DailyCollectionsSortKey =
  | "collection_date"
  | "payment_method"
  | "transaction_count"
  | "total_collected"
  | "total_refunded"
  | "net_collected";

export type TablePage<T, SortKey extends string> = {
  rows: T[];
  totalCount: number;
  currentPage: number;
  pageSize: number;
  totalPages: number;
  sort: SortKey;
  order: SortDirection;
};

export type DailyCollectionTrendPoint = {
  collectionDate: string;
  totalCollected: number;
  totalRefunded: number;
  totalNetCollected: number;
  transactionCount: number;
  heightPercent: number;
};

/** Aligned chart arrays — labels[i] corresponds to values[i]. No UI computation needed. */
export type DailyCollectionChartData = {
  /** MM-DD date labels, one per aggregated day. */
  labels: string[];
  /** Net collected amount per day, in the same order as labels. */
  values: number[];
};

export type DailyCollectionTrend = {
  /** Full domain objects for the bar chart and table. */
  points: DailyCollectionTrendPoint[];
  /** Chart-ready aligned arrays — consume directly without transformation. */
  chart: DailyCollectionChartData;
};

/** Aligned chart arrays — labels[i] → values[i] → percentages[i]. No UI computation needed. */
export type InstallmentDistributionChartData = {
  /** Status labels in priority order: overdue, due, partial, pending, paid. */
  labels: string[];
  /** Installment count per status. */
  values: number[];
  /** Pre-computed percentage per status (rounded, sums to ~100). */
  percentages: number[];
};

export type InstallmentStatusDistributionItem = {
  status: InstallmentStatus["computed_status"];
  count: number;
  percent: number;
};

export type InstallmentStatusDistribution = {
  items: InstallmentStatusDistributionItem[];
  totalCount: number;
  /** Chart-ready aligned arrays — consume directly without transformation. */
  chart: InstallmentDistributionChartData;
};

export type FinancialSummary = z.infer<typeof financialSummarySchema>;
export type InstallmentStatus = z.infer<typeof installmentStatusSchema>;
export type StudentLedger = z.infer<typeof studentLedgerSchema>;
export type DailyCollection = z.infer<typeof dailyCollectionSchema>;

const DEFAULT_PAGE_SIZE = 20;

function parsePositiveInt(value: string | string[] | undefined, fallback: number): number {
  if (typeof value !== "string") return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return parsed;
}

function parseSortDirection(value: string | string[] | undefined, fallback: SortDirection = "asc"): SortDirection {
  if (value === "asc") return "asc";
  if (value === "desc") return "desc";
  return fallback;
}

function parseEnumValue<T extends string>(
  value: string | string[] | undefined,
  allowed: readonly T[],
  fallback: T
): T {
  if (typeof value !== "string") return fallback;
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function parseAdvancedReportFilters(input: {
  startDate?: string | string[];
  endDate?: string | string[];
  studentId?: string | string[];
}): AdvancedReportFilters {
  const startDate = typeof input.startDate === "string" ? input.startDate.trim() : undefined;
  const endDate = typeof input.endDate === "string" ? input.endDate.trim() : undefined;
  const studentId = typeof input.studentId === "string" ? input.studentId.trim() : undefined;

  return {
    startDate: startDate ? dateValueSchema.parse(startDate) : undefined,
    endDate: endDate ? dateValueSchema.parse(endDate) : undefined,
    studentId: studentId ? studentIdSchema.parse(studentId) : undefined,
  };
}

export async function getAdvancedReportsAccess(): Promise<AdvancedReportsAccessResult> {
  // Fee reports: school_admin only (teachers see no fee data, M2 Q7 pending).
  const access = await checkAccess("school_admin");
  if ("error" in access) {
    return {
      ok: false,
      reason: access.error === "Not authenticated." ? "unauthenticated" : "forbidden",
    };
  }

  const enabled = await isFeatureEnabled(access.ctx.tenantId, "advanced_reports");
  if (!enabled) {
    return { ok: false, reason: "feature_disabled" };
  }

  return { ok: true, tenantId: access.ctx.tenantId };
}

export async function getFinancialSummary(filters: AdvancedReportFilters): Promise<FinancialSummary> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    throw new Error(`advanced_reports_access:${access.reason}`);
  }

  if (filters.studentId) {
    const studentLedger = await getStudentLedger(filters.studentId);
    return {
      tenant_id: studentLedger.tenant_id,
      total_fees: studentLedger.fee_count,
      total_base_amount: studentLedger.total_fee_amount,
      total_collected: studentLedger.total_paid_amount,
      total_outstanding: studentLedger.total_outstanding,
      total_fixed_discounts: 0,
      total_percentage_discounts: 0,
      total_discounts: 0,
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("financial_summary_view")
    .select("*")
    .eq("tenant_id", access.tenantId)
    .single();

  if (error && error.code !== "PGRST116") {
    throw error;
  }

  const raw = data ?? {
    tenant_id: access.tenantId,
    total_fees: 0,
    total_base_amount: 0,
    total_collected: 0,
    total_outstanding: 0,
    total_fixed_discounts: 0,
    total_percentage_discounts: 0,
  };

  return financialSummarySchema.parse({
    ...raw,
    total_discounts: (raw.total_fixed_discounts ?? 0) + (raw.total_percentage_discounts ?? 0),
  });
}

export async function getInstallments(filters: AdvancedReportFilters): Promise<InstallmentStatus[]> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    throw new Error(`advanced_reports_access:${access.reason}`);
  }

  const supabase = await createClient();
  let query = supabase
    .from("installment_status_view")
    .select("*")
    .eq("tenant_id", access.tenantId);

  if (filters.studentId) {
    query = query.eq("student_id", filters.studentId);
  }
  if (filters.startDate) {
    query = query.gte("due_date", filters.startDate);
  }
  if (filters.endDate) {
    query = query.lte("due_date", filters.endDate);
  }

  const { data, error } = await query.order("due_date", { ascending: true });
  if (error) {
    throw error;
  }

  return z.array(installmentStatusSchema).parse(data ?? []);
}

export async function getDailyCollections(filters: AdvancedReportFilters): Promise<DailyCollection[]> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    throw new Error(`advanced_reports_access:${access.reason}`);
  }

  const supabase = await createClient();
  let query = supabase
    .from("daily_collection_view")
    .select("*")
    .eq("tenant_id", access.tenantId);

  if (filters.startDate) {
    query = query.gte("collection_date", filters.startDate);
  }
  if (filters.endDate) {
    query = query.lte("collection_date", filters.endDate);
  }

  const { data, error } = await query.order("collection_date", { ascending: false });
  if (error) {
    throw error;
  }

  return z.array(dailyCollectionSchema).parse(data ?? []);
}

export async function getStudentLedger(studentId: string): Promise<StudentLedger> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    throw new Error(`advanced_reports_access:${access.reason}`);
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("student_ledger_view")
    .select("*")
    .eq("tenant_id", access.tenantId)
    .eq("student_id", studentId)
    .single();

  if (error) {
    throw error;
  }

  return studentLedgerSchema.parse(data);
}

export async function getStudentOptions(): Promise<StudentOption[]> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    throw new Error(`advanced_reports_access:${access.reason}`);
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("tenant_id", access.tenantId)
    .eq("role", "student")
    .is("deleted_at", null)
    .order("full_name", { ascending: true });

  if (error) {
    throw error;
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    fullName: row.full_name,
  }));
}

export function parseInstallmentsTableState(input: {
  page?: string | string[];
  sort?: string | string[];
  order?: string | string[];
}) {
  const sortKeys = [
    "due_date",
    "sequence",
    "amount",
    "paid_amount",
    "outstanding_amount",
    "computed_status",
  ] as const;

  return {
    currentPage: parsePositiveInt(input.page, 1),
    pageSize: DEFAULT_PAGE_SIZE,
    sort: parseEnumValue(input.sort, sortKeys, "due_date"),
    order: parseSortDirection(input.order, "asc"),
  };
}

export function parseDailyCollectionsTableState(input: {
  page?: string | string[];
  sort?: string | string[];
  order?: string | string[];
}) {
  const sortKeys = [
    "collection_date",
    "payment_method",
    "transaction_count",
    "total_collected",
    "total_refunded",
    "net_collected",
  ] as const;

  return {
    currentPage: parsePositiveInt(input.page, 1),
    pageSize: DEFAULT_PAGE_SIZE,
    sort: parseEnumValue(input.sort, sortKeys, "collection_date"),
    order: parseSortDirection(input.order, "desc"),
  };
}

export async function getInstallmentsPage(
  filters: AdvancedReportFilters,
  state: ReturnType<typeof parseInstallmentsTableState>
): Promise<TablePage<InstallmentStatus, InstallmentsSortKey>> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    throw new Error(`advanced_reports_access:${access.reason}`);
  }

  const supabase = await createClient();
  let countQuery = supabase
    .from("installment_status_view")
    .select("installment_id", { count: "exact", head: true })
    .eq("tenant_id", access.tenantId);

  let dataQuery = supabase
    .from("installment_status_view")
    .select("*")
    .eq("tenant_id", access.tenantId);

  if (filters.studentId) {
    countQuery = countQuery.eq("student_id", filters.studentId);
    dataQuery = dataQuery.eq("student_id", filters.studentId);
  }
  if (filters.startDate) {
    countQuery = countQuery.gte("due_date", filters.startDate);
    dataQuery = dataQuery.gte("due_date", filters.startDate);
  }
  if (filters.endDate) {
    countQuery = countQuery.lte("due_date", filters.endDate);
    dataQuery = dataQuery.lte("due_date", filters.endDate);
  }

  const from = (state.currentPage - 1) * state.pageSize;
  const to = from + state.pageSize - 1;

  const [{ count, error: countError }, { data, error: dataError }] = await Promise.all([
    countQuery,
    dataQuery.order(state.sort, { ascending: state.order === "asc" }).range(from, to),
  ]);

  if (countError) throw countError;
  if (dataError) throw dataError;

  const totalCount = count ?? 0;
  return {
    rows: z.array(installmentStatusSchema).parse(data ?? []),
    totalCount,
    currentPage: state.currentPage,
    pageSize: state.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / state.pageSize)),
    sort: state.sort,
    order: state.order,
  };
}

export async function getDailyCollectionsPage(
  filters: AdvancedReportFilters,
  state: ReturnType<typeof parseDailyCollectionsTableState>
): Promise<TablePage<DailyCollection, DailyCollectionsSortKey>> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    throw new Error(`advanced_reports_access:${access.reason}`);
  }

  const supabase = await createClient();
  let countQuery = supabase
    .from("daily_collection_view")
    .select("collection_date", { count: "exact", head: true })
    .eq("tenant_id", access.tenantId);

  let dataQuery = supabase
    .from("daily_collection_view")
    .select("*")
    .eq("tenant_id", access.tenantId);

  if (filters.startDate) {
    countQuery = countQuery.gte("collection_date", filters.startDate);
    dataQuery = dataQuery.gte("collection_date", filters.startDate);
  }
  if (filters.endDate) {
    countQuery = countQuery.lte("collection_date", filters.endDate);
    dataQuery = dataQuery.lte("collection_date", filters.endDate);
  }

  const from = (state.currentPage - 1) * state.pageSize;
  const to = from + state.pageSize - 1;

  const [{ count, error: countError }, { data, error: dataError }] = await Promise.all([
    countQuery,
    dataQuery.order(state.sort, { ascending: state.order === "asc" }).range(from, to),
  ]);

  if (countError) throw countError;
  if (dataError) throw dataError;

  const totalCount = count ?? 0;
  return {
    rows: z.array(dailyCollectionSchema).parse(data ?? []),
    totalCount,
    currentPage: state.currentPage,
    pageSize: state.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / state.pageSize)),
    sort: state.sort,
    order: state.order,
  };
}

export async function getDailyCollectionTrend(
  filters: AdvancedReportFilters
): Promise<DailyCollectionTrend> {
  const rows = await getDailyCollections(filters);
  const totalsByDate = new Map<string, Omit<DailyCollectionTrendPoint, "collectionDate" | "heightPercent">>();

  for (const row of rows) {
    const current = totalsByDate.get(row.collection_date) ?? {
      totalCollected: 0,
      totalRefunded: 0,
      totalNetCollected: 0,
      transactionCount: 0,
    };

    current.totalCollected += row.total_collected;
    current.totalRefunded += row.total_refunded;
    current.totalNetCollected += row.net_collected;
    current.transactionCount += row.transaction_count;
    totalsByDate.set(row.collection_date, current);
  }

  const series = Array.from(totalsByDate.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([collectionDate, values]) => ({
      collectionDate,
      ...values,
      heightPercent: 0,
    }));

  const maxValue = Math.max(...series.map((point) => point.totalNetCollected), 0);
  const points = series.map((point) => ({
    ...point,
    heightPercent: maxValue > 0 ? Math.max(8, Math.round((point.totalNetCollected / maxValue) * 100)) : 0,
  }));

  return {
    points,
    chart: {
      labels: points.map((p) => p.collectionDate.slice(5)), // "MM-DD" display label
      values: points.map((p) => p.totalNetCollected),
    },
  };
}

export async function getInstallmentStatusDistribution(
  filters: AdvancedReportFilters
): Promise<InstallmentStatusDistribution> {
  const rows = await getInstallments(filters);
  const order: InstallmentStatusDistributionItem["status"][] = [
    "overdue",
    "due",
    "partial",
    "pending",
    "paid",
  ];
  const counts = new Map<InstallmentStatusDistributionItem["status"], number>();

  for (const key of order) {
    counts.set(key, 0);
  }

  for (const row of rows) {
    counts.set(row.computed_status, (counts.get(row.computed_status) ?? 0) + 1);
  }

  const total = rows.length;
  const items = order.map((status) => {
    const count = counts.get(status) ?? 0;
    return {
      status,
      count,
      percent: total > 0 ? Math.round((count / total) * 100) : 0,
    };
  });
  return {
    items,
    totalCount: total,
    chart: {
      labels: items.map((i) => i.status),
      values: items.map((i) => i.count),
      percentages: items.map((i) => i.percent),
    },
  };
}

export function buildAdvancedReportQuery(filters: AdvancedReportFilters): string {
  const params = new URLSearchParams();
  if (filters.startDate) params.set("startDate", filters.startDate);
  if (filters.endDate) params.set("endDate", filters.endDate);
  if (filters.studentId) params.set("studentId", filters.studentId);
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function buildQueryString(
  values: Record<string, string | number | undefined | null>
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function toggleSortDirection(
  currentSort: string,
  currentOrder: SortDirection,
  nextSort: string
): SortDirection {
  if (currentSort !== nextSort) return "asc";
  return currentOrder === "asc" ? "desc" : "asc";
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatDateRange(startDate?: string, endDate?: string): string {
  if (!startDate && !endDate) return "All dates";
  if (startDate && endDate) return `From ${startDate} to ${endDate}`;
  if (startDate) return `From ${startDate}`;
  return `Up to ${endDate}`;
}

export function getAccessFailureReason(error: unknown): AdvancedReportsAccessFailureReason | null {
  if (!(error instanceof Error)) return null;
  if (!error.message.startsWith("advanced_reports_access:")) return null;
  return error.message.replace("advanced_reports_access:", "") as AdvancedReportsAccessFailureReason;
}
