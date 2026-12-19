import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient, requirePermission } from "@/lib/server-auth";
import { getSeatLimitForPlan } from "@/lib/rbac";
import { hashInviteToken } from "@/lib/invite-token";

const ALLOWED_INVITE_ROLES = ["inventory_staff", "sales_rep", "accountant"] as const;

export async function POST(request: NextRequest) {
  try {
    const auth = await requirePermission(request, "team:manage");
    if (!auth.ok) return auth.response;

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const body = await request.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const displayName = String(body.displayName || body.name || "").trim();
    const role = String(body.role || "").trim();

    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "Valid email address is required." }, { status: 400 });
    }
    if (!ALLOWED_INVITE_ROLES.includes(role as any)) {
      return NextResponse.json({ error: "Invalid role selected." }, { status: 400 });
    }

    const tenantId = auth.session.tenantId;

    // 1. Check if email is already a member in this tenant (exact match, no ilike wildcard)
    const { data: existingMember } = await admin
      .from("tenant_members")
      .select("id, is_active")
      .eq("tenant_id", tenantId)
      .eq("email", email)
      .maybeSingle();

    if (existingMember) {
      return NextResponse.json(
        { error: "This email is already a member of your workspace." },
        { status: 409 }
      );
    }

    // 2. Check seat limit: active members + pending unexpired invites < seatLimit
    const [{ data: tenant }, { count: activeMembers }, { count: pendingInvites }] =
      await Promise.all([
        admin.from("tenants").select("settings").eq("id", tenantId).maybeSingle(),
        admin
          .from("tenant_members")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .eq("is_active", true),
        admin
          .from("tenant_invitations")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .is("accepted_at", null)
          .is("revoked_at", null)
          .gt("expires_at", new Date().toISOString()),
      ]);

    const plan = tenant?.settings?.subscription?.plan || "trial";
    const seatLimit = getSeatLimitForPlan(plan);
    const totalSeatsUsed = (activeMembers || 0) + (pendingInvites || 0);

    if (totalSeatsUsed >= seatLimit) {
      return NextResponse.json(
        {
          error: `Seat limit reached (${totalSeatsUsed} of ${seatLimit} seats used). Upgrade to add more team members.`,
          code: "SEAT_LIMIT_REACHED",
        },
        { status: 403 }
      );
    }

    // 3. Generate 32-byte token; store only SHA-256 hash
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashInviteToken(rawToken);
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    const { data: invite, error: insertErr } = await admin
      .from("tenant_invitations")
      .insert([
        {
          tenant_id: tenantId,
          display_name: displayName || email.split("@")[0],
          email,
          role,
          token_hash: tokenHash,
          expires_at: expiresAt,
          invited_by: auth.session.userId,
        },
      ])
      .select("id, tenant_id, display_name, email, role, expires_at, created_at")
      .single();

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    const origin = request.nextUrl.origin;
    const inviteUrl = `${origin}/invite/${rawToken}`;

    return NextResponse.json({
      success: true,
      invitation: {
        id: invite.id,
        tenantId: invite.tenant_id,
        displayName: invite.display_name,
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expires_at,
        createdAt: invite.created_at,
      },
      inviteUrl,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
