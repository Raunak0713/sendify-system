import * as React from "react"

import { cn } from "../../lib/utils"

export const controlClass =
  "w-full min-w-0 rounded-control border-2 bg-cream px-4 text-base text-ink placeholder:text-soft disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:bg-white"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={cn(controlClass, "h-12 py-1", className)} {...props} />
}

export { Input }
