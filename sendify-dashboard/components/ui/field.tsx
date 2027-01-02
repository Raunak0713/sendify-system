import * as React from "react"

import { cn } from "../../lib/utils"

export function FieldLabel({ className, optional, children, ...props }: React.ComponentProps<"label"> & { optional?: boolean }) {
  return (
    <label className={cn("mb-2 block font-semibold", className)} {...props}>
      {children}
      {optional && <>{" "}<span className="font-normal text-soft">(optional)</span></>}
    </label>
  )
}

export function FieldError({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn("mt-1.5 text-[0.9375rem] font-semibold text-danger", className)} {...props} />
}
