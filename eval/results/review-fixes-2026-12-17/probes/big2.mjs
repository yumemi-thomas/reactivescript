// cost of copying the narrowed value each time a region closes (RG-1c)
import { run, h } from "./lib.mjs";
const f = n => ({ "host.js": `export const note = x => { globalThis.noted = x }; export const make = () => ({ id: 1, rows: Array.from({ length: ${n} }, (_, i) => ({ id: i, name: "n" + i, tags: ["a", "b"], at: { x: i, y: i } })) });`, "host.d.rx": `export type Row = { id: number; name: string; tags: string[]; at: { x: number; y: number } }\nexport type Doc = { id: number; rows: Row[] }\nexport pure fn make(): Doc\nexport fn note(x: number): void\n`, "main.rx": `import { make, note, Doc } from "./host.js"
export default component App() {
  source doc: Doc | null := make()
  source open := true
  <div><button id="x" onClick={() => { doc := null }}>x</button><button id="o" onClick={() => { doc := make() }}>o</button>{if doc { <p>{doc.rows.length}</p><button id="l" onClick={() => { note(doc.id) }}>l</button> }}</div>
}` });
for (const n of [100, 5000, 20000]) await run(`close region with a handler over ${n} rows`, f(n), async p => { const out = []; for (let i = 0; i < 4; i++) { out.push(await p.evaluate(async () => { const t = performance.now(); document.querySelector("#x").click(); await new Promise(r => setTimeout(r, 0)); return +(performance.now() - t).toFixed(1); })); await p.click("#o"); await p.waitForTimeout(30); } return out; }, { mode: "production" });
await h.closeBrowser();
