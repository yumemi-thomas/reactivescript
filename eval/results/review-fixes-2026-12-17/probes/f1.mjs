// C-3, corrected stage-1 probe (review fixes 2026-12-17). The earlier f1 (eval/results/review-safety-2026-12-17/probes/f1.mjs)
// defined `noPost` and never used it: it never ran a page without `scheduler.postTask`. This one runs each case with and
// without it, and asserts which one ran. Real work: 1 ms per update for the bursts, a 2,000-line WebSocket log pane that
// keeps itself scrolled at 4x CPU throttle; loops must stop. The WebSocket server listens on an ephemeral port and is closed.
import assert from "node:assert/strict";
import { run, h } from "./lib.mjs";
import { createRequire } from "node:module"; import path from "node:path";
const { WebSocketServer } = createRequire(path.join(h.ws, "package.json"))("ws");
const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" }); wss.on("connection", s => s.on("message", m => { for (let i = 1; i <= +m; i++) s.send(String(i)); })); await new Promise(r => wss.on("listening", r));
const NO_POST_TASK = "delete Scheduler.prototype.postTask";
const host = { "host.js": `window.ticks = 0;
export const spin = ms => { const t = performance.now(); while (performance.now() - t < ms) {} };
export const tick = () => { window.first ??= performance.now(); window.last = performance.now(); if (++window.ticks > 5e6) throw Error("watchdog"); };
export const work = (n, f) => { const w = new Worker(URL.createObjectURL(new Blob(["for (let i = 1; i <= " + n + "; i++) postMessage(i);"]))); w.onmessage = e => { f(e.data); if (e.data === n) w.terminate(); }; };
export const socket = (n, f) => { const ws = new WebSocket("ws://127.0.0.1:" + window.wsPort); ws.onmessage = e => { f(+e.data); if (+e.data === n) ws.close(); }; ws.onopen = () => ws.send(String(n)); };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => { f(e.data); if (e.data === n) c.port1.close(); }; for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const cached = async i => i;
export const list = n => Array.from({ length: n }, (_, i) => i + 1);
export const bottom = () => { const el = document.querySelector("#pane"); if (el) el.scrollTop = el.scrollHeight; };
`, "host.d.rx": `export fn spin(ms: number): void
export fn tick(): void
export fn work(n: number, f: handler (i: number) => void): void
export fn socket(n: number, f: handler (i: number) => void): void
export fn burst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export pure fn list(n: number): number[]
export fn bottom(): void
` };
const imp = `import { spin, tick, work, socket, burst, cached, list, bottom } from "./host.js"\n`;
const main = b => ({ ...host, "main.rx": imp + `export default component App() {
  source done := 0
  source other := 0
  effect (done) { spin(1) }
  <div><button id="t" onClick={() => { ${b} }}>go</button><button id="o" onClick={() => { other := o => o + 1 }}>o</button><p>{done}|{other}</p></div>
}` });
const pane = { ...host, "main.rx": imp + `export default component App() {
  source lines: { id: number; text: string }[] := []
  source other := 0
  count = lines.length
  effect (count) { bottom() }
  <div><button id="t" onClick={() => { socket(2000, i => { lines := l => [...l, { id: i, text: "line " + i }] }) }}>go</button><button id="o" onClick={() => { other := o => o + 1 }}>o</button><p>{count}|{other}</p>
  <div id="pane" style="height:200px;overflow:auto">{for l in lines { <div>{l.text}</div> }}</div></div>
}` };
const failures = [];
async function burstCase(name, files, n, { mode, init, rate = 1 }) {
  const out = await run(name, files, async p => {
    const post = await p.evaluate(() => typeof globalThis.scheduler?.postTask === "function");
    assert.equal(post, !init, name + ": postTask " + (init ? "should be gone" : "should be there"));
    await p.evaluate(x => { window.wsPort = x; }, wss.address().port);
    if (rate > 1) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate });
    const t0 = Date.now(); await p.click("#t");
    const ok = await p.waitForFunction(n => document.querySelector("p")?.textContent.startsWith(n + "|"), n, { timeout: 40000 }).then(() => true, () => false);
    const ms = Date.now() - t0; await p.click("#o", { timeout: 10000 }); await p.waitForTimeout(150);
    return { postTask: post, finished: ok, ms, p: await p.textContent("p") };
  }, { mode, init });
  if (!out?.out?.finished || !out.out.p.endsWith("|1") || out.problems?.length) failures.push(name + " " + mode + " " + JSON.stringify(out));
}
for (const mode of ["development", "production"]) for (const init of [null, NO_POST_TASK]) {
  const tag = init ? " (no postTask)" : " (postTask)";
  await burstCase("worker 3000 at 1 ms" + tag, main("work(3000, i => { done := i })"), 3000, { mode, init });
  await burstCase("MessageChannel 3000 at 1 ms" + tag, main("burst(3000, i => { done := i })"), 3000, { mode, init });
  await burstCase("cached awaits 1500 at 1 ms" + tag, main("for (let i of list(1500)) { let x = await cached(i) catch (e) => 0; onFlush(() => { done := x }) }"), 1500, { mode, init });
  await burstCase("WebSocket log pane 2000 at 4x" + tag, pane, 2000, { mode, init, rate: 4 });
}
const loop = b => ({ ...host, "main.rx": imp + `component C(props: { n: number; up: () => void }) { effect (props.n) { tick(); if ($0 > 0) { onFlush(() => { props.up() }) } }
 <p>{props.n}</p> }
component K(props: { up: () => void }) { effect () { tick(); onFlush(() => { props.up() }) }
 <i>k</i> }
export default component App() {
  source n := 0
  source shown := false
  ${b} }` });
for (const mode of ["development", "production"]) for (const init of [null, NO_POST_TASK]) for (const [n, b] of [
  ["prop onFlush", "<div><button id='t' onClick={() => { n := 1 }}>go</button><C n={n} up={() => { n := v => v + 1 }} /></div>"],
  ["keyed remount", "<div><button id='t' onClick={() => { shown := true }}>go</button>{if shown { <K key={n} up={() => { n := v => v + 1 }} /> }}</div>"],
]) {
  const name = `loop ${n}${init ? " (no postTask)" : " (postTask)"}`;
  const out = await run(name, loop(b), async p => {
    assert.equal(await p.evaluate(() => typeof globalThis.scheduler?.postTask === "function"), !init);
    await p.click("#t");
    const stopped = await p.waitForFunction(() => window.last && performance.now() - window.last > 300, null, { timeout: 10000, polling: 100 }).then(() => true, () => false);
    const a = await p.evaluate(() => window.ticks); await p.waitForTimeout(500);
    return { stopped, ticks: a, after: await p.evaluate(() => window.ticks), ranMs: Math.round(await p.evaluate(() => window.last - window.first)) };
  }, { mode, init });
  if (!out?.out?.stopped || out.out.after !== out.out.ticks || !out.problems?.some(x => /REACTIVE_FEEDBACK|Potential Infinite Loop/.test(x.text))) failures.push(name + " " + mode + " " + JSON.stringify(out?.out));
}
await h.closeBrowser(); await new Promise(r => wss.close(r));
console.log(failures.length ? "FAILED\n" + failures.join("\n") : "f1: every burst finished with the page answering, every loop stopped, with and without postTask");
process.exitCode = failures.length ? 1 : 0;
