import { supabase } from "@/lib/supabase/client";

export interface SignUpParams {
  email: string;
  password: string;
  businessName: string;
  ownerName: string;
  phone: string;
}

export interface UserSession {
  id: string;
  email: string;
  businessName?: string;
  ownerName?: string;
  phone?: string;
  tenantId?: string;
}

export class AuthService {
  /**
   * Returns the currently active tenant ID based on logged in user or storage.
   */
  static async getActiveTenantId(): Promise<string> {
    try {
      if (typeof window !== "undefined") {
        const isImp =
          sessionStorage.getItem("billease_is_impersonating") === "true" ||
          localStorage.getItem("billease_is_impersonating") === "true";
        if (isImp) {
          const impTenantId =
            sessionStorage.getItem("billease_active_tenant_id") ||
            localStorage.getItem("billease_active_tenant_id");
          if (impTenantId) return impTenantId;
        }

        const stored = localStorage.getItem("billease_active_tenant_id");
        if (stored) return stored;

        const registered = localStorage.getItem("billease_registered_user");
        if (registered) {
          try {
            const parsed = JSON.parse(registered);
            if (parsed.tenantId) {
              localStorage.setItem("billease_active_tenant_id", parsed.tenantId);
              return parsed.tenantId;
            }
          } catch (e) {}
        }
      }

      // Fast check from local Supabase session cache (0ms)
      const { data: sessionData } = await supabase.auth.getSession();
      const sessionUser = sessionData?.session?.user;
      const sessionTenantId =
        sessionUser?.app_metadata?.tenant_id || sessionUser?.user_metadata?.tenant_id;
      if (sessionTenantId) {
        if (typeof window !== "undefined") {
          localStorage.setItem("billease_active_tenant_id", sessionTenantId);
        }
        return sessionTenantId;
      }

      const authUserPromise = supabase.auth.getUser();
      const res: any = await Promise.race([
        authUserPromise,
        new Promise((resolve) => setTimeout(() => resolve({ data: { user: null } }), 3500)),
      ]);

      const user = res?.data?.user;
      const tId = user?.app_metadata?.tenant_id || user?.user_metadata?.tenant_id;
      if (tId) {
        if (typeof window !== "undefined") {
          localStorage.setItem("billease_active_tenant_id", tId);
        }
        return tId;
      }
    } catch (e) {
      console.warn("Could not determine active tenant ID:", e);
    }

    return "tenant-royal-events";
  }

  /**
   * Sets the active tenant ID explicitly.
   */
  static setActiveTenantId(tenantId: string): void {
    if (typeof window !== "undefined") {
      localStorage.setItem("billease_active_tenant_id", tenantId);
    }
  }

