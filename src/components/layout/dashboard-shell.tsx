"use client";

import React, { useState, createContext, useContext } from "react";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { MobileBottomBar } from "./mobile-bottom-bar";
import { TrialNotificationBanner } from "./trial-notification-banner";
import { RouteGuard } from "./route-guard";
import { PaywallModal } from "./paywall-modal";
import { ImpersonationBanner } from "./impersonation-banner";
import { GlobalAnnouncementBanner } from "./global-announcement-banner";
import { cn } from "@/lib/utils";

interface LayoutContextType {
  isSidebarCollapsed: boolean;
  setIsSidebarCollapsed: (collapsed: boolean | ((prev: boolean) => boolean)) => void;
  isMobileNavOpen: boolean;
  setIsMobileNavOpen: (open: boolean) => void;
}

const LayoutContext = createContext<LayoutContextType | undefined>(undefined);

export function useLayoutState() {
  const context = useContext(LayoutContext);
  if (!context) {
    throw new Error("useLayoutState must be used within DashboardShell");
  }
  return context;
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);

  return (
    <LayoutContext.Provider
      value={{
        isSidebarCollapsed,
        setIsSidebarCollapsed,
        isMobileNavOpen,
        setIsMobileNavOpen,
      }}
    >
      <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-[#f8fafc] text-slate-900 antialiased font-sans print:bg-white print:min-h-0 print:overflow-visible print:w-auto print:max-w-none">
        {/* Sidebar */}
        <div className="print:hidden">
          <Sidebar />
        </div>

        {/* Main Content Wrapper */}
        <div
          className={cn(
            "flex flex-col min-h-screen w-full max-w-[100vw] overflow-x-clip transition-all duration-300 ease-in-out print:min-h-0 print:pl-0 print:m-0 print:overflow-visible print:w-auto print:max-w-none",
            isSidebarCollapsed ? "lg:pl-20" : "lg:pl-64"
          )}
        >
          <div className="sticky top-0 z-30 print:hidden">
            <ImpersonationBanner />
            <GlobalAnnouncementBanner />
            <Header />
            <TrialNotificationBanner />
          </div>
          <main className="flex-1 p-3 sm:p-6 lg:p-8 pb-32 sm:pb-24 lg:pb-8 pb-safe max-w-7xl w-full mx-auto print:p-0 print:m-0 print:max-w-none print:overflow-visible">
            <RouteGuard>{children}</RouteGuard>
            {/* Dedicated mobile bottom safety spacer so cards/action-buttons never clip under bottom bars */}
            <div className="h-28 pb-safe lg:hidden pointer-events-none print:hidden" aria-hidden="true" />
          </main>
        </div>

        {/* Global Action Paywall Modal */}
        <PaywallModal />

        {/* Mobile Bottom Navigation Bar */}
        <MobileBottomBar />
      </div>
    </LayoutContext.Provider>
  );
}
