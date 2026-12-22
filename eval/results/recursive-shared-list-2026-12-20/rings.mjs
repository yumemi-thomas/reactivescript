// Compare the full conform result and independently check each diagnostic.
// Run from the checkout root with the old and new rxc executables.
import assert from "node:assert/strict"
import { before, after, compare } from "../app-work-2026-12-19/boundaries/equivalence.mjs"
import { sha } from "../app-work-2026-12-19/boundaries/projects.mjs"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"

const limits = [], mutations = []
function add(group, file, source, expected) {
  group.push({ file, files: { "main.rx": source }, expected })
}
const handler = call => `export default component App() {
 source result := 0
 <button onClick={() => { result := ${call} }}>{result}</button>
}`
for (const n of [3, 9, 10, 11]) {
  const ds = Array.from({ length: n }, (_, i) =>
    `fn f${i}(n: number): number => n <= 0 ? 1 : f${(i+1)%n}(n - 1)`)
  for (const [kind, tail] of [handler("f0(7)"),
    "fn last(n: number) => f0(n)\nexport default component App() { <b>{f0(7)}</b> }"].entries()) {
    for (const [i, order] of [[...ds, tail], [tail, ...ds], [...ds.toReversed(), tail],
      [ds[0], tail, ...ds.slice(1).reverse()]].entries()) {
      add(limits, [n, kind, i], order.join("\n") + "\n", n >= 10 ? ["ANALYSIS_TOO_DEEP"] : [])
    }
  }
}

// Distinct actuals at duplicate edges, a second cycle sharing a vertex,
// two interchangeable seed sites, and changing which argument is shared.
for (const split of [false, true]) for (const cross of [false, true]) {
  for (const start of [0, 1, 2]) for (const seed of [0, 2]) {
    const args = ["rows, [...rows]", "[...rows], rows", "[...rows], [...rows]"]
    const ds = Array.from({ length: 3 }, (_, i) => {
      const target = (i + 1) % 3
      const other = cross && i === 1 ? 0 : target
      return `fn f${i}(n: number, a: Q, b: Q): number => n <= 0 ? ${i === seed ? "a.push(1)" : "0"} : f${target}(n - 1, a, b) + f${other}(n - 1, ${split ? "b, a" : "a, b"})`
    })
    for (const [which, actual] of args.entries()) {
      const app = handler(`f${start}(4, ${actual})`).replace(" source result", " source rows := [1, 2]\n source result")
      const want = which === 0 || (split && which === 1) ? ["MUTATION_IN_PLACE"] : []
      for (const [i, order] of [[...ds, app], [app, ...ds.toReversed()], [ds[1], app, ds[2], ds[0]]].entries()) {
        add(mutations, [split, cross, start, seed, which, i],
          ["type Q = { push: (x: number) => number }", ...order, ""].join("\n"), want)
      }
    }
  }
}
function audit(rows) {
  return compare(rows, 12, ({ files }) => ({ files, entry: "main.rx" }), ({ files, file, expected }, actual) => {
    const ref = checkModules(loadModules("main.rx", f => files[f]), false)
    const ds = r => r.diags.map(({ code, line, msg }) => [code, line, msg])
    assert.deepEqual(ds(actual), ds(ref), JSON.stringify(file))
    assert.deepEqual(actual.diags.map(d => d.code), expected, JSON.stringify(file))
  })
}
console.log(JSON.stringify({ before: sha(before), after: sha(after), limits: audit(limits), mutations: audit(mutations) }, null, 2))
