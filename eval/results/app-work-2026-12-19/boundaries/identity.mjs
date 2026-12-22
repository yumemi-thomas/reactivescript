// Compare what both checkers say will catch a rejection with what actually catches it.
// The named class comes from a host whose declaration is shared by all installations.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { readDisk } from "../../../../ref/disk.ts"
import { checkModules } from "../../../../ref/src/check.ts"
import { loadModules } from "../../../../ref/src/modules.ts"
import { root, sha } from "./projects.mjs"

const require = createRequire(join(root, "ref/package.json"))
const { buildSync } = require("esbuild")
const { chromium } = require("playwright")
const compiler = resolve(process.argv[2] || join(root, "compiler/target/release/rxc"))
const dir = realpathSync(mkdtempSync(join(tmpdir(), "rx-class-")))
const modules = join(dir, "node_modules")
const file = join(dir, "main.rx")
const env = {...process.env, RXC:compiler}
function write(file, text) {
  mkdirSync(dirname(file), { recursive:true })
  writeFileSync(file, text)
}
function host(name) {
  const dest = join(modules,name)
  write(join(dest,"package.json"), JSON.stringify({name, type:"module", version:"1.0.0",
    exports:{ ".":{ types:"./index.d.ts", default:"./index.js" } }}))
  write(join(dest,"index.d.ts"), "export declare class Offline extends Error {}\nexport declare function read(n: number): Promise<number>\n")
  write(join(dest,"index.js"), `export class Offline extends Error {}
export async function read(n) {
  globalThis.requests = (globalThis.requests ?? 0) + 1
  throw new Offline("lost " + n)
}`)
  write(join(modules,"@rx-types",name,"index.d.rx"),
    "export error Offline\nexport pure fn read(n: number): Promise<number> rejects(Offline)\n")
}
function library(name, dep, source) {
  const dest = join(dir, "build", name)
  write(join(dest,"package.json"), JSON.stringify({name, type:"module", version:"1.0.0", files:["dist"],
    dependencies:{[dep]:"*"}, peerDependencies:{"@solidjs/web":"*"},
    exports:{".":{reactivescript:"./dist/index.d.rx",types:"./dist/index.d.ts",
      browser:"./dist/browser/index.js",node:"./dist/server/index.js",default:"./dist/browser/index.js"}}}))
  write(join(dest,"src/index.rx"),source + "\n")
  execFileSync(compiler, ["build","--lib",dest], { cwd:dir, env })
  for (const f of ["package.json","dist"]) cpSync(join(dest,f),join(modules,name,f),{recursive:true})
}
const cases = []
let browser
try {
  mkdirSync(join(modules,"@reactivescript"),{recursive:true})
  symlinkSync(join(root,"runtime"),join(modules,"@reactivescript/runtime"))
  for (const name of ["@solidjs","solid-js","seroval","seroval-plugins","tsrs"]) {
    symlinkSync(join(root,name==="tsrs"?"ref":"runtime","node_modules",name),join(modules,name))
  }
  host("host")
  host("other")
  library("native-a","host",'import { read } from "host"\nexport fn get(n: number) => read(n)')
  library("native-b","native-a",'export { get as fetchItem } from "native-a"')
  library("native-c","native-b",'export { fetchItem as get } from "native-b"')
  browser = await chromium.launch()

  async function run(name, from, catches, api = "host") {
    const source = `import { get } from "${from}"
import { Offline as Down } from "${api}"
export default component App() {
  x = await get(1) catch (e: Down) => 12
  loading fallback { <i>wait</i> } { <b>{x}</b> }
}`
    write(file,source)
    const check = spawnSync(compiler,["check","--json","--spa",file],{ cwd:dir, env, encoding:"utf8" })
    const codes = ds => [...new Set(ds.map(d=>d.code))].sort()
    const rust = codes(JSON.parse(check.stdout).diagnostics)
    const reference = codes(checkModules(loadModules(file,readDisk),true).diags)
    assert.equal(check.status, catches ? 0 : 1, name)
    assert.deepEqual(rust, catches ? [] : ["UNHANDLED_FAILURE"], name)
    assert.deepEqual(reference, rust, name)
    // An outer boundary allows the mismatched cases to run without suppressing any check.
    write(file,source.replace("{ <b>{x}</b> }","{ errored fallback(e) { <i>escaped</i> } { <b>{x}</b> } }"))
    const app = JSON.parse(execFileSync(compiler,["app","main.rx","--spa"],{ cwd:dir, env }))
    write(file+".js",app.modules[file].code)
    const script = buildSync({stdin:{resolveDir:dir, contents:`
      import main from "./main.rx.js"
      import { createApp } from "@reactivescript/runtime/web"
      const app = createApp({root:document.querySelector("div")})
      app.mount(main(app))`}, bundle:true, write:false, platform:"browser",
      define:{"process.env.NODE_ENV":'"production"'}}).outputFiles[0].text
    const page = await browser.newPage()
    const errors = []
    page.on("pageerror", e=>errors.push(e.message))
    await page.setContent("<div></div>")
    await page.addScriptTag({content:script})
    await page.waitForFunction(()=>["12","escaped"].includes(document.querySelector("div").textContent))
    const state = await page.evaluate(()=>({text:document.querySelector("div").textContent, requests:globalThis.requests}))
    assert.deepEqual(state,{text:catches?"12":"escaped", requests:1},name)
    assert.deepEqual(errors,[],name)
    await page.close()
    cases.push({name,rust,reference,...state})
  }

  await run("direct", "native-a", true)
  await run("renamed twice", "native-c", true)
  await run("same spelling in another package", "native-c", false, "other")
  const nested = join(modules,"native-a/node_modules/host")
  mkdirSync(dirname(nested),{recursive:true})
  symlinkSync(join(modules,"host"), nested)
  await run("symlink", "native-c", true)
  rmSync(nested)
  cpSync(join(modules,"host"),nested,{recursive:true})
  await run("nested copy with shared declaration", "native-c", false)
  rmSync(nested,{recursive:true})
  await run("deduplicated", "native-c", true)
  console.log(JSON.stringify({compiler:sha(compiler),cases},null,2))
} finally {
  try { await browser?.close() } finally { rmSync(dir,{recursive:true,force:true}) }
}
