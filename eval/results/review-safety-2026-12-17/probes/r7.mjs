import { run, h } from "./lib.mjs";
const old = process.env.RXC_NAME?.includes("f9ff");
const host = { "host.js": `
window.log = []; window.gates = [];
export const note = s => { window.log.push(String(s)); };
export const gate = t => { window.log.push("ask " + t); return new Promise((res, rej) => window.gates.push({ res, rej })); };
export const work = (n, f) => { const w = new Worker(URL.createObjectURL(new Blob(["for (let i = 1; i <= " + n + "; i++) { let x = 0; for (let k = 0; k < 200; k++) x += Math.sqrt(k * i); postMessage(i); }"]))); w.onmessage = e => f(e.data); };
export const socket = (n, f) => { const ws = new WebSocket("ws://127.0.0.1:" + window.wsPort); ws.onmessage = e => f(+e.data); ws.onopen = () => ws.send(String(n)); };
export const cached = async i => i;
export const list = n => Array.from({ length: n }, (_, i) => i + 1);
`, "host.d.rx": `export fn note(s: any): void
export fn gate(t: string): Promise<string> rejects(Error)
export fn work(n: number, f: handler (i: number) => void): void
export fn socket(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export pure fn list(n: number): number[]
` };
const main = b => ({ ...host, "main.rx": `import { note, work, socket, cached, list } from "./host.js"
export default component App() {
  source done := 0
  source other := 0
  effect (done) { note($0) }
  <div><button id="t" onClick={() => { ${b} }}>go</button><button id="o" onClick={() => { other := o => o + 1 }}>o</button><p>{done}|{other}</p></div>
}` });
import { createRequire } from "node:module"; import path from "node:path"; const { WebSocketServer } = createRequire(path.join(h.ws, "package.json"))("ws");
const wss = new WebSocketServer({ port: 0 }); wss.on("connection", s => s.on("message", m => { for (let i = 1; i <= +m; i++) s.send(String(i)); })); await new Promise(r => wss.on("listening", r));
const drive = async p => { await p.evaluate(x => { window.wsPort = x; }, wss.address().port); await p.click("#t"); await p.waitForTimeout(1500); await p.click("#o"); await p.waitForTimeout(60); const t = await p.textContent("p"); return [t, (await p.evaluate(() => window.log)).length]; };
for (const mode of ["development", "production"]) {
  await run("worker progress 5000", main("work(5000, i => { done := i })"), drive, { mode });
  await run("websocket replay 5000", main("socket(5000, i => { done := i })"), drive, { mode });
  await run("finite import loop, 1500 cached items", main("for (let i of list(1500)) { let x = await cached(i) catch (e) => 0; onFlush(() => { done := x }) }"), drive, { mode });
}
await h.closeBrowser(); wss.close();
