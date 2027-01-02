// Preloaded into the built server during the smoke check. Records and refuses any
// connection that leaves this machine.
const { appendFileSync } = require("node:fs");
const net = require("node:net");

const loopback = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === "object" && options !== null
    ? (options.path ? null : options.host ?? "localhost")
    : typeof args[1] === "string" ? args[1] : null;
  if (host !== null && !loopback.has(host)) {
    appendFileSync(process.env.SMOKE_BLOCKED_LOG, `${host}\n`);
    process.nextTick(() => this.destroy(new Error(`The smoke check blocked a connection to ${host}`)));
    return this;
  }
  return connect.apply(this, args);
};
