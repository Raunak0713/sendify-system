import type { Doc } from "./_generated/dataModel"

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export async function hashProjectSendKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
  return toHex(new Uint8Array(digest))
}

export function newProjectSendKey(): string {
  return `sendify_${toHex(crypto.getRandomValues(new Uint8Array(32)))}`
}

export async function matchesProjectSendKey(project: Doc<"projects">, candidate: string): Promise<boolean> {
  const expected = project.sendKeyHash ?? (project.APIKEY === undefined ? null : await hashProjectSendKey(project.APIKEY))
  return expected !== null && matchesKeyDigest(expected, candidate)
}

export async function matchesKeyDigest(expected: string, candidate: string): Promise<boolean> {
  const received = await hashProjectSendKey(candidate)
  let difference = 0
  for (let index = 0; index < received.length; index++) {
    difference |= expected.charCodeAt(index) ^ received.charCodeAt(index)
  }
  return difference === 0
}
