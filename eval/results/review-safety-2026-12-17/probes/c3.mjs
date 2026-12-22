import { chk, clean } from "./lib.mjs";
const host = { "host.js": "", "host.d.rx": `export fn save(id: number, body: string): Promise<void> rejects(Error)
export fn wait(): Promise<void>
export fn later(f: handler () => void): void
export pure fn defer(run: handler (...args: any[]) => void) instantiates
export pure fn debounce(run: handler (e: any) => void, ms: number): handler (e: any) => void instantiates
export pure fn compute(x: number): number` };
const t = (n, src) => { const r = chk(n, { ...host, "main.rx": `import { save, wait, later, defer, debounce, compute } from "./host.js"\n` + src }); for (const a of r.advice) if (a.code.includes("DRAFT")) console.log("    ", a.line, a.msg.slice(0, 200)); clean(r.dir); };
// DRAFT_IDENTITY precision and recall
const ed = (decl, body, use = "<Ed note={cur} />", extra = "") => `component Ed(props: { note: { id: number; body: string }; id?: number; body?: string }) {
  ${decl}
  action send() { try { ${body} } catch (e) {} }
  ${extra}
  <div><textarea value={draft} onInput={e => { draft := e.currentTarget.value }} /><button onClick={send}>s</button></div>
}
export default component App() { source cur := { id: 1, body: "a" }
  <div><button onClick={() => { cur := { id: 2, body: "b" } }}>2</button>${use}</div> }`;
const D = "source draft := peek(props.note.body)";
t("draft: basic", ed(D, "await save(props.note.id, draft)"));
t("draft: id local", ed(D, "let id = props.note.id; await save(id, draft)"));
t("draft: body local", ed(D, "let b = draft; await save(props.note.id, b)"));
t("draft: separate props", ed("source draft := peek(props.body ?? '')", "await save(props.id ?? 0, draft)", "<Ed note={cur} id={cur.id} body={cur.body} />"));
t("draft: inline arrow handler", ed(D, "", undefined, "").replace("onClick={send}", "onClick={() => { try { await save(props.note.id, draft) } catch (e) {} }}"));
t("draft: record payload", ed(D, "await save(props.note.id, { id: props.note.id, body: draft }.body)"));
t("draft: keyed", ed(D, "await save(props.note.id, draft)", "<Ed key={cur.id} note={cur} />"));
t("draft: for", ed(D, "await save(props.note.id, draft)", "{for c in [cur] { <Ed note={c} /> }}"));
t("draft: static only entity", ed(D, "await save(props.note.id, draft)").replace('<button onClick={() => { cur := { id: 2, body: "b" } }}>2</button>', "").replace("source cur := ", "cur = "));
t("draft: reconciled effect", ed(D, "await save(props.note.id, draft)", undefined, "effect changes (props.note.id) { draft := peek(props.note.body) }"));
// events
const ev = (decl, body) => `export default component App() { source out := ""
  ${decl}
  <input onInput={e => { ${body} }} /> }`;
t("event: helper closure", ev("send = debounce(e => { out := e.currentTarget.value }, 5)", "send(e)"));
t("event: alias", ev("send = debounce(e => { out := e.currentTarget.value }, 5)", "let x = e; send(x)"));
t("event: wrapped record", ev("send = debounce(e => { out := e.ev.currentTarget.value }, 5)", "send({ ev: e })"));
t("event: later closure helper", ev("action read(e: any) { out := e.currentTarget.value }", "later(() => { read(e) })"));
t("event: after await to helper", ev("action read(e: any) { out := e.currentTarget.value }", "try { await wait() } catch (x) {}; read(e)"));
t("event: stored in source", ev("source last: any := null\n  action read() { out := last.currentTarget.value }", "last := e"));
t("event: after-wait preventDefault", ev("", "try { await wait() } catch (x) {}; e.preventDefault()"));
t("event: after-wait helper preventDefault", ev("action stop(e: any) { try { await wait() } catch (x) {}; e.stopPropagation() }", "stop(e)"));
