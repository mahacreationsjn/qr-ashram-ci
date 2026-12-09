-- Migration: Create fee and communication tables
-- Date: 2026-03-14
-- Author: QR-Ashram Phase 2
-- Reversible: yes
-- Authority: v1.0-capability-dossier.md §2.5, §2.6

-- ═══ Fee Ledgers ═══
CREATE TABLE fee_ledgers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES schools(id),
  student_id    UUID NOT NULL,
  fee_type      TEXT NOT NULL,
  amount        DECIMAL(12,2) NOT NULL,
  due_date      DATE NOT NULL,
  academic_year TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'partial', 'paid', 'overdue')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, student_id) REFERENCES profiles(tenant_id, id)
);

CREATE INDEX idx_fee_ledgers_tenant ON fee_ledgers(tenant_id);
CREATE INDEX idx_fee_ledgers_tenant_created ON fee_ledgers(tenant_id, created_at DESC);
CREATE INDEX idx_fee_ledgers_student ON fee_ledgers(tenant_id, student_id);

ALTER TABLE fee_ledgers ENABLE ROW LEVEL SECURITY;

-- Composite unique for compound FK
ALTER TABLE fee_ledgers ADD CONSTRAINT fee_ledgers_tenant_id_unique UNIQUE (tenant_id, id);

CREATE POLICY "platform_admin_all" ON fee_ledgers
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON fee_ledgers
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON fee_ledgers
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_admin_update" ON fee_ledgers
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE TRIGGER trg_fee_ledgers_updated_at
  BEFORE UPDATE ON fee_ledgers
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

-- ═══ Fee Transactions (immutable) ═══
CREATE TABLE fee_transactions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES schools(id),
  ledger_id       UUID NOT NULL,
  amount          DECIMAL(12,2) NOT NULL,
  payment_method  TEXT NOT NULL CHECK (payment_method IN (
    'cash', 'upi', 'bank_transfer', 'card', 'cheque'
  )),
  transaction_ref TEXT,
  received_by     UUID NOT NULL REFERENCES profiles(id),
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  receipt_number  TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, ledger_id) REFERENCES fee_ledgers(tenant_id, id),
  UNIQUE (tenant_id, receipt_number)
);

CREATE INDEX idx_fee_txns_tenant ON fee_transactions(tenant_id);
CREATE INDEX idx_fee_txns_ledger ON fee_transactions(tenant_id, ledger_id);

ALTER TABLE fee_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON fee_transactions
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_admin_select" ON fee_transactions
  FOR SELECT USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'teacher')
  );

CREATE POLICY "tenant_admin_insert" ON fee_transactions
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

-- Immutable: no update or delete
CREATE POLICY "no_update" ON fee_transactions FOR UPDATE USING (false);
CREATE POLICY "no_delete" ON fee_transactions FOR DELETE USING (false);

-- ═══ Communications ═══
CREATE TABLE communications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES schools(id),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  sent_by       UUID NOT NULL REFERENCES profiles(id),
  target_type   TEXT NOT NULL CHECK (target_type IN ('all', 'class', 'role', 'individual')),
  target_value  TEXT,
  channel       TEXT NOT NULL DEFAULT 'in_app'
    CHECK (channel IN ('in_app', 'sms', 'email')),
  status        TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'failed')),
  sent_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_comms_tenant ON communications(tenant_id);
CREATE INDEX idx_comms_tenant_created ON communications(tenant_id, created_at DESC);

ALTER TABLE communications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON communications
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON communications
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON communications
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE TRIGGER trg_comms_updated_at
  BEFORE UPDATE ON communications
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

-- ═══ Communication Recipients ═══
CREATE TABLE communication_recipients (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES schools(id),
  communication_id  UUID NOT NULL REFERENCES communications(id),
  recipient_id      UUID NOT NULL REFERENCES profiles(id),
  delivered         BOOLEAN NOT NULL DEFAULT false,
  read_at           TIMESTAMPTZ
);

CREATE INDEX idx_comm_recip_tenant ON communication_recipients(tenant_id);
CREATE INDEX idx_comm_recip_comm ON communication_recipients(communication_id);

ALTER TABLE communication_recipients ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON communication_recipients
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON communication_recipients
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON communication_recipients
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );
