import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"

export function dependencyExceptions() {
  const exceptions = JSON.parse(readFileSync(new URL("../dependency-exceptions.json", import.meta.url), "utf8"))
  if (!Array.isArray(exceptions)) throw new Error("Dependency exceptions must be an array.")

  for (const { scope, advisory, reason, expiresOn } of exceptions) {
    const expiry = new Date(expiresOn)
    if (
      typeof scope !== "string" || !scope.trim() ||
      typeof advisory !== "string" || !advisory.startsWith("https://") ||
      typeof reason !== "string" || !reason.trim() ||
      typeof expiresOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) ||
      Number.isNaN(expiry.getTime()) || expiry.toISOString().slice(0, 10) !== expiresOn
    ) {
      throw new Error("Each dependency exception needs a scope, advisory URL, reason, and UTC expiry date.")
    }
    if (expiry.getTime() <= Date.now()) throw new Error(`Dependency exception expired: ${scope} ${advisory}`)
  }
  return exceptions
}

export function auditDependencies(directory, scope) {
  const registry = process.env.SDK_AUDIT_REGISTRY
  if (!registry || !/^https?:\/\//i.test(registry) || !URL.canParse(registry)) {
    throw new Error("Set SDK_AUDIT_REGISTRY to the absolute HTTP(S) URL of the approved npm audit registry.")
  }
  const registryUrl = new URL(registry)
  const exceptions = dependencyExceptions()
  const graph = JSON.parse(readFileSync(join(directory, "package-lock.json"), "utf8"))
  const audit = JSON.parse(execFileSync("npm", [
    "audit", "--package-lock-only", "--omit=dev", "--audit-level=none", "--json", "--registry", registryUrl.href,
  ], { cwd: directory, encoding: "utf8" }))
  if (audit.error || !audit.vulnerabilities || !audit.metadata?.vulnerabilities) {
    throw new Error(`The npm registry did not provide a dependency audit for ${scope}.`)
  }

  const advisories = new Set()
  for (const { via } of Object.values(audit.vulnerabilities)) {
    for (const advisory of via) {
      if (typeof advisory === "string" && Object.hasOwn(audit.vulnerabilities, advisory)) continue
      if (typeof advisory?.url !== "string") throw new Error(`Missing npm advisory URL for ${scope}.`)
      advisories.add(advisory.url)
    }
  }
  const unapproved = [...advisories].filter((url) =>
    !exceptions.some((exception) => exception.scope === scope && exception.advisory === url))
  if (unapproved.length) throw new Error(`Unapproved npm advisories for ${scope}: ${unapproved.join(", ")}`)

  return { scope, graph, audit }
}
