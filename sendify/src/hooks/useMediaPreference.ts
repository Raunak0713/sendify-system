"use client"

import { useCallback, useSyncExternalStore } from "react"

// Hosts may render the SDK without a matchMedia polyfill, so every query is
// optional and falls back to the non-preferring default. The server snapshot is
// always false so the first client render still matches server markup.
export function useMediaPreference(query: string) {
  const subscribe = useCallback((onChange: () => void) => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {}
    const media = window.matchMedia(query)
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange)
      return () => media.removeEventListener("change", onChange)
    }
    if (typeof media.addListener === "function") {
      media.addListener(onChange)
      return () => media.removeListener(onChange)
    }
    return () => {}
  }, [query])

  const getSnapshot = useCallback(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false
    return window.matchMedia(query).matches
  }, [query])

  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}

export function usePrefersReducedMotion() {
  return useMediaPreference("(prefers-reduced-motion: reduce)")
}

export function useForcedColors() {
  return useMediaPreference("(forced-colors: active)")
}
