import { run, h } from "./lib.mjs";
const app = view => ({ "main.rx": `component Ed(props: { note: { id: number; body: string } }) { source draft := peek(props.note.body)
  <input value={draft} onInput={e => { draft := e.currentTarget.value }} /> }
export default component App() {
  source cur: { id: number; body: string } := { id: 1, body: "one" }
  <div><button id="switch" onClick={() => { cur := { id: 2, body: "two" } }}>2</button>${view}</div>
}` });
for (const v of ["<Ed note={cur} />", "<Ed key={cur.id} note={cur} />", "{for c in [cur] { <Ed note={c} /> }}", "{for id in [cur.id] { <Ed note={cur} /> }}"]) await run(v, app(v), async p => { await p.fill("input", "DRAFT"); await p.click("#switch"); await p.waitForTimeout(50); return p.inputValue("input"); });
await h.closeBrowser();
