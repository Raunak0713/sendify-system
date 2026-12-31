"use client"

import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"

type FeedFooterProps = {
  theme: Theme
}

export function FeedFooter({ theme }: FeedFooterProps) {
  const styles = createStyles(theme)

  return (
    <div
      style={{
        textAlign: "center",
        color: styles.footer.color,
        fontSize: tokens.fontSize.body,
        padding: `${tokens.spacing.sm} 0`,
        fontWeight: 600,
        borderTop: "1px solid rgba(255, 255, 255, 0.06)",
        flexShrink: 0,
      }}
    >
      Powered with{" "}
      <span style={styles.footerHighlight}>Sendify</span>
    </div>
  )
}
