export async function register() {
  const environment = process.env
  if (process.env.NEXT_RUNTIME !== "nodejs" || environment.NEXT_PHASE === "phase-production-build") return

  const { validateEnv } = await import("./lib/env")
  try {
    validateEnv()
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Invalid dashboard environment.")
    // Next's startup hook can report a thrown error and continue listening.
    process.exit(1)
  }
}
