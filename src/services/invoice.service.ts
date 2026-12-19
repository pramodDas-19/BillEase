import { supabase } from "@/lib/supabase/client";
import { Invoice, InvoiceLineItem, InvoiceStatus, TaxBreakdown } from "@/types";
import { QuotationService } from "./quotation.service";
import { AuthService } from "./auth.service";
import { getSafeSequentialInvoiceNumber } from "@/lib/numbering-safety";
import { calculateDocumentTotals } from "@/lib/calculation";
import { isNetworkError } from "@/lib/network-detector";
import { enqueueMutation, getPendingMutations } from "@/lib/offline-queue";
import { DataCache } from "@/lib/data-cache";

function parseInvoiceItemRow(item: any): InvoiceLineItem {
  const rawNotes = item.detailed_notes || "";
  const hsnMatch = rawNotes.match(/\[(?:SAC|HSN):\s*([^\]]+)\]/i);
  const hsnSacCode = item.hsn_sac_code || (hsnMatch ? hsnMatch[1] : undefined);

  const discMatch = rawNotes.match(/\[DISC:([a-z]+):([0-9.]+):([0-9.]+)\]/i);
  let discountType: "percentage" | "fixed" | undefined = undefined;
  let discountValue: number | undefined = undefined;
  let discountAmount: number | undefined = undefined;

  if (discMatch) {
    discountType = discMatch[1] as "percentage" | "fixed";
    discountValue = parseFloat(discMatch[2]);
    discountAmount = parseFloat(discMatch[3]);
  }

  const taxMatch = rawNotes.match(/\[TAX:([0-9.]+)\]/i);
  const taxRate = taxMatch ? parseFloat(taxMatch[1]) : (item.tax_rate !== undefined && item.tax_rate !== null ? parseFloat(item.tax_rate) : undefined);

  const cleanNotes = rawNotes
    .replace(/\[(?:SAC|HSN):\s*[^\]]+\]\s*/gi, "")
    .replace(/\[DISC:[^\]]+\]\s*/gi, "")
    .replace(/\[TAX:[^\]]+\]\s*/gi, "")
    .trim() || undefined;

  return {
    id: item.id,
    productId: item.product_id || undefined,
    description: item.description,
    detailedNotes: cleanNotes,
    hsnSacCode,
    quantity: item.quantity ? parseFloat(item.quantity) : undefined,
    unit: item.unit || undefined,
    rate: item.rate ? parseFloat(item.rate) : undefined,
    amount: parseFloat(item.amount || "0"),
    discountType,
    discountValue,
    discountAmount,
    taxRate,
  };
}

