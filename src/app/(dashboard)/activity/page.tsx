"use client";

import React, { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  History,
  ReceiptText,
  CreditCard,
  Boxes,
  Users,
  Search,
  Loader2,
  ArrowUpRight,
  ShieldAlert,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTenant } from "@/hooks/use-tenant";
import { canUser, ROLE_LABELS, type Role } from "@/lib/rbac";

type ActivityCategory = "all" | "billing" | "payments" | "inventory" | "clients";

interface ActivityEvent {
  id: string;
  category: Exclude<ActivityCategory, "all">;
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

interface MemberFilterOption {
  userId: string;
  displayName: string;
  role: string;
}

const CATEGORY_CONFIG: Record<
  Exclude<ActivityCategory, "all">,
  { label: string; Icon: React.ElementType; badgeClass: string }
> = {
  billing: {
    label: "Billing",
    Icon: ReceiptText,
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  payments: {
    label: "Payment",
    Icon: CreditCard,
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  inventory: {
    label: "Inventory",
    Icon: Boxes,
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  clients: {
    label: "Client",
    Icon: Users,
    badgeClass: "bg-sky-50 text-sky-700 border-sky-200",
  },
};

export default function ActivityLogPage() {
  const { currentUser } = useTenant();
  const canViewAudit = canUser(currentUser?.role, "audit:view");

  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [members, setMembers] = useState<MemberFilterOption[]>([]);
  const [category, setCategory] = useState<ActivityCategory>("all");
  const [memberId, setMemberId] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  const loadActivity = useCallback(async () => {
    if (!canViewAudit) return;
    setIsLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ category, memberId, limit: "100" });
      const res = await fetch(`/api/activity?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not load activity log");
        return;
      }
      setEvents(data.events || []);
      setMembers(data.members || []);
    } catch (err: any) {
      setError(err.message || "Failed to load activity log");
    } finally {
      setIsLoading(false);
    }
  }, [canViewAudit, category, memberId]);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return events;
    return events.filter(
      (ev) =>
        ev.title.toLowerCase().includes(q) ||
        ev.subtitle.toLowerCase().includes(q) ||
        ev.actorName.toLowerCase().includes(q)
    );
  }, [events, search]);

  if (!canViewAudit) {
    return (
      <div className="clay-card p-10 text-center space-y-3 max-w-lg mx-auto mt-10">
        <ShieldAlert className="h-10 w-10 text-rose-500 mx-auto" />
        <h2 className="text-lg font-extrabold text-slate-900">Owner &amp; Accountant Access Only</h2>
        <p className="text-xs text-slate-500">
          The workspace activity audit log is restricted to workspace owners and accountants.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-20 sm:pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <History className="h-6 w-6 text-slate-800" />
            Activity Audit Log
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Track who created invoices, recorded payments, added clients, or adjusted stock.
          </p>
        </div>

        <button
          type="button"
          onClick={loadActivity}
          disabled={isLoading}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 self-start sm:self-auto"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isLoading && "animate-spin")} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
          {(
            [
              { id: "all", label: "All Activity" },
              { id: "billing", label: "Invoices & Quotes" },
              { id: "payments", label: "Payments" },
              { id: "inventory", label: "Stock Adjustments" },
              { id: "clients", label: "Clients" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-bold transition-colors",
                category === tab.id
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <select
            value={memberId}
            onChange={(e) => setMemberId(e.target.value)}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
          >
            <option value="all">All Team Members</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.displayName} ({ROLE_LABELS[m.role as Role] || m.role})
              </option>
            ))}
          </select>

          <div className="relative min-w-[220px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, product, staff..."
              className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          {error}
        </div>
      )}

      {/* Timeline */}
      <div className="clay-card overflow-hidden">
        {isLoading ? (
          <div className="py-16 flex items-center justify-center text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            Loading audit trail...
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <History className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">No activity recorded yet</p>
            <p className="text-xs text-slate-500">
              Actions by you and your team members will appear here in chronological order.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredEvents.map((ev) => {
              const cfg = CATEGORY_CONFIG[ev.category];
              const Icon = cfg.Icon;
              const roleLabel = ROLE_LABELS[ev.actorRole as Role] || ev.actorRole;

              return (
                <div
                  key={ev.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60 transition-colors"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className={cn(
                        "h-9 w-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5",
                        cfg.badgeClass
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs sm:text-sm font-bold text-slate-900">
                          {ev.title}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {ev.actorName} · {roleLabel}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 truncate">{ev.subtitle}</p>
                      <p className="text-[11px] text-slate-400">
                        {new Date(ev.timestamp).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                    {ev.amountOrQty && (
                      <span className="text-xs font-extrabold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800">
                        {ev.amountOrQty}
                      </span>
                    )}
                    {ev.href && (
                      <Link
                        href={ev.href}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-700 border border-slate-200 hover:bg-slate-100"
                      >
                        View <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
