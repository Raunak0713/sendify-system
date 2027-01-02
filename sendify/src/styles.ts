import type { CSSProperties, FocusEvent } from "react"

export const visuallyHidden: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
  border: 0,
}

export type Theme = "light" | "dark"

// ─── Design Tokens ──────────────────────────────────────────────────────────

export const tokens = {
  radius: {
    card: "16px",
    bell: "12px",
    control: "8px",
  },
  fontSize: {
    title: "27px",
    body: "15px",
    small: "13px",
    buttonLabel: "14px",
    badge: "12px",
  },
  fontWeight: {
    title: 900,
    body: 600,
    buttonLabel: 700,
    badge: 800,
  },
  spacing: {
    xs: "4px",
    sm: "8px",
    md: "12px",
    lg: "18px",
    xl: "24px",
  },
} as const

// ─── Per-Theme Values ───────────────────────────────────────────────────────

const ink = "#111514"
const orange = "#FE6A33"

const palettes = {
  light: {
    surface: "#F9F5ED",
    text: ink,
    soft: "#4D5250",
    line: ink,
    shadow: ink,
    arrival: "#C6ECD8",
    notice: "#FBD4BB",
    skeleton: "#E4DDCE",
    focus: "#1F4FD8",
  },
  dark: {
    surface: "#171B1A",
    text: "#F9F5ED",
    soft: "#B9BDB8",
    line: "#F9F5ED",
    shadow: "#69706C",
    arrival: "#1D4535",
    notice: "#553323",
    skeleton: "#343B38",
    focus: "#8FB4FF",
  },
} as const

// ─── Component Styles ───────────────────────────────────────────────────────

