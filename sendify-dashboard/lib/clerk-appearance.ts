// Clerk draws its own forms and menus, so the palette from app/globals.css is repeated here.
const ink = "#111514"
const cream = "#f9f5ed"
// Clerk's own control styles are more specific than these, so the border and shadow need !important.
const outline = { border: `2px solid ${ink} !important`, borderRadius: "9px", boxShadow: "none !important" }

export const clerkAppearance = {
  variables: {
    colorBackground: cream,
    colorInputBackground: cream,
    colorInputText: ink,
    colorPrimary: ink,
    colorText: ink,
    colorTextSecondary: "#4d5250",
    colorDanger: "#b3200e",
    colorNeutral: ink,
    borderRadius: "9px",
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif",
  },
  elements: {
    cardBox: { border: `2px solid ${ink}`, borderRadius: "12px", boxShadow: `5px 5px 0 0 ${ink}` },
    card: { boxShadow: "none", border: 0 },
    headerTitle: { fontSize: "1.75rem", fontWeight: 900, letterSpacing: "-0.045em", lineHeight: 1.1 },
    headerSubtitle: { fontSize: "1rem" },
    formFieldLabel: { fontSize: "1rem", fontWeight: 600 },
    formFieldInput: {
      ...outline,
      minHeight: "2.75rem",
      fontSize: "1rem",
      "&[aria-invalid='true']": { borderColor: "#b3200e !important" },
    },
    socialButtonsBlockButton: { ...outline, minHeight: "2.75rem", "&:hover": { backgroundColor: "#fbd4bb" } },
    socialButtonsIconButton: { ...outline, minHeight: "2.75rem", "&:hover": { backgroundColor: "#fbd4bb" } },
    dividerLine: { backgroundColor: ink },
    formButtonPrimary: {
      ...outline,
      minHeight: "2.75rem",
      backgroundColor: "#fe6a33",
      backgroundImage: "none",
      boxShadow: `3px 3px 0 0 ${ink} !important`,
      color: ink,
      fontSize: "1rem",
      fontWeight: 600,
      "&:hover, &:focus, &:active": { backgroundColor: "#fe6a33", color: ink },
      "&::after": { display: "none" },
    },
    footer: { background: "#dfd5f5", borderTop: `2px solid ${ink}` },
    footerActionLink: { color: ink, fontWeight: 600, textDecoration: "underline" },
    formFieldAction: { color: ink, textDecoration: "underline" },
    userButtonPopoverCard: { border: `2px solid ${ink}`, borderRadius: "12px", boxShadow: `5px 5px 0 0 ${ink}` },
  },
}
