"use client"

import { UserButton } from "@clerk/nextjs"
import { SquareTerminal, CreditCard, LayoutDashboard, FlaskConical } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "../lib/utils"
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail, useSidebar } from "./ui/sidebar"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip"

const navItems = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { title: "Projects", url: "/dashboard/projects", icon: SquareTerminal },
  { title: "Playground", url: "/dashboard/playground", icon: FlaskConical },
  { title: "Billing", url: "/dashboard/billing", icon: CreditCard },
]

export function AppSidebar({
  onMobileNavigate,
  ...props
}: React.ComponentProps<typeof Sidebar> & { onMobileNavigate?: (href: string) => void }) {
  const pathname = usePathname().replace(/\/$/, "")
  const { isMobile, state } = useSidebar()
  const collapsed = !isMobile && state === "collapsed"

  return (
    <Sidebar collapsible="icon" {...props} className="border-r border-white/5 bg-[#0d0d0f]">
      <SidebarHeader>
        <Link
          href="/"
          aria-label="Sendify home"
          onNavigate={isMobile ? () => onMobileNavigate?.("/") : undefined}
          className={cn("flex items-center gap-3 px-4 py-3", collapsed && "justify-center px-0")}
        >
          <div
            aria-hidden="true"
            className="w-8 h-8 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-lg flex items-center justify-center text-black font-bold text-sm shrink-0"
          >
            S
          </div>
          {!collapsed && <span className="font-bold text-base gradient-text">Sendify</span>}
        </Link>
      </SidebarHeader>

      <SidebarContent>
        <nav className="flex flex-col gap-1 px-3 py-2">
          {navItems.map((item) => {
            const Icon = item.icon
            const currentPage = pathname === item.url
            const currentSection = item.url !== "/dashboard" && pathname.startsWith(`${item.url}/`)
            const link = (
              <Link
                key={item.url}
                href={item.url}
                onNavigate={isMobile ? () => onMobileNavigate?.(item.url) : undefined}
                aria-label={collapsed ? item.title : undefined}
                aria-current={currentPage ? "page" : currentSection ? "location" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-lg text-sm font-medium transition-all",
                  collapsed ? "justify-center p-2" : "px-3 py-2",
                  currentPage || currentSection
                    ? "bg-gradient-to-r from-[#FF4D00]/15 to-[#FFC700]/15 text-white"
                    : "text-[#9A9A9A] hover:text-white hover:bg-white/5",
                )}
              >
                <Icon aria-hidden="true" className="w-5 h-5 shrink-0" />
                {!collapsed && <span>{item.title}</span>}
              </Link>
            )
            return collapsed ? (
              <TooltipProvider key={item.url}>
                <Tooltip delayDuration={0}>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent
                    side="right"
                    className="bg-[#1A1A1D] border border-white/10 text-white text-xs rounded-lg px-3 py-1.5"
                  >
                    {item.title}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : (
              link
            )
          })}
        </nav>
      </SidebarContent>

      <SidebarFooter className="border-t border-white/5 p-4">
        <div className={cn("flex", collapsed && "justify-center")}>
          <UserButton
            appearance={{
              elements: {
                avatarBox: "w-8 h-8 border border-white/10 rounded-lg",
              },
            }}
          />
        </div>
      </SidebarFooter>

      {!isMobile && <SidebarRail />}
    </Sidebar>
  )
}
