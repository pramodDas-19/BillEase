import { supabase } from "@/lib/supabase/client";
import { Quotation, QuotationLineItem, QuotationStatus, TaxBreakdown } from "@/types";
import { AuthService } from "./auth.service";
import { getSafeSequentialQuotationNumber } from "@/lib/numbering-safety";
import { calculateDocumentTotals } from "@/lib/calculation";
import { isNetworkError } from "@/lib/network-detector";
import { enqueueMutation, getPendingMutations } from "@/lib/offline-queue";
import { DataCache } from "@/lib/data-cache";

function parseQuotationItemRow(item: any): QuotationLineItem {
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
    description: item.description,
    detailedNotes: cleanNotes,
    hsnSacCode,
    quantity: item.quantity !== null && item.quantity !== undefined ? parseFloat(item.quantity) : undefined,
    unit: item.unit || undefined,
    rate: item.rate !== null && item.rate !== undefined ? parseFloat(item.rate) : undefined,
    amount: parseFloat(item.amount || "0"),
    discountType,
    discountValue,
    discountAmount,
    taxRate,
  };
}

function serializeQuotationItemRow(item: QuotationLineItem, quoteId: string, idx: number) {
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

  // Ensure every quotation line item has a strictly unique ID in the database
  const uniqueId = `qi-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    id: uniqueId,
    quotation_id: quoteId,
    description: item.description,
    detailed_notes: notes || null,
    quantity: item.quantity !== undefined && item.quantity !== null ? item.quantity : null,
    unit: item.unit || null,
    rate: item.rate !== undefined && item.rate !== null ? item.rate : null,
    amount: item.amount,
  };
}

export const QuotationService = {
  // Fetch all quotations for active tenant from Supabase (cached & deduplicated)
  async getQuotations(): Promise<Quotation[]> {
    const tenantId = await AuthService.getActiveTenantId();
    return DataCache.fetch(`quotations:${tenantId}`, async () => {
      try {
        let data: any[] | null = null;

      const isImpersonating =
        typeof window !== "undefined" &&
        (sessionStorage.getItem("billease_is_impersonating") === "true" ||
          localStorage.getItem("billease_is_impersonating") === "true");

      if (isImpersonating) {
        try {
          const res = await fetch(`/api/admin/impersonate?tenantId=${tenantId}&type=quotations`);
          if (res.ok) {
            const json = await res.json();
            data = json.quotations || [];
          }
        } catch (e) {
          console.warn("Could not fetch impersonated quotations via admin API:", e);
        }
      }

      if (data === null) {
        const { data: queryData, error } = await supabase
          .from("quotations")
          .select(`
            *,
            quotation_items (*)
          `)
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false });

        if (error) {
          console.warn("Supabase fetch quotations error:", error.message);
          return [];
        }
        data = queryData;
      }

      if (!data || data.length === 0) {
        return [];
      }

      const parsed: Quotation[] = data.map((q: any) => {
        const rawNotes = q.notes || "";
        const isInterState = rawNotes.includes("[IGST]");
        const advMatch = rawNotes.match(/\[ADVANCE:([a-z]+):([0-9.]+):([0-9.]+)\]/i);
        let advanceType: "percentage" | "fixed" | "none" | undefined = undefined;
        let advanceValue: number | undefined = undefined;
        let advanceAmount: number | undefined = undefined;

        if (advMatch) {
          advanceType = advMatch[1] as "percentage" | "fixed" | "none";
          advanceValue = parseFloat(advMatch[2]);
          advanceAmount = parseFloat(advMatch[3]);
        } else if (q.advance_amount !== undefined && q.advance_amount !== null) {
          advanceAmount = parseFloat(q.advance_amount);
          advanceValue = q.advance_value ? parseFloat(q.advance_value) : undefined;
          advanceType = q.advance_type || "percentage";
        }

        const cleanNotes = rawNotes
          .replace(/\[IGST\]\s*/g, "")
          .replace(/\[ADVANCE:[^\]]+\]\s*/gi, "")
          .trim() || undefined;
        const isTaxEnabled = q.is_tax_enabled ?? true;
        const totalTax = parseFloat(q.total_tax || "0");
        const subtotal = parseFloat(q.subtotal || "0");
        const discountAmount = parseFloat(q.discount_amount || "0");
        const net = Math.max(1, subtotal - discountAmount);

        const items = (q.quotation_items || []).map(parseQuotationItemRow);

        let taxBreakdown: TaxBreakdown[] | undefined = undefined;
        if (isTaxEnabled) {
          const computed = calculateDocumentTotals({
            items,
            discountType: q.discount_type,
            discountValue: parseFloat(q.discount_value || "0"),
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
          id: q.id,
          publicToken: q.public_token,
          tenantId: q.tenant_id,
          quotationNumber: q.quotation_number,
          clientId: q.client_id,
          clientName: q.client_name,
          clientEmail: q.client_email,
          clientPhone: q.client_phone,
          clientAddress: q.client_address,
          clientGstin: q.client_gstin,
          date: q.date,
          validUntil: q.valid_until,
          status: q.status,
          convertedToInvoiceId: q.converted_to_invoice_id || undefined,
          currency: q.currency || "INR",
          items,
          subtotal,
          discountType: q.discount_type,
          discountValue: parseFloat(q.discount_value || "0"),
          discountAmount,
          isTaxEnabled,
          gstType: isInterState ? ("inter_state" as const) : ("intra_state" as const),
          taxBreakdown,
          totalTax,
          totalAmount: parseFloat(q.total_amount || "0"),
          advanceType,
          advanceValue,
          advanceAmount,
          termsAndConditions: q.terms_and_conditions,
          notes: cleanNotes,
          createdAt: q.created_at,
          updatedAt: q.updated_at,
        };
      });

      // Merge pending offline quotations from IndexedDB
      if (typeof window !== "undefined") {
        try {
          const pending = await getPendingMutations();
          const pendingQuotes = pending.filter((p) => p.entityType === "quotation");
          for (const p of pendingQuotes) {
            const raw = p.payload?.quotePayload;
            if (raw && !parsed.some((q) => q.id === p.entityId)) {
              parsed.unshift({
                id: p.entityId,
                tenantId: p.tenantId,
                quotationNumber: raw.quotation_number || "QT-PENDING",
                clientId: raw.client_id || "",
                clientName: raw.client_name || "Client",
                clientEmail: raw.client_email,
                clientPhone: raw.client_phone,
                clientAddress: raw.client_address,
                clientGstin: raw.client_gstin,
                date: raw.date || new Date().toISOString().split("T")[0],
                validUntil: raw.valid_until || new Date().toISOString().split("T")[0],
                status: "draft",
                currency: raw.currency || "INR",
                items: [],
                subtotal: parseFloat(raw.subtotal || "0"),
                totalTax: parseFloat(raw.total_tax || "0"),
                totalAmount: parseFloat(raw.total_amount || "0"),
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
      console.error("QuotationService.getQuotations error:", err);
      if (typeof window !== "undefined") {
        try {
          const pending = await getPendingMutations();
          const pendingQuotes = pending.filter((p) => p.entityType === "quotation");
          return pendingQuotes.map((p) => {
            const raw = p.payload?.quotePayload || {};
            return {
              id: p.entityId,
              tenantId: p.tenantId,
              quotationNumber: raw.quotation_number || "QT-PENDING",
              clientId: raw.client_id || "",
              clientName: raw.client_name || "Client",
              date: raw.date || new Date().toISOString().split("T")[0],
              validUntil: raw.valid_until || new Date().toISOString().split("T")[0],
              status: "draft",
              currency: raw.currency || "INR",
              items: [],
              subtotal: parseFloat(raw.subtotal || "0"),
              totalTax: parseFloat(raw.total_tax || "0"),
              totalAmount: parseFloat(raw.total_amount || "0"),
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
    });
  },

  // Get a single quotation by ID
  async getQuotationById(id: string): Promise<Quotation | null> {
    try {
      const { data, error } = await supabase
        .from("quotations")
        .select(`
          *,
          quotation_items (*)
        `)
        .eq("id", id)
        .single();

      if (error || !data) return null;

      const rawNotes = data.notes || "";
      const isInterState = rawNotes.includes("[IGST]");
      const advMatch = rawNotes.match(/\[ADVANCE:([a-z]+):([0-9.]+):([0-9.]+)\]/i);
      let advanceType: "percentage" | "fixed" | "none" | undefined = undefined;
      let advanceValue: number | undefined = undefined;
      let advanceAmount: number | undefined = undefined;

      if (advMatch) {
        advanceType = advMatch[1] as "percentage" | "fixed" | "none";
        advanceValue = parseFloat(advMatch[2]);
        advanceAmount = parseFloat(advMatch[3]);
      } else if (data.advance_amount !== undefined && data.advance_amount !== null) {
        advanceAmount = parseFloat(data.advance_amount);
        advanceValue = data.advance_value ? parseFloat(data.advance_value) : undefined;
        advanceType = data.advance_type || "percentage";
      }

      const cleanNotes = rawNotes
        .replace(/\[IGST\]\s*/g, "")
        .replace(/\[ADVANCE:[^\]]+\]\s*/gi, "")
        .trim() || undefined;
      const isTaxEnabled = data.is_tax_enabled ?? true;
      const totalTax = parseFloat(data.total_tax || "0");
      const subtotal = parseFloat(data.subtotal || "0");
      const discountAmount = parseFloat(data.discount_amount || "0");
      const net = Math.max(1, subtotal - discountAmount);

      const items = (data.quotation_items || []).map(parseQuotationItemRow);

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
        quotationNumber: data.quotation_number,
        clientId: data.client_id,
        clientName: data.client_name,
        clientEmail: data.client_email,
        clientPhone: data.client_phone,
        clientAddress: data.client_address,
        clientGstin: data.client_gstin,
        date: data.date,
        validUntil: data.valid_until,
        status: data.status,
        convertedToInvoiceId: data.converted_to_invoice_id || undefined,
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
        advanceType,
        advanceValue,
        advanceAmount,
        termsAndConditions: data.terms_and_conditions,
        notes: cleanNotes,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
    } catch (err) {
      return null;
    }
  },

  // Update Quotation Status (e.g. to "converted" or "accepted")
  async updateQuotationStatus(
    id: string,
    status: QuotationStatus,
    convertedInvoiceId?: string
  ): Promise<boolean> {
    try {
      const payload: any = {
        status,
        updated_at: new Date().toISOString(),
      };
      if (convertedInvoiceId) {
        payload.converted_to_invoice_id = convertedInvoiceId;
      }

      const { error } = await supabase
        .from("quotations")
        .update(payload)
        .eq("id", id);

        if (error) {
        console.error("Supabase update quotation status error:", error);
        return false;
      }

      DataCache.invalidate("quotations");
      DataCache.invalidate(`quotation:${id}`);

      // Dispatch notification for quotation status changes (converted/accepted)
      if (status === "converted" || status === "accepted") {
        try {
          const { NotificationService } = await import("./notification.service");
          NotificationService.notifyAction({
            type: "quote_accepted",
            title: status === "converted" ? "Quotation Converted" : "Quotation Accepted",
            message: `Quotation #${id} was marked as ${status}.`,
            actionUrl: convertedInvoiceId ? `/invoices/${convertedInvoiceId}` : `/quotations/${id}`,
            entityType: "quotation",
            entityId: id,
          });
        } catch (notifErr) {
          console.warn("[QuotationService] Status notification dispatch warning:", notifErr);
        }
      }

      return true;
    } catch (err) {
      console.error("QuotationService.updateQuotationStatus error:", err);
      return false;
    }
  },

  // Create a new quotation with line items in Supabase
  async createQuotation(quotation: Partial<Quotation>): Promise<Quotation | null> {
    try {
      const tenantId = await AuthService.getActiveTenantId();
      const quoteId = quotation.id || `quote-${Date.now()}`;
      const preferredNumber = quotation.quotationNumber || `QT-${Date.now().toString().slice(-4)}`;
      const quoteNumber = await getSafeSequentialQuotationNumber(tenantId, preferredNumber);


      // Encode inter-state metadata into notes cleanly if IGST selected
      let finalNotes = quotation.notes || null;
      if (quotation.gstType === "inter_state") {
        finalNotes = finalNotes ? `[IGST] ${finalNotes}` : "[IGST]";
      }
      if (quotation.advanceType && quotation.advanceAmount !== undefined) {
        const advTag = `[ADVANCE:${quotation.advanceType}:${quotation.advanceValue || 0}:${quotation.advanceAmount}]`;
        finalNotes = finalNotes ? `${advTag} ${finalNotes}` : advTag;
      }

      const createdBy =
        typeof AuthService.getActiveUserId === "function"
          ? await AuthService.getActiveUserId()
          : null;

      // 1. Insert master quotation record
      const quotePayload = {
        id: quoteId,
        tenant_id: tenantId,
        ...(createdBy ? { created_by: createdBy } : {}),
        quotation_number: quoteNumber,
        client_id: quotation.clientId || null,
        client_name: quotation.clientName,
        client_email: quotation.clientEmail || null,
        client_phone: quotation.clientPhone || null,
        client_address: quotation.clientAddress || null,
        client_gstin: quotation.clientGstin || null,
        date: quotation.date || new Date().toISOString().split("T")[0],
        valid_until: quotation.validUntil || new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0],
        status: quotation.status || "draft",
        currency: quotation.currency || "INR",
        subtotal: quotation.subtotal || 0,
        discount_type: quotation.discountType || null,
        discount_value: quotation.discountValue || 0,
        discount_amount: quotation.discountAmount || 0,
        is_tax_enabled: quotation.isTaxEnabled ?? true,
        total_tax: quotation.totalTax || 0,
        total_amount: quotation.totalAmount || 0,
        terms_and_conditions: quotation.termsAndConditions || null,
        notes: finalNotes,
      };

      const { error: quoteError } = await supabase.from("quotations").insert([quotePayload]);
      if (quoteError) {
        if (isNetworkError(quoteError)) {
          console.warn("[QuotationService] Network offline during quotation insert. Enqueuing to IndexedDB...");
          const itemRows = (quotation.items || []).map((item, idx) => serializeQuotationItemRow(item, quoteId, idx));
          await enqueueMutation({
            entityType: "quotation",
            entityId: quoteId,
            action: "create",
            tenantId,
            payload: { quotePayload, itemRows },
            displayTitle: `Quotation #${quoteNumber} for ${quotation.clientName}`,
          });
          return {
            ...quotation,
            id: quoteId,
            quotationNumber: quoteNumber,
            tenantId,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Quotation;
        }
        console.error("Supabase insert quotation error:", quoteError);
        return null;
      }

      // 2. Insert line items with HSN/SAC & discount preserved
      if (quotation.items && quotation.items.length > 0) {
        const itemRows = quotation.items.map((item, idx) => serializeQuotationItemRow(item, quoteId, idx));

        const { error: itemsError } = await supabase.from("quotation_items").insert(itemRows);
        if (itemsError) {
          console.error("Supabase insert quotation_items error:", itemsError);
        }
      }

      // 3. Dispatch Notification (isolated, non-blocking)
      try {
        const { NotificationService } = await import("./notification.service");
        NotificationService.notifyAction({
          type: "quotation_created",
          title: `Quotation Created (${quotation.currency || "₹"}${quotation.totalAmount || 0})`,
          message: `Quotation #${quoteNumber} for ${quotation.clientName} generated.`,
          actionUrl: `/quotations/${quoteId}`,
          clientName: quotation.clientName,
          clientPhone: quotation.clientPhone,
          amount: quotation.totalAmount,
          entityType: "quotation",
          entityId: quoteId,
        });
      } catch (notifErr) {
        console.warn("[QuotationService] Notification dispatch warning:", notifErr);
      }

      DataCache.invalidate("quotations");

      return {
        ...quotation,
        id: quoteId,
        quotationNumber: quoteNumber,
        tenantId: tenantId,
      } as Quotation;
    } catch (err: any) {
      if (isNetworkError(err)) {
        console.warn("[QuotationService] Network exception during quote creation. Enqueuing to IndexedDB...");
        try {
          const tenantId = await AuthService.getActiveTenantId();
          const quoteId = quotation.id || `qt-${Date.now()}`;
          const quoteNumber = quotation.quotationNumber || `QT-${Date.now().toString().slice(-4)}`;
          const quotePayload = {
            id: quoteId,
            tenant_id: tenantId,
            quotation_number: quoteNumber,
            client_id: quotation.clientId || null,
            client_name: quotation.clientName || "Client",
            date: quotation.date || new Date().toISOString().split("T")[0],
            valid_until: quotation.validUntil || new Date().toISOString().split("T")[0],
            status: quotation.status || "draft",
            currency: quotation.currency || "INR",
            subtotal: quotation.subtotal || 0,
            total_tax: quotation.totalTax || 0,
            total_amount: quotation.totalAmount || 0,
          };
          const itemRows = (quotation.items || []).map((item, idx) => serializeQuotationItemRow(item, quoteId, idx));
          await enqueueMutation({
            entityType: "quotation",
            entityId: quoteId,
            action: "create",
            tenantId,
            payload: { quotePayload, itemRows },
            displayTitle: `Quotation #${quoteNumber} for ${quotation.clientName}`,
          });
          return {
            ...quotation,
            id: quoteId,
            quotationNumber: quoteNumber,
            tenantId,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Quotation;
        } catch {}
      }
      console.error("QuotationService.createQuotation error:", err);
      return null;
    }

  },

  // Update an existing quotation with updated line items
  async updateQuotation(id: string, quotation: Partial<Quotation>): Promise<Quotation | null> {
    try {
      const quotePayload: any = {
        updated_at: new Date().toISOString(),
      };

      if (quotation.quotationNumber) quotePayload.quotation_number = quotation.quotationNumber;
      if (quotation.clientId !== undefined) quotePayload.client_id = quotation.clientId || null;
      if (quotation.clientName !== undefined) quotePayload.client_name = quotation.clientName;
      if (quotation.clientEmail !== undefined) quotePayload.client_email = quotation.clientEmail || null;
      if (quotation.clientPhone !== undefined) quotePayload.client_phone = quotation.clientPhone || null;
      if (quotation.clientAddress !== undefined) quotePayload.client_address = quotation.clientAddress || null;
      if (quotation.clientGstin !== undefined) quotePayload.client_gstin = quotation.clientGstin || null;
      if (quotation.date) quotePayload.date = quotation.date;
      if (quotation.validUntil) quotePayload.valid_until = quotation.validUntil;
      if (quotation.status) quotePayload.status = quotation.status;
      if (quotation.currency) quotePayload.currency = quotation.currency;
      if (quotation.subtotal !== undefined) quotePayload.subtotal = quotation.subtotal;
      if (quotation.discountType !== undefined) quotePayload.discount_type = quotation.discountType || null;
      if (quotation.discountValue !== undefined) quotePayload.discount_value = quotation.discountValue;
      if (quotation.discountAmount !== undefined) quotePayload.discount_amount = quotation.discountAmount;
      if (quotation.isTaxEnabled !== undefined) quotePayload.is_tax_enabled = quotation.isTaxEnabled;
      if (quotation.totalTax !== undefined) quotePayload.total_tax = quotation.totalTax;
      if (quotation.totalAmount !== undefined) quotePayload.total_amount = quotation.totalAmount;
      if (quotation.termsAndConditions !== undefined) quotePayload.terms_and_conditions = quotation.termsAndConditions || null;

      let finalUpdateNotes = quotation.notes || null;
      if (quotation.gstType === "inter_state") {
        finalUpdateNotes = finalUpdateNotes ? `[IGST] ${finalUpdateNotes}` : "[IGST]";
      }
      if (quotation.advanceType && quotation.advanceAmount !== undefined) {
        const advTag = `[ADVANCE:${quotation.advanceType}:${quotation.advanceValue || 0}:${quotation.advanceAmount}]`;
        finalUpdateNotes = finalUpdateNotes ? `${advTag} ${finalUpdateNotes}` : advTag;
      }
      if (quotation.notes !== undefined || quotation.advanceAmount !== undefined || quotation.gstType !== undefined) {
        quotePayload.notes = finalUpdateNotes;
      }

      const itemRows = quotation.items && quotation.items.length > 0
        ? quotation.items.map((item, idx) => serializeQuotationItemRow(item, id, idx))
        : [];

      const { error: quoteError } = await supabase
        .from("quotations")
        .update(quotePayload)
        .eq("id", id);

      if (quoteError) {
        if (isNetworkError(quoteError)) {
          console.warn("[QuotationService] Network offline during quotation update. Enqueuing mutation...");
          const tenantId = quotation.tenantId || (await AuthService.getActiveTenantId());
          await enqueueMutation({
            entityType: "quotation",
            entityId: id,
            action: "update",
            tenantId,
            payload: { id, quotePayload, itemRows },
            displayTitle: `Quotation #${quotation.quotationNumber || id}`,
          });
          return {
            ...quotation,
            id,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Quotation;
        }
        console.error("Supabase update quotation error:", quoteError);
        return null;
      }

      // Update line items: Delete old and insert updated
      if (itemRows.length > 0) {
        await supabase.from("quotation_items").delete().eq("quotation_id", id);
        const { error: itemsError } = await supabase.from("quotation_items").insert(itemRows);
        if (itemsError) {
          console.error("Supabase insert updated quotation_items error:", itemsError);
        }
      }

      DataCache.invalidate("quotations");
      DataCache.invalidate(`quotation:${id}`);

      return {
        ...quotation,
        id,
      } as Quotation;
    } catch (err: any) {
      if (isNetworkError(err)) {
        console.warn("[QuotationService] Network exception during quote update. Enqueuing mutation...");
        try {
          const tenantId = quotation.tenantId || (await AuthService.getActiveTenantId());
          await enqueueMutation({
            entityType: "quotation",
            entityId: id,
            action: "update",
            tenantId,
            payload: { id, quotePayload: quotation, itemRows: [] },
            displayTitle: `Quotation #${quotation.quotationNumber || id}`,
          });
          return {
            ...quotation,
            id,
            _isPendingSync: true,
            _pendingMessage: "Saved locally — will sync when you're back online",
          } as Quotation;
        } catch {}
      }
      console.error("QuotationService.updateQuotation error:", err);
      return null;
    }
  },

  // Delete a quotation
  async deleteQuotation(id: string): Promise<boolean> {
    try {
      await supabase.from("quotation_items").delete().eq("quotation_id", id);
      const { error } = await supabase.from("quotations").delete().eq("id", id);
      if (error) {
        if (isNetworkError(error)) {
          console.warn("[QuotationService] Network offline during quotation delete. Enqueuing mutation...");
          const tenantId = await AuthService.getActiveTenantId();
          await enqueueMutation({
            entityType: "quotation",
            entityId: id,
            action: "delete",
            tenantId,
            payload: { id },
            displayTitle: `Delete Quotation #${id}`,
          });
          DataCache.invalidate("quotations");
          DataCache.invalidate(`quotation:${id}`);
          return true;
        }
        console.error("Supabase delete quotation error:", error);
        return false;
      }
      DataCache.invalidate("quotations");
      DataCache.invalidate(`quotation:${id}`);
      return true;
    } catch (err: any) {
      if (isNetworkError(err)) {
        try {
          const tenantId = await AuthService.getActiveTenantId();
          await enqueueMutation({
            entityType: "quotation",
            entityId: id,
            action: "delete",
            tenantId,
            payload: { id },
            displayTitle: `Delete Quotation #${id}`,
          });
          DataCache.invalidate("quotations");
          DataCache.invalidate(`quotation:${id}`);
          return true;
        } catch {}
      }
      console.error("QuotationService.deleteQuotation error:", err);
      return false;
    }
  },
};
