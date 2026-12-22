// R-f-6 (2026-12-22): what an action reads before its first `await` is read by the click, when only clicks and the like
// start the action. Where a reader that always runs shows the value around the element, the click finds no failure: the
// element is gone with it. Each accepted form stands beside the ones that look like it and can throw. safety.mjs runs them
// by the crate and ref/.
export const cases = [];
const FAILS = ["UNCAUGHT_ACTION_FAILURE"];
/** A prop read after an `await` is refused on its own too (SC-2e). */
const LATE = ["PROP_AFTER_AWAIT", ...FAILS];
const API = `export type Task = { id: number; title: string }
export fn saveTask(id: number, title: string): Promise<void>
export fn later(f: () => void)
export fn ready(): Promise<void>
export pure fn fetchTask(id: number): Promise<Task>
`;
const HEAD = `import { saveTask, later, ready } from "./api"
import pure { fetchTask } from "./api"
import type { Task } from "./api"
`;
const TRY = "try { await saveTask(id, draft) } catch (e) { failure := e.message }";
const SAVE = `const id = props.task.id; ${TRY}`;
const add = (id, want, files) => cases.push({ id: "clicked read: " + id, entry: "main.rx", want, files: { "api.d.rx": API, ...files } });

/** A form given a task that can fail, and the page that applies it in an `errored` region. */
const editor = ({ save = SAVE, button = "onClick={save}", shows = "", more = "", rest = "", params = "" }) => `component Editor(props: { task: Task; onDone?: () => void }) {
  source draft := ""
  source failure := ""
  source on := true
  action save(${params}) { ${save} }
  ${more}
  <input value={draft} onInput={e => { draft := e.currentTarget.value }} />
  <button ${button}>save</button><p>{failure}{on}${shows}</p>
  ${rest}
}
`;
const page = (body = "<Editor key={task.id} task={task} />", more = "") => `export default component App() {
  source id := 1
  source open := true
  task = await fetchTask(id)
  ${more}
  <button onClick={() => { refresh task }}>again</button>
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { ${body} }} }}
}
`;
const form = (id, want, o = {}) => add(id, want, { "main.rx": HEAD + editor(o) + page(o.body, o.page) });

// ---- 1. what shows the value
form("keyed by it", []);
form("shown by the form", [], { body: "<Editor task={task} />", shows: "{props.task.title}" });
form("shown beside the form", [], { body: "<h1>{task.title}</h1><Editor task={task} />" });
form("an attribute of the button", [], { body: "<Editor task={task} />", button: `onClick={save} disabled={props.task.title === ""}` });
form("nothing shows it", FAILS, { body: "<Editor task={task} />" });
form("shown only when a condition holds", FAILS, { body: "<Editor task={task} />", shows: "{on ? props.task.title : 0}" });
form("shown only in a region that may be absent", FAILS, { body: "<Editor task={task} />", rest: "{if on { <p>{props.task.title}</p> }}" });
form("shown only in the rows of a list", FAILS, { body: "<Editor task={task} />", rest: "{for n in [1] { <p>{props.task.title}</p> }}" });
form("only its verdict is shown", FAILS, { body: "<Editor task={task} />", shows: "{pending? props.task ? 1 : 0}" });
form("another value is shown", FAILS, { body: "<h1>{other.title}</h1><Editor task={task} />", page: "other = await fetchTask(2)" });
form("shown in another boundary", FAILS, { body: "<Editor task={task} />", page: "", rest: "{errored fallback(e) { <p>no title</p> } { <p>{props.task.title}</p> }}" });
form("shown under the button's own condition", [], { body: "<Editor task={task} />", button: "", rest: "{if on { <p>{props.task.title}</p><button onClick={save}>save</button> }}" });
form("a button outside what shows it", FAILS, { body: "<Editor task={task} />", rest: "{if on { <p>{props.task.title}</p><button onClick={save}>save</button> }}" });

add("a button in the fallback of what shows it", FAILS, { "main.rx": HEAD + editor({}) + `export default component App() {
  task = await fetchTask(1)
  {errored fallback(e) { <Editor task={task} /> } { {loading fallback { <p>…</p> } { <p>{task.title}</p> }} }}
}
` });
add("a button in the first paint of what shows it", FAILS, { "main.rx": HEAD + editor({}) + `export default component App() {
  task = await fetchTask(1)
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <Editor task={task} /> } { <p>{task.title}</p> }} }}
}
` });

