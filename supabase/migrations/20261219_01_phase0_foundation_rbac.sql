-- ============================================================================
-- BILLEASE SAAS — PHASE 0: FOUNDATION (RBAC, TEAM MEMBERS, CREATED_BY, RLS)
-- Migration: 20261219_01_phase0_foundation_rbac.sql
-- ============================================================================

-- 1. ADD created_by TO CORE TRANSACTION TABLES
ALTER TABLE invoices    ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE quotations  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE payments    ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);
ALTER TABLE clients     ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id);

CREATE INDEX IF NOT EXISTS idx_invoices_created_by   ON invoices (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_quotations_created_by ON quotations (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_payments_created_by   ON payments (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_clients_created_by    ON clients (tenant_id, created_by);

-- 2. TENANT FEATURE FLAGS FOR RBAC & INVENTORY
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sales_see_all    BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS strict_inventory BOOLEAN NOT NULL DEFAULT false;

-- 3. TEAM TABLES
CREATE TABLE IF NOT EXISTS tenant_members (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role          TEXT NOT NULL CHECK (role IN ('owner','inventory_staff','sales_rep','accountant')),
  display_name  TEXT NOT NULL,
  email         TEXT NOT NULL,
  phone         TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  invited_by    UUID REFERENCES auth.users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email),
  UNIQUE (user_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_members_tenant ON tenant_members (tenant_id, role);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_one_owner ON tenant_members (tenant_id) WHERE role = 'owner';

CREATE TABLE IF NOT EXISTS tenant_invitations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  display_name  TEXT,
  email         TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('inventory_staff','sales_rep','accountant')),
  token_hash    TEXT NOT NULL UNIQUE,
  expires_at    TIMESTAMPTZ NOT NULL,
  accepted_at   TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  invited_by    UUID REFERENCES auth.users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invitations_tenant ON tenant_invitations (tenant_id);

-- 4. BACKFILL EXISTING TENANT OWNERS (CRITICAL: prevents owner lockout)
INSERT INTO tenant_members (tenant_id, user_id, role, display_name, email)
SELECT t.id, u.id, 'owner', COALESCE(NULLIF(t.owner_name, ''), u.email), u.email
FROM tenants t
JOIN auth.users u ON lower(u.email) = lower(t.email)
ON CONFLICT DO NOTHING;

-- 5. RLS HELPER FUNCTIONS
-- Note: Never reads user_metadata. Validates active membership in tenant_members.
CREATE OR REPLACE FUNCTION current_tenant_id()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (
      SELECT m.tenant_id
      FROM tenant_members m
      WHERE m.user_id = auth.uid()
        AND m.is_active = true
        AND m.tenant_id = (auth.jwt() -> 'app_metadata' ->> 'tenant_id')
      LIMIT 1
    ),
    NULL
  );
$$;

CREATE OR REPLACE FUNCTION current_member_role()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.role
  FROM tenant_members m
  WHERE m.user_id = auth.uid()
    AND m.tenant_id = current_tenant_id()
    AND m.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION has_role(VARIADIC allowed TEXT[])
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_member_role() = ANY (allowed), false);
$$;

CREATE OR REPLACE FUNCTION tenant_sales_see_all()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT t.sales_see_all FROM tenants t WHERE t.id = current_tenant_id()), false);
$$;

-- 6. RLS ON TEAM TABLES
ALTER TABLE tenant_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS members_select ON tenant_members;
CREATE POLICY members_select ON tenant_members FOR SELECT
  USING (tenant_id = current_tenant_id() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS members_write ON tenant_members;
CREATE POLICY members_write ON tenant_members FOR ALL
  USING ((tenant_id = current_tenant_id() AND has_role('owner')) OR auth.role() = 'service_role')
  WITH CHECK ((tenant_id = current_tenant_id() AND has_role('owner')) OR auth.role() = 'service_role');

DROP POLICY IF EXISTS invites_owner ON tenant_invitations;
CREATE POLICY invites_owner ON tenant_invitations FOR ALL
  USING ((tenant_id = current_tenant_id() AND has_role('owner')) OR auth.role() = 'service_role')
  WITH CHECK ((tenant_id = current_tenant_id() AND has_role('owner')) OR auth.role() = 'service_role');

-- 7. ROLE-AWARE POLICIES ON EXISTING CORE TABLES
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invoices_select ON invoices;
CREATE POLICY invoices_select ON invoices FOR SELECT USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner', 'accountant')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR created_by IS NULL OR tenant_sales_see_all()))
    )
  )
);

DROP POLICY IF EXISTS invoices_insert ON invoices;
CREATE POLICY invoices_insert ON invoices FOR INSERT WITH CHECK (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'sales_rep') AND (created_by IS NULL OR created_by = auth.uid()))
);

DROP POLICY IF EXISTS invoices_update ON invoices;
CREATE POLICY invoices_update ON invoices FOR UPDATE USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR tenant_sales_see_all()))
    )
  )
);

DROP POLICY IF EXISTS invoices_delete ON invoices;
CREATE POLICY invoices_delete ON invoices FOR DELETE USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner'))
);

ALTER TABLE quotations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS quotations_select ON quotations;
CREATE POLICY quotations_select ON quotations FOR SELECT USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner', 'accountant')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR created_by IS NULL OR tenant_sales_see_all()))
    )
  )
);

DROP POLICY IF EXISTS quotations_insert ON quotations;
CREATE POLICY quotations_insert ON quotations FOR INSERT WITH CHECK (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'sales_rep') AND (created_by IS NULL OR created_by = auth.uid()))
);

DROP POLICY IF EXISTS quotations_update ON quotations;
CREATE POLICY quotations_update ON quotations FOR UPDATE USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR tenant_sales_see_all()))
    )
  )
);

DROP POLICY IF EXISTS quotations_delete ON quotations;
CREATE POLICY quotations_delete ON quotations FOR DELETE USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner'))
);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payments_select ON payments;
CREATE POLICY payments_select ON payments FOR SELECT USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner', 'accountant')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR created_by IS NULL OR tenant_sales_see_all()))
    )
  )
);

DROP POLICY IF EXISTS payments_insert ON payments;
CREATE POLICY payments_insert ON payments FOR INSERT WITH CHECK (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'sales_rep') AND (created_by IS NULL OR created_by = auth.uid()))
);

DROP POLICY IF EXISTS payments_update ON payments;
CREATE POLICY payments_update ON payments FOR UPDATE USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner'))
);

DROP POLICY IF EXISTS payments_delete ON payments;
CREATE POLICY payments_delete ON payments FOR DELETE USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner'))
);

ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS clients_select ON clients;
CREATE POLICY clients_select ON clients FOR SELECT USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'sales_rep', 'accountant'))
);

DROP POLICY IF EXISTS clients_write ON clients;
CREATE POLICY clients_write ON clients FOR ALL USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'sales_rep'))
) WITH CHECK (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'sales_rep'))
);
