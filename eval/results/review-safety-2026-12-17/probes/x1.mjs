import { run, h } from "./lib.mjs";
const host = { "host.js": `window.saves = []; window.gates = []; window.log = [];
export const check = b => new Promise(r => window.gates.push(() => r(b)));
export const save = async (id, body) => { window.saves.push([id, body]); };`, "host.d.rx": `export fn check(b: string): Promise<string>
export fn save(id: number, body: string): Promise<void>` };
const app = (body, use) => ({ ...host, "main.rx": `import { check, save } from "./host.js"
component Editor(props: { note: { id: number; body: string } }) {
  source draft := peek(props.note.body)
  action send() { ${body} }
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button id="s" onClick={send}>save</button></div>
}
export default component App() {
  source notes := [{ id: 1, body: "one" }, { id: 2, body: "two" }]
  source at := 0
  cur = notes[at]
  <div><button id="n" onClick={() => { at := 1 }}>next</button>${use}</div>
}` });
const live = `try { let ok = await check(draft); await save(props.note.id, ok) } catch (e) {}`, taken = `let id = props.note.id; try { let ok = await check(draft); await save(id, ok) } catch (e) {}`;
for (const mode of ["development", "production"]) for (const [k, use] of [["key=", "<Editor key={cur.id} note={cur} />"], ["for row", "{for n in [cur] { <Editor note={n} /> }}"], ["for over list filter", "{for n in notes.filter(n => n.id == cur.id) { <Editor note={n} /> }}"], ["unkeyed", "<Editor note={cur} />"]]) for (const [b, body] of [["id read after wait", live], ["id taken first", taken]])
await run(`${k} | ${b}`, app(body, use), async p => { await p.fill("input", "DRAFT OF ONE"); await p.click("#s"); await p.waitForTimeout(20); await p.click("#n"); await p.waitForTimeout(40); await p.evaluate(() => window.gates[0]()); await p.waitForTimeout(40); return p.evaluate(() => window.saves); }, { mode });
await h.closeBrowser();