// ---- 2. when it is read
form("read after an `await`", LATE, { save: `try { await ready() } catch (e) { return }; ${SAVE}` });
form("read after an `await` in a branch", LATE, { save: `if (on) { try { await ready() } catch (e) { return } }; ${SAVE}` });
form("read after an `await` in a loop", LATE, { save: `for (const n of [1, 2]) { try { await ready() } catch (e) {} }; ${SAVE}` });
form("read in a loop that waits", LATE, { save: `for (const n of [1, 2]) { const id = props.task.id; ${TRY} }` });
form("read in a branch that does not wait", [], { save: `if (props.task.title === "") { return }; ${SAVE}` });
form("read in the `catch`", LATE, { save: `try { await ready() } catch (e) { failure := props.task.title }` });
form("read in the `finally`", LATE, { save: `try { await ready() } catch (e) {} finally { failure := props.task.title }` });
form("the props kept, read later", LATE, { save: `const p = props; try { await ready() } catch (e) { return }; failure := p.task.title` });
form("read twice, once late", LATE, { save: `${SAVE}; failure := props.task.title` });
form("the value kept, read later", [], { save: `const t = props.task; try { await ready() } catch (e) { return }; failure := t.title` });
form("read by an equation the action reads", [], { more: "name = props.task.title", save: `const id = name.length; ${TRY}` });
form("read by an equation, late", LATE, { more: "name = props.task.title", save: `try { await ready() } catch (e) { return }; failure := name` });
form("given to what it awaits", [], { save: "try { await saveTask(props.task.id, draft) } catch (e) { failure := e.message }" });

// ---- 3. who starts it
form("called in a handler", [], { button: "onClick={() => save()}" });
form("called in a handler's block", [], { button: "onClick={() => { on := false; save() }}" });
form("called in a branch of a handler", [], { button: "onClick={e => { if (on) { save() } }}" });
form("awaited by a handler", [], { button: "onClick={() => { await save() }}" });
form("called after a handler waits", LATE, { button: "onClick={() => { await save(); save() }}" });
form("called later", FAILS, { button: "onClick={() => { later(() => { save() }) }}" });
form("given to what calls it later", FAILS, { button: "onClick={() => { later(save) }}" });
form("called by an effect too", FAILS, { more: "effect (draft) { save() }" });
form("called by another action", LATE, { more: "action go() { try { await ready() } catch (e) {} save() }", button: "onClick={go}" });
form("one button and one timer", FAILS, { rest: "<button onClick={() => { later(save) }}>later</button>" });
form("kept in a source", FAILS, { more: "source run := save", button: "onClick={() => run()}" });
add("handed to a child", FAILS, { "main.rx": HEAD + "component Child(props: { go: () => void }) { <button onClick={() => props.go()}>go</button> }\n" + editor({ rest: "<Child go={save} />" }) + page() });
form("never called", FAILS, { button: "" });
form("a local of the same name", [], { button: "onClick={() => { const n = 1; save() }}" });
form("two buttons, one outside what shows it", FAILS, { body: "<Editor task={task} />", button: `onClick={save}`, rest: "{if on { <p>{props.task.title}</p><button onClick={save}>save</button> }}" });
form("two buttons", [], { rest: "<button onClick={() => save()}>also</button>" });

// Chromium fires `change`, `blur` and `focusout` as it takes a focused field away: the value has failed by then
for (const on of ["onBlur", "onFocusOut", "onChange", "onPointerLeave"]) form("started by " + on, FAILS, { button: on + "={save}" });
for (const on of ["onKeyDown", "onInput", "onDblClick"]) form("started by " + on, [], { button: on + "={save}" });
form("started by a click and a blur", FAILS, { button: "onClick={save} onBlur={save}" });
form("called in an onBlur handler", FAILS, { button: "onBlur={() => { save() }}" });
form("a form's submit", [], { button: "", rest: "<form onSubmit={e => { e.preventDefault(); save() }}><button>go</button></form>" });
form("called as the element is made", FAILS, { button: "ref={el => { save() }}" });

