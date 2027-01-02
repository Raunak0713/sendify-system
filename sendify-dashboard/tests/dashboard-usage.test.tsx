/// <reference types="vite/client" />

import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { convexTest } from "convex-test"
import { usePaginatedQuery, useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import DashboardPage from "../app/(main)/dashboard/page"
import BillingPage from "../app/(main)/dashboard/billing/page"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ isLoaded: true }) }))
vi.mock("convex/react", () => ({ usePaginatedQuery: vi.fn(), useQuery: vi.fn() }))
vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }))

const modules = import.meta.glob("../convex/**/*.ts")

beforeEach(() => {
  vi.mocked(usePaginatedQuery).mockReturnValue({ results: [], status: "Exhausted", isLoading: false, loadMore: vi.fn() })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it("shows the same allocation, charges, and remaining quota through fulfillment", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "usage-fixture-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Usage fixture", email: "usage@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Usage project" })
  const projects = await owner.query(api.project.getAllProjects, {})
  let balance = await owner.query(api.owner.checkExisting, {})
  let projectLimit = 3
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) =>
    getFunctionName(reference) === getFunctionName(api.owner.checkExisting) ? balance : projects,
  )

  function Pages() {
    return <><DashboardPage /><BillingPage /></>
  }
  let view = render(<Pages />)

  async function refresh() {
    balance = await owner.query(api.owner.checkExisting, {})
    const history = await owner.query(api.billing.getPurchaseHistory, { paginationOpts: { numItems: 15, cursor: null } })
    vi.mocked(usePaginatedQuery).mockReturnValue({
      results: history.page, status: "Exhausted", isLoading: false, loadMore: vi.fn(),
    })
    view.rerender(<Pages />)
  }

  function expectUsage(allocation: string, charged: string, remaining: string, percent: string) {
    expect(screen.getByText("Total Notification Allocation").nextElementSibling?.textContent).toBe(allocation)
    expect(screen.getByText("Notifications Charged").nextElementSibling?.textContent).toBe(charged)
    expect(screen.getByText("Notifications Remaining").nextElementSibling?.textContent).toBe(remaining)
    expect(screen.getByText("Notifications Charged").parentElement).toHaveTextContent(`${charged}${percent}% of ${allocation} used`)
    expect(screen.getByText("Total Projects").parentElement).toHaveTextContent(`1of ${projectLimit} allowed`)
    expect(screen.getByText(`${charged} charged`).parentElement).toHaveTextContent(`of ${allocation} allocated`)
    expect(screen.getByText(`${remaining} notifications remaining`)).toBeVisible()
  }

  await backend.run(({ db }) => db.patch(ownerId, {
    totalCredits: 5, totalPurchasedNotifications: 4_500, notificationSent: 1_250,
  }))
  await refresh()
  expectUsage("5,000", "1,250", "3,750", "25")

  const send = { projectId, userIds: ["fixture-recipient", "second-fixture-recipient"], content: "Usage fixture test" }
  await backend.run(({ db }) => db.patch(ownerId, {
    totalCredits: 0, totalPurchasedNotifications: 0, notificationSent: 0,
  }))
  await refresh()
  expectUsage("0", "0", "0", "0")
  await expect(owner.action(api.notification.sendNotifications, send)).resolves.toEqual({ error: "SEND_LIMIT" })

  await backend.run(({ db }) => db.patch(ownerId, {
    totalCredits: 5, totalPurchasedNotifications: 4_500, notificationSent: 4_999,
  }))
  await refresh()
  expectUsage("5,000", "4,999", "1", "99")
  await expect(owner.action(api.notification.sendNotifications, send)).resolves.toEqual({ error: "SEND_LIMIT" })
  await expect(owner.query(api.notification.getNotificationsByProject, { projectId })).resolves.toEqual([])

  projectLimit = 5
  await backend.run(({ db }) => db.patch(ownerId, { maxProjects: projectLimit }))
  await refresh()
  expectUsage("5,000", "4,999", "1", "99")

  const fulfillmentToken = "usage-fixture-fulfillment-token"
  const receipt = "usage-fixture-receipt"
  const providerOrderId = "order_usageFixture"
  vi.stubEnv("BILLING_FULFILLMENT_TOKEN", fulfillmentToken)
  const order = await owner.mutation(api.billing.reserveOrder, {
    fulfillmentToken, receipt, idempotencyKey: crypto.randomUUID(), quote: { packId: "pack-1000" },
  })
  if (order.status !== "reserved") throw new Error("Could not reserve the usage fixture order")
  const { id, amount, currency } = order
  await owner.mutation(api.billing.attachProviderOrder, { fulfillmentToken, id, providerOrderId, amount, currency, receipt })
  const signal = { fulfillmentToken, providerOrderId, providerPaymentId: "pay_usageFixture", amount, currency }
  await expect(backend.action(api.billing.applyProviderSignal, { ...signal, status: "authorized" }))
    .resolves.toMatchObject({ outcome: "pending" })
  await refresh()
  view.unmount()

  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, "writeText")
  view = render(<Pages />)
  const history = within(screen.getByRole("region", { name: "Purchase history" }))
  expect(history.getByText("Awaiting capture")).toBeVisible()
  expect(history.getByText(/INR\s*99/)).toBeVisible()
  expect(history.getByText("1,000 notifications in order")).toBeVisible()
  expect(history.getByText(receipt)).toBeVisible()
  expect(history.getByRole("time")).toHaveAttribute("datetime")
  expectUsage("5,000", "4,999", "1", "99")
  const copyButton = history.getByRole("button", { name: `Copy support reference ${receipt}` })
  await user.click(copyButton)
  expect(copy).toHaveBeenCalledWith(receipt)
  expect(history.getByText("Support reference copied.")).toBeVisible()
  copy.mockRejectedValueOnce(new Error("Clipboard denied"))
  await user.click(copyButton)
  expect(history.getByText("Could not copy the support reference. Select and copy it manually.")).toBeVisible()

  await expect(backend.action(api.billing.applyProviderSignal, { ...signal, status: "captured" }))
    .resolves.toMatchObject({ outcome: "credited", creditedNotifications: 1_000 })
  await refresh()
  expect(history.getByText("Credited")).toBeVisible()
  expect(history.getByText(receipt)).toBeVisible()
  expectUsage("6,000", "4,999", "1,001", "83")
})

