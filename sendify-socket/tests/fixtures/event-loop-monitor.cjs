// Preloaded into the compiled relay so the capacity check can read its event-loop delay.
const { monitorEventLoopDelay } = require("node:perf_hooks")

const resolution = 5
const delay = monitorEventLoopDelay({ resolution })
process.on("message", (message) => {
  if (message === "start") {
    delay.reset()
    delay.enable()
    process.send({ started: true })
  } else if (message === "stop") {
    delay.disable()
    const ms = (value) => Math.max(0, value / 1e6 - resolution)
    process.send({ p99: ms(delay.percentile(99)), max: ms(delay.max) })
  }
})
process.channel.unref()
