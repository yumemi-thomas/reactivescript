// genuine loops, fallback schedulers and throttle; remount loops. The host stops them after 4 s so the page can answer
import { run, h } from "./lib.mjs";
const host = { "host.js": `window.ticks = 0; window.t0 = performance.now(); window.dead = false;
export const tick = () => { window.ticks++; if (performance.now() - window.t0 > 9000) { window.dead = true; return false; } window.last = performance.now(); return true; };
export const cached = async i => i;`, "host.d.rx": `export fn tick(): boolean
export fn cached(i: number): Promise<number>
` };
const loops = {
  "keyed remount via prop action": `component K(props: { up: () => void }) { effect () { if (tick()) { props.up() } }
  <i>k</i> }
export default component App() { source n := 0
  source shown := false
  <div><button id="t" onClick={() => { shown := true }}>go</button>{if shown { <K key={n} up={() => { n := v => v + 1 }} /> }}{n}</div> }`,
  "keyed remount via onFlush": `component K(props: { up: () => void }) { effect () { if (tick()) { onFlush(() => { props.up() }) } }
  <i>k</i> }
export default component App() { source n := 0
  source shown := false
  <div><button id="t" onClick={() => { shown := true }}>go</button>{if shown { <K key={n} up={() => { n := v => v + 1 }} /> }}{n}</div> }`,
  "keyed remount via cached await": `component K(props: { up: () => void }) { action go() { try { let x = await cached(1); if (tick()) { props.up() } } catch (e) {} }
  effect () { go() }
  <i>k</i> }
export default component App() { source n := 0
  source shown := false
  <div><button id="t" onClick={() => { shown := true }}>go</button>{if shown { <K key={n} up={() => { n := v => v + 1 }} /> }}{n}</div> }`,
  "onSettled remount": `component K(props: { up: () => void }) { effect () { onSettled(() => { if (tick()) { props.up() } }) }
  <i>k</i> }
export default component App() { source n := 0
  source shown := false
  <div><button id="t" onClick={() => { shown := true }}>go</button>{if shown { <K key={n} up={() => { n := v => v + 1 }} /> }}{n}</div> }`,
  "growing rows": `component K(props: { up: () => void }) { effect () { if (tick()) { onFlush(() => { props.up() }) } }
  <i>k</i> }
export default component App() { source xs: number[] := []
  <div><button id="t" onClick={() => { xs := [1] }}>go</button>{for x in xs { <K up={() => { xs := v => [...v, v.length + 1] }} /> }}</div> }`,
  "plain effect onFlush (control)": `component C(props: { n: number; up: () => void }) { effect (props.n) { if ($0 > 0 && tick()) { onFlush(() => { props.up() }) } }
  <p>{props.n}</p> }
export default component App() { source n := 0
  <div><button id="t" onClick={() => { n := 1 }}>go</button><C n={n} up={() => { n := v => v + 1 }} /></div> }`,
};
for (const [n, b] of Object.entries(loops)) for (const mode of ["development", "production"]) for (const init of mode === "production" ? [null, "delete Scheduler.prototype.postTask"] : [null])
  if (!process.argv[2] || n.includes(process.argv[2])) await run(`${n}${init ? " (no postTask)" : ""}`, { ...host, "main.rx": `import { tick, cached } from "./host.js"\n` + b }, async p => { await p.evaluate(() => { window.t0 = performance.now(); document.querySelector("#t").click(); setTimeout(() => { window.free = performance.now() - window.t0; }, 0); }); await p.waitForTimeout(7000); return p.evaluate(() => ({ ticks: window.ticks, hostHadToStopIt: window.dead, blockedMs: Math.round(window.free) })); }, { mode, init });
await h.closeBrowser();
