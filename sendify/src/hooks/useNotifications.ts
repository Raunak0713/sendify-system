"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import { sessionUnavailable, type RecipientSessionSource } from "../recipientSession"
import type { NotificationPayload } from "../types"

type ApiNotification = {
  _id: string
  content: string
  buttonText?: string
  buttonUrl?: string
  _creationTime?: number
}

function parseNotification(notif: ApiNotification): NotificationPayload {
  return {
    notificationId: notif._id,
    content: notif.content,
    buttonText: notif.buttonText,
    buttonUrl: notif.buttonUrl,
    timestamp: notif._creationTime ? new Date(notif._creationTime).toISOString() : undefined,
  }
}

type FeedState = {
  source: RecipientSessionSource
  notifications: NotificationPayload[]
  liveArrivalCount: number
  expiresAt: number | null
  isLoading: boolean
  hasLoadedHistory: boolean
  nextCursor: string | null
  isLoadingMore: boolean
  historyPageError: string | null
  error: string | null
  dismissalError: string | null
  dismissing: string[]
}

function initialState(source: RecipientSessionSource): FeedState {
  return {
    source,
    notifications: [],
    liveArrivalCount: 0,
    expiresAt: null,
    isLoading: source.enabled,
    hasLoadedHistory: false,
    nextCursor: null,
    isLoadingMore: false,
    historyPageError: null,
    error: source.enabled || source.suspended ? null : sessionUnavailable,
    dismissalError: null,
    dismissing: [],
  }
}

type HistoryRequest = {
  controller: AbortController
  received: Map<string, NotificationPayload>
  dismissed: Set<string>
}

async function recipientRequest(
  url: string,
  source: RecipientSessionSource,
  signal: AbortSignal,
  notificationId?: string,
) {
  const call = (token: string) => fetch(url, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(notificationId === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: notificationId === undefined ? undefined : JSON.stringify({ notificationId }),
    signal,
  })

  let session = await source.get()
  if (!session || signal.aborted) return null
  let response = await call(session.recipientSession)
  if (response.status === 401 && !signal.aborted) {
    session = await source.get(session)
    if (!session || signal.aborted) return null
    response = await call(session.recipientSession)
  }

  return response.status === 401 ? null : { response, expiresAt: session.expiresAt }
}

