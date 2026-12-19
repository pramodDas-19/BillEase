-- ============================================================================
-- BILLEASE SAAS — PHASE 3 SECURITY & CONCURRENCY HARDENING MIGRATION
-- Migration: 20261219_03_security_hardening.sql
-- ============================================================================

-- 1. DROP LEGACY PERMISSIVE "Tenants can access own ..." POLICIES
-- Postgres ORs permissive policies together; dropping these prevents sales_rep/inventory_staff bypasses.
DROP POLICY IF EXISTS "Tenants can access own profile"          ON tenants;
DROP POLICY IF EXISTS "Tenants can access own clients"          ON clients;
DROP POLICY IF EXISTS "Tenants can access own services"         ON products;
DROP POLICY IF EXISTS "Tenants can access own quotations"       ON quotations;
DROP POLICY IF EXISTS "Tenants can access own quotation items"  ON quotation_items;
DROP POLICY IF EXISTS "Tenants can access own invoices"         ON invoices;
DROP POLICY IF EXISTS "Tenants can access own invoice items"    ON invoice_items;
DROP POLICY IF EXISTS "Tenants can access own payments"         ON payments;

-- 2. TENANTS & PRODUCTS ROLE-AWARE RLS
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenants_select ON tenants;
CREATE POLICY tenants_select ON tenants FOR SELECT USING (
  auth.role() = 'service_role'
  OR id = current_tenant_id()
);
DROP POLICY IF EXISTS tenants_update ON tenants;
CREATE POLICY tenants_update ON tenants FOR UPDATE USING (
  auth.role() = 'service_role'
  OR (id = current_tenant_id() AND has_role('owner'))
) WITH CHECK (
  auth.role() = 'service_role'
  OR (id = current_tenant_id() AND has_role('owner'))
);

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS products_select ON products;
CREATE POLICY products_select ON products FOR SELECT USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff', 'sales_rep', 'accountant'))
);
DROP POLICY IF EXISTS products_write ON products;
CREATE POLICY products_write ON products FOR ALL USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff'))
) WITH CHECK (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff'))
);

-- 3. REBUILD services VIEW WITH security_invoker = true AFTER INVENTORY COLUMNS
DROP VIEW IF EXISTS services;
CREATE VIEW services WITH (security_invoker = true) AS
  SELECT * FROM products;

-- 4. TIGHTEN created_by IS NULL IN SALES_REP SELECT POLICIES (legacy NULL rows = owner/accountant only)
DROP POLICY IF EXISTS invoices_select ON invoices;
CREATE POLICY invoices_select ON invoices FOR SELECT USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner', 'accountant')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR tenant_sales_see_all()))
    )
  )
);

DROP POLICY IF EXISTS quotations_select ON quotations;
CREATE POLICY quotations_select ON quotations FOR SELECT USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner', 'accountant')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR tenant_sales_see_all()))
    )
  )
);

DROP POLICY IF EXISTS payments_select ON payments;
CREATE POLICY payments_select ON payments FOR SELECT USING (
  auth.role() = 'service_role'
  OR (
    tenant_id = current_tenant_id()
    AND (
      has_role('owner', 'accountant')
      OR (has_role('sales_rep') AND (created_by = auth.uid() OR tenant_sales_see_all()))
    )
  )
);

-- 5. LINE ITEMS ROLE-AWARE RLS (invoice_items & quotation_items)
ALTER TABLE invoice_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invoice_items_select ON invoice_items;
CREATE POLICY invoice_items_select ON invoice_items FOR SELECT USING (
  auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM invoices i
    WHERE i.id = invoice_items.invoice_id
      AND i.tenant_id = current_tenant_id()
      AND (
        has_role('owner', 'accountant')
        OR (has_role('sales_rep') AND (i.created_by = auth.uid() OR tenant_sales_see_all()))
      )
  )
);
DROP POLICY IF EXISTS invoice_items_write ON invoice_items;
CREATE POLICY invoice_items_write ON invoice_items FOR ALL USING (
  auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM invoices i
    WHERE i.id = invoice_items.invoice_id
      AND i.tenant_id = current_tenant_id()
      AND (
        has_role('owner')
        OR (has_role('sales_rep') AND (i.created_by = auth.uid() OR tenant_sales_see_all()))
      )
  )
) WITH CHECK (
  auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM invoices i
    WHERE i.id = invoice_items.invoice_id
      AND i.tenant_id = current_tenant_id()
      AND has_role('owner', 'sales_rep')
  )
);

