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
`, "host.d.rx": `export fn start(): cleanup () => void
export fn owned(): cleanup () => void
export fn note(s: any): void
export fn gate(t: string): Promise<string> rejects(Error)
export fn burst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export fn slow(i: number): Promise<number>
export fn boom(m: string): void
export fn badstop(): cleanup () => void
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
const typing = async p => { const out = []; for (const t of ["ab", "abc", "abcd"]) { await p.fill("input", t); await w(p, 30); out.push(await p.textContent("p")); } out.push(await log(p)); await p.evaluate(() => window.gates.forEach(g => g.res("k"))); await w(p); out.push(await p.textContent("p")); return out; };
const A = (decl, trigger, oninput = "") => M(`export default component App() {
  source draft := "a"
  source saved := ""
  ${decl}
  ${trigger}
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value; ${oninput} }} /><p>{draft}|{saved}</p></div>
}`);
await R("H1 action from effect", A("action save(v: string) { try { await gate(v) } catch (e) {} }", "effect changes (draft) { save($0) }"), typing);
await R("H2 plain closure in effect", A("", `effect changes (draft) { let go = () => { try { await gate($0) } catch (e) {} }; go() }`), typing);
await R("H3 action from onInput", A("action save(v: string) { try { await gate(v) } catch (e) {} }", "", "save(e.currentTarget.value)"), typing);
await R("H4 action from onFlush in onInput", A("action save(v: string) { try { await gate(v) } catch (e) {} }", "", "let v = e.currentTarget.value; onFlush(() => { save(v) })"), typing);
await R("H5 action from effect via onFlush", A("action save(v: string) { try { await gate(v) } catch (e) {} }", "effect changes (draft) { let v = $0; onFlush(() => { save(v) }) }"), typing);
await R("H6 action from effect via later", A("action save(v: string) { try { await gate(v) } catch (e) {} }", "effect changes (draft) { let v = $0; burst(1, i => { save(v) }) }"), typing);
await R("H7 unrelated source while effect action in flight", M(`export default component App() {
  source draft := "a"
  source other := 0
  action save(v: string) { try { await gate(v) } catch (e) {} }
  effect changes (draft) { save($0) }
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button id="o" onClick={() => { other := o => o + 1 }}>o</button><p>{draft}|{other}</p></div>
}`), async p => { await p.fill("input", "ab"); await w(p); await p.click("#o"); await w(p); return p.textContent("p"); });
}
await h.closeBrowser();
