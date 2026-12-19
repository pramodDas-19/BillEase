import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient, requirePermission } from "@/lib/server-auth";

export async function DELETE(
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

    const { error } = await admin
      .from("tenant_invitations")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", id)
      .eq("tenant_id", auth.session.tenantId)
      .is("accepted_at", null);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
