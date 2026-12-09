import { z } from 'zod';
import { checkAccessFromRequest, safeError } from '@/lib/rbac';
import { createClientForRequest, extractBearerToken } from '@/lib/supabase/server';

// ============================================================================
// SCHEMAS
// ============================================================================

const querySingleStudentSchema = z.object({
  studentId: z.string().uuid('Invalid studentId format'),
});

const queryDateRangeSchema = z.object({
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
});

const reportSummarySchema = z.object({
  tenant_id: z.string().uuid(),
  total_fees: z.number().int().nonnegative(),
  total_base_amount: z.number().nonnegative(),
  total_collected: z.number().nonnegative(),
  total_outstanding: z.number().nonnegative(),
  total_fixed_discounts: z.number().nonnegative(),
  total_percentage_discounts: z.number().nonnegative(),
});

const installmentStatusSchema = z.object({
  installment_id: z.string().uuid(),
  ledger_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  student_id: z.string().uuid(),
  sequence: z.number().int().positive(),
  due_date: z.string(), // ISO timestamp from database
  amount: z.number().nonnegative(),
  paid_amount: z.number().nonnegative(),
  status: z.enum(['pending', 'partial', 'paid', 'overdue']),
  outstanding_amount: z.number().nonnegative(),
  computed_status: z.enum(['pending', 'partial', 'paid', 'overdue', 'due']),
  created_at: z.string().optional(), // ISO timestamp from database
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
  last_fee_update: z.string().nullable(), // ISO timestamp
  last_transaction_date: z.string().nullable(), // ISO timestamp
});

const dailyCollectionSchema = z.object({
  collection_date: z.string(), // ISO date (YYYY-MM-DD) from database
  tenant_id: z.string().uuid(),
  payment_method: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque']),
  transaction_count: z.number().int().nonnegative(),
  total_collected: z.number().nonnegative(),
  total_refunded: z.number().nonnegative(),
  net_collected: z.number().nonnegative(),
});

// ============================================================================
// HANDLERS
// ============================================================================

function jsonError(message: string, code: string, status: number = 400) {
  return Response.json(
    {
      success: false,
      error: message,
      code,
    },
    { status }
  );
}

function jsonSuccess<T>(data: T, status: number = 200) {
  return Response.json(
    {
      success: true,
      data,
    },
    { status }
  );
}

// ============================================================================
// GET /reports/summary
// ============================================================================
// Returns aggregated financial summary for the requesting tenant
// Derived from: financial_summary_view (no computation in API)

export async function reportSummaryRoute(request: Request): Promise<Response> {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return jsonError('Missing authorization header', 'missing_auth', 401);
    }

    const access = await checkAccessFromRequest(request);
    if ('error' in access) {
      const status = access.error === 'Not authenticated.' ? 401 : 403;
      return jsonError(access.error, status === 401 ? 'not_authenticated' : 'access_denied', status);
    }

    const { ctx } = access;
    const client = await createClientForRequest(request);

    // Query financial_summary_view filtered by tenant
    const { data, error } = await client
      .from('financial_summary_view')
      .select('*')
      .eq('tenant_id', ctx.tenantId)
      .single();

    if (error && error.code !== 'PGRST116') {
      console.error('[reportSummary] Query failed:', error);
      return jsonError(
        safeError('Failed to fetch financial summary', { message: error.message, code: error.code }),
        'query_failed',
        500
      );
    }

    if (!data || (error && error.code === 'PGRST116')) {
      // No data yet for this tenant (no fees created)
      return jsonSuccess(
        {
          tenant_id: ctx.tenantId,
          total_fees: 0,
          total_base_amount: 0,
          total_collected: 0,
          total_outstanding: 0,
          total_fixed_discounts: 0,
          total_percentage_discounts: 0,
        }
      );
    }

    // Validate response shape
    const validated = reportSummarySchema.parse(data);
    return jsonSuccess(validated);
  } catch (err) {
    console.error('[reportSummary] Error:', err);
    const msg = err instanceof Error ? err.message : 'Unexpected error';
    return jsonError(msg, 'internal_error', 500);
  }
}

// ============================================================================
// GET /reports/installments
// ============================================================================
// Returns all installments for the requesting tenant, sorted by due date
// Optional: filter by studentId, dateRange
// Derived from: installment_status_view (no computation in API)

