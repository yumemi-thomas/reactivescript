// Advice about an action that goes wrong and says nothing (2026-12-22): a `try` that waits for nothing (AC-7), and a guess
// whose answer nothing asks for again (AC-3, AC-4). Each accepted form with the advice stands beside the ones it must leave
// alone. safety.mjs runs them by the crate and ref/, and compares the advice of the two word for word.
export const cases = [];
const API = `export error Refused()
export type Task = { id: number; title: string }
export fn saveTask(id: number, title: string): Promise<void>
export fn sureTask(id: number): Promise<void> rejects(Refused)
export fn track(name: string)
export fn later(f: () => void)
export pure fn parse(text: string): number
export pure fn fetchTask(id: number): Promise<Task>
export pure fn fetchTasks(): Promise<Task[]>
`;
const HEAD = `import { saveTask, sureTask, track, later } from "./api"
import pure { fetchTask, fetchTasks, parse } from "./api"
import type { Task } from "./api"
`;
const add = (id, advice, app, want = [], files = {}) => cases.push({ id: "unasked: " + id, want, advice, files: { "api.d.rx": API, "main.rx": HEAD + app, ...files } });

// ---- a `try` that waits for nothing
const NO_AWAIT = ["CATCH_WITHOUT_AWAIT"];
const tried = (id, advice, body, want) => add("try, " + id, advice, `export default component App() {
  source ok := false
  source n := 0
  source failure := ""
  action save() { try { ${body} } catch (e) { failure := e.message } }
  <button onClick={save}>{ok}{n}{failure}</button>
}
`, want);
tried("the call, then a write", NO_AWAIT, `saveTask(1, "x"); ok := true`);
tried("the call alone", NO_AWAIT, `saveTask(1, "x")`);
tried("two calls", NO_AWAIT, `saveTask(1, "x"); saveTask(2, "y"); ok := true`);
tried("the call given what another answers", NO_AWAIT, `saveTask(n, failure.trim())`);
tried("awaited", [], `await saveTask(1, "x"); ok := true`);
tried("another call awaited", [], `saveTask(1, "x"); await saveTask(2, "y")`);
tried("something else that can fail", [], `saveTask(1, "x"); n := parse(failure)`);
tried("a call that answers nothing", [], `track("save"); ok := true`);
tried("a call beside one that answers nothing", [], `saveTask(1, "x"); track("save")`);
tried("kept, then awaited", [], `const p = saveTask(1, "x"); ok := true; await p`);
tried("declared to reject", [], `sureTask(1); ok := true`, ["REJECTION_DROPPED"]);
add("no try: a call nobody waits for", [], `export default component App() { source ok := false
  <button onClick={() => { saveTask(1, "x"); ok := true }}>{ok}</button> }
`);
add("try in a handler", NO_AWAIT, `export default component App() { source ok := false
  source failure := ""
  <button onClick={() => { try { saveTask(1, "x"); ok := true } catch (e) { failure := e.message } }}>{ok}{failure}</button> }
`);

