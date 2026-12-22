// Run from a checkout with the compiler, language server and port dependencies installed.
import "../fresh.mjs"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../", import.meta.url))
const run = (args, cwd = root) => execFileSync(process.execPath, args, { cwd, stdio: "inherit" })
for (const port of ["solid-primitives", "ui-sdk"]) {
  run(["../../compiler/build-lib.mjs"], root + "ports/" + port)
}
run(["ports/audit/check.mjs"])
run(["ports/audit/rows.mjs", "--types-only"])
run(["ports/audit/rows.mjs"])
run(["ports/audit/static.mjs"])
run(["ports/audit/rows.mjs", "--static"])
const hosts = [
  "solid-primitives/src/active-element-platform",
  "solid-primitives/src/analytics-platform",
  "solid-primitives/src/devices-platform",
  "solid-primitives/src/handler",
  "solid-primitives/src/idle-platform",
  "solid-primitives/src/mediastream-platform",
  "solid-primitives/src/presence-platform",
  "solid-primitives/src/tween-platform",
  "ui-sdk/src/hooks-host",
]
const verification = execFileSync(process.execPath, [
  "--conditions=browser", "tooling/rx-language-server/bin/verify.js",
  ...hosts.map(host => "ports/" + host + ".d.rx"),
], { cwd: root, encoding: "utf8" })
console.log(verification)
assert.equal(verification.match(/callback \w+ holds:/g)?.length, 12, "a callback was not exercised")
// collect calls take during the call (06 AC-1h): declared a plain function, called now
assert.match(verification, /collect: take is pure, as declared/)
assert.deepEqual([...verification.matchAll(/(\w+): exercise passed/g)].map(m => m[1]).sort(),
  ["acquire", "frame", "meter", "muteTracks", "requestPermission", "watchDevices"])
assert.match(verification, /selected: read is tracked, as declared/)
assert.match(verification, /selected: equals is pure, as declared/)
assert.match(verification, /provider: make is pure, as declared/)
for (const method of ["transition", "allow", "notice"])
  assert.ok(verification.includes("connect: rules." + method + " is pure, as declared"))
assert.match(verification, /completion: callback resolve holds/)
assert.match(verification, /completion: generation is pure, as declared/)
assert.match(verification, /settle: callback finish holds/)
assert.match(verification, /settle: blocking is pure, as declared/)
assert.match(verification, /frames: callback tick holds/)
assert.match(verification, /output: read is pure, as declared; the library calls it outside tracking/)
run(["--conditions=browser", "ports/audit/lifetime.mjs"])
run(["--conditions=browser", "ports/solid-primitives/test/upload-lifetime.mjs"])
run(["--conditions=browser", "ports/solid-primitives/test/floating-lifetime.mjs"])
run(["--conditions=browser", "ports/solid-primitives/test/async-lifetime.mjs"])
run(["--conditions=browser", "--conditions=development", "ports/solid-primitives/test/mediastream-lifetime.mjs"])

const { generated } = await import("./generated.mjs")
for (const [host, names] of Object.entries(generated)) {
  const file = "ports/" + host.replace("/", "/src/").replace(/\.js$/, ".d.rx")
  const output = execFileSync(process.execPath, [
    "--conditions=browser", "tooling/rx-language-server/bin/verify.js", "--generated", file,
  ], { cwd: root, encoding: "utf8" })
  console.log(output)
  assert.deepEqual([...output.matchAll(/:\d+ ok (\w+):/g)].map(m => m[1]).sort(), [...names].sort(), host)
}

// Browser-only hosts, in Chromium (tooling/rx-language-server/src/verify-browser.js): every reviewed name passes again.
const { browser } = await import("./browser.mjs")
for (const [host, names] of Object.entries(browser)) {
  const file = "ports/" + host.replace("/", "/src/").replace(/\.js$/, ".d.rx")
  const output = execFileSync(process.execPath, ["tooling/rx-language-server/bin/verify-browser.js", file], { cwd: root, encoding: "utf8" })
  console.log(output)
  assert.doesNotMatch(output, / (fail|unverified) /, host)
  assert.deepEqual([...new Set([...output.matchAll(/:\d+ ok (\w+):/g)].map(m => m[1]))].sort(), [...names].sort(), host)
}
