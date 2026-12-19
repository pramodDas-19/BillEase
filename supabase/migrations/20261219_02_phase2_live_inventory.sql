-- ============================================================================
-- BILLEASE SAAS — PHASE 2: LIVE INVENTORY, PRODUCT COSTS & STOCK LEDGER
-- Migration: 20261219_02_phase2_live_inventory.sql
-- ============================================================================

-- 1. RENAME services -> products (idempotent) + CREATE BACKWARD-COMPATIBLE VIEW
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'services' AND table_type = 'BASE TABLE'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'products'
  ) THEN
    ALTER TABLE services RENAME TO products;
  END IF;
END $$;

CREATE OR REPLACE VIEW services AS SELECT * FROM products;

-- 2. ADD INVENTORY COLUMNS TO products (selling-side only; no cost_price here)
ALTER TABLE products ADD COLUMN IF NOT EXISTS sku                 TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode             TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS track_inventory     BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_quantity      NUMERIC(14,3) NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS low_stock_threshold NUMERIC(14,3) NOT NULL DEFAULT 5;
ALTER TABLE products ADD COLUMN IF NOT EXISTS location_rack       TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_products_sku
  ON products (tenant_id, sku) WHERE sku IS NOT NULL AND sku <> '';

CREATE INDEX IF NOT EXISTS idx_products_barcode
  ON products (tenant_id, barcode) WHERE barcode IS NOT NULL AND barcode <> '';

-- 3. LINK invoice_items TO products
ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS product_id TEXT REFERENCES products(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items (product_id) WHERE product_id IS NOT NULL;

-- 4. RESTRICTED COST TABLE (Decision D9: hidden from sales_rep)
CREATE TABLE IF NOT EXISTS product_costs (
  product_id  TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cost_price  NUMERIC(14,2) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE product_costs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS costs_select ON product_costs;
CREATE POLICY costs_select ON product_costs FOR SELECT USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff', 'accountant'))
);

DROP POLICY IF EXISTS costs_write ON product_costs;
CREATE POLICY costs_write ON product_costs FOR ALL USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff'))
) WITH CHECK (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff'))
);

-- 5. APPEND-ONLY STOCK LEDGER (Decision D8)
CREATE TABLE IF NOT EXISTS stock_ledger (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id       TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  movement_type    TEXT NOT NULL CHECK (movement_type IN (
                     'INVOICE_SALE','INVOICE_CANCELLED','CREDIT_NOTE',
                     'MANUAL_IN','MANUAL_OUT','OPENING_STOCK','DAMAGED','SYNC_ADJUSTMENT'
                   )),
  quantity_changed NUMERIC(14,3) NOT NULL,
  quantity_after   NUMERIC(14,3) NOT NULL,
  reference_id     TEXT,
  notes            TEXT,
  created_by       UUID REFERENCES auth.users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_product
  ON stock_ledger (tenant_id, product_id, created_at DESC);

-- Idempotency: one INVOICE_SALE / INVOICE_CANCELLED row per invoice & product
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_ledger_invoice_once
  ON stock_ledger (tenant_id, reference_id, product_id, movement_type)
  WHERE movement_type IN ('INVOICE_SALE', 'INVOICE_CANCELLED');

ALTER TABLE stock_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ledger_select ON stock_ledger;
CREATE POLICY ledger_select ON stock_ledger FOR SELECT USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff', 'accountant'))
);

-- Append-only enforcement: writes happen only inside SECURITY DEFINER functions
REVOKE UPDATE, DELETE ON stock_ledger FROM authenticated, anon;

-- 6. SUPPLIERS TABLE (minimal directory for v1)
CREATE TABLE IF NOT EXISTS suppliers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  phone      TEXT,
  email      TEXT,
  notes      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS suppliers_rw ON suppliers;
CREATE POLICY suppliers_rw ON suppliers FOR ALL USING (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff'))
) WITH CHECK (
  auth.role() = 'service_role'
  OR (tenant_id = current_tenant_id() AND has_role('owner', 'inventory_staff'))
);

-- 7. ATOMIC STOCK FUNCTIONS
-- 7a. Manual stock in/out/damaged/opening stock (owner & inventory_staff only)
CREATE OR REPLACE FUNCTION record_stock_movement(
  p_product_id TEXT,
  p_type       TEXT,
  p_qty        NUMERIC,
  p_notes      TEXT DEFAULT NULL
) RETURNS NUMERIC
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tenant TEXT := current_tenant_id();
  v_after  NUMERIC;
