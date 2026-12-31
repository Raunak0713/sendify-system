import type { CSSProperties } from "react"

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

// Gradient text is transparent in forced-colors mode, so host agents that report
// the preference render it as system text instead.
export const forcedColorTextFallback = {
  background: "none",
  color: "CanvasText",
  WebkitTextFillColor: "CanvasText",
} as const

// ─── Design Tokens ──────────────────────────────────────────────────────────

export const tokens = {
  radius: {
    pill: "50%",
    card: "16px",
    item: "12px",
    button: "8px",
  },
  fontSize: {
    title: "24px",
    body: "14px",
    small: "12px",
    buttonLabel: "13px",
    badge: "11px",
  },
  fontWeight: {
    title: 700,
    body: 400,
    buttonLabel: 600,
    badge: 700,
  },
  spacing: {
    xs: "4px",
    sm: "8px",
    md: "12px",
    lg: "16px",
    xl: "20px",
    "2xl": "24px",
  },
} as const

// ─── Per-Theme Values ───────────────────────────────────────────────────────

function themeValues(theme: Theme) {
  const isDark = theme === "dark"

  return {
    colors: {
      accent: {
        primary: "#FF4D00",
        secondary: "#FFC700",
        muted: isDark
          ? "rgba(255, 77, 0, 0.2)"
          : "rgba(255, 77, 0, 0.15)",
        mutedBorder: isDark
          ? "rgba(255, 77, 0, 0.3)"
          : "rgba(255, 77, 0, 0.2)",
      },
      surface: {
        base: isDark ? "#1A1A1D" : "#FDFCF8",
        elevated: isDark ? "#1A1A1D" : "#FFFFFF",
      },
      text: {
        primary: isDark ? "rgba(255, 255, 255, 0.92)" : "#1E293B",
        secondary: isDark
          ? "rgba(255, 255, 255, 0.7)"
          : "rgba(30, 41, 59, 0.7)",
        muted: isDark
          ? "rgba(255, 255, 255, 0.45)"
          : "#475569",
        // Light stops clear 7:1 on the light surfaces; the brand gradient stays
        // 5:1 against the dark surfaces.
        gradient: isDark
          ? "linear-gradient(90deg, #FF4D00, #FFC700)"
          : "linear-gradient(90deg, #B23A00, #7C5000)",
      },
      delete: "#F87171",
      error: isDark ? "#FCA5A5" : "#EF4444",
    },
    shadows: {
      sm: isDark
        ? "0 2px 8px rgba(0, 0, 0, 0.2)"
        : "0 4px 12px rgba(255, 77, 0, 0.08)",
      md: isDark
        ? "0 4px 16px rgba(0, 0, 0, 0.3)"
        : "0 8px 25px rgba(255, 77, 0, 0.06)",
      lg: isDark
        ? "0 8px 30px rgba(0, 0, 0, 0.35)"
        : "0 15px 40px rgba(255, 77, 0, 0.08)",
      glow: isDark
        ? "0 4px 15px rgba(255, 77, 0, 0.2)"
        : "0 4px 15px rgba(255, 77, 0, 0.15)",
      glowHover: isDark
        ? "0 6px 20px rgba(255, 77, 0, 0.3)"
        : "0 6px 20px rgba(255, 77, 0, 0.25)",
      itemInset: "inset 3px 0 0 0 #FF4D00",
    },
    gradients: {
      brand: "linear-gradient(135deg, #FF4D00, #FFC700)",
      brandLight: isDark
        ? "linear-gradient(135deg, #FF4D00, #FFC700)"
        : "linear-gradient(135deg, #FFD699, #FFB84D)",
      surface: isDark
        ? "linear-gradient(135deg, rgba(26, 26, 29, 0.85), rgba(35, 35, 40, 0.7))"
        : "linear-gradient(135deg, #FDFCF8, #FFF8F0)",
      item: isDark
        ? "linear-gradient(135deg, rgba(26, 26, 29, 0.6), rgba(40, 40, 45, 0.4))"
        : "linear-gradient(145deg, #FFFFFF, #FFF8F0)",
    },
    borders: {
      card: isDark
        ? "1px solid rgba(255, 255, 255, 0.06)"
        : "1px solid rgba(255, 77, 0, 0.1)",
      item: isDark
        ? "1px solid rgba(255, 255, 255, 0.04)"
        : "1px solid rgba(255, 77, 0, 0.1)",
      glow: isDark
        ? "1px solid rgba(255, 77, 0, 0.2)"
        : "1px solid rgba(255, 77, 0, 0.15)",
    },
  }
}

// ─── Component Styles ───────────────────────────────────────────────────────

