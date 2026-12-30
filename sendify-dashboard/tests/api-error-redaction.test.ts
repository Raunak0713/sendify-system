// @vitest-environment node

import { createHmac } from "node:crypto"
import { auth } from "@clerk/nextjs/server"
import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { POST as createOrder } from "../app/api/v1/create-order/route"
import { POST as send } from "../app/api/v1/send-notifications/route"
import { POST as verifyPayment } from "../app/api/v1/verify-payment/route"
import { POST as webhook } from "../app/api/v1/webhook/route"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn(), fetchQuery: vi.fn() }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("returns stable failure codes and correlates only approved telemetry fields", async () => {
  const secret = "synthetic-provider-secret"
  const providerOrderId = "order_PaymentRedaction"
  const providerPaymentId = "pay_PaymentRedaction"
  const eventId = "synthetic-provider-event"
  const content = "synthetic private notification content"
  const user = "synthetic-private@example.test"
  const callerRequestId = "untrusted-inbound-request-id"
  const diagnostic = [secret, providerOrderId, providerPaymentId, eventId, content, user, callerRequestId].join(" ")
  const thrown = new Error(diagnostic)
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})
  const completed = vi.spyOn(console, "info").mockImplementation(() => {})
  const seenIds = new Set<string>()
  vi.stubEnv("RAZORPAY_KEY_ID", "synthetic-public-key")
  vi.stubEnv("RAZORPAY_KEY_SECRET", secret)
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", secret)
  vi.stubEnv("BILLING_FULFILLMENT_TOKEN", "synthetic-fulfillment-secret")
  vi.mocked(auth).mockResolvedValue({ userId: user, getToken: async () => "fixture-token" } as Awaited<ReturnType<typeof auth>>)
  vi.mocked(fetchAction).mockRejectedValue(thrown)
  vi.mocked(fetchMutation).mockResolvedValue({ amount: 100_000, currency: "INR", receipt: "synthetic-receipt" })
  vi.mocked(fetchQuery).mockResolvedValue({ providerOrderId })
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ diagnostic })))

  function request(operation: string, data: unknown, extra?: Record<string, string>) {
    return new NextRequest(`https://dashboard.example.test/api/v1/${operation}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Request-Id": callerRequestId, ...extra },
      body: JSON.stringify(data),
    })
  }
  function signature(payload: string) {
    return createHmac("sha256", secret).update(payload).digest("hex")
  }
  async function check(response: Response, operation: string, code: string, status: number) {
    expect(response.status).toBe(status)
    const body = await response.json()
    expect(body).toEqual({
      success: false, error: expect.any(String), code, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
    expect(seenIds.has(body.requestId)).toBe(false)
    seenIds.add(body.requestId)
    expect(logged).toHaveBeenLastCalledWith("[ERROR]", { operation, code, status, requestId: body.requestId })
    for (const value of [secret, providerOrderId, providerPaymentId, eventId, content, user, callerRequestId]) {
      expect(JSON.stringify([body, logged.mock.calls, completed.mock.calls])).not.toContain(value)
    }
  }

  await check(await send(request("send-notifications", {
    projectId: "synthetic-project", userIds: [user], content,
  })), "send-notifications", "SEND_ACCEPTANCE_UNAVAILABLE", 500)
  await check(await createOrder(request("create-order", {
    idempotencyKey: "11fc4c90-ec8c-4e16-8fdd-34668211cd60", quote: { packId: "starter" },
  })), "create-order", "PROVIDER_ORDER_UNCONFIRMED", 502)
  await check(await verifyPayment(request("verify-payment", {
    razorpay_order_id: providerOrderId, razorpay_payment_id: providerPaymentId,
    razorpay_signature: signature(`${providerOrderId}|${providerPaymentId}`),
  })), "verify-payment", "PROVIDER_PAYMENT_UNAVAILABLE", 502)
  const event = { event: "payment.captured", payload: { payment: { entity: {
    entity: "payment", id: providerPaymentId, order_id: providerOrderId, amount: 100_000,
    currency: "INR", status: "captured", captured: true, amount_refunded: 0,
  } } } }
  await check(await webhook(request("webhook", event, {
    "X-Razorpay-Signature": signature(JSON.stringify(event)), "X-Razorpay-Event-Id": eventId,
  })), "webhook", "BILLING_WEBHOOK_UNAVAILABLE", 503)

  vi.mocked(fetchMutation).mockRejectedValueOnce(thrown)
  await check(await createOrder(request("create-order", {
    idempotencyKey: "11fc4c90-ec8c-4e16-8fdd-34668211cd60", quote: { packId: "starter" },
  })), "create-order", "ORDER_CREATION_FAILED", 500)
  expect(logged).toHaveBeenCalledTimes(5)
})
