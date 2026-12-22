import { run, h } from "./lib.mjs";
const host = { "host.js": "window.ticks = 0; export const tick = () => { if (++window.ticks > 5e6) throw Error('watchdog'); };", "host.d.rx": "export fn tick(): void" };
const main = b => ({ ...host, "main.rx": `import { tick } from "./host.js"
component C(props: { n: number; up: () => void }) { effect (props.n) { tick(); onFlush(() => { props.up() }) }
 <p>{props.n}</p> }
export default component App() {
  source n := 0
  source m := 0
  ${b} }` });
const drive = async p => { await p.waitForTimeout(200); const a = await p.evaluate(() => window.ticks); await p.waitForTimeout(200); return [a, await p.evaluate(() => window.ticks)]; };
for (const mode of ["development", "production"]) {
  const t0 = Date.now();
  await run("ping-pong loop", main("effect (n) { tick(); m := v => v + 1 }\n  effect (m) { tick(); n := v => v + 1 }\n  <p>{n}</p>"), drive, { mode });
  await run("prop onFlush loop", main("<C n={n} up={() => { n := v => v + 1 }} />"), drive, { mode });
  console.log(Date.now() - t0, "ms both");
}
await h.closeBrowser();
