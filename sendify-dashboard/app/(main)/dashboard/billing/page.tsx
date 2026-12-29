"use client"

import { useState, useCallback, useEffect, useRef } from "react"
import { useQuery } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import { Bell, Sparkles, Loader2, Info } from "lucide-react"
import { Skeleton } from "../../../../components/ui/skeleton"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../../../components/ui/dialog"
import { toast } from "sonner"
import { toastStyles } from "../../../../lib/toast"
import { NOTIFICATION_PACKS, calculateNotifications } from "../../../../lib/constants"

declare global {
  interface Window {
    Razorpay: any
  }
}

const MIN_AMOUNT = 100
const MAX_AMOUNT = 100_000

export default function BillingPage() {
  const owner = useQuery(api.owner.checkExisting, {})
  const [purchaseOpen, setPurchaseOpen] = useState(false)

  // --- Pack or custom selection ---
  const [selectedPack, setSelectedPack] = useState<(typeof NOTIFICATION_PACKS)[number] | null>(null)
  const [customMode, setCustomMode] = useState(false)
  const [amountInput, setAmountInput] = useState("500")

  // --- Payment state ---
  const [loading, setLoading] = useState(false)
  const checkoutIntent = useRef<{ selection: string; id: string } | null>(null)

  // Load Razorpay
  useEffect(() => {
    if (typeof window === "undefined" || window.Razorpay) return
    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.async = true
    document.body.appendChild(script)
  }, [])

  const numericAmount = Number(amountInput)
  const customAmount = /^[0-9]+$/.test(amountInput) && numericAmount >= MIN_AMOUNT && numericAmount <= MAX_AMOUNT
    ? numericAmount
    : null
  const customNotifications = customAmount === null ? null : calculateNotifications(customAmount)
  const purchaseAmount = selectedPack ? selectedPack.amountPaise / 100 : customAmount
  const purchaseNotifications = selectedPack?.notifications ?? customNotifications
  const purchaseRate = purchaseAmount !== null && purchaseNotifications !== null
    ? (purchaseAmount / purchaseNotifications).toFixed(2)
    : null

  const handlePackSelect = (pack: (typeof NOTIFICATION_PACKS)[number]) => {
    setSelectedPack(pack)
    setCustomMode(false)
    setPurchaseOpen(true)
  }

  const handleCustomSelect = () => {
    setSelectedPack(null)
    setCustomMode(true)
    setPurchaseOpen(true)
  }

  // Convert the current amount to a position on the logarithmic slider.
  const sliderValue = Math.round(Math.log((customAmount ?? MIN_AMOUNT) / MIN_AMOUNT) / Math.log(MAX_AMOUNT / MIN_AMOUNT) * 1000)

  const handlePurchase = useCallback(async () => {
    const quote = customMode
      ? (customAmount === null ? null : { amountPaise: customAmount * 100 })
      : (selectedPack ? { packId: selectedPack.id } : null)
    if (!quote) return

    const selection = JSON.stringify(quote)
    if (checkoutIntent.current?.selection !== selection) {
      checkoutIntent.current = { selection, id: crypto.randomUUID() }
    }

    setLoading(true)
    try {
      // 1. Create order
      const orderRes = await fetch("/api/v1/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quote, idempotencyKey: checkoutIntent.current.id }),
      })
      const orderData = await orderRes.json()
      if (!orderData.success) throw new Error(orderData.error || "Failed to create order")

      // 2. Open Razorpay Checkout
      if (!window.Razorpay) throw new Error("Razorpay SDK not loaded. Please refresh.")

      const options = {
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: "Sendify",
        description: `${orderData.notifications.toLocaleString("en-IN")} notifications`,
        order_id: orderData.orderId,
        prefill: { contact: "", email: "" },
        theme: { color: "#FF4D00" },
        modal: { ondismiss: () => setLoading(false) },
        handler: async function (response: {
          razorpay_order_id: string
          razorpay_payment_id: string
          razorpay_signature: string
        }) {
          try {
            const verifyRes = await fetch("/api/v1/verify-payment", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(response),
            })
            const verification = await verifyRes.json()
            if (verification.success || verification.status === "pending") {
              if (verification.status === "pending") {
                toast.info(verification.message || "Payment is pending capture.")
              } else if (verification.status === "credited") {
                toast.success(`${verification.notificationsAdded.toLocaleString("en-IN")} notifications added.`, toastStyles.success)
              } else {
                toast.success("Payment already processed.", toastStyles.success)
              }
              checkoutIntent.current = null
              setPurchaseOpen(false)
              setSelectedPack(null)
              setCustomMode(false)
            } else {
              toast.error(verification.error || "Payment status is unavailable. Contact support if you were charged.", toastStyles.error)
            }
          } catch {
            toast.error("Payment status is unavailable. Contact support if you were charged.", toastStyles.error)
          } finally {
            setLoading(false)
          }
        },
      }

      const rzp = new window.Razorpay(options)
      rzp.on("payment.failed", () => {
        toast.error("Payment failed. Please try again.", toastStyles.error)
        setLoading(false)
      })
      rzp.open()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong", toastStyles.error)
      setLoading(false)
    }
  }, [customMode, customAmount, selectedPack])

  // --- Loading ---
  if (owner === undefined) {
    return (
      <div className="p-6 lg:p-8 max-w-4xl mx-auto space-y-8">
        <Skeleton className="h-8 w-28 rounded-lg bg-white/5" />
        <Skeleton className="h-4 w-52 rounded-lg bg-white/5" />
        <Skeleton className="h-20 w-full rounded-2xl bg-white/5" />
        <div className="grid grid-cols-4 gap-3">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl bg-white/5" />
          ))}
        </div>
      </div>
    )
  }

  const totalAvailable = (owner?.totalCredits ?? 5) * 100 + (owner?.totalPurchasedNotifications ?? 0)
  const sent = owner?.notificationSent ?? 0
  const remaining = Math.max(totalAvailable - sent, 0)
  const usagePct = totalAvailable > 0 ? Math.min((sent / totalAvailable) * 100, 100) : 0
  const lowNotifs = remaining <= 100

  return (
    <div className="p-6 lg:p-8 max-w-4xl mx-auto space-y-10">

      {/* ─── Header ──────────────────────────────────── */}
      <div className="animate-fade-in">
        <h1 className="text-3xl font-bold tracking-tight text-white">Billing</h1>
        <p className="text-[#9A9A9A] mt-1.5 text-sm">Purchase notifications — packs starting at ₹99</p>
      </div>

      {/* ─── Usage bar ───────────────────────────────── */}
      <div className="bg-[#1A1A1D]/60 backdrop-blur-sm rounded-2xl border border-white/[0.06] p-6 animate-fade-in-up delay-75">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <Bell size={15} className="text-[#FFA500]" />
            <span className="text-sm font-medium text-white/70">Usage</span>
          </div>
          <span className="text-xs text-[#9A9A9A]">
            <span className="text-white font-medium">{sent.toLocaleString("en-IN")}</span>
            {" / "}
            {totalAvailable.toLocaleString("en-IN")} notifications
          </span>
        </div>
        <div className="h-2 bg-white/[0.06] rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-full transition-all duration-700"
            style={{ width: `${usagePct}%` }}
          />
        </div>
        {lowNotifs && (
          <p className="text-xs text-red-400/80 mt-2 flex items-center gap-1.5">
            <Info size={12} />
            {remaining === 0 ? "No notifications remaining." : `${remaining.toLocaleString("en-IN")} notifications left.`}
          </p>
        )}
      </div>

      {/* ─── Notification packs ──────────────────────── */}
      <div className="animate-fade-in-up delay-150">
        <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-4">Packs</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {NOTIFICATION_PACKS.map((pack) => (
            <button
              key={pack.notifications}
              onClick={() => handlePackSelect(pack)}
              className="group relative text-left rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/40 p-5 hover:border-[#FF4D00]/30 hover:bg-[#1A1A1D]/70 transition-all duration-300"
            >
              {pack.popular && (
                <span className="absolute -top-2.5 right-3 text-[10px] font-semibold text-black bg-gradient-to-r from-[#FF4D00] to-[#FFC700] px-2 py-0.5 rounded-full">
                  BEST VALUE
                </span>
              )}
              <p className="text-2xl font-bold text-white tracking-tight">{pack.label}</p>
              <p className="text-sm text-white/80 mt-1">{pack.notifications.toLocaleString("en-IN")}</p>
              <p className="text-xs text-[#9A9A9A]/60 mt-1.5">
                ₹{pack.amountPaise / 100}/1K
              </p>
            </button>
          ))}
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
                min={0}
                max={1000}
                aria-label="Adjust custom amount"
                value={sliderValue}
                onChange={(event) => {
                  const position = Number(event.target.value) / 1000
                  setAmountInput(String(Math.round(MIN_AMOUNT * Math.pow(MAX_AMOUNT / MIN_AMOUNT, position))))
                }}
                className="w-full h-1.5 appearance-none bg-white/[0.08] rounded-full outline-none
                  [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5
                  [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-gradient-to-r [&::-webkit-slider-thumb]:from-[#FF4D00] [&::-webkit-slider-thumb]:to-[#FFC700]
                  [&::-webkit-slider-thumb]:shadow-lg [&::-webkit-slider-thumb]:shadow-[#FF4D00]/30 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:active:cursor-grabbing
                  [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:h-5
                  [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#FF4D00]
                  [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-grab"
                style={{
                  background: `linear-gradient(to right, #FF4D00 ${(sliderValue / 1000) * 100}%, rgba(255,255,255,0.08) ${(sliderValue / 1000) * 100}%)`,
                }}
              />
              <div className="flex items-center gap-3">
                <span className="text-sm text-[#9A9A9A]">₹</span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Custom amount in rupees"
                  aria-invalid={customAmount === null}
                  aria-describedby="custom-amount-range"
                  value={amountInput}
                  onChange={(event) => setAmountInput(event.target.value)}
                  className="w-28 bg-transparent border-b border-white/[0.1] px-1 py-1 text-lg font-semibold text-white outline-none focus:border-[#FF4D00]/50 transition-colors"
                  placeholder="500"
                />
                <span id="custom-amount-range" className={customAmount === null ? "text-xs text-red-400" : "text-xs text-[#9A9A9A]/60"}>
                  Enter a whole amount from ₹100 to ₹1,00,000.
                </span>
              </div>
            </div>

            {/* Live calculation */}
            {customAmount !== null && customNotifications !== null && (
              <div className="shrink-0 w-full sm:w-48 bg-white/[0.03] rounded-xl p-4 text-center">
                <p className="text-2xl font-bold text-white">{customNotifications.toLocaleString("en-IN")}</p>
                <p className="text-xs text-[#9A9A9A]/70 mt-0.5">notifications</p>
                <p className="text-[11px] text-[#9A9A9A]/50 mt-2">₹{(customAmount / customNotifications).toFixed(2)}/notification</p>
              </div>
            )}
          </div>

          <button
            onClick={handleCustomSelect}
            disabled={loading || customAmount === null}
            className="mt-5 w-full py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-white font-medium text-sm transition-all disabled:opacity-50"
          >
            {customAmount === null ? "Buy custom notifications" : `Buy ₹${customAmount.toLocaleString("en-IN")} worth of notifications`}
          </button>
        </div>
      </div>

      {/* ─── Purchase Dialog ────────────────────────── */}
      <Dialog open={purchaseOpen} onOpenChange={(open) => {
        if (!loading) {
          setPurchaseOpen(open)
          if (!open) { setSelectedPack(null); setCustomMode(false) }
        }
      }}>
        <DialogContent className="bg-[#1A1A1D] border border-white/[0.08] rounded-2xl shadow-2xl max-w-sm">
          <DialogHeader>
            <div className="flex items-center gap-3 mb-1">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF4D00] to-[#FFC700] flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-black" />
              </div>
              <DialogTitle className="text-xl font-bold text-white">Confirm Purchase</DialogTitle>
            </div>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            {purchaseAmount !== null && purchaseNotifications !== null && (
              <div className="bg-white/[0.03] rounded-xl p-4">
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-sm text-[#9A9A9A]">Amount</span>
                  <span className="text-sm font-semibold text-white">
                    ₹{purchaseAmount.toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-sm text-[#9A9A9A]">Notifications</span>
                  <span className="text-sm font-semibold text-white">
                    {purchaseNotifications.toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-sm text-[#9A9A9A]">Rate</span>
                  <span className="text-sm text-[#9A9A9A]">
                    ₹{purchaseRate}/notification
                  </span>
                </div>
              </div>
            )}

            <button
              onClick={handlePurchase}
              disabled={loading || purchaseAmount === null}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold text-sm hover:shadow-lg hover:shadow-[#FF4D00]/25 active:scale-[0.99] transition-all disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {loading ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Opening Razorpay...</>
              ) : (
                "Pay Now"
              )}
            </button>

            <p className="text-[11px] text-[#9A9A9A]/40 text-center">
              Secure payment via Razorpay · UPI, Cards, Net Banking
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
