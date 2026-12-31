"use client"
import { ClerkProvider, useAuth } from "@clerk/clerk-react"
import { ConvexProviderWithClerk } from "convex/react-clerk"
import { ConvexReactClient } from "convex/react"
import { dark } from "@clerk/themes"
import { readServiceOrigin } from "../lib/service-origin"

const convexOrigin = readServiceOrigin(process.env.NEXT_PUBLIC_CONVEX_URL)
if (!convexOrigin) throw new Error("Set NEXT_PUBLIC_CONVEX_URL to a valid Convex origin.")
const convex = new ConvexReactClient(convexOrigin)

export function ConvexClerkProvider({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider
      appearance={{ baseTheme: dark, variables: { colorBackground: "#0d0d0f" } }}
      publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY!}
    >
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        {children}
      </ConvexProviderWithClerk>
    </ClerkProvider>
  )
}
