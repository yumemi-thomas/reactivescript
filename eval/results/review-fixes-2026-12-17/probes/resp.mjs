// how soon an unrelated button answers while a slow finite burst runs (1 ms of work per update)
import { run, h } from "./lib.mjs";
const host = { "host.js": `export const spin = ms => { const t = performance.now(); while (performance.now() - t < ms) {} };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => { f(e.data); if (e.data === n) c.port1.close(); }; for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const workerBurst = (n, f) => { const w = new Worker(URL.createObjectURL(new Blob(["onmessage = e => { for (let i = 1; i <= e.data; i++) postMessage(i) }"], { type: "text/javascript" }))); w.onmessage = e => { f(e.data); if (e.data === n) w.terminate(); }; w.postMessage(n); };
export const cached = async i => i;
export const list = n => Array.from({ length: n }, (_, i) => i + 1);`, "host.d.rx": `export fn spin(ms: number): void
export fn burst(n: number, f: handler (i: number) => void): void
export fn workerBurst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export pure fn list(n: number): number[]
` };
const main = body => ({ ...host, "main.rx": `import { spin, burst, workerBurst, cached, list } from "./host.js"
export default component App() {
  source n := 0
  source m := 0
  effect (n) { spin(1) }
  <main><button id="go" onClick={() => { ${body} }}>go</button><button id="other" onClick={() => { m := v => v + 1 }}>other</button><p>{n} {m}</p></main>
}` });
const drive = n => async p => {
  const post = await p.evaluate(() => typeof globalThis.scheduler?.postTask === "function");
  const t0 = Date.now(); await p.click("#go"); await p.waitForTimeout(300);
  const t1 = Date.now(); let answered = -1; try { await p.click("#other", { timeout: 20000 }); await p.waitForFunction(() => document.querySelector("p").textContent.trim().endsWith(" 1"), null, { timeout: 20000 }); answered = Date.now() - t1; } catch {}
  await p.waitForFunction(n => document.querySelector("p").textContent.trim().startsWith(n + " "), n, { timeout: 30000 }).catch(() => {});
  return { postTask: post, otherAnsweredMs: answered, doneMs: Date.now() - t0, p: await p.textContent("p") };
};
for (const mode of ["development", "production"]) for (const init of [undefined, "delete Scheduler.prototype.postTask"]) for (const [k, b, n] of [["MessageChannel 3000", "burst(3000, i => { n := i })", 3000], ["worker 3000", "workerBurst(3000, i => { n := i })", 3000], ["cached 1500", "for (let i of list(1500)) { let x = await cached(i) catch (e) => 0; onFlush(() => { n := x }) }", 1500]])
  await run(`${k}${init ? " no postTask" : ""}`, main(b), drive(n), { mode, init });
await h.closeBrowser();
