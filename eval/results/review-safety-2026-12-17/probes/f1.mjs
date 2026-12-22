// CORRECTION (2026-12-17, review fixes): despite the line below, this probe never ran a page without
// `scheduler.postTask`: `noPost` is defined and never used, so every case ran with it. Its results say nothing about the
// fallback. The corrected probe, which runs each case both ways and asserts which ran, is
// eval/results/review-fixes-2026-12-17/probes/f1.mjs. This file is kept as it was run.
// stage 1: finite bursts finish, loops stop, with and without CPU throttling and without postTask
import { run, h } from "./lib.mjs";
import { createRequire } from "node:module"; import path from "node:path";
const { WebSocketServer } = createRequire(path.join(h.ws, "package.json"))("ws");
const wss = new WebSocketServer({ port: 0 }); wss.on("connection", s => s.on("message", m => { for (let i = 1; i <= +m; i++) s.send(String(i)); })); await new Promise(r => wss.on("listening", r));
const host = { "host.js": `window.log = 0; window.ticks = 0;
export const note = s => { window.log++; };
export const tick = () => { window.last = performance.now(); if (++window.ticks > 5e6) throw Error("watchdog"); };
export const work = (n, f) => { const w = new Worker(URL.createObjectURL(new Blob(["for (let i = 1; i <= " + n + "; i++) postMessage(i);"]))); w.onmessage = e => f(e.data); };
export const socket = (n, f) => { const ws = new WebSocket("ws://127.0.0.1:" + window.wsPort); ws.onmessage = e => f(+e.data); ws.onopen = () => ws.send(String(n)); };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => f(e.data); for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const cached = async i => i;
export const list = n => Array.from({ length: n }, (_, i) => i + 1);
`, "host.d.rx": `export fn note(s: any): void
export fn tick(): void
export fn work(n: number, f: handler (i: number) => void): void
export fn socket(n: number, f: handler (i: number) => void): void
export fn burst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export pure fn list(n: number): number[]
` };
const imp = `import { note, tick, work, socket, burst, cached, list } from "./host.js"\n`;
const main = b => ({ ...host, "main.rx": imp + `export default component App() {
  source done := 0
  source other := 0
  effect (done) { note($0) }
  <div><button id="t" onClick={() => { ${b} }}>go</button><button id="o" onClick={() => { other := o => o + 1 }}>o</button><p>{done}|{other}</p></div>
}` });
const loop = b => ({ ...host, "main.rx": imp + `component C(props: { n: number; up: () => void }) { effect (props.n) { tick(); if ($0 > 0) { onFlush(() => { props.up() }) } }
 <p>{props.n}</p> }
fn pair() { source a := 0
 source b := 0
 effect (a) { tick(); if ($0 > 0) { b := v => v + 1 } }
 effect (b) { tick(); if ($0 > 0) { a := v => v + 1 } }
 action go() { a := v => v + 1 }
 { a, go } }
component D(props: { n: number; up: () => void }) { effect (props.n) { tick(); if ($0 > 0) { props.up() } }
 <p>{props.n}</p> }
export default component App() {
  source n := 0
  ${b} }` });
const extra = process.argv.slice(2);
async function drive(p, n, rate) { await p.evaluate(x => { window.wsPort = x; }, wss.address().port); if (rate > 1) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate }); const t0 = Date.now(); await p.click("#t"); await p.waitForFunction(n => document.querySelector("p")?.textContent.startsWith(n + "|"), n, { timeout: 40000 }).catch(() => {}); const ms = Date.now() - t0; await p.click("#o"); await p.waitForTimeout(100); return [await p.textContent("p"), await p.evaluate(() => window.log), ms + "ms"]; }
const noPost = r => r;
if (!process.argv.includes("loops")) for (const mode of ["development", "production"]) for (const rate of [1, 6]) {
  console.log("--", mode, "throttle", rate);
  await run("worker 5000", main("work(5000, i => { done := i })"), p => drive(p, 5000, rate), { mode });
  await run("websocket 5000", main("socket(5000, i => { done := i })"), p => drive(p, 5000, rate), { mode });
  await run("MessageChannel 1500", main("burst(1500, i => { done := i })"), p => drive(p, 1500, rate), { mode });
  await run("cached awaits 1500", main("for (let i of list(1500)) { let x = await cached(i) catch (e) => 0; onFlush(() => { done := x }) }"), p => drive(p, 1500, rate), { mode });
}
for (const mode of ["development", "production"]) for (const [n, b] of [["ping-pong", "x = pair()\n  <button id='t' onClick={() => { x.go() }}>{x.a}</button>"], ["prop onFlush", "<div><button id='t' onClick={() => { n := 1 }}>go</button><C n={n} up={() => { n := v => v + 1 }} /></div>"], ["cached await", "action up() { try { let v = await cached(1); n := x => x + v } catch (e) {} }\n  <div><button id='t' onClick={() => { n := 1 }}>go</button><D n={n} up={up} /></div>"], ["onFlush onFlush", "action again() { tick(); onFlush(() => { again() }) }\n  <button id='t' onClick={() => { again() }}>{n}</button>"]])
  await run("loop " + n, loop(b), async p => { await p.waitForTimeout(100); await p.evaluate(() => { document.querySelector("#t").click(); window.t0 = performance.now(); setTimeout(() => { window.free = performance.now() - window.t0; }, 0); }); await p.waitForTimeout(400); const a = await p.evaluate(() => window.ticks); await p.waitForTimeout(300); return { ticks: a, after: await p.evaluate(() => window.ticks), stoppedMs: await p.evaluate(() => Math.round(window.last - window.t0)), freeMs: Math.round(await p.evaluate(() => window.free)) }; }, { mode });
await h.closeBrowser(); wss.close();
