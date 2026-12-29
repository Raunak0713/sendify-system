"use client"

import { SidebarInset, SidebarProvider, SidebarTrigger } from "../../../components/ui/sidebar"
import { AppSidebar } from "../../../components/app-sidebar"
import { ErrorBoundary } from "../../../components/ErrorBoundary"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider className="dark">
      <AppSidebar />
      <SidebarInset>
        <header className="flex h-14 items-center gap-2 border-b border-white/5 bg-[#0d0d0f] px-4">
          <SidebarTrigger className="text-[#9A9A9A] hover:text-white transition-colors" aria-label="Toggle sidebar" />
          <div className="h-4 w-px bg-white/10" />
          <span className="text-sm font-medium text-white/70">Sendify Dashboard</span>
        </header>
        <div className="flex-1 overflow-auto">
          <ErrorBoundary>{children}</ErrorBoundary>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
