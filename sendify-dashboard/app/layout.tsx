import type { Metadata } from "next"
import { GeistMono } from "geist/font/mono"
import { GeistSans } from "geist/font/sans"
import "./globals.css"
import { ConvexClerkProvider } from "../providers/ConvexClerkProvider"
import { Toaster } from "../components/ui/sonner"
import { ensureEnv } from "../lib/env"

// Validate required env vars at server startup
ensureEnv()

export const metadata: Metadata = {
  title: "Sendify — Real-time Notifications for Next.js & React",
  description:
    "Sendify is a lightweight, customizable notification library that seamlessly integrates with ReactJS and NextJS applications. Real-time delivery, beautiful UI, and easy setup.",
  icons: {
    icon: [
      { url: "/favicon_dark.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
      { url: "/favicon_light.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
    ],
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <ConvexClerkProvider>
      <html lang="en" className="dark">
        <body className={`${GeistSans.className} ${GeistMono.variable} antialiased bg-[#0d0d0f] text-white`}>
          {children}
          <Toaster position="top-right" />
        </body>
      </html>
    </ConvexClerkProvider>
  )
}
