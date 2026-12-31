"use client"

import { useForcedColors } from "../hooks/useMediaPreference"
import type { Theme } from "../styles"
import { createStyles, forcedColorTextFallback, tokens } from "../styles"

type FeedFooterProps = {
  theme: Theme
}

export function FeedFooter({ theme }: FeedFooterProps) {
  const styles = createStyles(theme)
  const forcedColors = useForcedColors()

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
      <span style={forcedColors ? { ...styles.footerHighlight, ...forcedColorTextFallback } : styles.footerHighlight}>
        Sendify
      </span>
    </div>
  )
}
