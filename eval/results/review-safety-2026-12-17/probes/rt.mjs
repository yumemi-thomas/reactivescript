// runtime cost of the effect wrapper: 2,000 effects, 200 changed rounds
import { run, h } from "./lib.mjs";
const f = { "host.js": "export const z = () => {};", "host.d.rx": `export fn z(): void`, "main.rx": `import { z } from "./host.js"
component C(props: { k: number }) { effect (props.k) { z() }
 <i>{props.k}</i> }
export default component App() { source k := 0
  source ids := [0]
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button><button id="m" onClick={() => { ids := [...ids, ...ids.map(i => i + ids.length)] }}>m</button>{for i in ids { <C k={k} /> }}</main> }` };
await run("effects", f, async p => p.evaluate(async () => { const m = document.querySelector("#m"), k = document.querySelector("#k"); for (let i = 0; i < 11; i++) { m.click(); await new Promise(r => setTimeout(r, 0)); } const t = []; for (let i = 0; i < 60; i++) { const s = performance.now(); k.click(); await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); t.push(performance.now() - s); } t.sort((a, b) => a - b); return { rows: document.querySelectorAll("i").length, medianMs: +t[30].toFixed(2), p90: +t[54].toFixed(2) }; }), { mode: "production" });
await h.closeBrowser();
