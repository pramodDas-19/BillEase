import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient, requirePermission } from "@/lib/server-auth";

const ALLOWED_MANUAL_MOVEMENTS = [
  "MANUAL_IN",
  "MANUAL_OUT",
  "OPENING_STOCK",
  "DAMAGED",
  "SYNC_ADJUSTMENT",
] as const;

export async function POST(request: NextRequest) {
  try {
    const auth = await requirePermission(request, "stock:adjust");
    if (!auth.ok) return auth.response;

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const body = await request.json().catch(() => ({}));
    const productId = String(body.productId || "").trim();
    const movementType = String(body.movementType || "").trim();
    const rawQty = Number(body.quantity);
    const notes = body.notes ? String(body.notes).trim() : null;

    if (!productId) {
      return NextResponse.json({ error: "productId is required" }, { status: 400 });
    }
    if (!ALLOWED_MANUAL_MOVEMENTS.includes(movementType as any)) {
      return NextResponse.json({ error: "Invalid movementType" }, { status: 400 });
    }
    if (!Number.isFinite(rawQty) || rawQty === 0) {
      return NextResponse.json({ error: "Quantity must be a non-zero number" }, { status: 400 });
    }

    // Normalize sign: MANUAL_OUT and DAMAGED are always negative stock deltas
    let signedQty = rawQty;
    if ((movementType === "MANUAL_OUT" || movementType === "DAMAGED") && signedQty > 0) {
      signedQty = -signedQty;
    } else if ((movementType === "MANUAL_IN" || movementType === "OPENING_STOCK") && signedQty < 0) {
      signedQty = Math.abs(signedQty);
    }

    const tenantId = auth.session.tenantId;

    // Primary: Atomic RPC that locks product row, updates stock_quantity, and writes stock_ledger
    const { data: rpcStock, error: rpcErr } = await admin.rpc("record_stock_movement_svc", {
      p_tenant_id: tenantId,
      p_product_id: productId,
      p_type: movementType,
      p_qty: signedQty,
      p_notes: notes,
      p_actor_id: auth.session.userId,
    });

    if (!rpcErr && rpcStock !== null && rpcStock !== undefined) {
      return NextResponse.json({
        success: true,
        stockQuantity: Number(rpcStock),
      });
    }

    if (rpcErr && !rpcErr.message?.includes("Could not find the function") && !rpcErr.message?.includes("does not exist")) {
      const status = rpcErr.message?.includes("not found") ? 404 : 500;
      return NextResponse.json({ error: rpcErr.message }, { status });
    }

    // Fallback if Migration 03 has not been run yet
    const { data: prod, error: prodErr } = await admin
      .from("products")
      .select("id, stock_quantity")
      .eq("id", productId)
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (prodErr || !prod) {
      return NextResponse.json({ error: "Product not found in workspace" }, { status: 404 });
    }

    const currentQty = Number(prod.stock_quantity ?? 0);
    const nextQty = Number((currentQty + signedQty).toFixed(3));

    const { error: updateErr } = await admin
      .from("products")
      .update({
        stock_quantity: nextQty,
        track_inventory: true,
        updated_at: new Date().toISOString(),
      })
      .eq("id", productId)
      .eq("tenant_id", tenantId);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    const { data: ledgerRow, error: ledgerErr } = await admin
      .from("stock_ledger")
      .insert([
        {
          tenant_id: tenantId,
          product_id: productId,
          movement_type: movementType,
          quantity_changed: signedQty,
          quantity_after: nextQty,
          notes,
          created_by: auth.session.userId,
        },
      ])
      .select()
      .single();

    if (ledgerErr) {
      return NextResponse.json({ error: ledgerErr.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      stockQuantity: nextQty,
      ledgerEntry: ledgerRow,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
