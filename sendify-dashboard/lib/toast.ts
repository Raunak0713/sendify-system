const base = {
  color: "#111514",
  border: "2px solid #111514",
  borderRadius: "12px",
  boxShadow: "4px 4px 0 0 #111514",
  fontFamily: "inherit",
  fontSize: "1rem",
  fontWeight: 600,
  padding: "16px",
} as const

export const toastStyles = {
  success: { style: { ...base, background: "#c6ecd8" } },
  error: { style: { ...base, background: "#fbd4bb" } },
} as const
