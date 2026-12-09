import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  reportSummaryRoute,
  reportInstallmentsRoute,
  reportStudentLedgerRoute,
  reportDailyCollectionRoute,
} from '@/app/api/reports/handlers';

// ============================================================================
// MOCKS & SETUP
// ============================================================================

const mockRequest = (
  url: string = 'http://localhost:3000/api/reports/summary',
  headers: Record<string, string> = {}
): Request => {
  return new Request(url, {
    method: 'GET',
    headers: {
      'Authorization': 'Bearer test-token',
      ...headers,
    },
  });
};

const mockAccessCheckResult = () => ({
  ctx: {
    userId: '87654321-4321-4321-8321-210987654321',
    profileId: '87654321-4321-4321-8321-210987654321',
    tenantId: '12345678-1234-1234-8234-123456789012',
    role: 'school_admin' as const,
    fullName: 'Test Admin',
  },
});

const mockFinancialSummary = {
  tenant_id: '12345678-1234-1234-8234-123456789012',
  total_fees: 50,
  total_base_amount: 10000.00,
  total_collected: 6000.00,
  total_outstanding: 4000.00,
  total_fixed_discounts: 200.00,
  total_percentage_discounts: 100.00,
};

const mockInstallment = {
  installment_id: '11111111-1111-1111-8111-111111111111',
  ledger_id: '22222222-2222-2222-8222-222222222222',
  tenant_id: '12345678-1234-1234-8234-123456789012',
  student_id: '33333333-3333-3333-8333-333333333333',
  sequence: 1,
  due_date: '2026-05-15T00:00:00Z',
  amount: 500.00,
  paid_amount: 200.00,
  status: 'partial' as const,
  outstanding_amount: 300.00,
  computed_status: 'partial' as const,
  created_at: '2026-04-15T10:30:00Z',
};

const mockStudentLedger = {
  student_id: '33333333-3333-3333-8333-333333333333',
  tenant_id: '12345678-1234-1234-8234-123456789012',
  full_name: 'John Doe',
  first_name: 'John',
  last_name: 'Doe',
  fee_count: 3,
  total_fee_amount: 3000.00,
  total_paid_amount: 1500.00,
  total_outstanding: 1500.00,
  installment_count: 6,
  paid_installments_amount: 600.00,
  outstanding_installments_amount: 1200.00,
  total_payments: 1500.00,
  total_refunds: 0.00,
  transaction_count: 5,
  allocation_count: 5,
  last_fee_update: '2026-04-20T08:15:00Z',
  last_transaction_date: '2026-04-21T14:45:00Z',
};

const mockDailyCollection = {
  collection_date: '2026-04-21',
  tenant_id: '12345678-1234-1234-8234-123456789012',
  payment_method: 'upi' as const,
  transaction_count: 15,
  total_collected: 5000.00,
  total_refunded: 100.00,
  net_collected: 4900.00,
};

// Mock Supabase client
const mockSupabaseFrom = vi.fn();
const mockSupabaseClient = {
  from: mockSupabaseFrom,
};

vi.mock('@/lib/rbac', () => ({
  checkAccessFromRequest: vi.fn(() =>
    Promise.resolve(mockAccessCheckResult())
  ),
  safeError: vi.fn((context: string, err: { message?: string }) =>
    `${context}: ${err.message ?? 'error'}`
  ),
}));

vi.mock('@/lib/supabase/server', () => ({
  extractBearerToken: vi.fn((req: Request) => {
    const auth = req.headers.get('Authorization');
    return auth ? auth.replace('Bearer ', '') : null;
  }),
  createClientForRequest: vi.fn(() => Promise.resolve(mockSupabaseClient)),
}));

// ============================================================================
// TESTS: /reports/summary
// ============================================================================