// ---- a guess nothing asks for again
const NO_REFRESH = ["GUESS_WITHOUT_REFRESH"];
const SAVE = `try { await saveTask(1, "x") } catch (e) { failure := e.message }`;
const page = (id, advice, { act = `guess task.title := "x"; ${SAVE}`, on = "onClick={save}", task = "task = await fetchTask(id)", more = "", view = "", params = "", top = "" }) => add("guess, " + id, advice, `${top}export default component App() {
  source id := 1
  source failure := ""
  source saved := 0
  ${task}
  ${more}
  action save(${params}) { ${act} }
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <button ${on}>{task.title}</button> }} }}
  <p>{failure}{saved}${view}</p>
}
`);
page("no refresh", NO_REFRESH, {});
page("no refresh, a source", NO_REFRESH, { task: "source task = await fetchTask(id)" });
page("no refresh, called in a handler", NO_REFRESH, { on: "onClick={() => { save() }}" });
page("no refresh, guessed whole", NO_REFRESH, { act: `guess task := t => ({ ...t, title: "x" }); ${SAVE}` });
page("no refresh, what a write moves is another", NO_REFRESH, { act: `guess task.title := "x"; ${SAVE}; saved := 1` });
page("no refresh, the handler is the action", NO_REFRESH, { act: `failure := ""`, on: `onClick={() => { guess task.title := "x"; ${SAVE} }}` });
page("refreshed", [], { act: `guess task.title := "x"; ${SAVE}; refresh task` });
page("refreshed in the try", [], { act: `guess task.title := "x"; try { await saveTask(1, "x"); refresh task } catch (e) { failure := e.message }` });
page("another is refreshed", [], { act: `guess task.title := "x"; ${SAVE}; refresh all`, more: "all = await fetchTasks()", view: "" });
page("the answer is written", [], { task: "source task = await fetchTask(id)", act: `guess task.title := "x"; ${SAVE}; task := t => ({ ...t, title: "x" })` });
page("the question moves", [], { act: `guess task.title := "x"; ${SAVE}; id := 2` });
page("the question moves, through an equation", [], { task: "key = id + 1\n  task = await fetchTask(key)", act: `guess task.title := "x"; ${SAVE}; id := 2` });
page("another action asks", [], { more: "action again() { refresh task }", act: `guess task.title := "x"; ${SAVE}; again()` });
page("the handler asks", [], { on: "onClick={() => { await save(); refresh task }}" });
page("the handler starts another", [], { more: "action again() { refresh task }", on: "onClick={() => { await save(); again() }}" });
page("a callback asks", [], { params: "done: () => void", act: `guess task.title := "x"; ${SAVE}; done()`, on: "onClick={() => { save(() => { refresh task }) }}" });
page("an effect may ask", [], { act: `guess task.title := "x"; ${SAVE}; saved := 1`, more: "effect (saved) { refresh task }" });
page("a timer starts it", [], { more: "action soon() { later(() => { save() }) }", view: "<button onClick={soon}>soon</button>" });
page("a stream", [], { task: "task = await* fetchTask(id)" });
page("a constant's guess", [], { task: "task = await fetchTask(id)\n  source open = false", act: `guess open := true; ${SAVE}`, view: "{open}" });
add("guess, a parent asks", [], `component Row(props: { id: number; onDone: () => void }) {
  source failure := ""
  task = await fetchTask(props.id)
  action save() { guess task.title := "x"; ${SAVE}; props.onDone() }
  <button disabled={pending? task} onClick={save}>{task.title}{failure}</button>
}
export default component App() { source n := 0
  {errored fallback(e) { <p>{e.message}</p> } { <div><Row id={1} onDone={() => { n := v => v + 1 }} />{n}</div> }} }
`);

