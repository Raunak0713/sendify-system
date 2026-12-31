// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { Sendify } from "../Sendify"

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

    it("returns { success: boolean } on success", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      })

      const s = new Sendify("key-1", "project-1")
      const result = await s.sendNotifications(["user-1"], "hello")
      expect(result).toEqual({ success: true })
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
