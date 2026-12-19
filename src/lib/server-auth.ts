// ============================================================================
// BILLEASE SAAS — SERVER AUTH & TENANT RESOLUTION HELPER
// Securely verifies caller session and resolves authenticated tenant_id + role
// ============================================================================

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { canUser, normalizeRole, type Action, type Role } from "./rbac";

export interface AuthenticatedTenantSession {
  userId: string | null;
  email: string | null;
  tenantId: string;
  role: Role | null;
  isActiveMember: boolean;
  isAuthenticated: boolean;
}

export function getSupabaseAdminClient() {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://butxutqhbhscbihunnwr.supabase.co";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return null;
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export async function resolveAuthenticatedTenant(
  request: NextRequest
): Promise<AuthenticatedTenantSession | null> {
  try {
    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL || "https://butxutqhbhscbihunnwr.supabase.co";
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      "sb_publishable_-pV2SiWE3RXBHyN63admfg_z8S0yx9c";

    const admin = getSupabaseAdminClient();

    // 1. Authenticate user from Bearer token OR SSR session cookies
    let user: any = null;
    const authHeader = request.headers.get("authorization") || "";
    if (authHeader.startsWith("Bearer ") && admin) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const { data: tokenUserData, error: tokenError } = await admin.auth.getUser(token);
        if (!tokenError && tokenUserData?.user) {
          user = tokenUserData.user;
        }
      }
    }

    if (!user) {
      const supabaseSsr = createServerClient(supabaseUrl, supabaseAnonKey, {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll() {},
        },
      });

      const {
        data: { user: ssrUser },
      } = await supabaseSsr.auth.getUser();
      user = ssrUser;
    }

    if (user) {
      // 1. Check server-set app_metadata (never read user_metadata for tenant_id)
      let tenantId: string | undefined = user.app_metadata?.tenant_id;
      let resolvedRole: Role | null = null;
      let isActiveMember = true;

      // 2. Always verify live membership & role from tenant_members when admin client is available
      if (admin) {
        const memberQuery = tenantId
          ? admin
              .from("tenant_members")
              .select("tenant_id, role, is_active")
              .eq("user_id", user.id)
              .eq("tenant_id", tenantId)
              .maybeSingle()
          : admin
              .from("tenant_members")
              .select("tenant_id, role, is_active")
              .eq("user_id", user.id)
              .eq("is_active", true)
              .maybeSingle();

        const { data: member } = await memberQuery;
        if (member) {
          tenantId = member.tenant_id;
          resolvedRole = normalizeRole(member.role);
          isActiveMember = member.is_active === true;
        } else if (!tenantId && user.email) {
          // Legacy owner fallback only if tenant_members not yet backfilled
          const { data: tenant } = await admin
            .from("tenants")
            .select("id")
            .eq("email", user.email)
            .maybeSingle();

          if (tenant?.id) {
            tenantId = tenant.id;
            resolvedRole = "owner";
          }
        }
      }

      // 3. Super-admin impersonation header check
      const headerTenant = request.headers.get("x-tenant-id");
      if (headerTenant && user.app_metadata?.role === "admin") {
        tenantId = headerTenant;
        resolvedRole = "owner";
      }

      if (!tenantId) {
        tenantId = `tenant-${user.id.slice(0, 8)}`;
      }

      if (!resolvedRole && isActiveMember) {
        // Fallback if tenant_members table has not been migrated yet
        resolvedRole = normalizeRole(user.app_metadata?.role) || "owner";
      }

      return {
        userId: user.id,
        email: user.email || null,
        tenantId,
        role: isActiveMember ? resolvedRole : null,
        isActiveMember,
        isAuthenticated: true,
      };
    }

    // Unauthenticated request fallback (e.g. demo tenant or local development)
    const demoTenant = request.headers.get("x-tenant-id") || "tenant-royal-events";
    return {
      userId: null,
      email: null,
      tenantId: demoTenant,
      role: "owner",
      isActiveMember: true,
      isAuthenticated: false,
    };
  } catch (err) {
    console.warn("[ServerAuth] Error resolving tenant session:", err);
    return null;
  }
}

/**
 * Enforces authentication, active membership, and RBAC action permission on API routes.
 */
export async function requirePermission(
  request: NextRequest,
  action: Action
): Promise<
  | { ok: true; session: AuthenticatedTenantSession }
  | { ok: false; response: NextResponse }
> {
  const session = await resolveAuthenticatedTenant(request);
  if (!session || !session.isAuthenticated || !session.userId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized. Authentication required." },
        { status: 401 }
      ),
    };
  }

  if (!session.isActiveMember) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Your account has been deactivated by the workspace owner." },
        { status: 403 }
      ),
    };
  }

  if (!canUser(session.role, action)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden. You do not have permission to perform this action." },
        { status: 403 }
      ),
    };
  }

  return { ok: true, session };
}
