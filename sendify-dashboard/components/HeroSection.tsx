"use client"

import Link from "next/link"
import { ArrowRight, Bell, History, MonitorPlay, Palette, Radio, Server, ShoppingCart, X } from "lucide-react"
import { Button } from "./ui/button"
import { Card, tones, type Tone } from "./ui/card"
import { cn } from "../lib/utils"

const docs = "https://docs.sendify.100xbuild.com"

const steps: { title: string; description: string; tone: Tone }[] = [
  { title: "Create a project", description: "Name it, then create its send key.", tone: "mint" },
  { title: "Send from your server", description: "Choose recipients by your user IDs.", tone: "lavender" },
  { title: "Your user sees it", description: "The page updates without a reload.", tone: "peach" },
]

// Every capability names something that works today and links to the page that shows it.
const features: { title: string; description: string; icon: typeof Bell; link: string; href: string; tone: Tone }[] = [
  { title: "Notification feed for React", description: "Add one component to get a bell, a panel with past notifications, and a dismiss button.", icon: Bell, link: "Add the feed", href: `${docs}/component`, tone: "sky" },
  { title: "Live updates", description: "An open page shows a new notification without a reload. If the connection drops, the feed loads what it missed.", icon: Radio, link: "Test live updates", href: `${docs}/testing`, tone: "mint" },
  { title: "Sends from your server", description: "Choose recipients by your own user IDs. Add a button that opens a link if you need one.", icon: Server, link: "Send a notification", href: `${docs}/send-notification`, tone: "lavender" },
  { title: "Light and dark themes", description: "Match the feed to your app and choose how its panel lines up with the bell.", icon: Palette, link: "Choose a theme", href: `${docs}/theme`, tone: "peach" },
  { title: "Playground", description: "Send a test notification from the dashboard and watch it arrive in a live preview.", icon: MonitorPlay, link: "Open the playground", href: "/dashboard/playground", tone: "sky" },
  { title: "Send history", description: "See what each project sent, to how many recipients, and whether live updates were dispatched.", icon: History, link: "Open your projects", href: "/dashboard/projects", tone: "mint" },
]

function UnreadBell({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <Bell className="size-6 sm:size-7" />
      <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-orange sm:size-3" />
    </span>
  )
}

