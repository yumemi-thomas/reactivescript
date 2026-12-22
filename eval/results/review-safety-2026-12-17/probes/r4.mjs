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
for (const [n, b] of [["after", "let r = await slow(1) catch (x) => 0; e.preventDefault(); ok := true"], ["before", "e.preventDefault(); let r = await slow(1) catch (x) => 0; ok := true"]])
await R("D preventDefault " + n, M(`export default component App() {
  source ok := false
  <form action="/elsewhere" onSubmit={e => { ${b} }}><input name="q" /><button id="t">go</button><p>{ok ? "ok" : "no"}</p></form>
}`), async p => { await p.fill("input", "a"); await p.click("#t"); await w(p, 400); return [p.url().replace(/.*:\d+/, ""), await p.textContent("p")]; });
await R("D3 dataTransfer after await", M(`export default component App() {
  source n := -1
  <div id="d" onPaste={e => { let before = e.clipboardData?.items?.length ?? -9; let r = await slow(1) catch (x) => 0; n := (e.clipboardData?.items?.length ?? -9) * 100 + before }}>{n}</div>
}`), async p => { await p.evaluate(() => { const dt = new DataTransfer(); dt.setData("text/plain", "x"); document.querySelector("#d").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true })); }); await w(p, 60); return p.textContent("#d"); });
// autosave: effect launches a declared action; the user keeps typing while it is in flight
for (const kind of ["action save(v: string) { try { await gate(v) } catch (e) {} }", "action save(v: string) { try { await gate(v); saved := v } catch (e) {} }"]) for (const from of ["effect changes (draft) { save($0) }", "effect (draft) { save($0) }"])
await R("H autosave " + (kind.includes("saved") ? "writes" : "nowrite") + " " + from.slice(0, 14), M(`export default component App() {
  source draft := "a"
  source saved := ""
  ${kind}
  ${from}
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><p>{draft}|{saved}</p></div>
}`), async p => { const out = []; for (const t of ["ab", "abc", "abcd"]) { await p.fill("input", t); await w(p, 30); out.push(await p.textContent("p")); } out.push(await log(p)); await p.evaluate(() => window.gates.forEach(g => g.res("k"))); await w(p); out.push(await p.textContent("p")); return out; });
}
await h.closeBrowser();
