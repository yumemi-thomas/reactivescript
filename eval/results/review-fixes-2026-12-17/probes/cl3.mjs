import { run, h } from "./lib.mjs";
const host = { "host.js": `
window.live = 0; window.opened = 0; window.calls = 0; window.log = []; window.gates = [];
let id = 0; window.open_ = new Set();
export const start = () => { const n = ++id; window.live++; window.opened++; window.open_.add(n); return () => { window.calls++; if (window.open_.delete(n)) window.live--; else window.log.push("double " + n); }; };
export const note = s => { window.log.push(String(s)); };
export const gate = () => new Promise(r => window.gates.push(r));
const subs = new Set(); export const on = f => { subs.add(f); window.live++; window.opened++; return () => { window.calls++; if (subs.delete(f)) window.live--; }; }; export const emit = v => { for (const f of [...subs]) f(v); };
export const click = s => document.querySelector(s)?.click();
export const focus = s => document.querySelector(s)?.focus();
export const each = f => { f(); };
export const boom = () => { throw new Error("boom"); };
export const badstop = () => { window.live++; return () => { window.live--; window.calls++; throw new Error("stop failed"); }; };
export const makeBus = () => ({ on(f) { return on(f); } });
`, "host.d.rx": `export fn start(): cleanup () => void
export fn note(s: any): void
export fn gate(): Promise<void>
export fn on(f: handler (v: number) => void): cleanup () => void
export fn emit(v: number): void
export fn click(s: string): void
export fn focus(s: string): void
export fn each(f: () => void): void
export fn boom(): void
export fn badstop(): cleanup () => void
export type Bus = { on(f: handler (v: number) => void): cleanup () => void }
export pure fn makeBus(): Bus
` };
const app = ({ eff = "", decl = "", hand = "", view = "", top = "", app = "", av = "" }) => ({ ...host, "main.rx": `import { start, note, gate, on, emit, click, focus, each, boom, badstop, makeBus } from "./host.js"
${top}
component C(props: { k: number; close: () => void }) {
  source rel: { stop: (() => void) | null } := { stop: null }
  source z := 0
  ${decl}
  ${eff ? `effect (props.k) { ${eff} }` : ""}
  <div><button id="h" onClick={() => { ${hand} }}>h{z}</button>{props.k}${view}</div>
}
export default component App() {
  source k := 0
  source open := true
  ${app}
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button><button id="x" onClick={() => { open := v => !v }}>x</button>${av}{if open { <C k={k} close={() => { open := false }} /> }}</main>
}` });
const L = p => p.evaluate(() => [live, opened, calls].join("/"));
export const steps = (...ids) => async p => { const o = ["mount " + await L(p)]; for (const i of ids) { if (i === "gate") await p.evaluate(() => gates.splice(0).forEach(g => g())); else await p.click("#" + i, { timeout: 800 }).catch(() => o.push("no#" + i)); await p.waitForTimeout(40); o.push(i + " " + await L(p)); } const l = await p.evaluate(() => log.join(",")); if (l) o.push("log=" + l); return o; };
const R = (n, o, ...s) => process.argv[2] && !n.includes(process.argv[2]) ? 0 : run(n, app(o), steps(...s));
// DOM events dispatched by an effect, the release kept by a listener that another effect registered
await R("focus listener via on(); focus moved by effect", { decl: "effect () { on(v => { let s = start(); rel := { stop: () => { s() } } }) }", eff: "if ($0 == 1) { each(() => { emit(1) }) }", hand: "if (rel.stop) { rel.stop() }" }, "k", "k", "h", "x");
await R("setup: emits during mount setup", { decl: "effect () { on(v => { let s = start(); rel := { stop: () => { s() } } }) }\n  effect () { emit(1) }" , hand: "if (rel.stop) { rel.stop() }"}, "h", "x");
// async handler dispatched inside an effect (shield)
await R("async handler from effect emits", { decl: "effect () { on(v => { let s = start(); try { await gate() } catch (e) {} finally { s() } }) }", eff: "if ($0 == 0) { emit(1) }" }, "k", "gate", "x");
// overwritten handle (documented)
await R("handler twice overwrites handle", { hand: "let s = start(); rel := { stop: () => { s() } }" }, "h", "h", "x");
// two effects nested: effect apply -> sync emits -> nested effect? onSettled acquisitions
await R("onSettled acquire returned?", { eff: "onSettled(() => { let s = start(); return () => { s() } })" }, "k", "x");
await R("setTimeout style later keeps", { eff: "let s = start(); rel := { stop: () => { s() } }; note(1)" }, "k", "x");
await R("recursion closure", { eff: "let go = (n: number) => { if (n > 0) { start(); go(n - 1) } }; go(3)" }, "k", "x");
await R("try/catch around failing acquire", { eff: "try { start(); boom() } catch (e) { note('c') }" }, "k", "x");
await R("spread handles", { eff: "let all = [start(), start()]; return () => { all.forEach(f => { f() }) }" }, "k", "x");
await R("handle called by own returned + throws", { eff: "let s = start(); return () => { boom() }" }, "k", "x");
await R("filter/reduce/some", { eff: "[1,2].some(i => { start(); return false })" }, "k", "x");
await R("release in record kept, dropped later", { eff: "let r = { a: start() }" }, "k", "x");
await R("push into local array", { eff: "let xs = [1,2,3].map(i => start()); if ($0 == 0) { xs[0]() }" }, "k", "x");
await h.closeBrowser();
