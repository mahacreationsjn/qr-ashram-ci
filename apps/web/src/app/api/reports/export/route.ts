import { checkAccess, type AuthContext } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { escapeCsvValue } from "@/lib/csv";
import { createClient } from "@/lib/supabase/server";

type ReportType =
  | "fees"
  | "attendance"
  | "communications"
  | "summary"
  | "daily-collection"
  | "installments";

interface CsvFile {
  text: string;
  rowCount: number;
}

function toCsv(headers: string[], rows: Array<Array<unknown>>): CsvFile {
  const lines = [
    headers.map(escapeCsvValue).join(","),
    ...rows.map((row) => row.map(escapeCsvValue).join(",")),
  ];
  return { text: `${lines.join("\n")}\n`, rowCount: rows.length };
}

const ROW_COUNT_HEADER = "x-export-row-count";

function exportResponse(csv: CsvFile, init: ResponseInit): Response {
  const headers = new Headers(init.headers);
  headers.set(ROW_COUNT_HEADER, String(csv.rowCount));
  return new Response(csv.text, { ...init, headers });
}

function fileDatePart() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * G3: whole-school exports (fees, communications, attendance of every class)
 * are for school admins only. G4: every export is audit-logged with who, the
 * report type, the filters and the row count. The audit is fail-closed: if the
 * row cannot be written, no file is returned.
 */
