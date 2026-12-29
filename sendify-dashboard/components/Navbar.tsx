"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { UserButton, useUser } from "@clerk/nextjs"
import { LayoutDashboard } from "lucide-react"

export default function Navbar() {
  const [scrollProgress, setScrollProgress] = useState(0)
  const { user } = useUser()

  useEffect(() => {
    const handleScroll = () => setScrollProgress(Math.min(Math.max(window.scrollY / 240, 0), 1))
    handleScroll()
    window.addEventListener("scroll", handleScroll, { passive: true })
    return () => window.removeEventListener("scroll", handleScroll)
  }, [])

  const blurPx = 4 + scrollProgress * 24
  const bgAlpha = scrollProgress * 0.35

  return (
    <header className="fixed inset-x-0 top-0 z-50 flex justify-center px-2 pt-3 sm:px-4">
      <div className="relative flex h-16 w-full max-w-5xl items-center px-3 sm:px-6 lg:px-10">
        {/* Chrome layer */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-2xl border border-white/10 shadow-2xl"
          style={{
            opacity: scrollProgress,
            backdropFilter: `blur(${blurPx}px)`,
            WebkitBackdropFilter: `blur(${blurPx}px)`,
            backgroundColor: `rgba(13,13,15,${bgAlpha})`,
          }}
        />

        {/* Content */}
        <div className="relative z-10 flex h-full w-full items-center justify-between gap-2">
          {/* Logo */}
          <Link href="/" className="group flex min-h-11 shrink-0 items-center gap-2 sm:gap-3">
            <div aria-hidden="true" className="w-9 h-9 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-lg flex items-center justify-center text-black font-bold text-lg group-hover:scale-105 transition-transform duration-300">
              S
            </div>
            <span className="text-lg font-bold gradient-text">Sendify</span>
          </Link>

          {/* Actions */}
          <div className="flex shrink-0 items-center gap-1 whitespace-nowrap sm:gap-3">
            {user ? (
              <>
                <Link
                  href="/onboarding"
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] px-3 text-sm font-semibold text-black transition-all duration-300 hover:scale-[1.02] hover:shadow-lg hover:shadow-[#FF4D00]/25 active:scale-[0.98] sm:px-5"
                >
                  <LayoutDashboard size={15} aria-hidden="true" />
                  <span className="hidden sm:inline">Dashboard</span>
                  <span className="inline sm:hidden">App</span>
                </Link>
                <UserButton
                  appearance={{
                    elements: {
                      avatarBox: "w-9 h-9 border-2 border-white/10 rounded-full",
                    },
                  }}
                />
              </>
            ) : (
              <>
                <Link
                  href="/sign-in"
                  className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-white/70 transition-colors duration-300 hover:bg-white/5 hover:text-white sm:px-5"
                >
                  Log in
                </Link>
                <Link
                  href="/sign-up"
                  className="inline-flex min-h-11 items-center rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] px-3 text-sm font-semibold text-black transition-all duration-300 hover:scale-[1.02] hover:shadow-lg hover:shadow-[#FF4D00]/25 active:scale-[0.98] sm:px-5"
                >
                  Sign up
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
