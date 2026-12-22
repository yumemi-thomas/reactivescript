const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]","export fn pickJs(f: (name: string) => Promise<void>): (name: string) => Promise<void>"].join("\n");
const H = (stmts, extra = "") => ({ "/app/api.d.rx": API, "/app/main.rx": `import { save, quiet, roles, pickJs } from "./api.js"
fn same(y) => y
fn first(xs) => xs[0]
fn field(o) => o.k
${extra}
export default component App() {
  source note := ""
  source on := true
  <button onClick={() => { ${stmts}; note := "x" }}>{note}</button>
}` });
const D = "REJECTION_DROPPED", OK = "accepted";
export default [
  // the final call's own arguments are replaced by unknown primitives
  { id: `[(o) => o.k][0]({ k: save })("a")`, want: D, files: H(`[(o) => o.k][0]({ k: save })("a")`) },
  { id: `[(o) => o.k("a")][0]({ k: save })`, want: D, files: H(`[(o) => o.k("a")][0]({ k: save })`) },
  { id: `[(xs) => xs[0]("a")][0]([save])`, want: D, files: H(`[(xs) => xs[0]("a")][0]([save])`) },
  { id: `({ run: (xs) => xs.at(0)("a") }).run([save])`, want: D, files: H(`({ run: (xs) => xs.at(0)("a") }).run([save])`) },
  { id: `[first][0]([save])("a")`, want: D, files: H(`[first][0]([save])("a")`) },
  { id: `[(o) => field(o)("a")][0]({ k: save })`, want: D, files: H(`[(o) => field(o)("a")][0]({ k: save })`) },
  { id: `(on ? ((o) => o.k("a")) : ((o) => o.k("a")))({ k: save })`, want: D, files: H(`(on ? ((o) => o.k("a")) : ((o) => o.k("a")))({ k: save })`) },
  { id: `[(o) => o.k("a")][0]({ k: quiet }) [valid]`, want: OK, files: H(`[(o) => o.k("a")][0]({ k: quiet })`) },
  { id: `[(xs) => xs.map(g => g("a"))][0]([save])`, want: "ASYNC_CALLBACK|"+D, files: H(`[(xs) => xs.map(g => g("a"))][0]([save])`) },
  { id: `[(n) => n ? save("a") : quiet("a")][0](1)`, want: D, files: H(`[(n) => n ? save("a") : quiet("a")][0](1)`) },
  { id: `[(n) => [quiet, save][n]("a")][0](1)`, want: D, files: H(`[(n) => [quiet, save][n]("a")][0](1)`) },
  { id: `[(s) => ({ a: quiet, b: save })[s]("a")][0]("b")`, want: D, files: H(`[(s) => ({ a: quiet, b: save })[s]("a")][0]("b")`) },
  { id: `[(f) => f][0](save)("a") [control]`, want: D, files: H(`[(f) => f][0](save)("a")`) },
  { id: `pickJs(save)("a") [undeclared answer: no claim]`, want: OK, files: H(`pickJs(save)("a")`) },
];
