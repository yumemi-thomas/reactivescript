import { run, h } from "./lib.mjs";
import { createRequire } from "node:module"; import path from "node:path";
const { WebSocketServer } = createRequire(path.join(h.ws, "package.json"))("ws");
const wss = new WebSocketServer({ port: 0 }); wss.on("connection", s => s.on("message", m => { for (let i = 1; i <= +m; i++) s.send(String(i)); })); await new Promise(r => wss.on("listening", r));
const host = { "host.js": `export const socket = (n, f) => { const ws = new WebSocket("ws://127.0.0.1:" + window.wsPort); ws.onmessage = e => f(+e.data); ws.onopen = () => ws.send(String(n)); };\nexport const bottom = () => { const el = document.querySelector("#pane"); if (el) el.scrollTop = el.scrollHeight; };`, "host.d.rx": `export fn socket(n: number, f: handler (i: number) => void): void\nexport fn bottom(): void\n` };
const app = { ...host, "main.rx": `import { socket, bottom } from "./host.js"
// a chat/log pane that keeps itself scrolled to the newest line
export default component App() {
  source lines: { id: number; text: string }[] := []
  source other := 0
  count = lines.length
  effect (count) { bottom() }
  <div><button id="t" onClick={() => { socket(2000, i => { lines := l => [...l, { id: i, text: "line " + i }] }) }}>go</button><button id="o" onClick={() => { other := o => o + 1 }}>o</button><p>{count}|{other}</p>
  <div id="pane" style="height:200px;overflow:auto">{for l in lines { <div>{l.text}</div> }}</div></div>
}` };
for (const [init, rate] of [[null, 1], ["delete Scheduler.prototype.postTask", 1], [null, 4], ["delete Scheduler.prototype.postTask", 4]])
  await run(`log pane 2000 ws, ${init ? "no postTask" : "postTask"}, throttle ${rate}`, app, async p => {
    await p.evaluate(x => { window.wsPort = x; }, wss.address().port);
    if (rate > 1) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate });
    const t0 = Date.now(); await p.click("#t"); await p.waitForFunction(() => document.querySelector("p")?.textContent.startsWith("2000|"), null, { timeout: 25000 }).catch(() => {}); const ms = Date.now() - t0;
    await p.click("#o"); await p.waitForTimeout(200); return [await p.textContent("p"), ms];
  }, { mode: "production", init });
await h.closeBrowser(); wss.close();
