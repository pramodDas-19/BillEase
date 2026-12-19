"use client";

import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { Tenant, User } from "@/types";
import { supabase } from "@/lib/supabase/client";
import { AuthService } from "@/services/auth.service";

const DEFAULT_TENANT: Tenant = {
  id: "tenant-royal-events",
  businessName: "My Business Studio",
  slug: "my-business",
  businessType: "event_planner",
  ownerName: "Account Owner",
  email: "owner@example.com",
  phone: "+91 98765 43210",
  address: {
    street: "Main Street",
    city: "Mumbai",
    state: "Maharashtra",
    postalCode: "400001",
    country: "India",
  },
  bankDetails: {
    accountName: "Business Account",
    accountNumber: "919876543210",
    bankName: "HDFC Bank",
    ifscCode: "HDFC0001234",
    upiId: "business@hdfcbank",
  },
  settings: {
    defaultCurrency: "INR",
    enableGstByDefault: true,
    defaultTaxRate: 18,
    quotationNumbering: { prefix: "QT-", nextNumber: 1001, digitLength: 4 },
    invoiceNumbering: { prefix: "INV-", nextNumber: 1001, digitLength: 4 },
    defaultQuotationValidityDays: 14,
    defaultInvoiceDueDays: 14,
    defaultTermsAndConditions: "1. 50% advance required to confirm booking.\n2. Balance due within 14 days of invoice.",
    defaultInvoiceNotes: "Thank you for your business!",
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const DEFAULT_USER: User = {
  id: "user-1",
  tenantId: "tenant-royal-events",
  name: "Account Owner",
  email: "owner@example.com",
  role: "none",
  avatarUrl: undefined,
  createdAt: new Date().toISOString(),
};

interface TenantContextType {
  currentTenant: Tenant;
  currentUser: User;
  availableTenants: Tenant[];
  isLoading: boolean;
  switchTenant: (tenantId: string) => Promise<void> | void;
  updateTenantSettings: (newSettings: Partial<Tenant["settings"]>) => Promise<void>;
  updateTenantProfile: (newProfile: Partial<Tenant>) => Promise<void>;
  updateFullTenant: (newProfile: Partial<Tenant>, newSettings?: Partial<Tenant["settings"]>) => Promise<void>;
  refreshTenantData: () => Promise<void>;
}

const TenantContext = createContext<TenantContextType | undefined>(undefined);

export function TenantProvider({ children }: { children: ReactNode }) {
  const [currentTenant, setCurrentTenant] = useState<Tenant>(DEFAULT_TENANT);
  const [currentUser, setCurrentUser] = useState<User>(DEFAULT_USER);
  const [availableTenants, setAvailableTenants] = useState<Tenant[]>([DEFAULT_TENANT]);
  const [isLoading, setIsLoading] = useState(true);

  const loadTenantAndUser = async () => {
    try {
      const isImpersonating =
        typeof window !== "undefined" &&
        (sessionStorage.getItem("billease_is_impersonating") === "true" ||
          localStorage.getItem("billease_is_impersonating") === "true");
      const impersonatedTenantId =
        typeof window !== "undefined"
          ? sessionStorage.getItem("billease_active_tenant_id") ||
            localStorage.getItem("billease_active_tenant_id")
          : null;

      let tenantId = "";
      let registeredInfo: any = null;
      let tenantRow: any = null;
      let authUser: any = null;

      if (isImpersonating && impersonatedTenantId) {
        tenantId = impersonatedTenantId;
        AuthService.setActiveTenantId(tenantId);
        try {
          const res = await fetch(`/api/admin/impersonate?tenantId=${tenantId}`);
          if (res.ok) {
            const json = await res.json();
            if (json.tenant) {
              tenantRow = json.tenant;
            }
          }
        } catch (e) {
          console.warn("Could not fetch impersonated tenant via admin API:", e);
        }
      } else {
        const { data: { user: supabaseUser } } = await supabase.auth.getUser();
        authUser = supabaseUser;

        if (typeof window !== "undefined") {
          const activeStored =
            sessionStorage.getItem("billease_active_tenant_id") ||
            localStorage.getItem("billease_active_tenant_id");
          const regStr = localStorage.getItem("billease_registered_user");
          if (regStr) {
            try {
              registeredInfo = JSON.parse(regStr);
            } catch (e) {}
          }
          if (activeStored) {
            tenantId = activeStored;
          } else if (registeredInfo?.tenantId) {
            tenantId = registeredInfo.tenantId;
          }
        }

        if (authUser) {
          const appMeta = authUser.app_metadata || {};
          const userMeta = authUser.user_metadata || {};
          tenantId =
            tenantId ||
            appMeta.tenant_id ||
            userMeta.tenant_id ||
            registeredInfo?.tenantId ||
            `tenant-${authUser.id.slice(0, 8)}`;
        }

        if (!tenantId) {
          tenantId = "tenant-royal-events";
        }

        AuthService.setActiveTenantId(tenantId);

        // Fetch tenant row from supabase
        const { data: row } = await supabase
          .from("tenants")
          .select("*")
          .eq("id", tenantId)
          .single();
        tenantRow = row;

        // Self-heal: If authenticated user has no tenant record in DB, provision automatically
        if (authUser && !tenantRow) {
          try {
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (token) {
              const res = await fetch("/api/auth/provision-tenant", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  businessName: authUser.user_metadata?.business_name || registeredInfo?.businessName || "My Business Studio",
                  ownerName: authUser.user_metadata?.owner_name || registeredInfo?.ownerName || authUser.email?.split("@")[0] || "Account Owner",
                  phone: authUser.user_metadata?.phone || registeredInfo?.phone || "",
                }),
              });
              if (res.ok) {
                const json = await res.json();
                if (json.tenantId) {
                  tenantId = json.tenantId;
                  AuthService.setActiveTenantId(tenantId);
                  const { data: newRow } = await supabase
                    .from("tenants")
                    .select("*")
                    .eq("id", tenantId)
                    .single();
                  tenantRow = newRow;
                }
              }
            }
          } catch (healErr) {
            console.warn("Self-healing tenant provision in TenantProvider:", healErr);
          }
        }
      }

      const isMatchingReg =
        !isImpersonating &&
        Boolean(registeredInfo?.tenantId && registeredInfo.tenantId === tenantId);

      const businessName =
        tenantRow?.business_name ||
        (isMatchingReg ? registeredInfo?.businessName : undefined) ||
        (!isImpersonating && authUser?.user_metadata?.business_name) ||
        "My Business Studio";

      const ownerName =
        tenantRow?.owner_name ||
        (isMatchingReg ? (registeredInfo?.ownerName || registeredInfo?.email?.split("@")[0]) : undefined) ||
        (!isImpersonating && authUser?.user_metadata?.owner_name) ||
        (!isImpersonating && authUser?.email?.split("@")[0]) ||
        "Account Owner";

      const phone =
        tenantRow?.phone ||
        (isMatchingReg ? registeredInfo?.phone : undefined) ||
        (!isImpersonating && authUser?.user_metadata?.phone) ||
        "";

      const email =
        tenantRow?.email ||
        (isMatchingReg ? registeredInfo?.email : undefined) ||
        (!isImpersonating && authUser?.email) ||
        "";

      let cachedTenantSettings: any = null;
      let cachedTenantProfile: any = null;
      if (typeof window !== "undefined" && tenantId) {
        try {
          const cs = localStorage.getItem(`billease_tenant_settings_${tenantId}`);
          if (cs) cachedTenantSettings = JSON.parse(cs);
          const cp = localStorage.getItem(`billease_tenant_profile_${tenantId}`);
          if (cp) cachedTenantProfile = JSON.parse(cp);
        } catch {}
      }

      const loadedTenant: Tenant = {
        id: tenantId,
        businessName: cachedTenantProfile?.businessName || businessName,
        slug: (cachedTenantProfile?.businessName || businessName).toLowerCase().replace(/[^a-z0-9]/g, "-"),
        businessType: cachedTenantProfile?.businessType || tenantRow?.business_type || "event_planner",
        ownerName: cachedTenantProfile?.ownerName || ownerName,
        email: cachedTenantProfile?.email || email,
        phone: cachedTenantProfile?.phone || phone,
        gstin: cachedTenantProfile?.gstin || tenantRow?.gstin || "",
        logoUrl: cachedTenantProfile?.logoUrl || tenantRow?.logo_url || tenantRow?.settings?.logoUrl || (isMatchingReg ? registeredInfo?.logoUrl : undefined),
        signatureUrl: cachedTenantProfile?.signatureUrl || tenantRow?.signature_url || tenantRow?.settings?.signatureUrl || (isMatchingReg ? registeredInfo?.signatureUrl : undefined),
        address: cachedTenantProfile?.address || tenantRow?.address || DEFAULT_TENANT.address,
        bankDetails: {
          ...DEFAULT_TENANT.bankDetails,
          ...(isMatchingReg ? (registeredInfo?.bankDetails || {}) : {}),
          ...(tenantRow?.bank_details || {}),
          ...(cachedTenantProfile?.bankDetails || {}),
        },
        settings: {
          ...DEFAULT_TENANT.settings,
          ...(isMatchingReg ? (registeredInfo?.settings || {}) : {}),
          ...(tenantRow?.settings || {}),
          ...(cachedTenantSettings || {}),
          salesSeeAll: tenantRow?.sales_see_all ?? tenantRow?.settings?.salesSeeAll ?? cachedTenantSettings?.salesSeeAll ?? false,
          strictInventory: tenantRow?.strict_inventory ?? tenantRow?.settings?.strictInventory ?? cachedTenantSettings?.strictInventory ?? false,
          logoUrl: cachedTenantProfile?.logoUrl || tenantRow?.logo_url || tenantRow?.settings?.logoUrl || (isMatchingReg ? registeredInfo?.logoUrl : undefined),
          signatureUrl: cachedTenantProfile?.signatureUrl || tenantRow?.signature_url || tenantRow?.settings?.signatureUrl || (isMatchingReg ? registeredInfo?.signatureUrl : undefined),
        },
        subscription: (() => {
          const storedSub = tenantRow?.settings?.subscription;
          if (storedSub) return storedSub;

          const createdMs = tenantRow?.created_at ? new Date(tenantRow.created_at).getTime() : Date.now();
          const trialEndMs = createdMs + 30 * 24 * 60 * 60 * 1000;
          const graceEndMs = trialEndMs + 48 * 60 * 60 * 1000;
          const isPastTrial = Date.now() > trialEndMs;

          return {
            plan: "trial" as const,
            status: isPastTrial ? ("trial_expired" as const) : ("trial_active" as const),
            trialStartDate: tenantRow?.created_at || new Date().toISOString(),
            trialEndDate: new Date(trialEndMs).toISOString(),
            gracePeriodEndsAt: new Date(graceEndMs).toISOString(),
          };
        })(),
        createdAt: tenantRow?.created_at || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const isSuperAdmin =
        !isImpersonating &&
        email.toLowerCase() === "admin@billease.com";

      let resolvedRole: User["role"] = isSuperAdmin
        ? "super_admin"
        : isImpersonating
        ? "owner"
        : "none";
      let resolvedUserName = isSuperAdmin ? "Pramod" : ownerName;
      let resolvedUserEmail = isSuperAdmin ? "admin@billease.com" : email;

      if (!isImpersonating && !isSuperAdmin && authUser?.id && tenantId) {
        try {
          const { data: memberRow } = await supabase
            .from("tenant_members")
            .select("role, display_name, email, is_active")
            .eq("user_id", authUser.id)
            .eq("tenant_id", tenantId)
            .maybeSingle();

          if (memberRow) {
            if (memberRow.is_active === false) {
              resolvedRole = "none";
            } else if (memberRow.role) {
              resolvedRole = memberRow.role as User["role"];
            }
            if (memberRow.display_name) resolvedUserName = memberRow.display_name;
            if (memberRow.email) resolvedUserEmail = memberRow.email;
          } else if (
            tenantRow?.email &&
            authUser.email &&
            tenantRow.email.toLowerCase() === authUser.email.toLowerCase()
          ) {
            // Legacy owner fallback before backfill
            resolvedRole = "owner";
          }
        } catch {
          if (
            tenantRow?.email &&
            authUser.email &&
            tenantRow.email.toLowerCase() === authUser.email.toLowerCase()
          ) {
            resolvedRole = "owner";
          }
        }
      }

      const loadedUser: User = {
        id: isImpersonating ? `user-${tenantId}` : (authUser?.id || registeredInfo?.tenantId || "user-active"),
        tenantId: tenantId,
        name: resolvedUserName,
        email: resolvedUserEmail,
        role: resolvedRole,
        createdAt: tenantRow?.created_at || new Date().toISOString(),
      };

      setCurrentTenant(loadedTenant);
      setCurrentUser(loadedUser);
      setAvailableTenants([loadedTenant]);
    } catch (err) {
      console.warn("Could not load dynamic tenant session:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadTenantAndUser();

    // Listen for Supabase auth state changes (login, logout, signup)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (session?.user) {
        await loadTenantAndUser();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const switchTenant = async (tenantId: string) => {
    AuthService.setActiveTenantId(tenantId);
    if (typeof window !== "undefined") {
      sessionStorage.setItem("billease_active_tenant_id", tenantId);
      localStorage.setItem("billease_active_tenant_id", tenantId);
    }
    setIsLoading(true);
    try {
      await loadTenantAndUser();
    } finally {
      setIsLoading(false);
    }
  };

  const updateTenantSettings = async (newSettings: Partial<Tenant["settings"]>) => {
    const updatedSettings = {
      ...currentTenant.settings,
      ...newSettings,
    };

    setCurrentTenant((prev) => ({
      ...prev,
      settings: updatedSettings,
    }));

    if (typeof window !== "undefined") {
      try {
        // 1. Store namespaced settings for this specific tenant
        localStorage.setItem(
          `billease_tenant_settings_${currentTenant.id}`,
          JSON.stringify(updatedSettings)
        );

        // 2. Synchronize registered user if active
        const regStr = localStorage.getItem("billease_registered_user");
        const existing = regStr ? JSON.parse(regStr) : {};
        if (existing.tenantId === currentTenant.id) {
          localStorage.setItem(
            "billease_registered_user",
            JSON.stringify({
              ...existing,
              tenantId: currentTenant.id,
              settings: updatedSettings,
            })
          );
        }
      } catch (e) {
        console.warn("Failed to persist settings to localStorage:", e);
      }
    }

    try {
      await supabase
        .from("tenants")
        .update({ settings: updatedSettings })
        .eq("id", currentTenant.id);
    } catch (e) {
      console.error("Failed to persist tenant settings:", e);
    }
  };

  const updateTenantProfile = async (newProfile: Partial<Tenant>) => {
    const updated = {
      ...currentTenant,
      ...newProfile,
      address: {
        ...currentTenant.address,
        ...(newProfile.address || {}),
      },
      bankDetails: {
        ...currentTenant.bankDetails,
        ...(newProfile.bankDetails || {}),
      },
      settings: {
        ...currentTenant.settings,
        ...(newProfile.settings || {}),
        logoUrl: newProfile.logoUrl !== undefined ? newProfile.logoUrl : currentTenant.logoUrl,
        signatureUrl: newProfile.signatureUrl !== undefined ? newProfile.signatureUrl : currentTenant.signatureUrl,
      },
    };

    setCurrentTenant(updated);

    if (typeof window !== "undefined") {
      try {
        // 1. Store namespaced profile for this specific tenant
        localStorage.setItem(
          `billease_tenant_profile_${currentTenant.id}`,
          JSON.stringify(updated)
        );

        // 2. Synchronize registered user if active
        const regStr = localStorage.getItem("billease_registered_user");
        const existing = regStr ? JSON.parse(regStr) : {};
        if (existing.tenantId === currentTenant.id) {
          localStorage.setItem(
            "billease_registered_user",
            JSON.stringify({
              ...existing,
              tenantId: currentTenant.id,
              businessName: updated.businessName,
              ownerName: updated.ownerName,
              email: updated.email,
              phone: updated.phone,
              logoUrl: updated.logoUrl,
              signatureUrl: updated.signatureUrl,
              gstin: updated.gstin,
              address: updated.address,
              bankDetails: updated.bankDetails,
              settings: updated.settings,
            })
          );
        }
      } catch (e) {
        console.warn("Failed to persist profile to localStorage:", e);
      }
    }

    try {
      await supabase
        .from("tenants")
        .upsert([
          {
            id: currentTenant.id,
            business_name: updated.businessName,
            owner_name: updated.ownerName,
            phone: updated.phone,
            email: updated.email,
            gstin: updated.gstin || null,
            address: updated.address,
            bank_details: updated.bankDetails,
            settings: updated.settings,
            updated_at: new Date().toISOString(),
          },
        ]);
    } catch (e) {
      console.error("Failed to persist tenant profile:", e);
    }
  };

  const updateFullTenant = async (
    newProfile: Partial<Tenant>,
    newSettings?: Partial<Tenant["settings"]>
  ) => {
    const mergedSettings = {
      ...currentTenant.settings,
      ...(newProfile.settings || {}),
      ...(newSettings || {}),
      logoUrl: newProfile.logoUrl !== undefined ? newProfile.logoUrl : currentTenant.logoUrl,
      signatureUrl: newProfile.signatureUrl !== undefined ? newProfile.signatureUrl : currentTenant.signatureUrl,
    };

    const updated: Tenant = {
      ...currentTenant,
      ...newProfile,
      address: {
        ...currentTenant.address,
        ...(newProfile.address || {}),
      },
      bankDetails: {
        ...currentTenant.bankDetails,
        ...(newProfile.bankDetails || {}),
      },
      settings: mergedSettings,
      logoUrl: newProfile.logoUrl !== undefined ? newProfile.logoUrl : currentTenant.logoUrl,
      signatureUrl: newProfile.signatureUrl !== undefined ? newProfile.signatureUrl : currentTenant.signatureUrl,
    };

    setCurrentTenant(updated);

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(
          `billease_tenant_profile_${updated.id}`,
          JSON.stringify(updated)
        );
        localStorage.setItem(
          `billease_tenant_settings_${updated.id}`,
          JSON.stringify(updated.settings)
        );

        const regStr = localStorage.getItem("billease_registered_user");
        const existing = regStr ? JSON.parse(regStr) : {};
        if (existing.tenantId === updated.id) {
          localStorage.setItem(
            "billease_registered_user",
            JSON.stringify({
              ...existing,
              tenantId: updated.id,
              businessName: updated.businessName,
              ownerName: updated.ownerName,
              email: updated.email,
              phone: updated.phone,
              logoUrl: updated.logoUrl,
              signatureUrl: updated.signatureUrl,
              gstin: updated.gstin,
              address: updated.address,
              bankDetails: updated.bankDetails,
              settings: updated.settings,
            })
          );
        }
      } catch (e) {
        console.warn("Failed to persist updated tenant to localStorage:", e);
      }
    }

    try {
      await supabase
        .from("tenants")
        .upsert([
          {
            id: updated.id,
            business_name: updated.businessName,
            owner_name: updated.ownerName,
            phone: updated.phone,
            email: updated.email,
            gstin: updated.gstin || null,
            address: updated.address,
            bank_details: updated.bankDetails,
            settings: updated.settings,
            updated_at: new Date().toISOString(),
          },
        ]);
    } catch (e) {
      console.error("Failed to persist tenant profile & settings to Supabase:", e);
    }
  };

  return (
    <TenantContext.Provider
      value={{
        currentTenant,
        currentUser,
        availableTenants,
        isLoading,
        switchTenant,
        updateTenantSettings,
        updateTenantProfile,
        updateFullTenant,
        refreshTenantData: loadTenantAndUser,
      }}
    >
      {children}
    </TenantContext.Provider>
  );
}

export function useTenantContext() {
  const context = useContext(TenantContext);
  if (!context) {
    throw new Error("useTenantContext must be used within a TenantProvider");
  }
  return context;
}