export function createStyles(theme: Theme) {
  const t = tokens
  const tv = themeValues(theme)

  return {
    // Bell icon — matches Dashboard icon containers:
    //   w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF4D00]/15 to-[#FFC700]/15
    bellIcon: {
      color: "#FFA500",
      background: isDark(theme)
        ? "linear-gradient(135deg, rgba(255, 77, 0, 0.15), rgba(255, 199, 0, 0.15))"
        : "linear-gradient(135deg, rgba(255, 77, 0, 0.1), rgba(255, 199, 0, 0.1))",
      boxShadow: "none",
      border: isDark(theme)
        ? "1px solid rgba(255, 255, 255, 0.06)"
        : "1px solid rgba(255, 77, 0, 0.1)",
    } as const,
    bellIconHover: {
      scale: 1.05,
      boxShadow: isDark(theme)
        ? "0 4px 12px rgba(255, 77, 0, 0.15)"
        : "0 4px 12px rgba(255, 77, 0, 0.1)",
    } as const,
    bellIconTap: {
      scale: 0.95,
    } as const,
    badge: {
      background: tv.gradients.brand,
      color: "#000",
      border: isDark(theme) ? "2px solid #0d0d0f" : "2px solid #FFF",
      boxShadow: "0 2px 5px rgba(0, 0, 0, 0.3)",
    } as const,

    // Card — matches Dashboard:
    //   rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/80 backdrop-blur-sm p-6
    card: {
      background: tv.gradients.surface,
      borderRadius: t.radius.card,
      boxShadow: tv.shadows.lg,
      border: tv.borders.card,
    } as const,

    // Title — gradient text, same as Dashboard
    title: {
      fontSize: t.fontSize.title,
      fontWeight: t.fontWeight.title,
      marginBottom: t.spacing.xl,
      textAlign: "center" as const,
      background: tv.colors.text.gradient,
      WebkitBackgroundClip: "text" as const,
      WebkitTextFillColor: "transparent" as const,
    } as const,

    // Notification item — matches Dashboard pack card pattern:
    //   bg-[#1A1A1D]/40 rounded-2xl border border-white/[0.06] p-5
    //   hover:border-[#FF4D00]/30 hover:bg-[#1A1A1D]/70
    notificationItem: {
      background: tv.gradients.item,
      borderRadius: t.radius.item,
      padding: t.spacing.lg,
      boxShadow: tv.shadows.sm,
      border: tv.borders.item,
    } as const,
    notificationItemHover: {
      scale: 1.02,
      boxShadow: tv.shadows.md,
    } as const,
    notificationItemExit: {
      x: -50,
      opacity: 0,
      scale: 0.95,
      transition: { duration: 0.25, ease: "easeInOut" },
    } as const,
    notificationText: {
      color: tv.colors.text.primary,
      fontSize: t.fontSize.body,
      lineHeight: "1.4",
    } as const,
    deleteButton: {
      color: tv.colors.delete,
    } as const,
    actionButton: {
      background: tv.gradients.brandLight,
      color: "#000",
      borderRadius: t.radius.button,
      fontSize: t.fontSize.buttonLabel,
      fontWeight: t.fontWeight.buttonLabel,
    } as const,

    // Empty state icon — matches Dashboard icon container pattern
    emptyIconContainer: {
      width: "70px",
      height: "70px",
      borderRadius: "12px",
      background: isDark(theme)
        ? "linear-gradient(135deg, rgba(255, 77, 0, 0.15), rgba(255, 199, 0, 0.15))"
        : "linear-gradient(135deg, rgba(255, 77, 0, 0.1), rgba(255, 199, 0, 0.1))",
      boxShadow: "none",
      border: isDark(theme)
        ? "1px solid rgba(255, 255, 255, 0.06)"
        : "1px solid rgba(255, 77, 0, 0.1)",
    } as const,
    emptyTitle: {
      fontSize: t.fontSize.body,
      fontWeight: 500,
      color: tv.colors.text.primary,
      WebkitTextFillColor: "initial" as const,
    } as const,
    emptySubtitle: {
      color: tv.colors.text.muted,
      fontSize: t.fontSize.small,
    } as const,

    // Loading state
    loadingContainer: {
      color: tv.colors.text.muted,
      fontSize: t.fontSize.body,
    } as const,
    spinner: {
      border: isDark(theme)
        ? "3px solid rgba(255, 255, 255, 0.06)"
        : "3px solid rgba(255, 77, 0, 0.15)",
      borderTopColor: tv.colors.accent.primary,
    } as const,

    // Error state
    errorIcon: {
      color: tv.colors.error,
    } as const,
    errorTitle: {
      color: tv.colors.text.primary,
      fontSize: t.fontSize.body,
      fontWeight: 500,
    } as const,
    errorMessage: {
      color: tv.colors.text.muted,
      fontSize: t.fontSize.small,
    } as const,
    retryButton: {
      background: tv.gradients.brandLight,
      color: "#000",
      borderRadius: t.radius.button,
      fontSize: t.fontSize.buttonLabel,
      fontWeight: t.fontWeight.buttonLabel,
      border: "1px solid rgba(255, 77, 0, 0.4)",
    } as const,

    // Footer — matches Dashboard secondary text color (#9A9A9A)
    footer: {
      color: isDark(theme) ? "#9A9A9A" : tv.colors.text.secondary,
      fontSize: t.fontSize.body,
    } as const,
    footerHighlight: {
      background: tv.colors.text.gradient,
      WebkitBackgroundClip: "text" as const,
      WebkitTextFillColor: "transparent" as const,
    } as const,

    // Degraded sync notice above a retained list
    syncNotice: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: t.spacing.sm,
      flexShrink: 0,
      marginBottom: t.spacing.sm,
      padding: `${t.spacing.sm} ${t.spacing.md}`,
      borderRadius: t.radius.button,
      border: tv.borders.card,
      background: tv.gradients.item,
      color: tv.colors.text.secondary,
      fontSize: t.fontSize.small,
    } as const,
    syncRetryButton: {
      flexShrink: 0,
      minWidth: "24px",
      minHeight: "24px",
      padding: `${t.spacing.xs} ${t.spacing.md}`,
      background: tv.gradients.brandLight,
      color: tv.colors.text.primary,
      borderRadius: t.radius.button,
      border: tv.borders.card,
      fontSize: t.fontSize.small,
      fontWeight: t.fontWeight.buttonLabel,
      cursor: "pointer",
    } as const,

    // Shared focus ring
    focusRing: {
      outline: `2px solid ${tv.colors.accent.primary}`,
      outlineOffset: "2px",
    } as const,
  }
}

function isDark(theme: Theme) {
  return theme === "dark"
}
