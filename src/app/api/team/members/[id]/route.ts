import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient, requirePermission } from "@/lib/server-auth";
import { getSeatLimitForPlan } from "@/lib/rbac";

const ALLOWED_STAFF_ROLES = ["inventory_staff", "sales_rep", "accountant"] as const;

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission(request, "team:manage");
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const { data: target, error: findErr } = await admin
      .from("tenant_members")
      .select("id, tenant_id, role, is_active")
      .eq("id", id)
      .eq("tenant_id", auth.session.tenantId)
      .maybeSingle();

    if (findErr || !target) {
      return NextResponse.json({ error: "Team member not found" }, { status: 404 });
    }

    if (target.role === "owner") {
      return NextResponse.json(
        { error: "Owner role cannot be modified or deactivated." },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };

    if (body.role !== undefined) {
      if (!ALLOWED_STAFF_ROLES.includes(body.role)) {
        return NextResponse.json({ error: "Invalid role specified" }, { status: 400 });
      }
      updates.role = body.role;
    }

    if (typeof body.isActive === "boolean") {
      // If reactivating, enforce seat limit
      if (body.isActive === true && target.is_active === false) {
        const [{ data: tenant }, { count: activeCount }] = await Promise.all([
          admin.from("tenants").select("settings").eq("id", auth.session.tenantId).maybeSingle(),
          admin
            .from("tenant_members")
            .select("id", { count: "exact", head: true })
            .eq("tenant_id", auth.session.tenantId)
            .eq("is_active", true),
        ]);
        const seatLimit = getSeatLimitForPlan(tenant?.settings?.subscription?.plan || "trial");
        if ((activeCount || 0) >= seatLimit) {
          return NextResponse.json(
            { error: `Seat limit (${seatLimit}) reached. Upgrade your plan to reactivate this member.` },
            { status: 403 }
          );
        }
      }
      updates.is_active = body.isActive;
    }

    const { data: updated, error: updateErr } = await admin
      .from("tenant_members")
      .update(updates)
      .eq("id", id)
      .eq("tenant_id", auth.session.tenantId)
      .select()
      .single();

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, member: updated });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
