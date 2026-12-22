// Compare the complete conform output of two compilers at the CP-9 boundary
// and for the same higher-order function called in different contexts.
import { after, before, compare } from "./equivalence.mjs"
import { sha } from "./projects.mjs"

const programs = []
for (const [kind, height] of Object.entries({ fn: 3, exported: 3, direct: 2, equation: 2, alias: 1, callback: 2, record: 3, closure: 3 })) {
  const depth = Math.floor(256 / height)
  for (const reverse of [false, true]) {
    for (let n = depth - 2; n <= depth + 2; n++) {
      const chain = Array.from({ length: n + 1 }, (_, i) => {
        const previous = i - 1
        switch (kind) {
          case "equation": return `e${i} = ${i ? `e${previous} + 1` : "1"}`
          case "alias": return `e${i} = ${i ? `e${previous}` : "1"}`
          case "callback": return `fn f${i}(cb: () => number): number => ${i ? `f${previous}(cb)` : "cb()"}`
          case "record": return `r${i} = { a: ${i ? `r${previous}.a` : "1"} }`
          case "closure": return `a${i} = () => ${i ? `a${previous}()` : "1"}`
          default: {
            const body = i ? `f${previous}()${kind === "direct" ? "" : " + 1"}` : "1"
            return `${kind === "exported" ? "export " : ""}fn f${i}(): number => ${body}`
          }
        }
      })
      if (reverse) chain.reverse()
      const target = { equation: `e${n}`, alias: `e${n}`, record: `r${n}.a`, closure: `a${n}()`,
        callback: `f${n}(() => 1)` }[kind] ?? `f${n}()`
      const uses = {
        value: `x = ${target}`,
        unused: "x = 1",
        view: "x = 1\n//view",
        argument: `fn id(v: number): number => v\nx = id(${target})`,
        array: `x = [${target}][0]`,
        result: `export fn top(): number => ${target}\nx = 1`,
        action: `source s := 0\naction go() { s := ${target} }\nx = s`,
        handler: "x = 1\n//hand"
      }
      for (const [use, body] of Object.entries(uses)) {
        const view = use === "view" ? `<p>{${target}}</p>` : use === "handler"
          ? `<button onClick={() => { ${target} }}>{x}</button>` : "<p>{x}</p>"
        const source = `${chain.join("\n")}\n${body}\nexport default component App() { ${view} }\n`
        programs.push({ file: [kind, use, n, reverse], files: { "main.rx": source } })
      }
    }
  }
}

const sdk = {
  "api.d.rx": `export fn save(x: number): Promise<number> rejects(Bad)
export fn load(): Promise<number>
export fn host(cb: () => void): void
`,
  "api.js": "export const save=async x=>x, load=async()=>1, host=cb=>cb()\n"
}
const cb = "cb: () => Promise<number>"
const callees = {
  direct: "cb()", sync: "[cb()]", both: "f ? cb() : [cb()][0]",
  awaited: "await cb()", caught: "await cb() catch => 0",
  inner: "inner(cb)", mixed: "inner(cb, true)", adapter: "inner.call(null, cb)",
  map: "[1,2].map(i => cb())", alias: "{ let k = cb; k() }"
}
const callers = [
  "x = outer(() => save(1))",
  "x = await outer(() => save(1)) -> 0",
  "x = await outer(() => save(1)) catch Bad => 0",
  "x = outer(() => load())",
  "action go() { await outer(() => save(1)) }\nx = 1",
  "action go() { outer(() => save(1)) }\nx = 1",
  "action go() { try { await outer(() => save(1)) } catch (e) {} }\nx = 1",
  "action go() { host(() => { outer(() => save(1)) }) }\nx = 1",
  `export fn top(${cb}) => outer(cb)\nx = 1`,
  `export fn top(${cb}) => await outer(cb) catch Bad => 2\nx = 1`
]
const contexts = []
for (const [kind, body] of Object.entries(callees)) {
  const start = kind === "mixed" ? `fn inner(${cb}, f: boolean) => f ? cb() : [cb()][0]\n`
    : body.startsWith("inner") ? `fn inner(${cb}) => cb()\n` : ""
  const inner = `${start}fn run(${cb}${kind === "both" ? ", f: boolean" : ""}) => ${body}`
  const call = kind === "both" ? "run(cb, true)" : "run(cb)"
  const outer = `fn outer(${cb})`
  const uses = [
    `${outer} => ${call}`, `${outer} => [${call}]`, `${outer} => await ${call}`,
    `${outer} => await ${call} catch => 0`, `${outer} => await ${call} catch Bad => 0`,
    `${outer} => ${call} ? 1 : 2`, `fn outer(${cb}, f: boolean) => f ? ${call} : await ${call}`,
    `${outer} => [${call}, await ${call}]`, `fn id(x: any) => x\n${outer} => id(${call})`,
    `${outer} {\n  r = ${call}\n  w = await ${call} catch Bad => 0\n  [r, w]\n}`
  ]
  for (const [position, use] of uses.entries()) {
    for (const [i, caller] of callers.entries()) {
      const source = `import { save, load, host } from "./api"
error Bad
${inner}
${use}
${caller}
export default component App() { <p>{x}</p> }
`
      contexts.push({ file: [kind, position, i], files: { "main.rx": source, ...sdk } })
    }
  }
}
const prepare = ({ files }) => ({ entry: "main.rx", files })
console.log(JSON.stringify({
  before: sha(before), after: sha(after),
  contexts: compare(contexts, 64, prepare),
  depth: compare(programs, 6, prepare)
}, null, 2))