ALTER TABLE quotation_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS quotation_items_select ON quotation_items;
CREATE POLICY quotation_items_select ON quotation_items FOR SELECT USING (
  auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM quotations q
    WHERE q.id = quotation_items.quotation_id
      AND q.tenant_id = current_tenant_id()
      AND (
        has_role('owner', 'accountant')
        OR (has_role('sales_rep') AND (q.created_by = auth.uid() OR tenant_sales_see_all()))
      )
  )
);
DROP POLICY IF EXISTS quotation_items_write ON quotation_items;
CREATE POLICY quotation_items_write ON quotation_items FOR ALL USING (
  auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM quotations q
    WHERE q.id = quotation_items.quotation_id
      AND q.tenant_id = current_tenant_id()
      AND (
        has_role('owner')
        OR (has_role('sales_rep') AND (q.created_by = auth.uid() OR tenant_sales_see_all()))
      )
  )
) WITH CHECK (
  auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM quotations q
    WHERE q.id = quotation_items.quotation_id
      AND q.tenant_id = current_tenant_id()
      AND has_role('owner', 'sales_rep')
  )
);

-- 6. LOCK DOWN tenant_members DIRECT WRITES & ADD ADVISORY-LOCK SEAT TRIGGER
DROP POLICY IF EXISTS members_write ON tenant_members;
CREATE POLICY members_write ON tenant_members FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION enforce_seat_limit_trigger()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_plan TEXT;
  v_limit INT;
  v_active INT;
  v_pending INT;
BEGIN
  -- Serialize seat checks per tenant using advisory transaction lock
  PERFORM pg_advisory_xact_lock(hashtext(NEW.tenant_id));

  SELECT COALESCE(settings->'subscription'->>'plan', 'trial')
    INTO v_plan
    FROM tenants
   WHERE id = NEW.tenant_id;

  v_limit := CASE v_plan
    WHEN 'free' THEN 1
    WHEN 'trial' THEN 3
    WHEN 'pro_monthly' THEN 3
    WHEN 'pro_annual' THEN 3
    WHEN 'pro_lifetime' THEN 3
    WHEN 'ultra_pro_monthly' THEN 10
    WHEN 'ultra_pro_annual' THEN 10
    WHEN 'enterprise' THEN 25
    ELSE 3
  END;

  IF TG_TABLE_NAME = 'tenant_members' THEN
    IF NEW.is_active = false THEN
      RETURN NEW;
    END IF;
    -- Count active members excluding current row on update
    SELECT count(*) INTO v_active
      FROM tenant_members
     WHERE tenant_id = NEW.tenant_id
       AND is_active = true
       AND id <> NEW.id;
    IF v_active + 1 > v_limit THEN
      RAISE EXCEPTION 'seat limit reached (% of %)', v_active, v_limit;
    END IF;
  ELSIF TG_TABLE_NAME = 'tenant_invitations' THEN
    IF NEW.accepted_at IS NOT NULL OR NEW.revoked_at IS NOT NULL THEN
      RETURN NEW;
    END IF;
    SELECT count(*) INTO v_active
      FROM tenant_members
     WHERE tenant_id = NEW.tenant_id AND is_active = true;
    SELECT count(*) INTO v_pending
      FROM tenant_invitations
     WHERE tenant_id = NEW.tenant_id
       AND accepted_at IS NULL
       AND revoked_at IS NULL
       AND expires_at > now()
       AND id <> NEW.id;
    IF v_active + v_pending + 1 > v_limit THEN
      RAISE EXCEPTION 'seat limit reached (% of %)', v_active + v_pending, v_limit;
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_tenant_members_seat_limit ON tenant_members;
CREATE TRIGGER trg_tenant_members_seat_limit
  BEFORE INSERT OR UPDATE OF is_active ON tenant_members
  FOR EACH ROW EXECUTE FUNCTION enforce_seat_limit_trigger();

DROP TRIGGER IF EXISTS trg_tenant_invites_seat_limit ON tenant_invitations;
CREATE TRIGGER trg_tenant_invites_seat_limit
  BEFORE INSERT ON tenant_invitations
  FOR EACH ROW EXECUTE FUNCTION enforce_seat_limit_trigger();

