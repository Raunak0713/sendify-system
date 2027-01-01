"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import { parseHistoryPage } from "../payloads"
import { sessionUnavailable, type RecipientSessionSource } from "../recipientSession"
import { RequestInterrupted, withRequestDeadline } from "../requestDeadline"
import type { NotificationPayload } from "../types"

type FeedState = {
  source: RecipientSessionSource
  notifications: Map<string, NotificationPayload>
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
    notifications: new Map(),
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
  catchUpAfter: boolean
}

async function recipientRequest(
  url: string,
  source: RecipientSessionSource,
  signal: AbortSignal,
  notificationId?: string,
) {
  return withRequestDeadline(async (signal) => {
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

    if (signal.aborted || response.status === 401 || session.expiresAt <= Date.now()) return null
    const body: unknown = response.ok ? await response.json() : null
    return { ok: response.ok, body, expiresAt: session.expiresAt }
  }, signal)
}

export function useNotifications(source: RecipientSessionSource, apiBase: string) {
  const [snapshot, setSnapshot] = useState(() => initialState(source))
  const state = snapshot.source === source ? snapshot : initialState(source)
  if (snapshot.source !== source) setSnapshot(state)
  const network = useMemo(() => ({
    lifetime: null as AbortController | null,
    history: null as HistoryRequest | null,
    historyHead: null as string | null,
    hasLoadedHistory: false,
    dismissals: new Set<string>(),
    confirmedDismissals: new Set<string>(),
  }), [source])

  const update = useCallback((apply: (previous: FeedState) => FeedState) => {
    setSnapshot((previous) => previous.source === source ? apply(previous) : previous)
  }, [source])

  const fetchHistory = useCallback(async function readHistory(cursor?: string, catchUp = false) {
    if (!source.enabled || !network.lifetime || network.lifetime.signal.aborted) return
    if (cursor !== undefined && network.history) return

    if (catchUp && !network.hasLoadedHistory && network.history &&
        !network.history.controller.signal.aborted) {
      // The initial read may predate the subscription. Finish it before a
      // single catch-up read so the opening loading state has one owner.
      network.history.catchUpAfter = true
      return
    }

    const superseded = network.history
    superseded?.controller.abort()
    const request: HistoryRequest = {
      controller: new AbortController(),
      // The replacement snapshot can be stale for the same arrivals.
      received: new Map(superseded?.received),
      catchUpAfter: false,
    }
    network.history = request
    const { signal } = request.controller
    const loadingOlder = cursor !== undefined
    // Only the first history request for a session blocks the feed. Later
    // reconnects and refreshes keep the confirmed list mounted.
    update((previous) => loadingOlder
      ? { ...previous, isLoadingMore: true, historyPageError: null }
      : { ...previous, isLoading: !previous.hasLoadedHistory, isLoadingMore: false, error: null, historyPageError: null })

    try {
      const head = network.historyHead
      const records: NotificationPayload[] = []
      const visited = new Set<string>()
      let nextCursor = cursor ?? null
      let expiresAt = 0
      // Keep recovery bounded. Load older can continue from the remaining cursor.
      for (let pageIndex = 0; pageIndex < (catchUp && head ? 4 : 1); pageIndex++) {
        const query = nextCursor ? `?cursor=${encodeURIComponent(nextCursor)}` : ""
        if (nextCursor) visited.add(nextCursor)
        const result = await recipientRequest(`${apiBase}/api/v1/get-notifications${query}`, source, signal)
        if (signal.aborted) return
        if (!result || result.expiresAt <= Date.now()) {
          request.catchUpAfter = false
          network.historyHead = null
          network.hasLoadedHistory = false
          update(() => ({ ...initialState(source), isLoading: false, error: sessionUnavailable }))
          return
        }
        if (!result.ok) throw new Error("History request failed")
        const page = parseHistoryPage(result.body)
        if (!page) throw new Error("Invalid history")
        records.push(...page.records)
        expiresAt = result.expiresAt
        nextCursor = page.cursor && !visited.has(page.cursor) ? page.cursor : null
        if (!nextCursor || page.records.some((record) => record.notificationId === head)) break
      }

      if (!loadingOlder) {
        network.historyHead = records[0]?.notificationId ?? null
        network.hasLoadedHistory = true
      }
      update((previous) => {
        const notifications = loadingOlder
          ? new Map(previous.notifications)
          : new Map(Array.from(request.received, ([id, item]) => (
            [id, previous.notifications.get(id) ?? item] as const
          )).reverse())
        // An older page only adds unseen IDs. A fresh snapshot can populate
        // the persisted data for a live row without moving it.
        const seenIds = loadingOlder ? new Set(previous.notifications.keys()) : new Set<string>()
        for (const record of records) {
          if (seenIds.has(record.notificationId)) continue
          seenIds.add(record.notificationId)
          notifications.set(record.notificationId, record)
        }
        // A page can omit a pending dismissal when other rows shift its
        // boundaries. Keep the pending row available as a recovery target.
        for (const id of previous.dismissing) {
          const item = previous.notifications.get(id)
          if (item && !notifications.has(id)) notifications.set(id, item)
        }
        notifications.forEach((_item, id) => {
          if (network.confirmedDismissals.has(id)) notifications.delete(id)
        })
        return {
          ...previous,
          notifications,
          expiresAt,
          nextCursor,
          isLoading: false,
          hasLoadedHistory: true,
          isLoadingMore: false,
          error: null,
        }
      })
    } catch (error) {
      if (!signal.aborted) {
        const timedOut = error instanceof RequestInterrupted && error.kind === "timeout"
        update((previous) => loadingOlder
          ? { ...previous, isLoadingMore: false, historyPageError: timedOut
            ? "Loading older notifications timed out. Please try again."
            : "Unable to load older notifications. Please try again." }
          : { ...previous, isLoading: false, error: timedOut
            ? "Loading notifications timed out. Please try again."
            : "Unable to load notifications. Please try again." })
      }
    } finally {
      if (network.history === request) {
        network.history = null
        if (request.catchUpAfter && !signal.aborted) void readHistory(undefined, true)
      }
    }
  }, [apiBase, network, source, update])

  const fetchNotifications = useCallback(() => fetchHistory(), [fetchHistory])
  const catchUp = useCallback(() => fetchHistory(undefined, true), [fetchHistory])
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
      network.historyHead = null
      network.hasLoadedHistory = false
      update((previous) => ({
        ...previous,
        notifications: new Map(),
        expiresAt: null,
        hasLoadedHistory: false,
      }))
      void fetchNotifications()
    }, Math.min(2_147_483_647, delay))
    return () => clearTimeout(timer)
  }, [fetchNotifications, network, state.expiresAt, update])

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
      if (!result || result.expiresAt <= Date.now()) {
        network.history?.controller.abort()
        update(() => ({ ...initialState(source), isLoading: false, error: sessionUnavailable }))
        return false
      }
      const acknowledgment = result.body
      if (typeof acknowledgment !== "object" || acknowledgment === null ||
          Array.isArray(acknowledgment) || !("success" in acknowledgment) || acknowledgment.success !== true) {
        throw new Error("Dismissal request failed")
      }
      if (signal.aborted) return false
      network.confirmedDismissals.add(notificationId)
      update((previous) => {
        const notifications = new Map(previous.notifications)
        notifications.delete(notificationId)
        return {
          ...previous,
          dismissing: previous.dismissing.filter((id) => id !== notificationId),
          notifications,
        }
      })
      return true
    } catch (error) {
      if (!signal.aborted) {
        const timedOut = error instanceof RequestInterrupted && error.kind === "timeout"
        update((previous) => ({
          ...previous,
          dismissing: previous.dismissing.filter((id) => id !== notificationId),
          dismissalError: timedOut
            ? "Confirmation timed out. Try dismissing again or reload to check."
            : "Unable to dismiss the notification. Please try again.",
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
    if (network.confirmedDismissals.has(item.notificationId)) return
    if (history && !history.received.has(item.notificationId)) history.received.set(item.notificationId, item)
    update((previous) => {
      if (previous.error === sessionUnavailable) return previous
      const duplicate = previous.notifications.has(item.notificationId)
      return {
        ...previous,
        expiresAt: Math.max(previous.expiresAt ?? 0, expiresAt),
        notifications: duplicate
          ? previous.notifications
          : new Map([[item.notificationId, item], ...Array.from(previous.notifications)]),
        liveArrivalCount: duplicate ? previous.liveArrivalCount : previous.liveArrivalCount + 1,
      }
    })
  }, [network, update])

  const notifications = useMemo(() => Array.from(state.notifications.values()), [state.notifications])
  return {
    ...state,
    notifications: state.expiresAt !== null && state.expiresAt <= Date.now() ? [] : notifications,
    deleteNotification,
    refetch: fetchNotifications,
    catchUp,
    loadOlder,
    addNotification,
  }
}
