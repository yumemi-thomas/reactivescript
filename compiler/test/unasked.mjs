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
