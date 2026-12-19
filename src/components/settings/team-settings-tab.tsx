"use client";

import React, { useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  Users,
  UserPlus,
  Shield,
  Copy,
  Check,
  Trash2,
  Loader2,
  AlertCircle,
  UserCheck,
  UserX,
  Eye,
  Lock,
  MessageCircle,
  Crown,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type Role } from "@/lib/rbac";
import type { TenantInvitation, TenantMember, TenantRole } from "@/types";
import { useTenant } from "@/hooks/use-tenant";

const STAFF_ROLES: Exclude<TenantRole, "owner">[] = [
  "sales_rep",
  "inventory_staff",
  "accountant",
];

export function TeamSettingsTab() {
  const { currentUser, refreshTenantData } = useTenant();
  const isOwner = currentUser?.role === "owner" || currentUser?.role === "super_admin" || currentUser?.role === "admin";

  const [members, setMembers] = useState<TenantMember[]>([]);
  const [invitations, setInvitations] = useState<TenantInvitation[]>([]);
  const [seatLimit, setSeatLimit] = useState(3);
  const [seatsUsed, setSeatsUsed] = useState(1);
  const [salesSeeAll, setSalesSeeAll] = useState(false);
  const [strictInventory, setStrictInventory] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  // Invite modal state
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<TenantRole, "owner">>("sales_rep");
  const [isSendingInvite, setIsSendingInvite] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadTeam = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const res = await fetch("/api/team");
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not load team members");
        return;
      }
      setMembers(data.members || []);
      setInvitations(data.invitations || []);
      setSeatLimit(data.seatLimit || 3);
      setSeatsUsed(data.seatsUsed || 1);
      setSalesSeeAll(Boolean(data.salesSeeAll));
      setStrictInventory(Boolean(data.strictInventory));
    } catch (err: any) {
      setError(err.message || "Failed to load team data");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  const handleCreateInvite = async (e?: React.FormEvent | React.MouseEvent) => {
    if (e) e.preventDefault();
    if (!inviteName.trim()) {
      setInviteError("Please enter the team member's full name.");
      return;
    }
    if (!inviteEmail.trim() || !inviteEmail.includes("@")) {
      setInviteError("Please enter a valid email address.");
      return;
    }
    setIsSendingInvite(true);
    setInviteError("");
    setError("");
    setGeneratedInviteUrl("");
    try {
      const res = await fetch("/api/team/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: inviteName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || "Failed to create invitation";
        setInviteError(msg);
        setError(msg);
        return;
      }
      setGeneratedInviteUrl(data.inviteUrl || "");
      setStatusMsg(`Invitation created for ${inviteEmail}`);
      await loadTeam();
    } catch (err: any) {
      const msg = err.message || "Failed to send invite";
      setInviteError(msg);
      setError(msg);
    } finally {
      setIsSendingInvite(false);
    }
  };

  const handleRevokeInvite = async (id: string) => {
    setUpdatingId(id);
    try {
      const res = await fetch(`/api/team/invites/${id}`, { method: "DELETE" });
      if (res.ok) {
        setStatusMsg("Invitation revoked.");
        await loadTeam();
      }
    } finally {
      setUpdatingId(null);
    }
  };

  const handleMemberUpdate = async (
    memberId: string,
    payload: { role?: Exclude<TenantRole, "owner">; isActive?: boolean }
  ) => {
    setUpdatingId(memberId);
    setError("");
    try {
      const res = await fetch(`/api/team/members/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update team member");
        return;
      }
      setStatusMsg("Team member updated.");
      await loadTeam();
    } finally {
      setUpdatingId(null);
    }
  };

  const handleToggleSetting = async (
    key: "salesSeeAll" | "strictInventory",
    value: boolean
  ) => {
    if (key === "salesSeeAll") setSalesSeeAll(value);
    if (key === "strictInventory") setStrictInventory(value);

    const res = await fetch("/api/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: value }),
    });
    if (res.ok) {
      setStatusMsg("Workspace access policy updated.");
      await refreshTenantData();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Failed to update setting");
      await loadTeam();
    }
  };

  const copyLink = async (url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  const seatPct = Math.min(100, Math.round((seatsUsed / Math.max(1, seatLimit)) * 100));
  const atSeatLimit = seatsUsed >= seatLimit;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mr-2" />
        Loading team members...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Seat Meter */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs">
        <div className="space-y-1.5 flex-1">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-slate-800" />
            <h3 className="text-base font-bold text-slate-900">Team Members &amp; Roles</h3>
            <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
              {seatsUsed} of {seatLimit} seats used
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Invite inventory staff, sales reps, and accountants with strict role-based permissions.
          </p>
          <div className="w-full max-w-md h-2 bg-slate-100 rounded-full overflow-hidden mt-2">
            <div
              className={cn(
                "h-full rounded-full transition-all",
                atSeatLimit ? "bg-amber-500" : "bg-emerald-500"
              )}
              style={{ width: `${seatPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {atSeatLimit && (
            <Link
              href="/pricing"
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 transition-colors"
            >
              Upgrade Seats
            </Link>
          )}
          {isOwner && (
            <button
              type="button"
              disabled={atSeatLimit}
              onClick={() => {
                setInviteName("");
                setInviteEmail("");
                setInviteRole("sales_rep");
                setGeneratedInviteUrl("");
                setInviteError("");
                setError("");
                setIsInviteOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-xs"
            >
              <UserPlus className="h-4 w-4" />
              Invite Member
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMsg && !error && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">
          <Check className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Workspace Access Policies (Owner only) */}
      {isOwner && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <Eye className="h-4 w-4 text-slate-600" />
                Sales Rep Record Visibility
              </div>
              <p className="text-xs text-slate-500">
                {salesSeeAll
                  ? "Sales reps can view all invoices, quotations, and payments in the workspace."
                  : "Sales reps can only view invoices, quotations, and payments they created (Recommended)."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleToggleSetting("salesSeeAll", !salesSeeAll)}
              className={cn(
                "shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors",
                salesSeeAll
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
              )}
            >
              {salesSeeAll ? "All Records" : "Own Only"}
            </button>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <Lock className="h-4 w-4 text-slate-600" />
                Strict Inventory Mode
              </div>
              <p className="text-xs text-slate-500">
                {strictInventory
                  ? "Blocks issuing invoices if tracked product stock is insufficient."
                  : "Allows issuing with a backorder warning when stock reaches 0 or below (Default)."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleToggleSetting("strictInventory", !strictInventory)}
              className={cn(
                "shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors",
                strictInventory
                  ? "bg-rose-600 text-white border-rose-600"
                  : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
              )}
            >
              {strictInventory ? "Strict ON" : "Warn Only"}
            </button>
          </div>
        </div>
      )}

      {/* Active & Inactive Members List */}
      <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
          <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
            Team Members ({members.length})
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {members.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No team members found yet. Run the Phase 0 migration to backfill the workspace owner.
            </div>
          ) : (
            members.map((m) => (
              <div
                key={m.id}
                className={cn(
                  "px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3",
                  !m.isActive && "opacity-60 bg-slate-50/50"
                )}
              >
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-bold shrink-0">
                    {m.displayName?.slice(0, 2).toUpperCase() || "TM"}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{m.displayName}</span>
                      {m.role === "owner" && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                          <Crown className="h-3 w-3" /> Owner
                        </span>
                      )}
                      {!m.isActive && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                          Deactivated
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">{m.email}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {m.role === "owner" || !isOwner ? (
                    <span className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700">
                      {ROLE_LABELS[m.role as Role] || m.role}
                    </span>
                  ) : (
                    <>
                      <select
                        value={m.role}
                        disabled={updatingId === m.id}
                        onChange={(e) =>
                          handleMemberUpdate(m.id, {
                            role: e.target.value as Exclude<TenantRole, "owner">,
                          })
                        }
                        className="text-xs font-semibold px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-800"
                      >
                        {STAFF_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={updatingId === m.id}
                        onClick={() => handleMemberUpdate(m.id, { isActive: !m.isActive })}
                        className={cn(
                          "inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors",
                          m.isActive
                            ? "border-rose-200 text-rose-600 hover:bg-rose-50"
                            : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                        )}
                      >
                        {m.isActive ? (
                          <>
                            <UserX className="h-3.5 w-3.5" /> Deactivate
                          </>
                        ) : (
                          <>
                            <UserCheck className="h-3.5 w-3.5" /> Activate
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Pending Invitations */}
      {isOwner && invitations.length > 0 && (
        <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              Pending Invitations ({invitations.length})
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {invitations.map((inv) => (
              <div
                key={inv.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      {inv.displayName || inv.email}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                      {ROLE_LABELS[inv.role]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {inv.email} &middot; Expires{" "}
                    {new Date(inv.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={updatingId === inv.id}
                  onClick={() => handleRevokeInvite(inv.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-rose-600 border border-rose-200 hover:bg-rose-50 self-start sm:self-auto"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Role Permissions Reference */}
      <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <Shield className="h-4 w-4 text-slate-700" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
            Role Permissions Summary
          </h4>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(["owner", "sales_rep", "inventory_staff", "accountant"] as Role[]).map((r) => (
            <div key={r} className="bg-white rounded-xl p-3 border border-slate-200/70">
              <div className="text-xs font-bold text-slate-900 mb-1">{ROLE_LABELS[r]}</div>
              <p className="text-[11px] text-slate-500 leading-relaxed">{ROLE_DESCRIPTIONS[r]}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Invite Modal (portaled to body so parent card transforms/animations never clip fixed backdrop) */}
      {isInviteOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Invite Team Member</h3>
              <button
                type="button"
                onClick={() => setIsInviteOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {generatedInviteUrl ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
                  Invitation link created! Share this single-use link with <strong>{inviteEmail}</strong> (expires in 72 hours).
                </div>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={generatedInviteUrl}
                    className="flex-1 text-xs px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => copyLink(generatedInviteUrl)}
                    className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1"
                  >
                    {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedUrl ? "Copied" : "Copy"}
                  </button>
                </div>
                <div className="flex items-center justify-between pt-2">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      `You've been invited to join our BillEase workspace as ${ROLE_LABELS[inviteRole]}. Accept your invite here: ${generatedInviteUrl}`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Share via WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => setIsInviteOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {inviteError && (
                  <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{inviteError}</span>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="rahul@company.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Role
                  </label>
                  <select
                    value={inviteRole}
                    onChange={(e) =>
                      setInviteRole(e.target.value as Exclude<TenantRole, "owner">)
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    {STAFF_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    {ROLE_DESCRIPTIONS[inviteRole]}
                  </p>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsInviteOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSendingInvite}
                    onClick={handleCreateInvite}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50"
                  >
                    {isSendingInvite && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Create Invite Link
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
