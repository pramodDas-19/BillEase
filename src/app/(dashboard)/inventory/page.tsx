"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  Boxes,
  Search,
  AlertTriangle,
  ArrowUpCircle,
  ArrowDownCircle,
  History,
  Settings2,
  Loader2,
  PackageX,
  CheckCircle2,
  MessageCircle,
  X,
  Sparkles,
} from "lucide-react";
import { cn, formatCurrency } from "@/lib/utils";
import { useTenant } from "@/hooks/use-tenant";
import { canUser, hasLiveInventoryPlan } from "@/lib/rbac";
import type { ServiceItem, StockLedgerEntry, StockMovementType } from "@/types";

type StockFilter = "all" | "in_stock" | "low_stock" | "out_of_stock";

export default function InventoryPage() {
  const { currentTenant, currentUser } = useTenant();
  const role = currentUser?.role;
  const canManage = canUser(role, "inventory:manage");
  const canAdjust = canUser(role, "stock:adjust");
  const canSeeCosts = canUser(role, "costs:view");
  const hasInventoryPlan = hasLiveInventoryPlan(
    currentTenant?.subscription?.plan,
    currentTenant?.subscription?.status
  );

  const [items, setItems] = useState<ServiceItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StockFilter>("all");

  // Stock Movement Modal
  const [movementProduct, setMovementProduct] = useState<ServiceItem | null>(null);
  const [movementType, setMovementType] = useState<StockMovementType>("MANUAL_IN");
  const [movementQty, setMovementQty] = useState("1");
  const [movementNotes, setMovementNotes] = useState("");
  const [isSubmittingMovement, setIsSubmittingMovement] = useState(false);

  // Edit Inventory Settings Modal
  const [editProduct, setEditProduct] = useState<ServiceItem | null>(null);
  const [editSku, setEditSku] = useState("");
  const [editBarcode, setEditBarcode] = useState("");
  const [editUnit, setEditUnit] = useState("PCS");
  const [editTrack, setEditTrack] = useState(true);
  const [editThreshold, setEditThreshold] = useState("5");
  const [editRack, setEditRack] = useState("");
  const [editCost, setEditCost] = useState("0");
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Ledger Modal
  const [ledgerProduct, setLedgerProduct] = useState<ServiceItem | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<StockLedgerEntry[]>([]);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);

  const loadInventory = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const res = await fetch("/api/inventory");
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not load inventory");
        return;
      }
      setItems(data.items || []);
    } catch (err: any) {
      setError(err.message || "Failed to load inventory");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  const trackedItems = useMemo(() => items.filter((i) => i.trackInventory), [items]);

  const stats = useMemo(() => {
    const low = trackedItems.filter(
      (i) => (i.stockQuantity ?? 0) > 0 && (i.stockQuantity ?? 0) <= (i.lowStockThreshold ?? 5)
    ).length;
    const out = trackedItems.filter((i) => (i.stockQuantity ?? 0) <= 0).length;
    const totalValue = trackedItems.reduce(
      (sum, i) => sum + Math.max(0, i.stockQuantity ?? 0) * (i.costPrice ?? i.rate ?? 0),
      0
    );
    return { tracked: trackedItems.length, low, out, totalValue };
  }, [trackedItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (q) {
        const match =
          item.name.toLowerCase().includes(q) ||
          (item.sku || "").toLowerCase().includes(q) ||
          (item.barcode || "").toLowerCase().includes(q);
        if (!match) return false;
      }
      const qty = item.stockQuantity ?? 0;
      const threshold = item.lowStockThreshold ?? 5;
      if (filter === "in_stock") return item.trackInventory && qty > threshold;
      if (filter === "low_stock") return item.trackInventory && qty > 0 && qty <= threshold;
      if (filter === "out_of_stock") return item.trackInventory && qty <= 0;
      return true;
    });
  }, [items, search, filter]);

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movementProduct) return;
    setIsSubmittingMovement(true);
    setError("");
    try {
      const res = await fetch("/api/inventory/movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: movementProduct.id,
          movementType,
          quantity: Number(movementQty),
          notes: movementNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not record stock movement");
        return;
      }
      setStatusMsg(`Updated stock for ${movementProduct.name} to ${data.stockQuantity} ${movementProduct.unit || "PCS"}`);
      setMovementProduct(null);
      await loadInventory();
    } finally {
      setIsSubmittingMovement(false);
    }
  };

  const openEditModal = (item: ServiceItem) => {
    setEditProduct(item);
    setEditSku(item.sku || "");
    setEditBarcode(item.barcode || "");
    setEditUnit(item.unit || "PCS");
    setEditTrack(Boolean(item.trackInventory));
    setEditThreshold(String(item.lowStockThreshold ?? 5));
    setEditRack(item.locationRack || "");
    setEditCost(String(item.costPrice ?? 0));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProduct) return;
    setIsSavingEdit(true);
    setError("");
    try {
      const res = await fetch("/api/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: editProduct.id,
          sku: editSku,
          barcode: editBarcode,
          unit: editUnit,
          trackInventory: editTrack,
          lowStockThreshold: Number(editThreshold),
          locationRack: editRack,
          ...(canSeeCosts ? { costPrice: Number(editCost) } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not update inventory settings");
        return;
      }
      setStatusMsg(`Saved inventory settings for ${editProduct.name}`);
      setEditProduct(null);
      await loadInventory();
    } finally {
      setIsSavingEdit(false);
    }
  };

  const openLedger = async (item: ServiceItem) => {
    setLedgerProduct(item);
    setIsLoadingLedger(true);
    setLedgerEntries([]);
    try {
      const res = await fetch(`/api/inventory/ledger?productId=${encodeURIComponent(item.id)}`);
      const data = await res.json();
      if (res.ok) {
        setLedgerEntries(data.entries || []);
      }
    } finally {
      setIsLoadingLedger(false);
    }
  };

  return (
    <div className="space-y-6 pb-20 sm:pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <Boxes className="h-6 w-6 text-emerald-600" />
            Live Inventory
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Real-time stock levels, low-stock alerts, cost margins, and immutable audit ledger.
          </p>
        </div>
        <Link
          href="/services"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 self-start sm:self-auto"
        >
          Manage Catalog Items
        </Link>
      </div>

      {!hasInventoryPlan && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900">
            <Sparkles className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              <strong>Ultra Pro Feature:</strong> Full Live Inventory &amp; 10 team seats are included in the Ultra Pro plan (₹1,899/mo).
            </span>
          </div>
          <Link
            href="/pricing"
            className="px-3.5 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 self-start sm:self-auto"
          >
            Upgrade to Ultra Pro
          </Link>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="clay-card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Tracked SKUs
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{stats.tracked}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">of {items.length} total items</div>
        </div>
        <div className="clay-card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-600">
            Low Stock
          </div>
          <div className="text-2xl font-extrabold text-amber-600 mt-1">{stats.low}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">At or below threshold</div>
        </div>
        <div className="clay-card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-rose-600">
            Out of Stock
          </div>
          <div className="text-2xl font-extrabold text-rose-600 mt-1">{stats.out}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Needs immediate restock</div>
        </div>
        {canSeeCosts && (
          <div className="clay-card p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Stock Valuation
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">
              {formatCurrency(stats.totalValue, currentTenant?.settings?.defaultCurrency || "INR")}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Based on cost price</div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          {error}
        </div>
      )}
      {statusMsg && !error && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {statusMsg}
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by product name, SKU, or barcode..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/10"
          />
        </div>

        <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
          {(
            [
              { id: "all", label: "All" },
              { id: "in_stock", label: "In Stock" },
              { id: "low_stock", label: "Low Stock" },
              { id: "out_of_stock", label: "Out of Stock" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-bold transition-colors",
                filter === tab.id
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="clay-card overflow-hidden">
        {isLoading ? (
          <div className="py-16 flex items-center justify-center text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            Loading inventory...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <PackageX className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">No items match this filter</p>
            <p className="text-xs text-slate-500">
              Enable stock tracking on products or adjust your search query.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Product / Service</th>
                  <th className="py-3 px-4">SKU / Rack</th>
                  <th className="py-3 px-4 text-right">Selling Price</th>
                  {canSeeCosts && <th className="py-3 px-4 text-right">Cost Price</th>}
                  <th className="py-3 px-4 text-right">Stock Level</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                {filteredItems.map((item) => {
                  const qty = item.stockQuantity ?? 0;
                  const threshold = item.lowStockThreshold ?? 5;
                  const isOut = item.trackInventory && qty <= 0;
                  const isLow = item.trackInventory && qty > 0 && qty <= threshold;

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{item.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {item.category}
                          {!item.trackInventory && " · Service / Untracked"}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        <div>{item.sku || "—"}</div>
                        {item.locationRack && (
                          <div className="text-[11px] text-slate-400">Rack: {item.locationRack}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-semibold text-slate-900">
                        {formatCurrency(item.rate || 0, currentTenant?.settings?.defaultCurrency || "INR")}
                      </td>
                      {canSeeCosts && (
                        <td className="py-3.5 px-4 text-right font-medium text-slate-600">
                          {formatCurrency(item.costPrice || 0, currentTenant?.settings?.defaultCurrency || "INR")}
                        </td>
                      )}
                      <td className="py-3.5 px-4 text-right">
                        {!item.trackInventory ? (
                          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-500">
                            Not tracked
                          </span>
                        ) : (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 text-xs font-extrabold px-2.5 py-1 rounded-full",
                              isOut
                                ? "bg-rose-100 text-rose-700"
                                : isLow
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-800"
                            )}
                          >
                            {(isOut || isLow) && <AlertTriangle className="h-3 w-3" />}
                            {qty} {item.unit || "PCS"}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          {canAdjust && (
                            <button
                              type="button"
                              onClick={() => {
                                setMovementProduct(item);
                                setMovementType(item.trackInventory ? "MANUAL_IN" : "OPENING_STOCK");
                                setMovementQty("10");
                                setMovementNotes("");
                              }}
                              title="Stock In / Out"
                              className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-900 text-white hover:bg-slate-800"
                            >
                              Adjust
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="Edit Inventory Settings"
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
                            >
                              <Settings2 className="h-4 w-4" />
                            </button>
                          )}
                          {canSeeCosts && item.trackInventory && (
                            <button
                              type="button"
                              onClick={() => openLedger(item)}
                              title="View Stock Ledger"
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
                            >
                              <History className="h-4 w-4" />
                            </button>
                          )}
                          {(isOut || isLow) && (
                            <a
                              href={`https://wa.me/?text=${encodeURIComponent(
                                `Reorder Request from ${currentTenant?.businessName || "BillEase"}: Please send stock for ${item.name}${item.sku ? ` (SKU: ${item.sku})` : ""}. Current stock: ${qty} ${item.unit || "PCS"}.`
                              )}`}
                              target="_blank"
                              rel="noreferrer"
                              title="Reorder via WhatsApp"
                              className="p-1.5 rounded-lg text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                            >
                              <MessageCircle className="h-4 w-4" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Stock Movement Modal */}
      {movementProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Adjust Stock: {movementProduct.name}
              </h3>
              <button
                type="button"
                onClick={() => setMovementProduct(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRecordMovement} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Movement Type
                </label>
                <select
                  value={movementType}
                  onChange={(e) => setMovementType(e.target.value as StockMovementType)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-white"
                >
                  <option value="MANUAL_IN">Stock In (+)</option>
                  <option value="OPENING_STOCK">Opening Stock (+)</option>
                  <option value="MANUAL_OUT">Stock Out (-)</option>
                  <option value="DAMAGED">Damaged / Spoilage (-)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Quantity ({movementProduct.unit || "PCS"})
                </label>
                <input
                  type="number"
                  step="0.001"
                  required
                  value={movementQty}
                  onChange={(e) => setMovementQty(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={movementNotes}
                  onChange={(e) => setMovementNotes(e.target.value)}
                  placeholder="e.g. Purchase batch #24 or shelf damage"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMovementProduct(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingMovement}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50"
                >
                  {isSubmittingMovement && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Stock Movement
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Inventory Settings Modal */}
      {editProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Inventory Settings: {editProduct.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditProduct(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer">
                <span className="text-xs font-bold text-slate-800">Track Live Stock Quantity</span>
                <input
                  type="checkbox"
                  checked={editTrack}
                  onChange={(e) => setEditTrack(e.target.checked)}
                  className="h-4 w-4 accent-slate-900"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">SKU</label>
                  <input
                    type="text"
                    value={editSku}
                    onChange={(e) => setEditSku(e.target.value)}
                    placeholder="SKU-001"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Barcode</label>
                  <input
                    type="text"
                    value={editBarcode}
                    onChange={(e) => setEditBarcode(e.target.value)}
                    placeholder="890123456"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Unit</label>
                  <input
                    type="text"
                    value={editUnit}
                    onChange={(e) => setEditUnit(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Low Alert</label>
                  <input
                    type="number"
                    step="0.001"
                    value={editThreshold}
                    onChange={(e) => setEditThreshold(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Rack / Bin</label>
                  <input
                    type="text"
                    value={editRack}
                    onChange={(e) => setEditRack(e.target.value)}
                    placeholder="A-12"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
              {canSeeCosts && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Wholesale Cost Price (Hidden from Sales Reps)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={editCost}
                    onChange={(e) => setEditCost(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditProduct(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50"
                >
                  {isSavingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Settings
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Ledger History Modal */}
      {ledgerProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Stock Ledger: {ledgerProduct.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Immutable audit log of all stock movements
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLedgerProduct(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {isLoadingLedger ? (
                <div className="py-10 flex items-center justify-center text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Loading ledger...
                </div>
              ) : ledgerEntries.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No stock movements recorded yet.
                </div>
              ) : (
                ledgerEntries.map((entry) => {
                  const isPositive = entry.quantityChanged >= 0;
                  return (
                    <div key={entry.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        {isPositive ? (
                          <ArrowUpCircle className="h-4 w-4 text-emerald-600 shrink-0" />
                        ) : (
                          <ArrowDownCircle className="h-4 w-4 text-rose-600 shrink-0" />
                        )}
                        <div>
                          <div className="text-xs font-bold text-slate-900">
                            {entry.movementType.replace(/_/g, " ")}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {entry.notes || (entry.referenceId ? `Ref: ${entry.referenceId}` : "Manual adjustment")}
                            {" · "}
                            {new Date(entry.createdAt).toLocaleString()}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div
                          className={cn(
                            "text-xs font-extrabold",
                            isPositive ? "text-emerald-700" : "text-rose-700"
                          )}
                        >
                          {isPositive ? `+${entry.quantityChanged}` : entry.quantityChanged}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Bal: {entry.quantityAfter}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
