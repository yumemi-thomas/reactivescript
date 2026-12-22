import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { build } from "esbuild"
import { withProgram } from "../../../ref/type-program.mjs"
import { createApp } from "@reactivescript/runtime"
import { untrack } from "solid-js"

const reference = createRequire(import.meta.url).resolve("@ui-sdk/solid/package.json")
const readManifest = path => JSON.parse(readFileSync(path, "utf8")).exports
const original = readManifest(reference)
const candidate = readManifest("package.json")
const subpaths = manifest => Object.keys(manifest)
  .filter(path => path !== "." && path !== "./package.json").map(path => path.slice(2)).sort()
const published = subpaths(original)
const forwarded = new Set(["agent", "color", "date", "gesture", "history", "image", "number", "observe", "text-match"])

export function modules() {
  return new Map(subpaths(candidate).map(name => [name, "@ui-sdk/solid/" + name]))
}

function exportsOf(program, checker) {
  return (file, factoryMembers) => {
    const source = program.getSourceFile(file)
    const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source))
    const names = exports.map(x => x.name).sort()
    if (!factoryMembers) return names
    // RX's named projection mirrors upstream. Its JS default is a module factory.
    const factory = exports.find(x => x.name === "default")
    assert.ok(factory, file + " must declare its default factory")
    const calls = checker.getTypeOfSymbolAtLocation(factory, source).getCallSignatures()
    assert.equal(calls.length, 1, file + " factory signature")
    const members = calls[0].getReturnType().getProperties().map(x => x.name).sort()
    assert.deepEqual(members, factoryMembers, file + " factory members")
    return names.filter(name => name !== "default")
  }
}

function valuesOf(path) {
  const signature = readFileSync(candidate[path].reactivescript, "utf8")
  return [...signature.matchAll(/^export (?!type )(?:(?:pure )?fn |component )?(\w+)/gm)].map(m => m[1]).sort()
}

export async function checkSurface() {
  const entries = modules()
  assert.deepEqual([...entries.keys()], published, "published UI SDK subpaths")
  const delegates = [...entries.keys()].filter(name => forwarded.has(name))
  console.log(`UI SDK ${entries.size}/${published.length} subpaths, ${entries.size - delegates.length} RX implementations and ${delegates.length} Core forwards`)
  console.log("Core forwards", delegates.join(", "))
  const { metafile } = await build({
    entryPoints: { root: "@ui-sdk/solid", ...Object.fromEntries(entries) },
    outdir: ".work/surface",
    bundle: true,
    tsconfigRaw: {},
    format: "esm",
    write: false,
    metafile: true,
    conditions: ["solid", "browser"],
    external: ["solid-js", "@solidjs/*", "@ui-sdk/core", "@ui-sdk/core/*"],
  })
  const expected = name => metafile.outputs[".work/surface/" + name + ".js"].exports.sort()
  const upstream = path => resolve(dirname(reference), original[path].types)
  const port = path => resolve(candidate[path].types)
  const paths = [".", ...[...entries.keys()].map(name => "./" + name)]
  const declared = new Map()
  withProgram([...paths.map(upstream), ...paths.map(port)], { target: "esnext" }, (program, checker) => {
    const read = exportsOf(program, checker)
    for (const path of paths) {
      declared.set(upstream(path), read(upstream(path)))
      declared.set(port(path), read(port(path), expected(path === "." ? "root" : path.slice(2))))
    }
  })
  const app = createApp({ root: null, request: new Request("http://localhost/") })
  for (const [name] of entries) {
    const path = "./" + name
    assert.deepEqual(valuesOf(path), expected(name), name + " value declarations")
    const all = declared.get(upstream(path))
    assert.deepEqual(declared.get(port(path)), all, name + " TypeScript exports")
    if (forwarded.has(name)) {
      const { default: factory } = await import("@rx-ports/ui-sdk/" + name)
      const actual = app.module(factory, factory)
      const core = await import("@ui-sdk/core/" + name)
      for (const id of expected(name)) assert.equal(untrack(actual[id]), core[id], name + "." + id)
    }
  }
  const values = valuesOf(".")
  assert.deepEqual(values, expected("root"), "root values")
  const all = declared.get(port("."))
  assert.deepEqual(all, declared.get(upstream(".")), "root TypeScript exports")
  console.log(`✓ ${values.length} values and ${all.length - values.length} types at the root match the published exports`)
}
