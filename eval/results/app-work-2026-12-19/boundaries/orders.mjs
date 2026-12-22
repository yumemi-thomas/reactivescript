// Retention, writes and mutation facts flow through aliases in different
// declaration orders. Every unsafe case has a companion with fresh data,
// an immediate consumer or a write to an independent source.
import assert from "node:assert/strict"
import { checkModules } from "../../../../ref/src/check.ts"
import { loadModules } from "../../../../ref/src/modules.ts"
import { before, after, compare } from "./equivalence.mjs"
import { sha } from "./projects.mjs"

function* orders(ds) {
  if (!ds.length) { yield []; return }
  for (const [i, d] of ds.entries()) {
    for (const rest of orders(ds.filter((_, j) => i !== j))) yield [d, ...rest]
  }
}
function place(mod, app) {
  const have = { "base.rx": mod }
  const chain = { ...have, "a.rx": 'export { forward as pass } from "./base.rx"\n',
    "b.rx": 'export { pass as through } from "./a.rx"\n' }
  return {
    local: { "main.rx": mod + app },
    direct: { ...have, "main.rx": 'import { forward } from "./base.rx"\n' + app },
    barrels: { ...chain, "main.rx": 'import { through as forward } from "./b.rx"\n' + app },
  }
}
const sets = {
  write: {
    code: "EFFECT_WRITES_OWN_SOURCE",
    params: "f", call: "f()",
    app: (good, call) => `export default component App() {
  source value := 1
  source other := 0
  action bump() { ${good ? "other" : "value"} := 1 }
  effect (value) { ${call("bump")} }
  <p>{value + other}</p>
}
`
  },
  mutate: {
    code: "MUTATION_IN_PLACE",
    signature: "x: { tags: { push: (n: number) => number } }",
    params: "x", call: "x.tags.push(1)",
    app: (good, call) => `export default component App() {
  source rows := [1, 2]
  <button onClick={() => { ${call(good ? "{ tags: [...rows] }" : "{ tags: rows }")} }}>{rows.length}</button>
}
`
  },
  retain: {
    code: "REGION_ESCAPE",
    params: "read, send", call: "send(read)",
    app: (good, call) => `export default component App() {
  source open := true
  source answer := 0
  source handlers: (() => number)[] := []
  action register(read: () => number) { handlers := [...handlers, read] }
  action run(read: () => number) { answer := read() }
  <div>{if open {
    source n := 7
    <button onClick={() => { ${call("() => n, " + (good ? "run" : "register"))} }}>send</button>
  }}</div>
}
`
  },
}
function* programs(kind, spec, good) {
  const { params, signature = params, call, app } = spec
  for (const action of [true, false]) {
    const definition = (name, expr) => action
      ? `action ${name}(${signature}) { ${expr} }`
      : `fn ${name}(${signature}) => ${expr}`
    for (const via of ["alias", "([alias][0])", "({ next: alias }).next"]) {
      const ds = [definition("route", call), "alias = route",
        definition("hop", `${via}(${params})`), "export forward = hop"]
      let order = 0
      for (const decls of orders(ds)) {
        const mod = decls.join("\n") + "\n"
        for (const [layout, files] of Object.entries(place(mod, app(good, args => `forward(${args})`)))) {
          yield { file: [kind, good, action, via, order, layout], files }
        }
        order++
      }
    }
  }
}
const report = { before: sha(before), after: sha(after) }
for (const [kind, spec] of Object.entries(sets)) {
  for (const safe of [true, false]) {
    const rows = [...programs(kind, spec, safe)]
    const key = kind + (safe ? "Safe" : "Unsafe")
    const expect = safe ? [] : [spec.code]
    const codes = result => result.diags.map(d => d.code)
    const verify = ({ file, files }, actual) => {
      const reference = checkModules(loadModules("main.rx", path => files[path]), false)
      assert.deepEqual(codes(reference), expect, file.join(" "))
      assert.deepEqual(codes(actual), expect, file.join(" "))
    }
    report[key] = compare(rows, 32, ({ files }) => ({ entry: "main.rx", files }), verify)
  }
}
console.log(JSON.stringify(report, null, 2))