// ---- a question asked again before the work it follows is done
const EARLY = ["REFRESH_TOO_EARLY"];
const STORE = `import { saveTask } from "./api"
export action put(id: number) { await saveTask(id, "x") catch (e) => null }
export fn useStore() {
  source n := 0
  action put(id: number) { await saveTask(id, "x") catch (e) => null; n := v => v + 1 }
  action look() { n := v => v + 1 }
  { n, put, look, deep: { put } }
}
`;
const early = (id, advice, body, on = "onClick={save}", want) => add("early, " + id, advice, `import { put, useStore } from "./store.rx"
export default component App() {
  source failure := ""
  all = await fetchTasks()
  one = await fetchTask(1)
  st = useStore()
  action mine() { await saveTask(2, "x") catch (e) => null }
  action save() { ${body} }
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <button ${on}>{all.length}{one.title}</button> }} }}
  <p>{failure}{st.n}</p>
}
`, want, { "store.rx": STORE });
const TRY = `try { await saveTask(1, "x") } catch (e) { failure := e.message }`;
early("nobody waits", EARLY, `saveTask(1, "x"); refresh all`);
early("nobody waits, two asked", ["REFRESH_TOO_EARLY", "REFRESH_TOO_EARLY"], `saveTask(1, "x"); refresh all; refresh one`);
early("in a handler", EARLY, "", `onClick={() => { saveTask(1, "x"); refresh all }}`);
early("after another", EARLY, `${TRY}; saveTask(2, "x"); refresh all`);
early("named, waited for later", EARLY, `try { let p = saveTask(1, "x"); refresh all; await p } catch (e) { failure := e.message }`);
early("an action here", EARLY, `mine(); refresh all`);
early("an action of a module", EARLY, `put(1); refresh all`);
early("an action of a hook", EARLY, `st.put(1); refresh all`);
early("in a record of a hook", EARLY, `st.deep.put(1); refresh all`);
early("in a branch", EARLY, `if (failure == "") { saveTask(1, "x"); refresh all }`);
early("asked first", EARLY, `refresh all; ${TRY}`);
early("asked first, in the try", EARLY, `try { refresh all; await saveTask(1, "x") } catch (e) { failure := e.message }`);
early("the function that asks", EARLY, `saveTask(1, "x"); refresh fetchTasks`);
early("asked first by the function", EARLY, `refresh fetchTask; ${TRY}`);
early("the function, once it is done", [], `${TRY}; refresh fetchTasks; refresh fetchTask`);
early("asked again by the function", [], `refresh all; ${TRY}; refresh fetchTasks`);
early("waits", [], `${TRY}; refresh all`);
early("waits for an action", [], `await st.put(1); refresh all`);
early("asked again after", [], `refresh all; ${TRY}; refresh all`);
early("asked again in finally", [], `try { refresh all; await saveTask(1, "x") } catch (e) { failure := e.message } finally { refresh all }`);
early("between two", [], `try { await saveTask(1, "x"); refresh all; await saveTask(2, "x") } catch (e) { failure := e.message }`);
early("no promise", [], `track("x"); refresh all`);
early("an action that waits for nothing", [], `st.look(); refresh all`);
early("another branch", [], `if (failure == "") { saveTask(1, "x") } else { refresh all }`);
early("another is asked for", [], `refresh one; let t = await fetchTask(2) catch (e) => null; failure := t ? t.title : ""`);
early("a closure asks", [], `saveTask(1, "x").then(() => { refresh all })`, undefined, ["PROMISE_CALLBACK"]);