function serializeInvoiceItemRow(item: InvoiceLineItem, invoiceId: string, idx: number) {
  let notes = item.detailedNotes || "";
  if (item.hsnSacCode) {
    notes = `[SAC: ${item.hsnSacCode}] ${notes}`.trim();
  }
  if (item.discountValue && item.discountValue > 0) {
    notes = `[DISC:${item.discountType || "percentage"}:${item.discountValue}:${item.discountAmount || 0}] ${notes}`.trim();
  }
  if (item.taxRate !== undefined && item.taxRate !== null) {
    notes = `[TAX:${item.taxRate}] ${notes}`.trim();
  }

  // Ensure every line item has a strictly unique ID in the database
  const uniqueId = `ii-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    id: uniqueId,
    invoice_id: invoiceId,
    ...(item.productId ? { product_id: item.productId } : {}),
    description: item.description,
    detailed_notes: notes || null,
    quantity: item.quantity !== undefined && item.quantity !== null ? item.quantity : null,
    unit: item.unit || null,
    rate: item.rate !== undefined && item.rate !== null ? item.rate : null,
    amount: item.amount,
  };
}

export const InvoiceService = {
  // Fetch all invoices with line items for active tenant from Supabase (deduplicated & cached)
  async getInvoices(): Promise<Invoice[]> {
    const tenantId = await AuthService.getActiveTenantId();
    return DataCache.fetch(`invoices:${tenantId}`, async () => {
      try {
        let data: any[] | null = null;

      const isImpersonating =
        typeof window !== "undefined" &&
        (sessionStorage.getItem("billease_is_impersonating") === "true" ||
          localStorage.getItem("billease_is_impersonating") === "true");

      if (isImpersonating) {
        try {
          const res = await fetch(`/api/admin/impersonate?tenantId=${tenantId}&type=invoices`);
          if (res.ok) {
            const json = await res.json();
            data = json.invoices || [];
          }
        } catch (e) {
          console.warn("Could not fetch impersonated invoices via admin API:", e);
        }
      }

      if (data === null) {
        const queryPromise = supabase
          .from("invoices")
          .select(`
            *,
            invoice_items (*)
          `)
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false });

        const res: any = await Promise.race([
          queryPromise,
          new Promise((resolve) => setTimeout(() => resolve({ data: null, error: { message: "timeout" } }), 2000)),
        ]);
        const queryData = res?.data;
        const error = res?.error;

        if (error && error.message !== "timeout") {
          console.warn("Supabase fetch invoices error:", error.message);
          return [];
        }
        data = queryData || [];
      }

      if (!data) return [];

      const parsed: Invoice[] = data.map((inv) => {
        const isInterState = (inv.notes || "").includes("[IGST]");
        const cleanNotes = (inv.notes || "").replace(/\[IGST\]\s*/g, "").trim() || undefined;
        const isTaxEnabled = inv.is_tax_enabled ?? true;
        const totalTax = parseFloat(inv.total_tax || "0");
        const subtotal = parseFloat(inv.subtotal || "0");
        const discountAmount = parseFloat(inv.discount_amount || "0");
        const net = Math.max(1, subtotal - discountAmount);

        const items = (inv.invoice_items || []).map(parseInvoiceItemRow);

        let taxBreakdown: TaxBreakdown[] | undefined = undefined;
        if (isTaxEnabled) {
          const computed = calculateDocumentTotals({
            items,
            discountType: inv.discount_type,
            discountValue: parseFloat(inv.discount_value || "0"),
            isTaxEnabled,
            gstType: isInterState ? "inter_state" : "intra_state",
          });
          if (computed.taxBreakdown && computed.taxBreakdown.length > 0) {
            taxBreakdown = computed.taxBreakdown;
          } else if (totalTax > 0) {
            const rate = Math.round((totalTax / net) * 100);
            if (isInterState) {
              taxBreakdown = [{ name: `IGST (${rate}%)`, rate, amount: totalTax }];
            } else {
              const halfRate = Math.round((rate / 2) * 100) / 100;
              const cgst = Math.round((totalTax / 2) * 100) / 100;
              taxBreakdown = [
                { name: `CGST (${halfRate}%)`, rate: halfRate, amount: cgst },
                { name: `SGST (${halfRate}%)`, rate: halfRate, amount: Math.round((totalTax - cgst) * 100) / 100 },
              ];
            }
          }
        }

        return {
          id: inv.id,
          publicToken: inv.public_token,
          tenantId: inv.tenant_id,
          invoiceNumber: inv.invoice_number,
          quotationId: inv.quotation_id,
          quotationNumber: inv.quotation_number,
          clientId: inv.client_id,
          clientName: inv.client_name,
          clientEmail: inv.client_email,
          clientPhone: inv.client_phone,
          clientAddress: inv.client_address,
          clientGstin: inv.client_gstin,
          issueDate: inv.issue_date,
          dueDate: inv.due_date,
          status: inv.status,
          currency: inv.currency || "INR",
          items,
          subtotal,
          discountType: inv.discount_type,
          discountValue: parseFloat(inv.discount_value || "0"),
          discountAmount,
          isTaxEnabled,
          gstType: isInterState ? ("inter_state" as const) : ("intra_state" as const),
          taxBreakdown,
          totalTax,
          totalAmount: parseFloat(inv.total_amount || "0"),
          paidAmount: parseFloat(inv.paid_amount || "0"),
          balanceDue: parseFloat(inv.balance_due || "0"),
          termsAndConditions: inv.terms_and_conditions,
          notes: cleanNotes,
          createdAt: inv.created_at,
          updatedAt: inv.updated_at,
        };
      });

      // Merge pending offline invoices from IndexedDB
      if (typeof window !== "undefined") {
        try {
          const pending = await getPendingMutations();
          const pendingInvoices = pending.filter((p) => p.entityType === "invoice");
          for (const p of pendingInvoices) {
            const raw = p.payload?.invoicePayload;
            if (raw && !parsed.some((i) => i.id === p.entityId)) {
              parsed.unshift({
                id: p.entityId,
                tenantId: p.tenantId,
                invoiceNumber: raw.invoice_number || "INV-PENDING",
                clientId: raw.client_id || "",
                clientName: raw.client_name || "Client",
                clientEmail: raw.client_email,
                clientPhone: raw.client_phone,
                clientAddress: raw.client_address,
                clientGstin: raw.client_gstin,
                issueDate: raw.issue_date || new Date().toISOString().split("T")[0],
                dueDate: raw.due_date || new Date().toISOString().split("T")[0],
                status: "due",
                currency: raw.currency || "INR",
                items: [],
                subtotal: parseFloat(raw.subtotal || "0"),
                totalTax: parseFloat(raw.total_tax || "0"),
                totalAmount: parseFloat(raw.total_amount || "0"),
                paidAmount: parseFloat(raw.paid_amount || "0"),
                balanceDue: parseFloat(raw.balance_due || raw.total_amount || "0"),
                isTaxEnabled: true,
                createdAt: p.createdAt,
                updatedAt: p.updatedAt,
                _isPendingSync: true,
                _pendingStatus: p.status,
                _pendingMessage: "Saved locally — will sync when you're back online",
              });
            }
          }
        } catch {}
      }

      return parsed;

    } catch (err) {
      console.error("InvoiceService.getInvoices error:", err);
      // If offline, return any cached pending invoices from IndexedDB
      if (typeof window !== "undefined") {
        try {
          const pending = await getPendingMutations();
          const pendingInvoices = pending.filter((p) => p.entityType === "invoice");
          return pendingInvoices.map((p) => {
            const raw = p.payload?.invoicePayload || {};
            return {
              id: p.entityId,
              tenantId: p.tenantId,
              invoiceNumber: raw.invoice_number || "INV-PENDING",
              clientId: raw.client_id || "",
              clientName: raw.client_name || "Client",
              issueDate: raw.issue_date || new Date().toISOString().split("T")[0],
              dueDate: raw.due_date || new Date().toISOString().split("T")[0],
              status: "due",
              currency: raw.currency || "INR",
              items: [],
              subtotal: parseFloat(raw.subtotal || "0"),
              totalTax: parseFloat(raw.total_tax || "0"),
              totalAmount: parseFloat(raw.total_amount || "0"),
              paidAmount: 0,
              balanceDue: parseFloat(raw.total_amount || "0"),
              isTaxEnabled: true,
              createdAt: p.createdAt,
              updatedAt: p.updatedAt,
              _isPendingSync: true,
              _pendingStatus: p.status,
              _pendingMessage: "Saved locally — will sync when you're back online",
            };
          });
        } catch {}
      }
      return [];
    }
  }, 8000);
},

  // Fetch single invoice by ID
  async getInvoiceById(id: string): Promise<Invoice | null> {
    try {
      const { data, error } = await supabase
        .from("invoices")
        .select(`
          *,
          invoice_items (*)
        `)
        .eq("id", id)
        .single();

      if (error || !data) return null;

      const isInterState = (data.notes || "").includes("[IGST]");
      const cleanNotes = (data.notes || "").replace(/\[IGST\]\s*/g, "").trim() || undefined;
      const isTaxEnabled = data.is_tax_enabled ?? true;
      const totalTax = parseFloat(data.total_tax || "0");
      const subtotal = parseFloat(data.subtotal || "0");
      const discountAmount = parseFloat(data.discount_amount || "0");
      const net = Math.max(1, subtotal - discountAmount);

      const items = (data.invoice_items || []).map(parseInvoiceItemRow);

      let taxBreakdown: TaxBreakdown[] | undefined = undefined;
      if (isTaxEnabled) {
        const computed = calculateDocumentTotals({
          items,
          discountType: data.discount_type,
          discountValue: parseFloat(data.discount_value || "0"),
          isTaxEnabled,
          gstType: isInterState ? "inter_state" : "intra_state",
        });
        if (computed.taxBreakdown && computed.taxBreakdown.length > 0) {
          taxBreakdown = computed.taxBreakdown;
        } else if (totalTax > 0) {
          const rate = Math.round((totalTax / net) * 100);
          if (isInterState) {
            taxBreakdown = [{ name: `IGST (${rate}%)`, rate, amount: totalTax }];
          } else {
            const halfRate = Math.round((rate / 2) * 100) / 100;
            const cgst = Math.round((totalTax / 2) * 100) / 100;
            taxBreakdown = [
              { name: `CGST (${halfRate}%)`, rate: halfRate, amount: cgst },
              { name: `SGST (${halfRate}%)`, rate: halfRate, amount: Math.round((totalTax - cgst) * 100) / 100 },
            ];
          }
        }
      }

      return {
        id: data.id,
        publicToken: data.public_token,
        tenantId: data.tenant_id,
        invoiceNumber: data.invoice_number,
        quotationId: data.quotation_id,
        quotationNumber: data.quotation_number,
        clientId: data.client_id,
        clientName: data.client_name,
        clientEmail: data.client_email,
        clientPhone: data.client_phone,
        clientAddress: data.client_address,
        clientGstin: data.client_gstin,
        issueDate: data.issue_date,
        dueDate: data.due_date,
        status: data.status,
        currency: data.currency || "INR",
        items,
        subtotal,
        discountType: data.discount_type,
        discountValue: parseFloat(data.discount_value || "0"),
        discountAmount,
        isTaxEnabled,
        gstType: isInterState ? ("inter_state" as const) : ("intra_state" as const),
        taxBreakdown,
        totalTax,
        totalAmount: parseFloat(data.total_amount || "0"),
        paidAmount: parseFloat(data.paid_amount || "0"),
        balanceDue: parseFloat(data.balance_due || "0"),
        termsAndConditions: data.terms_and_conditions,
        notes: cleanNotes,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
    } catch (err) {
      return null;
    }
  },

  // Update Invoice Status
  async updateInvoiceStatus(id: string, status: InvoiceStatus): Promise<boolean> {
    try {
      const { error } = await supabase
        .from("invoices")
        .update({
          status,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);

      if (!error) {
        // Decision D5 & D7: Deduct stock on issue (leaving draft), restore on cancellation
        try {
          if (status === "cancelled") {
            await supabase.rpc("reverse_invoice_stock", { p_invoice_id: id });
            DataCache.invalidate("services");
          } else if (status !== "draft") {
            const { error: stockErr } = await supabase.rpc("apply_invoice_stock", { p_invoice_id: id });
            if (stockErr && stockErr.message?.includes("insufficient stock")) {
              throw new Error(stockErr.message);
            }
            DataCache.invalidate("services");
          }
        } catch (stockSyncErr: any) {
          if (stockSyncErr?.message?.includes("insufficient stock")) {
            throw stockSyncErr;
          }
        }

        DataCache.invalidate("invoices");
        DataCache.invalidate(`invoice:${id}`);
      }
      return !error;
    } catch (err) {
      return false;
    }
  },

  // Create a new invoice with line items in Supabase
  async createInvoice(invoice: Partial<Invoice>): Promise<Invoice | null> {
    try {
      const tenantId = await AuthService.getActiveTenantId();

      // Guard against duplicate conversion of the same quotation
      if (invoice.quotationId) {
        const { data: existingConverted } = await supabase
          .from("invoices")
          .select("id, invoice_number")
          .eq("tenant_id", tenantId)
          .eq("quotation_id", invoice.quotationId)
          .maybeSingle();

        if (existingConverted) {
          console.warn(`[InvoiceService] Quotation ${invoice.quotationId} was already converted into Invoice #${existingConverted.invoice_number}`);
          const existing = await InvoiceService.getInvoiceById(existingConverted.id);
          if (existing) return existing;
        }
      }

      const invoiceId = invoice.id || `inv-${Date.now()}`;
      const preferredNumber = invoice.invoiceNumber || `INV-${Date.now().toString().slice(-4)}`;
      const invoiceNumber = await getSafeSequentialInvoiceNumber(tenantId, preferredNumber);


      // Encode inter-state metadata into notes cleanly if IGST selected
      let finalNotes = invoice.notes || null;
      if (invoice.gstType === "inter_state") {
        finalNotes = finalNotes ? `[IGST] ${finalNotes}` : "[IGST]";
      }

      const createdBy =
        typeof AuthService.getActiveUserId === "function"
          ? await AuthService.getActiveUserId()
          : null;

      // 1. Insert master invoice record
      const invoicePayload = {
        id: invoiceId,
        tenant_id: tenantId,
        ...(createdBy ? { created_by: createdBy } : {}),
        invoice_number: invoiceNumber,
        quotation_id: invoice.quotationId || null,
        quotation_number: invoice.quotationNumber || null,
        client_id: invoice.clientId || null,
        client_name: invoice.clientName,
        client_email: invoice.clientEmail || null,
        client_phone: invoice.clientPhone || null,
        client_address: invoice.clientAddress || null,
        client_gstin: invoice.clientGstin || null,
        issue_date: invoice.issueDate || new Date().toISOString().split("T")[0],
        due_date: invoice.dueDate || new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0],
        status: invoice.status || "due",
        currency: invoice.currency || "INR",
        subtotal: invoice.subtotal || 0,
        discount_type: invoice.discountType || null,
        discount_value: invoice.discountValue || 0,
        discount_amount: invoice.discountAmount || 0,
        is_tax_enabled: invoice.isTaxEnabled ?? true,
        total_tax: invoice.totalTax || 0,
        total_amount: invoice.totalAmount || 0,
        paid_amount: invoice.paidAmount || 0,
        balance_due: invoice.balanceDue !== undefined ? invoice.balanceDue : invoice.totalAmount || 0,
        terms_and_conditions: invoice.termsAndConditions || null,
        notes: finalNotes,
      };

      const { error: invError } = await supabase.from("invoices").insert([invoicePayload]);
      if (invError) {
        if (isNetworkError(invError)) {
          console.warn("[InvoiceService] Network offline during invoice insert. Enqueuing to IndexedDB...");
          const itemRows = (invoice.items || []).map((item, idx) => serializeInvoiceItemRow(item, invoiceId, idx));
          await enqueueMutation({
            entityType: "invoice",
            entityId: invoiceId,
            action: "create",
            tenantId,
            payload: { invoicePayload, itemRows },
            displayTitle: `Invoice #${invoiceNumber} for ${invoice.clientName}`,
          });
          return {
            ...invoice,
            id: invoiceId,
            invoiceNumber,
            tenantId,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Invoice;
        }
        console.error("Supabase insert invoice error:", invError);
        return null;
      }

      // 2. Insert line items with HSN/SAC & discount preserved
      if (invoice.items && invoice.items.length > 0) {
        const itemRows = invoice.items.map((item, idx) => serializeInvoiceItemRow(item, invoiceId, idx));

        const { error: itemsError } = await supabase.from("invoice_items").insert(itemRows);
        if (itemsError) {
          console.error("Supabase insert invoice_items error:", itemsError);
        } else if (invoicePayload.status !== "draft") {
          // Decision D5: Deduct stock atomically when invoice is issued (never on paid)
          try {
            const { error: stockErr } = await supabase.rpc("apply_invoice_stock", { p_invoice_id: invoiceId });
            if (stockErr && !stockErr.message?.includes("does not exist")) {
              console.warn("[InvoiceService] apply_invoice_stock:", stockErr.message);
            } else {
              DataCache.invalidate("services");
            }
          } catch {}
        }
      }

      // 3. If converted from a quotation, update quotation status to 'converted'
      if (invoice.quotationId) {
        try {
          await QuotationService.updateQuotationStatus(invoice.quotationId, "converted", invoiceId);
        } catch (quoteErr) {
          console.warn("Failed to mark source quotation as converted:", quoteErr);
        }
      }

      // 4. Dispatch Notification (isolated, non-blocking)
      try {
        const { NotificationService } = await import("./notification.service");
        NotificationService.notifyAction({
          type: "invoice_created",
          title: `Invoice Created (${invoice.currency || "₹"}${invoice.totalAmount || 0})`,
          message: `Invoice #${invoiceNumber} for ${invoice.clientName} generated.`,
          actionUrl: `/invoices/${invoiceId}`,
          clientName: invoice.clientName,
          clientPhone: invoice.clientPhone,
          amount: invoice.totalAmount,
          entityType: "invoice",
          entityId: invoiceId,
        });
      } catch {}
      DataCache.invalidate("invoices");

      // Auto-sync client ledger balances in PostgreSQL
      if (invoice.clientId) {
        try {
          const { ClientService } = await import("./client.service");
          await ClientService.recalculateClientLedger(invoice.clientId);
        } catch (lErr) {
          console.warn("[InvoiceService] Could not auto-sync client ledger:", lErr);
        }
      }
      return {
        ...invoice,
        id: invoiceId,
        invoiceNumber,
        tenantId: tenantId,
      } as Invoice;

    } catch (err: any) {
      if (isNetworkError(err)) {
        console.warn("[InvoiceService] Network exception during invoice creation. Enqueuing to IndexedDB...");
        try {
          const tenantId = await AuthService.getActiveTenantId();
          const invoiceId = invoice.id || `inv-${Date.now()}`;
          const preferredNumber = invoice.invoiceNumber || `INV-${Date.now().toString().slice(-4)}`;
          const invoicePayload = {
            id: invoiceId,
            tenant_id: tenantId,
            invoice_number: preferredNumber,
            client_id: invoice.clientId || null,
            client_name: invoice.clientName || "Client",
            issue_date: invoice.issueDate || new Date().toISOString().split("T")[0],
            due_date: invoice.dueDate || new Date().toISOString().split("T")[0],
            status: invoice.status || "due",
            currency: invoice.currency || "INR",
            subtotal: invoice.subtotal || 0,
            total_tax: invoice.totalTax || 0,
            total_amount: invoice.totalAmount || 0,
            paid_amount: invoice.paidAmount || 0,
            balance_due: invoice.balanceDue !== undefined ? invoice.balanceDue : invoice.totalAmount || 0,
          };
          const itemRows = (invoice.items || []).map((item, idx) => serializeInvoiceItemRow(item, invoiceId, idx));
          await enqueueMutation({
            entityType: "invoice",
            entityId: invoiceId,
            action: "create",
            tenantId,
            payload: { invoicePayload, itemRows },
            displayTitle: `Invoice #${preferredNumber} for ${invoice.clientName}`,
          });
          return {
            ...invoice,
            id: invoiceId,
            invoiceNumber: preferredNumber,
            tenantId,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Invoice;
        } catch (queueErr) {
          console.error("Failed to enqueue offline invoice:", queueErr);
        }
      }
      console.error("InvoiceService.createInvoice error:", err);
      return null;
    }

  },

  // Update an existing invoice in Supabase
  async updateInvoice(id: string, invoice: Partial<Invoice>): Promise<Invoice | null> {
    try {
      const invPayload: any = {
        updated_at: new Date().toISOString(),
      };

      if (invoice.invoiceNumber) invPayload.invoice_number = invoice.invoiceNumber;
      if (invoice.quotationId !== undefined) invPayload.quotation_id = invoice.quotationId || null;
      if (invoice.quotationNumber !== undefined) invPayload.quotation_number = invoice.quotationNumber || null;
      if (invoice.clientId !== undefined) invPayload.client_id = invoice.clientId || null;
      if (invoice.clientName !== undefined) invPayload.client_name = invoice.clientName;
      if (invoice.clientEmail !== undefined) invPayload.client_email = invoice.clientEmail || null;
      if (invoice.clientPhone !== undefined) invPayload.client_phone = invoice.clientPhone || null;
      if (invoice.clientAddress !== undefined) invPayload.client_address = invoice.clientAddress || null;
      if (invoice.clientGstin !== undefined) invPayload.client_gstin = invoice.clientGstin || null;
      if (invoice.issueDate) invPayload.issue_date = invoice.issueDate;
      if (invoice.dueDate) invPayload.due_date = invoice.dueDate;
      if (invoice.status) invPayload.status = invoice.status;
      if (invoice.currency) invPayload.currency = invoice.currency;
      if (invoice.subtotal !== undefined) invPayload.subtotal = invoice.subtotal;
      if (invoice.discountType !== undefined) invPayload.discount_type = invoice.discountType || null;
      if (invoice.discountValue !== undefined) invPayload.discount_value = invoice.discountValue;
      if (invoice.discountAmount !== undefined) invPayload.discount_amount = invoice.discountAmount;
      if (invoice.isTaxEnabled !== undefined) invPayload.is_tax_enabled = invoice.isTaxEnabled;
      if (invoice.totalTax !== undefined) invPayload.total_tax = invoice.totalTax;
      if (invoice.totalAmount !== undefined) invPayload.total_amount = invoice.totalAmount;
      if (invoice.paidAmount !== undefined) invPayload.paid_amount = invoice.paidAmount;
      if (invoice.balanceDue !== undefined) invPayload.balance_due = invoice.balanceDue;
      if (invoice.termsAndConditions !== undefined) invPayload.terms_and_conditions = invoice.termsAndConditions || null;
      if (invoice.notes !== undefined) invPayload.notes = invoice.notes || null;

      const itemRows = invoice.items && invoice.items.length > 0
        ? invoice.items.map((item, idx) => serializeInvoiceItemRow(item, id, idx))
        : [];

      const { error: invError } = await supabase
        .from("invoices")
        .update(invPayload)
        .eq("id", id);

      if (invError) {
        if (isNetworkError(invError)) {
          console.warn("[InvoiceService] Network offline during invoice update. Enqueuing mutation...");
          const tenantId = invoice.tenantId || (await AuthService.getActiveTenantId());
          await enqueueMutation({
            entityType: "invoice",
            entityId: id,
            action: "update",
            tenantId,
            payload: { id, invPayload, itemRows },
            displayTitle: `Invoice #${invoice.invoiceNumber || id}`,
          });
          return {
            ...invoice,
            id,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Invoice;
        }
        console.error("Supabase update invoice error:", invError);
        return null;
      }

      // Update line items: Delete old and insert updated
      if (itemRows.length > 0) {
        await supabase.from("invoice_items").delete().eq("invoice_id", id);
        const { error: itemsError } = await supabase.from("invoice_items").insert(itemRows);
        if (itemsError) {
          console.error("Supabase insert updated invoice_items error:", itemsError);
        }
      }

      // Reconcile stock delta if invoice is issued or cancelled
      try {
        await supabase.rpc("sync_invoice_stock", { p_invoice_id: id });
        DataCache.invalidate("services");
      } catch {}

      DataCache.invalidate("invoices");
      DataCache.invalidate(`invoice:${id}`);

      // Auto-sync client ledger
      const targetClientId = invPayload.client_id || invoice.clientId;
      if (targetClientId) {
        try {
          const { ClientService } = await import("./client.service");
          await ClientService.recalculateClientLedger(targetClientId);
        } catch {}
      }

      return {
        ...invoice,
        id,
      } as Invoice;
    } catch (err: any) {
      if (isNetworkError(err)) {
        console.warn("[InvoiceService] Network exception during invoice update. Enqueuing mutation...");
        try {
          const tenantId = invoice.tenantId || (await AuthService.getActiveTenantId());
          await enqueueMutation({
            entityType: "invoice",
            entityId: id,
            action: "update",
            tenantId,
            payload: { id, invPayload: invoice, itemRows: [] },
            displayTitle: `Invoice #${invoice.invoiceNumber || id}`,
          });
          DataCache.invalidate("invoices");
          DataCache.invalidate(`invoice:${id}`);
          return {
            ...invoice,
            id,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Invoice;
        } catch {}
      }
      console.error("InvoiceService.updateInvoice error:", err);
      return null;
    }
  },

  // Delete an invoice
  async deleteInvoice(id: string): Promise<boolean> {
    try {
      const { data: inv } = await supabase.from("invoices").select("client_id").eq("id", id).maybeSingle();
      // Restore stock before removing invoice items (in case trigger is not yet deployed)
      try {
        await supabase.rpc("reverse_invoice_stock", { p_invoice_id: id });
        DataCache.invalidate("services");
      } catch {}
      await supabase.from("payments").delete().eq("invoice_id", id);
      await supabase.from("invoice_items").delete().eq("invoice_id", id);
      const { error } = await supabase.from("invoices").delete().eq("id", id);
      if (error) {
        if (isNetworkError(error)) {
          console.warn("[InvoiceService] Network offline during invoice delete. Enqueuing mutation...");
          const tenantId = await AuthService.getActiveTenantId();
          await enqueueMutation({
            entityType: "invoice",
            entityId: id,
            action: "delete",
            tenantId,
            payload: { id },
            displayTitle: `Delete Invoice #${id}`,
          });
          DataCache.invalidate("invoices");
          DataCache.invalidate(`invoice:${id}`);
          return true;
        }
        console.error("Supabase delete invoice error:", error);
        return false;
      }
      DataCache.invalidate("invoices");
      DataCache.invalidate(`invoice:${id}`);

      if (inv?.client_id) {
        try {
          const { ClientService } = await import("./client.service");
          await ClientService.recalculateClientLedger(inv.client_id);
        } catch {}
      }

      return true;
    } catch (err: any) {
      if (isNetworkError(err)) {
        try {
          const tenantId = await AuthService.getActiveTenantId();
          await enqueueMutation({
            entityType: "invoice",
            entityId: id,
            action: "delete",
            tenantId,
            payload: { id },
            displayTitle: `Delete Invoice #${id}`,
          });
          DataCache.invalidate("invoices");
          DataCache.invalidate(`invoice:${id}`);
          return true;
        } catch {}
      }
      console.error("InvoiceService.deleteInvoice error:", err);
      return false;
    }
  },
};

