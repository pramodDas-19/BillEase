"use client";

import React from "react";
import Link from "next/link";
import {
  FileText,
  ReceiptText,
  CreditCard,
  Users,
  Boxes,
  Sparkles,
} from "lucide-react";
import { useTenant } from "@/hooks/use-tenant";
import { normalizeRole, ROLE_LABELS, type Role } from "@/lib/rbac";
import {
  DashboardHeader,
  GettingStartedChecklist,
  SummaryCards,
  RevenueChart,
  PaymentAttention,
  RecentQuotationsCard,
  RecentInvoicesCard,
  LowStockWidget,
} from "@/components/dashboard";
import { WelcomeModal } from "@/components/onboarding/welcome-modal";

export function RoleDashboardView() {
  const { currentUser, currentTenant } = useTenant();
  const role: Role = normalizeRole(currentUser?.role) || "owner";
  const firstName = (currentUser?.name || "Team Member").split(" ")[0];

  // 1. SALES REP DASHBOARD (focused on sales pipeline & client follow-ups; hides company revenue & billing upgrades)
  if (role === "sales_rep") {
    return (
      <div className="space-y-6 sm:space-y-8 pb-10">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Welcome, {firstName}
              </h1>
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80">
                {ROLE_LABELS.sales_rep}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              {currentTenant?.businessName} &middot;{" "}
              {currentTenant?.settings?.salesSeeAll
                ? "Viewing all workspace sales records"
                : "Viewing your own quotations, invoices, and payments"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/quotations/new"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 shadow-xs"
            >
              <FileText className="h-3.5 w-3.5" />
              New Quotation
            </Link>
            <Link
              href="/invoices/new"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-xs"
            >
              <ReceiptText className="h-3.5 w-3.5" />
              New Invoice
            </Link>
            <Link
              href="/payments/record"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50"
            >
              <CreditCard className="h-3.5 w-3.5" />
              Record Payment
            </Link>
          </div>
        </div>

        {/* Quick Shortcuts */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <Link href="/quotations" className="clay-card p-4 hover:border-slate-300 transition-colors">
            <FileText className="h-5 w-5 text-indigo-600 mb-2" />
            <div className="text-sm font-bold text-slate-900">Quotations</div>
            <div className="text-[11px] text-slate-500">Create &amp; convert quotes</div>
          </Link>
          <Link href="/invoices" className="clay-card p-4 hover:border-slate-300 transition-colors">
            <ReceiptText className="h-5 w-5 text-emerald-600 mb-2" />
            <div className="text-sm font-bold text-slate-900">Invoices</div>
            <div className="text-[11px] text-slate-500">Issue &amp; share bills</div>
          </Link>
          <Link href="/payments" className="clay-card p-4 hover:border-slate-300 transition-colors">
            <CreditCard className="h-5 w-5 text-sky-600 mb-2" />
            <div className="text-sm font-bold text-slate-900">Payments</div>
            <div className="text-[11px] text-slate-500">Log client receipts</div>
          </Link>
          <Link href="/clients" className="clay-card p-4 hover:border-slate-300 transition-colors">
            <Users className="h-5 w-5 text-amber-600 mb-2" />
            <div className="text-sm font-bold text-slate-900">Clients</div>
            <div className="text-[11px] text-slate-500">Manage your customers</div>
          </Link>
        </div>

        {/* Sales Pipeline & Follow-ups */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <RecentQuotationsCard />
          <RecentInvoicesCard />
        </div>

        <PaymentAttention />
      </div>
    );
  }

  // 2. INVENTORY STAFF DASHBOARD (focused on stock levels & restocking; hides billing & revenue)
  if (role === "inventory_staff") {
    return (
      <div className="space-y-6 sm:space-y-8 pb-10">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Welcome, {firstName}
              </h1>
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80">
                {ROLE_LABELS.inventory_staff}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              {currentTenant?.businessName} &middot; Live stock control, restocking, and audit ledger
            </p>
          </div>

          <Link
            href="/inventory"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 self-start sm:self-auto"
          >
            <Boxes className="h-4 w-4" />
            Open Live Inventory
          </Link>
        </div>

        <LowStockWidget />

        <div className="clay-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Sparkles className="h-4 w-4 text-emerald-600" />
              Quick Stock Tip
            </div>
            <p className="text-xs text-slate-500">
              Stock is deducted automatically whenever Sales Reps issue an invoice, and restored if an invoice is cancelled.
            </p>
          </div>
          <Link
            href="/inventory"
            className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-800 hover:bg-slate-50 shrink-0"
          >
            Adjust Stock / View Ledger
          </Link>
        </div>
      </div>
    );
  }

  // 3. OWNER & ACCOUNTANT DASHBOARD (full financial overview)
  return (
    <div className="space-y-6 sm:space-y-8 pb-10">
      {/* 0. Day-1 Welcome Modal (Owner only) */}
      {role === "owner" && <WelcomeModal />}

      {/* 1. Greeting & Primary Action Bar */}
      <DashboardHeader />

      {/* 1.5 Getting Started 4-Step Checklist (Owner only) */}
      {role === "owner" && <GettingStartedChecklist />}

      {/* 2. Four Primary Financial Summary Cards */}
      <SummaryCards />

      {/* 3. Dominant Analytical Section: Revenue Chart + Payment Attention */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 flex flex-col">
          <RevenueChart />
        </div>
        <div className="lg:col-span-5 flex flex-col">
          <PaymentAttention />
        </div>
      </div>

      {/* 4. Recent Operations: Recent Quotations + Recent Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <RecentQuotationsCard />
        <RecentInvoicesCard />
      </div>

      {/* 5. Live Inventory Low-Stock Alerts */}
      <LowStockWidget />
    </div>
  );
}