export async function GET(request: Request) {
  const access = await checkAccess("school_admin");
  if ("error" in access) {
    return new Response("Unauthorized", { status: 403 });
  }

  const response = await buildExport(request, access);
  const rowCount = response.headers.get(ROW_COUNT_HEADER);
  if (rowCount === null) return response;

  response.headers.delete(ROW_COUNT_HEADER);
  const url = new URL(request.url);
  const filters: Record<string, string> = {};
  for (const key of ["type", "startDate", "endDate", "studentId"]) {
    const value = (url.searchParams.get(key) ?? "").trim();
    if (value) filters[key] = value.slice(0, 64);
  }
  const audited = await recordAudit(access.ctx, {
    action: "report.export",
    entityType: "report",
    metadata: { ...filters, format: "csv", rowCount: Number(rowCount) },
  });
  if (!audited) {
    await response.body?.cancel();
    // The export links open this address directly, so the reason is plain text.
    return new Response(
      "The export could not be recorded, so no file was created. Please try again or contact support.",
      { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }
  return response;
}

async function buildExport(request: Request, access: { ctx: AuthContext }): Promise<Response> {
  const url = new URL(request.url);
  const type = url.searchParams.get("type") as ReportType | null;
  const startDate = (url.searchParams.get("startDate") ?? "").trim();
  const endDate = (url.searchParams.get("endDate") ?? "").trim();
  const studentId = (url.searchParams.get("studentId") ?? "").trim();

  if (
    !type ||
    (type !== "fees" &&
      type !== "attendance" &&
      type !== "communications" &&
      type !== "summary" &&
      type !== "daily-collection" &&
      type !== "installments")
  ) {
    return new Response("Invalid report type", { status: 400 });
  }

  if (type === "summary" || type === "daily-collection" || type === "installments") {
    const enabled = await isFeatureEnabled(access.ctx.tenantId, "advanced_reports");
    if (!enabled) {
      return new Response("Not found", { status: 404 });
    }
  }

  const supabase = await createClient();

  if (type === "summary") {
    if (studentId) {
      const { data, error } = await supabase
        .from("student_ledger_view")
        .select("*")
        .eq("tenant_id", access.ctx.tenantId)
        .eq("student_id", studentId)
        .single();

      if (error) {
        return new Response("Failed to export summary report", { status: 500 });
      }

      const csv = toCsv(
        [
          "tenant_id",
          "student_id",
          "full_name",
          "fee_count",
          "total_fee_amount",
          "total_paid_amount",
          "total_outstanding",
          "installment_count",
          "transaction_count",
          "allocation_count",
        ],
        [[
          data.tenant_id,
          data.student_id,
          data.full_name,
          data.fee_count,
          data.total_fee_amount,
          data.total_paid_amount,
          data.total_outstanding,
          data.installment_count,
          data.transaction_count,
          data.allocation_count,
        ]]
      );

      return exportResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="reports-summary-${fileDatePart()}.csv"`,
        },
      });
    }

    const { data, error } = await supabase
      .from("financial_summary_view")
      .select("*")
      .eq("tenant_id", access.ctx.tenantId)
      .single();

    if (error && error.code !== "PGRST116") {
      return new Response("Failed to export summary report", { status: 500 });
    }

    const row = data ?? {
      tenant_id: access.ctx.tenantId,
      total_fees: 0,
      total_base_amount: 0,
      total_collected: 0,
      total_outstanding: 0,
      total_fixed_discounts: 0,
      total_percentage_discounts: 0,
    };

    const csv = toCsv(
      [
        "tenant_id",
        "total_fees",
        "total_base_amount",
        "total_collected",
        "total_outstanding",
        "total_fixed_discounts",
        "total_percentage_discounts",
      ],
      [[
        row.tenant_id,
        row.total_fees,
        row.total_base_amount,
        row.total_collected,
        row.total_outstanding,
        row.total_fixed_discounts,
        row.total_percentage_discounts,
      ]]
    );

    return exportResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="reports-summary-${fileDatePart()}.csv"`,
      },
    });
  }

  if (type === "daily-collection") {
    let query = supabase
      .from("daily_collection_view")
      .select("*")
      .eq("tenant_id", access.ctx.tenantId)
      .order("collection_date", { ascending: false });

    if (startDate) query = query.gte("collection_date", startDate);
    if (endDate) query = query.lte("collection_date", endDate);

    const { data, error } = await query;
    if (error) {
      return new Response("Failed to export daily collection report", { status: 500 });
    }

    const rows = (data ?? []).map((row) => [
      row.collection_date,
      row.tenant_id,
      row.payment_method,
      row.transaction_count,
      row.total_collected,
      row.total_refunded,
      row.net_collected,
    ]);

    const csv = toCsv(
      [
        "collection_date",
        "tenant_id",
        "payment_method",
        "transaction_count",
        "total_collected",
        "total_refunded",
        "net_collected",
      ],
      rows
    );

    return exportResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="daily-collection-report-${fileDatePart()}.csv"`,
      },
    });
  }

  if (type === "installments") {
    let query = supabase
      .from("installment_status_view")
      .select("*")
      .eq("tenant_id", access.ctx.tenantId)
      .order("due_date", { ascending: true });

    if (studentId) query = query.eq("student_id", studentId);
    if (startDate) query = query.gte("due_date", startDate);
    if (endDate) query = query.lte("due_date", endDate);

    const { data, error } = await query;
    if (error) {
      return new Response("Failed to export installments report", { status: 500 });
    }

    const rows = (data ?? []).map((row) => [
      row.installment_id,
      row.ledger_id,
      row.student_id,
      row.sequence,
      row.due_date,
      row.amount,
      row.paid_amount,
      row.outstanding_amount,
      row.status,
      row.computed_status,
    ]);

    const csv = toCsv(
      [
        "installment_id",
        "ledger_id",
        "student_id",
        "sequence",
        "due_date",
        "amount",
        "paid_amount",
        "outstanding_amount",
        "status",
        "computed_status",
      ],
      rows
    );

    return exportResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="installments-report-${fileDatePart()}.csv"`,
      },
    });
  }

  if (type === "fees") {
    let query = supabase
      .from("fee_ledgers")
      .select(`
        id,
        fee_type,
        amount,
        paid_amount,
        status,
        due_date,
        academic_year,
        student:profiles!fee_ledgers_tenant_id_student_id_fkey!inner (
          full_name
        )
      `)
      .order("due_date", { ascending: false });

    if (startDate) query = query.gte("due_date", startDate);
    if (endDate) query = query.lte("due_date", endDate);

    const { data, error } = await query;
    if (error) {
      return new Response("Failed to export fee report", { status: 500 });
    }

    const rows = (data ?? []).map((ledger) => {
      const student = ledger.student as unknown as { full_name: string } | null;
      const amount = Number(ledger.amount ?? 0);
      const paidAmount = Number(ledger.paid_amount ?? 0);
      return [
        ledger.id,
        student?.full_name ?? "",
        ledger.fee_type,
        amount,
        paidAmount,
        amount - paidAmount,
        ledger.status,
        ledger.due_date,
        ledger.academic_year,
      ];
    });

    const csv = toCsv(
      [
        "ledger_id",
        "student_name",
        "fee_type",
        "amount",
        "paid_amount",
        "balance",
        "status",
        "due_date",
        "academic_year",
      ],
      rows
    );

    return exportResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="fees-report-${fileDatePart()}.csv"`,
      },
    });
  }

  if (type === "communications") {
    const { data: communications, error: communicationsError } = await supabase
      .from("communications")
      .select(`
        id,
        title,
        target_type,
        target_value,
        channel,
        status,
        sent_at,
        created_at,
        sender:profiles!communications_sent_by_fkey (
          full_name
        )
      `)
      .order("created_at", { ascending: false });

    if (communicationsError) {
      return new Response("Failed to export communications report", { status: 500 });
    }

    const communicationIds = (communications ?? []).map((communication) => communication.id);
    // No messages: skip the query ("__none__" is not a valid uuid and failed with 500).
    const { data: recipients, error: recipientsError } = communicationIds.length > 0
      ? await supabase
          .from("communication_recipients")
          .select("communication_id, delivered, read_at")
          .in("communication_id", communicationIds)
      : { data: [] as Array<{ communication_id: string; delivered: boolean | null; read_at: string | null }>, error: null };

    if (recipientsError) {
      return new Response("Failed to export communications report", { status: 500 });
    }

    const counts = new Map<string, { total: number; delivered: number; read: number }>();
    for (const recipient of recipients ?? []) {
      const entry = counts.get(recipient.communication_id) ?? { total: 0, delivered: 0, read: 0 };
      entry.total += 1;
      if (recipient.delivered) entry.delivered += 1;
      if (recipient.read_at) entry.read += 1;
      counts.set(recipient.communication_id, entry);
    }

    const rows = (communications ?? []).map((communication) => {
      const sender = communication.sender as unknown as { full_name: string } | null;
      const recipientCounts = counts.get(communication.id) ?? { total: 0, delivered: 0, read: 0 };
      const targetLabel = communication.target_type === "all"
        ? "All Parents"
        : (communication.target_value ?? communication.target_type);

      return [
        communication.id,
        communication.title,
        sender?.full_name ?? "",
        targetLabel,
        communication.channel,
        communication.status,
        communication.sent_at,
        recipientCounts.total,
        recipientCounts.delivered,
        recipientCounts.read,
      ];
    });

    const csv = toCsv(
      [
        "communication_id",
        "title",
        "sent_by",
        "target",
        "channel",
        "status",
        "sent_at",
        "recipient_count",
        "delivered_count",
        "read_count",
      ],
      rows
    );

    return exportResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="communications-report-${fileDatePart()}.csv"`,
      },
    });
  }

  let sessionsQuery = supabase
    .from("attendance_sessions")
    .select(`
      id,
      session_date,
      session_type,
      status,
      marked_at,
      class:classes (
        name,
        section
      ),
      marker:marked_by (
        full_name
      )
    `)
    .order("session_date", { ascending: false });

  if (startDate) sessionsQuery = sessionsQuery.gte("session_date", startDate);
  if (endDate) sessionsQuery = sessionsQuery.lte("session_date", endDate);

  const { data: sessions, error: sessionsError } = await sessionsQuery;
  if (sessionsError) {
    return new Response("Failed to export attendance report", { status: 500 });
  }

  const sessionIds = (sessions ?? []).map((session) => session.id);
  // No sessions: skip the query ("__none__" is not a valid uuid and failed with 500).
  const { data: records, error: recordsError } = sessionIds.length > 0
    ? await supabase
        .from("attendance_records")
        .select("session_id, status_id")
        .in("session_id", sessionIds)
    : { data: [] as Array<{ session_id: string; status_id: number }>, error: null };

  if (recordsError) {
    return new Response("Failed to export attendance report", { status: 500 });
  }

  const counts = new Map<string, { total: number; present: number }>();
  for (const record of records ?? []) {
    const entry = counts.get(record.session_id) ?? { total: 0, present: 0 };
    entry.total += 1;
    if (record.status_id === 1) entry.present += 1;
    counts.set(record.session_id, entry);
  }

  const rows = (sessions ?? []).map((session) => {
    const cls = session.class as unknown as { name: string; section: string } | null;
    const marker = session.marker as unknown as { full_name: string } | null;
    const sessionCounts = counts.get(session.id) ?? { total: 0, present: 0 };

    return [
      session.id,
      session.session_date,
      cls?.name ?? "",
      cls?.section ?? "",
      session.session_type,
      session.status,
      marker?.full_name ?? "",
      sessionCounts.present,
      sessionCounts.total,
    ];
  });

  const csv = toCsv(
    [
      "session_id",
      "session_date",
      "class_name",
      "section",
      "session_type",
      "status",
      "marked_by",
      "present_count",
      "total_records",
    ],
    rows
  );

  return exportResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="attendance-report-${fileDatePart()}.csv"`,
    },
  });
}
