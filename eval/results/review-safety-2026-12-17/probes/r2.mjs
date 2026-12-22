import { run, h } from "./lib.mjs";
const host = { "host.js": `
import { onEffectCleanup } from "@reactivescript/runtime";
window.live = 0; window.opened = 0; window.calls = 0; window.log = []; window.gates = [];
export const start = () => { window.live++; window.opened++; return () => { window.live--; window.calls++; }; };
export const owned = () => { const stop = start(); let done = false; const off = () => { if (!done) { done = true; stop(); } }; onEffectCleanup(off); return off; };
export const note = s => { window.log.push(String(s)); };
export const gate = t => { window.log.push("ask " + t); return new Promise((res, rej) => window.gates.push({ res, rej })); };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => f(e.data); for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const cached = async i => i;
export const boom = m => { throw new Error(m); };
export const badstop = () => () => { throw new Error("cleanup failed"); };
export const frame = f => { const el = document.createElement("iframe"); el.id = "fr"; document.body.append(el); const i = el.contentDocument.createElement("input"); i.value = "typed"; el.contentDocument.body.append(i); i.addEventListener("input", f); window.fire = () => i.dispatchEvent(new el.contentWindow.Event("input")); };
`, "host.d.rx": `export fn start(): cleanup () => void
export fn owned(): cleanup () => void
export fn note(s: any): void
export fn gate(t: string): Promise<string> rejects(Error)
export fn burst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export fn boom(m: string): void
export fn badstop(): cleanup () => void
export fn frame(f: handler (e: any) => void): void
` };
const imp = `import { start, owned, note, gate, burst, cached, boom, badstop, frame } from "./host.js"\n`;
const M = (main) => ({ ...host, "main.rx": imp + main });
const counts = p => p.evaluate(() => [window.live, window.opened, window.calls]);
const log = p => p.evaluate(() => window.log);
const w = (p, n = 60) => p.waitForTimeout(n);
const modes = process.argv.includes("--prod") ? ["development", "production"] : ["development"];
for (const mode of modes) {
const R = (n, f, d) => run(n, f, d, { mode });
await R("A toggle stop := start()", M(`export default component App() {
  source stop: (() => void) | null := null
  <button id="t" onClick={() => { if (stop) { stop(); stop := null } else { stop := start() } }}>{stop ? "on" : "off"}</button>
}`), async p => { await p.click("#t"); await w(p); return [await counts(p), await p.textContent("#t")]; });
const progress = (n, body) => M(`export default component App() {
  source done := 0
  source painted := 0
  effect (done) { ${body ?? "painted := $0"} }
  action one(i: number) { done := i }
  <div><button id="t" onClick={() => { burst(${n}, i => { done := i }) }}>go</button><p>{done} {painted}</p></div>
}`);
for (const n of [900, 1500]) await R("B burst of " + n + " separate message tasks", progress(n, "note($0)"), async p => { await p.click("#t"); await w(p, 600); const l = await log(p); return [await p.textContent("p").catch(() => "GONE"), l.length]; });
await R("B3 microtask loop, 1500 cached items, progress", M(`export default component App() {
  source done := 0
  effect (done) { note($0) }
  <div><button id="t" onClick={() => { for (let i of Array.from({ length: 1500 }, (v, k) => k)) { let x = await cached(i) catch (e) => 0; onFlush(() => { done := i }) } }}>go</button><p>{done}</p></div>
}`), async p => { await p.click("#t"); await w(p, 600); return [await p.textContent("p").catch(() => "GONE"), (await log(p)).length]; });
await R("C action from effect keeps host-owned resource", M(`export default component App() {
  source k := 0
  action job() { let s = owned(); note("live in job"); try { await gate("j") } catch (e) {} finally { s() } }
  effect (k) { if ($0 < 2) { job() } }
  <button id="t" onClick={() => { k := n => n + 1 }}>go</button>
}`), async p => { const a = await counts(p); await p.click("#t"); await w(p); return { mount: a, rerunWhileFirstStillWaiting: await counts(p) }; });
await R("C2 same with plain start()", M(`export default component App() {
  source k := 0
  action job() { let s = start(); note("live in job"); try { await gate("j") } catch (e) {} finally { s() } }
  effect (k) { if ($0 < 2) { job() } }
  <button id="t" onClick={() => { k := n => n + 1 }}>go</button>
}`), async p => { const a = await counts(p); await p.click("#t"); await w(p); return { mount: a, rerunWhileFirstStillWaiting: await counts(p) }; });
await R("D preventDefault after await", M(`export default component App() {
  source ok := false
  <form action="/elsewhere" onSubmit={e => { let r = await cached(1) catch (x) => 0; e.preventDefault(); ok := true }}><button id="t">go</button></form>
}`), async p => { await p.click("#t"); await w(p, 300); return p.url().replace(/.*:\d+/, ""); });
await R("E iframe event", M(`export default component App() {
  source out := "-"
  action go(e: any) { await cached(1) catch (x) => 0; out := e.currentTarget.value }
  effect () { frame(e => { go(e) }) }
  <p>{out}</p>
}`), async p => { await p.evaluate(() => window.fire()); await w(p); return p.textContent("p"); });
await R("E2 same page event", M(`export default component App() {
  source out := "-"
  action go(e: any) { await cached(1) catch (x) => 0; out := e.currentTarget.value }
  <div><input onInput={e => { go(e) }} /><p>{out}</p></div>
}`), async p => { await p.fill("input", "typed"); await w(p); return p.textContent("p"); });
await R("F apply error and cleanup error", M(`export default component App() {
  source k := 0
  effect (k) { if ($0 == 1) { badstop(); boom("the real cause") } }
  <button id="t" onClick={() => { k := 1 }}>go</button>
}`), async p => { await p.click("#t"); await w(p); return "see problems"; });
await R("G read live prop after optimistic removal", M(`component Row(props: { todo: { id: number; text: string }; hide: (id: number) => void }) {
  action remove() { props.hide(props.todo.id); await gate("d") catch (e) => ""; note(props.todo.id + " " + props.todo.text) }
  <li><button id={"b" + props.todo.id} onClick={remove}>{props.todo.text}</button></li>
}
export default component App() {
  source todos: { id: number; text: string }[] := [{ id: 1, text: "one" }, { id: 2, text: "two" }]
  action hide(id: number) { guess todos := todos.filter(t => t.id != id) }
  <ul>{for t in todos { <Row todo={t} hide={hide} /> }}</ul>
}`), async p => { await p.click("#b1"); await w(p); await p.evaluate(() => window.gates[0].res("ok")); await w(p); return [await log(p), await p.textContent("ul")]; });
await R("G2 conditional narrowed prop after close", M(`component Ed(props: { note: { id: number; text: string } }) {
  action save() { await gate("d") catch (e) => ""; note(props.note.id + " " + props.note.text) }
  <button id="s" onClick={save}>{props.note.text}</button>
}
export default component App() {
  source cur: { id: number; text: string } | null := { id: 1, text: "one" }
  <div><button id="x" onClick={() => { cur := null }}>x</button>{if cur { <Ed note={cur} /> }}</div>
}`), async p => { await p.click("#s"); await p.click("#x"); await w(p); await p.evaluate(() => window.gates[0].res("ok")); await w(p); return await log(p); });
}
await h.closeBrowser();
