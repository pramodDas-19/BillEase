import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import { hasLiveInventoryPlan, isNavHrefAllowed } from "@/lib/rbac";

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: null } }),
    },
  }),
}));

describe("Security Hardening Verification (Migration 03 & Fail-Closed Auth/RBAC)", () => {
  const migration03 = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/20261219_03_security_hardening.sql"),
    "utf8"
  );

  it("drops all legacy permissive 'Tenants can access own ...' RLS policies", () => {
    const legacyPolicies = [
      "Tenants can access own profile",
      "Tenants can access own clients",
      "Tenants can access own services",
      "Tenants can access own quotations",
      "Tenants can access own quotation items",
      "Tenants can access own invoices",
      "Tenants can access own invoice items",
      "Tenants can access own payments",
    ];
    for (const p of legacyPolicies) {
      expect(migration03).toContain(`DROP POLICY IF EXISTS "${p}"`);
    }
  });

  it("rebuilds services view with security_invoker = true and restricts stock_ledger FK", () => {
    expect(migration03).toContain("CREATE VIEW services WITH (security_invoker = true)");
    expect(migration03).toContain("FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT");
    expect(migration03).toContain("fk_product_costs_same_tenant");
  });

  it("adds advisory-lock seat triggers and revokes anon execute on stock functions", () => {
    expect(migration03).toContain("pg_advisory_xact_lock(hashtext(NEW.tenant_id))");
    expect(migration03).toContain("trg_tenant_members_seat_limit");
    expect(migration03).toContain("trg_tenant_invites_seat_limit");
    expect(migration03).toContain("REVOKE ALL ON FUNCTION sync_invoice_stock(TEXT) FROM PUBLIC, anon");
    expect(migration03).toContain("REVOKE ALL ON FUNCTION record_stock_movement_svc(TEXT, TEXT, TEXT, NUMERIC, TEXT, UUID) FROM PUBLIC, anon");
  });

  it("removes created_by IS NULL from sales_rep SELECT policies", () => {
    expect(migration03).not.toMatch(/sales_rep[\s\S]{0,120}created_by IS NULL/);
  });

  it("fails closed on null/deactivated roles and expired trials", () => {
    expect(isNavHrefAllowed(null, "/dashboard")).toBe(false);
    expect(isNavHrefAllowed(undefined, "/settings")).toBe(false);
    expect(isNavHrefAllowed("none", "/invoices")).toBe(false);

    expect(hasLiveInventoryPlan("trial", "trial_expired")).toBe(false);
    expect(hasLiveInventoryPlan("trial", "trial_active")).toBe(true);
    expect(hasLiveInventoryPlan("ultra_pro_monthly", "active")).toBe(true);
    expect(hasLiveInventoryPlan("pro_monthly", "active")).toBe(false);
  });

  it("rejects unauthenticated requests carrying x-tenant-id in resolveAuthenticatedTenant", async () => {
    const { resolveAuthenticatedTenant } = await import("@/lib/server-auth");
    const mockReq = {
      headers: {
        get: (key: string) => (key.toLowerCase() === "x-tenant-id" ? "tenant-royal-events" : null),
      },
      cookies: {
        getAll: () => [],
      },
    } as any;

    const session = await resolveAuthenticatedTenant(mockReq);
    expect(session).toBeNull();
  });
});
