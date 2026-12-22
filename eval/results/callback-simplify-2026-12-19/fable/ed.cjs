// Editor cache: after each edit of a dependency, the incremental answer must equal a fresh one.
const fs = require("node:fs"), path = require("node:path");
const ls = "/Users/thomas/dev/reactivescript/tooling/rx-language-server/src/";
const { analyze, wasmPath } = require(ls + "rxc");
console.log("wasm:", wasmPath(), fs.statSync(wasmPath()).mtime.toISOString());
const dir = path.join(__dirname, "edws"); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const write = (f, t) => fs.writeFileSync(path.join(dir, f), t);
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport source other := 0\nexport action poke() { other := other + 1 }\nexport action invoke(f: any) { f() }\nexport action ignore(f: any) { }\nexport action call(o: any) { o() }\n";
let bad = 0;
function scenario(id, files, mainName, steps) {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  for (const [f, t] of Object.entries(files)) write(f, t);
  const main = path.join(dir, mainName), source = files[mainName];
  const run = () => { const a = analyze(main, source, undefined, {}), b = analyze(main, source, undefined, {}, false);
    const c = x => [...new Set(x.diagnostics.map(d => d.code))].sort().join("+") || "ok"; return [c(a), c(b), (a.stats?.checked ?? []).map(f => path.basename(f)).join(",")]; };
  let [i, f] = run(); const line = [`start inc ${i} fresh ${f}`];
  let ok = i === f;
  for (const [what, file, text, want] of steps) { write(file, text); const [i, f, ch] = run(); const good = i === f && (!want || f === want); ok &&= good; line.push(`${what}: inc ${i} fresh ${f}${want ? " want " + want : ""} [rechecked ${ch}]${good ? "" : "  <-- MISMATCH"}`); }
  if (!ok) bad++;
  console.log((ok ? "ok   " : "BAD  ") + id + "\n     " + line.join("\n     "));
}
const W = "EFFECT_WRITES_OWN_SOURCE";
const typed = (from) => `import { count, bump, call } from "./lib.rx"\nimport type { H } from "${from}"\nsource f := () => 0\nexport action install(h: H) { f := () => h }\nexport default component App() {\n  effect (count, f) { if ($0 < 4) { call($1) } }\n  <p>{count}</p>\n}\n`;
scenario("E1 a type import turns into a function type", { "lib.rx": leaf, "types.rx": "export type H = { id: string }\n", "main.rx": typed("./types.rx") }, "main.rx",
  [["H := () => void", "types.rx", "export type H = () => void\n", W], ["H := data again", "types.rx", "export type H = { id: string; n: number }\n", "ok"], ["H := record with a method", "types.rx", "export type H = { id: string; k(): void }\n", W]]);
scenario("E2 through a type-only barrel", { "lib.rx": leaf, "types.rx": "export type H = { id: string }\n", "tb.rx": 'export type { H } from "./types.rx"\n', "main.rx": typed("./tb.rx") }, "main.rx",
  [["H := () => void", "types.rx", "export type H = () => void\n", W], ["H := data", "types.rx", "export type H = { id: string }\n", "ok"]]);
scenario("E3 through an alias in a middle module", { "lib.rx": leaf, "types.rx": "export type G = { id: string }\n", "mid.rx": 'import type { G } from "./types.rx"\nexport type H = { g: G | null }\n', "main.rx": typed("./mid.rx").replace("call($1)", "call($1.g)") }, "main.rx",
  [["G := () => void", "types.rx", "export type G = () => void\n", W], ["G := data", "types.rx", "export type G = string\n", "ok"]]);
scenario("E4 a type cycle between two modules", { "lib.rx": leaf, "a.rx": 'import type { B } from "./b.rx"\nexport type H = { b: B | null; id: string }\n', "b.rx": 'import type { H } from "./a.rx"\nexport type B = { a: H | null; n: number }\n', "main.rx": typed("./a.rx").replace("call($1)", "call($1.b.k)") }, "main.rx",
  [["B gains a function field", "b.rx", 'import type { H } from "./a.rx"\nexport type B = { a: H | null; k: () => void }\n', W], ["B back to data", "b.rx", 'import type { H } from "./a.rx"\nexport type B = { a: H | null; n: number }\n', null]]);
scenario("E5 the type is used by a middle module's action; main imports the action", { "lib.rx": leaf, "types.rx": "export type H = { id: string }\n",
  "mid.rx": 'import type { H } from "./types.rx"\nexport source f: H | null := null\nexport action install(h: H) { f := () => h }\n',
  "main.rx": 'import { count, call } from "./lib.rx"\nimport { f } from "./mid.rx"\nexport default component App() {\n  effect (count, f) { if ($0 < 4) { call($1) } }\n  <p>{count}</p>\n}\n' }, "main.rx",
  [["H := () => void", "types.rx", "export type H = () => void\n", W], ["H := data", "types.rx", "export type H = { id: string }\n", "ok"]]);
const loop = (imp, s) => `${imp}\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}</p>\n}\n`;
scenario("E6 hands: lib's hofW hands poke -> bump, through a barrel", { "lib.rx": leaf + "export action hofW(o: any) { o(poke) }\n", "bar.rx": 'export { count, invoke, hofW } from "./lib.rx"\n', "main.rx": loop('import { count, invoke, hofW } from "./bar.rx"', "hofW(invoke)") }, "main.rx",
  [["hands bump", "lib.rx", leaf + "export action hofW(o: any) { o(bump) }\n", W], ["hands poke", "lib.rx", leaf + "export action hofW(o: any) { o(poke) }\n", "ok"]]);
scenario("E7 passes: lib's hof gains o(f), used by a middle action", { "lib.rx": leaf + "export action hof(o: any, f: any) { }\n", "mid.rx": 'import { hof } from "./lib.rx"\nexport action wrapH(o: any, f: any) { hof(o, f) }\n', "main.rx": loop('import { count, bump, invoke, ignore } from "./lib.rx"\nimport { wrapH } from "./mid.rx"', "wrapH(invoke, bump)") }, "main.rx",
  [["hof calls o(f)", "lib.rx", leaf + "export action hof(o: any, f: any) { o(f) }\n", W], ["hof ignores", "lib.rx", leaf + "export action hof(o: any, f: any) { }\n", "ok"]]);
scenario("E8 a private helper changes what the given callable calls", { "lib.rx": leaf + "action inner(f: any) { }\nexport action maybe(f: any) { inner(f) }\nexport action hof(o: any, f: any) { o(f) }\n", "main.rx": loop('import { count, bump, maybe, hof } from "./lib.rx"', "hof(maybe, bump)") }, "main.rx",
  [["inner calls f", "lib.rx", leaf + "action inner(f: any) { f() }\nexport action maybe(f: any) { inner(f) }\nexport action hof(o: any, f: any) { o(f) }\n", W], ["inner ignores", "lib.rx", leaf + "action inner(f: any) { }\nexport action maybe(f: any) { inner(f) }\nexport action hof(o: any, f: any) { o(f) }\n", "ok"]]);
scenario("E9 an unrelated export changes: main must not be rechecked", { "lib.rx": leaf + "export action extra(f: any) { }\n", "main.rx": loop('import { count, bump, ignore } from "./lib.rx"', "ignore(bump)") }, "main.rx",
  [["extra calls f", "lib.rx", leaf + "export action extra(f: any) { f() }\n", "ok"]]);
console.log(bad + " bad");
fs.rmSync(dir, { recursive: true, force: true });