export function useNotifications(source: RecipientSessionSource, apiBase: string) {
  const [snapshot, setSnapshot] = useState(() => initialState(source))
  const state = snapshot.source === source ? snapshot : initialState(source)
  if (snapshot.source !== source) setSnapshot(state)
  const network = useMemo(() => ({
    lifetime: null as AbortController | null,
    history: null as HistoryRequest | null,
    dismissals: new Set<string>(),
  }), [source])

  const update = useCallback((apply: (previous: FeedState) => FeedState) => {
    setSnapshot((previous) => previous.source === source ? apply(previous) : previous)
  }, [source])

  const fetchHistory = useCallback(async (cursor?: string) => {
    if (!source.enabled || !network.lifetime || network.lifetime.signal.aborted) return
    if (cursor !== undefined && network.history) return

    network.history?.controller.abort()
    const request: HistoryRequest = {
      controller: new AbortController(),
      received: new Map(),
      dismissed: new Set(),
    }
    network.history = request
    const { signal } = request.controller
    const loadingOlder = cursor !== undefined
    // Only the first history request for a session blocks the feed. Later
    // reconnects and refreshes keep the confirmed list mounted.
    update((previous) => loadingOlder
      ? { ...previous, isLoadingMore: true, historyPageError: null }
      : { ...previous, isLoading: !previous.hasLoadedHistory, isLoadingMore: false, error: null, historyPageError: null, dismissalError: null })

    try {
      const url = `${apiBase}/api/v1/get-notifications${loadingOlder ? `?cursor=${encodeURIComponent(cursor)}` : ""}`
      const result = await recipientRequest(url, source, signal)
      if (signal.aborted) return
      if (!result || result.expiresAt <= Date.now()) {
        update(() => ({ ...initialState(source), isLoading: false, error: sessionUnavailable }))
        return
      }

      if (!result.response.ok) throw new Error("History request failed")
      const data = await result.response.json()
      if (!data?.success || !Array.isArray(data.notifications)) throw new Error("Invalid history")
      if (signal.aborted) return
      if (result.expiresAt <= Date.now()) {
        update(() => ({ ...initialState(source), isLoading: false, error: sessionUnavailable }))
        return
      }

      const rows = data.notifications as ApiNotification[]
      const nextCursor = typeof data.nextCursor === "string" && data.nextCursor && data.nextCursor !== cursor
        ? data.nextCursor : null
      update((previous) => {
        const notifications = loadingOlder
          ? new Map(previous.notifications.map((item) => [item.notificationId, item]))
          : new Map(Array.from(request.received).reverse())
        for (const row of rows) {
          if (!notifications.has(row._id)) notifications.set(row._id, parseNotification(row))
        }
        request.dismissed.forEach((id) => notifications.delete(id))
        return {
          ...previous,
          notifications: Array.from(notifications.values()),
          expiresAt: result.expiresAt,
          nextCursor,
          isLoading: false,
          hasLoadedHistory: true,
          isLoadingMore: false,
          error: null,
        }
      })
    } catch {
      if (!signal.aborted) {
        update((previous) => loadingOlder
          ? { ...previous, isLoadingMore: false, historyPageError: "Unable to load older notifications. Please try again." }
          : { ...previous, isLoading: false, error: "Unable to load notifications. Please try again." })
      }
    } finally {
      if (network.history === request) network.history = null
    }
  }, [apiBase, network, source, update])

  const fetchNotifications = useCallback(() => fetchHistory(), [fetchHistory])
  const loadOlder = useCallback(() => {
    if (!state.isLoading && state.nextCursor) void fetchHistory(state.nextCursor)
  }, [fetchHistory, state.isLoading, state.nextCursor])

  useEffect(() => {
    const lifetime = new AbortController()
    network.lifetime = lifetime
    void fetchNotifications()
    return () => {
      lifetime.abort()
      network.history?.controller.abort()
    }
  }, [fetchNotifications, network])

  useEffect(() => {
    if (state.expiresAt === null) return
    const delay = Math.max(0, state.expiresAt - Date.now())
    const timer = setTimeout(() => {
      update((previous) => ({
        ...previous,
        notifications: [],
        expiresAt: null,
        hasLoadedHistory: false,
      }))
      void fetchNotifications()
    }, Math.min(2_147_483_647, delay))
    return () => clearTimeout(timer)
  }, [fetchNotifications, state.expiresAt, update])

  const deleteNotification = useCallback(async (notificationId: string) => {
    const signal = network.lifetime?.signal
    if (!signal || signal.aborted) return false
    if (network.dismissals.has(notificationId)) return false
    network.dismissals.add(notificationId)

    update((previous) => ({
      ...previous,
      dismissalError: null,
      dismissing: previous.dismissing.includes(notificationId)
        ? previous.dismissing
        : [...previous.dismissing, notificationId],
    }))
    try {
      const result = await recipientRequest(
        `${apiBase}/api/v1/delete-notifications`, source, signal, notificationId,
      )
      if (signal.aborted) return false
      if (!result) {
        network.history?.controller.abort()
        update(() => ({ ...initialState(source), isLoading: false, error: sessionUnavailable }))
        return false
      }
      if (!result.response.ok || !(await result.response.json())?.success) {
        throw new Error("Dismissal request failed")
      }
      if (signal.aborted) return false
      network.history?.dismissed.add(notificationId)
      update((previous) => ({
        ...previous,
        dismissing: previous.dismissing.filter((id) => id !== notificationId),
        notifications: previous.notifications.filter((item) => item.notificationId !== notificationId),
      }))
      return true
    } catch {
      if (!signal.aborted) {
        update((previous) => ({
          ...previous,
          dismissing: previous.dismissing.filter((id) => id !== notificationId),
          dismissalError: "Unable to dismiss the notification. Please try again.",
        }))
      }
      return false
    } finally {
      network.dismissals.delete(notificationId)
    }
  }, [apiBase, network, source, update])

  const addNotification = useCallback((notification: NotificationPayload, expiresAt: number) => {
    if (!network.lifetime || network.lifetime.signal.aborted) return
    const item = { ...notification, timestamp: notification.timestamp || new Date().toISOString() }
    const history = network.history
    if (history) {
      if (history.dismissed.has(item.notificationId)) return
      history.received.set(item.notificationId, item)
    }
    update((previous) => {
      if (previous.error === sessionUnavailable) return previous
      const duplicate = previous.notifications.some((existing) => existing.notificationId === item.notificationId)
      return {
        ...previous,
        expiresAt: Math.max(previous.expiresAt ?? 0, expiresAt),
        notifications: duplicate ? previous.notifications : [item, ...previous.notifications],
        liveArrivalCount: duplicate ? previous.liveArrivalCount : previous.liveArrivalCount + 1,
      }
    })
  }, [network, update])

  return {
    ...state,
    notifications: state.expiresAt !== null && state.expiresAt <= Date.now() ? [] : state.notifications,
    deleteNotification,
    refetch: fetchNotifications,
    loadOlder,
    addNotification,
  }
}