export async function reportInstallmentsRoute(
  request: Request
): Promise<Response> {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return jsonError('Missing authorization header', 'missing_auth', 401);
    }

    const access = await checkAccessFromRequest(request);
    if ('error' in access) {
      const status = access.error === 'Not authenticated.' ? 401 : 403;
      return jsonError(access.error, status === 401 ? 'not_authenticated' : 'access_denied', status);
    }

    const { ctx } = access;
    const client = await createClientForRequest(request);

    // Parse query parameters
    const url = new URL(request.url);
    const studentId = url.searchParams.get('studentId');
    const startDate = url.searchParams.get('startDate');
    const endDate = url.searchParams.get('endDate');

    let query = client
      .from('installment_status_view')
      .select('*')
      .eq('tenant_id', ctx.tenantId);

    if (studentId) {
      const validation = z.string().uuid().safeParse(studentId);
      if (!validation.success) {
        return jsonError('Invalid studentId format', 'invalid_format', 400);
      }
      query = query.eq('student_id', studentId);
    }

    if (startDate) {
      const validation = z.string().date().safeParse(startDate);
      if (!validation.success) {
        return jsonError('Invalid startDate format', 'invalid_format', 400);
      }
      query = query.gte('due_date', startDate);
    }

    if (endDate) {
      const validation = z.string().date().safeParse(endDate);
      if (!validation.success) {
        return jsonError('Invalid endDate format', 'invalid_format', 400);
      }
      query = query.lte('due_date', endDate);
    }

    const { data, error } = await query.order('due_date', {
      ascending: true,
    });

    if (error) {
      console.error('[reportInstallments] Query failed:', error);
      return jsonError(
        safeError('Failed to fetch installments', { message: error.message, code: error.code }),
        'query_failed',
        500
      );
    }

    // Validate and normalize
    const validated = z.array(installmentStatusSchema).parse(data || []);
    return jsonSuccess(validated);
  } catch (err) {
    console.error('[reportInstallments] Error:', err);
    const msg = err instanceof Error ? err.message : 'Unexpected error';
    return jsonError(msg, 'internal_error', 500);
  }
}

// ============================================================================
// GET /reports/student-ledger
// ============================================================================
// Returns per-student financial rollup
// Required: studentId
// Derived from: student_ledger_view (no computation in API)

export async function reportStudentLedgerRoute(
  request: Request
): Promise<Response> {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return jsonError('Missing authorization header', 'missing_auth', 401);
    }

    const access = await checkAccessFromRequest(request);
    if ('error' in access) {
      const status = access.error === 'Not authenticated.' ? 401 : 403;
      return jsonError(access.error, status === 401 ? 'not_authenticated' : 'access_denied', status);
    }

    const { ctx } = access;
    const client = await createClientForRequest(request);

    // Parse and validate studentId
    const url = new URL(request.url);
    const studentId = url.searchParams.get('studentId');

    if (!studentId) {
      return jsonError(
        'studentId query parameter is required',
        'missing_param',
        400
      );
    }

    const validation = z.string().uuid().safeParse(studentId);
    if (!validation.success) {
      return jsonError('Invalid studentId format', 'invalid_format', 400);
    }

    // Query student_ledger_view filtered by tenant and student
    const { data, error } = await client
      .from('student_ledger_view')
      .select('*')
      .eq('tenant_id', ctx.tenantId)
      .eq('student_id', studentId)
      .single();

    if (error && error.code !== 'PGRST116') {
      // PGRST116 = no rows returned (not an error)
      console.error('[reportStudentLedger] Query failed:', error);
      return jsonError(
        safeError('Failed to fetch student ledger', { message: error.message, code: error.code }),
        'query_failed',
        500
      );
    }

    if (!data) {
      // Student has no fees yet
      return jsonError(
        'Student not found or has no financial records',
        'not_found',
        404
      );
    }

    // Validate response shape
    const validated = studentLedgerSchema.parse(data);
    return jsonSuccess(validated);
  } catch (err) {
    console.error('[reportStudentLedger] Error:', err);
    const msg = err instanceof Error ? err.message : 'Unexpected error';
    return jsonError(msg, 'internal_error', 500);
  }
}

// ============================================================================
// GET /reports/daily-collection
// ============================================================================
// Returns aggregated daily collection data
// Optional: dateRange filter
// Derived from: daily_collection_view (no computation in API)

export async function reportDailyCollectionRoute(
  request: Request
): Promise<Response> {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return jsonError('Missing authorization header', 'missing_auth', 401);
    }

    const access = await checkAccessFromRequest(request);
    if ('error' in access) {
      const status = access.error === 'Not authenticated.' ? 401 : 403;
      return jsonError(access.error, status === 401 ? 'not_authenticated' : 'access_denied', status);
    }

    const { ctx } = access;
    const client = await createClientForRequest(request);

    // Parse query parameters
    const url = new URL(request.url);
    const startDate = url.searchParams.get('startDate');
    const endDate = url.searchParams.get('endDate');

    let query = client
      .from('daily_collection_view')
      .select('*')
      .eq('tenant_id', ctx.tenantId);

    if (startDate) {
      const validation = z.string().date().safeParse(startDate);
      if (!validation.success) {
        return jsonError('Invalid startDate format', 'invalid_format', 400);
      }
      query = query.gte('collection_date', startDate);
    }

    if (endDate) {
      const validation = z.string().date().safeParse(endDate);
      if (!validation.success) {
        return jsonError('Invalid endDate format', 'invalid_format', 400);
      }
      query = query.lte('collection_date', endDate);
    }

    const { data, error } = await query.order('collection_date', {
      ascending: false,
    });

    if (error) {
      console.error('[reportDailyCollection] Query failed:', error);
      return jsonError(
        safeError('Failed to fetch daily collection data', { message: error.message, code: error.code }),
        'query_failed',
        500
      );
    }

    // Validate and normalize
    const validated = z.array(dailyCollectionSchema).parse(data || []);
    return jsonSuccess(validated);
  } catch (err) {
    console.error('[reportDailyCollection] Error:', err);
    const msg = err instanceof Error ? err.message : 'Unexpected error';
    return jsonError(msg, 'internal_error', 500);
  }
}
