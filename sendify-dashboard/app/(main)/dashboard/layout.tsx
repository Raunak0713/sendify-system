"use client"

import { usePathname } from "next/navigation"
import { useCallback, useEffect, useRef, type ReactNode } from "react"
import { SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from "../../../components/ui/sidebar"
import { AppSidebar } from "../../../components/app-sidebar"
import { ErrorBoundary } from "../../../components/ErrorBoundary"

function focusPageHeading(content: HTMLElement) {
  const heading = content.querySelector<HTMLElement>("h1") ?? content.querySelector<HTMLElement>("h2")
  if (!heading) return false

  heading.tabIndex = -1
  heading.focus()
  return true
}

function DashboardChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { openMobile, setOpenMobile } = useSidebar()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const contentRef = useRef<HTMLElement>(null)
  const pendingNavigation = useRef<{ from: string; to: string; sheetClosed: boolean } | null>(null)
  const headingObserver = useRef<MutationObserver | null>(null)

  const focusDestination = useCallback(() => {
    const navigation = pendingNavigation.current
    const content = contentRef.current
    if (!navigation?.sheetClosed || navigation.to !== pathname || !content) return false

    pendingNavigation.current = null
    headingObserver.current?.disconnect()
    content.scrollTop = 0
    if (!focusPageHeading(content)) {
      content.focus()
      // A route may show a loading state while its data is still arriving.
      const observer = new MutationObserver(() => {
        if (document.activeElement !== content || focusPageHeading(content)) observer.disconnect()
      })
      observer.observe(content, { childList: true, subtree: true })
      headingObserver.current = observer
    }
    return true
  }, [pathname])

  useEffect(() => () => headingObserver.current?.disconnect(), [pathname])

  useEffect(() => {
    const navigation = pendingNavigation.current
    if (!navigation) return

    if (openMobile || (pathname !== navigation.from && pathname !== navigation.to)) {
      pendingNavigation.current = null
    } else if (navigation.sheetClosed && pathname === navigation.to) {
      if (document.activeElement === triggerRef.current || document.activeElement === document.body) {
        focusDestination()
      } else {
        pendingNavigation.current = null
      }
    }
  }, [focusDestination, openMobile, pathname])

  function navigateFromSidebar(href: string) {
    pendingNavigation.current = { from: pathname, to: href, sheetClosed: false }
    setOpenMobile(false)
  }

  function handleSidebarClose(event: Event) {
    event.preventDefault()
    if (pendingNavigation.current) pendingNavigation.current.sheetClosed = true
    if (!focusDestination()) triggerRef.current?.focus()
  }

  return (
    <>
      <a
        href="#dashboard-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-[#1A1A1D] focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to main content
      </a>
      <AppSidebar onMobileNavigate={navigateFromSidebar} onMobileCloseAutoFocus={handleSidebarClose} />
      <SidebarInset className="min-w-0">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/5 bg-[#0d0d0f] px-4">
          <SidebarTrigger
            ref={triggerRef}
            className="text-[#9A9A9A] hover:text-white transition-colors"
            aria-label="Toggle sidebar"
          />
          <div className="h-4 w-px bg-white/10" />
          <span className="text-sm font-medium text-white/70">Sendify Dashboard</span>
        </header>
        <main ref={contentRef} id="dashboard-content" tabIndex={-1} className="min-h-0 flex-1 overflow-auto">
          <ErrorBoundary>{children}</ErrorBoundary>
        </main>
      </SidebarInset>
    </>
  )
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider className="dark h-dvh">
      <DashboardChrome>{children}</DashboardChrome>
    </SidebarProvider>
  )
}