function themeStyles(theme: Theme) {
  const t = tokens
  const c = palettes[theme]
  const outline = `2px solid ${c.line}`

  // Buttons don't inherit the host's font by default.
  const button = {
    boxSizing: "border-box",
    borderRadius: t.radius.control,
    fontFamily: "inherit",
    fontSize: t.fontSize.buttonLabel,
    fontWeight: t.fontWeight.buttonLabel,
    lineHeight: 1.4,
    cursor: "pointer",
  } as const
  const primaryButton = {
    ...button,
    padding: `6px ${t.spacing.md}`,
    background: orange,
    color: ink,
    border: `2px solid ${ink}`,
    boxShadow: `3px 3px 0 ${c.shadow}`,
  } as const
  const iconButton = {
    ...button,
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: "32px",
    height: "32px",
    padding: 0,
    background: c.surface,
    color: c.text,
    border: outline,
  } as const

  return {
    colors: c,
    primaryButton,
    iconButton,
    secondaryButton: {
      ...button,
      padding: `6px ${t.spacing.md}`,
      background: c.surface,
      color: c.text,
      border: outline,
    },
    bell: {
      ...iconButton,
      position: "relative",
      width: "50px",
      height: "50px",
      borderRadius: t.radius.bell,
    },
    badge: {
      position: "absolute",
      top: "-8px",
      insetInlineEnd: "-8px",
      boxSizing: "border-box",
      display: "grid",
      placeItems: "center",
      minWidth: "23px",
      height: "23px",
      padding: "0 4px",
      borderRadius: t.radius.bell,
      background: orange,
      color: ink,
      border: `2px solid ${ink}`,
      fontSize: t.fontSize.badge,
      fontWeight: t.fontWeight.badge,
      lineHeight: 1,
    },
    card: {
      boxSizing: "border-box",
      position: "relative",
      display: "flex",
      flexDirection: "column",
      width: "100%",
      height: "100%",
      background: c.surface,
      color: c.text,
      border: outline,
      borderRadius: t.radius.card,
      boxShadow: `6px 6px 0 ${c.shadow}`,
    },
    // On phones the card fills the width and rises from the bottom edge.
    sheet: {
      borderWidth: "2px 0 0",
      borderRadius: `${t.radius.card} ${t.radius.card} 0 0`,
      boxShadow: "none",
      paddingBottom: "env(safe-area-inset-bottom)",
    },
    handle: {
      flexShrink: 0,
      padding: `${t.spacing.sm} 0 0`,
      cursor: "grab",
      touchAction: "none",
    },
    handleBar: {
      width: "52px",
      height: "5px",
      margin: "0 auto",
      borderRadius: "5px",
      background: c.soft,
    },
    pointer: {
      position: "absolute",
      display: "none",
      boxSizing: "border-box",
      width: "16px",
      height: "16px",
      background: c.surface,
      borderStyle: "solid",
      borderColor: c.line,
      borderWidth: "2px 0 0 2px",
    },
    header: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: t.spacing.sm,
      flexShrink: 0,
      padding: `14px ${t.spacing.lg}`,
      borderBottom: outline,
    },
    title: {
      margin: 0,
      color: c.text,
      fontSize: t.fontSize.title,
      fontWeight: t.fontWeight.title,
      lineHeight: 1.2,
      textAlign: "start",
      overflowWrap: "anywhere",
    },
    row: {
      display: "grid",
      gridTemplateColumns: "24px minmax(0, 1fr) auto 32px",
      alignItems: "start",
      columnGap: t.spacing.md,
      rowGap: t.spacing.xs,
      padding: `14px ${t.spacing.lg}`,
      borderBottom: `1.5px solid ${c.line}`,
      color: c.text,
    },
    rowIcon: {
      position: "relative",
      display: "block",
      height: "24px",
      marginTop: "4px",
    },
    // The transparent border is drawn when the browser replaces the page's colors.
    rowDot: {
      position: "absolute",
      top: "-3px",
      insetInlineEnd: "-4px",
      width: "9px",
      height: "9px",
      borderRadius: "50%",
      background: orange,
      border: "1px solid transparent",
    },
    rowText: {
      margin: 0,
      paddingTop: "5px",
      minWidth: 0,
      color: c.text,
      fontSize: t.fontSize.body,
      fontWeight: t.fontWeight.body,
      lineHeight: 1.4,
      overflowWrap: "anywhere",
      wordBreak: "break-word",
    },
    rowTime: {
      maxWidth: "96px",
      paddingTop: "7px",
      color: c.soft,
      fontSize: t.fontSize.small,
      fontWeight: 400,
      lineHeight: 1.4,
      textAlign: "end",
    },
    rowAction: {
      gridColumn: "2 / -1",
      justifySelf: "start",
      maxWidth: "100%",
      overflowWrap: "anywhere",
      whiteSpace: "normal",
    },
    stateIcon: {
      display: "grid",
      placeItems: "center",
      width: "56px",
      height: "56px",
      marginBottom: t.spacing.xs,
      background: c.notice,
      color: c.text,
      border: outline,
      borderRadius: t.radius.bell,
    },
    state: {
      display: "flex",
      flexDirection: "column",
      justifyContent: "safe center",
      alignItems: "center",
      flex: 1,
      gap: t.spacing.sm,
      padding: t.spacing.lg,
      overflowY: "auto",
      textAlign: "center",
    },
    stateTitle: {
      margin: 0,
      color: c.text,
      fontSize: t.fontSize.body,
      fontWeight: t.fontWeight.buttonLabel,
    },
    stateText: {
      margin: 0,
      color: c.soft,
      fontSize: t.fontSize.small,
      fontWeight: 400,
    },
    spinner: {
      width: "36px",
      height: "36px",
      marginBottom: t.spacing.xs,
      boxSizing: "border-box",
      border: `3px solid ${c.skeleton}`,
      borderTopColor: orange,
      borderRadius: "50%",
    },
    notice: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: t.spacing.md,
      flexShrink: 0,
      margin: 0,
      padding: `10px ${t.spacing.lg}`,
      background: c.notice,
      color: c.text,
      fontSize: t.fontSize.small,
      fontWeight: t.fontWeight.body,
      lineHeight: 1.4,
      overflowWrap: "anywhere",
    },
    footer: {
      flexShrink: 0,
      padding: "9px",
      borderTop: outline,
      color: c.soft,
      fontSize: t.fontSize.small,
      fontWeight: 400,
      textAlign: "center",
    },
    footerBrand: {
      color: c.text,
      fontWeight: t.fontWeight.buttonLabel,
    },
    focusRing: {
      outline: `3px solid ${c.focus}`,
      outlineOffset: "2px",
    },
  } as const satisfies Record<string, CSSProperties | typeof c>
}

const styles = { light: themeStyles("light"), dark: themeStyles("dark") }

export function createStyles(theme: Theme) {
  return styles[theme]
}

/** Draws the feed's own focus outline, because inline styles can't use `:focus-visible`. */
export function focusOutline(theme: Theme, outline: string = styles[theme].focusRing.outline) {
  return {
    onFocus: ({ currentTarget }: FocusEvent<HTMLElement>) => {
      currentTarget.style.outline = outline
      currentTarget.style.outlineOffset = styles[theme].focusRing.outlineOffset
    },
    onBlur: ({ currentTarget }: FocusEvent<HTMLElement>) => {
      currentTarget.style.outline = ""
      currentTarget.style.outlineOffset = ""
    },
  }
}
