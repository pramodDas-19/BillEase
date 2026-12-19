import { NextRequest, NextResponse } from "next/server";
import { canUser } from "@/lib/rbac";
import { getSupabaseAdminClient, requirePermission } from "@/lib/server-auth";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission(request, "inventory:view");
    if (!auth.ok) return auth.response;

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const tenantId = auth.session.tenantId;
    const canSeeCosts = canUser(auth.session.role, "costs:view");

    // Try products table first; fallback to services view/table
    let productsRes = await admin
      .from("products")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false });

    if (productsRes.error && productsRes.error.message.includes("does not exist")) {
      productsRes = await admin
        .from("services")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false });
    }

    if (productsRes.error) {
      return NextResponse.json({ error: productsRes.error.message }, { status: 500 });
    }

    const costMap = new Map<string, number>();
    if (canSeeCosts) {
      const { data: costs } = await admin
        .from("product_costs")
        .select("product_id, cost_price")
        .eq("tenant_id", tenantId);

      for (const c of costs || []) {
        costMap.set(c.product_id, Number(c.cost_price) || 0);
      }
    }

    const items = (productsRes.data || []).map((p: any) => ({
      id: p.id,
      tenantId: p.tenant_id,
      name: p.name,
      category: p.category || "General",
      description: p.description || "",
      rate: Number(p.rate ?? 0),
      unit: p.unit || "PCS",
      hsnSac: p.hsn_sac || "",
      gstRate: Number(p.gst_rate ?? 0),
      sku: p.sku || "",
      barcode: p.barcode || "",
      trackInventory: Boolean(p.track_inventory),
      stockQuantity: Number(p.stock_quantity ?? 0),
      lowStockThreshold: Number(p.low_stock_threshold ?? 5),
      locationRack: p.location_rack || "",
      ...(canSeeCosts ? { costPrice: costMap.get(p.id) ?? 0 } : {}),
      isActive: p.is_active ?? true,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    }));

    return NextResponse.json({
      success: true,
      canSeeCosts,
      items,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requirePermission(request, "inventory:manage");
    if (!auth.ok) return auth.response;

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const body = await request.json().catch(() => ({}));
    const productId = String(body.productId || "").trim();
    if (!productId) {
      return NextResponse.json({ error: "productId is required" }, { status: 400 });
    }

    const tenantId = auth.session.tenantId;
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };

    if (body.sku !== undefined) updates.sku = String(body.sku).trim() || null;
    if (body.barcode !== undefined) updates.barcode = String(body.barcode).trim() || null;
    if (typeof body.trackInventory === "boolean") updates.track_inventory = body.trackInventory;
    if (body.lowStockThreshold !== undefined) {
      updates.low_stock_threshold = Math.max(0, Number(body.lowStockThreshold) || 0);
    }
    if (body.locationRack !== undefined) updates.location_rack = String(body.locationRack).trim() || null;
    if (body.unit !== undefined) updates.unit = String(body.unit).trim() || "PCS";

    const { data: updatedProduct, error: prodErr } = await admin
      .from("products")
      .update(updates)
      .eq("id", productId)
      .eq("tenant_id", tenantId)
      .select("id")
      .maybeSingle();

    if (prodErr) {
      return NextResponse.json({ error: prodErr.message }, { status: 500 });
    }
    if (!updatedProduct) {
      return NextResponse.json({ error: "Product not found in workspace" }, { status: 404 });
    }

    if (body.costPrice !== undefined && canUser(auth.session.role, "costs:view")) {
      const costPrice = Math.max(0, Number(body.costPrice) || 0);
      const { error: costErr } = await admin.from("product_costs").upsert(
        [
          {
            product_id: productId,
            tenant_id: tenantId,
            cost_price: costPrice,
            updated_at: new Date().toISOString(),
          },
        ],
        { onConflict: "product_id" }
      );
      if (costErr) {
        return NextResponse.json({ error: costErr.message }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
