import { run, h } from "./lib.mjs";
const host = { "host.js": `
window.live = 0; window.opened = 0; window.calls = 0; window.log = [];
export const start = () => { window.live++; window.opened++; return () => { window.live--; window.calls++; }; };
export const each = f => { f(); }; export const note = s => { window.log.push(String(s)); };
export const boom = () => { throw Error("setup"); };
export const badStop = () => { window.live++; window.opened++; return () => { window.live--; window.calls++; throw Error("stop"); }; };
export const fire = f => f();
export const wait = () => new Promise(r => setTimeout(r, 5));
export const kick = () => { document.querySelector("#in").focus(); };
`, "host.d.rx": `export fn start(): cleanup () => void
export fn badStop(): cleanup () => void
export fn each(f: () => void): void
export fn boom(): void
export fn note(s: any): void
export fn wait(): Promise<void>
export fn kick(): void
` };
const app = (body, hand = "") => ({ ...host, "main.rx": `import { start, badStop, each, boom, wait, note, kick } from "./host.js"
component C(props: { k: number }) {
  source stop: (() => void) | null := null
  source focused := 0
  ${body}
  <div><button id="h" onClick={() => { ${hand} }}>{props.k}</button><input id="in" onFocus={() => { let s = start(); stop := () => s }} /></div>
}
export default component App() {
  source k := 0
  source open := true
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button><button id="x" onClick={() => { open := false }}>x</button>{if open { <C k={k} /> }}</main>
}` });
const live = p => p.evaluate(() => [window.live, window.opened, window.calls]);
const steps = async (p, ids) => { const out = { mount: await live(p) }; let i = 0; for (const id of ids) { await p.click("#" + id); await p.waitForTimeout(30); out[`${++i}${id}`] = await live(p); } const l = await p.evaluate(() => window.log); if (l.length) out.log = l; return out; };
const toggle = "if (stop) { stop(); stop := null } else { let release = start(); stop := () => release }";
const atEnd = "effect () { return () => { peek(stop)?.() } }";
for (const mode of ["development", "production"]) {
  const t = (n, f, ids) => run(n, f, p => steps(p, ids), { mode });
  await t("toggle, closed while on", app(atEnd, toggle), ["h", "h", "h", "k", "x"]);
  await t("toggle, closed while off", app(atEnd, toggle), ["h", "h", "x"]);
  await t("several, early and double release", app("effect (props.k) { start(); let a = start(); a(); a(); [1, 2].forEach(() => start()); let f = () => start(); f() }"), ["k", "x"]);
  await t("failed setup", app("effect (props.k) { start(); start(); if ($0 == 1) { boom() } }"), ["k", "k", "x"]);
  await t("apply and cleanup both throw", app("effect (props.k) { if ($0 == 1) { badStop(); start(); boom() } }"), ["k"]);
  await t("action from an effect owns its own", app("action go() { let s = start(); stop := () => s }\n  effect (props.k) { start(); if ($0 == 0) { go() } }\n  " + atEnd, "stop?.()"), ["k", "h", "x"]);
  await t("async handler from an effect owns its own", app("effect (props.k) { let go = () => { let s = start(); await wait(); s() }; go() }"), ["k", "x"]);
  await t("focus handler fired inside an apply", app("effect (props.k) { if ($0 == 1) { kick() } }\n  " + atEnd), ["k", "k", "x"]);
  await t("each in each", app("effect (props.k) { each(() => { each(() => start()); start() }) }"), ["k", "x"]);
}
await h.closeBrowser();
