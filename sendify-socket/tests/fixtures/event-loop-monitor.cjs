// Preloaded into the compiled relay so capacity checks can read its event-loop delay, CPU, and memory.
const { monitorEventLoopDelay } = require("node:perf_hooks")

const resolution = 5
const delay = monitorEventLoopDelay({ resolution })
let cpu
let startedAt
let rss
let sampling
const sample = () => { rss = Math.max(rss, process.memoryUsage.rss()) }

process.on("message", (message) => {
  if (message === "start") {
    delay.reset()
    delay.enable()
    cpu = process.cpuUsage()
    startedAt = performance.now()
    rss = 0
    sample()
    sampling = setInterval(sample, 250)
    sampling.unref()
    process.send({ started: true })
  } else if (message === "stop") {
    delay.disable()
    clearInterval(sampling)
    sample()
    const { user, system } = process.cpuUsage(cpu)
    const ms = (value) => Math.max(0, value / 1e6 - resolution)
    process.send({
      p99: ms(delay.percentile(99)), max: ms(delay.max),
      cpuPercent: (user + system) / 10 / (performance.now() - startedAt), rssMb: rss / 1024 / 1024,
    })
  }
})
process.channel.unref()