-- 7. LEDGER & COST INTEGRITY
-- Prevent hard-deleting products that have stock ledger audit history
ALTER TABLE stock_ledger DROP CONSTRAINT IF EXISTS stock_ledger_product_id_fkey;
ALTER TABLE stock_ledger
  ADD CONSTRAINT stock_ledger_product_id_fkey
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT;

-- Ensure product_costs always belongs to the same tenant as the product
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_products_id_tenant'
  ) THEN
    ALTER TABLE products ADD CONSTRAINT uq_products_id_tenant UNIQUE (id, tenant_id);
  END IF;
END $$;

ALTER TABLE product_costs DROP CONSTRAINT IF EXISTS fk_product_costs_same_tenant;
ALTER TABLE product_costs
  ADD CONSTRAINT fk_product_costs_same_tenant
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id) ON DELETE CASCADE;

-- Drop single-sale unique index so edited, cancelled, and re-issued invoices can reconcile deltas
DROP INDEX IF EXISTS uq_stock_ledger_invoice_once;

-- 8. ATOMIC LEDGER-DELTA STOCK RECONCILIATION (sync_invoice_stock)
CREATE OR REPLACE FUNCTION sync_invoice_stock(p_invoice_id TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tenant   TEXT;
  v_status   TEXT;
  v_strict   BOOLEAN := false;
  v_after    NUMERIC;
  v_delta    NUMERIC;
  v_mtype    TEXT;
  r          RECORD;
BEGIN
  SELECT tenant_id, status INTO v_tenant, v_status
    FROM invoices
   WHERE id = p_invoice_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Strict authorization: service_role OR active owner/sales_rep inside the same tenant
  IF auth.role() <> 'service_role' THEN
    IF current_tenant_id() IS NULL OR current_tenant_id() <> v_tenant OR NOT has_role('owner', 'sales_rep') THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
  END IF;

  SELECT COALESCE(strict_inventory, false) INTO v_strict
    FROM tenants WHERE id = v_tenant;

  -- Reconcile every product that either appears on the invoice OR has prior invoice ledger rows
  FOR r IN
    WITH desired AS (
      SELECT ii.product_id,
             CASE
               WHEN v_status IN ('draft', 'cancelled') THEN 0::NUMERIC
               ELSE SUM(COALESCE(ii.quantity, 0))
             END AS qty
      FROM invoice_items ii
      JOIN products p ON p.id = ii.product_id AND p.tenant_id = v_tenant
      WHERE ii.invoice_id = p_invoice_id
        AND ii.product_id IS NOT NULL
        AND p.track_inventory = true
      GROUP BY ii.product_id
    ),
    actual AS (
      SELECT sl.product_id,
             -COALESCE(SUM(sl.quantity_changed), 0) AS net_deducted
      FROM stock_ledger sl
      WHERE sl.tenant_id = v_tenant
        AND sl.reference_id = p_invoice_id
        AND sl.movement_type IN ('INVOICE_SALE', 'INVOICE_CANCELLED', 'SYNC_ADJUSTMENT')
      GROUP BY sl.product_id
    ),
    combined AS (
      SELECT COALESCE(d.product_id, a.product_id) AS product_id,
             COALESCE(d.qty, 0) AS desired_qty,
             COALESCE(a.net_deducted, 0) AS actual_qty
      FROM desired d
      FULL OUTER JOIN actual a ON a.product_id = d.product_id
    )
    SELECT product_id, (desired_qty - actual_qty) AS delta
    FROM combined
    WHERE (desired_qty - actual_qty) <> 0
  LOOP
    v_delta := r.delta;

    UPDATE products
       SET stock_quantity = stock_quantity - v_delta,
           updated_at = now()
     WHERE id = r.product_id
       AND tenant_id = v_tenant
     RETURNING stock_quantity INTO v_after;

    IF v_strict AND v_delta > 0 AND v_after < 0 THEN
      RAISE EXCEPTION 'insufficient stock for product %', r.product_id;
    END IF;

    v_mtype := CASE
      WHEN v_status = 'cancelled' THEN 'INVOICE_CANCELLED'
      WHEN v_delta > 0 THEN 'INVOICE_SALE'
      ELSE 'SYNC_ADJUSTMENT'
    END;

    INSERT INTO stock_ledger (
      tenant_id, product_id, movement_type, quantity_changed, quantity_after, reference_id, created_by
    ) VALUES (
      v_tenant, r.product_id, v_mtype, -v_delta, v_after, p_invoice_id, auth.uid()
    );
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION apply_invoice_stock(p_invoice_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM sync_invoice_stock(p_invoice_id);
END $$;

CREATE OR REPLACE FUNCTION reverse_invoice_stock(p_invoice_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM sync_invoice_stock(p_invoice_id);
END $$;

-- Service-role atomic stock movement helper (used by /api/inventory/movements)
CREATE OR REPLACE FUNCTION record_stock_movement_svc(
  p_tenant_id  TEXT,
  p_product_id TEXT,
  p_type       TEXT,
  p_qty        NUMERIC,
  p_notes      TEXT DEFAULT NULL,
  p_actor_id   UUID DEFAULT NULL
) RETURNS NUMERIC
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_after NUMERIC;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF p_type NOT IN ('MANUAL_IN', 'MANUAL_OUT', 'OPENING_STOCK', 'DAMAGED', 'SYNC_ADJUSTMENT') THEN
    RAISE EXCEPTION 'invalid movement type: %', p_type;
  END IF;

  UPDATE products
     SET stock_quantity = stock_quantity + p_qty,
         track_inventory = true,
         updated_at = now()
   WHERE id = p_product_id
     AND tenant_id = p_tenant_id
   RETURNING stock_quantity INTO v_after;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'product not found';
  END IF;

  INSERT INTO stock_ledger (
    tenant_id, product_id, movement_type, quantity_changed, quantity_after, notes, created_by
  ) VALUES (
    p_tenant_id, p_product_id, p_type, p_qty, v_after, p_notes, p_actor_id
  );

  RETURN v_after;
END $$;

-- Restore stock automatically if an issued invoice is deleted
CREATE OR REPLACE FUNCTION restore_stock_on_invoice_delete()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r RECORD;
  v_after NUMERIC;
BEGIN
  FOR r IN
    SELECT sl.product_id, -COALESCE(SUM(sl.quantity_changed), 0) AS net_deducted
    FROM stock_ledger sl
    WHERE sl.tenant_id = OLD.tenant_id
      AND sl.reference_id = OLD.id
      AND sl.movement_type IN ('INVOICE_SALE', 'INVOICE_CANCELLED', 'SYNC_ADJUSTMENT')
    GROUP BY sl.product_id
    HAVING -COALESCE(SUM(sl.quantity_changed), 0) > 0
  LOOP
    UPDATE products
       SET stock_quantity = stock_quantity + r.net_deducted,
           updated_at = now()
     WHERE id = r.product_id
       AND tenant_id = OLD.tenant_id
     RETURNING stock_quantity INTO v_after;

    IF FOUND THEN
      INSERT INTO stock_ledger (
        tenant_id, product_id, movement_type, quantity_changed, quantity_after, reference_id, notes, created_by
      ) VALUES (
        OLD.tenant_id, r.product_id, 'INVOICE_CANCELLED', r.net_deducted, v_after, OLD.id, 'Invoice deleted', auth.uid()
      );
    END IF;
  END LOOP;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS trg_restore_stock_on_invoice_delete ON invoices;
CREATE TRIGGER trg_restore_stock_on_invoice_delete
  BEFORE DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION restore_stock_on_invoice_delete();

-- 9. REVOKE ANON EXECUTE ON ALL STOCK FUNCTIONS
REVOKE ALL ON FUNCTION sync_invoice_stock(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION apply_invoice_stock(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION reverse_invoice_stock(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION record_stock_movement(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION record_stock_movement_svc(TEXT, TEXT, TEXT, NUMERIC, TEXT, UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION sync_invoice_stock(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION apply_invoice_stock(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION reverse_invoice_stock(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION record_stock_movement(TEXT, TEXT, NUMERIC, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION record_stock_movement_svc(TEXT, TEXT, TEXT, NUMERIC, TEXT, UUID) TO service_role;

-- 10. BACKFILL app_metadata.tenant_id FOR EXISTING OWNERS MISSING IT
UPDATE auth.users u
SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('tenant_id', m.tenant_id)
FROM tenant_members m
WHERE m.user_id = u.id
  AND m.is_active = true
  AND (u.raw_app_meta_data->>'tenant_id') IS NULL;
