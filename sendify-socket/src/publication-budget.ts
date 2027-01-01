const defaults = {
  windowMs: 10_000,
  publisherRequests: 1_200,
  projectRecipients: 600,
  concurrentRequestBodies: 64,
  concurrentPublications: 32,
  concurrentPerProject: 8,
}

export type PublicationBudgetOptions = Partial<typeof defaults>

type Admission = { status: 429 | 503; retryAfter: number } | { release: () => void }

export function createPublicationBudget(options: PublicationBudgetOptions = {}) {
  const limits = { ...defaults, ...options }
  for (const limit of Object.values(limits)) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("Invalid relay publication budget")
  }
  if (limits.concurrentPerProject > limits.concurrentPublications) {
    throw new Error("Invalid relay project concurrency budget")
  }

  let resetAt = 0
  let publisherRequests = 0
  let readingRequestBodies = 0
  let inFlight = 0
  const projectRecipients = new Map<string, number>()
  const projectInFlight = new Map<string, number>()

  function resetWindow(now: number) {
    if (now < resetAt) return
    resetAt = now + limits.windowMs
    publisherRequests = 0
    projectRecipients.clear()
  }

  function admitPublisher() {
    const now = performance.now()
    resetWindow(now)
    if (publisherRequests >= limits.publisherRequests) return Math.ceil((resetAt - now) / 1_000)
    publisherRequests++
    return null
  }

  function readRequestBody() {
    if (readingRequestBodies >= limits.concurrentRequestBodies) return null
    readingRequestBodies++
    return () => { readingRequestBodies-- }
  }

  function admitProject(projectId: string, recipients: number): Admission {
    const now = performance.now()
    resetWindow(now)
    const concurrent = projectInFlight.get(projectId) ?? 0
    const used = projectRecipients.get(projectId) ?? 0
    if (used + recipients > limits.projectRecipients) {
      return { status: 429, retryAfter: Math.ceil((resetAt - now) / 1_000) }
    }
    if (concurrent >= limits.concurrentPerProject) return { status: 429, retryAfter: 1 }
    if (inFlight >= limits.concurrentPublications) return { status: 503, retryAfter: 1 }

    projectRecipients.set(projectId, used + recipients)
    projectInFlight.set(projectId, concurrent + 1)
    inFlight++
    return {
      release() {
        inFlight--
        const remaining = (projectInFlight.get(projectId) ?? 1) - 1
        if (remaining === 0) projectInFlight.delete(projectId)
        else projectInFlight.set(projectId, remaining)
      },
    }
  }

  return { admitPublisher, readRequestBody, admitProject }
}