describe('GET /reports/summary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return financial summary for requesting tenant', async () => {
    const mockChain = {
      eq: vi.fn(),
      single: vi.fn().mockResolvedValue({ data: mockFinancialSummary, error: null }),
    };
    mockChain.eq.mockReturnValue(mockChain);
    const selectMock = vi.fn(() => mockChain);
    mockSupabaseFrom.mockReturnValue({
      select: selectMock,
    });

    const req = mockRequest();
    const res = await reportSummaryRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toEqual(mockFinancialSummary);
  });

  it('should return default summary when no fees exist', async () => {
    const mockChain = {
      eq: vi.fn(),
      single: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } }),
    };
    mockChain.eq.mockReturnValue(mockChain);
    const selectMock = vi.fn(() => mockChain);
    mockSupabaseFrom.mockReturnValue({
      select: selectMock,
    });

    const req = mockRequest();
    const res = await reportSummaryRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.total_fees).toBe(0);
    expect(body.data.total_collected).toBe(0);
  });

  it('should reject request without authorization header', async () => {
    const req = mockRequest('http://localhost:3000/api/reports/summary', {
      'Authorization': '',
    });
    const res = await reportSummaryRoute(req);

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe('missing_auth');
  });

  it('should reject request with access check failure', async () => {
    const { checkAccessFromRequest } = await import('@/lib/rbac');
    vi.mocked(checkAccessFromRequest).mockResolvedValueOnce({
      error: 'Insufficient permissions',
    } as Awaited<ReturnType<typeof checkAccessFromRequest>>);

    const req = mockRequest();
    const res = await reportSummaryRoute(req);

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('access_denied');
  });
});

// ============================================================================
// TESTS: /reports/installments
// ============================================================================

describe('GET /reports/installments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return all installments for tenant', async () => {
    const mockChain = {
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [mockInstallment], error: null }),
    };
    mockSupabaseFrom.mockReturnValue({
      select: vi.fn().mockReturnValue(mockChain),
    });

    const req = mockRequest(
      'http://localhost:3000/api/reports/installments'
    );
    const res = await reportInstallmentsRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].installment_id).toEqual('11111111-1111-1111-8111-111111111111');
  });

  it('should filter installments by studentId', async () => {
    const mockChain = {
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [mockInstallment], error: null }),
    };
    mockSupabaseFrom.mockReturnValue({
      select: vi.fn().mockReturnValue(mockChain),
    });

    const req = mockRequest(
      'http://localhost:3000/api/reports/installments?studentId=33333333-3333-3333-8333-333333333333'
    );
    const res = await reportInstallmentsRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(mockChain.eq).toHaveBeenCalledWith('student_id', '33333333-3333-3333-8333-333333333333');
  });

  it('should filter installments by date range', async () => {
    const mockChain = {
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [mockInstallment], error: null }),
    };
    mockSupabaseFrom.mockReturnValue({
      select: vi.fn().mockReturnValue(mockChain),
    });

    const req = mockRequest(
      'http://localhost:3000/api/reports/installments?startDate=2026-05-01&endDate=2026-05-31'
    );
    const res = await reportInstallmentsRoute(req);

    expect(res.status).toBe(200);
    expect(mockChain.gte).toHaveBeenCalledWith('due_date', '2026-05-01');
    expect(mockChain.lte).toHaveBeenCalledWith('due_date', '2026-05-31');
  });

  it('should reject invalid studentId format', async () => {
    const req = mockRequest(
      'http://localhost:3000/api/reports/installments?studentId=not-a-uuid'
    );
    const res = await reportInstallmentsRoute(req);

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('invalid_format');
  });

  it('should return empty array when no installments found', async () => {
    const mockChain = {
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockSupabaseFrom.mockReturnValue({
      select: vi.fn().mockReturnValue(mockChain),
    });

    const req = mockRequest(
      'http://localhost:3000/api/reports/installments'
    );
    const res = await reportInstallmentsRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toEqual([]);
  });
});

// ============================================================================
// TESTS: /reports/student-ledger
// ============================================================================

