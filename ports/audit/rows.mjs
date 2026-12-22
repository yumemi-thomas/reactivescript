import assert from "node:assert/strict"
import { auditRows, rowsOf } from "../../tooling/rx-language-server/src/strict.js"
import rxc from "../../tooling/rx-language-server/src/rxc.js"
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

// Keep the reviewed names independent of the records being tested. Equal
// totals can hide one previously covered export losing its evidence.
import { generated } from "./generated.mjs"
const verified = {
  ...generated,
  "solid-primitives/presence-platform.js": ["infinite", "completion", "frame", "settle"],
  "solid-primitives/active-element-platform.js": ["capture", "captureOwned"],
  "solid-primitives/analytics-platform.js": ["provider", "locationInfo", "timestamp", "interval", "inflight", "initialize", "collect", "flag"],
  "solid-primitives/devices-platform.js": ["watchDevices", "selected"],
  "solid-primitives/handler.js": ["handler", "recurring"],
  "solid-primitives/idle-platform.js": ["connect"],
  "solid-primitives/mediastream-platform.js": ["acquire", "muteTracks", "requestPermission", "meter"],
  "solid-primitives/tween-platform.js": ["frames", "output"],
  // rx-verify-browser records (Chromium), beside the generated ones
  "solid-primitives/favicon-platform.js": [...generated["solid-primitives/favicon-platform.js"], "bind", "animate", "animation", "schemeReader", "listenScheme", "schemeController", "draw", "paint"],
  "solid-primitives/floating-platform.js": ["startMakeAutoUpdate"],
  "solid-primitives/keyboard-platform.js": [...generated["solid-primitives/keyboard-platform.js"], "intercept", "eventStream", "keyStream", "ordered", "registry", "bindMany"],
  "solid-primitives/playback-platform.js": [...generated["solid-primitives/playback-platform.js"], "audio", "video", "configure", "observe"],
  "ui-sdk/hooks-host.js": ["makeAsyncOptions", "startOptions", "watchOptions", "asyncView", "registerKeys", "registry", "bindKeys", "showPreferences", "observePreference"],
}

const root = fileURLToPath(new URL(".", import.meta.url))
const review = readFileSync(root + "inventory.md", "utf8")
const analyze = process.argv.includes("--static")
const strict = !process.argv.includes("--types-only")
for (const port of ["solid-primitives", "ui-sdk"]) {
  const src = root + "../" + port + "/src/"
  const all = readdirSync(src, { recursive: true }).filter(f => f.endsWith(".js")).sort()
  const reviewed = new Map()
  for (const row of review.split("\n")) {
    const [, link, , , missing, mismatch] = row.split("|").map(x => x.trim())
    if (link?.includes("(../" + port + "/src/")) {
      reviewed.set(link.slice(1, link.indexOf("]")), [missing, mismatch])
    }
  }
  assert.deepEqual([...reviewed.keys()].sort(), all, "update the host inventory")
  const files = all.filter(f => existsSync(src + f.slice(0, -3) + ".d.rx"))
  assert.deepEqual(files, all.filter(file => reviewed.get(file)[0] !== "–"), "host declaration added or removed")
  const dir = mkdtempSync(root + ".rows-")
  try {
    const imports = files.map((file, i) => {
      const declaration = src + file.replace(/\.js$/, ".d.rx")
      const parsed = rxc.rows(declaration)
      assert.ok(!parsed.error, declaration + ": " + parsed.error)
      assert.ok(!parsed.rows.some(row => row.trusted), "unexpected trusted row in " + declaration)
      const name = parsed.rows.find(row => ["fn", "component", "const", "error"].includes(row.kind))?.name
      if (!name) throw Error(file)
      return 'import { ' + name + ' as row' + i + ' } from "../../' + port + '/src/' + file + '"'
    })
    writeFileSync(dir + "/hosts.rx", imports.join("\n") + "\n")
    // Host declarations import types from adjacent RX modules via .js paths.
    // Resolve those paths against freshly built declarations as TypeScript does after installation.
    writeFileSync(dir + "/tsconfig.json", JSON.stringify({
      extends: "../../ui-sdk/test/tsconfig.json",
      compilerOptions: { rootDirs: ["../../" + port + "/src", "../../" + port + "/dist"] },
      include: ["hosts.rx"],
    }))
    const args = [root + "../../tooling/rx-language-server/bin/tsc.js"]
    if (strict) args.push(analyze ? "--rx-static" : "--rx-strict")
    const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", maxBuffer: 16000000 })
    if (result.error) throw result.error
    const output = result.stdout + result.stderr
    if (process.argv.includes("--details")) console.log(output)
    const missing = new Set(), mismatch = new Set()
    let diagnostics = 0
    for (const line of output.split("\n").filter(line => line.includes("error "))) {
      const match = line.match(/^\.\.\/\.\.\/([^/]+)\/src\/(.+)\.d\.rx:(\d+):\d+ - error (UNVERIFIED_ROW|DECLARATION_MISMATCH):/)
      assert.ok(match && match[1] === port, line)
      const key = match[2] + ".js:" + match[3]
      if (match[4] === "UNVERIFIED_ROW") missing.add(key)
      else {
        mismatch.add(key)
        diagnostics++
      }
    }
    assert.equal(result.status, missing.size + mismatch.size ? 1 : 0, output.slice(0, 500))
    console.log(port, { helpers: all.length, declarations: files.length, unverified: strict ? missing.size : "off",
      diagnostics, mismatchRows: mismatch.size, affectedFiles: new Set([...mismatch].map(key => key.split(":")[0])).size })
    for (const file of files) {
      const count = set => String([...set].filter(key => key.startsWith(file + ":")).length)
      const [expectedMissing] = reviewed.get(file)
      if (analyze) {
        const rows = auditRows(src + file.replace(/\.js$/, ".d.rx"), [], true)
        const expected = rows.filter(row => row.reason).map(row => file + ":" + row.line)
        assert.deepEqual(new Set([...missing].filter(key => key.startsWith(file + ":"))), new Set(expected), file + " rx-tsc and audit disagree")
      } else if (strict) {
        const rows = rowsOf(src + file.replace(/\.js$/, ".d.rx"))
        const covered = rows.filter(row => !missing.has(file + ":" + row.line)).map(row => row.name)
        assert.deepEqual(covered.sort(), [...(verified[port + "/" + file] ?? [])].sort(), file + " verified exports changed")
        assert.equal(count(missing), expectedMissing, file + " verification baseline changed")
      }
      assert.equal(count(mismatch), "0", file + " type mismatch, run with --details")
    }
  } finally {
    rmSync(dir, {recursive:true, force:true})
  }
}
