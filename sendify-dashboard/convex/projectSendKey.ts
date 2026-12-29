import type { Doc } from "./_generated/dataModel"

async function digest(key: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))
}

export async function matchesProjectSendKey(project: Doc<"projects">, candidate: string): Promise<boolean> {
  const [expected, received] = await Promise.all([digest(project.APIKEY), digest(candidate)])
  let difference = 0
  for (let index = 0; index < expected.length; index++) {
    difference |= expected[index]! ^ received[index]!
  }
  return difference === 0
}
