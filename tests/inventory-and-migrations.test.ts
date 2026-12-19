import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

describe("Phase 0 & Phase 2 SQL Migrations Integrity", () => {
  const phase0Sql = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/20261219_01_phase0_foundation_rbac.sql"),
    "utf8"
  );
  const phase2Sql = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/20261219_02_phase2_live_inventory.sql"),
    "utf8"
  );

  it("uses TEXT for tenant_id referencing tenants(id) and enforces one owner per tenant", () => {
    expect(phase0Sql).toContain("tenant_id     TEXT NOT NULL REFERENCES tenants(id)");
    expect(phase0Sql).toContain("uq_tenant_one_owner ON tenant_members (tenant_id) WHERE role = 'owner'");
    expect(phase0Sql).toContain("current_member_role()");
    expect(phase0Sql).toContain("has_role(VARIADIC allowed TEXT[])");
  });

  it("adds created_by to invoices, quotations, payments, and clients", () => {
    expect(phase0Sql).toContain("ALTER TABLE invoices    ADD COLUMN IF NOT EXISTS created_by");
    expect(phase0Sql).toContain("ALTER TABLE quotations  ADD COLUMN IF NOT EXISTS created_by");
    expect(phase0Sql).toContain("ALTER TABLE payments    ADD COLUMN IF NOT EXISTS created_by");
    expect(phase0Sql).toContain("ALTER TABLE clients     ADD COLUMN IF NOT EXISTS created_by");
  });

  it("uses TEXT for product_id and keeps product_costs isolated from sales_rep", () => {
    expect(phase2Sql).toContain("product_id  TEXT PRIMARY KEY REFERENCES products(id)");
    expect(phase2Sql).toContain("has_role('owner', 'inventory_staff', 'accountant')");
    expect(phase2Sql).not.toMatch(/costs_select[\s\S]*sales_rep/);
  });

  it("makes stock_ledger append-only with idempotency index and pre-update guard", () => {
    expect(phase2Sql).toContain("REVOKE UPDATE, DELETE ON stock_ledger FROM authenticated, anon");
    expect(phase2Sql).toContain("uq_stock_ledger_invoice_once");
    expect(phase2Sql).toContain("apply_invoice_stock(p_invoice_id TEXT)");
    expect(phase2Sql).toContain("reverse_invoice_stock(p_invoice_id TEXT)");

    // Ensure idempotency check occurs BEFORE UPDATE products inside apply_invoice_stock
    const applyFnStart = phase2Sql.indexOf("CREATE OR REPLACE FUNCTION apply_invoice_stock");
    const applyFnBody = phase2Sql.slice(applyFnStart, phase2Sql.indexOf("CREATE OR REPLACE FUNCTION reverse_invoice_stock"));
    const existsCheckIdx = applyFnBody.indexOf("IF EXISTS (");
    const updateProductsIdx = applyFnBody.indexOf("UPDATE products");
    expect(existsCheckIdx).toBeGreaterThan(-1);
    expect(updateProductsIdx).toBeGreaterThan(existsCheckIdx);
  });
});
