import { h, clean } from "./lib.mjs"; import { spawnSync } from "node:child_process"; import { cpSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs"; import path from "node:path";
const root = path.join(h.out, "fp" + process.pid); mkdirSync(root, { recursive: true });
const put = (f, t) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, t); };
const exp = { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } };
const nm = h.ownModules(root);
function build(name, files, deps = {}) { const d = path.join(root, "b", name); rmSync(d, { recursive: true, force: true }); h.ownModules(d); for (const dep of Object.keys(deps)) cpSync(path.join(nm, dep), path.join(d, "node_modules", dep), { recursive: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", files: ["dist"], dependencies: deps, peerDependencies: { "@solidjs/web": "*" }, exports: exp }));
  for (const [f, t] of Object.entries(files)) put(path.join(d, "src", f), t);
  const r = spawnSync(h.rxc, ["build", "--lib", d], { encoding: "utf8" }); if (r.status) { console.log("BUILD FAILED", name, (r.stdout + r.stderr).slice(0, 500)); return; }
  rmSync(path.join(nm, name), { recursive: true, force: true }); for (const f of ["package.json", "dist"]) cpSync(path.join(d, f), path.join(nm, name, f), { recursive: true }); }
const check = (n, main) => { put(path.join(root, "main.rx"), main); put(path.join(root, "package.json"), JSON.stringify({ name: "app", type: "module" })); const c = spawnSync(h.rxc, ["check", "--json", "--spa", "main.rx"], { cwd: root, encoding: "utf8" }); let o = {}; try { o = JSON.parse(c.stdout); } catch { o = { diagnostics: [{ code: "CRASH", msg: c.stderr.slice(0, 300) }] }; } console.log(n.padEnd(64), (o.diagnostics ?? []).map(d => d.code + (d.code === "STALE_PACKAGE" ? ": " + /imports [^:]+: ([^.]+)/.exec(d.msg ?? d.message)?.[1] : "")).join(", ") || "ok"); };
const host = { "raw.js": "export const start = () => { globalThis.live = (globalThis.live ?? 0) + 1; return () => { globalThis.live--; }; }; export const later = f => {}; export class Bad extends Error {}", "raw.d.rx": "export fn start(): cleanup () => void\nexport fn later(f: handler () => void): void\nexport error Bad\n" };
const leaf = (o = {}) => ({ ...host, "index.rx": `import { start, later } from "./raw.js"
import { inner } from "./priv.rx"
export type Opts = { a: number${o.opt ?? ""} }
export type Unused = { z: number${o.unusedT ?? ""} }
export fn f(o: Opts) => inner(o.a)
export fn size(${o.param ?? "n"}: number) => ${o.size ?? "n"} + 1
export fn apply(run: () => void) { effect () { ${o.apply ?? "run()"} }
 source z := 0
 { z } }
export component Panel(props: { title: string${o.panel ?? ""} }) { <p>{props.title}</p> }
export fn sort(xs: number[]) => ${o.sort ?? "xs.length"}
${o.extra ?? ""}`, "priv.rx": `import { Bad } from "./raw.js"\nexport fn inner(a: number) => ${o.inner ?? "a * 2"}` });
const mid = { "index.rx": `import { f, apply, sort, Opts } from "leaf"\nexport { Panel as Box } from "leaf"\nexport fn g(a: number) => f({ a })\nexport fn order(xs: number[]) => sort(xs)\nexport type O = Opts\nexport fn run(cb: () => void) { x = apply(cb)\n { x } }` };
const star = { "index.rx": `export { g, order, Box, run } from "mid"` };
const app = `import { g, Box } from "top"\nexport default component App() { <Box title={"" + g(1)} /> }`;
const all = () => { build("leaf", leaf()); build("mid", mid, { leaf: "*" }); build("top", star, { leaf: "*", mid: "*" }); };
all(); check("as built", app);
for (const [n, o] of [["unrelated export added", { extra: "export fn more(a: number) => a" }], ["unused fn's parameter renamed", { param: "k", size: "k" }], ["unused type changed", { unusedT: "; y: number" }], ["private behaviour only (a*2 → a*3)", { inner: "a * 3" }], ["comment", { extra: "// hello" }], ["USED alias changed (Opts gains required)", { opt: "; b: number" }], ["USED fn gains failure through private helper", { inner: "a > 1 ? throw Bad() : a" }], ["USED: Panel gains required prop", { panel: "; tone: string" }], ["USED: apply defers its callback", { apply: "onFlush(() => { run() })" }], ["used: sort's answer type changes", { sort: "xs.map(x => '' + x)" }]]) { all(); build("leaf", leaf(o)); check(n, app); if (process.env.KEEP) { console.log(readFileSync(path.join(nm, "leaf/dist/index.d.rx"), "utf8").split("\n").filter(l => /Opts|Panel|apply/.test(l)).join("\n")); } }
// source vs installed vs re-exported: cleanup contract facts
const lib = { ...host, "index.rx": `import { start, later } from "./raw.js"
export action grab() { return start() }
export fn tick(cb: () => void) { source n := 0
 action go() { n := v => v + 1; cb() }
 { n, go } }
export component Row(props: { onPick: () => void }) { <button onClick={() => { props.onPick() }}>r</button> }` , "host.rx": "export fn x() => 1" };
build("clib", lib); build("cbar", { "index.rx": `export { grab, tick, Row } from "clib"` }, { clib: "*" });
const use = (from, b) => `import { grab, tick, Row } from "${from}"\nexport default component App() { ${b} }`;
put(path.join(root, "src.rx"), lib["index.rx"]); for (const f of ["raw.js", "raw.d.rx"]) put(path.join(root, f), host[f]);
for (const [n, b] of [["release from installed action dropped", "<button onClick={() => { grab() }}>x</button>"], ["kept", "action k() { let s = await grab(); s() }\n <button onClick={k}>x</button>"], ["as updater", "source s: (() => void) | null := null\n action k() { s := await grab() }\n <button onClick={k}>{s ? 1 : 2}</button>"], ["component callback", "<Row onPick={() => { grab() }} />"]])
  for (const from of ["./src.rx", "clib", "cbar"]) check(`${n} | ${from}`, use(from, b));
if (!process.env.KEEP) clean(root);
