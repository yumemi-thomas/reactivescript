const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]"].join("\n");
const helpers = `fn same(y) => y\nfn copy(y) => [...y]\nfn rec(y) => ({ ...y })\nfn callIt(g) => g("a")\nfn pickFn(g, h) => g`;
const js = `const same = y => y, copy = y => [...y], rec = y => ({ ...y }), callIt = g => g("a"), pickFn = (g, h) => g;`;
const prog = (stmts) => `import { save, quiet } from "./api.js"
${helpers}
export default component App() {
  source note := ""
  source on := true
  <button onClick={() => { ${stmts}; note := "x" }}>{note}</button>
}`;
// expected: does the LAST expression statement's value === save's promise under some `on`
const want = (stmts) => { let hit = false; for (const on of [true, false]) { try { const T = {}; const parts = stmts.split(";").map(s => s.trim()).filter(Boolean); const last = parts.pop(); const f = new Function("on", `const save = () => TOK, quiet = () => ({});\n${js}\n${parts.map(p=>p.replace(/^let /,"let ")).join(";\n")};\nreturn ${last};`.replace("TOK", "this")); if (f.call(T, on) === T) hit = true; } catch (e) { return "JSERR " + e.message; } } return hit ? "REJECTION_DROPPED" : "accepted"; };
const X = [
  // controls
  `save("a")`, `quiet("a")`, `same(save)("a")`, `[save][0]("a")`,
  // A: the answer depends on the final call's own arguments (the core calls the callee with unknown *primitives*)
  `[(g) => g("a")][0](save)`,
  `({ run: (g) => g("a") }).run(save)`,
  `({ run: (g) => g("a") }).run(quiet)`,
  `((g) => g("a"))(save)`,
  `callIt(save)`,
  `[callIt][0](save)`,
  `({ k: callIt }).k(save)`,
  `(on ? callIt : callIt)(save)`,
  `(null ?? callIt)(save)`,
  `[(g, h) => h("a")][0](quiet, save)`,
  `[pickFn][0](save, quiet)("a")`,
  `[(g) => g][0](save)("a")`,
  `({ id: (g) => g }).id(save)("a")`,
  `[(...gs) => gs[0]("a")][0](save)`,
  `[(g) => g.call(null, "a")][0](save)`,
  `[(g) => [g][0]("a")][0](save)`,
  `[same][0](save)("a")`,
  // B: receiver `this`
  // C: mutation in place of a local container
  `[quiet].fill(save)[0]("a")`,
  `[quiet, quiet].fill(save, 1)[1]("a")`,
  `[quiet].concat(save)[1]("a")`,
  `[[save]].flat()[0]("a")`,
  `[save].flatMap(x => [x])[0]("a")`,
  `[quiet].reduce((a, x) => save)("a")`,
  `[quiet, quiet].reduce((a, x) => save)("a")`,
  `[quiet].reduce((a, x) => save, quiet)("a")`,
  `[save].reduce((a, x) => x, quiet)("a")`,
  `[save].toSorted()[0]("a")`,
  `[save, quiet].toSpliced(1, 1)[0]("a")`,
  `[quiet, quiet].toSpliced(0, 1, save)[0]("a")`,
  `[save].values().next().value("a")`,
  `[quiet].with(0, save).at(0)("a")`,
  `[quiet, save].findLast(() => true)("a")`,
  `[[quiet, save]].map(([a, b]) => b)[0]("a")`,
  `[save].pop()("a")`,
  `[save].shift()("a")`,
  `[quiet, save].splice(1)[0]("a")`,
  `[quiet, save].reverse()[0]("a")`,
  `[quiet, save].sort()[1]("a")`,
  `[save].length`,
  `({ k: save })["k"]("a")`,
  `({ ["k"]: save }).k("a")`,
  `({ [on ? "k" : "j"]: save }).k("a")`,
  `[save][on ? 0 : 0]("a")`,
  `[quiet, save][on ? 0 : 1]("a")`,
  `[quiet, save][1 - 0]("a")`,
  `[quiet, save][+1]("a")`,
  `[quiet, save]["1"]("a")`,
  `[save][-0]("a")`,
  `[save]["0"]("a")`,
  `[quiet, save].at(1.5)("a")`,
  `[save, quiet].at(-0)("a")`,
  `[save].at()("a")`,
  `[quiet, save].slice(-1)[0]("a")`,
  `[quiet, save].slice(1.9)[0]("a")`,
  `[quiet, save].slice("1")[0]("a")`,
  `[quiet, save].slice(undefined)[1]("a")`,
  `[save, quiet].slice(null, 1)[0]("a")`,
  `[save, quiet].slice(0, undefined)[0]("a")`,
  `[quiet, save].at("1")("a")`,
  `[save, quiet].at(null)("a")`,
  `[quiet, save].with("0", save)[0]("a")`,
];
export default X.map(x => ({ id: x, want: want(x), files: { "/app/api.d.rx": API, "/app/main.rx": prog(x) } }));
