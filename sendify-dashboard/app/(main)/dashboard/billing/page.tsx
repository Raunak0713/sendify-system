"use client"

import { useState, useEffect, useRef } from "react"
import { useQuery } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import { ArrowRight, TriangleAlert } from "lucide-react"
import { PageBody, PageHeader } from "../../../../components/PageHeader"
import { UsageBar } from "../../../../components/UsageBar"
import { Button } from "../../../../components/ui/button"
import { Card, CardTitle } from "../../../../components/ui/card"
import { Input } from "../../../../components/ui/input"
import { cn } from "../../../../lib/utils"
import { Skeleton } from "../../../../components/ui/skeleton"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../../../components/ui/dialog"
import { NOTIFICATION_PACKS, calculateNotifications } from "../../../../lib/constants"
import { getNotificationBalance } from "../../../../lib/notification-balance"
import { isBillingEnabled } from "../../../../lib/billing-config"
import BillingPurchaseHistory from "../../../../components/BillingPurchaseHistory"

type PaymentCallback = {
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
}

type RazorpayOptions = {
  key: string
  amount: number
  currency: string
  name: string
  description: string
  order_id: string
  prefill: { contact: string; email: string }
  theme: { color: string }
  modal: { ondismiss: () => void }
  handler: (payment: PaymentCallback) => Promise<void>
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => {
      on(event: "payment.failed", listener: () => void): void
      open(): void
    }
  }
}

type CheckoutStatus =
  | { phase: "idle" }
  | { phase: "launching" | "open" | "verifying" | "credited" | "cancelled" | "failed"; message: string; reference?: string }
  | { phase: "pending" | "unconfirmed"; message: string; reference: string; payment: PaymentCallback }

type CheckoutProvider = "loading" | "ready" | "unavailable"

const MIN_AMOUNT = 100
const MAX_AMOUNT = 100_000
const CHECKOUT_REQUEST_TIMEOUT_MS = 15_000
const CHECKOUT_SCRIPT_TIMEOUT_MS = 15_000
const packGrid = "grid grid-cols-2 gap-4 sm:gap-5 xl:grid-cols-4 xl:gap-6"
const billingEnabled = isBillingEnabled()

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2,
})

function formatQuote({ amountPaise, notifications }: { amountPaise: number; notifications: number }) {
  const amount = amountPaise / 100
  return {
    total: inr.format(amount),
    quantity: notifications.toLocaleString("en-IN"),
    rate: `${inr.format(amount * 1_000 / notifications)} per 1,000 notifications`,
  }
}

function checkoutRequest(path: string, body: unknown) {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CHECKOUT_REQUEST_TIMEOUT_MS),
  })
}

