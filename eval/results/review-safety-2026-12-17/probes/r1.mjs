import { run, h } from "./lib.mjs";
const host = { "host.js": `
window.live = 0; window.opened = 0; window.calls = 0; window.log = [];
export const start = () => { window.live++; window.opened++; return () => { window.live--; window.calls++; }; };
export const bus = { on: f => start() }; export const pick = b => bus;
export const each = f => { f(); }; export const note = s => { window.log.push(String(s)); };
export const later = f => { setTimeout(f, 0); };
export const maybe = () => start(); export const rec = () => ({ stop: start() }); export const tup = () => ["a", start()]; export const startP = async () => start();
export const wait = () => new Promise(r => setTimeout(r, 5));
export const inst = () => start();
`, "host.d.rx": `export fn start(): cleanup () => void
export fn startP(): Promise<() => void>
export type Bus = { on(run: handler () => void): cleanup () => void }
export const bus: Bus
export pure fn pick(b: boolean): Bus
export fn each(f: () => void): void
export fn note(s: any): void
export fn wait(): Promise<void>
export fn later(f: handler () => void): void
export fn maybe(): (cleanup () => void) | undefined
export fn rec(): { stop: () => void }
export fn tup(): [string, () => void]
`, "host.d.ts": "export declare function start(): () => void" };
const app = (eff, hand = "", top = "", childExtra = "") => ({ ...host, "main.rx": `import { start, bus, each, wait, note, later, pick, maybe, rec, tup, startP } from "./host.js"
${top}
component C(props: { k: number }) {
  source keep: (() => void) | null := null
  ${childExtra}
  effect (props.k) { ${eff} }
  <div><button id="h" onClick={() => { ${hand} }}>h</button>{props.k}</div>
}
export default component App() {
  source k := 0
  source open := true
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button>
  <button id="x" onClick={() => { open := false }}>x</button>{if open { <C k={k} /> }}</main>
}` });
const live = p => p.evaluate(() => [window.live, window.opened, window.calls]);
const only = process.argv[2];
async function eff(name, e, hand, top, ce) { if (only && !name.includes(only)) return; await run(name, app(e, hand, top, ce), async p => { const o = { mount: await live(p) }; if (hand) { await p.click("#h"); await p.waitForTimeout(40); o.hand = await live(p); } await p.click("#k"); await p.waitForTimeout(40); o.rerun = await live(p); await p.click("#x"); await p.waitForTimeout(40); o.close = await live(p); const l = await p.evaluate(() => window.log); if (l.length) o.log = l; return o; }); }
await eff("control start()", "start()");
await eff("&& start()", "$0 >= 0 && start()");
await eff("cond ? :", "$0 == 99 ? start() : start()");
await eff("if/else", "if ($0 == 99) { start() } else { start() }");
await eff("forEach expr arrow", "[1,2].forEach(() => start())");
await eff("each expr arrow", "each(() => start())");
await eff("each(start)", "each(start)");
await eff("map expr arrow kept+released", "let xs = [1,2].map(() => start()); return () => { xs.forEach(f => f()) }");
await eff("map dropped", "[1,2].map(() => start())");
await eff("local closure expr", "let f = () => start(); f()");
await eff("local closure return", "let f = () => { return start() }; f()");
await eff("module fn => start()", "go()", "", "fn go() => start()");
await eff("action helper", "go()", "", "", "action go() { let s = start(); keep := () => s }");
await eff("maybe()", "maybe()");
await eff("rec()", "rec()");
await eff("tup()", "tup()");
await eff("startP()", "startP()");
await eff("props call", "bus.on(() => {})");
await eff("for", "for (let i of [1,2,3]) { start() }");
await eff("keep := start()", "keep := start()");
await eff("later expr", "later(() => start())");
await eff("onFlush expr", "onFlush(() => start())");
await eff("hand forEach expr", "note('')", "[1,2].forEach(() => start())");
await eff("hand &&", "note('')", "1 == 1 && start()");
await eff("hand cond", "note('')", "props.k == 1 ? start() : start()");
await eff("hand rec", "note('')", "rec()");
await eff("hand maybe", "note('')", "maybe()");
await eff("hand let s = await startP()", "note('')", "let s = await startP()");
await h.closeBrowser();
