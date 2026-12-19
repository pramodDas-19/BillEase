import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseAdminClient } from "@/lib/server-auth";
import { getSeatLimitForPlan } from "@/lib/rbac";
import { hashInviteToken } from "@/lib/invite-token";

async function getAuthenticatedUser(request: NextRequest, admin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>) {
  const authHeader = request.headers.get("authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const { data } = await admin.auth.getUser(token);
      if (data?.user) return data.user;
    }
  }

  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://butxutqhbhscbihunnwr.supabase.co";
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "sb_publishable_-pV2SiWE3RXBHyN63admfg_z8S0yx9c";

  const supabaseSsr = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll() {},
    },
  });

  const { data } = await supabaseSsr.auth.getUser();
  return data?.user || null;
}

export async function GET(request: NextRequest) {
  try {
    const rawToken = request.nextUrl.searchParams.get("token")?.trim();
    if (!rawToken) {
      return NextResponse.json({ error: "Missing invitation token" }, { status: 400 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const tokenHash = hashInviteToken(rawToken);
    const { data: invite } = await admin
      .from("tenant_invitations")
      .select("id, tenant_id, display_name, email, role, expires_at, accepted_at, revoked_at")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (!invite) {
      return NextResponse.json({ error: "Invitation not found or invalid link." }, { status: 404 });
    }
    if (invite.revoked_at) {
      return NextResponse.json({ error: "This invitation has been revoked by the owner." }, { status: 410 });
    }
    if (invite.accepted_at) {
      return NextResponse.json({ error: "This invitation has already been used." }, { status: 410 });
    }
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ error: "This invitation has expired." }, { status: 410 });
    }

    const { data: tenant } = await admin
      .from("tenants")
      .select("business_name")
      .eq("id", invite.tenant_id)
      .maybeSingle();

    return NextResponse.json({
      success: true,
      invitation: {
        id: invite.id,
        tenantId: invite.tenant_id,
        businessName: tenant?.business_name || "BillEase Workspace",
        displayName: invite.display_name,
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expires_at,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const body = await request.json().catch(() => ({}));
    const rawToken = String(body.token || "").trim();
    const password = typeof body.password === "string" ? body.password : "";
    const mode = body.mode === "signup" ? "signup" : "accept";

    if (!rawToken) {
      return NextResponse.json({ error: "Missing invitation token" }, { status: 400 });
    }

    const tokenHash = hashInviteToken(rawToken);
    const { data: invite } = await admin
      .from("tenant_invitations")
      .select("*")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (!invite) {
      return NextResponse.json({ error: "Invitation not found." }, { status: 404 });
    }
    if (invite.revoked_at) {
      return NextResponse.json({ error: "This invitation has been revoked." }, { status: 410 });
    }
    if (invite.accepted_at) {
      return NextResponse.json({ error: "This invitation has already been accepted." }, { status: 410 });
    }
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ error: "This invitation has expired." }, { status: 410 });
    }

    let user = await getAuthenticatedUser(request, admin);

    // Inline 1-step staff account creation using the verified invite token
    if (!user && mode === "signup") {
      if (password.length < 8) {
        return NextResponse.json(
          { error: "Password must be at least 8 characters." },
          { status: 400 }
        );
      }

      // Do NOT set app_metadata.tenant_id here; only assign tenant_id AFTER seat check & membership insert succeed!
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email: invite.email.toLowerCase(),
        password,
        email_confirm: true,
        user_metadata: {
          owner_name: invite.display_name || invite.email.split("@")[0],
        },
      });

      if (createErr) {
        const msg = createErr.message || "";
        if (msg.toLowerCase().includes("already") || msg.toLowerCase().includes("registered")) {
          return NextResponse.json(
            { error: "An account already exists for this email. Please switch to 'Sign In' above." },
            { status: 409 }
          );
        }
        return NextResponse.json({ error: msg }, { status: 400 });
      }

      user = created.user;
    }

    if (!user || !user.email) {
      return NextResponse.json(
        { error: "Please sign in or create a password to accept this invitation." },
        { status: 401 }
      );
    }

    // Rule: Invitee email must match invitation email
    if (user.email.toLowerCase() !== invite.email.toLowerCase()) {
      return NextResponse.json(
        {
          error: `This invitation was sent to ${invite.email}. You are signed in as ${user.email}. Please sign in with the invited email.`,
        },
        { status: 403 }
      );
    }

    // Rule D2: A user who already belongs to another tenant cannot accept
    const { data: existingMembership } = await admin
      .from("tenant_members")
      .select("id, tenant_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (existingMembership) {
      if (existingMembership.tenant_id === invite.tenant_id) {
        return NextResponse.json({
          success: true,
          tenantId: invite.tenant_id,
          message: "You are already a member of this workspace.",
        });
      }
      return NextResponse.json(
        {
          error: "Your account already belongs to another BillEase workspace. Use a separate email for this team.",
        },
        { status: 409 }
      );
    }

    // Re-check seat limit at acceptance time (guards against concurrent acceptances)
    const [{ data: tenant }, { count: activeCount }] = await Promise.all([
      admin.from("tenants").select("settings").eq("id", invite.tenant_id).maybeSingle(),
      admin
        .from("tenant_members")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", invite.tenant_id)
        .eq("is_active", true),
    ]);

    const seatLimit = getSeatLimitForPlan(tenant?.settings?.subscription?.plan || "trial");
    if ((activeCount || 0) >= seatLimit) {
      return NextResponse.json(
        { error: "This workspace has reached its seat limit. Ask the owner to upgrade their plan." },
        { status: 403 }
      );
    }

    // Atomically mark invite accepted first (single-use guard: .is("accepted_at", null))
    const { data: claimedInvite, error: claimErr } = await admin
      .from("tenant_invitations")
      .update({ accepted_at: new Date().toISOString() })
      .eq("id", invite.id)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .select("id")
      .maybeSingle();

    if (claimErr || !claimedInvite) {
      return NextResponse.json(
        { error: "This invitation was already claimed or revoked." },
        { status: 409 }
      );
    }

    // Create tenant_members row
    const { error: memberErr } = await admin.from("tenant_members").insert([
      {
        tenant_id: invite.tenant_id,
        user_id: user.id,
        role: invite.role,
        display_name: invite.display_name || user.user_metadata?.owner_name || invite.email.split("@")[0],
        email: invite.email.toLowerCase(),
        is_active: true,
        invited_by: invite.invited_by,
      },
    ]);

    if (memberErr) {
      // Rollback accepted_at if member insert fails
      await admin
        .from("tenant_invitations")
        .update({ accepted_at: null })
        .eq("id", invite.id);
      return NextResponse.json({ error: memberErr.message }, { status: 500 });
    }

    // Assign app_metadata.tenant_id (server-only)
    const { error: metaErr } = await admin.auth.admin.updateUserById(user.id, {
      app_metadata: {
        ...user.app_metadata,
        tenant_id: invite.tenant_id,
      },
    });

    if (metaErr) {
      return NextResponse.json({ error: metaErr.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      tenantId: invite.tenant_id,
      role: invite.role,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