// ---- a command whose declaration says what it changes, and nothing asks for that again
const STALE = ["STALE_AFTER_UPDATE"];
const ROWS = API.replace("export fn sureTask", "export fn move(id: number): Promise<Task> updates(fetchTask, fetchTasks)\nexport fn drop(id: number): void updates(fetchTasks)\nexport fn sureTask");
const stale = (id, advice, body, { on = "onClick={save}", top = "", more = "", app = "onDone={() => { n := v => v + 1 }}", files = {}, want, args = "" } = {}) => add("stale, " + id, advice, `import { move, drop } from "./api"
import { load, both } from "./load.rx"
${top}
component Row(props: { id: number; onDone: () => void }) {
  source failure := ""
  source at := 1
  ${more}
  action again() { refresh fetchTask; refresh fetchTasks }
  action save(${args}) { ${body} }
  <button ${on}>{at}{failure}</button><button onClick={again}>x</button>
}
export default component App() {
  source n := 0
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <div><Row id={1} ${app} />{n}</div> }} }}
}
`, want, { "api.d.rx": ROWS, "load.rx": `import pure { fetchTask, fetchTasks } from "./api"
export fn load(id: number) => fetchTask(id)
export fn both() => fetchTasks()
`, ...files });
const MOVE = `try { await move(1) } catch (e) { failure := e.message }`, ALL = `all = await fetchTasks()`, ONE = `source one = await fetchTask(at)`;
stale("nothing asks", STALE, MOVE);
stale("one of two", STALE, `${MOVE}; refresh fetchTask`);
stale("both", [], `${MOVE}; refresh fetchTask; refresh fetchTasks`);
stale("in finally", [], `try { await move(1) } catch (e) { failure := e.message } finally { refresh fetchTask; refresh fetchTasks }`);
stale("two commands, said for each", ["STALE_AFTER_UPDATE", "STALE_AFTER_UPDATE"], `drop(1); ${MOVE}`);
stale("in a handler", STALE, "", { on: "onClick={() => { drop(1) }}" });
stale("the handler's one expression", STALE, "", { on: "onClick={() => drop(1)}" });
stale("a handler asks", [], "", { on: "onClick={() => { drop(1); refresh fetchTasks }}" });
stale("answers here are refreshed", [], `${MOVE}; refresh one; refresh all`, { more: `${ALL}; ${ONE}` });
stale("an answer here is not", STALE, `${MOVE}; refresh all`, { more: `${ALL}; ${ONE}` });
stale("the answer is written", [], `try { one := await move(1) } catch (e) { failure := e.message }; refresh all`, { more: `${ALL}; ${ONE}` });
stale("what the question reads is written", [], `try { await move(1); at := 2 } catch (e) { failure := e.message }; refresh all`, { more: `${ALL}; ${ONE}` });
stale("the answer is used, and nothing here asks", [], `try { let t = await move(1); failure := t.title } catch (e) { failure := e.message }`);
stale("the answer is used, and an answer here is old", STALE, `try { let t = await move(1); failure := t.title } catch (e) { failure := e.message }`, { more: ALL });
stale("a prop that does not ask", STALE, `try { await move(1); props.onDone() } catch (e) { failure := e.message }`);
stale("a prop may ask", [], `try { await move(1); props.onDone() } catch (e) { failure := e.message }`, { app: "onDone={() => { refresh fetchTask; refresh fetchTasks }}" });
stale("an action asks", [], `${MOVE}; again()`);
stale("an action that asks nothing", STALE, `${MOVE}; bump()`, { more: "action bump() { at := v => v + 1 }" });
stale("an action that calls a prop may ask", [], `${MOVE}; bump()`, { more: "action bump() { at := v => v + 1; props.onDone() }" });
stale("actions that call each other", STALE, `${MOVE}; bump(1)`, { more: "action bump(n: number) { at := v => v + 1; if (n > 0) { bump2(n - 1) } }\n  action bump2(n: number) { if (n > 0) { bump(n - 1) } }" });
stale("through functions here", [], `${MOVE}; refresh mine; refresh fetchTasks`, { top: "fn mine(id: number) => id > 0 ? fetchTask(id) : fetchTask(1)" });
stale("a function of another file may ask", [], `${MOVE}; refresh load; refresh both`);
stale("another function here asks another", STALE, `${MOVE}; refresh mine`, { top: "fn mine(id: number) => fetchTask(id)" });
stale("in the action of a hook", STALE, "", { top: `fn useMoves() {
  source failure := ""
  action go() { ${MOVE} }
  { failure, go }
}`, more: "m = useMoves()", on: "onClick={m.go}" });
stale("in another file", STALE, "", { top: `import { go } from "./go.rx"`, on: "onClick={go}", files: { "go.rx": `import { move } from "./api"
export action go() { await move(1) catch (e) => null }
` } });
stale("a name that is no question", [], "", { want: ["PARSE"], files: { "api.d.rx": ROWS.replace("updates(fetchTasks)", "updates(fetchTaskz)") } });
// what a server function, or an exported fn, asks and changes is said in its signature
const DB = { "db.d.rx": `export server pure fn taskById(id: number): Promise<{ id: number; title: string }>
export server pure fn allTasks(): Promise<{ id: number; title: string }[]>
export server fn saveTitle(id: number, t: string): Promise<void> updates(taskById, allTasks)
`, "db.js": "", "server.rx": `import server { taskById, allTasks, saveTitle } from "./db.js"
export error Missing(id: number)
export server fn one(id: number) { let t = await taskById(id); if (t == null) { throw Missing(id) }; return t }
export server fn list() { let xs = await allTasks(); return xs }
export server fn rename(id: number, t: string) { await saveTitle(id, t) }
export server fn twice(id: number, t: string) { await rename(id, t); await rename(id, t) }
` };
const served = (id, advice, body, more = "") => stale("server, " + id, advice, `try { ${body} } catch (e) { failure := e.message }`, { top: `import { one, list, rename, twice } from "./server.rx"`, more, files: DB });
served("nothing asks", STALE, `await rename(1, "x")`);
served("through another server function", STALE, `await twice(1, "x"); refresh one`);
served("one of two", STALE, `await rename(1, "x"); refresh list`);
served("both", [], `await rename(1, "x"); refresh one; refresh list`);
served("the answer here", [], `await rename(1, "x"); refresh t; refresh list`, "t = await one(at)");
served("another answer here", STALE, `await rename(1, "x"); refresh t`, "t = await one(at)");
stale("an exported fn calls the command", STALE, `try { await rename(1) } catch (e) { failure := e.message }`, { top: `import { rename } from "./cmd.rx"`, files: { "cmd.rx": `import { move } from "./api"
export fn rename(id: number) => move(id)
` } });
stale("an exported fn calls it, and both are asked", [], `try { await rename(1) } catch (e) { failure := e.message }; refresh fetchTask; refresh fetchTasks`, { top: `import { rename } from "./cmd.rx"`, files: { "cmd.rx": `import { move } from "./api"
export fn rename(id: number) => move(id)
` } });
// functions that call one another ask what each of them asks
const RING = `fn mine(id: number) => id > 1 ? other(id) : fetchTask(id)
fn other(id: number) => id > 2 ? mine(id - 1) : fetchTasks()`;
stale("one of a ring of functions is asked", [], `${MOVE}; refresh mine`, { top: RING });
stale("one of a ring calls the command", STALE, `try { await step(2) } catch (e) { failure := e.message }`, { top: `import { step } from "./ring.rx"`, files: { "ring.rx": `import { move } from "./api"
export fn step(id: number) => id > 1 ? again(id) : move(id)
export fn again(id: number) => step(id - 1)
` } });

