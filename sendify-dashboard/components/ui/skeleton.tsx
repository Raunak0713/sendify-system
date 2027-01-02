import { cn } from "../../lib/utils"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="skeleton" className={cn("animate-pulse rounded-box border-2 border-ink/20 bg-ink/5", className)} {...props} />
  )
}

export { Skeleton }
