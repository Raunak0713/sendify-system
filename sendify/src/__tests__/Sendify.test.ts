// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { Sendify } from "../Sendify"

const mockFetch = vi.fn()
const acceptedResult = {
  success: true,
  projectId: "project-1",
  notificationId: "notification-1",
  delivery: "queued",
  data: { projectId: "project-1", notificationId: "notification-1", delivery: "queued" },
} as const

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
      mockFetch.mockResolvedValueOnce(Response.json(acceptedResult))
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
      mockFetch.mockResolvedValueOnce(Response.json(acceptedResult))

      const s = new Sendify("key-1", "project-1")
      const longContent = "a".repeat(100)
      await s.sendNotifications(["user-1"], longContent)

      const body = JSON.parse(mockFetch.mock.calls[0][1].body)
      expect(body.content).toBe(longContent)
      expect(body.content.length).toBe(100)
    })

    it("sends buttonText without truncating to 2 words", async () => {
      mockFetch.mockResolvedValueOnce(Response.json(acceptedResult))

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
      mockFetch.mockResolvedValueOnce(Response.json(acceptedResult))

      const s = new Sendify("my-api-key", "my-project")
      await s.sendNotifications(["user-1"], "hello")

      const headers = mockFetch.mock.calls[0][1].headers
      expect(headers["x-api-key"]).toBe("my-api-key")
      expect(headers["x-project-id"]).toBe("my-project")
    })

    it("throws on non-ok response", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      })

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).rejects.toThrow(
        "Sendify: Failed to send notification (500): Internal Server Error",
      )
    })

    it("throws on network failure", async () => {
      mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"))

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).rejects.toThrow()
    })

    it("returns the canonical acceptance with its notification ID and delivery", async () => {
      mockFetch.mockResolvedValueOnce(Response.json(acceptedResult))

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).resolves.toEqual(acceptedResult)
    })

    it.each(["published", "unavailable"])("recognizes legacy %s delivery after acceptance", async (delivery) => {
      const data = { ...acceptedResult.data, delivery }
      const legacyResult = { success: true, ...data, data }
      mockFetch.mockResolvedValueOnce(Response.json(legacyResult))

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).resolves.toEqual(legacyResult)
    })

    it.each([
      { responseType: "malformed JSON", response: () => new Response("{", { headers: { "Content-Type": "application/json" } }) },
      { responseType: "a non-JSON body", response: () => new Response("<html>Upstream response</html>") },
      { responseType: "an empty body", response: () => new Response(null, { status: 204 }) },
      { responseType: "a negative acknowledgement", response: () => Response.json({ ...acceptedResult, success: false }) },
      { responseType: "a non-object envelope", response: () => Response.json([acceptedResult]) },
      { responseType: "a bare acknowledgement", response: () => Response.json({ success: true }) },
      { responseType: "an invalid ID", response: () => Response.json({ ...acceptedResult, notificationId: " " }) },
      { responseType: "a missing delivery state", response: () => Response.json({ ...acceptedResult, delivery: undefined }) },
      { responseType: "an unsupported delivery state", response: () => Response.json({ ...acceptedResult, delivery: "unknown" }) },
    ])("rejects $responseType with a stable error", async ({ response }) => {
      mockFetch.mockResolvedValueOnce(response())

      const s = new Sendify("key-1", "project-1")
      await expect(s.sendNotifications(["user-1"], "hello")).rejects.toMatchObject({
        code: "INVALID_SEND_RESPONSE",
        message: "Sendify: The response did not confirm notification acceptance",
      })
    })

    it("uses custom baseUrl when provided", async () => {
      mockFetch.mockResolvedValueOnce(Response.json(acceptedResult))

      const s = new Sendify("key-1", "project-1", {
        baseUrl: "https://custom.example.com",
      })
      await s.sendNotifications(["user-1"], "hello")

      const url = mockFetch.mock.calls[0][0]
      expect(url).toBe("https://custom.example.com/api/v1/send-notifications")
    })

    it("sends projectId in body", async () => {
      mockFetch.mockResolvedValueOnce(Response.json(acceptedResult))

      const s = new Sendify("key-1", "project-42")
      await s.sendNotifications(["user-1"], "hello")

      const body = JSON.parse(mockFetch.mock.calls[0][1].body)
      expect(body.projectId).toBe("project-42")
    })
  })
})
