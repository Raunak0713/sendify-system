// A Redis server for multi-relay tests, behind a proxy that can cut its connections.
// Set REDIS_TEST_URL to use a real server, as CI does. Without it, a stand-in implements the
// few commands the relay uses, so the tests run without installing anything.
const { once } = require("node:events")
const { connect, createServer } = require("node:net")

const bulk = (value) => `$${Buffer.byteLength(value)}\r\n${value}\r\n`

/** Takes one complete RESP array of bulk strings off the buffer, or returns null. */
function readCommand(buffer) {
  const line = (from) => {
    const end = buffer.indexOf("\r\n", from)
    return end < 0 ? null : { value: Number(buffer.toString("latin1", from + 1, end)), next: end + 2 }
  }
  const header = line(0)
  if (!header) return null
  const args = []
  let offset = header.next
  for (let index = 0; index < header.value; index++) {
    const length = line(offset)
    if (!length || buffer.length < length.next + length.value + 2) return null
    args.push(buffer.toString("utf8", length.next, length.next + length.value))
    offset = length.next + length.value + 2
  }
  return { args, rest: buffer.subarray(offset) }
}

function createStandIn() {
  const channels = new Map()
  return createServer((socket) => {
    let buffer = Buffer.alloc(0)
    const subscribed = new Set()
    socket.on("error", () => {})
    socket.on("close", () => { for (const channel of subscribed) channels.get(channel).delete(socket) })
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      for (let command; (command = readCommand(buffer));) {
        buffer = command.rest
        const [name, ...args] = command.args
        switch (name.toUpperCase()) {
          case "PING":
            socket.write(subscribed.size > 0 ? `*2\r\n${bulk("pong")}${bulk("")}` : "+PONG\r\n")
            break
          case "CLIENT":
            socket.write("+OK\r\n")
            break
          case "SUBSCRIBE":
            for (const channel of args) {
              subscribed.add(channel)
              if (!channels.has(channel)) channels.set(channel, new Set())
              channels.get(channel).add(socket)
              socket.write(`*3\r\n${bulk("subscribe")}${bulk(channel)}:${subscribed.size}\r\n`)
            }
            break
          case "PUBLISH": {
            const receivers = channels.get(args[0]) ?? new Set()
            for (const receiver of receivers) receiver.write(`*3\r\n${bulk("message")}${bulk(args[0])}${bulk(args[1])}`)
            socket.write(`:${receivers.size}\r\n`)
            break
          }
          default:
            socket.write(`-ERR unknown command '${name}'\r\n`)
        }
      }
    })
  })
}

async function listen(server, port = 0) {
  server.listen(port, "127.0.0.1")
  await once(server, "listening")
  return server.address().port
}

async function startRedis() {
  const standIn = process.env.REDIS_TEST_URL ? undefined : createStandIn()
  const target = new URL(process.env.REDIS_TEST_URL ?? `redis://127.0.0.1:${await listen(standIn)}`)
  const open = new Map()
  const createProxy = () => createServer((client) => {
    const upstream = connect(Number(target.port || 6379), target.hostname)
    open.set(client, upstream)
    client.on("close", () => { open.delete(client); upstream.destroy() })
    upstream.on("close", () => client.destroy())
    client.on("error", () => {})
    upstream.on("error", () => {})
    client.pipe(upstream).pipe(client)
  })
  let proxy = createProxy()
  const port = await listen(proxy)

  async function interrupt() {
    if (!proxy) return
    const stopped = once(proxy, "close")
    proxy.close()
    proxy = undefined
    for (const client of open.keys()) client.destroy()
    await stopped
  }

  const url = new URL(target)
  url.host = `127.0.0.1:${port}`
  return {
    url: url.href,
    interrupt,
    /** Keeps connections open without carrying anything, as a failed network path does. */
    stall() {
      for (const [client, upstream] of open) {
        client.unpipe(upstream).resume()
        upstream.unpipe(client).resume()
      }
    },
    async restore() {
      proxy = createProxy()
      await listen(proxy, port)
    },
    async close() {
      await interrupt()
      standIn?.close()
    },
  }
}

module.exports = { startRedis }
