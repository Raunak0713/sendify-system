"use client"

import { useEffect, useMemo, useState } from "react"
import { useMessages } from "../messages"
import type { RecipientSessionSource } from "../recipientSession"
import { visuallyHidden } from "../styles"

const announcementWindowMs = 200

type Props = {
  source: RecipientSessionSource
  enabled: boolean
  liveArrivalCount: number
}

export function NotificationAnnouncements({ source, enabled, liveArrivalCount }: Props) {
  const messages = useMessages()
  const batch = useMemo(() => ({
    announcedThrough: 0,
    receivedThrough: 0,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  }), [source, enabled])

  const [announcement, setAnnouncement] = useState<{
    batch: typeof batch
    count: number
    receivedThrough: number
  }>()

  useEffect(() => () => clearTimeout(batch.timer), [batch])

  useEffect(() => {
    if (!enabled) return
    batch.receivedThrough = liveArrivalCount
    if (batch.timer !== undefined || liveArrivalCount <= batch.announcedThrough) return

    batch.timer = setTimeout(() => {
      batch.timer = undefined
      const count = batch.receivedThrough - batch.announcedThrough
      batch.announcedThrough = batch.receivedThrough
      setAnnouncement({ batch, count, receivedThrough: batch.receivedThrough })
    }, announcementWindowMs)
  }, [batch, enabled, liveArrivalCount])

  return (
    <div role="status" aria-label={messages.arrivalsRegion} aria-atomic="true" style={visuallyHidden}>
      {announcement?.batch === batch && (
        <span key={announcement.receivedThrough}>
          {messages.arrivals(announcement.count)}
        </span>
      )}
    </div>
  )
}