it("spends free notification units before purchases and records only accepted debits", async () => {
  vi.useFakeTimers()
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "mixed-quota-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Mixed quota fixture", email: "mixed-quota@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Mixed quota project" })
  const projects = await owner.query(api.project.getAllProjects, {})
  await backend.run(({ db }) => db.patch(ownerId, {
    remainingCredits: -1, notificationSent: 490, totalPurchasedNotifications: 101,
  }))

  let balance = await owner.query(api.owner.checkExisting, {})
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) =>
    getFunctionName(reference) === getFunctionName(api.owner.checkExisting) ? balance : projects,
  )
  function Pages() {
    return <><DashboardPage /><BillingPage /></>
  }
  const { rerender } = render(<Pages />)

  function expectRemaining(total: number, free: number, purchased: number) {
    expect(screen.getByText("Notifications Remaining").nextElementSibling?.textContent).toBe(String(total))
    expect(screen.getByText(`${total} notifications remaining`)).toBeVisible()
    expect(screen.getByText("Free remaining").nextElementSibling?.textContent).toBe(String(free))
    expect(screen.getByText("Purchased remaining").nextElementSibling?.textContent).toBe(String(purchased))
  }
  async function refresh() {
    balance = await owner.query(api.owner.checkExisting, {})
    rerender(<Pages />)
  }
  function send(count: number, idempotencyKey: string) {
    return owner.action(api.notification.sendNotifications, {
      projectId, content: "Mixed quota fixture notification", idempotencyKey,
      userIds: Array.from({ length: count }, (_, index) => `quota-test-recipient-${index}`),
    })
  }

  expect(balance).toMatchObject({ notificationSent: 490, remainingCredits: 1 })
  expectRemaining(111, 10, 101)
  const first = await send(15, "cross-free-boundary")
  expect(first).toMatchObject({ delivery: "queued" })
  await expect(send(15, "cross-free-boundary")).resolves.toEqual(first)
  await refresh()
  expect(balance).toMatchObject({ notificationSent: 505, remainingCredits: 0 })
  expectRemaining(96, 0, 96)
  await expect(send(97, "above-budget")).resolves.toEqual({ error: "SEND_LIMIT" })

  await expect(send(96, "exhaust-budget")).resolves.toMatchObject({ delivery: "queued" })
  await expect(send(1, "after-budget")).resolves.toEqual({ error: "SEND_LIMIT" })
  await refresh()
  expect(balance).toMatchObject({ notificationSent: 601, remainingCredits: 0 })
  expectRemaining(0, 0, 0)

  await backend.run(async ({ db }) => {
    const debits = await db.query("notificationDebits")
      .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
      .collect()
    expect(debits).toMatchObject([
      { chargedBefore: 490, notifications: 15 },
      { chargedBefore: 505, notifications: 96 },
    ])
    expect(await db.get(ownerId)).toMatchObject({ notificationSent: 601, remainingCredits: 0 })
  })
  await expect(owner.query(api.notification.getNotificationsByProject, { projectId })).resolves.toHaveLength(2)
})
