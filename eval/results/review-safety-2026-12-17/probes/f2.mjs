import { run, h } from "./lib.mjs";
// stage 2: what a component was given, used after a wait; a narrowed region once it is gone
const host = { "host.js": `window.saves = []; window.gates = []; window.log = [];
export const check = b => new Promise((r, j) => window.gates.push({ ok: () => r(b), no: () => j(Error("no")) }));
export const save = async (id, body) => { window.saves.push([id, body]); };
export const note = x => { window.log.push(x); };
export const later = f => { window.gates.push({ ok: f }); };`, "host.d.rx": `export fn check(b: string): Promise<string>
export fn save(id: number, body: string): Promise<void>
export fn note(x: any): void
export fn later(f: handler () => void): void` };
const app = (body, use, extra = "") => ({ ...host, "main.rx": `import { check, save, note, later } from "./host.js"
component Editor(props: { note: { id: number; body: string }; saved: (id: number) => void; failed: (id: number) => void }) {
  source draft := peek(props.note.body)
  ${extra}
  action send() { ${body} }
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button id="s" onClick={send}>save {props.note.id}</button></div>
}
export default component App() {
  source cur: { id: number; body: string } | null := { id: 1, body: "one" }
  source msg := "-"
  source n := 0
  action saved(id: number) { msg := "saved " + id }
  action failed(id: number) { msg := "failed " + id }
  <div><p>{msg}</p><button id="switch" onClick={() => { cur := { id: 2, body: "two" } }}>2</button><button id="same" onClick={() => { cur := { id: 1, body: "one again" } }}>1</button>
  <button id="close" onClick={() => { cur := null }}>x</button><button id="other" onClick={() => { n := v => v + 1 }}>{n}</button>${use}</div>
}` });
const uses = { keyed: "{if cur { <Editor key={cur.id} note={cur} saved={saved} failed={failed} /> }}", unkeyed: "{if cur { <Editor note={cur} saved={saved} failed={failed} /> }}", row: "{if cur { {for c in [cur] { <Editor note={c} saved={saved} failed={failed} /> }} }}" };
const taken = `let id = props.note.id; try { let ok = await check(draft); await save(id, ok); props.saved(id) } catch (e) { props.failed(id) }`;
const livePeek = `try { let ok = await check(draft); await save(peek(props.note.id), ok); props.saved(peek(props.note.id)) } catch (e) { props.failed(peek(props.note.id)) }`;
const bodies = { taken, peek: livePeek, timer: `let d = draft; later(() => { save(props.note.id, d); props.saved(props.note.id) })` };
const cleanup = "effect (props.note.id) { cleanup { note(\"bye \" + props.note.id) } }";
const drive = (moves, end) => async p => { await p.fill("input", "DRAFT"); await p.click("#s"); await p.waitForTimeout(20); for (const m of moves) { await p.click("#" + m); await p.waitForTimeout(30); } await p.evaluate(e => window.gates[0][e](), end); await p.waitForTimeout(40); await p.click("#other"); await p.waitForTimeout(20);
  return [await p.evaluate(() => window.saves), await p.textContent("p"), await p.textContent("#other"), await p.evaluate(() => window.log)]; };
const only = process.argv[2];
for (const mode of ["development", "production"]) for (const [b, body] of Object.entries(bodies)) for (const [u, use] of Object.entries(uses)) for (const moves of [[], ["switch"], ["close"], ["same"], ["close", "switch"]]) for (const end of b === "timer" ? ["ok"] : ["ok", "no"])
  if (!only || `${b} ${u}`.includes(only)) await run(`${b} ${u} ${moves.join("+") || "stay"} ${end}`, app(body, use), drive(moves, end), { mode });
for (const mode of ["development", "production"]) await run("cleanup reads the note", app(taken, uses.unkeyed, cleanup), drive(["switch", "close"], "ok"), { mode });
await h.closeBrowser();
