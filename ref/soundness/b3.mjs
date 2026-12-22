const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]",
  "export const maybe: ((name: string) => Promise<void>) | undefined", "export const hooks: { onSave?: (name: string) => Promise<void> }", "export fn log(msg: string): void"].join("\n");
const H = (stmts, extra = "") => ({ "/app/api.d.rx": API, "/app/main.rx": `import { save, quiet, roles, maybe, hooks, log } from "./api.js"
fn same(y) => y
export default component App(props: { flags: boolean[], a: boolean, b: boolean, pick?: (name: string) => Promise<void> }) {
  source note := ""
  source on := true
  source flags := [true, false]
  source rec := { a: true, b: false }
  ${extra}
  <button onClick={() => { ${stmts}; note := "x" }}>{note}</button>
}` });
const V = (e, extra = "") => ({ "/app/api.d.rx": API, "/app/main.rx": `import { save, quiet, roles, maybe, hooks, log } from "./api.js"
fn same(y) => y
export default component App(props: { flags: boolean[], a: boolean, b: boolean }) {
  source on := true
  source flags := [true, false]
  source rec := { a: true, b: false }
  ${extra}
  <p>{${e}.reverse().join(", ")}</p>
}` });
const D = "REJECTION_DROPPED", M = "MUTATION_IN_PLACE", OK = "accepted";
export default [
  // correlation keyed by a leaf's text: different items / keys of one held value share the text
  { id: "corr: flags[0] ? (flags[1] ? quiet : save) : quiet", want: D, files: H(`(flags[0] ? (flags[1] ? quiet : save) : quiet)("a")`) },
  { id: "corr control: on ? (on ? quiet : save) : quiet", want: OK, files: H(`(on ? (on ? quiet : save) : quiet)("a")`) },
  { id: "corr: rec.a ? (rec.b ? quiet : save) : quiet", want: D, files: H(`(rec.a ? (rec.b ? quiet : save) : quiet)("a")`) },
  { id: "corr: props.flags[0] ? (props.flags[1] ? quiet : save) : quiet", want: D, files: H(`(props.flags[0] ? (props.flags[1] ? quiet : save) : quiet)("a")`) },
  { id: "corr: props.a ? (props.b ? quiet : save) : quiet", want: D, files: H(`(props.a ? (props.b ? quiet : save) : quiet)("a")`) },
  { id: "corr W-1a: flags[0] ? (flags[1] ? [x] : roles) : [y]", want: M, files: V(`(flags[0] ? (flags[1] ? ["x"] : roles) : ["y"])`) },
  { id: "corr W-1a: props.flags[0] ? (props.flags[1] ? [x] : roles) : [y]", want: M, files: V(`(props.flags[0] ? (props.flags[1] ? ["x"] : roles) : ["y"])`) },
  { id: "corr: flags[i]/flags[j] via at()", want: D, files: H(`(flags.at(0) ? (flags.at(1) ? quiet : save) : quiet)("a")`) },
  // optional callees: a callable summary is taken as truthy / non-nullish
  { id: "opt: (maybe || save)", want: D, files: H(`(maybe || save)("a")`) },
  { id: "opt: (maybe ?? save)", want: D, files: H(`(maybe ?? save)("a")`) },
  { id: "opt: (hooks.onSave || save)", want: D, files: H(`(hooks.onSave || save)("a")`) },
  { id: "opt: (hooks.onSave ?? save)", want: D, files: H(`(hooks.onSave ?? save)("a")`) },
  { id: "opt: [maybe ?? save][0]", want: D, files: H(`[maybe ?? save][0]("a")`) },
  { id: "opt: (maybe ? quiet : save)", want: D, files: H(`(maybe ? quiet : save)("a")`) },
  { id: "opt: (maybe && save)", want: D, files: H(`(maybe && save)("a")`) },
  { id: "opt control: (quiet || save) [quiet is declared, always there]", want: OK, files: H(`(quiet || save)("a")`) },
  // a local written again
  { id: "let written: let f = quiet; f := save; f(a)", want: D, files: H(`let f = quiet; f := save; f("a")`) },
  { id: "let in branch: let f = quiet; if (on) { f := save }; f(a)", want: D, files: H(`let f = quiet; if (on) { f := save }; f("a")`) },
  { id: "source holding a fn: source cb := quiet; cb := save; [cb][0](a)", want: D, files: H(`[cb][0]("a")`, `source cb := quiet\n  action set() { cb := save }`) },
  // io consumer (method on a list the core made)
  { id: "io: [log].map(f => f(x)) in view", want: "IO_IN_REACTIVE", files: V(`[log].map(f => f("x")).concat(["y"])`) },
  { id: "io: [[x]].concat([[y]]) in view (no io)", want: OK, files: V(`[["x"]].concat([["y"]])[0]`) },
  { id: "io: ({ map: log }).map(x) in view", want: "IO_IN_REACTIVE", files: V(`[({ map: log }).map("x")]`) },
  { id: "io: [log].at(0)(x) in view", want: "IO_IN_REACTIVE", files: V(`[[log].at(0)("x")]`) },
  { id: "io: [log].find(() => true)(x)", want: "IO_IN_REACTIVE", files: V(`[[log].find(() => true)("x")]`) },
  { id: "io: [1].forEach(log) in view", want: "IO_IN_REACTIVE", files: V(`[[1].forEach(log)]`) },
  { id: "io: [log].forEach(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[[log].forEach(f => f("x"))]`) },
  { id: "io: same([log]).forEach(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[same([log]).forEach(f => f("x"))]`) },
  { id: "io: [[log]].flat().forEach(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[[[log]].flat().forEach(f => f("x"))]`) },
  { id: "io: [log].concat([]).map(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[log].concat([]).map(f => f("x"))`) },
  { id: "io: [1].map.call([log], f => f(x))", want: "IO_IN_REACTIVE", files: V(`[1].map.call([log], f => f("x"))`) },
  { id: "io: [log].reduce((a, f) => f(x), 0)", want: "IO_IN_REACTIVE", files: V(`[[log].reduce((a, f) => f("x"), 0)]`) },
  { id: "io: [[log]][0].map(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[[log]][0].map(f => f("x"))`) },
  { id: "io: [log].toSorted((f, g) => f(x))", want: "IO_IN_REACTIVE", files: V(`[log, log].toSorted((f, g) => f("x"))`) },
  { id: "io: [log].flatMap(f => [f(x)])", want: "IO_IN_REACTIVE", files: V(`[log].flatMap(f => [f("x")])`) },
  { id: "io: [log].values().next().value(x)", want: "IO_IN_REACTIVE", files: V(`[[log].values().next().value("x")]`) },
  { id: "io: [log].some(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[[log].some(f => f("x"))]`) },
  { id: "io: [log].findLast(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[[log].findLast(f => f("x"))]`) },
  { id: "io: [log].with(0, log).every(f => f(x))", want: "IO_IN_REACTIVE", files: V(`[[log].with(0, log).every(f => f("x"))]`) },
];
