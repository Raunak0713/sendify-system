// Fits 100 recipient IDs at their maximum length even when every UTF-16 code
// unit takes six JSON bytes, plus the remaining fields and payload structure.
export const MAX_SEND_BODY_BYTES = 160 * 1024

export async function readSendRequestBody(req: Request): Promise<
  { tooLarge: true } | { tooLarge: false; body: unknown }
> {
  const contentLength = req.headers.get("content-length")
  if (contentLength !== null && Number(contentLength) > MAX_SEND_BODY_BYTES) {
    return { tooLarge: true }
  }
  if (!req.body) return { tooLarge: false, body: null }

  const reader = req.body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const chunks: string[] = []
  let size = 0

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break

      size += value.byteLength
      if (size > MAX_SEND_BODY_BYTES) {
        void reader.cancel().catch(() => undefined)
        return { tooLarge: true }
      }
      chunks.push(decoder.decode(value, { stream: true }))
    }
    chunks.push(decoder.decode())
    return { tooLarge: false, body: JSON.parse(chunks.join("")) }
  } catch {
    void reader.cancel().catch(() => undefined)
    return { tooLarge: false, body: null }
  } finally {
    reader.releaseLock()
  }
}