// ---- 4. where the form is applied
form("one application of two shows it", FAILS, { body: "<Editor key={task.id} task={task} /><Editor task={other} />", page: "other = await fetchTask(2)" });
form("both applications show it", [], { body: "<Editor key={task.id} task={task} /><Editor key={other.id} task={other} />", page: "other = await fetchTask(2)" });
form("the key is of another value", FAILS, { body: "<Editor key={id} task={task} />" });
form("given a field", [], { body: "<Editor key={task.id} task={{ id: task.id, title: task.title }} />" });
form("given two values, one shown", FAILS, { body: "<Editor key={task.id} task={{ id: task.id, title: other.title }} />", page: "other = await fetchTask(2)" });
form("shown only when a condition holds, at the application", FAILS, { body: "<p>{open ? task.title : 0}</p><Editor task={task} />" });
add("through a component that shows nothing", [], { "main.rx": HEAD + editor({}) + "component Mid(props: { task: Task }) { <div><Editor task={props.task} /></div> }\n" + page("<Mid key={task.id} task={task} />") });
add("through a component, nothing shows it", FAILS, { "main.rx": HEAD + editor({}) + "component Mid(props: { task: Task }) { <div><Editor task={props.task} /></div> }\n" + page("<Mid task={task} />") });
add("through a component that shows it", [], { "main.rx": HEAD + editor({}) + "component Mid(props: { task: Task }) { <div>{props.task.title}<Editor task={props.task} /></div> }\n" + page("<Mid task={task} />") });
// a context's value fails where it is read: no name around the form says so
const current = (id, want, form, body) => add(id, want, { "main.rx": HEAD + "context current: pending fails(Error) Task\n" + editor(form) + page(body, "provide current = task") });
current("from a context", FAILS, { save: `const id = task.id; ${TRY}`, more: "task = use current" }, "<Editor key={task.id} task={task} />");
current("a source seeded from a context, not shown", FAILS, { save: `const t = title; try { await saveTask(1, t) } catch (e) { failure := e.message }`, more: "source title := peek((use current).title)" }, "<Editor key={task.id} task={task} />");
current("from a context, shown in the form", [], { save: `const id = task.id; ${TRY}`, more: "task = use current", shows: "{task.title}" }, "<Editor key={task.id} task={task} />");
add("given a context's value", FAILS, { "main.rx": HEAD + "context current: pending fails(Error) Task\n" + editor({}) + "component Mid() { <div><Editor task={use current} /></div> }\n" + page("<Mid />", "provide current = task") });

// ---- 5. a form in its own file: its signature says the click reads it
const other = (id, want, o, body) => add(id, want, { "editor.rx": HEAD + "export " + editor(o), "main.rx": `import { Editor } from "./editor.rx"\n` + HEAD + page(body) });
other("in its own file, keyed", [], {});
other("in its own file, nothing shows it", FAILS, {}, "<Editor task={task} />");
other("in its own file, read after an `await`", LATE, { save: `try { await ready() } catch (e) { return }; ${SAVE}` });
other("in its own file, shown by the form", [], { shows: "{props.task.title}" }, "<Editor task={task} />");
other("in its own file, two actions, one late", LATE, { more: `action late() { try { await ready() } catch (e) {} failure := props.task.title }`, rest: "<button onClick={late}>late</button>" });

