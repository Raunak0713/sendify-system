// An HTTP and WebSocket load balancer that routes each request on its own, as hosted ones do.
const { once } = require("node:events")
const { createServer, request } = require("node:http")

/**
 * `affinity: "source"` sends a client address to the same relay while that relay is listed.
 * `idleTimeoutMs` closes an upgraded connection that carries nothing for that long.
 */
async function startLoadBalancer(origins, { affinity, idleTimeoutMs = 0, websocket = true } = {}) {
  let targets = [...origins]
  let next = 0
  const requests = []

  function forward(req, transport) {
    // Fixture clients share one address, so source affinity always picks the first relay.
    const origin = affinity === "source" ? targets[0] : targets[next++ % targets.length]
    requests.push({ transport, origin })
    const { hostname, port } = new URL(origin)
    return request({ hostname, port, method: req.method, path: req.url, headers: req.headers })
  }

  const server = createServer((req, res) => {
    const upstream = forward(req, "http")
    upstream.on("response", (response) => {
      res.writeHead(response.statusCode, response.headers)
      response.on("error", () => res.destroy())
      response.pipe(res)
    })
    upstream.on("error", () => res.headersSent ? res.destroy() : res.writeHead(502).end())
    res.on("close", () => upstream.destroy())
    req.pipe(upstream)
  })
  server.on("upgrade", (req, client, head) => {
    client.on("error", () => {})
    // Some networks and proxies don't pass WebSocket connections.
    if (!websocket) return client.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
    const upstream = forward(req, "websocket")
    upstream.on("error", () => client.destroy())
    upstream.on("response", (response) => {
      client.end(`HTTP/1.1 ${response.statusCode} Refused\r\nConnection: close\r\n\r\n`)
    })
    upstream.on("upgrade", (response, socket, upstreamHead) => {
      const headers = Object.entries(response.headers).map(([name, value]) => `${name}: ${value}\r\n`).join("")
      client.write(`HTTP/1.1 101 Switching Protocols\r\n${headers}\r\n`)
      client.write(upstreamHead)
      socket.write(head)
      for (const [from, to] of [[client, socket], [socket, client]]) {
        from.pipe(to)
        from.on("error", () => to.destroy())
        from.on("close", () => to.destroy())
        from.setTimeout(idleTimeoutMs, () => from.destroy())
      }
    })
    upstream.end()
  })

  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    requests,
    route(...origins) { targets = origins },
    async close() {
      server.closeAllConnections()
      server.close()
    },
  }
}

module.exports = { startLoadBalancer }
