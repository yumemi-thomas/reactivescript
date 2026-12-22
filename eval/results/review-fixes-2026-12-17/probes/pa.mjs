// PROP_AFTER_AWAIT shapes: what is refused, what is not
import { chk } from "./lib.mjs";
const host = { "host.js": `export const save=async()=>{}; export const later=f=>{}; export const open=()=>{}; export const ask=async()=>true`, "host.d.rx": `export fn save(id: number, body: string): Promise<void>
export fn later(f: handler () => void): void
export fn ask(): Promise<boolean>
export fn open(id: number): void` };
const E = (inner, top = "") => ({ ...host, "main.rx": `import { save, later, open, ask } from "./host.js"
${top}
component Ed(props: { note: { id: number; body: string }; locked: boolean; saved: (id: number) => void; pick: () => number }) {
  source draft := ""
  source busy := false
${inner}
}
export default component App() {
  source cur: { id: number; body: string } := { id: 1, body: "one" }
  source last := 0
  <div><button onClick={() => { cur := { id: 2, body: "two" } }}>2</button>{last}<Ed key={cur.id} note={cur} locked={false} saved={id => { last := id }} pick={() => cur.id} /></div>
}` });
const H = (b, pre = "") => E(`${pre}\n  <div><input onInput={e => { draft := e.currentTarget.value }} /><button onClick={async () => { ${b} }}>{draft}{busy ? "b" : ""}</button></div>`);
const A = (b, pre = "") => E(`${pre}\n  action go() { ${b} }\n  <div><input onInput={e => { draft := e.currentTarget.value }} /><button onClick={go}>{draft}{busy ? "b" : ""}</button></div>`);
const T = "try { ", C = " } catch (e) { busy := false }";
// should refuse
chk("BAD direct", A(T + "await ask(); await save(props.note.id, draft)" + C));
chk("BAD alias let n = props.note then n.id (kept → snapshot ok)", A("let n = props.note; " + T + "await ask(); await save(n.id, draft)" + C));
chk("BAD alias let p = props", A("let p = props; " + T + "await ask(); await save(p.note.id, draft)" + C));
chk("BAD template", A(T + "await ask(); await save(1, `${props.note.id}`)" + C));
chk("BAD eq alias", A(T + "await ask(); await save(nid, draft)" + C, "  nid = props.note.id"));
chk("BAD component fn helper const", A(T + "await ask(); send()" + C, "  send = () => { open(props.note.id) }"));
chk("BAD local closure before await", A("let s = () => open(props.note.id); " + T + "await ask(); s()" + C));
chk("BAD closure passed to module fn after await", A(T + "await ask(); run(() => open(props.note.id))" + C).constructor ? { ...A(T + "await ask(); run(() => open(props.note.id))" + C), "main.rx": A(T + "await ask(); run(() => open(props.note.id))" + C)["main.rx"].replace("component Ed", "fn run(f: () => void) { f() }\ncomponent Ed") } : 0);
chk("BAD module action given props", { ...A(T + "await push(props, draft)" + C), "main.rx": A(T + "await push(props, draft)" + C)["main.rx"].replace("component Ed", "action push(p: { note: { id: number } }, d: string) { await ask(); await save(p.note.id, d) }\ncomponent Ed") });
chk("BAD .then closure", A("ask().then(() => { save(props.note.id, draft) })"));
chk("BAD timer closure", A("let d = draft; later(() => { save(props.note.id, d) })"));
chk("BAD onFlush", A("let d = draft; onFlush(() => { open(props.note.id) })"));
chk("BAD finally", A("try { await ask() } catch (e) { busy := false } finally { open(props.note.id) }"));
chk("BAD in write updater after", A(T + "await ask(); draft := d => d + props.note.id" + C));
chk("BAD if cond", A(T + "await ask(); if (props.note.id == 1) { open(1) }" + C));
chk("BAD destructure", A(T + "await ask(); let { id } = props.note; open(id)" + C));
chk("BAD effect async", E("  effect (draft) { action { try { await ask(); open(props.note.id) } catch (e) {} } }\n  <p>{draft}</p>"));
chk("BAD for await loop", A("for (let i of [1,2]) { try { open(props.note.id); await ask() } catch (e) {} }"));
chk("BAD second action called after", A(T + "await ask(); await other()" + C, "  action other() { await save(props.note.id, draft) }"));
chk("BAD called twice: handler calls send() after await", H(T + "await ask(); send()" + C, "  action send() { open(props.note.id) }"));
// should accept
chk("OK snapshot", A("let id = props.note.id; " + T + "await ask(); await save(id, draft)" + C));
chk("OK callback", A(T + "await ask(); props.saved(1)" + C));
chk("OK callback optional arg", A("let id = props.note.id; " + T + "await ask(); props.saved(id)" + C));
chk("OK peek", A(T + "await ask(); if (peek(props.note.id) == 1) { open(1) }" + C));
chk("OK early return", A("if (draft == '') { try { await ask() } catch (e) {} return }; open(props.note.id)"));
chk("OK early return nl", A("if (draft == '') { try { await ask() } catch (e) {}\n return }\n open(props.note.id)"));
chk("OK else branch", A("if (draft == '') { try { await ask() } catch (e) {} } else { open(props.note.id) }"));
chk("OK throw branch", A("if (draft == '') { try { await ask() } catch (e) {}\n throw Error('x') }\n open(props.note.id)"));
chk("OK args of the await", A(T + "await save(props.note.id, draft)" + C));
chk("OK own props passed as first arg of second", A(T + "let id = props.note.id; await ask(); await other(id)" + C, "  action other(id: number) { await save(id, draft) }"));
chk("OK other() helper also called fresh & refuses?", H("send()", "  action send() { open(props.note.id) }"));
chk("OK new timer handler", A("later(() => { open(props.note.id) })"));
chk("OK callback prop getter", A(T + "await ask(); open(props.pick())" + C));
chk("OK static prop locked", A(T + "await ask(); if (!props.locked) { open(1) }" + C));
