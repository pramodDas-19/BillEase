// ============================================================================
// BILLEASE SAAS — ROLE-BASED ACCESS CONTROL (RBAC) CORE
// ============================================================================

import type { SubscriptionPlan, SubscriptionStatus } from "@/types";

export type Role = "owner" | "inventory_staff" | "sales_rep" | "accountant";

export type Action =
  | "invoice:view"
  | "invoice:create"
  | "payment:record"
  | "inventory:view"
  | "inventory:manage"
  | "stock:adjust"
  | "costs:view"
  | "reports:gst"
  | "audit:view"
  | "settings:billing"
  | "team:manage";

const PERMISSIONS: Record<Role, Action[]> = {
  owner: [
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
  ],
  inventory_staff: [
    "inventory:view",
    "inventory:manage",
    "stock:adjust",
    "costs:view",
  ],
  sales_rep: [
    "invoice:view",
    "invoice:create",
    "payment:record",
    "inventory:view",
  ],
  accountant: [
    "invoice:view",
    "inventory:view",
    "costs:view",
    "reports:gst",
    "audit:view",
  ],
};

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  inventory_staff: "Inventory Staff",
  sales_rep: "Sales Rep",
  accountant: "Accountant",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Full access to billing, inventory, team management, GST reports, and subscription.",
  inventory_staff: "Manage products, stock in/out, damaged items, and cost prices. No billing or GST access.",
  sales_rep: "Create invoices & quotations, record payments, and view stock levels. Cost prices hidden.",
  accountant: "Read-only billing & inventory access, plus full cost prices, margins, and GST reports.",
};

export const SEAT_LIMITS: Record<string, number> = {
  free: 1,
  trial: 3,
  pro_monthly: 3,
  pro_annual: 3,
  pro_lifetime: 3,
  ultra_pro_monthly: 10,
  ultra_pro_annual: 10,
  enterprise: 25,
};

/**
 * Checks if a given role is permitted to perform an action.
 */
export function canUser(role: Role | string | null | undefined, action: Action): boolean {
  if (!role) return false;
  if (role === "super_admin") return true;
  if (!(role in PERMISSIONS)) return false;
  return PERMISSIONS[role as Role].includes(action);
}

/**
 * Normalizes legacy role values ("admin", "member") to canonical RBAC roles.
 */
export function normalizeRole(role: string | null | undefined): Role | null {
  if (!role) return null;
  if (role === "owner" || role === "inventory_staff" || role === "sales_rep" || role === "accountant") {
    return role;
  }
  if (role === "admin") return "owner";
  if (role === "member") return "sales_rep";
  return null;
}

/**
 * Returns the maximum number of team seats (including the owner) for a subscription plan.
 */
export function getSeatLimitForPlan(plan?: SubscriptionPlan | string | null): number {
  if (!plan) return 3;
  return SEAT_LIMITS[plan] ?? 3;
}

/**
 * Returns whether live inventory features are unlocked for a plan.
 * Active trial, Ultra Pro, and Enterprise have full live inventory access.
 */
export function hasLiveInventoryPlan(
  plan?: SubscriptionPlan | string | null,
  status?: SubscriptionStatus | string | null
): boolean {
  if (status === "trial_expired" || status === "cancelled") return false;
  if (status === "trial_active") return true;
  if (status === "active") {
    return (
      plan === "ultra_pro_monthly" ||
      plan === "ultra_pro_annual" ||
      plan === "enterprise"
    );
  }
  return false;
}

/**
 * Determines whether a sidebar/nav route should be visible/accessible to a given role.
 * Fail-closed: null/unknown roles are denied.
 */
export function isNavHrefAllowed(role: Role | string | null | undefined, href: string): boolean {
  if (!role) return false;
  if (role === "super_admin") return true;
  const normalized = normalizeRole(role);
  if (!normalized) return false;
  if (normalized === "owner") return true;

  if (href.startsWith("/dashboard")) return true;
  if (href.startsWith("/clients")) return canUser(normalized, "invoice:view");
  if (href.startsWith("/quotations")) return canUser(normalized, "invoice:view");
  if (href.startsWith("/invoices")) return canUser(normalized, "invoice:view");
  if (href.startsWith("/payments")) return canUser(normalized, "invoice:view");
  if (href.startsWith("/services")) {
    return canUser(normalized, "inventory:view");
  }
  if (href.startsWith("/inventory")) {
    // Sales reps see live stock inline inside Invoice/Quotation builders; /inventory is for Owner, Inventory Staff & Accountant
    return canUser(normalized, "inventory:manage") || canUser(normalized, "costs:view");
  }
  if (href.startsWith("/reports")) return canUser(normalized, "reports:gst");
  if (href.startsWith("/activity")) return canUser(normalized, "audit:view");
  if (href.startsWith("/settings")) return canUser(normalized, "settings:billing");

  return false;
}
