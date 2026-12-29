"use client"

import Link from "next/link"
import { ArrowRight, Bolt, Palette, Smartphone, Crosshair, BarChart3, Radio } from "lucide-react"

const features = [
  { title: "Instant Delivery", description: "Send notifications in real-time with no delays.", icon: Bolt },
  { title: "Customizable UI", description: "Fully customize notifications to match your brand.", icon: Palette },
  { title: "Multi-platform", description: "Works seamlessly across web, mobile, and desktop.", icon: Smartphone },
  { title: "User Targeting", description: "Send notifications to specific users or segments.", icon: Crosshair },
  { title: "Analytics", description: "Track delivery, open rates, and engagement.", icon: BarChart3 },
  { title: "Real-time WebSockets", description: "Powered by WebSockets for instant updates.", icon: Radio },
]

export default function HeroSection() {
  return (
    <section className="relative min-h-screen flex flex-col items-center justify-center px-6 pt-52 pb-20 overflow-hidden">
      {/* Background — subtle, like billing page's minimal vibe */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-1/4 -left-32 w-[500px] h-[500px] bg-gradient-to-r from-[#FF4D00]/8 to-transparent rounded-full blur-[120px]" />
        <div className="absolute bottom-1/4 -right-32 w-[400px] h-[400px] bg-gradient-to-l from-[#FFC700]/5 to-transparent rounded-full blur-[100px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-gradient-to-br from-[#FF4D00]/3 via-transparent to-[#FFC700]/3 rounded-full blur-[150px]" />
      </div>

      <div className="max-w-5xl mx-auto text-center relative z-10 space-y-10">
        {/* Badge — understated */}
        <div className="animate-fade-in">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-white/[0.06] bg-[#0d0d0f] text-[#9A9A9A] text-xs md:text-sm font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-white/30" />
            Real-time notifications for Next.js & React
          </div>
        </div>

        {/* Heading */}
        <div className="animate-fade-in-up delay-75">
          <h1 className="text-4xl md:text-6xl lg:text-7xl font-bold tracking-tight">
            Elevate User Experience with <span className="gradient-text">Sendify</span>
          </h1>
        </div>

        <p className="text-lg md:text-xl text-[#9A9A9A] max-w-3xl mx-auto leading-relaxed animate-fade-in-up delay-150">
          A lightweight, customizable notification library that seamlessly integrates with React and Next.js
          applications.
        </p>

        {/* CTA */}
        <div className="flex flex-wrap items-center justify-center gap-4 animate-fade-in-up delay-225">
          <Link
            href="/onboarding"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold hover:shadow-lg hover:shadow-[#FF4D00]/30 hover:scale-[1.02] active:scale-[0.98] transition-all"
          >
            Get Started
            <ArrowRight size={16} />
          </Link>
          <Link
            href="https://docs.sendify.100xbuild.com"
            target="_blank"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full border border-white/10 text-white/80 font-medium hover:bg-white/5 hover:text-white transition-all"
          >
            Documentation
          </Link>
        </div>
      </div>

      {/* Features — billing page style */}
      <div className="w-full mt-36 max-w-6xl mx-auto px-6 relative z-10 space-y-10">
        <div className="animate-fade-in-up delay-300">
          <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest text-center">
            Everything you need
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {features.map((feature, i) => {
            const Icon = feature.icon
            const delay = 350 + i * 60
            return (
              <div
                key={feature.title}
                className="rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-6 animate-fade-in-up"
                style={{ animationDelay: `${delay}ms`, animationFillMode: "both" }}
              >
                <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#FF4D00]/15 to-[#FFC700]/15 flex items-center justify-center mb-4">
                  <Icon className="w-5 h-5 text-[#FFA500]" />
                </div>
                <h3 className="text-lg font-semibold text-white mb-2">{feature.title}</h3>
                <p className="text-sm text-[#9A9A9A] leading-relaxed">{feature.description}</p>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
