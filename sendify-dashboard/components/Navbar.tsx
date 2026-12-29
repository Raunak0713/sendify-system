"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { UserButton, useUser } from "@clerk/nextjs"
import { LayoutDashboard } from "lucide-react"

export default function Navbar() {
  const [scrollY, setScrollY] = useState(0)
  const { user } = useUser()

  useEffect(() => {
    const handleScroll = () => setScrollY(window.scrollY)
    window.addEventListener("scroll", handleScroll, { passive: true })
    return () => window.removeEventListener("scroll", handleScroll)
  }, [])

  // progress 0→1 over scroll 0→240px (40% faster)
  const p = Math.min(Math.max(scrollY / 240, 0), 1)

  // At p=0: full width. At p=1: 64rem centered.
  const maxWidth = `calc(64rem + (100vw - 64rem) * ${1 - p})`

  // Base padding so it never hugs the edges + extra that grows with scroll
  const sidePad = `${2.5 + p * 1}rem`
  const topPad = `${0.75 + p * 1}rem`

  // Chrome layer fades in
  const chromeOpacity = p
  const blurPx = 4 + p * 24
  const bgAlpha = p * 0.35

  return (
    <header className="fixed top-0 left-0 right-0 z-50 flex justify-center" style={{ paddingTop: topPad }}>
      <div
        className="relative flex items-center justify-between px-6 h-16"
        style={{
          width: "100%",
          maxWidth,
          paddingLeft: sidePad,
          paddingRight: sidePad,
        }}
      >
        {/* Chrome layer */}
        <div
          className="absolute inset-0 rounded-2xl border border-white/10 shadow-2xl"
          style={{
            opacity: chromeOpacity,
            backdropFilter: `blur(${blurPx}px)`,
            WebkitBackdropFilter: `blur(${blurPx}px)`,
            backgroundColor: `rgba(13,13,15,${bgAlpha})`,
          }}
        />

        {/* Content */}
        <div className="relative z-10 flex items-center justify-between w-full h-full">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-3 group">
            <div className="w-9 h-9 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-lg flex items-center justify-center text-black font-bold text-lg group-hover:scale-105 transition-transform duration-300">
              S
            </div>
            <span className="text-lg font-bold gradient-text">Sendify</span>
          </Link>

          {/* Actions */}
          <div className="flex items-center gap-3">
            {user ? (
              <>
                <Link
                  href="/onboarding"
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold text-sm hover:shadow-lg hover:shadow-[#FF4D00]/25 hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
                >
                  <LayoutDashboard size={15} />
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
                  className="px-5 py-2 rounded-full text-sm font-medium text-white/70 hover:text-white hover:bg-white/5 transition-all duration-300"
                >
                  Log in
                </Link>
                <Link
                  href="/sign-up"
                  className="px-5 py-2 rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold text-sm hover:shadow-lg hover:shadow-[#FF4D00]/25 hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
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