/** A drawing of the feed inside a made-up store. */
function FeedIllustration() {
  return (
    <div
      role="img"
      aria-label="Example: a store page with an open notification panel. It shows “Your order is ready to ship.” with a Track order button, and “Payment received”."
      className="rounded-box border-2 bg-sky p-3 shadow-hard select-none sm:p-8"
    >
      <div aria-hidden="true" className="rounded-box border-2 bg-cream">
        <div className="flex items-center justify-between border-b-2 px-4 py-2.5 sm:px-6">
          <span className="display text-xl sm:text-3xl">Acme Store</span>
          <span className="flex items-center gap-4 sm:gap-6">
            <span className="rounded-control border-2 px-3 py-2 sm:px-4"><UnreadBell /></span>
            <ShoppingCart className="size-6 sm:size-7" />
          </span>
        </div>
        <div className="relative pt-4 pb-0 pl-6 sm:pl-24">
          <div className="absolute top-6 bottom-6 left-3 w-1/2 rounded-box bg-lavender sm:left-6" />
          <div className="relative mr-3 -mb-0.5 rounded-box border-2 bg-cream shadow-hard sm:mr-5">
            <div className="flex items-center justify-between px-4 py-4 sm:px-6 sm:py-5">
              <span className="display text-2xl sm:text-3xl">Notifications</span>
              <X className="size-6" />
            </div>
            <div className="flex gap-3 border-y-2 bg-mint px-4 py-4 sm:gap-5 sm:px-6 sm:py-5">
              <UnreadBell className="h-fit" />
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold sm:text-lg">Your order is ready to ship.</p>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-control border-2 bg-orange px-4 py-1.5 font-semibold shadow-hard-sm">Track order</span>
                  <span className="text-soft">Just now</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 px-4 py-5 sm:gap-5 sm:px-6">
              <Bell className="size-6 sm:size-7" />
              <p className="flex-1 font-semibold sm:text-lg">Payment received</p>
              <span className="text-soft">Yesterday</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function HeroSection() {
  return (
    <main className="mx-auto flex max-w-[90rem] flex-col gap-16 px-5 py-12 sm:gap-20 sm:px-10 sm:py-16">
      <section className="grid items-center gap-10 lg:grid-cols-2 lg:gap-14">
        <div>
          {/* The purpose and primary action show immediately, without an entrance animation. */}
          <h1 className="display text-[2.75rem] leading-[0.98] sm:text-6xl xl:text-[4.5rem]">
            In-app notifications for React and Next.js
          </h1>
          <p className="mt-6 max-w-[34rem] text-lg leading-snug font-medium sm:mt-8 sm:text-2xl sm:leading-snug">
            Send a notification from your server, and it appears in a bell inside your app.
          </p>
          <div className="mt-7 flex flex-wrap gap-4 sm:mt-9">
            <Button asChild size="lg"><Link href="/onboarding">Create a project</Link></Button>
            <Button asChild size="lg" variant="outline"><Link href={`${docs}/installation`}>Read the setup guide</Link></Button>
          </div>
        </div>
        <FeedIllustration />
      </section>

      <section aria-labelledby="walkthrough-heading">
        <h2 id="walkthrough-heading" className="sr-only">From new project to first notification</h2>
        <ol className="grid gap-6 md:grid-cols-3 lg:gap-8">
          {steps.map((step, index) => (
            <Card as="li" key={step.title} tone={step.tone} raised className="p-6 sm:p-8">
              <span aria-hidden="true" className="display flex size-13 items-center justify-center rounded-control border-2 bg-cream text-3xl">
                {index + 1}
              </span>
              <h3 className="display mt-6 text-3xl">{step.title}</h3>
              <p className="mt-3 text-lg font-medium">{step.description}</p>
            </Card>
          ))}
        </ol>
      </section>

      <section aria-labelledby="example-heading" className="grid items-center gap-8 rounded-box border-2 bg-white p-6 sm:p-10 lg:grid-cols-2 lg:gap-14">
        <div>
          <h2 id="example-heading" className="display text-4xl sm:text-5xl">One call from your server</h2>
          <p className="mt-4 max-w-lg text-lg font-medium">
            Call the sender when something happens in your app. This example tells one customer about a made-up order.
          </p>
        </div>
        <pre
          tabIndex={0}
          aria-label="Example send"
          className="overflow-x-auto rounded-box border-2 bg-ink p-5 font-mono text-[0.9375rem] leading-relaxed text-cream sm:p-6 sm:text-base"
        ><code>{`await sendify.sendNotifications(
  ["acct_7k2m9x"],
  "Order 1042 has shipped.",
)`}</code></pre>
      </section>

      <section aria-labelledby="features-heading">
        <h2 id="features-heading" className="display border-b-4 pb-5 text-4xl sm:text-5xl">What you get</h2>
        <ul className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3 lg:gap-8">
          {features.map((feature) => {
            const Icon = feature.icon
            return (
              <Card as="li" key={feature.title} className="flex flex-col overflow-hidden">
                <div className={cn("border-b-2 px-6 py-5", tones[feature.tone])}>
                  <span className="flex size-13 items-center justify-center rounded-control border-2 bg-cream">
                    <Icon className="size-6" aria-hidden="true" />
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-6">
                  <h3 className="display text-2xl">{feature.title}</h3>
                  <p className="mt-3 flex-1 text-lg leading-snug">{feature.description}</p>
                  <Link
                    href={feature.href}
                    className="mt-4 inline-flex min-h-11 w-fit items-center gap-2 rounded-control font-semibold underline underline-offset-4 hover:decoration-2"
                  >
                    {feature.link}
                    <ArrowRight className="size-5" aria-hidden="true" />
                  </Link>
                </div>
              </Card>
            )
          })}
        </ul>
      </section>
    </main>
  )
}
