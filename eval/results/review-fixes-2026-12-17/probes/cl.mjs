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
// 1: an effect's run makes the DOM dispatch a handler of the app's, which keeps a release itself
await R("handler dispatched inside effect keeps release", { eff: "click('#h')", hand: "let s = start(); rel := { stop: () => { s() } }" }, "k", "x");
// 2: another component's effect emits; a subscriber's closure (handler) acquires and keeps it
await R("emitter inside effect -> handler acquires, kept", { decl: "effect () { on(v => { let s = start(); rel := { stop: () => { s() } } }) }", eff: "emit(1)" }, "k", "x");
// 3: effect A each() callback closures defined in another effect
await R("closure made in effect A run in effect B", { decl: "source cb: { f: (() => void) | null } := { f: null }\n  effect () { cb := { f: () => { start() } } }", eff: "if (cb.f) { cb.f() }" }, "k", "x");
// 4: helper closure in component acquiring and returning
await R("component helper used by effect and by handler", { decl: "grab = () => { return start() }", eff: "grab()", hand: "let s = grab(); s()" }, "h", "k", "x");
await R("action helper called sync in effect, returns release", { decl: "action grab() { return start() }", eff: "let s = grab(); rel := { stop: () => { s.then(f => { f() }) } }" }, "k", "x");
// 5: manual release then auto
await R("early manual release + auto", { eff: "let s = start(); if ($0 == 0) { s() }" }, "k", "x");
await R("returned handle + auto", { eff: "let s = start(); return () => { note('ret'); s() }" }, "k", "x");
await R("return s itself", { eff: "let s = start(); return s" }, "k", "x");
await R("alias returned", { eff: "let s = start(); let t = s; return () => { t() }" }, "k", "x");
await R("return start()", { eff: "return start()" }, "k", "x");
await R("two, return one", { eff: "let a = start(); let b = start(); return () => { b() }" }, "k", "x");
// 6: reentrant disposal
await R("close in apply before acquire", { eff: "if ($0 == 1) { props.close(); start() } else { start() }" }, "k", "x");
await R("close in apply after acquire", { eff: "start(); if ($0 == 1) { props.close() }" }, "k", "x");
await R("write own unrelated, 3 resources", { eff: "start(); z := v => v + 1; start(); on(v => { note(v) }); emit($0)" }, "k", "k", "x");
// 7: failures
await R("throws after acquire", { eff: "start(); if ($0 == 1) { boom() }" }, "k", "x");
await R("cleanup throws, others released", { eff: "start(); badstop(); start()" }, "k", "x");
// 8: kept release outliving the effect (stored in record)
await R("kept in source from effect", { eff: "let s = start(); rel := { stop: () => { s() } }", hand: "if (rel.stop) { rel.stop() }" }, "k", "h", "x");
// 9: action/deferred
await R("action in effect keeps release after effect rerun", { decl: "action go() { let s = start(); try { await gate() } catch (e) {} finally { s() } }", eff: "go()" }, "k", "x", "gate");
await R("inline action acquires after await", { eff: "action { try { await gate() } catch (e) {}\n let s = start(); try { await gate() } catch (e) {} finally { s() } }" }, "k", "gate", "x", "gate");
await R("onFlush in effect", { eff: "onFlush(() => { let s = start(); rel := { stop: () => { s() } } })" }, "k", "x");
await R("method contract", { decl: "bus = makeBus()", eff: "bus.on(v => { note(v) })" }, "k", "x");
await R("optional method / alias fn", { eff: "let f = start; f()" }, "k", "x");
await R("fn as value start in ternary", { eff: "let s = $0 == 0 ? start() : start(); return () => { s() }" }, "k", "x");
await R("on:mount directive-like setup", { decl: "effect () { start(); start(); return () => { note('end') } }" }, "k", "x", "x", "x");
await h.closeBrowser();
