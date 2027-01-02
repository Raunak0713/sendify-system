"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { compareNotifications, parseHistoryPage, type OrderedNotification } from "../payloads"
import type { NotificationFeedError, NotificationFeedErrorCode } from "../messages"
import { sessionUnavailable, type RecipientSessionSource } from "../recipientSession"
import { RequestInterrupted, withRequestDeadline } from "../requestDeadline"
import { readRequestId } from "../sendError"

export const notificationCacheLimit = 200
const catchUpPageLimit = 4

type FeedState = {
  source: RecipientSessionSource
  notifications: Map<string, OrderedNotification>
  liveArrivalCount: number
  /** Live notifications that arrived since the panel was last closed. */
  arrivals: ReadonlySet<string>
  expiresAt: number | null
  isLoading: boolean
  hasLoadedHistory: boolean
  nextCursor: string | null
  historyOrder: string[]
  browsingOlder: boolean
  isLoadingMore: boolean
  historyPageError: NotificationFeedErrorCode | null
  error: NotificationFeedErrorCode | null
  dismissalError: NotificationFeedErrorCode | null
  dismissing: string[]
}

function initialState(source: RecipientSessionSource): FeedState {
  return {
    source,
    notifications: new Map(),
    liveArrivalCount: 0,
    arrivals: new Set(),
    expiresAt: null,
    isLoading: source.enabled,
    hasLoadedHistory: false,
    nextCursor: null,
    historyOrder: [],
    browsingOlder: false,
    isLoadingMore: false,
    historyPageError: null,
    error: source.enabled || source.suspended ? null : sessionUnavailable,
    dismissalError: null,
    dismissing: [],
  }
}

type Reconciliation = { complete?: () => void }

type HistoryRequest = {
  controller: AbortController
  received: Map<string, OrderedNotification>
  reconciliation?: Reconciliation
  catchUpAfter?: Reconciliation
}

function equalNotification(a: OrderedNotification | undefined, b: OrderedNotification) {
  return a?.creationTime === b.creationTime && a?.timestamp === b.timestamp &&
    a?.content === b.content && a.buttonText === b.buttonText && a.buttonUrl === b.buttonUrl
}

function limitNotifications(
  notifications: Map<string, OrderedNotification>,
  dismissing: string[],
  keepOlder = false,
  priorityIds: Iterable<string> = [],
) {
  if (notifications.size <= notificationCacheLimit) return notifications
  const ordered = Array.from(notifications.values()).sort(compareNotifications)
  if (keepOlder) ordered.reverse()

  const retained = new Map<string, OrderedNotification>()
  for (const id of dismissing) {
    const notification = notifications.get(id)
    if (notification) retained.set(id, notification)
  }
  for (const id of Array.from(priorityIds)) {
    const notification = notifications.get(id)
    if (notification) retained.set(id, notification)
    if (retained.size >= notificationCacheLimit) return retained
  }
  for (const notification of ordered) {
    if (retained.size >= notificationCacheLimit) break
    retained.set(notification.notificationId, notification)
  }
  return retained
}

type RequestReference = Pick<NotificationFeedError, "status" | "requestId">

