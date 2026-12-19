import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient, requirePermission } from "@/lib/server-auth";

export async function GET(request: NextRequest) {
  try {
    // Only owner, inventory_staff, and accountant can inspect cost/ledger history
    const auth = await requirePermission(request, "costs:view");
    if (!auth.ok) return auth.response;

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const productId = request.nextUrl.searchParams.get("productId")?.trim();
    const limit = Math.min(200, Math.max(10, Number(request.nextUrl.searchParams.get("limit")) || 50));

    let query = admin
      .from("stock_ledger")
      .select("*")
      .eq("tenant_id", auth.session.tenantId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (productId) {
      query = query.eq("product_id", productId);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      entries: (data || []).map((row: any) => ({
        id: row.id,
        tenantId: row.tenant_id,
        productId: row.product_id,
        movementType: row.movement_type,
        quantityChanged: Number(row.quantity_changed),
        quantityAfter: Number(row.quantity_after),
        referenceId: row.reference_id,
        notes: row.notes,
        createdBy: row.created_by,
        createdAt: row.created_at,
      })),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
