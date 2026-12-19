"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert, ArrowLeft } from "lucide-react";
import { useTenant } from "@/hooks/use-tenant";
import { isNavHrefAllowed } from "@/lib/rbac";

export function RouteGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { currentUser, isLoading } = useTenant();

  if (isLoading) {
    return <>{children}</>;
  }

  const allowed = isNavHrefAllowed(currentUser?.role, pathname || "/dashboard");
  if (!allowed) {
    return (
      <div className="clay-card p-8 sm:p-10 text-center space-y-4 max-w-md mx-auto mt-12">
        <div className="h-12 w-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-extrabold text-slate-900">Access Restricted</h2>
        <p className="text-xs text-slate-500 leading-relaxed">
          Your current role does not have permission to view this page. Contact your workspace owner if you need access.
        </p>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Dashboard
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}
