export type ServiceCategory = "event" | "printing" | "design" | "custom" | string;

export type StockMovementType =
  | "INVOICE_SALE"
  | "INVOICE_CANCELLED"
  | "CREDIT_NOTE"
  | "MANUAL_IN"
  | "MANUAL_OUT"
  | "OPENING_STOCK"
  | "DAMAGED"
  | "SYNC_ADJUSTMENT";

export interface StockLedgerEntry {
  id: string;
  tenantId: string;
  productId: string;
  productName?: string;
  movementType: StockMovementType;
  quantityChanged: number;
  quantityAfter: number;
  referenceId?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

export interface Supplier {
  id: string;
  tenantId: string;
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
  createdAt: string;
}

export interface ProductOrService {
  id: string;
  tenantId: string; // Multi-tenant isolation
  name: string; // e.g. "Stage Lighting Setup", "350 GSM Visiting Cards"
  category: ServiceCategory;
  description?: string;
  rate?: number;
  unit?: string;
  gstRate?: number;
  hsnSac?: string;
  defaultRate?: number;
  defaultUnit?: string; // "pcs", "sq ft", "event", "hours", "sets"
  defaultTaxRate?: number; // Optional GST %
  hsnSacCode?: string; // Optional HSN/SAC code for GST compliance
  // Live Inventory fields (Phase 2)
  sku?: string;
  barcode?: string;
  trackInventory?: boolean;
  stockQuantity?: number;
  lowStockThreshold?: number;
  locationRack?: string;
  costPrice?: number; // Restricted: only populated for owner, inventory_staff, accountant
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _isPendingSync?: boolean;
  _pendingMessage?: string;
}

export type ServiceItem = ProductOrService;
