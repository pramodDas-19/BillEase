"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, MessageCircle, Boxes } from "lucide-react";
import { CatalogService } from "@/services/service.service";
import { useTenant } from "@/hooks/use-tenant";
import { canUser } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import type { ServiceItem } from "@/types";

export function LowStockWidget() {
  const { currentTenant, currentUser } = useTenant();
  const canViewInventory = canUser(currentUser?.role, "inventory:view");
  const [lowItems, setLowItems] = useState<ServiceItem[]>([]);

  useEffect(() => {
    if (!canViewInventory) return;
    let mounted = true;
    CatalogService.getServices().then((items) => {
      if (!mounted) return;
      const alerts = items
        .filter((i) => i.trackInventory && (i.stockQuantity ?? 0) <= (i.lowStockThreshold ?? 5))
        .sort((a, b) => (a.stockQuantity ?? 0) - (b.stockQuantity ?? 0))
        .slice(0, 5);
      setLowItems(alerts);
    });
    return () => {
      mounted = false;
    };
  }, [canViewInventory]);

  if (!canViewInventory || lowItems.length === 0) {
    return null;
  }

  return (
    <div className="clay-card p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
            <Boxes className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">Low Stock Alerts</h3>
            <p className="text-[11px] text-slate-500">
              Tracked products at or below reorder threshold
            </p>
          </div>
        </div>
        <Link
          href="/inventory"
          className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 hover:text-slate-900"
        >
          Manage <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="divide-y divide-slate-100">
        {lowItems.map((item) => {
          const qty = item.stockQuantity ?? 0;
          const isNegative = qty < 0;
          const isOut = qty <= 0;
          return (
            <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 truncate">{item.name}</div>
                <div className="text-[11px] text-slate-500">
                  {isNegative
                    ? "Oversold after offline sync"
                    : isOut
                    ? "Out of stock"
                    : `Threshold: ${item.lowStockThreshold ?? 5} ${item.unit || "PCS"}`}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full",
                    isOut ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"
                  )}
                >
                  <AlertTriangle className="h-3 w-3" />
                  {qty} {item.unit || "PCS"}
                </span>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `Reorder Request (${currentTenant?.businessName || "BillEase"}): ${item.name}${item.sku ? ` [${item.sku}]` : ""} — current stock: ${qty} ${item.unit || "PCS"}.`
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  title="Reorder via WhatsApp"
                  className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
