"use client"

import { UserButton } from "@clerk/nextjs"
import { CreditCard, House, Layers, PanelLeft, Play } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "../lib/utils"
import { Logo } from "./Logo"
import { Button } from "./ui/button"
import { tones, type Tone } from "./ui/card"
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail, useSidebar } from "./ui/sidebar"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip"

const navItems: { title: string; url: string; icon: typeof House; tone: Tone }[] = [
  { title: "Overview", url: "/dashboard", icon: House, tone: "sky" },
  { title: "Projects", url: "/dashboard/projects", icon: Layers, tone: "mint" },
  { title: "Playground", url: "/dashboard/playground", icon: Play, tone: "lavender" },
  { title: "Billing", url: "/dashboard/billing", icon: CreditCard, tone: "peach" },
]

// The account button is Clerk's own, so its arrow has to be a background.
const chevron = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#111514" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
)}")`

export function AppSidebar({
  onMobileNavigate,
  ...props
}: React.ComponentProps<typeof Sidebar> & { onMobileNavigate?: (href: string) => void }) {
  const pathname = usePathname().replace(/\/$/, "")
  const { isMobile, state, toggleSidebar } = useSidebar()
  const collapsed = !isMobile && state === "collapsed"

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader className={cn("flex-row items-center justify-between px-4 pt-5 pb-6", collapsed && "flex-col px-0")}>
        <Link
          href="/"
          aria-label="Sendify home"
          onNavigate={isMobile ? () => onMobileNavigate?.("/") : undefined}
          className="flex min-h-11 items-center rounded-control px-1"
        >
          <Logo compact={collapsed} />
        </Link>
        {!isMobile && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
            className="text-soft"
          >
            <PanelLeft aria-hidden="true" />
          </Button>
        )}
      </SidebarHeader>

      <SidebarContent>
        <nav aria-label="Dashboard" className="flex flex-col gap-2 px-2.5 py-1">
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
                  "flex h-13 items-center gap-4 rounded-control border-2 border-transparent text-lg font-semibold",
                  collapsed ? "justify-center" : "px-4",
                  currentPage || currentSection ? `border-ink ${tones[item.tone]}` : "hover:bg-ink/5",
                )}
              >
                <Icon aria-hidden="true" className="size-6 shrink-0" />
                {!collapsed && <span>{item.title}</span>}
              </Link>
            )
            return collapsed ? (
              <TooltipProvider key={item.url}>
                <Tooltip delayDuration={0}>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent side="right" sideOffset={6}>{item.title}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : (
              link
            )
          })}
        </nav>
      </SidebarContent>

      <SidebarFooter className={cn("p-4", collapsed && "items-center px-0")}>
        <UserButton
          showName={!collapsed}
          appearance={{
            elements: collapsed ? {
              avatarBox: { width: "2.5rem", height: "2.5rem", border: "2px solid #111514" },
            } : {
              rootBox: { width: "100%" },
              userButtonTrigger: {
                width: "100%",
                minHeight: "3rem",
                padding: "0.5rem 2.5rem 0.5rem 0.875rem",
                border: "2px solid #111514 !important",
                borderRadius: "9px",
                boxShadow: "none !important",
                background: `${chevron} no-repeat right 0.875rem center / 1.25rem`,
                "&:hover": { backgroundColor: "#fbd4bb" },
                "&:focus-visible": { outline: "3px solid #1f4fd8", outlineOffset: "3px", boxShadow: "none" },
              },
              userButtonBox: { width: "100%", flexDirection: "row-reverse", justifyContent: "flex-end", gap: "0.625rem" },
              userButtonOuterIdentifier: {
                padding: 0, color: "#111514", fontSize: "1.0625rem", fontWeight: 600,
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              },
            },
          }}
        />
      </SidebarFooter>

      {!isMobile && <SidebarRail />}
    </Sidebar>
  )
}