// what a component's run calls of its props is known where the component is applied, from its signature (`runs`) too
const UI = `import pure { fetchTasks } from "./api"
import { move, drop } from "./api"
export component Save(props: { save: (id: number) => Promise<any>; onDone?: () => void }) {
  source failure := ""
  action go() { try { await props.save(1) } catch (e) { failure := e.message } }
  <button onClick={go}>{failure}</button>
}
export component Asks(props: { save: (id: number) => Promise<any> }) {
  source failure := ""
  action go() { try { await props.save(1); refresh fetchTasks } catch (e) { failure := e.message } }
  <button onClick={go}>{failure}</button>
}
export component Then(props: { save: (id: number) => Promise<any>; onDone?: () => void }) {
  source failure := ""
  action go() { try { await props.save(1); props.onDone?.() } catch (e) { failure := e.message } }
  <button onClick={go}>{failure}</button>
}
export component Used(props: { save: (id: number) => Promise<any> }) {
  source title := ""
  action go() { try { let t = await props.save(1); title := t.title } catch (e) { title := e.message } }
  <button onClick={go}>{title}</button>
}
export component Drop(props: { onDone?: () => void }) {
  <button onClick={() => { drop(1); props.onDone?.() }}>x</button>
}
export component Plain(props: { onPress: (e: any) => void }) { <button onClick={props.onPress}>x</button> }
export component Around(props: { save: (id: number) => Promise<any>; onDone?: () => void }) { <div><Then save={props.save} onDone={props.onDone} /></div> }
export component Half(props: { onDone?: () => void }) { <div><Then save={(id) => drop(id)} onDone={props.onDone} /></div> }
export component Spread(props: { save: (id: number) => Promise<any>; onDone?: () => void }) { <div><Then {...props} /></div> }
export component Again(props: { deep: number; save: (id: number) => Promise<any> }) {
  <div>{if props.deep > 0 { <Again deep={props.deep - 1} save={props.save} /> } else { <Save save={props.save} /> }}</div>
}
`;
const BOTH = "refresh fetchTask; refresh fetchTasks", PUT = "action put(id: number) { await move(id) catch (e) => null }";
const given = (id, advice, view, { more = "", top = "", want } = {}) => {
  for (const [where, files, head] of [["here", {}, UI.replaceAll("export ", "").replace(/^import.*\n/gm, "")], ["elsewhere", { "ui.rx": UI }, `import { Save, Asks, Then, Used, Drop, Plain, Around, Half, Spread, Again } from "./ui.rx"\n`],
    ["through a barrel", { "ui.rx": UI, "all.rx": `export { Save, Asks, Then, Used, Drop, Plain, Around, Half, Spread, Again } from "./ui.rx"\n` }, `import { Save, Asks, Then, Used, Drop, Plain, Around, Half, Spread, Again } from "./all.rx"\n`]])
    add(`given, ${where}: ${id}`, advice, `import { move, drop } from "./api"\n${head}${top}export default component App() {
  source n := 0
  ${more}
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <div>${view}{n}</div> }} }}
}
`, want, { "api.d.rx": ROWS, ...files });
};
given("a command", STALE, "<Save save={move} />");
given("a command that changes nothing said", [], `<Save save={(id) => saveTask(id, "x")} />`);
given("a command, one of two asked", STALE, "<Asks save={move} />");
given("a command, asked by the component", [], "<Asks save={(id) => drop(id)} />");
given("a closure that calls it", STALE, "<Save save={(id) => move(id)} />");
given("a closure that calls it, one of two asked", STALE, "<Asks save={(id) => move(id)} />");
given("a closure that asks", [], `<Save save={async (id) => { await move(id); ${BOTH} }} />`, { want: ["PARSE"] });
given("an action, said of its own run", STALE, "<Save save={put} />", { more: PUT });
given("an action that asks", [], "<Save save={put} />", { more: PUT.replace(" }", `; ${BOTH} }`) });
given("a command, and the callback asks", [], `<Then save={move} onDone={() => { ${BOTH} }} />`);
given("a command, and the callback asks one of two", STALE, `<Then save={move} onDone={() => { refresh fetchTask }} />`);
given("a command, and the callback does something else", STALE, `<Then save={move} onDone={() => { n := v => v + 1 }} />`);
given("a command, and no callback", STALE, `<Then save={move} />`);
given("a command, and an action of a hook, called", STALE, `<Then save={move} onDone={() => { m.go() }} />`, { more: "m = useGo()", top: "fn useGo() {\n  source k := 0\n  action go() { k := 1 }\n  { k, go }\n}\n" });
given("a command, and an action asks nothing, called", STALE, `<Then save={move} onDone={() => { bump() }} />`, { more: "action bump() { n := 1 }" });
given("a command, and an action asks through another", [], `<Then save={move} onDone={() => { ask() }} />`, { more: `action ask() { n := 1; again() }\n  action again() { ${BOTH} }` });
given("a command, and an action asks nothing", STALE, `<Then save={move} onDone={bump} />`, { more: "action bump() { n := 1 }" });
given("a command, and an action asks", [], `<Then save={move} onDone={ask} />`, { more: `action ask() { ${BOTH} }` });
given("a command, and the callback moves the question", [], `<Then save={(id) => drop(id)} onDone={() => { n := v => v + 1 }} />`, { more: "all = n > 0 ? await fetchTasks() : await fetchTasks()" });
given("a command whose answer is used", [], `<Used save={move} />`);
given("a command whose answer is used, and an answer here is old", STALE, `<Used save={move} />`, { more: "all = await fetchTasks()" });
given("the component's own command", STALE, "<Drop />");
given("the component's own command, and the callback asks", [], "<Drop onDone={() => { refresh fetchTasks }} />");
given("the component's own command, and the callback does not", STALE, "<Drop onDone={() => { n := v => v + 1 }} />");
given("two applications, one asks", STALE, "<Drop onDone={() => { refresh fetchTasks }} /><Drop />");
given("handed to an element", STALE, "<Plain onPress={() => drop(1)} />");
given("through another component", STALE, `<Around save={move} onDone={() => { refresh fetchTask }} />`);
given("through another component, asked", [], `<Around save={move} onDone={() => { ${BOTH} }} />`);
given("a closure of a component in between", STALE, "<Half />");
given("a closure of a component in between, asked", [], "<Half onDone={() => { refresh fetchTasks }} />");
given("through a spread of the props", STALE, "<Spread save={move} />");
given("through a spread of the props, asked", [], `<Spread save={move} onDone={() => { ${BOTH} }} />`);
given("what a spread of a record gives is not read", [], "<Save {...on} />", { more: "on = { save: move }" });
given("a component that applies itself", STALE, "<Again deep={2} save={move} />");
given("what another value gives is not read", [], "<Save save={n > 0 ? move : move} />");
stale("a handler that is the command", STALE, "", { on: "onClick={drop}", files: { "api.d.rx": ROWS.replace("drop(id: number)", "drop(e: any)") } });

