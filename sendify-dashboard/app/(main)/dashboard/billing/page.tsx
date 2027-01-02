"use client"

import { useState, useEffect, useRef } from "react"
import { useQuery } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import { Bell, Sparkles, Info } from "lucide-react"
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
  const sliderPercent = (sliderAmount - MIN_AMOUNT) / (MAX_AMOUNT - MIN_AMOUNT) * 100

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
        theme: { color: "#FF4D00" },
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

  // --- Loading ---
  if (owner === undefined) {
    return (
      <div className="p-6 lg:p-8 max-w-4xl mx-auto space-y-8">
        <Skeleton className="h-8 w-28 rounded-lg bg-white/5" />
        <Skeleton className="h-4 w-52 rounded-lg bg-white/5" />
        <Skeleton className="h-20 w-full rounded-2xl bg-white/5" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl bg-white/5" />
          ))}
        </div>
      </div>
    )
  }

  const { allocation, charged, remaining, usagePercent, freeRemaining, purchasedRemaining } = getNotificationBalance(owner)
  const lowNotifs = remaining <= 100

  return (
    <div className="p-6 lg:p-8 max-w-4xl mx-auto space-y-10">

      {/* ─── Header ──────────────────────────────────── */}
      <div className="animate-fade-in">
        <h1 className="text-3xl font-bold tracking-tight text-white">Billing</h1>
        <p className="text-[#9A9A9A] mt-1.5 text-sm">{billingEnabled ? "Purchase notifications — packs starting at ₹99" : "Purchases are disabled in this environment."}</p>
      </div>

      {checkout.phase !== "idle" && (
        <div className="rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/60 p-4 text-sm text-white">
          <div role="status">
            <p>{checkout.message}</p>
            {"reference" in checkout && checkout.reference && (
              <p className="mt-1 break-all text-[#9A9A9A]">Support reference {checkout.reference}</p>
            )}
          </div>
          {unresolvedPayment && (
            <button
              type="button"
              onClick={() => verifyPayment(unresolvedPayment.payment, unresolvedPayment.reference)}
              className="mt-3 rounded-lg bg-white/[0.08] px-3 py-2 font-medium hover:bg-white/[0.14]"
            >
              Check payment status
            </button>
          )}
        </div>
      )}

      {/* ─── Usage bar ───────────────────────────────── */}
      <div className="bg-[#1A1A1D]/60 backdrop-blur-sm rounded-2xl border border-white/[0.06] p-6 animate-fade-in-up delay-75">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <Bell size={15} className="text-[#FFA500]" />
            <span className="text-sm font-medium text-white/70">Usage</span>
          </div>
          <span className="text-xs text-[#9A9A9A]">
            <span className="text-white font-medium">{charged.toLocaleString("en-IN")} charged</span>
            {" of "}
            {allocation.toLocaleString("en-IN")} allocated
          </span>
        </div>
        <div className="h-2 bg-white/[0.06] rounded-full overflow-hidden" aria-hidden="true">
          <div
            className="h-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-full transition-all duration-700"
            style={{ width: `${usagePercent}%` }}
          />
        </div>
        <p className={`text-xs mt-2 flex items-center gap-1.5 ${lowNotifs ? "text-red-400/80" : "text-[#9A9A9A]"}`}>
          {lowNotifs && <Info size={12} aria-hidden="true" />}
          {remaining.toLocaleString("en-IN")} notifications remaining
        </p>
        <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#9A9A9A]">
          <div className="flex gap-1.5">
            <dt>Free remaining</dt>
            <dd className="text-white">{freeRemaining.toLocaleString("en-IN")}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt>Purchased remaining</dt>
            <dd className="text-white">{purchasedRemaining.toLocaleString("en-IN")}</dd>
          </div>
        </dl>
      </div>

      {/* ─── Notification packs ──────────────────────── */}
      <div className="animate-fade-in-up delay-150">
        <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-4">Packs</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {NOTIFICATION_PACKS.map((pack) => {
            const price = formatQuote(pack)
            return (
              <button
                key={pack.id}
                onClick={(event) => reviewPurchase(event.currentTarget, pack)}
                disabled={!canStartCheckout}
                className="group relative disabled:opacity-50 text-left rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-5 hover:border-[#FF4D00]/30 hover:bg-[#1A1A1D]/70 transition-all duration-300"
              >
                <p className="text-2xl font-bold text-white tracking-tight">{price.total}</p>
                <p className="text-sm text-white/80 mt-1">{price.quantity} notifications</p>
                <p className="text-xs text-[#9A9A9A]/60 mt-1.5">{price.rate}</p>
              </button>
            )
          })}
        </div>
      </div>

      {/* ─── Custom amount ──────────────────────────── */}
      <div className="animate-fade-in-up delay-225">
        <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-4">Custom Amount</h2>
        <div className="rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
            {/* Slider */}
            <div className="flex-1 w-full space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#9A9A9A]/60">₹{MIN_AMOUNT}</span>
                <span className="text-xs text-[#9A9A9A]/60">₹{MAX_AMOUNT.toLocaleString("en-IN")}</span>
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
                className="w-full h-6 appearance-none rounded-full
                  focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-white
                  [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5
                  [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-gradient-to-r [&::-webkit-slider-thumb]:from-[#FF4D00] [&::-webkit-slider-thumb]:to-[#FFC700]
                  [&::-webkit-slider-thumb]:shadow-lg [&::-webkit-slider-thumb]:shadow-[#FF4D00]/30 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:active:cursor-grabbing
                  [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:h-5
                  [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#FF4D00]
                  [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-grab"
                style={{
                  background: `linear-gradient(to right, #FF4D00 ${sliderPercent}%, rgba(255,255,255,0.08) ${sliderPercent}%) center / 100% 6px no-repeat`,
                }}
              />
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="custom-amount" className="text-sm text-[#9A9A9A]">Custom amount in rupees</label>
                <input
                  id="custom-amount"
                  type="text"
                  inputMode="numeric"
                  aria-invalid={customAmount === null}
                  aria-describedby="custom-amount-range"
                  value={amountInput}
                  onChange={(event) => setAmountInput(event.target.value)}
                  className="w-28 bg-transparent border-b border-white/[0.1] px-1 py-1 text-lg font-semibold text-white focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-white"
                  placeholder="500"
                />
                <span id="custom-amount-range" className={customAmount === null ? "text-xs text-red-400" : "text-xs text-[#9A9A9A]/60"}>
                  Enter a whole amount from ₹100 to ₹1,00,000.
                </span>
              </div>
            </div>

            {/* Live calculation */}
            {customPrice && (
              <div className="shrink-0 w-full sm:w-48 bg-white/[0.03] rounded-xl p-4 text-center">
                <p className="text-2xl font-bold text-white">{customPrice.quantity}</p>
                <p className="text-xs text-[#9A9A9A]/70 mt-0.5">notifications</p>
                <p className="text-[11px] text-[#9A9A9A]/50 mt-2">{customPrice.rate}</p>
              </div>
            )}
          </div>

          <button
            onClick={(event) => reviewPurchase(event.currentTarget, null)}
            disabled={!canStartCheckout || !customPrice}
            className="mt-5 w-full py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-white font-medium text-sm transition-all disabled:opacity-50"
          >
            {customPrice ? `Buy ${customPrice.total} worth of notifications` : "Buy custom notifications"}
          </button>
        </div>
      </div>

      {/* ─── Purchase Dialog ────────────────────────── */}
      <Dialog open={purchaseOpen} onOpenChange={setPurchaseOpen}>
        <DialogContent
          className="bg-[#1A1A1D] border border-white/[0.08] rounded-2xl shadow-2xl max-w-sm"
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
            <div className="flex items-center gap-3 mb-1">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF4D00] to-[#FFC700] flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-black" />
              </div>
              <DialogTitle className="text-xl font-bold text-white">Confirm Purchase</DialogTitle>
            </div>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            {purchasePrice && (
              <div className="bg-white/[0.03] rounded-xl p-4">
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-sm text-[#9A9A9A]">Amount</span>
                  <span className="text-sm font-semibold text-white">
                    {purchasePrice.total}
                  </span>
                </div>
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-sm text-[#9A9A9A]">Notifications</span>
                  <span className="text-sm font-semibold text-white">
                    {purchasePrice.quantity}
                  </span>
                </div>
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-sm text-[#9A9A9A]">Rate</span>
                  <span className="text-sm text-[#9A9A9A]">
                    {purchasePrice.rate}
                  </span>
                </div>
              </div>
            )}

            <div role="status" className={checkoutProvider === "ready" ? "sr-only" : "text-sm text-[#9A9A9A]"}>
              {checkoutProvider === "loading" && <p>Loading Razorpay checkout…</p>}
              {checkoutProvider === "unavailable" && <p>Razorpay checkout could not load.</p>}
              {checkoutProvider === "ready" && <p>Razorpay checkout is ready.</p>}
            </div>
            {checkoutProvider === "unavailable" && (
              <button
                type="button"
                onClick={retryCheckoutScript}
                className="w-full rounded-xl bg-white/[0.08] py-2.5 text-sm font-medium text-white hover:bg-white/[0.14]"
              >
                Retry loading Razorpay
              </button>
            )}

            <button
              onClick={handlePurchase}
              disabled={!canStartCheckout || checkoutProvider !== "ready" || !purchasePrice}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold text-sm hover:shadow-lg hover:shadow-[#FF4D00]/25 active:scale-[0.99] transition-all disabled:opacity-50 flex items-center justify-center gap-2"
            >
              Pay Now
            </button>

            <DialogDescription className="text-[11px] text-[#9A9A9A]/40 text-center">
              Secure payment via Razorpay · UPI, Cards, Net Banking
            </DialogDescription>
          </div>
        </DialogContent>
      </Dialog>

      <BillingPurchaseHistory />
    </div>
  )
}
