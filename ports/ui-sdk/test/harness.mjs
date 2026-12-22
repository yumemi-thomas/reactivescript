import assert from "node:assert/strict"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { transform } from "@solidjs/compiler"
import { createApp, generateHydrationScript } from "@reactivescript/runtime"
import { build } from "esbuild"
import { app } from "../../../compiler/index.js"

const output = resolve(".work/build")
mkdirSync(output, { recursive: true })

async function bundle(which, target, contents) {
  const server = target === "ssr"
  const platform = server ? "node" : "browser"
  const result = await build({
    stdin: { contents, resolveDir: process.cwd() },
    alias: { "#parts": resolve("test", which + ".js") },
    bundle: true,
    tsconfigRaw: {},
    write: false,
    metafile: true,
    format: server ? "esm" : "iife",
    platform,
    conditions: [platform, "solid", "development"],
    external: server ? ["solid-js", "@solidjs/*", "node:*"] : [],
    plugins: [{
      name: "solid",
      setup(b) {
        b.onLoad({ filter: /\.[jt]sx$/ }, ({ path }) => ({
          contents: transform(readFileSync(path, "utf8"), {
            filename: path, generate: target, hydratable: true, dev: true, moduleName: "@solidjs/web",
          }).code,
          loader: "ts",
        }))
      },
    }],
  })
  const inputs = Object.keys(result.metafile.inputs)
  assert.equal(inputs.some(path => path.includes("@ui-sdk/solid/")), which === "reference")
  const code = result.outputFiles[0].text
  if (!server) return code
  const file = resolve(output, which + ".mjs")
  writeFileSync(file, code)
  return import(pathToFileURL(file))
}

const observe = `
  import { OBSERVE, flush } from "solid-js"
  const api = window.api = { log: [], diagnostics: [], flush }
  OBSERVE?.diagnostics.subscribe(e => api.diagnostics.push(e.code))
  const root = document.querySelector("main")
  const original = Array.from(root.querySelectorAll("*"))
`

export async function fixture(which) {
  const { html } = await bundle(which, "ssr", `
    import { renderToString } from "@solidjs/web"
    import * as examples from "./test/fixture.tsx"
    export const html = name => renderToString(() => examples[name]({ log: [] }))
  `)
  const client = await bundle(which, "dom", observe + `
    import { render, hydrate } from "@solidjs/web"
    import * as examples from "./test/fixture.tsx"
    const mount = root.hasChildNodes() ? hydrate : render
    api.dispose = mount(() => examples[root.id](api), root)
    flush()
    api.reused = original.every(node => node.isConnected)
  `)
  return { client, html }
}

export async function native() {
  const entry = resolve("test/app.rx")
  for (const target of ["ssr", "dom"]) {
    const result = JSON.parse(app(entry, target))
    assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result.error))
    writeFileSync(resolve(output, target + ".mjs"), result.modules[entry].code)
  }
  const { default: main } = await import(pathToFileURL(resolve(output, "ssr.mjs")))
  const html = () => new Promise(resolve => {
    const rt = createApp({ request: new Request("http://localhost/") })
    let body = ""
    rt.stream(main(rt), { write(chunk) { body += chunk }, end() { resolve(body) } })
  })
  const client = await bundle("port", "dom", observe + `
    import main from "./.work/build/dom.mjs"
    import { createApp } from "@reactivescript/runtime"
    const rt = createApp({ root })
    api.dispose = rt.mount(main(rt), root.hasChildNodes())
    api.reused = original.every(node => node.isConnected)
  `)
  return { html, client }
}

export const settle = page => page.evaluate(() => new Promise(resolve => {
  api.flush()
  requestAnimationFrame(() => { api.flush(); resolve() })
}))

// Compare actual DOM, including associations and tab stops. Hydration markers and
// generated id prefixes are private to each renderer.
export function snapshot(page, selector = "main") {
  return page.locator(selector).evaluate(root => {
    const ids = new Map()
    const normalize = value => value.replace(/ui-sdk-(?:cl-)?\w+(?:-(?:description|group|slide)-(?:cl-)?\w+)?/g, id => {
      if (!ids.has(id)) ids.set(id, "ui-sdk-" + ids.size)
      return ids.get(id)
    })
    const node = el => el.nodeType === 3 ? el.textContent : [
      el.tagName,
      Object.fromEntries([...el.attributes].filter(a => a.name !== "_hk").map(a => [a.name, normalize(a.value)])),
      [...el.childNodes].filter(child => child.nodeType === 1 || child.nodeType === 3).map(node),
    ]
    return node(root)
  })
}

export async function run(browser, bundle, name, hydrate, exercise) {
  const page = await browser.newPage()
  const problems = []
  page.setDefaultTimeout(3500)
  page.on("pageerror", err => problems.push(err.stack ?? err.message))
  page.on("console", msg => {
    if (["error", "warning"].includes(msg.type())) problems.push(msg.text())
  })
  try {
    const markup = hydrate ? await bundle.html(name) : ""
    const head = hydrate ? generateHydrationScript() : ""
    await page.setContent(`<!doctype html><head>${head}</head><body><main id="${name}">${markup}</main><aside id="portal-root"></aside></body>`)
    const server = await snapshot(page)
    await page.addScriptTag({ content: bundle.client })
    await settle(page)
    assert.deepEqual(problems, [])
    assert.equal(await page.evaluate(() => api.reused), true, "hydration replaced existing nodes")
    // A scroll area measures its corner from a ResizeObserver, a frame after it mounts. Whether one frame is enough differs
    // from run to run, upstream's included (2026-12-16: both values in 100 mounts of each), so this one waits for it.
    if (name === "scrolling") for (let last; last !== (last = JSON.stringify(await snapshot(page)));) await settle(page)
    const mounted = await snapshot(page)
    const trace = await exercise(page)
    const final = await snapshot(page)
    const log = await page.evaluate(() => api.log)
    await page.evaluate(() => api.dispose())
    await settle(page)
    assert.equal(await page.locator("main > *").count(), 0)
    assert.equal(await page.locator("#portal-root > *").count(), 0)
    if (name === "portal") assert.equal((await page.evaluate(() => api.pending)).reason, "unmount")
    assert.deepEqual(await page.evaluate(() => [...new Set(api.diagnostics)]), [])
    assert.deepEqual(problems, [])
    return { server, mounted, final, log, trace }
  } catch (error) {
    if (problems.length) console.error(problems.slice(0, 3))
    throw error
  } finally {
    await page.close()
  }
}

