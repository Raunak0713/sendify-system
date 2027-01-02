// A stand-in for the Sendify API and relay. It keeps everything in memory on this computer.
// sendify-dashboard/demo-tests/example-contract.test.ts runs the same exchange against this
// file and the real API and relay.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { projectId, sendKey } from "./config.mjs";

const pageSize = 25;
const sessionLifetime = 60 * 60_000;
// README.md states these limits.
export const retention = 60 * 60_000;
const sweepInterval = 60_000;

const text = (value, limit) => typeof value === "string" && value.trim().length > 0 && value.length <= limit;
const optionalText = (value, limit) => value === undefined || text(value, limit);

export async function startSandbox({ port = 0, allowOrigin }) {
  const notifications = new Map();
  const sends = new Map();
  const sessions = new Map();

  const digest = (token) => createHash("sha256").update(token).digest("hex");
  function readSession(token) {
    const session = typeof token === "string" ? sessions.get(digest(token)) : undefined;
    return session && session.expiresAt > Date.now() ? session : null;
  }

  // A notification holds its own recipients, so deleting it leaves no link behind.
  function sweep() {
    const now = Date.now();
    for (const records of [notifications, sends]) {
      for (const [id, { createdAt }] of records) if (createdAt + retention <= now) records.delete(id);
    }
    for (const [id, { expiresAt }] of sessions) if (expiresAt <= now) sessions.delete(id);
  }
  const sweeper = setInterval(sweep, sweepInterval);

  function accept({ userIds, content, buttonText, buttonUrl }, key) {
    const request = JSON.stringify([userIds, content, buttonText, buttonUrl]);
    const previous = key === undefined ? undefined : sends.get(key);
    if (previous) {
      return previous.request === request
        ? [200, { success: true, notificationId: previous.notificationId, delivery: "queued" }]
        : [409, { success: false, code: "IDEMPOTENCY_CONFLICT", error: "Idempotency key already used for a different send" }];
    }

    const notificationId = randomUUID();
    const createdAt = Date.now();
    const recipients = new Set(userIds);
    notifications.set(notificationId, { content, buttonText, buttonUrl, createdAt, recipients });
    if (key !== undefined) sends.set(key, { request, notificationId, createdAt });
    for (const recipient of recipients) {
      io.to(recipient).emit("new-notification", { notificationId, content, buttonText, buttonUrl, timestamp: createdAt });
    }
    return [200, { success: true, notificationId, delivery: "queued" }];
  }

  function readHistory(recipient, cursor) {
    const newestFirst = [...notifications].reverse().filter(([, { recipients }]) => recipients.has(recipient));
    const start = cursor === null ? 0 : newestFirst.findIndex(([id]) => id === cursor) + 1;
    const page = newestFirst.slice(start, start + pageSize);
    return {
      success: true,
      notifications: page.map(([_id, { content, buttonText, buttonUrl, createdAt }]) =>
        ({ _id, _creationTime: createdAt, content, buttonText, buttonUrl })),
      ...(start + pageSize < newestFirst.length ? { nextCursor: page.at(-1)[0] } : {}),
    };
  }

  const unauthorized = [401, { success: false, code: "UNAUTHORIZED", error: "Unauthorized" }];
  const invalid = [400, { success: false, code: "INVALID_SEND", error: "Invalid request" }];

  function handle(url, headers, body) {
    const ownsProject = headers["x-api-key"] === sendKey && headers["x-project-id"] === projectId;
    const session = readSession(headers.authorization?.replace(/^Bearer /, ""));

    switch (url.pathname) {
      case "/api/v1/send-notifications": {
        if (!ownsProject) return unauthorized;
        const recipients = body?.userIds;
        const valid = Array.isArray(recipients) && recipients.length > 0 && recipients.length <= 100 &&
          recipients.every((id) => text(id, 256)) && text(body.content, 280) &&
          optionalText(body.buttonText, 64) && optionalText(body.buttonUrl, 512);
        return valid ? accept(body, headers["idempotency-key"]) : invalid;
      }
      // The real API issues a session only to the signed-in project owner. The sandbox has no
      // accounts, so the app's server proves ownership with the made-up send key instead.
      case "/api/v1/recipient-session": {
        if (!ownsProject) return unauthorized;
        if (!text(body?.developerUserId, 256)) return invalid;
        const recipientSession = randomBytes(32).toString("base64url");
        const expiresAt = Date.now() + sessionLifetime;
        sessions.set(digest(recipientSession), { recipient: body.developerUserId, expiresAt });
        return [200, { success: true, recipientSession, expiresAt }];
      }
      case "/api/v1/get-notifications":
        return session ? [200, readHistory(session.recipient, url.searchParams.get("cursor"))] : unauthorized;
      case "/api/v1/delete-notifications":
        if (!session) return unauthorized;
        if (!text(body?.notificationId, 128)) return invalid;
        // A notification without recipients has nobody left to read it.
        if (notifications.get(body.notificationId)?.recipients.delete(session.recipient) &&
            notifications.get(body.notificationId).recipients.size === 0) {
          notifications.delete(body.notificationId);
        }
        return [200, { success: true, message: "Notification dismissed" }];
      default:
        return [404, { success: false, error: "Not found" }];
    }
  }

  const server = createServer(async (req, res) => {
    const headers = { "Cache-Control": "no-store", Vary: "Origin" };
    if (req.headers.origin !== undefined) {
      if (req.headers.origin !== allowOrigin) return res.writeHead(403, headers).end();
      headers["Access-Control-Allow-Origin"] = allowOrigin;
    }
    if (req.method === "OPTIONS") {
      return res.writeHead(204, {
        ...headers, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Authorization, Content-Type",
      }).end();
    }

    let raw = "";
    for await (const chunk of req.setEncoding("utf8")) {
      raw += chunk;
      if (raw.length > 100_000) return res.writeHead(413, headers).end();
    }
    let body;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = undefined;
    }
    const [status, result] = req.method === "POST"
      ? handle(new URL(req.url, "http://sandbox"), req.headers, body)
      : [404, { success: false, error: "Not found" }];
    res.writeHead(status, { ...headers, "Content-Type": "application/json" }).end(JSON.stringify(result));
  });

  const io = new Server(server, {
    cors: { origin: allowOrigin },
    allowRequest: (req, callback) => callback(null, req.headers.origin === undefined || req.headers.origin === allowOrigin),
  });
  io.use((socket, next) => {
    const session = readSession(socket.handshake.auth.recipientSession);
    if (!session) return next(Object.assign(new Error("Unauthorized"), { data: { code: "RECIPIENT_SESSION_REQUIRED" } }));
    socket.join(session.recipient);
    socket.data.expiresAt = session.expiresAt;
    next();
  });
  io.on("connection", (socket) => {
    const expiry = setTimeout(() => {
      socket.emit("recipient-session-expired");
      socket.disconnect();
    }, socket.data.expiresAt - Date.now());
    socket.once("disconnect", () => clearTimeout(expiry));
  });

  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    /** How many records are held, for the retention test. */
    counts: () => ({ notifications: notifications.size, sends: sends.size, sessions: sessions.size }),
    async close() {
      clearInterval(sweeper);
      await io.close();
    },
  };
}
