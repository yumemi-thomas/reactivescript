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
const html = p => p.innerHTML("main");
await run("host throw in apply", C("", "if ($0 == 1) { throws() }"), async p => { await p.click("#k"); await p.waitForTimeout(40); return html(p); });
await run("host throw in apply, errored prints literal", { ...host, "main.rx": C("", "if ($0 == 1) { throws() }")["main.rx"].replace("{e.message}", "E: {e.message} {String(e) ?? 1}".replace(" {String(e) ?? 1}", "")) }, async p => { await p.click("#k"); await p.waitForTimeout(40); return html(p); });
await run("badmount in setup", C("b = badmount()", ""), html);
await run("plain import throws in effect after start", C("", "start(); if ($0 == 1) { throws() }"), async p => { await p.click("#k"); await p.waitForTimeout(40); return html(p); });
await run("no keep", C("", "if ($0 == 1) { wrong() }"), async p => { await p.click("#k"); await p.waitForTimeout(40); return html(p); });
await h.closeBrowser();
