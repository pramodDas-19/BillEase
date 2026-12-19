import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient, requirePermission } from "@/lib/server-auth";

export type ActivityCategory = "billing" | "payments" | "inventory" | "clients";

export interface ActivityEvent {
  id: string;
  category: ActivityCategory;
  action: string;
  title: string;
  subtitle: string;
  amountOrQty?: string;
  href?: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  timestamp: string;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission(request, "audit:view");
    if (!auth.ok) return auth.response;

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const tenantId = auth.session.tenantId;
    const categoryFilter = request.nextUrl.searchParams.get("category") || "all";
    const memberFilter = request.nextUrl.searchParams.get("memberId") || "all";
    const limit = Math.min(150, Math.max(20, Number(request.nextUrl.searchParams.get("limit")) || 80));

    // 1. Load team members to resolve created_by -> display_name & role
    const { data: members } = await admin
      .from("tenant_members")
      .select("user_id, display_name, role, email")
      .eq("tenant_id", tenantId);

    const actorMap = new Map<string, { name: string; role: string }>();
    let ownerFallbackName = "Workspace Owner";
    for (const m of members || []) {
      actorMap.set(m.user_id, {
        name: m.display_name || m.email || "Team Member",
        role: m.role,
      });
      if (m.role === "owner") {
        ownerFallbackName = m.display_name || "Workspace Owner";
      }
    }

    const resolveActor = (userId: string | null | undefined) => {
      if (!userId) {
        return { actorId: null, actorName: "System / Legacy", actorRole: "system" };
      }
      const found = actorMap.get(userId);
      if (found) {
        return { actorId: userId, actorName: found.name, actorRole: found.role };
      }
      return { actorId: userId, actorName: "Team Member", actorRole: "staff" };
    };

    // 2. Fetch recent records across billing, payments, clients, and stock_ledger in parallel
    const [invoicesRes, quotationsRes, paymentsRes, clientsRes, ledgerRes, productsRes] =
      await Promise.all([
        admin
          .from("invoices")
          .select("id, invoice_number, client_name, total_amount, currency, status, created_by, created_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(50),
        admin
          .from("quotations")
          .select("id, quotation_number, client_name, total_amount, currency, status, created_by, created_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(40),
        admin
          .from("payments")
          .select("id, payment_number, invoice_number, client_name, amount, currency, payment_method, created_by, created_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(40),
        admin
          .from("clients")
          .select("id, name, company_name, created_by, created_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(30),
        admin
          .from("stock_ledger")
          .select("id, product_id, movement_type, quantity_changed, quantity_after, reference_id, notes, created_by, created_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(60),
        admin
          .from("products")
          .select("id, name, unit")
          .eq("tenant_id", tenantId),
      ]);

    if (invoicesRes.error || quotationsRes.error || paymentsRes.error || clientsRes.error) {
      const firstErr =
        invoicesRes.error || quotationsRes.error || paymentsRes.error || clientsRes.error;
      return NextResponse.json({ error: firstErr?.message || "Failed to load activity" }, { status: 500 });
    }

    const productMap = new Map<string, { name: string; unit: string }>();
    for (const p of productsRes.data || []) {
      productMap.set(p.id, { name: p.name, unit: p.unit || "PCS" });
    }

    const events: ActivityEvent[] = [];

    for (const inv of invoicesRes.data || []) {
      const actor = resolveActor(inv.created_by);
      events.push({
        id: `inv-${inv.id}`,
        category: "billing",
        action: "INVOICE_CREATED",
        title: `Created Invoice #${inv.invoice_number}`,
        subtitle: `Client: ${inv.client_name} · Status: ${inv.status}`,
        amountOrQty: `${inv.currency === "USD" ? "$" : "₹"}${Number(inv.total_amount || 0).toLocaleString("en-IN")}`,
        href: `/invoices/${inv.id}`,
        ...actor,
        timestamp: inv.created_at,
      });
    }

    for (const qt of quotationsRes.data || []) {
      const actor = resolveActor(qt.created_by);
      events.push({
        id: `qt-${qt.id}`,
        category: "billing",
        action: "QUOTATION_CREATED",
        title: `Created Quotation #${qt.quotation_number}`,
        subtitle: `Client: ${qt.client_name} · Status: ${qt.status}`,
        amountOrQty: `${qt.currency === "USD" ? "$" : "₹"}${Number(qt.total_amount || 0).toLocaleString("en-IN")}`,
        href: `/quotations/${qt.id}`,
        ...actor,
        timestamp: qt.created_at,
      });
    }

    for (const pay of paymentsRes.data || []) {
      const actor = resolveActor(pay.created_by);
      events.push({
        id: `pay-${pay.id}`,
        category: "payments",
        action: "PAYMENT_RECORDED",
        title: `Recorded Payment #${pay.payment_number}`,
        subtitle: `${pay.client_name}${pay.invoice_number ? ` · Inv #${pay.invoice_number}` : ""} (${(pay.payment_method || "upi").toUpperCase()})`,
        amountOrQty: `+${pay.currency === "USD" ? "$" : "₹"}${Number(pay.amount || 0).toLocaleString("en-IN")}`,
        href: `/payments`,
        ...actor,
        timestamp: pay.created_at,
      });
    }

    for (const cl of clientsRes.data || []) {
      const actor = resolveActor(cl.created_by);
      events.push({
        id: `cl-${cl.id}`,
        category: "clients",
        action: "CLIENT_ADDED",
        title: `Added Client: ${cl.name}`,
        subtitle: cl.company_name ? `Company: ${cl.company_name}` : "New client profile",
        href: `/clients/${cl.id}`,
        ...actor,
        timestamp: cl.created_at,
      });
    }

    for (const st of ledgerRes.data || []) {
      const actor = resolveActor(st.created_by);
      const prod = productMap.get(st.product_id);
      const qty = Number(st.quantity_changed || 0);
      const sign = qty >= 0 ? `+${qty}` : `${qty}`;
      const label = String(st.movement_type || "STOCK").replace(/_/g, " ");
      events.push({
        id: `stk-${st.id}`,
        category: "inventory",
        action: st.movement_type,
        title: `Stock ${label}: ${prod?.name || st.product_id}`,
        subtitle: `${st.notes ? `${st.notes} · ` : ""}New balance: ${st.quantity_after} ${prod?.unit || "PCS"}`,
        amountOrQty: `${sign} ${prod?.unit || "PCS"}`,
        href: `/inventory`,
        ...actor,
        timestamp: st.created_at,
      });
    }

    // Sort newest first & apply filters
    events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const filtered = events
      .filter((ev) => categoryFilter === "all" || ev.category === categoryFilter)
      .filter((ev) => memberFilter === "all" || ev.actorId === memberFilter)
      .slice(0, limit);

    return NextResponse.json({
      success: true,
      events: filtered,
      members: (members || []).map((m) => ({
        userId: m.user_id,
        displayName: m.display_name,
        role: m.role,
      })),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
