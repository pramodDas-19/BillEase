import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient, requirePermission, resolveAuthenticatedTenant } from "@/lib/server-auth";
import { getSeatLimitForPlan } from "@/lib/rbac";

export async function GET(request: NextRequest) {
  try {
    const session = await resolveAuthenticatedTenant(request);
    if (!session || !session.isAuthenticated || !session.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!session.isActiveMember) {
      return NextResponse.json({ error: "Account deactivated" }, { status: 403 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const [{ data: tenant }, { data: members, error: membersErr }, { data: invites }] =
      await Promise.all([
        admin
          .from("tenants")
          .select("id, business_name, settings, sales_see_all, strict_inventory")
          .eq("id", session.tenantId)
          .maybeSingle(),
        admin
          .from("tenant_members")
          .select("id, tenant_id, user_id, role, display_name, email, phone, is_active, invited_by, created_at, updated_at")
          .eq("tenant_id", session.tenantId)
          .order("created_at", { ascending: true }),
        session.role === "owner"
          ? admin
              .from("tenant_invitations")
              .select("id, tenant_id, display_name, email, role, expires_at, accepted_at, revoked_at, invited_by, created_at")
              .eq("tenant_id", session.tenantId)
              .is("accepted_at", null)
              .is("revoked_at", null)
              .gt("expires_at", new Date().toISOString())
              .order("created_at", { ascending: false })
          : Promise.resolve({ data: [] }),
      ]);

    if (membersErr) {
      return NextResponse.json({ error: membersErr.message }, { status: 500 });
    }

    const plan = tenant?.settings?.subscription?.plan || "trial";
    const seatLimit = getSeatLimitForPlan(plan);
    const activeCount = (members || []).filter((m) => m.is_active).length;
    const pendingCount = (invites || []).length;

    const isOwner = session.role === "owner";

    return NextResponse.json({
      success: true,
      members: (members || []).map((m) => ({
        id: m.id,
        tenantId: m.tenant_id,
        userId: m.user_id,
        role: m.role,
        displayName: m.display_name,
        email: isOwner || m.user_id === session.userId ? m.email : "",
        phone: isOwner || m.user_id === session.userId ? m.phone : undefined,
        isActive: m.is_active,
        invitedBy: m.invited_by,
        createdAt: m.created_at,
        updatedAt: m.updated_at,
      })),
      invitations: (invites || []).map((inv) => ({
        id: inv.id,
        tenantId: inv.tenant_id,
        displayName: inv.display_name,
        email: inv.email,
        role: inv.role,
        expiresAt: inv.expires_at,
        acceptedAt: inv.accepted_at,
        revokedAt: inv.revoked_at,
        invitedBy: inv.invited_by,
        createdAt: inv.created_at,
      })),
      seatLimit,
      activeSeats: activeCount,
      pendingSeats: pendingCount,
      seatsUsed: activeCount + pendingCount,
      plan,
      salesSeeAll: tenant?.sales_see_all ?? tenant?.settings?.salesSeeAll ?? false,
      strictInventory: tenant?.strict_inventory ?? tenant?.settings?.strictInventory ?? false,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requirePermission(request, "team:manage");
    if (!auth.ok) return auth.response;

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const body = await request.json().catch(() => ({}));
    const updates: Record<string, any> = {};

    if (typeof body.salesSeeAll === "boolean") {
      updates.sales_see_all = body.salesSeeAll;
    }
    if (typeof body.strictInventory === "boolean") {
      updates.strict_inventory = body.strictInventory;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No valid settings provided" }, { status: 400 });
    }

    const { error } = await admin
      .from("tenants")
      .update(updates)
      .eq("id", auth.session.tenantId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
