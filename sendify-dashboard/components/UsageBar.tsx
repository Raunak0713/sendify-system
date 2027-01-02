/** Nearby text states the same amounts, so the bar stays decorative. */
export function UsageBar({ percent }: { percent: number }) {
  return (
    <div aria-hidden="true" className="h-6 overflow-hidden rounded-lg border-2 bg-cream">
      {percent > 0 && <div className="h-full border-r-2 bg-orange" style={{ width: `${Math.min(percent, 100)}%` }} />}
    </div>
  )
}