  /**
   * Returns the authenticated Supabase user ID (auth.uid()) if available, for created_by tracking.
   */
  static async getActiveUserId(): Promise<string | null> {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session?.user?.id) {
        return sessionData.session.user.id;
      }
      const { data: userData } = await supabase.auth.getUser();
      return userData?.user?.id || null;
    } catch {
      return null;
    }
  }

  /**
   * Signs in a user using Email & Password.
   */
  static async signIn(email: string, password: string): Promise<{ session: any; user: any }> {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      throw new Error(error.message);
    }

    let tId = data.user?.app_metadata?.tenant_id || data.user?.user_metadata?.tenant_id;

    // Self-healing: if an authenticated user lacks tenant_id in app_metadata, provision it
    if (!tId && data.session?.access_token) {
      try {
        const res = await fetch("/api/auth/provision-tenant", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${data.session.access_token}`,
          },
          body: JSON.stringify({
            businessName: data.user?.user_metadata?.business_name || "My Business",
            ownerName: data.user?.user_metadata?.owner_name || data.user?.email?.split("@")[0] || "Account Owner",
            phone: data.user?.user_metadata?.phone || "",
          }),
        });

        if (res.ok) {
          const json = await res.json();
          if (json.tenantId) {
            tId = json.tenantId;
            try {
              await supabase.auth.refreshSession();
            } catch {}
          }
        }
      } catch (e) {
        console.warn("Self-healing tenant provision warning on sign-in:", e);
      }
    }

    if (tId) {
      this.setActiveTenantId(tId);
    }

    return data;
  }

  /**
   * Registers a new business owner account and provisions tenant server-side.
   */
  static async signUp(params: SignUpParams): Promise<{ user: any; session: any }> {
    // Clear any previous session storage drafts so the new account starts with a 100% clean slate
    if (typeof window !== "undefined") {
      sessionStorage.clear();
      localStorage.removeItem("billease_registered_user");
    }

    // 1. Register auth user without client-side tenant_id in user_metadata
    const { data, error } = await supabase.auth.signUp({
      email: params.email,
      password: params.password,
      options: {
        data: {
          business_name: params.businessName,
          owner_name: params.ownerName,
          phone: params.phone,
        },
      },
    });

    if (error) {
      throw new Error(error.message);
    }

    // 2. Call server-only provision-tenant route (service-role writes app_metadata)
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (data.session?.access_token) {
        headers["Authorization"] = `Bearer ${data.session.access_token}`;
      }

      const res = await fetch("/api/auth/provision-tenant", {
        method: "POST",
        headers,
        body: JSON.stringify({
          businessName: params.businessName,
          ownerName: params.ownerName,
          phone: params.phone,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.tenantId) {
          this.setActiveTenantId(json.tenantId);
          if (typeof window !== "undefined") {
            localStorage.setItem(
              "billease_registered_user",
              JSON.stringify({
                tenantId: json.tenantId,
                businessName: params.businessName,
                ownerName: params.ownerName,
                email: params.email,
                phone: params.phone,
              })
            );
          }
          // Refresh local session so client JWT reflects app_metadata.tenant_id
          try {
            await supabase.auth.refreshSession();
          } catch {}
        }
      }
    } catch (provisionErr) {
      console.warn("Could not auto-provision tenant immediately:", provisionErr);
    }

    return data;
  }

  /**
   * Signs out the current user session.
   */
  static async signOut(): Promise<void> {
    if (typeof window !== "undefined") {
      localStorage.removeItem("billease_active_tenant_id");
      localStorage.removeItem("billease_registered_user");
      localStorage.removeItem("billease_is_impersonating");
      localStorage.removeItem("billease_just_registered");
      sessionStorage.clear();
    }
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error("Sign out error:", error);
    }
  }

  /**
   * Retrieves the currently authenticated user.
   */
  static async getCurrentUser(): Promise<UserSession | null> {
    const { data: { user } } = await supabase.auth.getUser();

    if (user) {
      const tenantId =
        user.app_metadata?.tenant_id ||
        user.user_metadata?.tenant_id ||
        `tenant-${user.id.slice(0, 8)}`;
      this.setActiveTenantId(tenantId);

      return {
        id: user.id,
        email: user.email || "",
        businessName: user.user_metadata?.business_name || "My Business",
        ownerName: user.user_metadata?.owner_name || "Account Owner",
        phone: user.user_metadata?.phone || "",
        tenantId,
      };
    }

    if (typeof window !== "undefined") {
      const registered = localStorage.getItem("billease_registered_user");
      if (registered) {
        try {
          const parsed = JSON.parse(registered);
          return {
            id: parsed.tenantId || "user-local",
            email: parsed.email || "",
            businessName: parsed.businessName || "My Business",
            ownerName: parsed.ownerName || "Account Owner",
            phone: parsed.phone || "",
            tenantId: parsed.tenantId,
          };
        } catch (e) {}
      }
    }

    return null;
  }

  /**
   * Sends a password reset email.
   */
  static async resetPassword(email: string): Promise<void> {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: typeof window !== "undefined" ? `${window.location.origin}/reset-password` : undefined,
    });

    if (error) {
      throw new Error(error.message);
    }
  }

  /**
   * Updates the password for the current session.
   */
  static async updatePassword(password: string): Promise<void> {
    const { error } = await supabase.auth.updateUser({ password });

    if (error) {
      throw new Error(error.message);
    }
  }
}