describe('GET /reports/student-ledger', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return student ledger when studentId provided', async () => {
    const mockChain = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn().mockResolvedValue({ data: mockStudentLedger, error: null }),
    };
    mockChain.select.mockReturnValue(mockChain);
    mockChain.eq.mockReturnValue(mockChain);
    mockSupabaseFrom.mockReturnValue(mockChain);

    const req = mockRequest(
      'http://localhost:3000/api/reports/student-ledger?studentId=33333333-3333-3333-8333-333333333333'
    );
    const res = await reportStudentLedgerRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toEqual(mockStudentLedger);
  });

  it('should reject request when studentId is missing', async () => {
    const req = mockRequest(
      'http://localhost:3000/api/reports/student-ledger'
    );
    const res = await reportStudentLedgerRoute(req);

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('missing_param');
  });

  it('should reject invalid studentId format', async () => {
    const req = mockRequest(
      'http://localhost:3000/api/reports/student-ledger?studentId=invalid'
    );
    const res = await reportStudentLedgerRoute(req);

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('invalid_format');
  });

  it('should return 404 when student has no financial records', async () => {
    const mockChain = {
      select: vi.fn(),
      eq: vi.fn(),
      single: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } }),
    };
    mockChain.select.mockReturnValue(mockChain);
    mockChain.eq.mockReturnValue(mockChain);
    mockSupabaseFrom.mockReturnValue(mockChain);

    const req = mockRequest(
      'http://localhost:3000/api/reports/student-ledger?studentId=33333333-3333-3333-8333-333333333333'
    );
    const res = await reportStudentLedgerRoute(req);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.code).toBe('not_found');
  });
});

// ============================================================================
// TESTS: /reports/daily-collection
// ============================================================================

describe('GET /reports/daily-collection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return daily collection data for tenant', async () => {
    const mockChain = {
      eq: vi.fn(),
      order: vi.fn().mockResolvedValue({ data: [mockDailyCollection], error: null }),
    };
    mockChain.eq.mockReturnValue(mockChain);
    const selectMock = vi.fn(() => mockChain);
    mockSupabaseFrom.mockReturnValue({
      select: selectMock,
    });

    const req = mockRequest(
      'http://localhost:3000/api/reports/daily-collection'
    );
    const res = await reportDailyCollectionRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toEqual(mockDailyCollection);
  });

  it('should filter by date range', async () => {
    const mockChain = {
      eq: vi.fn(),
      gte: vi.fn(),
      lte: vi.fn(),
      order: vi.fn().mockResolvedValue({ data: [mockDailyCollection], error: null }),
    };
    mockChain.eq.mockReturnValue(mockChain);
    mockChain.gte.mockReturnValue(mockChain);
    mockChain.lte.mockReturnValue(mockChain);
    const selectMock = vi.fn(() => mockChain);
    mockSupabaseFrom.mockReturnValue({
      select: selectMock,
    });

    const req = mockRequest(
      'http://localhost:3000/api/reports/daily-collection?startDate=2026-04-01&endDate=2026-04-30'
    );
    const res = await reportDailyCollectionRoute(req);

    expect(res.status).toBe(200);
    expect(mockChain.gte).toHaveBeenCalledWith('collection_date', '2026-04-01');
    expect(mockChain.lte).toHaveBeenCalledWith('collection_date', '2026-04-30');
  });

  it('should reject invalid date format', async () => {
    const req = mockRequest(
      'http://localhost:3000/api/reports/daily-collection?startDate=not-a-date'
    );
    const res = await reportDailyCollectionRoute(req);

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('invalid_format');
  });

  it('should return empty array when no collections found', async () => {
    const mockChain = {
      eq: vi.fn(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockChain.eq.mockReturnValue(mockChain);
    const selectMock = vi.fn(() => mockChain);
    mockSupabaseFrom.mockReturnValue({
      select: selectMock,
    });

    const req = mockRequest(
      'http://localhost:3000/api/reports/daily-collection'
    );
    const res = await reportDailyCollectionRoute(req);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toEqual([]);
  });
});
