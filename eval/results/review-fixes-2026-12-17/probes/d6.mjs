// 6b: DRAFT_IDENTITY: a row over one identity of the editor's entity is a key; p36's shape keeps its advice
import { chk } from "./lib.mjs";
const host = { "host.js": `export const save = async (id, b) => {};`, "host.d.rx": `export fn save(id: number, body: string): Promise<void>\n` };
const P = (use, decl = "") => ({ ...host, "main.rx": `import { save } from "./host.js"
type Note = { id: number; body: string }
component Ed(props: { note: Note }) {
  source draft := peek(props.note.body)
  action go() { try { await save(props.note.id, draft) } catch (e) {} }
  <div><input onInput={e => { draft := e.currentTarget.value }} /><button onClick={() => { go() }}>s</button></div>
}
export default component App() {
  source cur: Note := { id: 1, body: "one" }
  source other: Note := { id: 9, body: "x" }
  source ids := [1, 2]
  ${decl}
  <div><button onClick={() => { cur := { id: 2, body: "two" } }}>2</button><button onClick={() => { other := { id: 8, body: "y" } }}>o</button>${use}</div>
}` });
for (const [n, u, d] of [
  ["advice  unkeyed (p36)", "<Ed note={cur} />"],
  ["quiet   key={cur.id}", "<Ed key={cur.id} note={cur} />"],
  ["quiet   for id in [cur.id]", "{for id in [cur.id] { <Ed note={cur} /> }}"],
  ["quiet   for id in [cur.id], nested div", "{for id in [cur.id] { <div><Ed note={cur} /></div> }}"],
  ["advice  for k in [cur] (a record: one object)", "{for k in [cur] { <Ed note={cur} /> }}"],
  ["advice  for id in [cur.id] around another entity", "{for id in [cur.id] { <Ed note={other} /> }}"],
  ["advice  for id in [n] (an equation of the id: not followed, conservative)", "{for id in [n] { <Ed note={cur} /> }}", "n = cur.id"],
]) chk(n, P(u, d));
