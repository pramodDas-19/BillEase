import { describe, it, expect } from "vitest";
import {
  canUser,
  getSeatLimitForPlan,
  hasLiveInventoryPlan,
  isNavHrefAllowed,
  normalizeRole,
  type Action,
  type Role,
} from "@/lib/rbac";
import { hashInviteToken } from "@/lib/invite-token";

describe("RBAC Permission Matrix (Phase 0 & Phase 1)", () => {
  const allActions: Action[] = [
    "invoice:view",
    "invoice:create",
    "payment:record",
    "inventory:view",
    "inventory:manage",
    "stock:adjust",
    "costs:view",
    "reports:gst",
    "audit:view",
    "settings:billing",
    "team:manage",
  ];

  it("grants owner full permissions across every action", () => {
    for (const action of allActions) {
      expect(canUser("owner", action)).toBe(true);
    }
  });

  it("restricts inventory_staff to inventory, stock adjustments, and costs only", () => {
    expect(canUser("inventory_staff", "inventory:view")).toBe(true);
    expect(canUser("inventory_staff", "inventory:manage")).toBe(true);
    expect(canUser("inventory_staff", "stock:adjust")).toBe(true);
    expect(canUser("inventory_staff", "costs:view")).toBe(true);

    expect(canUser("inventory_staff", "invoice:view")).toBe(false);
    expect(canUser("inventory_staff", "invoice:create")).toBe(false);
    expect(canUser("inventory_staff", "payment:record")).toBe(false);
    expect(canUser("inventory_staff", "reports:gst")).toBe(false);
    expect(canUser("inventory_staff", "settings:billing")).toBe(false);
    expect(canUser("inventory_staff", "team:manage")).toBe(false);
  });

  it("restricts sales_rep from cost prices, stock adjustments, GST reports, and billing", () => {
    expect(canUser("sales_rep", "invoice:view")).toBe(true);
    expect(canUser("sales_rep", "invoice:create")).toBe(true);
    expect(canUser("sales_rep", "payment:record")).toBe(true);
    expect(canUser("sales_rep", "inventory:view")).toBe(true);

    expect(canUser("sales_rep", "costs:view")).toBe(false);
    expect(canUser("sales_rep", "inventory:manage")).toBe(false);
    expect(canUser("sales_rep", "stock:adjust")).toBe(false);
    expect(canUser("sales_rep", "reports:gst")).toBe(false);
    expect(canUser("sales_rep", "team:manage")).toBe(false);
  });

  it("grants accountant read-only billing/inventory + costs & GST reports", () => {
    expect(canUser("accountant", "invoice:view")).toBe(true);
    expect(canUser("accountant", "inventory:view")).toBe(true);
    expect(canUser("accountant", "costs:view")).toBe(true);
    expect(canUser("accountant", "reports:gst")).toBe(true);

    expect(canUser("accountant", "invoice:create")).toBe(false);
    expect(canUser("accountant", "payment:record")).toBe(false);
    expect(canUser("accountant", "stock:adjust")).toBe(false);
    expect(canUser("accountant", "team:manage")).toBe(false);
  });

  it("denies all actions when role is null, undefined, or unknown (e.g. deactivated member)", () => {
    for (const action of allActions) {
      expect(canUser(null, action)).toBe(false);
      expect(canUser(undefined, action)).toBe(false);
      expect(canUser("unknown_role", action)).toBe(false);
    }
  });

  it("normalizes legacy roles safely", () => {
    expect(normalizeRole("admin")).toBe("owner");
    expect(normalizeRole("member")).toBe("sales_rep");
    expect(normalizeRole("inventory_staff")).toBe("inventory_staff");
    expect(normalizeRole("invalid")).toBeNull();
  });

  it("enforces seat limits and live inventory plan gating", () => {
    expect(getSeatLimitForPlan("free")).toBe(1);
    expect(getSeatLimitForPlan("trial")).toBe(3);
    expect(getSeatLimitForPlan("pro_monthly")).toBe(3);
    expect(getSeatLimitForPlan("pro_annual")).toBe(3);
    expect(getSeatLimitForPlan("ultra_pro_monthly")).toBe(10);
    expect(getSeatLimitForPlan("ultra_pro_annual")).toBe(10);

    expect(hasLiveInventoryPlan("trial", "trial_active")).toBe(true);
    expect(hasLiveInventoryPlan("pro_monthly", "active")).toBe(false);
    expect(hasLiveInventoryPlan("ultra_pro_monthly", "active")).toBe(true);
    expect(hasLiveInventoryPlan("ultra_pro_annual", "active")).toBe(true);
  });

  it("filters sidebar navigation routes per role", () => {
    const roles: Role[] = ["owner", "inventory_staff", "sales_rep", "accountant"];
    for (const r of roles) {
      expect(isNavHrefAllowed(r, "/dashboard")).toBe(true);
    }

    expect(isNavHrefAllowed("inventory_staff", "/inventory")).toBe(true);
    expect(isNavHrefAllowed("inventory_staff", "/invoices")).toBe(false);
    expect(isNavHrefAllowed("inventory_staff", "/reports")).toBe(false);
    expect(isNavHrefAllowed("inventory_staff", "/activity")).toBe(false);

    expect(isNavHrefAllowed("sales_rep", "/invoices")).toBe(true);
    expect(isNavHrefAllowed("sales_rep", "/inventory")).toBe(false);
    expect(isNavHrefAllowed("sales_rep", "/reports")).toBe(false);
    expect(isNavHrefAllowed("sales_rep", "/activity")).toBe(false);
    expect(isNavHrefAllowed("sales_rep", "/settings")).toBe(false);

    expect(isNavHrefAllowed("accountant", "/reports")).toBe(true);
    expect(isNavHrefAllowed("accountant", "/activity")).toBe(true);
    expect(isNavHrefAllowed("accountant", "/invoices")).toBe(true);
    expect(isNavHrefAllowed("accountant", "/settings")).toBe(false);
  });

  it("hashes invitation tokens deterministically with SHA-256", () => {
    const raw = "sample-32-byte-hex-token";
    const h1 = hashInviteToken(raw);
    const h2 = hashInviteToken(raw);
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(raw);
  });
});
