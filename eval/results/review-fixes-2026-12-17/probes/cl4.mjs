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
// real-world shape of the early release: a focus listener (registered once) holds a page resource until blur; an effect moves focus
const real = { ...host, "host.js": host["host.js"] + `
export const listen = (sel, type, f) => { const el = document.querySelector(sel); el.addEventListener(type, f); return () => el.removeEventListener(type, f); };
export const lockScroll = () => { document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = ""; }; };`, "host.d.rx": host["host.d.rx"] + `export fn listen(sel: string, type: string, f: handler () => void): cleanup () => void
export fn lockScroll(): cleanup () => void
`, "main.rx": `import { listen, lockScroll, focus, note } from "./host.js"
export default component App() {
  source query := ""
  source unlock: { run: (() => void) | null } := { run: null }
  source opened := 0
  // once: while the box has focus the page does not scroll
  effect () {
    listen("#box", "focus", () => { let release = lockScroll(); unlock := { run: () => { release() } } })
    listen("#box", "blur", () => { if (unlock.run) { unlock.run() } })
  }
  // opening the search moves focus to it
  effect changes (opened, query) { if ($1 == "") { focus("#box") } }
  <div><button id="open" onClick={() => { opened := v => v + 1 }}>search</button><input id="box" onInput={e => { query := e.currentTarget.value }} /><p>{query}</p></div>
}` };
const locked = p => p.evaluate(() => [document.activeElement.id, document.body.style.overflow || "scrolls"].join(" "));
for (const mode of ["development", "production"]) await run("focus lock, focus moved by an effect", real, async p => { const o = []; await p.click("#open"); await p.waitForTimeout(40); o.push(await locked(p)); await p.keyboard.type("a"); await p.waitForTimeout(40); o.push("typed a: " + await locked(p)); await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(30); o.push("blur: " + await locked(p)); return o; }, { mode });
await h.closeBrowser();
