export function readBrowserOrigins(config: string | undefined, required: boolean): ReadonlySet<string> {
  if (!config?.trim()) {
    if (required) throw new Error("FRONTEND_URL must list at least one permitted browser origin")
    return new Set()
  }

  return new Set(config.split(",").map((entry) => {
    const value = entry.trim()
    try {
      const url = new URL(value)
      if ((url.protocol === "http:" || url.protocol === "https:") && !url.hostname.includes("*") &&
          (value === url.origin || value === url.origin + "/")) return url.origin
    } catch {
      // Report invalid configuration without echoing the supplied value.
    }
    throw new Error("FRONTEND_URL must contain only comma-separated HTTP(S) origins")
  }))
}
