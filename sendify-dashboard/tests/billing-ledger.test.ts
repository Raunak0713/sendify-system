// @vitest-environment node
/// <reference types="vite/client" />
import { randomUUID } from "node:crypto"
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

const modules = import.meta.glob("../convex/**/*.ts")
const fulfillmentToken = "fixture-billing-fulfillment-key"

afterEach(() => vi.unstubAllEnvs())

async function setupOrder() {
  vi.stubEnv("BILLING_FULFILLMENT_TOKEN", fulfillmentToken)
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "ledger-fixture-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Billing Ledger Fixture",
    email: "ledger@example.test",
    profileImg: "",
  })
  const providerOrderId = "order_ledgerFixture"
  const receipt = "fixture-ledger-receipt"
  const reserved = await owner.mutation(api.billing.reserveOrder, {
    fulfillmentToken,
    idempotencyKey: randomUUID(),
    quote: { packId: "pack-1000" },
    receipt,
  })
  if (reserved.status !== "reserved") throw new Error("Could not reserve fixture billing order")
  const { amount, currency, id } = reserved
  await owner.mutation(api.billing.attachProviderOrder, {
    fulfillmentToken, id, providerOrderId, amount, currency, receipt,
  })

  return {
    t,
    owner,
    ownerId,
    signal: { fulfillmentToken, providerOrderId, providerPaymentId: "pay_ledgerFixture", amount, currency },
  }
}

it("posts one capture under duplicate concurrent signals and reconciles cumulative refunds once", async () => {
  const { t, owner, signal } = await setupOrder()
  const fulfill = (overrides: Partial<typeof signal> & {
    status: "authorized" | "captured" | "failed" | "refunded"
    eventId?: string
    amountRefunded?: number
  }) => t.action(api.billing.applyProviderSignal, { ...signal, ...overrides })
  const balance = async () => (await owner.query(api.owner.checkExisting, {}))?.totalPurchasedNotifications ?? 0

  await expect(fulfill({ status: "authorized", eventId: "authorized" })).resolves.toMatchObject({ outcome: "pending" })
  await expect(fulfill({ status: "captured", amount: signal.amount + 1, eventId: "mismatch" })).resolves.toMatchObject({ outcome: "mismatch" })
  expect(await balance()).toBe(0)

  const captures = await Promise.all([
    fulfill({ status: "captured", eventId: "captured" }),
    fulfill({ status: "captured" }),
    fulfill({ status: "captured", eventId: "captured" }),
  ])
  expect(captures.map((result) => result.outcome).sort()).toEqual(["credited", "duplicate", "duplicate"])
  expect(await balance()).toBe(1_000)
  const lateAttempt = { providerPaymentId: "pay_delayedAttempt" }
  await expect(fulfill({
    ...lateAttempt, status: "refunded", eventId: "late-attempt-refund", amountRefunded: signal.amount,
  })).resolves.toMatchObject({ outcome: "refunded" })
  await expect(fulfill({
    ...lateAttempt, status: "captured", eventId: "late-attempt-capture",
  })).resolves.toMatchObject({ outcome: "mismatch" })
  expect(await balance()).toBe(1_000)
  await expect(fulfill({ status: "failed", eventId: "delayed-failure" })).resolves.toMatchObject({ outcome: "duplicate" })
  await expect(fulfill({
    status: "refunded", eventId: "partial", amountRefunded: signal.amount / 4,
  })).resolves.toMatchObject({ outcome: "refunded", totalPurchasedNotifications: 750 })
  await expect(fulfill({
    status: "refunded", eventId: "full", amountRefunded: signal.amount,
  })).resolves.toMatchObject({ outcome: "refunded", totalPurchasedNotifications: 0 })
  await expect(fulfill({ status: "captured", eventId: "delayed-capture" })).resolves.toMatchObject({ outcome: "refunded" })
  expect(await balance()).toBe(0)

  const rows = await t.run((ctx) => ctx.db.query("billingLedger").collect())
  expect(rows.map(({ type, notifications }) => ({ type, notifications }))).toEqual([
    { type: "capture", notifications: 1_000 },
    { type: "refund", notifications: -250 },
    { type: "refund", notifications: -750 },
  ])
  const events = await t.run((ctx) => ctx.db.query("billingProviderEvents").collect())
  expect(events.filter((event) => event.providerEventId === "captured")).toHaveLength(1)
})

it("ignores an uncaptured fully refunded attempt and credits the current payment net of a prior partial refund", async () => {
  const { t, signal } = await setupOrder()
  const fulfill = (args: { status: "captured" | "refunded"; providerPaymentId?: string; amountRefunded?: number }) =>
    t.action(api.billing.applyProviderSignal, { ...signal, ...args })
  await expect(fulfill({ status: "refunded", amountRefunded: signal.amount })).resolves.toMatchObject({ outcome: "refunded" })
  await expect(fulfill({ status: "captured" })).resolves.toMatchObject({ outcome: "refunded" })
  expect(await t.run((ctx) => ctx.db.query("billingLedger").collect())).toHaveLength(0)

  const next = { providerPaymentId: "pay_replacementFixture" }
  await expect(fulfill({ ...next, status: "refunded", amountRefunded: signal.amount / 2 })).resolves.toMatchObject({ outcome: "refunded" })
  await expect(fulfill({ ...next, status: "captured" })).resolves.toMatchObject({ outcome: "credited", creditedNotifications: 500 })
  expect(await t.run((ctx) => ctx.db.query("billingLedger").collect())).toHaveLength(1)
})
