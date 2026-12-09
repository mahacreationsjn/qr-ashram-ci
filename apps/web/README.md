# QR-Ashram — Web Application

Next.js administrative dashboard and school-facing web application.

## Layer Contribution

The web app implements **INTERFACE LAYER** (APIs & dashboards) and **VISIBILITY LAYER** (read-only reports).

### INTERFACE LAYER
- **API Routes** (`src/app/api/`): 27+ routes for CRUD operations
  - Students, staff, attendance, fees, communications, notifications, preferences, reports
  - Authentication: Bearer token required
  - Authorization: RBAC checked on each route (checkAccessFromRequest)
  - Validation: Zod schema validation on all inputs
  - Execution: Delegates to Supabase RPC functions (no business logic in API)
- **Dashboard Screens** (`src/app/(auth)/`): Authenticated UI for school admin workflows
  - Student management, staff management, fee collection, attendance tracking
  - Communication broadcasts, preference settings
- **Error Handling**: Sanitized responses (no internal detail leakage)
- **CSRF Protection**: Next.js server actions provide built-in CSRF protection

### VISIBILITY LAYER
- **Reports Endpoints** (`src/app/api/reports/*`):
  - `/api/reports/summary` — Financial summary (collections, outstanding, discounts)
  - `/api/reports/installments` — Installment statuses with due/overdue logic
  - `/api/reports/student-ledger` — Student ledger with allocations and balance
  - `/api/reports/daily-collection` — Daily collection totals by payment method
- **Report Dashboards** (`src/app/(auth)/reports/*`): Read-only financial views
- **Computation**: All logic in SQL views; API only fetches and formats results

## Key Architectural Principles

1. **No Business Logic in APIs**
   - All mutations delegate to Supabase RPC functions
   - All reports delegate to SQL views
   - APIs handle only: validation, auth, request formatting, response formatting

2. **RLS-Aware Design**
   - All database queries include tenant context from auth JWT
   - Row-level security enforced by Supabase RLS policies
   - No hardcoded tenant IDs; always derived from authenticated session

3. **Typed Client**
   - Supabase client is type-safe via generated types
   - All API responses match Zod schemas

4. **Idempotency-Safe**
   - For fee payments and other critical operations, idempotency keys are forwarded to RPC
   - Duplicate requests return same result (at-most-once semantics)

5. **Preference Application**
   - Notification preferences are **applied at delivery job creation time** (in Supabase RPC)
   - Web API only provides UI for preference management (GET/PATCH `/api/notifications/preferences`)
   - Preferences never retroactively affect existing events or recipients

## Technology Stack

- **Framework**: Next.js 16.1.6 (App Router)
- **Language**: TypeScript 5.9.3 (strict mode)
- **UI**: React 19.2.4 + Tailwind CSS 4.2.1
- **Validation**: Zod 4.3.6
- **Backend Client**: Supabase JavaScript SDK
- **Testing**: Vitest + Playwright
- **Hosting**: Vercel (frontend) + self-hosted Supabase (backend)

## Setup

```bash
cd apps/web
npm install
npm run dev          # Local development
npm run build        # Production build
npm run test         # Vitest unit tests
npm run e2e          # Playwright integration tests
```

## API Patterns

### Standard Route Handler Pattern

```typescript
// src/app/api/[module]/route.ts
import { checkAccessFromRequest } from "@/lib/access-control";
import { createClient } from "@/lib/supabase/server";
import { z } from "zod";

const InputSchema = z.object({
  // ... fields
});

export async function POST(req: Request) {
  // 1. Authentication
  const { actor, tenant } = await checkAccessFromRequest(req);

  // 2. Validation
  const body = InputSchema.parse(await req.json());

  // 3. Authorization (role check)
  if (!actor.role.includes('school_admin')) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 403 });
  }

  // 4. Delegation to RPC
  const supabase = createClient();
  const { data, error } = await supabase.rpc('my_canonical_rpc', {
    tenant_id: tenant,
    ...body,
  });

  // 5. Response
  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 400 }
    );
  }

  return Response.json({ data });
}
```

### Notification Preferences Pattern

```typescript
// GET /api/notifications/preferences
// Fetches user's current notification preferences
const { data: preferences } = await supabase
  .from('notification_preferences')
  .select('event_type, channel, enabled')
  .eq('profile_id', actor.profile_id);

// PATCH /api/notifications/preferences
// Updates preference rows with UPSERT
await supabase
  .from('notification_preferences')
  .upsert(preferences.map(p => ({
    tenant_id: tenant,
    profile_id: actor.profile_id,
    event_type: p.event_type,
    channel: p.channel,
    enabled: p.enabled,
  })), {
    onConflict: 'tenant_id,profile_id,event_type,channel'
  });
```

## Module Organization

```
apps/web/
├── src/
│   ├── app/
│   │   ├── (auth)/              # Authenticated routes
│   │   │   ├── dashboard/       # KPI overview
│   │   │   ├── students/        # Student management
│   │   │   ├── staff/           # Staff management
│   │   │   ├── attendance/      # Attendance workflows
│   │   │   ├── fees/            # Fee ledger and payments
│   │   │   ├── communications/  # Message broadcasts
│   │   │   ├── reports/         # Financial and operational reports
│   │   │   └── preferences/     # Notification preferences UI
│   │   ├── api/                 # API routes (27+ endpoints)
│   │   │   ├── students/
│   │   │   ├── staff/
│   │   │   ├── attendance/
│   │   │   ├── fees/
│   │   │   ├── communications/
│   │   │   ├── notifications/   # Preferences + token registration
│   │   │   └── reports/         # Summary, installments, ledger, daily-collection
│   │   ├── auth/                # Login/logout flows
│   │   └── page.tsx             # Landing page
│   ├── lib/
│   │   ├── access-control.ts    # RBAC middleware
│   │   ├── supabase/            # Supabase client initialization
│   │   └── types/               # TypeScript types
│   └── components/              # Reusable React components
├── tests/                        # Vitest + Playwright tests
└── package.json
```

## Testing Strategy

### Unit Tests (Vitest)
- API route logic (validation, auth checks, delegation)
- Type safety and Zod schema validation
- Preference filtering logic

### Integration Tests (Playwright)
- End-to-end user workflows
- Fee payment flows with allocation verification
- Notification inbox reads and acknowledgments
- Preference updates and delivery job impact

### Manual Verification
- `scripts/health/fee-lifecycle-check.sh` — API smoke tests for fee operations
- `scripts/health/notification-delivery-check.sh` — Delivery job status and token tracking

## Key Notes

- **No raw SQL**: All database access through Supabase client + RPC (type-safe)
- **No business logic**: Complex rules live in PostgreSQL RPCs and triggers
- **RLS enforced**: Every query respects tenant and user isolation
- **Immutability**: Never mutate CORE tables directly; only through RPC
- **Preferences scope**: Notification preferences filter only delivery jobs, applied at RPC creation time
- **Idempotency**: Critical operations (payments, preference updates) use dedup keys forwarded to RPC

## Conventions

- All API routes require Bearer token authentication
- All mutations validated with Zod before RPC delegation
- All responses include `data` or `error` field
- All errors are sanitized (no internal details)
- All RPC calls include tenant_id and actor context
- All reports are read-only (GET only, no mutations)
