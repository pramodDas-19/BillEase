"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type Role } from "@/lib/rbac";
import { CheckCircle2, AlertCircle, Loader2, ShieldCheck, ArrowRight, Lock } from "lucide-react";
import { cn } from "@/lib/utils";

interface InvitePreview {
  id: string;
  tenantId: string;
  businessName: string;
  displayName?: string;
  email: string;
  role: Exclude<Role, "owner">;
  expiresAt: string;
}

export default function AcceptInvitePage() {
  const params = useParams();
  const router = useRouter();
  const token = String(params?.token || "");

  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"signup" | "signin">("signup");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isAccepting, setIsAccepting] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setIsLoading(true);
      try {
        const [invRes, authRes] = await Promise.all([
          fetch(`/api/team/invites/accept?token=${encodeURIComponent(token)}`),
          supabase.auth.getUser(),
        ]);
        const invData = await invRes.json();
        if (!active) return;

        if (!invRes.ok) {
          setError(invData.error || "Invalid or expired invitation link.");
        } else {
          setInvite(invData.invitation);
        }
        setUserEmail(authRes.data?.user?.email || null);
      } catch (err: any) {
        if (active) setError(err.message || "Could not verify invitation.");
      } finally {
        if (active) setIsLoading(false);
      }
    }
    if (token) load();
    return () => {
      active = false;
    };
  }, [token]);

  const finishJoin = (tenantId?: string) => {
    if (tenantId && typeof window !== "undefined") {
      localStorage.setItem("billease_active_tenant_id", tenantId);
    }
    setAccepted(true);
    setTimeout(() => {
      router.push("/dashboard");
    }, 1000);
  };

  const handleAccept = async () => {
    setIsAccepting(true);
    setError("");
    try {
      const res = await fetch("/api/team/invites/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not accept invitation.");
        return;
      }
      await supabase.auth.refreshSession();
      finishJoin(data.tenantId);
    } catch (err: any) {
      setError(err.message || "Failed to accept invitation.");
    } finally {
      setIsAccepting(false);
    }
  };

  const handleInlineAuthAndJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setIsAccepting(true);
    setError("");
    try {
      if (authMode === "signup") {
        // Create account + join workspace in one step
        const res = await fetch("/api/team/invites/accept", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, password, mode: "signup" }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Could not create account.");
          return;
        }
        // Sign the newly created user in on the client
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: invite.email,
          password,
        });
        if (signInErr) {
          setError(signInErr.message);
          return;
        }
        finishJoin(data.tenantId);
      } else {
        // Existing user: sign in first, then accept invite
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: invite.email,
          password,
        });
        if (signInErr) {
          setError(signInErr.message);
          return;
        }
        const res = await fetch("/api/team/invites/accept", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Could not accept invitation.");
          return;
        }
        await supabase.auth.refreshSession();
        finishJoin(data.tenantId);
      }
    } catch (err: any) {
      setError(err.message || "Failed to join workspace.");
    } finally {
      setIsAccepting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200/80 shadow-xl p-7 space-y-6">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-slate-900 text-white flex items-center justify-center">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">Join {invite?.businessName || "Workspace"}</h1>
            <p className="text-xs text-slate-500">BillEase Team Invitation</p>
          </div>
        </div>

        {isLoading ? (
          <div className="py-10 flex items-center justify-center text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            Verifying invitation...
          </div>
        ) : accepted ? (
          <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 space-y-2 text-center">
            <CheckCircle2 className="h-8 w-8 mx-auto text-emerald-600" />
            <div className="text-sm font-bold">Welcome to {invite?.businessName}!</div>
            <p className="text-xs">Taking you to your workspace...</p>
          </div>
        ) : error && !invite ? (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            <Link
              href="/login"
              className="block w-full text-center py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
            >
              Go to Sign In
            </Link>
          </div>
        ) : invite ? (
          <div className="space-y-5">
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500">Invited as</span>
                <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700">
                  {ROLE_LABELS[invite.role]}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {ROLE_DESCRIPTIONS[invite.role]}
              </p>
              <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
                Account email: <strong className="text-slate-800">{invite.email}</strong>
              </div>
            </div>

            {error && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {!userEmail ? (
              <form onSubmit={handleInlineAuthAndJoin} className="space-y-4">
                <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode("signup");
                      setError("");
                    }}
                    className={cn(
                      "py-2 rounded-lg text-xs font-bold transition-colors",
                      authMode === "signup"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    New Account
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode("signin");
                      setError("");
                    }}
                    className={cn(
                      "py-2 rounded-lg text-xs font-bold transition-colors",
                      authMode === "signin"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Already Have Account
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {authMode === "signup" ? "Create a Password to Join" : "Enter Your Password"}
                  </label>
                  <div className="relative">
                    <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isAccepting}
                  className="w-full py-3 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
                >
                  {isAccepting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowRight className="h-4 w-4" />
                  )}
                  {authMode === "signup"
                    ? `Set Password & Join ${invite.businessName}`
                    : `Sign In & Join ${invite.businessName}`}
                </button>
              </form>
            ) : userEmail.toLowerCase() !== invite.email.toLowerCase() ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                  You are currently signed in as <strong>{userEmail}</strong>, but this invite is for <strong>{invite.email}</strong>.
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await supabase.auth.signOut();
                    setUserEmail(null);
                  }}
                  className="w-full py-2.5 rounded-xl border border-slate-300 text-slate-800 text-xs font-bold hover:bg-slate-50"
                >
                  Sign Out &amp; Switch to {invite.email}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isAccepting}
                onClick={handleAccept}
                className="w-full py-3 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {isAccepting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ArrowRight className="h-4 w-4" />
                )}
                Accept Invitation &amp; Join Workspace
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