// what an action of a hook, a record or another file asks again is in its `state`
const STORE2 = `import { move } from "./api"
import pure { fetchTask, fetchTasks } from "./api"
export source tab := 1
export source open := false
export action askBoth() { refresh fetchTask; refresh fetchTasks }
export action askAll() { refresh fetchTasks }
export action twice() { askAll(); refresh fetchTask }
export action close() { open := false }
export action pick(n: number) { tab := n }
export action told(done: () => void) { done() }
export action telling(o: { done: () => void }) { o.done() }
export action toldOn(done: () => void) { telling({ done }) }
export action each(fs: (() => void)[]) { fs.forEach(f => f()) }
export action named(e: any, name: string) { e.preventDefault(); e.target.reset(); tab := name.trim().length }
export action work() { await saveIt() catch (e) => null; refresh fetchTask; refresh fetchTasks }
fn saveIt() => move(1)
export acts = { askBoth, close, deep: { askAll } }
export fn useStore(first: number) {
  source at := first
  action askBoth() { refresh fetchTask; refresh fetchTasks }
  action next() { at := v => v + 1 }
  action close() { open := false }
  { at, askBoth, next, close, deep: { askBoth } }
}
`;
const NAMES2 = "tab, open, askBoth, askAll, twice, close, pick, told, telling, toldOn, each, named, work, acts, useStore";
const act = (id, advice, body, more = "m = useStore(1)", on) => {
  for (const [where, files, top] of [["here", {}, STORE2.replaceAll("export ", "").replace(/^import.*\n/gm, "")], ["elsewhere", { "store.rx": STORE2 }, `import { ${NAMES2} } from "./store.rx"`],
    ["through a barrel", { "store.rx": STORE2, "all.rx": `export { ${NAMES2} } from "./store.rx"\n` }, `import { ${NAMES2} } from "./all.rx"`]])
    stale(`action, ${where}: ${id}`, advice, body, { top, more, files, on });
};
act("asks both", [], `${MOVE}; askBoth()`);
act("asks one of two", STALE, `${MOVE}; askAll()`);
act("asks through another", [], `${MOVE}; twice()`);
act("asks after its own work", [], `drop(1); work()`);
act("asks nothing", STALE, `${MOVE}; close()`);
act("asks nothing, and an answer here is old", STALE, `${MOVE}; close()`, ALL);
act("runs what it is given", [], `${MOVE}; told(() => {})`);
act("calls a field of what it is given", [], `${MOVE}; telling({ done: () => {} })`);
act("hands on what it is given", [], `${MOVE}; toldOn(() => {})`);
act("calls each of what it is given", [], `${MOVE}; each([])`);
act("calls methods of an event and of text", STALE, `named({}, "a"); ${MOVE}`);
stale("an action that calls a field of what it is given", [], `${MOVE}; o.done()`, { args: "o" });
stale("an action that prevents its event", STALE, `e.preventDefault(); e.target.reset(); ${MOVE}`, { args: "e" });
act("moves the question", [], `${MOVE}; pick(2); refresh fetchTasks`, "one = await fetchTask(tab)");
act("does not move the question", STALE, `${MOVE}; pick(2); refresh fetchTasks`, ONE);
act("of a hook, asks both", [], `${MOVE}; m.askBoth()`);
act("of a hook, asks nothing", STALE, `${MOVE}; m.close()`);
act("of a hook, moves the question", [], `${MOVE}; m.next(); refresh fetchTasks`, "m = useStore(1)\n  one = await fetchTask(m.at)");
act("of a hook, does not move the question", STALE, `${MOVE}; m.next(); refresh fetchTasks`, `m = useStore(1)\n  ${ONE}`);
act("of a hook, in a record", [], `${MOVE}; m.deep.askBoth()`);
act("of a record, asks both", [], `${MOVE}; acts.askBoth()`);
act("of a record, one of two", STALE, `${MOVE}; acts.deep.askAll()`);
act("of a record, asks nothing", STALE, `${MOVE}; acts.close()`);
act("one or the other may ask", [], `${MOVE}; (at > 1 ? askBoth : askAll)()`);
act("by another name", [], `${MOVE}; go()`, "go = askBoth");
given("a command, and an action of a hook asks nothing", STALE, `<Then save={move} onDone={m.go} />`, { more: "m = useGo()", top: "fn useGo() {\n  source k := 0\n  action go() { k := 1 }\n  { k, go }\n}\n" });
given("a command, and an action of a hook asks", [], `<Then save={move} onDone={m.go} />`, { more: "m = useGo()", top: `fn useGo() {\n  source k := 0\n  action go() { k := 1; ${BOTH} }\n  { k, go }\n}\n` });

