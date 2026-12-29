export function getRecipientBearerToken(request: Request): string | null {
  return /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null
}
