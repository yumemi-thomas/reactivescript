// source / installed / re-exported parity for cleanup, with JS host boundaries.
import { h, clean } from "./lib.mjs"; import { execFileSync, spawnSync } from "node:child_process"; import { cpSync, mkdirSync, writeFileSync, rmSync } from "node:fs"; import path from "node:path";
const root = path.join(h.out, "pk" + process.pid); mkdirSync(root, { recursive: true });
const put = (f, t) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, t); };
const hostJs = `
const w = globalThis; w.live ??= 0; w.opened ??= 0; w.calls ??= 0;
export const start = () => { w.live++; w.opened++; return () => { w.live--; w.calls++; }; };
export const bus = { on: f => start() };
export const mount = () => start();
export const rec = () => ({ stop: start() });
export const maybe = () => start();
export const plain = () => () => { w.calls += 100; };
`;
const hostD = `export fn start(): cleanup () => void
export type Bus = { on(run: handler () => void): cleanup () => void }
export const bus: Bus
export fn mount(): cleanup () => void instantiates
export fn rec(): { stop: cleanup () => void }
export fn maybe(): (cleanup () => void) | undefined
export fn plain(): () => void
`;
const hostTs = `export declare function start(): () => void; export type Bus = { on(run: () => void): () => void }; export declare const bus: Bus; export declare function mount(): () => void; export declare function rec(): { stop: () => void }; export declare function maybe(): (() => void) | undefined; export declare function plain(): () => void;`;
const lib = `import { start, bus, mount, rec, maybe, plain } from "./host.js"
export fn timer() { stop = mount()
  stop }
export fn pair() { stop = mount()
  source n := 0
  { n, stop } }
export action listen() { let s = start(); return s }
export action dropIt() { start() }
export bound = { on: bus.on }
export fn box() => ({ bus })
export fn wrap() { t = timer()
  t }
export component Auto() { s = mount()
  <i>auto</i> }
`.replace("export action dropIt() { start() }\n", "");
const names = "timer, pair, listen, wrap, Auto, bound, box";
const exp = { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } };
const nm = h.ownModules(root);
function build(name, files, deps = {}) { const d = path.join(root, "b", name); h.ownModules(d); for (const dep of Object.keys(deps)) cpSync(path.join(nm, dep), path.join(d, "node_modules", dep), { recursive: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", files: ["dist"], dependencies: deps, peerDependencies: { "@solidjs/web": "*" }, exports: exp }));
  for (const [f, t] of Object.entries(files)) put(path.join(d, "src", f), t);
  const r = spawnSync(h.rxc, ["build", "--lib", d], { encoding: "utf8" }); if (r.status) { console.log("BUILD FAILED", name, (r.stdout + r.stderr).slice(0, 1500)); process.exit(1); }
  for (const f of ["package.json", "dist"]) cpSync(path.join(d, f), path.join(nm, name, f), { recursive: true }); }
build("acme", { "index.rx": lib, "host.js": hostJs, "host.d.rx": hostD, "host.d.ts": hostTs });
build("barrel", { "index.rx": `export { ${names} } from "acme"\n` }, { acme: "*" });
for (const [f, t] of Object.entries({ "lib.rx": lib, "host.js": hostJs, "host.d.rx": hostD, "host.d.ts": hostTs })) put(path.join(root, f), t);
import { readFileSync } from "node:fs"; if (process.argv.includes("--sig")) console.log(readFileSync(path.join(nm, "acme/dist/index.d.rx"), "utf8"));
const cases = {
  "setup timer": ["t = timer()", "", ""], "setup wrap": ["t = wrap()", "", ""], "setup pair": ["t = pair()", "", ""], "view Auto": ["", "", "", "<Auto />"],
  "eff bound.on": ["", "bound.on(() => {})", ""], "hand bound.on": ["", "", "bound.on(() => {})"], "eff box().bus.on": ["", "box().bus.on(() => {})", ""], "hand box().bus.on": ["", "", "box().bus.on(() => {})"],
  "hand listen drop": ["", "", "listen() catch (e) => 0"], "hand listen stmt": ["", "", "listen()"], "hand await listen": ["", "", "await listen()"], "hand let s = await listen()": ["", "", "let s = await listen()"], "hand s = await listen; s()": ["", "", "let s = await listen(); s()"],
  "eff listen()": ["", "listen()", ""], "eff timer()": ["", "timer()", ""], "eff let t = timer()": ["", "let t = timer()", ""], "eff wrap()": ["", "wrap()", ""], "hand timer()": ["", "", "timer()"], "hand let t = timer(); t()": ["", "", "let t = timer(); t()"], "setup timer early release": ["t = timer()", "", "t(); t()"], "setup pair early": ["t = pair()", "", "t.stop(); t.stop()"],
  "eff forEach timer": ["", "[1,2].forEach(() => timer())", ""], "setup timer unbound": ["", "", "", "{timer()}"],
};
for (const [n, [setup, eff, hand, view = ""]] of Object.entries(cases)) { const out = {};
  for (const from of ["./lib.rx", "acme", "barrel"]) {
    put(path.join(root, "main.rx"), `import { ${names} } from "${from}"
component C(props: { k: number }) {
  ${setup}
  ${eff ? `effect (props.k) { ${eff} }` : ""}
  <div><button id="h" onClick={() => { ${hand} }}>h</button>{props.k}${view}</div>
}
export default component App() {
  source k := 0
  source open := true
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button><button id="x" onClick={() => { open := false }}>x</button>{if open { <C k={k} /> }}</main>
}`);
    const d = h.check(root, "main.rx", { spa: true }); if (d.diags.length) { out[from] = [...new Set(d.diags.map(x => x.code))].join(","); continue; }
    const r = new h.Runner(root, "main.rx", true, "development");
    try { const p = await r.open(await r.serve()); await p.waitForTimeout(30); const L = () => p.evaluate(() => [globalThis.live ?? 0, globalThis.opened ?? 0, globalThis.calls ?? 0].join("/")); const a = [await L()]; if (hand) { await p.click("#h"); await p.waitForTimeout(30); a.push("h" + await L()); } await p.click("#k"); await p.waitForTimeout(30); a.push(await L()); await p.click("#x"); await p.waitForTimeout(30); a.push(await L()); out[from] = a.join(" ") + (r.problems.length ? " !" + r.problems[0].text.slice(0, 120) : ""); } catch (e) { out[from] = "ERR " + e.message.slice(0, 200); } finally { await r.close(); }
  }
  const v = Object.values(out); console.log(n.padEnd(30), new Set(v).size === 1 ? v[0] : "DIFFERS " + JSON.stringify(out)); }
await h.closeBrowser(); clean(root);
