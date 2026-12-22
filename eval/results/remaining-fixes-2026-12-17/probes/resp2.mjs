// How long an unrelated click waits while an app's own finite burst runs (1 ms of effect work per update), measured in the
// page: the click is dispatched at fixed coordinates (no actionability round trips), and the page records when the event
// was made (`e.timeStamp`), when its handler ran and when the next frame came, against the time Node dispatched it. Bursts:
// 3,000 MessageChannel messages, 3,000 worker messages, 3,000 WebSocket frames from a local server. Each engine
// (RX_BROWSER=chromium|firefox|webkit), development and production, with `scheduler.postTask` and without it (WebKit
// has none). JSON lines in $OUT (default: stdout only).
import { run, h } from "./lib.mjs"; import { createRequire } from "node:module"; import path from "node:path"; import { appendFileSync } from "node:fs";
const { WebSocketServer } = createRequire(path.join(h.ws, "package.json"))("ws");
const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
wss.on("connection", s => s.on("message", m => { for (let i = 1; i <= +m; i++) s.send(String(i)); }));
await new Promise(r => wss.on("listening", r));
const port = wss.address().port;
const host = { "host.js": `
export const spin = ms => { const t = performance.now(); while (performance.now() - t < ms) {} };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => { f(e.data); if (e.data === n) c.port1.close(); }; for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const workerBurst = (n, f) => { const w = new Worker(URL.createObjectURL(new Blob(["onmessage = e => { for (let i = 1; i <= e.data; i++) postMessage(i) }"], { type: "text/javascript" }))); w.onmessage = e => { f(e.data); if (e.data === n) w.terminate(); }; w.postMessage(n); };
export const socket = (n, f) => { const ws = new WebSocket("ws://127.0.0.1:" + window.wsPort); ws.onmessage = e => { f(+e.data); if (+e.data === n) ws.close(); }; ws.onopen = () => ws.send(String(n)); };
export const mark = e => { const now = performance.timeOrigin + performance.now(); window.click ??= { stamp: performance.timeOrigin + e.timeStamp, handled: now }; requestAnimationFrame(() => { window.click.painted ??= performance.timeOrigin + performance.now(); }); };
// an ordinary task the page asked for 300 ms into the burst (a timer, a fetch's answer): how late each comes
export const started = () => { const t0 = performance.now(); window.started = performance.timeOrigin + t0;
  setTimeout(() => { window.timerLate = performance.now() - t0 - 300; }, 300);
  setTimeout(() => { const f0 = performance.now(); fetch("/favicon.ico").then(() => { window.fetchMs = performance.now() - f0; }, () => { window.fetchMs = performance.now() - f0; }); }, 1);
};
`, "host.d.rx": `export fn spin(ms: number): void
export fn burst(n: number, f: handler (i: number) => void): void
export fn workerBurst(n: number, f: handler (i: number) => void): void
export fn socket(n: number, f: handler (i: number) => void): void
export fn mark(e: any): void
export fn started(): void
` };
const N = 3000;
const main = body => ({ ...host, "main.rx": `import { spin, burst, workerBurst, socket, mark, started } from "./host.js"
export default component App() {
  source n := 0
  source m := 0
  effect (n) { spin(1) }
  <main><button id="go" onClick={() => { started(); ${body} }}>go</button><button id="other" onClick={e => { mark(e); m := v => v + 1 }}>other</button><p>{n} {m}</p></main>
}` });
const drive = async p => {
  const post = await p.evaluate(() => typeof globalThis.scheduler?.postTask === "function");
  const box = await p.locator("#other").boundingBox(), go = await p.locator("#go").boundingBox();
  await p.mouse.click(go.x + go.width / 2, go.y + go.height / 2);
  await p.waitForTimeout(300);
  const sent = Date.now();
  // CLICK=locator: Playwright's own click (actionability checks: scroll into view, hit test, stable box — each a round
  // trip through the page's main thread), as resp.mjs and composition.mjs measured; else input at fixed coordinates
  if (process.env.CLICK === "locator") await p.click("#other", { timeout: 20000 }); else await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const acked = Date.now();
  await p.waitForFunction(n => document.querySelector("p").textContent.trim() === n + " 1", N, { timeout: 30000, polling: 50 });
  await p.waitForFunction(() => window.timerLate !== undefined && window.fetchMs !== undefined, null, { timeout: 30000, polling: 50 });
  const r = await p.evaluate(() => ({ click: window.click, started: window.started, done: performance.timeOrigin + performance.now(), timerLate: window.timerLate, fetchMs: window.fetchMs }));
  return { postTask: post, timerLateMs: Math.round(r.timerLate), fetchMs: Math.round(r.fetchMs), waitMs: Math.round(r.click.handled - sent), stampToHandlerMs: Math.round(r.click.handled - r.click.stamp), paintMs: Math.round(r.click.painted - sent), ackMs: acked - sent, burstMs: Math.round(r.done - r.started) };
};
const engines = (process.env.ENGINES ?? h.engine).split(",");
if (engines.length !== 1 || engines[0] !== h.engine) throw Error("run one engine per process: RX_BROWSER=<engine>");
for (const mode of (process.env.MODES ?? "development,production").split(",")) for (const noPost of (process.env.POST ?? "with,without").split(",").map(x => x === "without")) {
  if (noPost && h.engine === "webkit") continue;   // WebKit has no postTask: its runs are the fallback already
  for (const [kind, body] of [["MessageChannel", `burst(${N}, i => { n := i })`], ["worker", `workerBurst(${N}, i => { n := i })`], ["WebSocket", `socket(${N}, i => { n := i })`]]) {
    const init = `window.wsPort = ${port};${noPost ? " if (globalThis.Scheduler) delete Scheduler.prototype.postTask;" : ""}`;
    const r = await run(`${h.engine} ${kind}${noPost ? " no postTask" : ""}`, main(body), drive, { mode, init });
    if (process.env.OUT) appendFileSync(process.env.OUT, JSON.stringify({ engine: h.engine, click: process.env.CLICK ?? "mouse", mode, kind, noPost, ...(r.out ?? r) }) + "\n");
  }
}
await h.closeBrowser(); wss.close();
