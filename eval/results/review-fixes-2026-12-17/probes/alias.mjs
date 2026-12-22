import { run, h } from "./lib.mjs";
const host = { "host.js": `const w = globalThis; w.gates ??= []; w.log ??= []; export const gate = () => new Promise(r => w.gates.push(r)); export const save = (id, b) => { w.log.push(id + ":" + b); };`,
  "host.d.rx": "export fn gate(): Promise<void>\nexport fn save(id: number, b: string): void\n" };
const app = body => ({ ...host, "main.rx": `import { gate, save } from "./host.js"
component Editor(props: { note: { id: number; body: string } }) {
  source draft := peek(props.note.body)
  action send() { ${body} }
  <button id="s" onClick={() => { send() }}>{draft}</button>
}
export default component App() {
  source n := { id: 1, body: "one" }
  <div><button id="x" onClick={() => { n := { id: 2, body: "two" } }}>x</button><Editor note={n} /></div>
}` });
const drive = async p => { await p.click("#s"); await p.waitForTimeout(30); await p.click("#x"); await p.waitForTimeout(30); await p.evaluate(() => gates.shift()()); await p.waitForTimeout(50); return p.evaluate(() => log); };
for (const [n, b] of [["let p = props.note", "let p = props.note; try { await gate() } catch (e) {}\n save(p.id, draft)"], ["let p = props", "let p = props; try { await gate() } catch (e) {}\n save(p.note.id, draft)"], ["let i = props.note.id", "let i = props.note.id; try { await gate() } catch (e) {}\n save(i, draft)"]])
  for (const mode of ["development", "production"]) await run(n, app(b), drive, { mode });
await h.closeBrowser();
