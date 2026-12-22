// feedback: fallback schedulers, throttle, heavier work, unrelated button alive
import { run, h } from "./lib.mjs";
const host = { "host.js": `window.log = 0; window.ticks = 0; window.cost = 0;
export const note = s => { window.log++; const t = performance.now(); while (performance.now() - t < window.cost); };
export const tick = () => { window.last = performance.now(); if (++window.ticks > 5e6) throw Error("watchdog"); };
export const work = (n, f) => { const w = new Worker(URL.createObjectURL(new Blob(["for (let i = 1; i <= " + n + "; i++) postMessage(i);"]))); w.onmessage = e => f(e.data); };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => f(e.data); for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const cached = async i => i;
export const list = n => Array.from({ length: n }, (_, i) => i + 1);
`, "host.d.rx": `export fn note(s: any): void
export fn tick(): void
export fn work(n: number, f: handler (i: number) => void): void
export fn burst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export pure fn list(n: number): number[]
` };
const main = b => ({ ...host, "main.rx": `import { note, tick, work, burst, cached, list } from "./host.js"\nexport default component App() {
  source done := 0
  source other := 0
  effect (done) { note($0) }
  <div><button id="t" onClick={() => { ${b} }}>go</button><button id="o" onClick={() => { other := o => o + 1 }}>o</button><p>{done}|{other}</p></div>
}` });
const kill = { post: "delete Scheduler.prototype.postTask; ", none: "delete Scheduler.prototype.postTask; delete window.MessageChannel0;" };
const drive = (n, cost) => async p => { await p.evaluate(c => { window.cost = c; }, cost); const has = await p.evaluate(() => !!globalThis.scheduler?.postTask); const t0 = Date.now(); await p.click("#t"); await p.waitForFunction(n => document.querySelector("p")?.textContent.startsWith(n + "|"), n, { timeout: 15000 }).catch(() => {}); const ms = Date.now() - t0; await p.click("#o"); await p.waitForTimeout(100); return { postTask: has, p: await p.textContent("p"), applied: await p.evaluate(() => window.log), ms }; };
const A = `for (let i of list(N)) { let x = await cached(i) catch (e) => 0; onFlush(() => { done := x }) }`;
for (const mode of ["production"]) for (const init of [null, "delete Scheduler.prototype.postTask"]) {
  console.log("--", mode, init ?? "postTask");
  const o = { mode, init };
  await run("worker 3000 cost0", main("work(3000, i => { done := i })"), drive(3000, 0), o);
  await run("worker 3000 cost1ms", main("work(3000, i => { done := i })"), drive(3000, 1), o);
  await run("MessageChannel 3000 cost0", main("burst(3000, i => { done := i })"), drive(3000, 0), o);
  await run("MessageChannel 3000 cost1ms", main("burst(3000, i => { done := i })"), drive(3000, 1), o);
  await run("cached 1500 cost0", main(A.replace("N", 1500)), drive(1500, 0), o);
  await run("cached 1500 cost1ms", main(A.replace("N", 1500)), drive(1500, 1), o);
}
await h.closeBrowser();
