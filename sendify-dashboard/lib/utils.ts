import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// Names added to the theme in app/globals.css, so a later class can replace an earlier one.
const twMerge = extendTailwindMerge({
  extend: { theme: { shadow: ["hard", "hard-sm"], radius: ["box", "control"] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
