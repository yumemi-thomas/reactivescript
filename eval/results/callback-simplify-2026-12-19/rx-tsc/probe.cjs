// What TypeScript (through rx-tsc, the crate's TSX projection) reports for each layout of item 1, beside what the checker
// reports: the trusted boundary. One program per case in its own folder under .ws/ (deleted after); a line per case:
// TS codes, RX codes. node probe.cjs [filter]   (wasm built: cargo build --lib --release --target wasm32-unknown-unknown)
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "../../../..");
const root = path.join(__dirname, ".ws");
const leaf = `export source count := 0\nexport action bump() { count := count + 1 }\n`;
const fx = call => `effect (count, f) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
const given = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
const givenAny = (types, t) => `${types}\nsource f: any := () => 0\nexport action install(h: ${t}) { f := () => h }`;
const swap = (call, write) => fx(call) + `<button onClick={() => { ${write} }}>swap</button>`;
const gen = (tp, store = "source f := () => 0") => `export fn holder${tp}() {
  ${store}
  action install(h: T) { f := () => h }
  effect (count, f) { if ($0 < 4) { $1() } }
  { install }
}`;
const edits = `export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn via(items, change) => pick(items, change)
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
export fn anyHolder() {
  source kept: { op: any }[] := []
  action run(op) { kept := ks => [...ks, { op }] }
  { run, kept }
}`;
const searched = (h, f) => `h = ${h}
cur = ${f}([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
const cases = [
  // [id, top (after the leaf), body, extra files]
  ["imported function type, source inferred", given('import type { H } from "./types.rx"', "H"), fx("$1()"), { "types.rx": "export type H = () => void\n" }],
  ["imported function type, source any", givenAny('import type { H } from "./types.rx"', "H"), fx("$1()"), { "types.rx": "export type H = () => void\n" }],
  ["imported function type, source typed H", 'import type { H } from "./types.rx"\nsource f: H := () => {}\nexport action install(h: H) { f := () => h }', fx("$1()"), { "types.rx": "export type H = () => void\n" }],
  ["imported data type, called", given('import type { H } from "./types.rx"', "H"), fx("$1()"), { "types.rx": "export type H = { id: string }\n" }],
  ["imported data type, given a function", given('import type { H } from "./types.rx"', "H"), fx("$1()") + "<button onClick={() => { install(bump) }}>i</button>", { "types.rx": "export type H = { id: string }\n" }],
  ["unknown global type", given("", "Handler"), fx("$1()"), {}],
  ["type parameter, source inferred", gen("<T>"), "h = holder()\n<p>{count}</p>", {}],
  ["type parameter, source typed T", gen("<T>", "source f: T | null := null"), "h = holder()\n<p>{count}</p>", {}],
  ["type parameter, source any", gen("<T>", "source f: any := () => 0"), "h = holder()\n<p>{count}</p>", {}],
  ["type parameter constrained to a function, source typed T", gen("<T extends () => void>", "source f: T | null := null").replace("$1()", "$1?.()"), "h = holder()\n<p>{count}</p>", {}],
  ["data source written a function updater", 'source f: string := ""', swap("$1()", "f := () => bump"), {}],
  ["data source written a record with a function", 'source f: { k: string } := { k: "" }', swap("$1.k()", "f := { k: bump }"), {}],
  ["data source given a function first", "source f: number := bump", fx("$1()"), {}],
  ["data parameter given a function", 'type D = { id: string }\nfn show(d: D) => d.id', "<p>{show(bump)}{count}</p>", {}],
  // the boundary of `checked` (adversarial/boundary.mjs): what TypeScript checks at a data parameter (exported, so that
  // `run` may be called from elsewhere and the source may hold anything its parameter is given)
  ["T value at a data parameter (inferred unknown)", edits, searched("holder()", "pick"), {}],
  ["T value at a data parameter (T written data)", edits, searched("holder<Change>()", "pick"), {}],
  ["T value at a data parameter (T written any)", edits, searched("holder<any>()", "pick"), {}],
  ["any value at a data parameter", edits, searched("anyHolder()", "pick"), {}],
  ["T value through an untyped fn", edits, searched("holder()", "via"), {}],
  // 2026-12-19, finding 2: where TypeScript is silent a type is not data
  ["generic default is a function", given("type Box<T = () => void> = { v: T }", "Box"), fx("$1().v()") + "<button onClick={() => { install({ v: bump }) }}>i</button>", {}],
  ["conditional type answers a function", given("type F = () => void\ntype Sel<T> = T extends string ? F : number", "Sel<string>"), fx("$1()") + "<button onClick={() => { install(bump) }}>i</button>", {}],
  ["{ name: string } given a function", givenAny("", "{ name: string }"), fx("$1()") + "<button onClick={() => { install(bump) }}>i</button>", {}],
  ["{ length: number } given a function", givenAny("", "{ length: number }"), fx("$1()") + "<button onClick={() => { install(bump) }}>i</button>", {}],
  ["{ id: string; name: string } given a function", givenAny("", "{ id: string; name: string }"), fx("$1()") + "<button onClick={() => { install(bump) }}>i</button>", {}],
  ["inferred any at a data parameter", givenAny("fn anyOf(): any => bump", "string"), fx("$1()") + "<button onClick={() => { install(anyOf()) }}>i</button>", {}],
  ["type parameter defaulting to any", givenAny("type Evil<T = any> = { v: T }", "Evil"), fx("$1.v()") + "<button onClick={() => { install({ v: bump }) }}>i</button>", {}],
  ["a closure's let c: any", givenAny("", "string"), fx("$1()") + "<button onClick={() => { (() => { let c: any = bump; install(c) })() }}>i</button>", {}],
  ["a type of a .ts file, data", 'import type { Todo } from "./api.ts"\nsource current: Todo | null := null\nexport action pick(t: Todo) { current := t }', "effect (count, current) { if ($0 < 4) { let title = $1?.title.trim() } }\n<p>{count}{current?.tags.find(x => x == 'a')}</p>", { "api.ts": "export type Todo = { id: string; title: string; tags: string[] }\n" }],
  ["a type of a .ts file, a function", given('import type { H } from "./api.ts"', "H"), fx("$1()") + "<button onClick={() => { install(bump) }}>i</button>", { "api.ts": "export type H = () => void\n" }],
  ["mapped string data", 'type M = { [K in "a" | "b"]: string }\nsource m: M := { a: "", b: "" }\nexport action set(v: M) { m := v }', "effect (count, m) { if ($0 < 4) { let t = $1.a.trim() } }\n<p>{count}</p>", {}],
  ["mutually recursive data across modules", 'import type { Node } from "./a.ts"\nsource root: Node | null := null\nexport action set(v: Node) { root := v }', "effect (count, root) { if ($0 < 4) { let t = $1?.edges[0]?.to.id.trim() } }\n<p>{count}</p>", { "a.ts": 'import type { Edge } from "./b.ts"\nexport type Node = { id: string; edges: Edge[] }\n', "b.ts": 'import type { Node } from "./a.ts"\nexport type Edge = { to: Node }\n' }],
];
const filter = process.argv[2];
fs.rmSync(root, { recursive: true, force: true });
const nm = path.join(root, "node_modules");
fs.mkdirSync(path.join(nm, "@reactivescript"), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(nm, f), "dir");
fs.symlinkSync(path.join(repo, "runtime"), path.join(nm, "@reactivescript/runtime"), "dir");
try {
  for (const [id, top, body, files] of cases) {
    if (filter && !id.includes(filter)) continue;
    const ws = path.join(root, id.replace(/\W+/g, "-"));
    fs.mkdirSync(ws, { recursive: true });
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(ws, f), t);
    fs.writeFileSync(path.join(ws, "main.rx"), leaf + top + "\nexport default component App() {\n" + body + "\n}\n");
    fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({
      compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] },
      include: ["*.rx"] }));
    const r = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js")], { cwd: ws, encoding: "utf8", timeout: 60000 });
    const out = r.stdout + r.stderr;
    const ts = [...new Set([...out.matchAll(/\bTS(\d+)\b/g)].map(m => "TS" + m[1]))];
    const rx = [...new Set([...out.matchAll(/\b([A-Z][A-Z_]{4,})\b/g)].map(m => m[1]))];
    console.log(id.padEnd(58), "TS", JSON.stringify(ts), "RX", JSON.stringify(rx));
    if (process.env.VERBOSE) console.log(out.split("\n").map(l => "    " + l).join("\n"));
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
