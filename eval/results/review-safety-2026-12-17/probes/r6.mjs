import { run, h } from "./lib.mjs";
const host = { "host.js": `
import { onEffectCleanup } from "@reactivescript/runtime";
window.live = 0; window.opened = 0; window.calls = 0; window.log = []; window.gates = [];
export const start = () => { window.live++; window.opened++; return () => { window.live--; window.calls++; }; };
export const owned = () => { const stop = start(); let done = false; const off = () => { if (!done) { done = true; stop(); } }; onEffectCleanup(off); return off; };
export const note = s => { window.log.push(String(s)); };
export const gate = t => { window.log.push("ask " + t); return new Promise((res, rej) => window.gates.push({ res, rej })); };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => f(e.data); for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const slow = i => new Promise(r => setTimeout(() => r(i), 10)); export const cached = async i => i;
export const boom = m => { throw new Error(m); };
export const badstop = () => () => { throw new Error("cleanup failed"); };
export const frame = f => { const el = document.createElement("iframe"); el.id = "fr"; document.body.append(el); const i = el.contentDocument.createElement("input"); i.value = "typed"; el.contentDocument.body.append(i); i.addEventListener("input", f); window.fire = () => i.dispatchEvent(new el.contentWindow.Event("input")); };
`, "host.d.rx": `export fn start(): () => void
export fn owned(): () => void
export fn note(s: any): void
export fn gate(t: string): Promise<string> rejects(Error)
export fn burst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export fn slow(i: number): Promise<number>
export fn boom(m: string): void
export fn badstop(): () => void
export fn frame(f: handler (e: any) => void): void
` };
const imp = `import { start, owned, note, gate, burst, slow, cached, boom, badstop, frame } from "./host.js"\n`;
const M = (main) => ({ ...host, "main.rx": imp + main });
const counts = p => p.evaluate(() => [window.live, window.opened, window.calls]);
const log = p => p.evaluate(() => window.log);
const w = (p, n = 60) => p.waitForTimeout(n);
const modes = process.argv.includes("--prod") ? ["development", "production"] : ["development"];
for (const mode of modes) {
const R = (n, f, d) => run(n, f, d, { mode });
const Ed = body => M(`component Ed(props: { note: { id: number; text: string }; saved: (id: number) => void; failed: (m: string) => void }) {
  action save() { ${body} }
  <button id="s" onClick={save}>{props.note.text}</button>
}
export default component App() {
  source cur: { id: number; text: string } | null := { id: 1, text: "one" }
  source msg := "-"
  action saved(id: number) { msg := "saved " + id }
  action failed(m: string) { msg := "FAILED " + m }
  <div><p>{msg}</p><button id="x" onClick={() => { cur := null }}>x</button>{if cur { <Ed note={cur} saved={saved} failed={failed} /> }}</div>
}`);
const closeThenOk = async p => { await p.click("#s"); await p.click("#x"); await w(p); await p.evaluate(() => window.gates[0].res("ok")); await w(p); return [await log(p), await p.textContent("p")]; };
await R("G3", Ed(`try { await gate("x"); props.saved(props.note.id) } catch (e) { props.failed(e.message) }`), closeThenOk);
await R("G4", Ed(`let id = props.note.id; try { await gate("x"); props.saved(id) } catch (e) { props.failed(e.message) }`), closeThenOk);
for (const n of [1500]) await R("B burst of " + n, M(`export default component App() {
  source done := 0
  effect (done) { note($0) }
  <div><button id="t" onClick={() => { burst(${n}, i => { done := i }) }}>go</button><p>{done}</p></div>
}`), async p => { await p.click("#t"); await w(p, 600); const l = await log(p); return [await p.textContent("p").catch(() => "GONE"), l.length]; });
}
await h.closeBrowser();
