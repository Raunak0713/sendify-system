export const toastStyles = {
  success: {
    style: {
      background: "linear-gradient(90deg, #FF4D00, #FFC700)",
      color: "black",
      fontWeight: 600,
      padding: "16px",
      borderRadius: "12px",
      boxShadow: "0 4px 12px rgba(255, 165, 0, 0.3)",
    },
  },
  error: {
    style: {
      backgroundColor: "#1A1A1D",
      color: "#D0D0D0",
      boxShadow: "0 4px 10px rgba(0, 0, 0, 0.4)",
      fontWeight: 500,
      border: "1px solid rgba(255, 255, 255, 0.08)",
      borderRadius: "12px",
      padding: "16px",
    },
  },
} as const
