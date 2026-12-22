import { run, h } from "./lib.mjs"; import { readFileSync, writeFileSync } from "node:fs";
const W = "out/ws/node_modules/@reactivescript/runtime/dist/web.js"; const old = readFileSync(W, "utf8");
writeFileSync(W, old.replace("ended = { last };", "ended = { last }; (globalThis.zz ??= []).push('ended ' + JSON.stringify(last));").replace("const v = props.when;\n      open", "const v = props.when; (globalThis.zz ??= []).push('when ' + JSON.stringify(v));\n      open"));
try {
const app = editor => ({ "host.js": "window.gates=[]; export const gate = () => new Promise(r => gates.push(r)); export const note = x => { (window.zz ??= []).push('note ' + x) };", "host.d.rx": "export fn gate(): Promise<void>\nexport fn note(x: any): void", "main.rx": `import { gate, note } from "./host.js"
component Editor(props: { note: { id: number } }) {
  action send() { try { await gate() } catch (e) {}; note(peek(props.note.id)) }
  <button id="s" onClick={send}>a</button>
}
export default component App() {
  source cur: { id: number } | null := { id: 1 }
  <div><button id="switch" onClick={() => { cur := { id: 2 } }}>2</button><button id="close" onClick={() => { cur := null }}>x</button>{if cur { ${editor} }}</div>
}` });
for (const ed of ["<Editor note={cur} />", "<Editor key={cur.id} note={cur} />"]) for (const start of [true, false]) await run(ed + start, app(ed), async p => { await p.click("#s"); if (!start) await p.evaluate(() => gates[0]()); for (const m of ["close", "switch"]) { await p.click("#" + m); await p.waitForTimeout(40); } await p.evaluate(() => gates[0]()); await p.waitForTimeout(50); return p.evaluate(() => zz); });
} finally { writeFileSync(W, old); }
await h.closeBrowser();