// ---- 6. an action beside the value it reads
const beside = (id, want, act, view, more = "") => add(id, want, { "main.rx": HEAD + `export default component App() {
  source id := 1
  source on := true
  source failure := ""
  source draft := ""
  task = await fetchTask(id)
  action save() { ${act} }
  ${more}
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { ${view} }} }}
  <p>{failure}{on}</p>
}
` });
const OWN = `const id = task.id; ${TRY}`;
beside("beside the value, in the button", [], OWN, "<button onClick={save}>{task.title}</button>");
beside("beside the value, nothing shows it", FAILS, OWN, "<button onClick={save}>save</button>");
beside("beside the value, a button outside the region", FAILS, OWN, "<p>{task.title}</p>", "<button onClick={save}>save</button>");
beside("beside the value, read late", FAILS, `try { await ready() } catch (e) { return }; ${OWN}`, "<button onClick={save}>{task.title}</button>");
beside("the handler is the action", [], "failure := \"\"", `<button onClick={() => { const id = task.id; ${TRY} }}>{task.title}</button>`);
beside("the handler is the action, read late", FAILS, "failure := \"\"", `<button onClick={() => { try { await ready() } catch (e) { return }; failure := task.title }}>{task.title}</button>`);
// R-8 (2026-12-22): the browser fires `blur`, `focusout` and a text field's `change` as a failure takes the focused field
// away, so the handler reads the failed value whatever covers it. A click is gone with its element, and a list, a checkbox
// and a radio change when a person picks.
const SNAP = ["UNGUARDED_SNAPSHOT"];
const field = (id, want, view, more = "") => beside("a field handler: " + id, want, "failure := \"\"", view, more);
const SHOW = "failure := task.title";
for (const [on, want] of [["onBlur", SNAP], ["onFocusOut", SNAP], ["onChange", SNAP], ["on:blur", SNAP], ["onInput", []], ["onKeyDown", []], ["onClick", []]])
  field(on, want, `<input value={task.title} ${on}={() => { ${SHOW} }} />`);
field("onBlur, caught", [], `<input value={task.title} onBlur={() => { try { ${SHOW} } catch (e) { failure := e.message } }} />`);
field("onBlur, reads nothing that fails", [], `<input value={task.title} onBlur={e => { draft := e.currentTarget.value }} />`);
field("onBlur, a `disabled` that reads it", SNAP, `<input disabled={task.title == ""} onBlur={() => { ${SHOW} }} />`);
field("onFocusOut around the field", SNAP, `<div onFocusOut={() => { ${SHOW} }}><input value={task.title} /></div>`);
field("onChange around the field", SNAP, `<div onChange={() => { ${SHOW} }}><input value={task.title} /></div>`);
field("onChange of a list", [], `<select value={task.title} onChange={() => { ${SHOW} }}><option>a</option></select>`);
field("onChange of a checkbox", [], `<label><input type="checkbox" onChange={() => { ${SHOW} }} />{task.title}</label>`);
field("onChange of a radio", [], `<label><input type="radio" onChange={() => { ${SHOW} }} />{task.title}</label>`);
field("onChange of a number", SNAP, `<label><input type="number" onChange={() => { ${SHOW} }} />{task.title}</label>`);
field("onChange of a type that is read", SNAP, `<label><input type={draft} onChange={() => { ${SHOW} }} />{task.title}</label>`);
field("onBlur of a list", SNAP, `<select value={task.title} onBlur={() => { ${SHOW} }}><option>a</option></select>`);
beside("started by a list's change", [], OWN, "<select value={task.title} onChange={save}><option>a</option></select>");
beside("started by a checkbox's change", [], OWN, "<label><input type=\"checkbox\" onChange={save} />{task.title}</label>");
beside("started by a text field's change", FAILS, OWN, "<input value={task.title} onChange={save} />");
const row = (id, want, handler, shows = "{props.task.title}") => add("a field handler: a prop, " + id, want, { "main.rx": HEAD + `component Row(props: { task: Task }) {
  source draft := peek(props.task.title)
  source note := ""
  <p><input value={draft} ${handler} />${shows}{note}</p>
}
export default component App() {
  source id := 1
  task = await fetchTask(id)
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <div><b>{task.title}</b><Row task={task} /></div> }} }}
}
` });
row("onBlur", SNAP, "onBlur={() => { note := props.task.title }}");
row("onClick", [], "onClick={() => { note := props.task.title }}");
row("onBlur, caught", [], "onBlur={() => { try { note := props.task.title } catch (e) { note := e.message } }}");
row("onBlur, the draft it was given", [], "onBlur={() => { note := draft }}");
row("onBlur, the draft, shown by nothing", [], "onBlur={() => { note := draft }}", "");
add("an exported action", FAILS, { "main.rx": HEAD + `source failure := ""
source draft := ""
task = await fetchTask(1)
export action save() { ${OWN} }
export default component App() { {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <button onClick={save}>{task.title}{failure}{draft}</button> }} }} }
` });
