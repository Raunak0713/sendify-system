"use client"

import Link from "next/link"
import { ArrowRight, Bell, Check, History, MonitorPlay, Palette, Radio, Server } from "lucide-react"

const docs = "https://docs.sendify.100xbuild.com"

// Every capability names something that works today and links to the page that shows it.
const features = [
  { title: "Notification feed for React", description: "Add one component to get a bell, a panel with past notifications, and a dismiss button.", icon: Bell, link: "Add the feed", href: `${docs}/component` },
  { title: "Live updates", description: "An open page shows a new notification without a reload. If the connection drops, the feed loads what it missed.", icon: Radio, link: "Test live updates", href: `${docs}/testing` },
  { title: "Sends from your server", description: "Choose recipients by your own user IDs. Add a button that opens a link if you need one.", icon: Server, link: "Send a notification", href: `${docs}/send-notification` },
  { title: "Light and dark themes", description: "Match the feed to your app and choose how its panel lines up with the bell.", icon: Palette, link: "Choose a theme", href: `${docs}/theme` },
  { title: "Playground", description: "Send a test notification from the dashboard and watch it arrive in a live preview.", icon: MonitorPlay, link: "Open the playground", href: "/dashboard/playground" },
  { title: "Send history", description: "See what each project sent, to how many recipients, and whether live updates were dispatched.", icon: History, link: "Open your projects", href: "/dashboard/projects" },
]

const stepCode = "overflow-x-auto rounded-xl bg-black/60 p-4 font-mono text-xs leading-relaxed text-white/80"

/** A made-up order that shows the three steps from a new project to a visible notification. */
function Walkthrough() {
  return (
    <section aria-labelledby="walkthrough-heading" className="w-full mt-20 max-w-6xl mx-auto sm:mt-28 relative z-10 space-y-10">
      <div className="text-center space-y-2">
        <h2 id="walkthrough-heading" className="text-2xl font-bold text-white">From new project to first notification</h2>
        <p className="text-sm text-[#9A9A9A]">An example with a made-up order</p>
      </div>
      <ol className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <li className="min-w-0 rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-6 space-y-4">
          <h3 className="text-lg font-semibold text-white">1. Create a project</h3>
          <p className="text-sm text-[#9A9A9A]">Name it in the dashboard, then create its send key.</p>
          <div className="rounded-xl bg-black/60 p-4 text-sm">
            <p className="font-medium text-white">Acme Store</p>
            <p className="mt-2 flex items-center gap-2 text-[#9A9A9A]">
              <Check size={14} className="shrink-0 text-emerald-400" aria-hidden="true" /> Send key created
            </p>
          </div>
        </li>
        <li className="min-w-0 rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-6 space-y-4">
          <h3 className="text-lg font-semibold text-white">2. Send from your server</h3>
          <p className="text-sm text-[#9A9A9A]">Call the sender when something happens in your app.</p>
          <pre tabIndex={0} aria-label="Example send" className={stepCode}><code>{`await sendify.sendNotifications(
  ["acct_7k2m9x"],
  "Order 1042 has shipped.",
)`}</code></pre>
        </li>
        <li className="min-w-0 rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-6 space-y-4">
          <h3 className="text-lg font-semibold text-white">3. Your user sees it</h3>
          <p className="text-sm text-[#9A9A9A]">The feed in their open page updates without a reload.</p>
          <div className="rounded-xl bg-black/60 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium text-white">
              <Bell size={14} className="shrink-0 text-[#FFA500]" aria-hidden="true" /> Notifications
            </p>
            <p className="mt-3 border-t border-white/10 pt-3 text-white/80">Order 1042 has shipped.</p>
          </div>
        </li>
      </ol>
    </section>
  )
}

export default function HeroSection() {
  return (
    <section className="relative flex flex-col items-center px-6 pt-28 pb-20 overflow-hidden sm:pt-36 lg:pt-44">
      {/* Background — subtle, like billing page's minimal vibe */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-1/4 -left-32 w-[500px] h-[500px] bg-gradient-to-r from-[#FF4D00]/8 to-transparent rounded-full blur-[120px]" />
        <div className="absolute bottom-1/4 -right-32 w-[400px] h-[400px] bg-gradient-to-l from-[#FFC700]/5 to-transparent rounded-full blur-[100px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-gradient-to-br from-[#FF4D00]/3 via-transparent to-[#FFC700]/3 rounded-full blur-[150px]" />
      </div>

      <div className="max-w-5xl mx-auto text-center relative z-10 space-y-5 sm:space-y-8">
        {/* The purpose and primary action show immediately, without an entrance animation. */}
        <h1 className="text-3xl sm:text-5xl lg:text-7xl font-bold tracking-tight">
          In-app notifications for <span className="gradient-text">React and Next.js</span>
        </h1>

        <p className="text-base sm:text-xl text-[#9A9A9A] max-w-3xl mx-auto leading-relaxed">
          Send a notification from your server, and it appears in a bell inside your app. Sendify provides the sender,
          the React feed, and the live updates between them.
        </p>

        {/* CTA */}
        <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4">
          <Link
            href="/onboarding"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold hover:shadow-lg hover:shadow-[#FF4D00]/30 hover:scale-[1.02] active:scale-[0.98] transition-all"
          >
            Create a project
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
          <Link
            href={`${docs}/installation`}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full border border-white/10 text-white/80 font-medium hover:bg-white/5 hover:text-white transition-all"
          >
            Read the setup guide
          </Link>
        </div>
      </div>

      <Walkthrough />

      <section aria-labelledby="features-heading" className="w-full mt-20 max-w-6xl mx-auto sm:mt-28 relative z-10 space-y-10">
        <h2 id="features-heading" className="text-2xl font-bold text-white text-center">What you get</h2>

        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {features.map((feature) => {
            const Icon = feature.icon
            return (
              <li key={feature.title} className="rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-6">
                <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#FF4D00]/15 to-[#FFC700]/15 flex items-center justify-center mb-4">
                  <Icon className="w-5 h-5 text-[#FFA500]" aria-hidden="true" />
                </div>
                <h3 className="text-lg font-semibold text-white mb-2">{feature.title}</h3>
                <p className="text-sm text-[#9A9A9A] leading-relaxed">{feature.description}</p>
                <Link
                  href={feature.href}
                  className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[#FFA500] hover:underline"
                >
                  {feature.link}
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </li>
            )
          })}
        </ul>
      </section>
    </section>
  )
}
