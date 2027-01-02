// @vitest-environment node
import { inspect } from "node:util"
import { describe, it, expect, vi, beforeEach } from "vitest"
import { Sendify } from "../Sendify"
import { SendifySendError } from "../sendError"

const mockFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("fetch", mockFetch)
})

describe("Sendify", () => {
  describe("constructor", () => {
    it("throws if apiKey is empty", () => {
      expect(() => new Sendify("", "project-1")).toThrow("Sendify: apiKey is required")
    })

    it("throws if projectId is empty", () => {
      expect(() => new Sendify("key-1", "")).toThrow("Sendify: projectId is required")
    })

    it("accepts valid credentials", () => {
      const s = new Sendify("key-1", "project-1")
      expect(s).toBeInstanceOf(Sendify)
      expect(typeof s.sendNotifications).toBe("function")
    })

    it("refuses to hold credentials in a browser context", () => {
      vi.stubGlobal("window", { location: { href: "https://app.example.test/" } })
      vi.stubGlobal("document", {})
      try {
        expect(() => new Sendify("sentinel-key", "project-1")).toThrow(
          "Sendify: the sender must run on the server. Use NotificationFeed from sendify/client in browser code",
        )
        expect(mockFetch).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it("strips trailing slashes from custom baseUrl", () => {
      expect(() => {
        new Sendify("key-1", "project-1", {
          baseUrl: "https://example.com/",
        })
      }).not.toThrow()
    })

    it.each([
      { baseUrl: "http://api.example.com", reason: "plain HTTP to a hosted target" },
      { baseUrl: "ftp://example.com", reason: "an unsupported scheme" },
      { baseUrl: "https://user:secret@example.com", reason: "embedded credentials" },
      { baseUrl: "https://example.com#fragment", reason: "a fragment" },
      { baseUrl: "https://example.com?tenant=1", reason: "a query string" },
      { baseUrl: "/api", reason: "a relative URL" },
    ])("rejects $reason before any request", ({ baseUrl }) => {
      expect(() => new Sendify("sentinel-key", "project-1", { baseUrl })).toThrow("Sendify: baseUrl")
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it("requires the explicit loopback option for plain HTTP development targets", () => {
      expect(() => new Sendify("key-1", "project-1", { baseUrl: "http://127.0.0.1:8787" })).toThrow(
        "Sendify: baseUrl must use https",
      )
      expect(() => new Sendify("key-1", "project-1", {
        baseUrl: "http://127.0.0.1:8787",
        allowInsecureLoopback: true,
      })).not.toThrow()
      expect(() => new Sendify("key-1", "project-1", {
        baseUrl: "http://api.example.com",
        allowInsecureLoopback: true,
      })).toThrow("Sendify: baseUrl must use https")
    })

    it("keeps a self-hosted https path in the request target", async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) })
      const s = new Sendify("key-1", "project-1", { baseUrl: "https://example.com/sendify/" })
      await s.sendNotifications(["user-1"], "hello")
      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/sendify/api/v1/send-notifications",
        expect.objectContaining({ method: "POST" }),
      )
    })
  })

  describe("sendNotifications", () => {
    it("throws if userIds is empty", async () => {
      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications([], "hello")).rejects.toThrow(
        "Sendify: userIds must be a non-empty array",
      )
    })

    it("throws if content is empty", async () => {
      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "")).rejects.toThrow(
        "Sendify: content is required",
      )
    })

    it("sends content without truncation", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })

      const s = new Sendify("key-1", "project-1")
      const longContent = "a".repeat(100)
      await s.sendNotifications(["user-1"], longContent)

      const body = JSON.parse(mockFetch.mock.calls[0][1].body)
      expect(body.content).toBe(longContent)
      expect(body.content.length).toBe(100)
    })

    it("sends buttonText without truncating to 2 words", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })

      const s = new Sendify("key-1", "project-1")
      await s.sendNotifications(
        ["user-1"],
        "hi",
        "one two three four",
        "https://example.com",
      )

      const body = JSON.parse(mockFetch.mock.calls[0][1].body)
      expect(body.buttonText).toBe("one two three four")
    })

    it("sends API key and project ID in headers", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })

      const s = new Sendify("my-api-key", "my-project")
      await s.sendNotifications(["user-1"], "hello")

      const headers = mockFetch.mock.calls[0][1].headers
      expect(headers["x-api-key"]).toBe("my-api-key")
      expect(headers["x-project-id"]).toBe("my-project")
    })

    it.each([
      [400, "INVALID_SEND"],
      [401, "UNAUTHORIZED"],
      [409, "SEND_LIMIT"],
      [409, "IDEMPOTENCY_CONFLICT"],
      [500, "SEND_ACCEPTANCE_UNAVAILABLE"],
    ])("classifies HTTP %i as %s without exposing upstream text", async (status, code) => {
      const requestId = "2b0e866f-4074-4d68-8c8b-2c9f09dd1468"
      mockFetch.mockResolvedValueOnce(Response.json({ code, error: "Untrusted upstream details" }, {
        status, statusText: "Untrusted upstream details", headers: { "X-Request-Id": requestId },
      }))

      const s = new Sendify("key-1", "project-1")
      const send = s.sendNotifications(["user-1"], "hello")
      await expect(send).rejects.toBeInstanceOf(SendifySendError)
      await expect(send).rejects.toMatchObject({
        code, status, requestId,
        outcome: status === 500 ? "unknown" : "not_sent",
        retry: status === 500 ? "same_idempotency_key" : "never",
      })
      await expect(send).rejects.not.toThrow("Untrusted upstream details")
    })

    it("lets callers honor a cooldown without retrying automatically", async () => {
      mockFetch.mockResolvedValueOnce(Response.json({ error: "Too many requests" }, {
        status: 429, headers: { "Retry-After": "17", "X-Request-Id": "untrusted detail" },
      }))
      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).rejects.toMatchObject({
        code: "RATE_LIMIT", outcome: "not_sent", retry: "after_cooldown", retryAfterSeconds: 17,
        requestId: undefined,
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it("classifies a network failure as an uncertain send without leaking upstream text", async () => {
      mockFetch.mockRejectedValueOnce(new TypeError("Untrusted network details"))

      const s = new Sendify("key-1", "project-1")
      const send = s.sendNotifications(["user-1"], "hello")
      await expect(send).rejects.toMatchObject({
        code: "SEND_NETWORK_ERROR", outcome: "unknown", retry: "same_idempotency_key",
      })
      await expect(send).rejects.not.toThrow("Untrusted network details")
    })

    it.each([
      { success: true },
      {
        success: true,
        notificationId: "notification-1",
        delivery: "queued",
        data: { notificationId: "notification-1", delivery: "queued" },
      },
    ])("preserves an accepted response: %j", async (response) => {
      mockFetch.mockResolvedValueOnce(Response.json(response))

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).resolves.toEqual(response)
    })

    it.each([
      { name: "malformed JSON", body: '{"success":', type: "application/json" },
      { name: "non-JSON body", body: "<html>Upstream error</html>", type: "text/html" },
    ])("reports an invalid response code for $name", async ({ body, type }) => {
      mockFetch.mockResolvedValueOnce(new Response(body, { headers: { "Content-Type": type } }))

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).rejects.toMatchObject({
        code: "INVALID_SEND_RESPONSE",
        message: "Sendify: Invalid send response",
      })
    })

    it.each([
      { name: "null", response: null },
      { name: "an array", response: [{ success: true }] },
      { name: "a missing success flag", response: { delivery: "queued" } },
      { name: "a string success flag", response: { success: "true" } },
      { name: "a non-string notification ID", response: { success: true, notificationId: 123 } },
      { name: "a blank notification ID", response: { success: true, notificationId: " " } },
      { name: "an unknown delivery state", response: { success: true, delivery: "pending" } },
    ])("rejects a JSON response with $name", async ({ response }) => {
      mockFetch.mockResolvedValueOnce(Response.json(response))

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).rejects.toMatchObject({
        code: "INVALID_SEND_RESPONSE",
      })
    })

    it.each([
      { name: "a network error", fail: () => Promise.reject(new TypeError("SENTINEL https://key@internal.example.test")) },
      { name: "an API error", fail: async () => Response.json({ error: "SENTINEL" }, { status: 500, statusText: "SENTINEL" }) },
      { name: "a rejection", fail: async () => Response.json({ success: false, error: "SENTINEL" }) },
      { name: "an unreadable acknowledgment", fail: async () => new Response("SENTINEL") },
    ])("keeps upstream text, credentials, and the message out of $name", async ({ fail }) => {
      mockFetch.mockImplementationOnce(fail)
      const error = await new Sendify("SENTINEL-key", "project-1")
        .sendNotifications(["SENTINEL-user"], "SENTINEL message").catch((reason) => reason)
      expect(error).toBeInstanceOf(SendifySendError)
      expect(inspect(error, { depth: null, showHidden: true })).not.toContain("SENTINEL")
    })

    it("reports a negative acknowledgment as a rejection", async () => {
      mockFetch.mockResolvedValueOnce(Response.json({ success: false, error: "Rejected by upstream" }))

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).rejects.toMatchObject({
        code: "SEND_REJECTED",
        message: "Sendify: Notification was rejected",
      })
    })

    it("uses custom baseUrl when provided", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })

      const s = new Sendify("key-1", "project-1", {
        baseUrl: "https://custom.example.com",
      })
      await s.sendNotifications(["user-1"], "hello")

      const url = mockFetch.mock.calls[0][0]
      expect(url).toBe("https://custom.example.com/api/v1/send-notifications")
    })

    it("sends projectId in body", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })

      const s = new Sendify("key-1", "project-42")
      await s.sendNotifications(["user-1"], "hello")

      const body = JSON.parse(mockFetch.mock.calls[0][1].body)
      expect(body.projectId).toBe("project-42")
    })
  })
})
