// Synchronous callers need a hard deadline. A child blocked waiting for
// stdin EOF may consume no CPU and never produce even its first reply.
const { spawnSync } = require("node:child_process");

function runCompiler(binary, args, { input, timeout = 120_000, maxBuffer = 1 << 28, env }) {
  if (!Number.isSafeInteger(timeout) || timeout <= 0) throw RangeError("Expected a positive compiler timeout in milliseconds");
  const r = spawnSync(binary, args, { input, timeout, maxBuffer, env, encoding: "utf8", killSignal: "SIGKILL" });
  if (r.error?.code === "ETIMEDOUT") {
    const message = `${binary} ${args[0]} timed out after ${timeout} ms (${Buffer.byteLength(input)} bytes of input). Check system load and whether the compiler is waiting for stdin EOF.`;
    throw Object.assign(new Error(message, { cause: r.error }), { code: "RXC_TIMEOUT" });
  }
  if (r.error) throw r.error;
  if (r.status !== 0) throw Error(`${binary} ${args[0]} exited with ${r.signal ?? r.status}. ${r.stderr.slice(0, 600)}`);
  return r.stdout;
}
module.exports = { runCompiler };