async function recipientRequest(
  url: string,
  source: RecipientSessionSource,
  signal: AbortSignal,
  reference: RequestReference,
  notificationId?: string,
) {
  return withRequestDeadline(async (signal) => {
    const call = async (token: string) => {
      reference.status = reference.requestId = undefined
      const response = await fetch(url, {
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
      // Only these two fields leave the response when a request fails.
      reference.status = response.status
      reference.requestId = readRequestId(response.headers?.get("X-Request-Id"))
      return response
    }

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

export function useNotifications(source: RecipientSessionSource, apiBase: string, onError?: (error: NotificationFeedError) => void) {
  const reportError = useRef(onError)
  useEffect(() => {
    reportError.current = onError
  }, [onError])
  const [snapshot, setSnapshot] = useState(() => initialState(source))
  const state = snapshot.source === source ? snapshot : initialState(source)
  if (snapshot.source !== source) setSnapshot(state)
  const network = useMemo(() => ({
    lifetime: null as AbortController | null,
    history: null as HistoryRequest | null,
    historyIds: new Set<string>(),
    recentLiveIds: new Set<string>(),
    pendingReconciliation: undefined as Reconciliation | undefined,
    hasLoadedHistory: false,
    dismissals: new Set<string>(),
    // Keep confirmed dismissal IDs for this identity. An arbitrarily delayed
    // relay replay must never bring one back after its original row was evicted.
    confirmedDismissals: new Set<string>(),
  }), [source])

  const update = useCallback((apply: (previous: FeedState) => FeedState) => {
    setSnapshot((previous) => previous.source === source ? apply(previous) : previous)
  }, [source])

  const fetchHistory = useCallback(async function readHistory(cursor?: string, reconciliation?: Reconciliation) {
    if (!source.enabled || !network.lifetime || network.lifetime.signal.aborted) return
    const loadingOlder = cursor !== undefined
    if (loadingOlder && network.history) return

    if (reconciliation && !network.hasLoadedHistory && network.history &&
        !network.history.controller.signal.aborted) {
      // The initial read may predate the subscription. Finish it before a
      // single catch-up read so the opening loading state has one owner.
      network.history.catchUpAfter = reconciliation
      return
    }

    const superseded = network.history
    superseded?.controller.abort()
    const request: HistoryRequest = {
      controller: new AbortController(),
      // The replacement snapshot can be stale for the same arrivals.
      received: new Map(superseded?.received),
      // A manual retry or refresh can replace the request while the socket
      // is still waiting for its durable catch-up.
      reconciliation: loadingOlder ? undefined : (
        reconciliation ?? superseded?.catchUpAfter ?? superseded?.reconciliation ?? network.pendingReconciliation
      ),
    }
    if (!loadingOlder) network.pendingReconciliation = undefined
    network.history = request
    const { signal } = request.controller
    let reference: RequestReference = {}
    // Only the first history request for a session blocks the feed. Later
    // reconnects and refreshes keep the confirmed list mounted.
    update((previous) => loadingOlder
      ? { ...previous, isLoadingMore: true, historyPageError: null }
      : { ...previous, isLoading: !previous.hasLoadedHistory, isLoadingMore: false, error: null, historyPageError: null })

    try {
      const knownIds = network.historyIds
      const incremental = Boolean(request.reconciliation && network.hasLoadedHistory)
      const records: OrderedNotification[] = []
      const visited = new Set<string>()
      let nextCursor = cursor ?? null
      let expiresAt = 0
      // Keep recovery bounded. Load older can continue from the remaining cursor.
      for (let pageIndex = 0; pageIndex < (incremental ? catchUpPageLimit : 1); pageIndex++) {
        const query = nextCursor ? `?cursor=${encodeURIComponent(nextCursor)}` : ""
        if (nextCursor) visited.add(nextCursor)
        reference = {}
        const result = await recipientRequest(`${apiBase}/api/v1/get-notifications${query}`, source, signal, reference)
        if (signal.aborted) return
        if (!result || result.expiresAt <= Date.now()) {
          request.catchUpAfter = undefined
          request.reconciliation = undefined
          network.historyIds.clear()
          network.recentLiveIds.clear()
          network.hasLoadedHistory = false
          update(() => ({ ...initialState(source), isLoading: false, error: sessionUnavailable }))
          reportError.current?.({ code: sessionUnavailable, ...reference })
          return
        }
        if (!result.ok) throw new Error("History request failed")
        const page = parseHistoryPage(result.body)
        if (!page) throw new Error("Invalid history")
        // Keep complete pages and their cursor together even with older hosts
        // that return a larger page than the current Sendify API.
        if (records.length + page.records.length > notificationCacheLimit) break
        records.push(...page.records)
        expiresAt = result.expiresAt
        nextCursor = page.cursor && !visited.has(page.cursor) ? page.cursor : null
        if (!nextCursor || page.records.some(({ notificationId }) => knownIds.has(notificationId))) break
      }

      const fetchedOrder = records.map(({ notificationId }) => notificationId)
      const fetchedIds = new Set(fetchedOrder)
      // Keep this index in server cursor order. Legacy associations may have
      // been inserted out of order even though visible rows sort by creation.
      const overlaps = Array.from(fetchedIds).some((id) => knownIds.has(id))
      const knownOrder = Array.from(knownIds)
      const retainedIds = incremental && nextCursor && overlaps ? knownOrder : []
      network.historyIds = new Set(Array.from(new Set(loadingOlder
        ? [...knownOrder, ...fetchedOrder]
        : [...fetchedOrder, ...retainedIds],
      )).slice(0, notificationCacheLimit))
      if (!loadingOlder) network.hasLoadedHistory = true
      update((previous) => {
        const overlap = incremental && !previous.browsingOlder
          ? previous.historyOrder.reduce((last, id, index) => fetchedIds.has(id) ? index : last, -1)
          : -1
        const candidateTail = nextCursor && overlap >= 0 ? previous.historyOrder.slice(overlap + 1) : []
        // If the join would exceed the cache, keep the coherent newest pages
        // and their continuation instead of skipping an evicted portion.
        const tail = fetchedIds.size + candidateTail.length <= notificationCacheLimit ? candidateTail : []
        const historyOrder = Array.from(new Set([
          ...(loadingOlder ? previous.historyOrder : []),
          ...fetchedOrder,
          ...tail,
        ]))
        const notifications = loadingOlder
          ? new Map(previous.notifications)
          : new Map(Array.from(request.received, ([id, item]) => (
            [id, previous.notifications.get(id) ?? item] as const
          )).reverse())
        // An older page only adds unseen IDs. A fresh snapshot can supply
        // persisted fields for a relay row.
        const seenIds = loadingOlder ? new Set(previous.notifications.keys()) : new Set<string>()
        for (const record of records) {
          if (seenIds.has(record.notificationId)) continue
          seenIds.add(record.notificationId)
          const item = previous.notifications.get(record.notificationId)
          notifications.set(record.notificationId, item && equalNotification(item, record) ? item : record)
        }
        for (const id of tail) {
          const item = previous.notifications.get(id)
          if (item && !notifications.has(id)) notifications.set(id, item)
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
        const browsingOlder = loadingOlder &&
          (previous.browsingOlder || notifications.size >= notificationCacheLimit)
        const retained = limitNotifications(
          notifications,
          previous.dismissing,
          browsingOlder,
          browsingOlder ? fetchedIds : historyOrder,
        )
        return {
          ...previous,
          notifications: retained,
          historyOrder: historyOrder.filter((id) => retained.has(id)),
          browsingOlder,
          expiresAt,
          nextCursor: tail.length > 0 ? previous.nextCursor : nextCursor,
          isLoading: false,
          hasLoadedHistory: true,
          isLoadingMore: false,
          error: loadingOlder ? previous.error : null,
        }
      })
      if (!request.catchUpAfter) request.reconciliation?.complete?.()
      request.reconciliation = undefined
    } catch (error) {
      if (!signal.aborted) {
        const timedOut = error instanceof RequestInterrupted && error.kind === "timeout"
        const code = loadingOlder
          ? timedOut ? "olderHistoryTimedOut" : "olderHistoryFailed"
          : timedOut ? "historyTimedOut" : "historyFailed"
        update((previous) => loadingOlder
          ? { ...previous, isLoadingMore: false, historyPageError: code }
          : { ...previous, isLoading: false, error: code })
        reportError.current?.({ code, ...reference })
      }
    } finally {
      if (network.history === request) {
        network.history = null
        if (request.catchUpAfter && !signal.aborted) {
          void readHistory(undefined, request.catchUpAfter)
        } else if (request.reconciliation && !signal.aborted) {
          // Keep the completion pending so a manual history retry can finish
          // synchronizing after a transient failure.
          network.pendingReconciliation = request.reconciliation
        }
      }
    }
  }, [apiBase, network, source, update])

  const fetchNotifications = useCallback(() => fetchHistory(), [fetchHistory])
  const catchUp = useCallback((complete?: () => void) => {
    return fetchHistory(undefined, { complete })
  }, [fetchHistory])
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
      network.historyIds.clear()
      network.recentLiveIds.clear()
      network.hasLoadedHistory = false
      update((previous) => ({
        ...previous,
        notifications: new Map(),
        historyOrder: [],
        browsingOlder: false,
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
    const reference: RequestReference = {}

    update((previous) => ({
      ...previous,
      dismissalError: null,
      dismissing: previous.dismissing.includes(notificationId)
        ? previous.dismissing
        : [...previous.dismissing, notificationId],
    }))
    try {
      const result = await recipientRequest(
        `${apiBase}/api/v1/delete-notifications`, source, signal, reference, notificationId,
      )
      if (signal.aborted) return false
      if (!result || result.expiresAt <= Date.now()) {
        network.history?.controller.abort()
        network.historyIds.clear()
        network.recentLiveIds.clear()
        network.pendingReconciliation = undefined
        network.hasLoadedHistory = false
        update(() => ({ ...initialState(source), isLoading: false, error: sessionUnavailable }))
        reportError.current?.({ code: sessionUnavailable, ...reference })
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
        const code = timedOut ? "dismissalTimedOut" : "dismissalFailed"
        update((previous) => ({
          ...previous,
          dismissing: previous.dismissing.filter((id) => id !== notificationId),
          dismissalError: code,
        }))
        reportError.current?.({ code, ...reference })
      }
      return false
    } finally {
      network.dismissals.delete(notificationId)
    }
  }, [apiBase, network, source, update])

  const addNotification = useCallback((notification: OrderedNotification, expiresAt: number) => {
    if (!network.lifetime || network.lifetime.signal.aborted) return
    const item = notification
    const history = network.history
    if (network.confirmedDismissals.has(item.notificationId)) return
    if (history && !history.received.has(item.notificationId)) {
      if (history.received.size >= notificationCacheLimit) {
        const first = history.received.keys().next().value
        if (first !== undefined) history.received.delete(first)
      }
      history.received.set(item.notificationId, item)
    }
    const replay = network.recentLiveIds.has(item.notificationId)
    if (!replay) {
      if (network.recentLiveIds.size >= notificationCacheLimit) {
        const first = network.recentLiveIds.values().next().value
        if (first !== undefined) network.recentLiveIds.delete(first)
      }
      network.recentLiveIds.add(item.notificationId)
    }
    update((previous) => {
      if (previous.error === sessionUnavailable) return previous
      const duplicate = previous.notifications.has(item.notificationId)
      return {
        ...previous,
        expiresAt: Math.max(previous.expiresAt ?? 0, expiresAt),
        notifications: duplicate || replay || previous.browsingOlder
          ? previous.notifications
          : limitNotifications(
              new Map(previous.notifications).set(item.notificationId, item),
              previous.dismissing,
              false,
              previous.historyOrder,
            ),
        liveArrivalCount: duplicate || replay ? previous.liveArrivalCount : previous.liveArrivalCount + 1,
        arrivals: duplicate || replay ? previous.arrivals : new Set(previous.arrivals).add(item.notificationId),
      }
    })
  }, [network, update])

  const clearArrivals = useCallback(() => {
    update((previous) => previous.arrivals.size === 0 ? previous : { ...previous, arrivals: new Set() })
  }, [update])

  const notifications = useMemo(() => Array.from(state.notifications.values()).sort(compareNotifications), [state.notifications])
  return {
    ...state,
    notifications: state.expiresAt !== null && state.expiresAt <= Date.now() ? [] : notifications,
    deleteNotification,
    refetch: fetchNotifications,
    catchUp,
    loadOlder,
    addNotification,
    clearArrivals,
  }
}
