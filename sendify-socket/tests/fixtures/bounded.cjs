// Bounds every wait in a transport test, so a stuck one fails quickly and names its stage.
const waitMs = 5_000

function within(promise, stage, ms = waitMs) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out: ${stage}`)), ms) }),
  ]).finally(() => clearTimeout(timer))
}

/** Waits for a state that has no event to listen for. */
async function until(condition, stage, ms = waitMs) {
  const deadline = performance.now() + ms
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error(`Timed out: ${stage}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

module.exports = { until, within }
