"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useTenant } from "@/hooks/use-tenant";
import { cn } from "@/lib/utils";
import { CurrencyCode } from "@/types";
import { generateUpiIntentUrl, getUpiQrImageUrl } from "@/lib/upi";
import { validateSettings } from "@/validations/settings.schema";
import {
  Building2,
  Hash,
  FileCheck,
  Bell,
  Save,
  QrCode,
  CheckCircle2,
  Phone,
  Mail,
  Smartphone,
  CreditCard,
  Sparkles,
  Info,
  Upload,
  Trash2,
  Image as ImageIcon,
  FileSignature,
  Globe,
  Layout,
  AlertCircle,
  Loader2,
  RotateCcw,
  Users,
} from "lucide-react";
import { TeamSettingsTab } from "@/components/settings/team-settings-tab";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { UnsavedChangesDialog } from "@/components/ui/unsaved-changes-dialog";

export default function SettingsPage() {
  const { currentTenant, updateFullTenant, isLoading } = useTenant();
  const [activeTab, setActiveTab] = useState<
    "profile" | "numbering" | "bank" | "tax" | "reminders" | "team"
  >("profile");

  const [savedSuccess, setSavedSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [errorMessage, setErrorMessage] = useState<string>("");

  const isDirtyRef = React.useRef(false);
  const [isDirty, setIsDirty] = useState(false);
  const initialLoadedRef = React.useRef(false);
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const currentTenantIdRef = React.useRef<string | null>(null);

  const DRAFT_STORAGE_KEY = `billease_settings_draft_${currentTenant?.id || "active"}`;
  const ACTIVE_TAB_KEY = "billease_settings_active_tab";

  // Unsaved changes navigation guard
  const { showWarningModal, confirmLeave, cancelLeave } = useUnsavedChanges({
    isDirty,
    isSubmitting: isSaving,
    documentType: "settings changes",
  });

  // Form states initialized clean
  const [businessName, setBusinessName] = useState(currentTenant?.businessName || "");
  const [ownerName, setOwnerName] = useState(currentTenant?.ownerName || "");
  const [phone, setPhone] = useState(currentTenant?.phone || "");
  const [email, setEmail] = useState(currentTenant?.email || "");
  const [gstin, setGstin] = useState(currentTenant?.gstin || "");
  const [address, setAddress] = useState(currentTenant?.address?.street || "");
  const [logoUrl, setLogoUrl] = useState(currentTenant?.logoUrl || currentTenant?.settings?.logoUrl || "");
  const [signatureUrl, setSignatureUrl] = useState(currentTenant?.signatureUrl || currentTenant?.settings?.signatureUrl || "");

  // Numbering states
  const [quotePrefix, setQuotePrefix] = useState(currentTenant?.settings?.quotationNumbering?.prefix || "QT-");
  const [quoteNext, setQuoteNext] = useState(currentTenant?.settings?.quotationNumbering?.nextNumber || 1001);
  const [invPrefix, setInvPrefix] = useState(currentTenant?.settings?.invoiceNumbering?.prefix || "INV-");
  const [invNext, setInvNext] = useState(currentTenant?.settings?.invoiceNumbering?.nextNumber || 1001);

  // Bank & UPI states
  const [accountHolderName, setAccountHolderName] = useState(
    currentTenant?.bankDetails?.accountName || currentTenant?.businessName || ""
  );
  const [bankName, setBankName] = useState(currentTenant?.bankDetails?.bankName || "");
  const [accountNumber, setAccountNumber] = useState(currentTenant?.bankDetails?.accountNumber || "");
  const [ifscCode, setIfscCode] = useState(currentTenant?.bankDetails?.ifscCode || "");
  const [upiId, setUpiId] = useState(currentTenant?.bankDetails?.upiId || "");
  const [reminderTemplate, setReminderTemplate] = useState(
    currentTenant?.settings?.whatsappReminderTemplate ||
    "Hello {client_name}, this is a friendly reminder from {business_name} regarding pending invoice #{invoice_num} for {balance_due}. Kindly arrange for settlement at your earliest convenience. Thank you!"
  );

  // Tax, Terms & Currency states
  const [enableGstByDefault, setEnableGstByDefault] = useState(
    currentTenant?.settings?.enableGstByDefault ?? true
  );
  const [defaultTaxRate, setDefaultTaxRate] = useState(
    currentTenant?.settings?.defaultTaxRate ?? 18
  );
  const [defaultTerms, setDefaultTerms] = useState(
    currentTenant?.settings?.defaultTermsAndConditions ||
    "1. 50% advance required to confirm booking.\n2. Balance due within 14 days of invoice."
  );
  const [defaultCurrency, setDefaultCurrency] = useState<CurrencyCode>(
    currentTenant?.settings?.defaultCurrency || "INR"
  );

  // Live dynamic UPI URI and scannable QR Code
  const liveUpiUri = React.useMemo(() => {
    if (!upiId || !upiId.trim() || !upiId.includes("@")) return "";
    return generateUpiIntentUrl({
      upiId: upiId.trim(),
      businessName: accountHolderName.trim() || businessName.trim() || "Business",
      note: `Payment to ${businessName.trim() || "Merchant"}`,
    });
  }, [upiId, accountHolderName, businessName]);

  const liveQrImageUrl = React.useMemo(() => {
    if (!liveUpiUri) return "";
    return getUpiQrImageUrl(liveUpiUri, 280);
  }, [liveUpiUri]);

  // Centralized draft persistence helper (auto-saves into sessionStorage on every input stroke)
  const markDirtyAndPersist = React.useCallback(
    (fieldName: string, value: any) => {
      isDirtyRef.current = true;
      setIsDirty(true);
      if (fieldErrors[fieldName]) {
        setFieldErrors((prev) => ({ ...prev, [fieldName]: "" }));
      }
      if (typeof window !== "undefined") {
        try {
          const currentDraft = {
            tenantId: currentTenant?.id,
            activeTab,
            businessName,
            ownerName,
            phone,
            email,
            gstin,
            address,
            logoUrl,
            signatureUrl,
            quotePrefix,
            quoteNext,
            invPrefix,
            invNext,
            accountHolderName,
            bankName,
            accountNumber,
            ifscCode,
            upiId,
            enableGstByDefault,
            defaultTaxRate,
            defaultTerms,
            defaultCurrency,
            reminderTemplate,
            [fieldName]: value,
          };
          sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(currentDraft));
          sessionStorage.setItem(ACTIVE_TAB_KEY, activeTab);
        } catch {}
      }
    },
    [
      DRAFT_STORAGE_KEY,
      activeTab,
      businessName,
      ownerName,
      phone,
      email,
      gstin,
      address,
      logoUrl,
      signatureUrl,
      quotePrefix,
      quoteNext,
      invPrefix,
      invNext,
      accountHolderName,
      bankName,
      accountNumber,
      ifscCode,
      upiId,
      enableGstByDefault,
      defaultTaxRate,
      defaultTerms,
      defaultCurrency,
      reminderTemplate,
      fieldErrors,
    ]
  );

  // Restore draft and active tab on mount (resilient to mobile Gallery / app switching)
  React.useEffect(() => {
    if (typeof window !== "undefined") {
      // Clean up legacy unpartitioned drafts that lack tenant ID isolation
      sessionStorage.removeItem("billease_settings_draft");
      sessionStorage.removeItem("billease_settings_draft_active");
      sessionStorage.removeItem("billease_settings_draft_tenant-royal-events");

      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get("tab") as any;
      const validTabs = ["profile", "numbering", "bank", "tax", "reminders", "team"];
      if (tabParam && validTabs.includes(tabParam)) {
        setActiveTab(tabParam);
      } else {
        const savedTab = sessionStorage.getItem(ACTIVE_TAB_KEY) as any;
        if (savedTab && validTabs.includes(savedTab)) {
          setActiveTab(savedTab);
        }
      }

      // Do NOT restore draft if tenant is still loading or unresolved
      if (isLoading || !currentTenant?.id || currentTenant.id === "tenant-royal-events") {
        return;
      }

      try {
        const draftStr = sessionStorage.getItem(DRAFT_STORAGE_KEY);
        if (draftStr) {
          const draft = JSON.parse(draftStr);
          // CRITICAL: Draft MUST belong to currentTenant.id!
          if (draft && typeof draft === "object" && draft.tenantId === currentTenant.id) {
            if (draft.businessName !== undefined) setBusinessName(draft.businessName);
            if (draft.ownerName !== undefined) setOwnerName(draft.ownerName);
            if (draft.phone !== undefined) setPhone(draft.phone);
            if (draft.email !== undefined) setEmail(draft.email);
            if (draft.gstin !== undefined) setGstin(draft.gstin);
            if (draft.address !== undefined) setAddress(draft.address);
            if (draft.logoUrl !== undefined) setLogoUrl(draft.logoUrl);
            if (draft.signatureUrl !== undefined) setSignatureUrl(draft.signatureUrl);
            if (draft.quotePrefix !== undefined) setQuotePrefix(draft.quotePrefix);
            if (draft.quoteNext !== undefined) setQuoteNext(draft.quoteNext);
            if (draft.invPrefix !== undefined) setInvPrefix(draft.invPrefix);
            if (draft.invNext !== undefined) setInvNext(draft.invNext);
            if (draft.accountHolderName !== undefined) setAccountHolderName(draft.accountHolderName);
            if (draft.bankName !== undefined) setBankName(draft.bankName);
            if (draft.accountNumber !== undefined) setAccountNumber(draft.accountNumber);
            if (draft.ifscCode !== undefined) setIfscCode(draft.ifscCode);
            if (draft.upiId !== undefined) setUpiId(draft.upiId);
            if (draft.enableGstByDefault !== undefined) setEnableGstByDefault(draft.enableGstByDefault);
            if (draft.defaultTaxRate !== undefined) setDefaultTaxRate(draft.defaultTaxRate);
            if (draft.defaultTerms !== undefined) setDefaultTerms(draft.defaultTerms);
            if (draft.defaultCurrency !== undefined) setDefaultCurrency(draft.defaultCurrency);
            if (draft.reminderTemplate !== undefined) setReminderTemplate(draft.reminderTemplate);
            if (draft.activeTab && validTabs.includes(draft.activeTab)) {
              setActiveTab(draft.activeTab);
            }

            isDirtyRef.current = true;
            setIsDirty(true);
            setHasRestoredDraft(true);
            initialLoadedRef.current = true;
          } else {
            // Mismatched draft from another business: purge immediately!
            sessionStorage.removeItem(DRAFT_STORAGE_KEY);
          }
        }
      } catch (err) {
        console.warn("Could not parse settings draft from sessionStorage:", err);
      }
    }
  }, [DRAFT_STORAGE_KEY, isLoading, currentTenant?.id]);

  // Sync form inputs when currentTenant loads or updates
  React.useEffect(() => {
    if (currentTenant && !isLoading) {
      const isNewTenant = currentTenantIdRef.current !== currentTenant.id;
      currentTenantIdRef.current = currentTenant.id;

      // When switching or loading a different tenant, ALWAYS sync fresh values!
      if (isNewTenant) {
        isDirtyRef.current = false;
        setIsDirty(false);
        setHasRestoredDraft(false);
      } else if (isDirtyRef.current) {
        // Same tenant and user has active typing edits in form: keep user edits
        return;
      }

      setBusinessName(currentTenant.businessName || "");
      setOwnerName(currentTenant.ownerName || "");
      setPhone(currentTenant.phone || "");
      setEmail(currentTenant.email || "");
      setGstin(currentTenant.gstin || "");
      setAddress(currentTenant.address?.street || "");
      setLogoUrl(currentTenant.logoUrl || currentTenant.settings?.logoUrl || "");
      setSignatureUrl(currentTenant.signatureUrl || currentTenant.settings?.signatureUrl || "");
      setQuotePrefix(currentTenant.settings?.quotationNumbering?.prefix || "QT-");
      setQuoteNext(currentTenant.settings?.quotationNumbering?.nextNumber || 1001);
      setInvPrefix(currentTenant.settings?.invoiceNumbering?.prefix || "INV-");
      setInvNext(currentTenant.settings?.invoiceNumbering?.nextNumber || 1001);
      setAccountHolderName(
        currentTenant.bankDetails?.accountName || currentTenant.businessName || ""
      );
      setBankName(currentTenant.bankDetails?.bankName || "");
      setAccountNumber(currentTenant.bankDetails?.accountNumber || "");
      setIfscCode(currentTenant.bankDetails?.ifscCode || "");
      setUpiId(currentTenant.bankDetails?.upiId || "");
      setEnableGstByDefault(currentTenant.settings?.enableGstByDefault ?? true);
      setDefaultTaxRate(currentTenant.settings?.defaultTaxRate ?? 18);
      setDefaultTerms(
        currentTenant.settings?.defaultTermsAndConditions ||
        "1. 50% advance required to confirm booking.\n2. Balance due within 14 days of invoice."
      );
      setDefaultCurrency(currentTenant.settings?.defaultCurrency || "INR");
      if (currentTenant.settings?.whatsappReminderTemplate) {
        setReminderTemplate(currentTenant.settings.whatsappReminderTemplate);
      }
      initialLoadedRef.current = true;
    }
  }, [currentTenant, isLoading]);

  const handleTabChange = (tabId: "profile" | "numbering" | "bank" | "tax" | "reminders") => {
    setActiveTab(tabId);
    if (typeof window !== "undefined") {
      sessionStorage.setItem(ACTIVE_TAB_KEY, tabId);
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tabId);
      window.history.replaceState(null, "", url.toString());
      if (isDirtyRef.current) {
        markDirtyAndPersist("activeTab", tabId);
      }
    }
  };

  const handleDiscardDraft = () => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem(DRAFT_STORAGE_KEY);
    }
    isDirtyRef.current = false;
    setIsDirty(false);
    setHasRestoredDraft(false);

    if (currentTenant) {
      setBusinessName(currentTenant.businessName || "");
      setOwnerName(currentTenant.ownerName || "");
      setPhone(currentTenant.phone || "");
      setEmail(currentTenant.email || "");
      setGstin(currentTenant.gstin || "");
      setAddress(currentTenant.address?.street || "");
      setLogoUrl(currentTenant.logoUrl || currentTenant.settings?.logoUrl || "");
      setSignatureUrl(currentTenant.signatureUrl || currentTenant.settings?.signatureUrl || "");
      setQuotePrefix(currentTenant.settings?.quotationNumbering?.prefix || "QT-");
      setQuoteNext(currentTenant.settings?.quotationNumbering?.nextNumber || 1001);
      setInvPrefix(currentTenant.settings?.invoiceNumbering?.prefix || "INV-");
      setInvNext(currentTenant.settings?.invoiceNumbering?.nextNumber || 1001);
      setAccountHolderName(
        currentTenant.bankDetails?.accountName || currentTenant.businessName || ""
      );
      setBankName(currentTenant.bankDetails?.bankName || "");
      setAccountNumber(currentTenant.bankDetails?.accountNumber || "");
      setIfscCode(currentTenant.bankDetails?.ifscCode || "");
      setUpiId(currentTenant.bankDetails?.upiId || "");
      setEnableGstByDefault(currentTenant.settings?.enableGstByDefault ?? true);
      setDefaultTaxRate(currentTenant.settings?.defaultTaxRate ?? 18);
      setDefaultTerms(
        currentTenant.settings?.defaultTermsAndConditions ||
        "1. 50% advance required to confirm booking.\n2. Balance due within 14 days of invoice."
      );
      setDefaultCurrency(currentTenant.settings?.defaultCurrency || "INR");
      if (currentTenant.settings?.whatsappReminderTemplate) {
        setReminderTemplate(currentTenant.settings.whatsappReminderTemplate);
      }
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage("Logo image size must be under 2MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = (evt) => {
      if (evt.target?.result) {
        const val = evt.target.result as string;
        setLogoUrl(val);
        markDirtyAndPersist("logoUrl", val);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSignatureUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage("Signature image size must be under 2MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = (evt) => {
      if (evt.target?.result) {
        const val = evt.target.result as string;
        setSignatureUrl(val);
        markDirtyAndPersist("signatureUrl", val);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");

    // Clean and sanitize inputs
    const cleanAccountNumber = accountNumber.replace(/[\s-]/g, "");
    const cleanIfsc = ifscCode.replace(/\s+/g, "").toUpperCase();
    const cleanUpi = upiId.trim().toLowerCase();
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    const cleanBusinessName = businessName.trim();
    const cleanOwnerName = ownerName.trim();
    const cleanGstin = gstin.trim().toUpperCase();

    const errors = validateSettings({
      businessName: cleanBusinessName,
      ownerName: cleanOwnerName,
      phone: cleanPhone,
      email: cleanEmail,
      gstin: cleanGstin,
      upiId: cleanUpi,
      accountHolderName: accountHolderName.trim() || cleanBusinessName,
      bankName: bankName.trim(),
      accountNumber: cleanAccountNumber,
      ifscCode: cleanIfsc,
      quotePrefix,
      quoteNext: Number(quoteNext),
      invPrefix,
      invNext: Number(invNext),
      enableGstByDefault,
      defaultTaxRate: Number(defaultTaxRate),
    });

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setErrorMessage("Please resolve the highlighted field errors before saving.");
      if (errors.businessName || errors.ownerName || errors.phone || errors.email || errors.gstin) {
        handleTabChange("profile");
      } else if (errors.quotePrefix || errors.quoteNext || errors.invPrefix || errors.invNext) {
        handleTabChange("numbering");
      } else if (errors.upiId || errors.ifscCode || errors.accountNumber) {
        handleTabChange("bank");
      } else if (errors.defaultTaxRate) {
        handleTabChange("tax");
      }
      return;
    }

    setFieldErrors({});
    setIsSaving(true);

    try {
      await updateFullTenant(
        {
          businessName: cleanBusinessName,
          ownerName: cleanOwnerName,
          phone: cleanPhone,
          email: cleanEmail,
          gstin: cleanGstin ? cleanGstin : undefined,
          logoUrl,
          signatureUrl,
          address: {
            ...(currentTenant?.address || {}),
            street: address,
          },
          bankDetails: {
            accountName: accountHolderName.trim() || cleanBusinessName,
            accountNumber: cleanAccountNumber,
            ifscCode: cleanIfsc,
            bankName: bankName.trim(),
            upiId: cleanUpi,
          },
        },
        {
          quotationNumbering: {
            ...(currentTenant?.settings?.quotationNumbering || { digitLength: 4 }),
            prefix: quotePrefix.trim(),
            nextNumber: Number(quoteNext),
          },
          invoiceNumbering: {
            ...(currentTenant?.settings?.invoiceNumbering || { digitLength: 4 }),
            prefix: invPrefix.trim(),
            nextNumber: Number(invNext),
          },
          enableGstByDefault,
          defaultTaxRate: Number(defaultTaxRate),
          defaultTermsAndConditions: defaultTerms,
          defaultCurrency,
          whatsappReminderTemplate: reminderTemplate,
        }
      );

      // Clean up draft storage on successful persistence
      if (typeof window !== "undefined") {
        sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      }
      isDirtyRef.current = false;
      setIsDirty(false);
      setHasRestoredDraft(false);

      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3500);
    } catch (err: any) {
      console.error("Failed to save settings:", err);
      setErrorMessage("Failed to save settings. Please verify your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  };



  const navTabs = [
    { id: "profile", label: "Business Profile & Branding", Icon: Building2 },
    { id: "numbering", label: "Document Numbering", Icon: Hash },
    { id: "bank", label: "Bank & UPI QR Setup", Icon: QrCode },
    { id: "tax", label: "GST & Tax Rules", Icon: FileCheck },
    { id: "reminders", label: "WhatsApp Reminder Template", Icon: Bell },
    { id: "team", label: "Team & Roles", Icon: Users },
  ];

  return (
    <div className="space-y-6 animate-in fade-in-50 duration-200 pb-24 sm:pb-0">
      {/* Draft Restored Banner (when returning after app switch or refresh) */}
      {hasRestoredDraft && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs shadow-xs animate-in fade-in-50">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              <strong>Draft Restored:</strong> We preserved your un-saved settings while you were away.
            </span>
          </div>
          <button
            type="button"
            onClick={handleDiscardDraft}
            className="inline-flex items-center gap-1 font-bold text-amber-800 hover:text-rose-700 underline cursor-pointer text-xs self-start sm:self-auto"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Discard Draft</span>
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2.5">
            <span>Business Settings</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 font-medium">
            Configure studio details, UPI payment QR codes, document numbering, and automated reminder templates.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2">
          {savedSuccess && (
            <div className="clay-tag inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold animate-in fade-in-50">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>Settings Saved Successfully!</span>
            </div>
          )}
          {errorMessage && (
            <div className="clay-tag inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 text-rose-800 border border-rose-200 text-xs font-bold animate-in fade-in-50">
              <AlertCircle className="h-4 w-4 text-rose-600" />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>
      </div>

      {/* 2-Column Settings Layout */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
        {/* Mobile Horizontal Pill Track with smooth iOS momentum scrolling */}
        <div className="md:hidden flex overflow-x-auto no-scrollbar scroll-touch gap-1.5 p-1 rounded-2xl bg-slate-100/90 border border-slate-200/80 -mx-1 px-1">
          {navTabs.map((tab) => {
            const Icon = tab.Icon;
            const isActive = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id as any)}
                className={cn(
                  "shrink-0 flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap app-press",
                  isActive
                    ? "clay-pill-active text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4",
                    isActive ? "text-emerald-700" : "text-slate-400"
                  )}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
          <Link
            href="/settings/templates"
            className="shrink-0 flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition-all whitespace-nowrap app-press"
          >
            <Layout className="h-4 w-4 text-indigo-600" />
            <span>Templates (15)</span>
          </Link>
        </div>

        {/* Desktop Left 1 Col: Settings Category Navigation Sidebar (Hidden on mobile) */}
        <div className="hidden md:block clay-card p-3 space-y-1.5">
          {navTabs.map((tab) => {
            const Icon = tab.Icon;
            const isActive = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id as any)}
                className={cn(
                  "w-full flex items-center gap-3 px-3.5 py-3 min-h-[42px] rounded-xl text-xs font-bold text-left transition-all cursor-pointer",
                  isActive
                    ? "clay-pill-active text-slate-900 shadow-xs"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isActive ? "text-emerald-700" : "text-slate-400"
                  )}
                />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}

          <div className="pt-2 border-t border-slate-200">
            <Link
              href="/settings/templates"
              className="w-full flex items-center justify-between px-3.5 py-3 min-h-[42px] rounded-xl text-xs font-bold text-left transition-all border border-indigo-200 bg-indigo-50/70 text-indigo-900 hover:bg-indigo-100"
            >
              <div className="flex items-center gap-2.5">
                <Layout className="h-4 w-4 text-indigo-600" />
                <span>Document Templates</span>
              </div>
              <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9px] font-black">
                15 Styles
              </span>
            </Link>
          </div>
        </div>

        {/* Right 2 Cols: Active Setting Configuration Card */}
        <div className="md:col-span-2">
          {activeTab === "team" ? (
            <div className="clay-card p-6 sm:p-8">
              <TeamSettingsTab />
            </div>
          ) : (
          <form id="settings-form" onSubmit={handleSave} className="clay-card p-6 sm:p-8 space-y-6">
            {/* TAB 1: Business Profile & Branding */}
            {activeTab === "profile" && (
              <div className="space-y-6 animate-in fade-in-50">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Business Profile & Branding
                  </h3>
                  <p className="text-xs text-slate-400 font-medium mt-0.5">
                    Official business details printed on top of all quotations, invoices, and receipts.
                  </p>
                </div>

                {/* Brand Assets: Logo & Authorized Signature */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-4">
                  <div className="flex items-center gap-2 border-b border-slate-200/60 pb-2">
                    <span className="clay-tag px-2 py-0.5 text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                      Document Branding
                    </span>
                    <span className="text-xs font-bold text-slate-800">
                      Business Logo & Authorized Digital Signature
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Business Logo Dropzone */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                          <ImageIcon className="h-3.5 w-3.5 text-slate-500" />
                          <span>Business Logo</span>
                        </label>
                        <span className="text-[10px] text-slate-400 font-medium">PNG, JPG, SVG</span>
                      </div>

                      {logoUrl ? (
                        <div className="flex items-center gap-3 p-3 bg-white rounded-xl border border-slate-200">
                          <div className="h-16 w-20 shrink-0 bg-slate-50 rounded-lg border border-slate-100 p-1 flex items-center justify-center overflow-hidden">
                            <img
                              src={logoUrl}
                              alt="Business Logo"
                              className="max-h-full max-w-full object-contain"
                            />
                          </div>
                          <div className="flex-1 min-w-0 space-y-1">
                            <p className="text-xs font-bold text-slate-800 truncate">Logo Uploaded</p>
                            <div className="flex items-center gap-2">
                              <label className="cursor-pointer text-[11px] font-bold text-emerald-700 hover:text-emerald-800 underline">
                                <span>Change</span>
                                <input
                                  type="file"
                                  accept="image/png, image/jpeg, image/webp, image/svg+xml"
                                  onChange={handleLogoUpload}
                                  className="hidden"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  setLogoUrl("");
                                  markDirtyAndPersist("logoUrl", "");
                                }}
                                className="text-[11px] font-bold text-rose-600 hover:text-rose-700 underline cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <label className="flex flex-col items-center justify-center p-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-white cursor-pointer transition-colors group text-center">
                          <Upload className="h-5 w-5 text-slate-400 group-hover:text-emerald-600 mb-1" />
                          <span className="text-xs font-bold text-slate-700 group-hover:text-emerald-700">
                            Upload Business Logo
                          </span>
                          <span className="text-[10px] text-slate-400 mt-0.5">Recommended max height 60px</span>
                          <input
                            type="file"
                            accept="image/png, image/jpeg, image/webp, image/svg+xml"
                            onChange={handleLogoUpload}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>

                    {/* Authorized Signature Dropzone */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                          <FileSignature className="h-3.5 w-3.5 text-slate-500" />
                          <span>Authorized Signature</span>
                        </label>
                        <span className="text-[10px] text-slate-400 font-medium">Transparent PNG</span>
                      </div>

                      {signatureUrl ? (
                        <div className="flex items-center gap-3 p-3 bg-white rounded-xl border border-slate-200">
                          <div className="h-16 w-24 shrink-0 bg-slate-50 rounded-lg border border-slate-100 p-1 flex items-center justify-center overflow-hidden">
                            <img
                              src={signatureUrl}
                              alt="Authorized Signature"
                              className="max-h-full max-w-full object-contain"
                            />
                          </div>
                          <div className="flex-1 min-w-0 space-y-1">
                            <p className="text-xs font-bold text-slate-800 truncate">Signature Uploaded</p>
                            <div className="flex items-center gap-2">
                              <label className="cursor-pointer text-[11px] font-bold text-emerald-700 hover:text-emerald-800 underline">
                                <span>Change</span>
                                <input
                                  type="file"
                                  accept="image/png, image/jpeg, image/webp"
                                  onChange={handleSignatureUpload}
                                  className="hidden"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  setSignatureUrl("");
                                  markDirtyAndPersist("signatureUrl", "");
                                }}
                                className="text-[11px] font-bold text-rose-600 hover:text-rose-700 underline cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <label className="flex flex-col items-center justify-center p-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-white cursor-pointer transition-colors group text-center">
                          <FileSignature className="h-5 w-5 text-slate-400 group-hover:text-emerald-600 mb-1" />
                          <span className="text-xs font-bold text-slate-700 group-hover:text-emerald-700">
                            Upload Signature / Stamp
                          </span>
                          <span className="text-[10px] text-slate-400 mt-0.5">Appears above Authorized Signatory</span>
                          <input
                            type="file"
                            accept="image/png, image/jpeg, image/webp"
                            onChange={handleSignatureUpload}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Business / Studio Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={businessName}
                      onChange={(e) => {
                        setBusinessName(e.target.value);
                        markDirtyAndPersist("businessName", e.target.value);
                        if (fieldErrors.businessName) setFieldErrors((p) => ({ ...p, businessName: "" }));
                      }}
                      className={cn(
                        "w-full rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all focus:outline-none focus:ring-2",
                        fieldErrors.businessName
                          ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500 focus:ring-rose-500/20"
                          : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:ring-emerald-500/20"
                      )}
                    />
                    {fieldErrors.businessName && (
                      <p className="text-[11px] font-bold text-rose-600 mt-1">{fieldErrors.businessName}</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Owner / Authorized Signatory <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={ownerName}
                      onChange={(e) => {
                        setOwnerName(e.target.value);
                        markDirtyAndPersist("ownerName", e.target.value);
                        if (fieldErrors.ownerName) setFieldErrors((p) => ({ ...p, ownerName: "" }));
                      }}
                      className={cn(
                        "w-full rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all focus:outline-none focus:ring-2",
                        fieldErrors.ownerName
                          ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500 focus:ring-rose-500/20"
                          : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:ring-emerald-500/20"
                      )}
                    />
                    {fieldErrors.ownerName && (
                      <p className="text-[11px] font-bold text-rose-600 mt-1">{fieldErrors.ownerName}</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Phone / WhatsApp Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        markDirtyAndPersist("phone", e.target.value);
                        if (fieldErrors.phone) setFieldErrors((p) => ({ ...p, phone: "" }));
                      }}
                      className={cn(
                        "w-full rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all focus:outline-none focus:ring-2",
                        fieldErrors.phone
                          ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500 focus:ring-rose-500/20"
                          : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:ring-emerald-500/20"
                      )}
                    />
                    {fieldErrors.phone && (
                      <p className="text-[11px] font-bold text-rose-600 mt-1">{fieldErrors.phone}</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Email Address <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        markDirtyAndPersist("email", e.target.value);
                        if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: "" }));
                      }}
                      className={cn(
                        "w-full rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all focus:outline-none focus:ring-2",
                        fieldErrors.email
                          ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500 focus:ring-rose-500/20"
                          : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:ring-emerald-500/20"
                      )}
                    />
                    {fieldErrors.email && (
                      <p className="text-[11px] font-bold text-rose-600 mt-1">{fieldErrors.email}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2 border-t border-slate-100">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center justify-between">
                      <span>Business GSTIN</span>
                      <span className="text-[10px] text-slate-400 font-medium lowercase">optional</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 27AAACS1429B1Z5 (Leave blank if unregistered)"
                      value={gstin}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setGstin(val);
                        markDirtyAndPersist("gstin", val);
                        if (fieldErrors.gstin) setFieldErrors((p) => ({ ...p, gstin: "" }));
                      }}
                      className={cn(
                        "w-full rounded-xl border px-4 py-2.5 text-sm font-semibold uppercase tracking-wider transition-all focus:outline-none focus:ring-2",
                        fieldErrors.gstin
                          ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500 focus:ring-rose-500/20"
                          : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:ring-emerald-500/20"
                      )}
                    />
                    {fieldErrors.gstin && (
                      <p className="text-[11px] font-bold text-rose-600 mt-1">{fieldErrors.gstin}</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Globe className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Primary Default Currency</span>
                    </label>
                    <select
                      value={defaultCurrency}
                      onChange={(e) => {
                        const val = e.target.value as CurrencyCode;
                        setDefaultCurrency(val);
                        markDirtyAndPersist("defaultCurrency", val);
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm font-semibold text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all cursor-pointer"
                    >
                      <option value="INR">₹ INR (India)</option>
                      <option value="USD">$ USD (Global / US)</option>
                      <option value="EUR">€ EUR (Europe)</option>
                      <option value="GBP">£ GBP (UK)</option>
                      <option value="AED">AED (Dubai / UAE)</option>
                      <option value="CAD">CA$ CAD (Canada)</option>
                      <option value="AUD">AU$ AUD (Australia)</option>
                      <option value="SGD">S$ SGD (Singapore)</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Official Studio / Workshop Address
                  </label>
                  <textarea
                    rows={2}
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      markDirtyAndPersist("address", e.target.value);
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all font-medium"
                  />
                </div>
              </div>
            )}

            {/* TAB 2: Document Numbering */}
            {activeTab === "numbering" && (
              <div className="space-y-6 animate-in fade-in-50">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Custom Document Numbering Sequences
                  </h3>
                  <p className="text-xs text-slate-400 font-medium mt-0.5">
                    Define custom prefixes and automated sequence numbers for quotations and tax invoices.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {/* Quotations Sequence */}
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="clay-tag px-2 py-0.5 text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        Quotations
                      </span>
                      <span className="text-xs font-bold text-slate-900">Quotation Format</span>
                    </div>
                    <div className="space-y-2">
                      <div>
                        <label className="text-[10px] font-bold uppercase text-slate-500">Prefix</label>
                        <input
                          type="text"
                          value={quotePrefix}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^a-zA-Z0-9\-_/]/g, "").toUpperCase();
                            setQuotePrefix(val);
                            markDirtyAndPersist("quotePrefix", val);
                            if (fieldErrors.quotePrefix) setFieldErrors((p) => ({ ...p, quotePrefix: "" }));
                          }}
                          className={cn(
                            "w-full rounded-xl border bg-white px-3 py-1.5 text-xs font-bold transition-all mt-1",
                            fieldErrors.quotePrefix ? "border-rose-400 text-rose-900" : "border-slate-200 text-slate-900"
                          )}
                        />
                        {fieldErrors.quotePrefix && (
                          <p className="text-[10px] font-bold text-rose-600 mt-0.5">{fieldErrors.quotePrefix}</p>
                        )}
                      </div>
                      <div>
                        <label className="text-[10px] font-bold uppercase text-slate-500">Next Number</label>
                        <input
                          type="number"
                          min="1"
                          value={quoteNext}
                          onChange={(e) => {
                            const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                            setQuoteNext(val);
                            markDirtyAndPersist("quoteNext", val);
                            if (fieldErrors.quoteNext) setFieldErrors((p) => ({ ...p, quoteNext: "" }));
                          }}
                          className={cn(
                            "w-full rounded-xl border bg-white px-3 py-1.5 text-xs font-bold transition-all mt-1",
                            fieldErrors.quoteNext ? "border-rose-400 text-rose-900" : "border-slate-200 text-slate-900"
                          )}
                        />
                        {fieldErrors.quoteNext && (
                          <p className="text-[10px] font-bold text-rose-600 mt-0.5">{fieldErrors.quoteNext}</p>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 font-medium pt-1">
                        Preview: <span className="font-bold text-slate-900">{quotePrefix}{quoteNext}</span>
                      </p>
                    </div>
                  </div>

                  {/* Invoices Sequence */}
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="clay-tag px-2 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Invoices
                      </span>
                      <span className="text-xs font-bold text-slate-900">Tax Invoice Format</span>
                    </div>
                    <div className="space-y-2">
                      <div>
                        <label className="text-[10px] font-bold uppercase text-slate-500">Prefix</label>
                        <input
                          type="text"
                          value={invPrefix}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^a-zA-Z0-9\-_/]/g, "").toUpperCase();
                            setInvPrefix(val);
                            markDirtyAndPersist("invPrefix", val);
                            if (fieldErrors.invPrefix) setFieldErrors((p) => ({ ...p, invPrefix: "" }));
                          }}
                          className={cn(
                            "w-full rounded-xl border bg-white px-3 py-1.5 text-xs font-bold transition-all mt-1",
                            fieldErrors.invPrefix ? "border-rose-400 text-rose-900" : "border-slate-200 text-slate-900"
                          )}
                        />
                        {fieldErrors.invPrefix && (
                          <p className="text-[10px] font-bold text-rose-600 mt-0.5">{fieldErrors.invPrefix}</p>
                        )}
                      </div>
                      <div>
                        <label className="text-[10px] font-bold uppercase text-slate-500">Next Number</label>
                        <input
                          type="number"
                          min="1"
                          value={invNext}
                          onChange={(e) => {
                            const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                            setInvNext(val);
                            markDirtyAndPersist("invNext", val);
                            if (fieldErrors.invNext) setFieldErrors((p) => ({ ...p, invNext: "" }));
                          }}
                          className={cn(
                            "w-full rounded-xl border bg-white px-3 py-1.5 text-xs font-bold transition-all mt-1",
                            fieldErrors.invNext ? "border-rose-400 text-rose-900" : "border-slate-200 text-slate-900"
                          )}
                        />
                        {fieldErrors.invNext && (
                          <p className="text-[10px] font-bold text-rose-600 mt-0.5">{fieldErrors.invNext}</p>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 font-medium pt-1">
                        Preview: <span className="font-bold text-slate-900">{invPrefix}{invNext}</span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: Bank & UPI QR Setup */}
            {activeTab === "bank" && (
              <div className="space-y-6 animate-in fade-in-50">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Bank Account & Dynamic UPI QR Code
                  </h3>
                  <p className="text-xs text-slate-400 font-medium mt-0.5">
                    This UPI ID and Bank Account will be automatically printed on customer invoices for instant payments.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-start">
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        UPI ID / VPA <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. royalevents@okhdfcbank"
                        value={upiId}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\s+/g, "").toLowerCase();
                          setUpiId(val);
                          markDirtyAndPersist("upiId", val);
                          if (fieldErrors.upiId) setFieldErrors((p) => ({ ...p, upiId: "" }));
                        }}
                        className={cn(
                          "w-full rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all focus:outline-none focus:ring-2",
                          fieldErrors.upiId
                            ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500 focus:ring-rose-500/20"
                            : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:ring-emerald-500/20"
                        )}
                      />
                      {fieldErrors.upiId && (
                        <p className="text-[11px] font-bold text-rose-600 mt-1">{fieldErrors.upiId}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Account Holder / Beneficiary Name
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Pramod Das or Acme Enterprises"
                        value={accountHolderName}
                        onChange={(e) => {
                          setAccountHolderName(e.target.value);
                          markDirtyAndPersist("accountHolderName", e.target.value);
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm font-semibold text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                      />
                      <p className="text-[11px] text-slate-400 font-medium">
                        Exact name registered with bank for IMPS / NEFT / RTGS transfers.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Bank Name
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. HDFC Bank, ICICI Bank, SBI"
                        value={bankName}
                        onChange={(e) => {
                          setBankName(e.target.value);
                          markDirtyAndPersist("bankName", e.target.value);
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm font-semibold text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          Account Number
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. 50100234567890"
                          value={accountNumber}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[\s-]/g, "");
                            setAccountNumber(val);
                            markDirtyAndPersist("accountNumber", val);
                            if (fieldErrors.accountNumber) setFieldErrors((p) => ({ ...p, accountNumber: "" }));
                          }}
                          className={cn(
                            "w-full rounded-xl border px-3 py-2 text-xs font-semibold transition-all focus:outline-none",
                            fieldErrors.accountNumber
                              ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500"
                              : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500"
                          )}
                        />
                        {fieldErrors.accountNumber && (
                          <p className="text-[10px] font-bold text-rose-600 mt-0.5">{fieldErrors.accountNumber}</p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          IFSC Code
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. HDFC0001234"
                          value={ifscCode}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\s+/g, "").toUpperCase();
                            setIfscCode(val);
                            markDirtyAndPersist("ifscCode", val);
                            if (fieldErrors.ifscCode) setFieldErrors((p) => ({ ...p, ifscCode: "" }));
                          }}
                          className={cn(
                            "w-full rounded-xl border px-3 py-2 text-xs font-semibold uppercase transition-all focus:outline-none",
                            fieldErrors.ifscCode
                              ? "border-rose-400 bg-rose-50/30 text-slate-900 focus:border-rose-500"
                              : "border-slate-200 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500"
                          )}
                        />
                        {fieldErrors.ifscCode && (
                          <p className="text-[10px] font-bold text-rose-600 mt-0.5">{fieldErrors.ifscCode}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Live UPI QR Code Card */}
                  <div className="clay-card p-5 text-center bg-gradient-to-br from-emerald-50/40 via-white to-teal-50/20 flex flex-col items-center justify-center space-y-3">
                    <span className="clay-tag px-2.5 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                      Live Invoice QR & Bank Preview
                    </span>

                    {liveQrImageUrl ? (
                      <div className="relative h-36 w-36 bg-white rounded-2xl border-2 border-emerald-500/30 p-2 shadow-sm flex items-center justify-center group overflow-hidden">
                        <img
                          src={liveQrImageUrl}
                          alt="Live Scannable UPI QR Code"
                          className="h-full w-full object-contain"
                        />
                        <div className="absolute inset-x-0 bottom-0 bg-emerald-600/95 py-0.5 text-[9px] font-bold text-white text-center tracking-wider uppercase">
                          Scannable QR
                        </div>
                      </div>
                    ) : (
                      <div className="h-36 w-36 bg-slate-100/80 rounded-2xl border-2 border-dashed border-slate-300 p-3 flex flex-col items-center justify-center text-center">
                        <QrCode className="h-10 w-10 text-slate-400 mb-1 opacity-60" />
                        <span className="text-[10px] font-bold text-slate-500">
                          Enter UPI ID to generate
                        </span>
                      </div>
                    )}

                    {liveQrImageUrl ? (
                      <div className="space-y-1">
                        <div className="text-xs font-bold text-slate-800">
                          <span className="text-slate-500">UPI: </span>
                          <span className="text-emerald-700 font-mono bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200/60 font-bold">{upiId}</span>
                        </div>
                        <p className="text-[10px] text-emerald-700 font-semibold bg-emerald-50/70 border border-emerald-200/50 rounded-lg px-2.5 py-1 text-center">
                          Scan with PhonePe / GPay to test
                        </p>
                      </div>
                    ) : (
                      <div className="text-xs font-bold text-slate-400">
                        <span>UPI: </span>
                        <span className="text-slate-500 italic">Not configured</span>
                      </div>
                    )}

                    {/* Bank preview details */}
                    <div className="w-full rounded-xl bg-white/80 border border-slate-200/70 p-3 text-left space-y-1.5 text-[11px]">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-medium">Beneficiary:</span>
                        <span className="font-bold text-slate-800 truncate max-w-[150px]">
                          {accountHolderName || businessName || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-medium">Bank:</span>
                        <span className="font-semibold text-slate-800">{bankName || "—"}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-medium">A/C:</span>
                        <span className="font-mono font-bold text-slate-800">{accountNumber || "—"}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-medium">IFSC:</span>
                        <span className="font-mono font-bold text-slate-800">{ifscCode || "—"}</span>
                      </div>
                    </div>

                    <p className="text-[10px] text-slate-400 font-medium max-w-xs">
                      {liveQrImageUrl
                        ? "This exact QR code & bank details will appear at the bottom of your customer invoices."
                        : "Enter your UPI ID / VPA on the left to preview your live payment QR code."}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: GST & Tax Rules */}
            {activeTab === "tax" && (
              <div className="space-y-6 animate-in fade-in-50">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-slate-900">
                    GST & Tax Invoicing Rules
                  </h3>
                  <p className="text-xs text-slate-400 font-medium mt-0.5">
                    GST calculations are 100% optional. Businesses can operate with or without tax rules enabled.
                  </p>
                </div>

                <div className="space-y-4">
                  <label className="flex items-start gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80 cursor-pointer hover:bg-slate-100/60 transition-all">
                    <input
                      type="checkbox"
                      checked={enableGstByDefault}
                      onChange={(e) => {
                        setEnableGstByDefault(e.target.checked);
                        markDirtyAndPersist("enableGstByDefault", e.target.checked);
                      }}
                      className="rounded text-emerald-600 h-4 w-4 mt-0.5 cursor-pointer"
                    />
                    <div>
                      <span className="text-xs font-bold text-slate-900 block">
                        Enable GST by Default on New Quotations & Invoices
                      </span>
                      <span className="text-[11px] text-slate-400 font-medium block mt-0.5">
                        When checked, a default {defaultTaxRate}% GST calculation is pre-selected (you can still toggle it off anytime).
                      </span>
                    </div>
                  </label>

                  {/* Default GST Slab selection */}
                  {enableGstByDefault && (
                    <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200/60 space-y-2 animate-in fade-in-50">
                      <label className="text-xs font-bold text-emerald-900 block">
                        Default GST Rate (%)
                      </label>
                      <div className="grid grid-cols-4 gap-2">
                        {[5, 12, 18, 28].map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => {
                              setDefaultTaxRate(rate);
                              markDirtyAndPersist("defaultTaxRate", rate);
                            }}
                            className={cn(
                              "min-h-[42px] py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center transition-all cursor-pointer border shadow-2xs",
                              defaultTaxRate === rate
                                ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                                : "bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:text-emerald-800"
                            )}
                          >
                            {rate}% GST
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5 pt-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Standard Default Terms & Conditions
                      </label>
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                        Auto-Fills on New Quotes & Invoices
                      </span>
                    </div>
                    <textarea
                      rows={5}
                      value={defaultTerms}
                      onChange={(e) => {
                        setDefaultTerms(e.target.value);
                        markDirtyAndPersist("defaultTerms", e.target.value);
                      }}
                      placeholder="e.g. 1. 50% advance required to confirm booking.&#10;2. Balance due within 14 days of invoice."
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs sm:text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-medium leading-relaxed resize-none shadow-2xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: WhatsApp Reminder Templates */}
            {activeTab === "reminders" && (
              <div className="space-y-6 animate-in fade-in-50">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-base font-bold text-slate-900">
                    1-Click WhatsApp Reminder Template
                  </h3>
                  <p className="text-xs text-slate-400 font-medium mt-0.5">
                    Customize the automated message sent when you click &ldquo;Send Reminder&rdquo; on overdue invoices or client profiles.
                  </p>
                </div>

                {/* Ready Presets */}
                <div className="space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                    Quick Template Presets
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    {[
                      {
                        name: "Friendly Nudge",
                        template:
                          "Hello {client_name}, this is a friendly reminder from {business_name} regarding pending invoice #{invoice_num} for {balance_due}. Kindly arrange for settlement at your earliest convenience: {pay_link}. Thank you!",
                      },
                      {
                        name: "Formal Business",
                        template:
                          "Dear {client_name}, this is to inform you that invoice #{invoice_num} with {business_name} has an outstanding balance of {balance_due}. Please click {pay_link} to settle. Regards.",
                      },
                      {
                        name: "Urgent Overdue",
                        template:
                          "Urgent: {client_name}, invoice #{invoice_num} for {balance_due} is now overdue with {business_name}. Kindly settle immediately via {pay_link} to avoid service disruption.",
                      },
                    ].map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setReminderTemplate(preset.template);
                          markDirtyAndPersist("reminderTemplate", preset.template);
                        }}
                        className="clay-pill px-3.5 py-2 min-h-[36px] inline-flex items-center text-xs font-bold text-slate-700 hover:text-emerald-800 hover:bg-emerald-50/80 border border-slate-200 transition-all cursor-pointer shadow-2xs"
                      >
                        ⚡ {preset.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        WhatsApp Message Template
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          const def =
                            "Hello {client_name}, this is a friendly reminder from {business_name} regarding pending invoice #{invoice_num} for {balance_due}. Kindly arrange for settlement at your earliest convenience: {pay_link}. Thank you!";
                          setReminderTemplate(def);
                          markDirtyAndPersist("reminderTemplate", def);
                        }}
                        className="text-[11px] text-slate-400 hover:text-emerald-700 font-bold underline cursor-pointer"
                      >
                        Reset to Default
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={reminderTemplate}
                      onChange={(e) => {
                        setReminderTemplate(e.target.value);
                        markDirtyAndPersist("reminderTemplate", e.target.value);
                      }}
                      placeholder="Type your WhatsApp reminder template..."
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs sm:text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-medium leading-relaxed resize-none shadow-2xs"
                    />
                  </div>

                  {/* Clickable Dynamic Tags */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Click to insert dynamic variables:
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[
                        { tag: "{client_name}", desc: "Client's Name" },
                        { tag: "{business_name}", desc: "Your Studio Name" },
                        { tag: "{invoice_num}", desc: "Invoice Number" },
                        { tag: "{balance_due}", desc: "Pending Amount" },
                        { tag: "{pay_link}", desc: "1-Click Pay URL" },
                      ].map(({ tag, desc }) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => {
                            const updated = reminderTemplate ? `${reminderTemplate.trim()} ${tag}` : tag;
                            setReminderTemplate(updated);
                            markDirtyAndPersist("reminderTemplate", updated);
                          }}
                          title={`Click to insert ${desc}`}
                          className="clay-tag px-3 py-1.5 min-h-[38px] text-xs font-mono font-bold bg-slate-50 hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200 hover:border-emerald-300 transition-all cursor-pointer shadow-2xs active:scale-95 inline-flex items-center"
                        >
                          + {tag}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Dynamic Real-Time Live Preview */}
                  <div className="p-4 rounded-2xl bg-teal-50/70 border border-teal-200/80 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase font-bold text-teal-800 tracking-wider flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-teal-500 animate-pulse" />
                        <span>Live WhatsApp Customer Preview</span>
                      </span>
                      <span className="text-[10px] text-teal-600 font-bold">
                        Formatted in real-time
                      </span>
                    </div>
                    <div className="bg-white/80 rounded-xl p-3 border border-teal-100 text-xs sm:text-sm text-slate-800 font-medium leading-relaxed whitespace-pre-wrap">
                      {(
                        reminderTemplate ||
                        "Hello {client_name}, this is a friendly reminder from {business_name} regarding pending invoice #{invoice_num} for {balance_due}. Kindly arrange for settlement at your earliest convenience: {pay_link}. Thank you!"
                      )
                        .replace(/\{client_name\}/gi, "Rahul Sharma")
                        .replace(/\{business_name\}/gi, businessName || "Royal Events")
                        .replace(/\{invoice_num\}/gi, "INV-1024")
                        .replace(/\{balance_due\}/gi, "₹60,000")
                        .replace(/\{pay_link\}/gi, "https://billease.app/pay/inv_1024")}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Bottom Actions */}
            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-5 border-t border-slate-100">
              <button
                type="submit"
                disabled={isSaving}
                className="clay-btn-emerald w-full sm:w-auto inline-flex items-center justify-center gap-2 h-11 px-6 font-bold text-xs sm:text-sm rounded-2xl cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shadow-md"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                    <span>Saving Settings...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" />
                    <span>Save Settings Changes</span>
                  </>
                )}
              </button>
            </div>
          </form>
          )}
        </div>
      </div>

      {/* Mobile Sticky Floating Save Bar (Visible only on mobile screens with iOS home-indicator padding) */}
      <div className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 px-4 pt-3 pb-safe shadow-2xl flex items-center justify-between gap-3 animate-in slide-in-from-bottom duration-200">
        <div className="flex items-center gap-2 min-w-0">
          {isDirty ? (
            <span className="flex items-center gap-1.5 text-xs font-bold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200/80 shrink-0">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              <span>Unsaved Edits</span>
            </span>
          ) : (
            <span className="text-xs font-semibold text-slate-500 truncate">
              All settings synced
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={isSaving}
          onClick={() => {
            const form = document.getElementById("settings-form") as HTMLFormElement;
            if (form) {
              form.requestSubmit();
            }
          }}
          className="clay-btn-emerald shrink-0 inline-flex items-center justify-center gap-2 h-11 min-h-[44px] px-5 font-bold text-xs rounded-xl cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shadow-md app-press"
        >
          {isSaving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-white" />
              <span>Saving...</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4" />
              <span>Save Changes</span>
            </>
          )}
        </button>
      </div>

      <UnsavedChangesDialog
        isOpen={showWarningModal}
        onConfirmLeave={confirmLeave}
        onCancel={cancelLeave}
        documentType="settings changes"
      />
    </div>
  );
}