// ---- a JS import only server functions use, that does not say so (SF-5e): its module is in the page's files
const SIDE = { "db.d.rx": `export pure fn read(id: number): Promise<string>
export fn put(id: number): Promise<void>
export pure fn short(text: string): string
export error Gone(id: number)
`, "marked.d.rx": "export server pure fn readServer(id: number): Promise<string>\n" };
const side = (id, advice, body, view = "", want = []) => cases.push({ id: "unasked: server import, " + id, want, advice, files: { ...SIDE, "main.rx": `${body}
export default component App() {
  source n := 0
  ${view}
  <p>{n}</p><button onClick={() => { n := v => v + 1 }} />
}
` } });
const LOAD = "export server fn load(id: number) { return await read(id) }", IMPORTS = ["SERVER_IMPORT"];
side("a read", IMPORTS, `import pure { read } from "./db.js"\n${LOAD}`);
side("two, one with an error class and another name", ["SERVER_IMPORT", "SERVER_IMPORT"], `import pure { read } from "./db.js"\nimport { put as set, Gone } from "./db.js"\n${LOAD}\nexport server fn save(id: number) { await set(id) }`);
side("said", [], `import server pure { read } from "./db.js"\n${LOAD}`);
side("said by its declaration", [], `import pure { readServer } from "./marked.js"\nexport server fn load(id: number) { return await readServer(id) }`);
side("the page reads it too", [], `import pure { read } from "./db.js"\n${LOAD}`, `t = await read(n) -> "" catch => ""`);
side("one of its names is the page's", [], `import pure { read, short } from "./db.js"\n${LOAD}`, `t = short("x")`);
side("a function here calls it", [], `import pure { read } from "./db.js"\nfn one(id: number) => read(id)\nexport server fn load(id: number) { return await one(id) }`);
side("nothing uses it", [], `import pure { read } from "./db.js"`);
side("the other side's", [], `import client pure { read } from "./db.js"\n${LOAD}`, "", ["CLIENT_IN_SERVER"]);