BEGIN
  IF v_tenant IS NULL OR NOT has_role('owner', 'inventory_staff') THEN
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
     AND tenant_id = v_tenant
   RETURNING stock_quantity INTO v_after;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'product not found';
  END IF;

  INSERT INTO stock_ledger (
    tenant_id, product_id, movement_type, quantity_changed, quantity_after, notes, created_by
  ) VALUES (
    v_tenant, p_product_id, p_type, p_qty, v_after, p_notes, auth.uid()
  );

  RETURN v_after;
END $$;

-- 7b. Deduct stock for an issued invoice, idempotently and atomically
CREATE OR REPLACE FUNCTION apply_invoice_stock(p_invoice_id TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tenant TEXT := current_tenant_id();
  v_strict BOOLEAN := false;
  v_after  NUMERIC;
  r        RECORD;
BEGIN
  IF v_tenant IS NULL THEN
    SELECT tenant_id INTO v_tenant FROM invoices WHERE id = p_invoice_id LIMIT 1;
  END IF;
  IF v_tenant IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(strict_inventory, false) INTO v_strict
  FROM tenants WHERE id = v_tenant;

  FOR r IN
    SELECT ii.product_id, SUM(COALESCE(ii.quantity, 0)) AS qty
    FROM invoice_items ii
    JOIN products p ON p.id = ii.product_id AND p.tenant_id = v_tenant
    WHERE ii.invoice_id = p_invoice_id
      AND ii.product_id IS NOT NULL
      AND p.track_inventory = true
    GROUP BY ii.product_id
  LOOP
    -- Check idempotency BEFORE updating products.stock_quantity so retries never double-deduct
    IF EXISTS (
      SELECT 1 FROM stock_ledger
      WHERE tenant_id = v_tenant
        AND reference_id = p_invoice_id
        AND product_id = r.product_id
        AND movement_type = 'INVOICE_SALE'
    ) THEN
      CONTINUE;
    END IF;

    UPDATE products
       SET stock_quantity = stock_quantity - r.qty,
           updated_at = now()
     WHERE id = r.product_id
       AND tenant_id = v_tenant
     RETURNING stock_quantity INTO v_after;

    IF v_strict AND v_after < 0 THEN
      RAISE EXCEPTION 'insufficient stock for product %', r.product_id;
    END IF;

    INSERT INTO stock_ledger (
      tenant_id, product_id, movement_type, quantity_changed, quantity_after, reference_id, created_by
    ) VALUES (
      v_tenant, r.product_id, 'INVOICE_SALE', -r.qty, v_after, p_invoice_id, auth.uid()
    )
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

-- 7c. Restore stock when an issued invoice is cancelled (idempotent)
CREATE OR REPLACE FUNCTION reverse_invoice_stock(p_invoice_id TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tenant TEXT := current_tenant_id();
  v_after  NUMERIC;
  r        RECORD;
BEGIN
  IF v_tenant IS NULL THEN
    SELECT tenant_id INTO v_tenant FROM invoices WHERE id = p_invoice_id LIMIT 1;
  END IF;
  IF v_tenant IS NULL THEN
    RETURN;
  END IF;

  FOR r IN
    SELECT ii.product_id, SUM(COALESCE(ii.quantity, 0)) AS qty
    FROM invoice_items ii
    JOIN products p ON p.id = ii.product_id AND p.tenant_id = v_tenant
    WHERE ii.invoice_id = p_invoice_id
      AND ii.product_id IS NOT NULL
      AND p.track_inventory = true
    GROUP BY ii.product_id
  LOOP
    -- Only reverse if an INVOICE_SALE actually occurred and has not already been reversed
    IF NOT EXISTS (
      SELECT 1 FROM stock_ledger
      WHERE tenant_id = v_tenant
        AND reference_id = p_invoice_id
        AND product_id = r.product_id
        AND movement_type = 'INVOICE_SALE'
    ) THEN
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1 FROM stock_ledger
      WHERE tenant_id = v_tenant
        AND reference_id = p_invoice_id
        AND product_id = r.product_id
        AND movement_type = 'INVOICE_CANCELLED'
    ) THEN
      CONTINUE;
    END IF;

    UPDATE products
       SET stock_quantity = stock_quantity + r.qty,
           updated_at = now()
     WHERE id = r.product_id
       AND tenant_id = v_tenant
     RETURNING stock_quantity INTO v_after;

    INSERT INTO stock_ledger (
      tenant_id, product_id, movement_type, quantity_changed, quantity_after, reference_id, created_by
    ) VALUES (
      v_tenant, r.product_id, 'INVOICE_CANCELLED', r.qty, v_after, p_invoice_id, auth.uid()
    )
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
