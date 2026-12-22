// Use a real child with its own finite lifetime. No scheduling assumptions
// about how far it gets before the deadline, or how quickly a good run ends.
const assert = require("node:assert/strict");
const { runCompiler } = require("../src/rxc-process.js");
const run = (script, timeout) => runCompiler(process.execPath, ["-e", script], { input: "🌱", timeout });
assert.throws(() => run("process.on('SIGTERM', () => {}); setTimeout(() => {}, 5000)", 100),
  e => e.code === "RXC_TIMEOUT" && e.cause.code === "ETIMEDOUT" && /100 ms.*4 bytes.*stdin EOF/.test(e.message));
assert.throws(() => run("console.error('broken'); process.exitCode = 3"), /exited with 3.*broken/);
assert.equal(run("process.stdin.pipe(process.stdout)"), "🌱");
console.log("✓ compiler timeout, nonzero exit and complete input");
