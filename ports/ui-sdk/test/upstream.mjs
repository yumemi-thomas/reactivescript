// Run complete test files with the original imports pointed at the built RX parts.
// Keep every assertion, fixture, setup file and test in each suite verbatim.
import { typecheck } from "./types.mjs"
import { modules } from "./surface.mjs"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"

process.chdir(dirname(fileURLToPath(import.meta.url)) + "/..")
const revision = "123792385d262fed6243714fc47d47025ed40097"
const archive = ".work/ui.tgz"
const base = ".work/contracts"
const output = base + "/packages/solid"
mkdirSync(".work", { recursive: true })
if (!existsSync(archive)) {
  execFileSync("curl", ["-fsSL", "--retry", "2", "-o", archive, "https://codeload.github.com/vercel-labs/ui/tar.gz/" + revision])
}
assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"),
  "e9dd4d028fe1ef23973e7797f7317a2affc65f4e63d1811b5659dcfee890602a")
rmSync(base, { force: true, recursive: true })
mkdirSync(output + "/src", { recursive: true })
const resources = ["packages/solid/test", "packages/core", "tests/perf/budgets.ts", "tsconfig.base.json"]
execFileSync("tar", ["-xzf", archive, "-C", base, "--strip-components", "1",
  ...resources.map(path => `ui-${revision}/${path}`)])

const supported = modules()
const source = output + "/test/"
const files = readdirSync(source).filter(file => /\.test(?:-d)?\.tsx?$/.test(file))
const types = files.filter(file => file.includes(".test-d.")).map(file => source + file)
console.log(`Upstream suites: ${files.length - types.length} runtime, ${types.length} TypeScript`)

// A shared app imports the native family subpaths, just as a native consumer
// does. Only these test adaptors unwrap the result accessors for TSX.
writeFileSync(output + "/src/test-app.js", `
  import { createApp } from "@reactivescript/runtime"
  export const app = createApp({ root: null, request: new Request("http://localhost/") })
`)
for (const name of [...supported.keys(), "index"]) {
  const entry = "@rx-ports/ui-sdk" + (name === "index" ? "" : "/" + name)
  const signature = readFileSync((name === "index" ? "dist/" : "dist/entries/") + name + ".d.rx", "utf8")
  const parts = [...signature.matchAll(/^export component (\w+)/gm)].map(m => m[1])
  const helpers = [...signature.matchAll(/^export (?:pure )?fn (\w+).*$/gm)].map(([declaration, id]) => {
    const unwrap = declaration.includes(" instantiates") ? "()" : ""
    return `export const ${id} = (...args) => app.module(factory, factory).${id}(...args)${unwrap}`
  })
  const values = [...signature.matchAll(/^export (\w+)(?:: [^"\n]*?)?(?: value\(|$)/gm)]
    .map(([, id]) => `export const ${id} = untrack(app.module(factory, factory).${id})`)
  writeFileSync(output + "/src/" + name + ".js", `
    import factory from "${entry}"
    import { untrack } from "solid-js"
    import { components } from "@reactivescript/runtime"
    import { app } from "./test-app.js"
    export const { ${parts.join(", ")} } = components(factory, app)
    ${helpers.join("\n")}
    ${values.join("\n")}
  `)
  writeFileSync(output + "/src/" + name + ".d.ts", `export * from "${entry}"\n`)
}
writeFileSync(output + "/src/use-primitive.js", 'export * from "./primitive.js"\n')
typecheck(types)
execFileSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--config", "test/upstream.config.mjs", "--maxWorkers=2"], { stdio: "inherit" })