export default function BillingPage() {
  const owner = useQuery(api.owner.checkExisting, {})
  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [selectedPack, setSelectedPack] = useState<(typeof NOTIFICATION_PACKS)[number] | null>(null)
  const [amountInput, setAmountInput] = useState("500")
  const [checkout, setCheckout] = useState<CheckoutStatus>({ phase: "idle" })
  const [checkoutProvider, setCheckoutProvider] = useState<CheckoutProvider>("loading")
  const [scriptAttempt, setScriptAttempt] = useState(0)
  const checkoutIntent = useRef<{ selection: string; id: string } | null>(null)
  const latestLaunch = useRef(0)
  const purchaseTrigger = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!billingEnabled) return
    if (typeof window.Razorpay === "function") {
      setCheckoutProvider("ready")
      return
    }

    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.async = true

    const timeout = window.setTimeout(() => finish("unavailable"), CHECKOUT_SCRIPT_TIMEOUT_MS)

    function finish(state: CheckoutProvider) {
      window.clearTimeout(timeout)
      script.onload = null
      script.onerror = null
      if (state === "unavailable") script.remove()
      setCheckoutProvider(state)
    }

    script.onload = () => finish(typeof window.Razorpay === "function" ? "ready" : "unavailable")
    script.onerror = () => finish("unavailable")
    document.body.appendChild(script)

    return () => {
      window.clearTimeout(timeout)
      script.onload = null
      script.onerror = null
      script.remove()
    }
  }, [scriptAttempt])

  function retryCheckoutScript() {
    setCheckoutProvider("loading")
    setScriptAttempt((attempt) => attempt + 1)
  }

  const numericAmount = Number(amountInput)
  const customAmount = /^[0-9]+$/.test(amountInput) && numericAmount >= MIN_AMOUNT && numericAmount <= MAX_AMOUNT
    ? numericAmount
    : null
  const customQuote = customAmount === null ? null : {
    amountPaise: customAmount * 100,
    notifications: calculateNotifications(customAmount),
  }
  const customPrice = customQuote && formatQuote(customQuote)
  const purchasePrice = selectedPack ? formatQuote(selectedPack) : customPrice

  const unresolvedPayment = checkout.phase === "pending" || checkout.phase === "unconfirmed" ? checkout : null
  const checkoutBusy = checkout.phase === "launching" || checkout.phase === "open" || checkout.phase === "verifying"
  const canStartCheckout = billingEnabled && !checkoutBusy && !unresolvedPayment

  useEffect(() => {
    if (checkout.phase === "cancelled" || checkout.phase === "failed") {
      purchaseTrigger.current?.focus()
    }
  }, [checkout.phase])

  function reviewPurchase(trigger: HTMLButtonElement, pack: typeof selectedPack) {
    purchaseTrigger.current = trigger
    setSelectedPack(pack)
    setPurchaseOpen(true)
  }

  const sliderAmount = customAmount ?? MIN_AMOUNT

  async function verifyPayment(payment: PaymentCallback, reference: string) {
    setCheckout({ phase: "verifying", message: "Verifying payment…", reference })
    try {
      const response = await checkoutRequest("/api/v1/verify-payment", payment)
      const result = await response.json()

      if (response.status === 202 && result.status === "pending") {
        setCheckout({ phase: "pending", message: "Payment is awaiting capture.", reference, payment })
        return
      }
      if (response.ok && result.success === true && result.status === "credited" && typeof result.notificationsAdded === "number") {
        checkoutIntent.current = null
        setCheckout({
          phase: "credited",
          message: `${result.notificationsAdded.toLocaleString("en-IN")} notifications added.`,
          reference,
        })
        return
      }
      if (response.ok && result.success === true && result.status === "already_processed") {
        checkoutIntent.current = null
        setCheckout({ phase: "credited", message: "Payment already processed.", reference })
        return
      }
      if (response.status === 409 && (result.status === "failed" || result.status === "refunded")) {
        checkoutIntent.current = null
        setCheckout({ phase: "failed", message: result.status === "failed" ? "Payment failed." : "Payment was refunded.", reference })
        return
      }
      throw new Error("Unexpected verification result")
    } catch {
      setCheckout({
        phase: "unconfirmed",
        message: "Payment status could not be confirmed. Check this payment again or contact support with the support reference.",
        reference,
        payment,
      })
    }
  }

  async function handlePurchase() {
    const quote = selectedPack
      ? { packId: selectedPack.id }
      : customQuote && { amountPaise: customQuote.amountPaise }
    if (!canStartCheckout || checkoutProvider !== "ready" || !quote) return

    const Razorpay = window.Razorpay
    if (typeof Razorpay !== "function") {
      setCheckoutProvider("unavailable")
      return
    }

    const selection = JSON.stringify(quote)
    if (checkoutIntent.current?.selection !== selection) {
      checkoutIntent.current = { selection, id: crypto.randomUUID() }
    }

    const launch = ++latestLaunch.current
    let reference: string | undefined
    setPurchaseOpen(false)
    setCheckout({ phase: "launching", message: "Opening Razorpay…" })
    try {
      const orderRes = await checkoutRequest("/api/v1/create-order", { quote, idempotencyKey: checkoutIntent.current.id })
      const order = await orderRes.json()
      if (!orderRes.ok || !order.success) throw new Error(order.error || "Failed to create order.")
      const providerOrderId: string = order.orderId
      const supportReference: string = order.reference
      reference = supportReference

      let returned = false
      let paymentFailed = false
      const rzp = new Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: "Sendify",
        description: `${order.notifications.toLocaleString("en-IN")} notifications`,
        order_id: providerOrderId,
        prefill: { contact: "", email: "" },
        theme: { color: "#FE6A33" },
        modal: { ondismiss: () => {
          if (returned || launch !== latestLaunch.current) return
          setCheckout(paymentFailed
            ? { phase: "failed", message: "Payment failed.", reference: supportReference }
            : { phase: "cancelled", message: "Checkout cancelled.", reference: supportReference })
        } },
        handler: async (payment) => {
          if (returned || launch !== latestLaunch.current) return
          returned = true
          await verifyPayment(payment, supportReference)
        },
      })
      // Razorpay can offer another payment method before dismissing its checkout.
      rzp.on("payment.failed", () => { paymentFailed = true })
      setCheckout({ phase: "open", message: "Checkout is open in Razorpay.", reference: supportReference })
      rzp.open()
    } catch (error) {
      setCheckout({
        phase: "failed",
        message: error instanceof Error && error.name !== "TimeoutError" && error.name !== "SyntaxError"
          ? error.message
          : "Checkout could not be opened. Please try again.",
        reference,
      })
    }
  }

  const header = (
    <>
      <PageHeader title="Billing" />
      {!billingEnabled && <p className="text-lg font-medium">Purchases are disabled in this environment.</p>}
    </>
  )

  if (owner === undefined) {
    return (
      <PageBody>
        {header}
        <p role="status" className="sr-only">Loading billing…</p>
        <Skeleton className="h-40" />
        <div className={packGrid}>
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-36" />)}
        </div>
        <Skeleton className="h-72" />
      </PageBody>
    )
  }

  const { allocation, charged, remaining, usagePercent, freeRemaining, purchasedRemaining } = getNotificationBalance(owner)

  return (
    <PageBody>
      {header}

      {checkout.phase !== "idle" && (
        <Card
          tone={checkout.phase === "credited" ? "mint" : checkout.phase === "failed" || checkout.phase === "unconfirmed" ? "peach" : "white"}
          className="flex flex-wrap items-center justify-between gap-4 px-6 py-5"
        >
          <div role="status" className="min-w-0 flex-1 basis-72">
            <p className="text-lg font-semibold">{checkout.message}</p>
            {"reference" in checkout && checkout.reference && (
              <p className="mt-1 break-all">Support reference <code className="font-mono">{checkout.reference}</code></p>
            )}
          </div>
          {unresolvedPayment && (
            <Button
              type="button"
              variant="outline"
              onClick={() => verifyPayment(unresolvedPayment.payment, unresolvedPayment.reference)}
            >
              Check payment status
            </Button>
          )}
        </Card>
      )}

      <Card
        as="section"
        aria-label="Balance"
        tone="sky"
        raised
        className="grid items-center gap-x-10 gap-y-5 px-6 py-6 sm:px-8 md:grid-cols-[auto_1fr]"
      >
        <div>
          <p className="text-xl font-semibold">Remaining</p>
          <p className="display mt-1.5 text-6xl sm:text-7xl">{remaining.toLocaleString("en-IN")}</p>
          {remaining <= 100 && (
            <p className="mt-2 flex items-center gap-2 font-semibold"><TriangleAlert aria-hidden="true" className="size-5" />Running low</p>
          )}
        </div>
        <div className="min-w-0 text-lg">
          <p className="mb-2.5 flex flex-wrap justify-between gap-x-5">
            <span className="font-semibold">{charged.toLocaleString("en-IN")} used</span>{" "}
            <span>of {allocation.toLocaleString("en-IN")}</span>
          </p>
          <UsageBar percent={usagePercent} />
          <dl className="mt-2.5 flex flex-wrap gap-x-9 gap-y-1 [&_dd]:font-bold [&_div]:flex [&_div]:gap-2">
            <div><dt>Free left</dt><dd>{freeRemaining.toLocaleString("en-IN")}</dd></div>
            <div><dt>Purchased left</dt><dd>{purchasedRemaining.toLocaleString("en-IN")}</dd></div>
          </dl>
        </div>
      </Card>

      <section aria-labelledby="packs-heading">
        <CardTitle id="packs-heading" className="mb-5">Packs</CardTitle>
        <div className={packGrid}>
          {NOTIFICATION_PACKS.map((pack) => {
            const price = formatQuote(pack)
            return (
              <button
                key={pack.id}
                type="button"
                onClick={(event) => reviewPurchase(event.currentTarget, pack)}
                disabled={!canStartCheckout}
                className="min-w-0 rounded-box border-2 bg-mint px-4 py-5 text-left transition-[translate,box-shadow] duration-100 enabled:hover:-translate-x-0.5 enabled:hover:-translate-y-0.5 enabled:hover:shadow-hard disabled:opacity-50 sm:px-6"
              >
                <span className="display block text-4xl sm:text-5xl">{price.total}</span>{" "}
                <span className="mt-2.5 block font-semibold sm:text-lg">{price.quantity} notifications</span>{" "}
                <span className="mt-1 block text-[0.9375rem]">{price.rate}</span>
              </button>
            )
          })}
        </div>
      </section>

      <div className="grid items-start gap-7 xl:grid-cols-2">
        <Card as="section" aria-labelledby="custom-amount-heading" className="p-6 sm:p-7">
          <CardTitle id="custom-amount-heading">Custom amount</CardTitle>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-4 sm:gap-x-6">
            <div className="relative w-29 sm:w-44">
              <label htmlFor="custom-amount" className="sr-only">Custom amount in rupees</label>
              <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-xl font-medium">₹</span>
              <Input
                id="custom-amount"
                type="text"
                inputMode="numeric"
                aria-invalid={customAmount === null}
                aria-describedby="custom-amount-range"
                value={amountInput}
                onChange={(event) => setAmountInput(event.target.value)}
                className="h-14 pr-2 pl-8 text-xl font-medium"
                placeholder="500"
              />
            </div>
            {customPrice && (
              <>
                <ArrowRight aria-hidden="true" className="size-6 shrink-0" />
                <div>
                  <p className="display text-3xl sm:text-4xl">{customPrice.quantity}</p>
                  <p className="text-lg">notifications</p>
                </div>
              </>
            )}
          </div>
          <input
            type="range"
            min={MIN_AMOUNT}
            max={MAX_AMOUNT}
            aria-label="Adjust custom amount in rupees"
            aria-describedby="custom-amount-range"
            aria-valuetext={`${sliderAmount.toLocaleString("en-IN")} rupees`}
            value={sliderAmount}
            onChange={(event) => setAmountInput(event.target.value)}
            className="slider mt-5"
          />
          <p id="custom-amount-range" className={cn("mt-1 text-[0.9375rem]", customAmount === null ? "font-semibold text-danger" : "text-soft")}>
            Enter a whole amount from ₹100 to ₹1,00,000.
          </p>
          {customPrice && <p className="mt-1 text-[0.9375rem] text-soft">{customPrice.rate}</p>}
          <Button
            type="button"
            size="lg"
            onClick={(event) => reviewPurchase(event.currentTarget, null)}
            disabled={!canStartCheckout || !customPrice}
            className="mt-5 w-full"
          >
            {customPrice ? `Buy ${customPrice.total} worth` : "Buy custom notifications"}
          </Button>
        </Card>

        <BillingPurchaseHistory />
      </div>

      <Dialog open={purchaseOpen} onOpenChange={setPurchaseOpen}>
        <DialogContent
          className="sm:max-w-md"
          onOpenAutoFocus={(event) => {
            // Start at the top, so a short window shows the quote before the payment button.
            event.preventDefault()
            if (event.target instanceof HTMLElement) event.target.focus()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (canStartCheckout) purchaseTrigger.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>Confirm purchase</DialogTitle>
            <DialogDescription>Secure payment via Razorpay: UPI, cards, or net banking.</DialogDescription>
          </DialogHeader>

          {purchasePrice && (
            <dl className="overflow-hidden rounded-box border-2 bg-white text-lg [&_dd]:text-right [&_dd]:font-semibold [&_div]:flex [&_div]:justify-between [&_div]:gap-5 [&_div]:px-5 [&_div]:py-3 [&_div:not(:first-child)]:border-t-[1.5px]">
              <div><dt>Amount</dt><dd>{purchasePrice.total}</dd></div>
              <div><dt>Notifications</dt><dd>{purchasePrice.quantity}</dd></div>
              <div><dt>Rate</dt><dd>{purchasePrice.rate}</dd></div>
            </dl>
          )}

          <div role="status" className={checkoutProvider === "ready" ? "sr-only" : undefined}>
            {checkoutProvider === "loading" && <p>Loading Razorpay checkout…</p>}
            {checkoutProvider === "unavailable" && <p className="font-semibold text-danger">Razorpay checkout could not load.</p>}
            {checkoutProvider === "ready" && <p>Razorpay checkout is ready.</p>}
          </div>
          {checkoutProvider === "unavailable" && (
            <Button type="button" variant="outline" className="h-12" onClick={retryCheckoutScript}>
              Retry loading Razorpay
            </Button>
          )}
          <Button
            type="button"
            size="lg"
            onClick={handlePurchase}
            disabled={!canStartCheckout || checkoutProvider !== "ready" || !purchasePrice}
          >
            Pay now
          </Button>
        </DialogContent>
      </Dialog>
    </PageBody>
  )
}
