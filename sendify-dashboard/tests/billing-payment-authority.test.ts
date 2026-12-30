// @vitest-environment node
/// <reference types="vite/client" />
import { createHmac } from "node:crypto"
import { auth } from "@clerk/nextjs/server"
import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { POST as verifyPayment } from "../app/api/v1/verify-payment/route"
import { POST as webhook } from "../app/api/v1/webhook/route"
import { api } from "../convex/_generated/api"
import * as ownerApi from "../convex/owner"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn(), fetchQuery: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const fulfillmentToken = "fixture-fulfillment-token-billing-authority"
const webhookSecret = "fixture-webhook-secret"
const keyId = "rzp_test_fixture"
const keySecret = "fixture-checkout-secret"
const orderId = "order_fixture"
const paymentId = "pay_fixture"
const amount = 9_900
const currency = "INR"
const credits = 1_000
const host = "https://billing.example.test"

const profile = { name: "Billing fixture", email: "billing@example.test", profileImg: "" }
const capturedPayment = {
  id: paymentId,
  entity: "payment",
  order_id: orderId,
  amount,
  currency,
  status: "captured",
  captured: true,
  amount_refunded: 0,
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function verifyRequest(overrides: Record<string, unknown> = {}) {
  return new NextRequest(`${host}/api/v1/verify-payment`, {
    method: "POST",
    body: JSON.stringify({
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex"),
      ...overrides,
    }),
  })
}

function webhookRequest(event: string, payment: Partial<typeof capturedPayment>, eventId: string, refund?: object) {
  const rawBody = JSON.stringify({
    event,
    payload: {
      payment: { entity: { ...capturedPayment, ...payment } },
      refund: refund && { entity: refund },
    },
  })
  return new NextRequest(`${host}/api/v1/webhook`, {
    method: "POST",
    headers: {
      "x-razorpay-signature": createHmac("sha256", webhookSecret).update(rawBody).digest("hex"),
      "x-razorpay-event-id": eventId,
    },
    body: rawBody,
  })
}

async function setupBillingFixture() {
  vi.stubEnv("BILLING_FULFILLMENT_TOKEN", fulfillmentToken)
  vi.stubEnv("RAZORPAY_KEY_ID", keyId)
  vi.stubEnv("RAZORPAY_KEY_SECRET", keySecret)
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", webhookSecret)

  const t = convexTest(schema, modules)
  const subject = "billing-fixture-owner"
  const otherSubject = "billing-fixture-other"
  const owner = t.withIdentity({ subject })
  const otherOwner = t.withIdentity({ subject: otherSubject })
  await owner.mutation(api.owner.createOwner, profile)
  await otherOwner.mutation(api.owner.createOwner, profile)

  const receipt = "receipt_fixture"
  const reserved = await owner.mutation(api.billing.reserveOrder, {
    fulfillmentToken,
    idempotencyKey: "intent_fixture",
    quote: { packId: "pack-1000" },
    receipt,
  })
  if (reserved.status !== "reserved") throw new Error("Fixture order reservation failed")
  expect(reserved).toMatchObject({ amount, currency, notifications: credits })
  expect(await owner.mutation(api.billing.attachProviderOrder, {
    fulfillmentToken,
    id: reserved.id,
    providerOrderId: orderId,
    receipt,
    amount,
    currency,
  })).toBe(true)

  function authenticate(subject = "billing-fixture-owner") {
    vi.mocked(auth).mockResolvedValue({
      userId: subject,
      getToken: async () => subject,
    } as Awaited<ReturnType<typeof auth>>)
  }
  authenticate()

  vi.mocked(fetchQuery).mockImplementation((reference, args = {}, options?: { token?: string }) =>
    (options?.token === subject ? owner : options?.token === otherSubject ? otherOwner : t).query(reference, args),
  )
  vi.mocked(fetchMutation).mockImplementation((reference, args = {}, options?: { token?: string }) =>
    (options?.token === subject ? owner : options?.token === otherSubject ? otherOwner : t).mutation(reference, args),
  )
  vi.mocked(fetchAction).mockImplementation((...[reference, args = {}]) => t.action(reference, args))
  const providerFetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(`https://api.razorpay.com/v1/payments/${paymentId}`)
    expect(new Headers(init.headers).get("authorization")).toBe(
      `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
    )
    return Response.json(capturedPayment)
  })
  vi.stubGlobal("fetch", providerFetch)

  const purchased = async () => (await owner.query(api.owner.checkExisting, {}))?.totalPurchasedNotifications ?? 0
  return { t, authenticate, providerFetch, purchased }
}

it("fulfills the owned stored quote through the real checkout handler and Convex ledger", async () => {
  const { t, purchased } = await setupBillingFixture()
  expect(ownerApi).not.toHaveProperty("addPurchasedNotifications")

  const response = await verifyPayment(verifyRequest({ notifications: 1 }))
  expect(response.status).toBe(200)
  await expect(response.json()).resolves.toMatchObject({
    success: true,
    status: "credited",
    notificationsAdded: credits,
    notifications: credits,
  })
  await expect(purchased()).resolves.toBe(credits)
  const order = await t.run((ctx) => ctx.db.query("billingOrders").unique())
  if (!order) throw new Error("Fixture order was not saved")
  expect(order).toMatchObject({ amount, currency, notifications: credits })
  const ledger = await t.run((ctx) => ctx.db.query("billingLedger").collect())
  expect(ledger).toMatchObject([{
    orderId: order._id,
    ownerId: order.ownerId,
    providerPaymentId: paymentId,
    type: "capture",
    notifications: credits,
  }])
})

it("keeps the ledger unchanged for an unrelated owner, invalid signature, and mismatched provider amount", async () => {
  const { t, authenticate, purchased, providerFetch } = await setupBillingFixture()
  authenticate("billing-fixture-other")
  expect((await verifyPayment(verifyRequest())).status).toBe(404)
  authenticate()
  expect((await verifyPayment(verifyRequest({ razorpay_signature: "0".repeat(64) }))).status).toBe(400)
  expect(providerFetch).not.toHaveBeenCalled()

  providerFetch.mockResolvedValueOnce(Response.json({ ...capturedPayment, amount: amount + 1 }))
  expect((await verifyPayment(verifyRequest())).status).toBe(409)
  await expect(purchased()).resolves.toBe(0)
  await expect(t.run((ctx) => ctx.db.query("billingLedger").collect())).resolves.toEqual([])
})

it("keeps authorizations pending, posts a capture once, and reconciles a processed refund", async () => {
  const { t, purchased, providerFetch } = await setupBillingFixture()
  providerFetch.mockResolvedValueOnce(Response.json({ ...capturedPayment, status: "authorized", captured: false }))
  const pending = await verifyPayment(verifyRequest())
  expect(pending.status).toBe(202)
  await expect(pending.json()).resolves.toMatchObject({ status: "pending" })
  expect((await webhook(webhookRequest("payment.authorized", { status: "authorized", captured: false }, "event_authorize"))).status).toBe(200)
  await expect(purchased()).resolves.toBe(0)

  const capture = () => webhook(webhookRequest("payment.captured", {}, "event_capture"))
  vi.mocked(fetchAction).mockRejectedValueOnce(new Error("Fixture transport unavailable"))
  expect((await capture()).status).toBe(503)
  await expect(purchased()).resolves.toBe(0)
  const [checkoutResponse, webhookResponse, repeatedWebhookResponse] = await Promise.all([
    verifyPayment(verifyRequest()),
    capture(),
    capture(),
  ])
  expect(checkoutResponse.status).toBe(200)
  expect(webhookResponse.status).toBe(200)
  expect(repeatedWebhookResponse.status).toBe(200)
  await expect(purchased()).resolves.toBe(credits)

  const refund = { entity: "refund", payment_id: paymentId, status: "processed", amount, currency }
  expect((await webhook(webhookRequest("refund.created", {}, "event_refund_created", refund))).status).toBe(200)
  await expect(purchased()).resolves.toBe(credits)
  const refundWebhook = webhookRequest("refund.processed", { status: "refunded", amount_refunded: amount }, "event_refund", refund)
  expect((await webhook(refundWebhook)).status).toBe(200)
  await expect(purchased()).resolves.toBe(0)
  expect((await webhook(webhookRequest("payment.captured", {}, "event_delayed_capture"))).status).toBe(200)
  await expect(purchased()).resolves.toBe(0)

  const ledger = await t.run((ctx) => ctx.db.query("billingLedger").collect())
  expect(ledger.map(({ type, notifications }) => [type, notifications])).toEqual([
    ["capture", credits],
    ["refund", -credits],
  ])
})
