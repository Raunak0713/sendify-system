// @vitest-environment node
/// <reference types="vite/client" />
import { randomUUID } from "node:crypto"
import { auth } from "@clerk/nextjs/server"
import { fetchMutation } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { POST } from "../app/api/v1/create-order/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchMutation: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const fulfillmentToken = "fixture-billing-service"

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("persists server-priced orders and reuses an intent after an uncertain provider response", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "quote-fixture-owner" })
  const otherOwner = t.withIdentity({ subject: "quote-fixture-other" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Billing Quote Fixture",
    email: "quotes@example.test",
    profileImg: "",
  })
  vi.mocked(auth).mockResolvedValue({
    userId: "quote-fixture-owner",
    getToken: async () => "fixture-clerk-token",
  } as Awaited<ReturnType<typeof auth>>)
  vi.mocked(fetchMutation).mockImplementation((ref, args = {}, options?: { token?: string }) =>
    (options?.token === "fixture-clerk-token" ? owner : t).mutation(ref, args),
  )
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_fixture")
  vi.stubEnv("RAZORPAY_KEY_SECRET", "fixture-provider-secret")
  vi.stubEnv("BILLING_FULFILLMENT_TOKEN", fulfillmentToken)

  const created = new Map<string, { id: string; amount: number; currency: string; receipt: string }>()
  const provider = vi.fn(async (url: string, init: RequestInit) => {
    expect(new URL(url).origin).toBe("https://api.razorpay.com")
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) })
    if (init.method !== "POST") {
      const receipt = new URL(url).searchParams.get("receipt") ?? ""
      const order = created.get(receipt)
      return Response.json({ items: order ? [order] : [] })
    }
    const { receipt, amount, currency, partial_payment } = JSON.parse(init.body as string)
    const reserved = await t.run((ctx) => ctx.db.query("billingOrders").filter((q) => q.eq(q.field("receipt"), receipt)).unique())
    expect(reserved).toMatchObject({ ownerId, amount, currency, receipt, quoteVersion: 1 })
    expect(partial_payment).toBe(false)
    expect(created.has(receipt)).toBe(false)
    const order = { id: `order_fixture${created.size + 1}`, amount, currency, receipt }
    created.set(receipt, order)
    if (created.size === 1) throw new Error("Fixture simulates a lost provider response")
    return Response.json(order)
  })
  vi.stubGlobal("fetch", provider)

  const create = (body: unknown) => POST(new NextRequest("https://billing.example.test/api/v1/create-order", {
    method: "POST",
    body: JSON.stringify(body),
  }))

  const packIntent = { idempotencyKey: randomUUID(), quote: { packId: "pack-3000" } }
  expect((await create(packIntent)).status).toBe(502)
  const recovered = await create(packIntent)
  expect(recovered.status).toBe(200)
  const pack = await recovered.json()
  expect(pack).toMatchObject({ orderId: "order_fixture1", amount: 24_900, currency: "INR", notifications: 3_000 })
  const history = await owner.query(api.billing.getPurchaseHistory, { paginationOpts: { numItems: 15, cursor: null } })
  expect(history.page).toMatchObject([{ reference: pack.reference, status: "started" }])
  expect(pack.reference).toMatch(/^sf_[a-f0-9]{32}$/)
  expect(await (await create(packIntent)).json()).toEqual(pack)
  expect((await create({ ...packIntent, quote: { packId: "pack-1000" } })).status).toBe(409)
  expect(provider).toHaveBeenCalledTimes(2)

  const custom = await create({ idempotencyKey: randomUUID(), quote: { amountPaise: 49_901 } })
  expect(custom.status).toBe(200)
  expect(await custom.json()).toMatchObject({ orderId: "order_fixture2", amount: 49_901, currency: "INR", notifications: 7_000 })

  for (const quote of [{ amountPaise: 49_901.5 }, { amountPaise: 999 }, { packId: "unknown" }]) {
    expect((await create({ idempotencyKey: randomUUID(), quote })).status).toBe(400)
  }
  expect((await create({ idempotencyKey: randomUUID(), quote: packIntent.quote, notifications: 100_000 })).status).toBe(400)
  expect(provider).toHaveBeenCalledTimes(3)

  const lookup = { providerOrderId: pack.orderId }
  await expect(owner.query(api.billing.getOrder, lookup)).resolves.toEqual({
    ...lookup, ownerId, amount: 24_900, currency: "INR",
  })
  await expect(otherOwner.query(api.billing.getOrder, lookup)).resolves.toBeNull()
  expect(await t.run((ctx) => ctx.db.query("billingOrders").collect())).toHaveLength(2)
})
