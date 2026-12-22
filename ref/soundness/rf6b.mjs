const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]"].join("\n");
const helpers = `fn same(y) => y\nfn copy(y) => [...y]\nfn rec(y) => ({ ...y })\nfn rev(y) => y.reverse()`;
const js = `const same = y => y, copy = y => [...y], rec = y => ({ ...y }), rev = y => y.reverse();`;
const prog = (stmts) => `import { save, quiet } from "./api.js"
${helpers}
export default component App() {
  source note := ""
  source on := true
  <button onClick={() => { ${stmts}; note := "x" }}>{note}</button>
}`;
const want = (stmts) => { let hit = false; for (const on of [true, false]) { try { const T = {}; const parts = stmts.split(";").map(s => s.trim()).filter(Boolean); const last = parts.pop(); const f = new Function("on", `const save = () => TOK, quiet = () => ({});\n${js}\n${parts.join(";\n")};\nreturn ${last};`.replace("TOK", "this")); if (f.call(T, on) === T) hit = true; } catch (e) { return "JSERR " + e.message; } } return hit ? "REJECTION_DROPPED" : "accepted"; };
const X = [
  // in-place changes of a container the program itself made
  `[quiet, save].reverse()[0]("a")`,
  `[quiet, save].reverse()[1]("a")`,
  `[quiet, save].reverse().at(0)("a")`,
  `[save, quiet].reverse().at(-1)("a")`,
  `[quiet, quiet, save].reverse()[0]("a")`,
  `[save, quiet].copyWithin(1, 0)[1]("a")`,
  `[quiet, save].copyWithin(0, 1)[0]("a")`,
  `[quiet].fill(save)[0]("a")`,
  `[quiet, save].toReversed().reverse()[1]("a")`,
  `rev([quiet, save])[0]("a")`,
  `[quiet, save].reverse().slice()[0]("a")`,
  `[...[quiet, save].reverse()][0]("a")`,
  `[quiet, save].reverse().map(y => y)[0]("a")`,
  `[quiet, save].reverse().find(() => true)("a")`,
  `let xs = [quiet, save]; xs.reverse(); xs[0]("a")`,
  `let xs = [quiet]; xs.push(save); xs[1]("a")`,
  `let xs = [quiet]; xs.unshift(save); xs[0]("a")`,
  `let xs = [quiet]; xs.push(save); xs.at(-1)("a")`,
  `let xs = [quiet, quiet]; xs.fill(save); xs[0]("a")`,
  `let xs = [quiet, quiet]; xs.splice(0, 1, save); xs[0]("a")`,
  `let xs = [save, quiet]; xs.shift(); xs[0]("a")`,
  `let xs = [quiet, save]; xs.shift(); xs[0]("a")`,
  `let xs = [quiet, save]; xs.pop(); xs.at(-1)("a")`,
  `let xs = [save, quiet]; xs.pop(); xs.at(-1)("a")`,
  `let xs = [quiet, save]; xs.sort(() => -1); xs[0]("a")`,
  `[quiet, save].sort(() => 1)[0]("a")`,
  `[save, quiet].sort(() => -1)[1]("a")`,
  `let o = { k: quiet }; let xs = [o.k]; xs.push(save); xs[1]("a")`,
  // promise values flowing (not callees)
  `same(save("a"))`,
  `[same][0](save("a"))`,
  `[(p) => p][0](save("a"))`,
  `[save("a")][0]`,
  `({ k: save("a") }).k`,
  `(on ? save("a") : quiet("a"))`,
  `[save("a")].at(0)`,
  `[save][0]("a") && 1`,
  `(1, save)("a")`,
  // this-dependence
  `({ k: save, run() { return this.k("a") } }).run()`,
  // nested adapters
  `save.call.call(save, null, "a")`,
  `save.bind.call(save, null)("a")`,
  `save.call.bind(save)(null, "a")`,
  `[save].map.call([save], y => y)[0]("a")`,
  `[].concat.call([quiet], [save])[1]("a")`,
  `[].slice.call([save])[0]("a")`,
  `[quiet].at.call([save], 0)("a")`,
  `[quiet].at.bind([save])(0)("a")`,
  `[quiet].at.apply([save], [0])("a")`,
  `[quiet].valueOf.call([save])[0]("a")`,
  `({}).valueOf.call([save])[0]("a")`,
  `({}).valueOf.call(save)("a")`,
  `quiet.call.call(save, null, "a")`,
  `quiet.bind.call(save, null)("a")`,
  `quiet.apply.call(save, null, ["a"])`,
  `({ call: quiet }).call.call(save, "a")`,
];
export default X.map(x => ({ id: x, want: want(x), files: { "/app/api.d.rx": API, "/app/main.rx": prog(x) } }));
