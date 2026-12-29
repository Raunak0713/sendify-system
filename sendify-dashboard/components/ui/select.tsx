"use client"

import {
  forwardRef,
  createContext,
  useContext,
  useState,
  type ReactNode,
} from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "../../lib/utils"

// ─── Context ─────────────────────────────────────────

interface SelectContextValue {
  value: string
  onSelect: (value: string) => void
  open: boolean
  setOpen: (open: boolean) => void
}

const SelectContext = createContext<SelectContextValue | null>(null)

function useSelectContext() {
  const ctx = useContext(SelectContext)
  if (!ctx) throw new Error("Select components must be used within <Select>")
  return ctx
}

// ─── Root ────────────────────────────────────────────

export function Select({
  value,
  onValueChange,
  children,
}: {
  value: string
  onValueChange: (value: string) => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <SelectContext.Provider value={{ value, onSelect: onValueChange, open, setOpen }}>
      {children}
    </SelectContext.Provider>
  )
}

// ─── Trigger ─────────────────────────────────────────

export const SelectTrigger = forwardRef<
  HTMLButtonElement,
  { className?: string; children: ReactNode }
>(({ className, children, ...props }, ref) => {
  const { setOpen } = useSelectContext()
  return (
    <button
      ref={ref}
      type="button"
      onClick={() => setOpen(true)}
      className={cn(
        "flex w-full items-center justify-between rounded-xl border border-white/10 bg-[#0F0F11] px-4 py-2.5 text-sm text-white",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown size={16} className="text-[#9A9A9A] shrink-0 ml-2" />
    </button>
  )
})
SelectTrigger.displayName = "SelectTrigger"

export function SelectValue({ placeholder }: { placeholder?: string }) {
  const { value } = useSelectContext()
  return <span className={value ? "text-white" : "text-[#9A9A9A]"}>{value || placeholder}</span>
}

// ─── Content ─────────────────────────────────────────

export function SelectContent({ children, className }: { children: ReactNode; className?: string }) {
  const { open, setOpen } = useSelectContext()
  if (!open) return null
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
      <div className={cn("absolute z-50 mt-1 w-full rounded-xl border border-white/10 bg-[#1A1A1D] py-1 shadow-xl", className)}>
        {children}
      </div>
    </>
  )
}

// ─── Item ────────────────────────────────────────────

export function SelectItem({
  value,
  children,
  className,
}: {
  value: string
  children: ReactNode
  className?: string
}) {
  const { value: selectedValue, onSelect, setOpen } = useSelectContext()
  const active = selectedValue === value

  return (
    <button
      type="button"
      onClick={() => {
        onSelect(value)
        setOpen(false)
      }}
      className={cn(
        "w-full text-left px-4 py-2 text-sm transition-colors",
        active ? "text-white bg-white/5" : "text-[#9A9A9A] hover:text-white hover:bg-white/5",
        className,
      )}
    >
      {children}
    </button>
  )
}
