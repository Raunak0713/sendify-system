import { renderHook } from "@testing-library/react"
import { io } from "socket.io-client"
import { expect, it, vi } from "vitest"
import { useNotificationSocket } from "../hooks/useNotificationSocket"

const handlers: Record<string, (error?: unknown) => void> = {}
const manager = { opts: {} as { transports?: string[] } }
vi.mock("socket.io-client", () => ({
  io: vi.fn((_url: string, options: { transports: string[] }) => {
    manager.opts.transports = options.transports
    return {
      io: manager,
      active: true,
      on: (event: string, handler: (error?: unknown) => void) => { handlers[event] = handler },
      connect: vi.fn(),
      disconnect: vi.fn(),
      removeAllListeners: vi.fn(),
    }
  }),
}))

it("connects with one WebSocket first and uses long polling only as the fallback", () => {
  const source = { enabled: true, get: vi.fn() } as unknown as Parameters<typeof useNotificationSocket>[0]["source"]
  const callbacks = { onNewNotification: vi.fn(), onReconnect: vi.fn(), onStatusChange: vi.fn() }
  renderHook(() => useNotificationSocket({ source, enabled: true, socketUrl: "https://relay.example.test", ...callbacks }))

  expect(io).toHaveBeenCalledWith("https://relay.example.test", expect.objectContaining({
    transports: ["websocket", "polling"], tryAllTransports: true,
  }))
  handlers.connect_error?.(new Error("websocket error"))
  expect(manager.opts.transports).toEqual(["websocket", "polling"])

  // The WebSocket attempt used all of the connection's time, so the fallback never ran.
  handlers.connect_error?.(new Error("timeout"))
  expect(manager.opts.transports).toEqual(["polling", "websocket"])
})
