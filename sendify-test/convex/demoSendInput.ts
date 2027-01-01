const maxRecipientsPerSend = 10;

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

function isButtonUrl(value: unknown): value is string {
  if (!isText(value, 2048)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
}

export function parseDemoSendInput(body: unknown) {
  if (typeof body !== "object" || body === null) return null;
  const { projectId, userIds, content, buttonText, buttonUrl, idempotencyKey } = body as Record<string, unknown>;

  if (
    !isText(projectId, 128) ||
    !Array.isArray(userIds) ||
    userIds.length === 0 ||
    userIds.length > maxRecipientsPerSend ||
    !userIds.every((userId) => isText(userId, 128) && /^[A-Za-z0-9_-]+$/.test(userId)) ||
    !isText(content, 1024) ||
    (buttonText !== undefined && !isText(buttonText, 100)) ||
    (buttonUrl !== undefined && !isButtonUrl(buttonUrl)) ||
    (idempotencyKey !== undefined && !isIdempotencyKey(idempotencyKey))
  ) {
    return null;
  }

  return {
    projectId,
    userIds: [...new Set<string>(userIds)],
    content,
    ...(buttonText === undefined ? {} : { buttonText }),
    ...(buttonUrl === undefined ? {} : { buttonUrl }),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  };
}
