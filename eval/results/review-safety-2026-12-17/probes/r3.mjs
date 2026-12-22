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
const only = process.argv.find(a => a.startsWith("only=")); 
const Ed = body => M(`component Ed(props: { note: { id: number; text: string }; saved: (id: number) => void; failed: (m: string) => void }) {
  source draft := peek(props.note.text)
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
await R("G3 try{await; saved(props.id)}catch{failed}", Ed(`try { await gate(draft); props.saved(props.note.id) } catch (e) { props.failed(e.message) }`), closeThenOk);
await R("G4 control: id taken first", Ed(`let id = props.note.id; try { await gate(draft); props.saved(id) } catch (e) { props.failed(e.message) }`), closeThenOk);
await R("G5 not closed", Ed(`try { await gate(draft); props.saved(props.note.id) } catch (e) { props.failed(e.message) }`), async p => { await p.click("#s"); await w(p); await p.evaluate(() => window.gates[0].res("ok")); await w(p); return [await log(p), await p.textContent("p")]; });
await R("G6 local draft read after close", Ed(`try { await gate("x"); props.saved(draft.length) } catch (e) { props.failed(e.message) }`), closeThenOk);
await R("C", M(`export default component App() {
  source k := 0
  action job() { let s = owned(); try { await gate("j") } catch (e) {} finally { s() } }
  effect (k) { if ($0 < 2) { job() } }
  <button id="t" onClick={() => { k := n => n + 1 }}>{k}</button>
}`), async p => { const a = await counts(p); await p.click("#t"); await w(p); const t = await p.textContent("#t"); const b = await counts(p); await p.evaluate(() => window.gates[0].res("ok")); await w(p); return { mount: a, t, b, after: await p.textContent("#t"), c: await counts(p), l: await log(p) }; });
await R("C3 async plain handler closure from effect", M(`export default component App() {
  source k := 0
  effect (k) { let job = () => { let s = owned(); let r = await gate("j" + $0) catch (e) => ""; s() }; if ($0 < 2) { job() } }
  <button id="t" onClick={() => { k := n => n + 1 }}>{k}</button>
}`), async p => { const a = await counts(p); await p.click("#t"); await w(p); const t = await p.textContent("#t"); const b = await counts(p); return { mount: a, t, b, l: await log(p) }; });
await R("D preventDefault after await", M(`export default component App() {
  source ok := false
  <form action="/elsewhere" onSubmit={e => { let r = await cached(1) catch (x) => 0; e.preventDefault(); ok := true }}><input name="q" /><button id="t">go</button><p>{ok ? "ok" : "no"}</p></form>
}`), async p => { await p.fill("input", "a"); await p.click("#t"); await w(p, 500); return p.url().replace(/.*:\d+/, ""); });
await R("D2 preventDefault before await", M(`export default component App() {
  source ok := false
  <form action="/elsewhere" onSubmit={e => { e.preventDefault(); let r = await cached(1) catch (x) => 0; ok := true }}><input name="q" /><button id="t">go</button><p>{ok ? "ok" : "no"}</p></form>
}`), async p => { await p.fill("input", "a"); await p.click("#t"); await w(p, 500); return [p.url().replace(/.*:\d+/, ""), await p.textContent("p")]; });
}
await h.closeBrowser();
