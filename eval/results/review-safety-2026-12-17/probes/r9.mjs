// reruns, partial setup, hosts that fail; SSR acquisitions; seeded/constant; cleanup that writes its input; event escapes
import { run, h } from "./lib.mjs";
const host = { "host.js": `
const w = globalThis; w.live ??= 0; w.opened ??= 0; w.calls ??= 0; w.log ??= []; w.gates ??= [];
export const start = () => { w.live++; w.opened++; return () => { w.live--; w.calls++; }; };
export const throws = () => { w.live++; throw new Error("half made"); };
export const wrong = () => 5;
export const note = s => { w.log.push(String(s)); };
export const gate = t => { w.log.push("ask " + t); return new Promise((res, rej) => w.gates.push({ res, rej })); };
export const mount = start;
export const badmount = () => { throw new Error("no device"); };
`, "host.d.rx": `export fn start(): cleanup () => void
export fn throws(): cleanup () => void
export fn wrong(): cleanup () => void
export fn note(s: any): void
export fn gate(t: string): Promise<string> rejects(Error)
export fn mount(): cleanup () => void instantiates
export fn badmount(): cleanup () => void instantiates
` };
const M = m => ({ ...host, "main.rx": `import { start, throws, wrong, note, gate, mount, badmount } from "./host.js"\n` + m });
const C = (setup, eff, hand = "") => M(`component C(props: { k: number }) {
  ${setup}
  effect (props.k) { ${eff} }
  <div><button id="h" onClick={() => { ${hand} }}>h</button>{props.k}</div>
}
export default component App() {
  source k := 0
  source open := true
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button><button id="x" onClick={() => { open := false }}>x</button>
  {errored fallback(e) { <p id="err">{e.message}</p> } { if open { <C k={k} /> } }}</main>
}`);
const L = p => p.evaluate(() => [live, opened, calls].join("/"));
const steps = (...ids) => async p => { const o = [await L(p)]; for (const i of ids) { await p.click("#" + i, { timeout: 800 }).catch(() => o.push("no#" + i)); await p.waitForTimeout(40); o.push(i + " " + await L(p)); } o.push(await p.evaluate(() => log.join(","))); o.push(await p.textContent("main")); return o; };
for (const mode of ["development", "production"]) {
const R = (n, f, d, o) => run(n, f, d, { mode, ...o });
await R("setup acquires then fails", C("a = mount()\n  b = badmount()", ""), steps("x"));
await R("apply acquires then acquisition throws", C("", "start(); if ($0 == 1) { throws() }"), steps("k", "x"));
await R("apply returns wrong type", C("", "if ($0 == 1) { wrong() }"), steps("k"));
await R("rapid reruns same tick", C("", "start(); start()"), async p => { await p.evaluate(() => { const b = document.querySelector("#k"); for (let i = 0; i < 20; i++) b.click(); }); await p.waitForTimeout(60); const a = await L(p); await p.click("#x"); await p.waitForTimeout(40); return [a, await L(p)]; });
await R("held: rerun while pending answer", C("", "start()", 'try { await gate("a") } catch (e) {}'), steps("h", "k", "x"));
await R("rejecting action, finally releases, closed", C("", "", 'let s = start(); try { await gate("a") } catch (e) { note("caught") } finally { s() }'), async p => { await p.click("#h"); await p.click("#x"); await p.waitForTimeout(30); const a = await L(p); await p.evaluate(() => gates[0].rej(new Error("no"))); await p.waitForTimeout(30); return [a, await L(p), await p.evaluate(() => log.join(","))]; });
}
// the server: a setup acquisition
{ const { proj } = await import("./lib.mjs"); const dir = proj(M(`component C() { a = mount()
  <i>c</i> }
export default component App() { <main><C /></main> }`)); const r = new h.Runner(dir, "main.rx", true); globalThis.live = 0; globalThis.opened = 0; globalThis.calls = 0; const s = await r.ssr("/", { wait: 300 }); console.log("SSR setup acquisition:", s.text, s.error?.message, [globalThis.live, globalThis.opened, globalThis.calls].join("/")); await r.close(); }
await h.closeBrowser(); process.exit(0);
