"use client"

import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles } from "../styles"

type FeedFooterProps = {
  theme: Theme
}

export function FeedFooter({ theme }: FeedFooterProps) {
  const styles = createStyles(theme)
  const [before, after] = useMessages().footer.split("{brand}", 2)

  return (
    <div style={styles.footer}>
      {before}
      <span style={styles.footerBrand}>Sendify</span>
      {after}
    </div>
  )
}
