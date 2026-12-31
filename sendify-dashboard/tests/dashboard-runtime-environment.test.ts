// @vitest-environment node
import { auth } from "@clerk/nextjs/server"
import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { POST as createOrder } from "../app/api/v1/create-order/route"
import { POST as verifyPayment } from "../app/api/v1/verify-payment/route"
import { POST as webhook } from "../app/api/v1/webhook/route"
import { validateEnv } from "../lib/env"
import { register } from "../instrumentation"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn(), fetchQuery: vi.fn() }))

const issuer = "https://clerk.sandbox.example.test"
const convexUrl = "https://dashboard-sandbox.convex.cloud"
const fetchSpy = vi.fn()

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer)
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_fixture")
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", `pk_test_${Buffer.from("clerk.sandbox.example.test$").toString("base64url")}`)
  vi.stubEnv("NEXT_PUBLIC_CLERK_SIGN_IN_URL", "/sign-in")
  vi.stubEnv("NEXT_PUBLIC_CLERK_SIGN_UP_URL", "/sign-up")
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", convexUrl)
  vi.stubEnv("CONVEX_DEPLOYMENT", "dev:dashboard-sandbox")
  vi.stubEnv("NEXT_PUBLIC_SOCKET_SERVER_URL", "http://127.0.0.1:3211")
  vi.stubEnv("NEXT_PUBLIC_SENDIFY_BILLING_ENABLED", "false")
  for (const key of ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "BILLING_FULFILLMENT_TOKEN"]) {
    vi.stubEnv(key, undefined)
  }
  vi.stubGlobal("fetch", fetchSpy)
})

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(auth).not.toHaveBeenCalled()
  expect(fetchAction).not.toHaveBeenCalled()
  expect(fetchMutation).not.toHaveBeenCalled()
  expect(fetchQuery).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

it("starts the dashboard with no billing secrets and closes all billing routes", async () => {
  expect(validateEnv).not.toThrow()
  await expect(import("../convex/auth.config")).resolves.toMatchObject({
    default: { providers: [{ domain: issuer, applicationID: "convex" }] },
  })
  for (const [path, route] of [["create-order", createOrder], ["verify-payment", verifyPayment], ["webhook", webhook]] as const) {
    const response = await route(new NextRequest(`https://dashboard.sandbox.example.test/api/v1/${path}`, {
      method: "POST",
    }))
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({ code: "BILLING_DISABLED" })
  }
})

it.each([
  ["NEXT_PUBLIC_CONVEX_URL", undefined],
  ["NEXT_PUBLIC_CONVEX_URL", "http://other.example.test"],
  ["NEXT_PUBLIC_CONVEX_URL", "https://another-environment.convex.cloud"],
  ["NEXT_PUBLIC_CONVEX_URL", "https://dashboard-sandbox.convex.site"],
  ["NEXT_PUBLIC_SOCKET_SERVER_URL", "https://relay.sandbox.example.test/path"],
  ["CLERK_JWT_ISSUER_DOMAIN", undefined],
  ["CLERK_JWT_ISSUER_DOMAIN", "https://clerk.other-environment.example.test"],
  ["CLERK_SECRET_KEY", "sk_live_wrong_environment"],
])("rejects a missing or mismatched %s before any provider call", async (key, value) => {
  vi.stubEnv(key, value)
  expect(validateEnv).toThrow(key)
})

it("requires billing secrets when checkout is enabled", async () => {
  vi.stubEnv("NEXT_PUBLIC_SENDIFY_BILLING_ENABLED", "true")
  expect(validateEnv).toThrow(/RAZORPAY_KEY_ID.*BILLING_FULFILLMENT_TOKEN/)
})

it("fails Convex auth configuration without an issuer", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", undefined)
  await expect(import("../convex/auth.config")).rejects.toThrow("CLERK_JWT_ISSUER_DOMAIN")
})

it("stops runtime startup with invalid configuration while allowing a secret-free build", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs")
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", undefined)
  vi.stubEnv("NEXT_PHASE", "phase-production-build")
  await expect(register()).resolves.toBeUndefined()

  vi.stubEnv("NEXT_PHASE", undefined)
  const exit = vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("fixture startup halted") })
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    await expect(register()).rejects.toThrow("fixture startup halted")
    expect(exit).toHaveBeenCalledWith(1)
    expect(log).toHaveBeenCalledWith(expect.stringContaining("NEXT_PUBLIC_CONVEX_URL"))
  } finally {
    exit.mockRestore()
    log.mockRestore()
  }
})
