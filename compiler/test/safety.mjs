// No browser or package installation required. The same programs are checked
// by the crate and reference directly and with each .rx dependency printed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { runCompiler } from "../../tooling/rx-language-server/src/rxc-process.js";
import { fileURLToPath } from "node:url";
import { loadModules } from "../../ref/src/modules.ts";
import { checkModules } from "../../ref/src/check.ts";
import callbacks from "./callbacks.mjs";
import simplicity from "./simplicity.mjs";
import { cases as dataSafety } from "./data-safety.mjs";
import { cases as dataPlaces } from "./data-places.mjs";
import { cases as givenFunctions } from "./given-functions.mjs";
import { cases as settledLocals } from "./settled-locals.mjs";
import { cases as staleValues } from "./stale-values.mjs";
import { cases as clickedReads } from "./clicked-reads.mjs";
import { cases as unasked } from "./unasked.mjs";
import * as V from "../../ref/src/value.ts";
import { printSignature } from "../../ref/src/signature.ts";
const bin = fileURLToPath(new URL("../target/release/rxc", import.meta.url));
const cases = [];
function test(id, code, want = [], files = {}, spa = false) {
  cases.push({ id, entry: "main.rx", files: { ...files, "main.rx": code }, want, spa });
}
for (const [target, warns] of [["submit", true], ["status", false]]) {
  for (const imported of [false, true]) {
    const body = 'export source status := "idle"\nexport action submit() { affects status; status := "ok" }\n';
    test("busy feedback " + target + (imported ? " imported" : " local"),
      (imported ? 'import { status, submit } from "./state.rx"\n' : body) + 'busy = pending? ' + target,
      [], imported ? { "state.rx": body } : {});
    cases.at(-1).pendingAction = warns;
  }
}
test("loading markers as local names", `export default component App() {
  source enabled := true
  fallback = "loading"
  loading on(enabled) fallback { <i>{fallback}</i> } {
    <button onClick={() => { enabled := on => !on }}>{str(enabled)}</button>
  }
}`);
test("a multiline chain with comparisons", `export fn leaders(xs: number[]) => xs
  .filter(b => xs.every(o => o <= b)) // include ties
  .map(b => str(b))
  .join(", ")`);
test("leading operators before a view", `export default component App() {
  source n := 0
  label = n >= 0
    && n
    <= 5
    ? str(n) : ""
  <div>{label}</div>
}`);
test("initial value before catch", "x = await get(id) catch => -1 -> 0", ["PARSE"]);
test("type a helper result instead of asserting a field", "fn start() => ({items: [] as string[]})", ["PARSE"]);
test("a bare call in setup", "component Panel() { listen(x => { value := x }) }", ["PARSE"]);
test("a bare call on a service", "component Panel() { feed.watch(accept) }", ["PARSE"]);
test("a checked helper result", "type Row = { items: string[] }\nfn start(): Row => ({items: []})");
test("as is still a legal local name", "fn keep(as: number) => as * 2");
test("numeric calculations and primitive conversions", `export fn total(xs: number[]) => String(Math.max(-Infinity, ...xs.map(Math.abs)))
export fn other(xs: number[]) => Math["min"](...xs, 42)
export fn rounded(x: string) => Math.round(Number(x) * Math.PI)
export ok = [0,1].filter(Boolean)
export bad = String(NaN)`);
for (const expr of ["Math", "Math.random()", "Math['random']()", 'Math[key]', "globalThis.Math.max(1)", "Date.now()"]) {
  test("no ambient object via " + expr, 'key = "max"\nx = ' + expr, ["UNBOUND"]);
}
for (const [expr, hint] of [
  ["JSON.stringify(1)", "str(value)"], ["Object.keys({})", "{ ...record }"],
  ["Date.now()", "action or handler"], ['parseInt("10", 2)', "prefix or radix"],
]) {
  test("unsupported global " + expr, "x = " + expr, ["UNBOUND"]);
  cases.at(-1).hint = hint;
}
// 2026-12-22: markup given to a field names the component to give instead
for (const [field, hint] of [["component: <Home />", "the component itself, `component: Home`"], ["icon: <b>x</b>", "a component that shows it, `icon: Shown`"]]) {
  test("markup in a field: " + field, `component Home() { <p>home</p> }\nfn page(o) => 1\nexport default component App() {\n  x = page({ path: "/", ${field} })\n  <p>{x}</p>\n}\n`, ["JS_MARKUP"]);
  cases.at(-1).hint = hint;
}
test("imported clock retains IO", 'import { Date } from "./clock.js"\nx = Date()', ["IO_IN_REACTIVE"]);
test("local parser shadows JS", "fn parseInt(n) => Number(n)\nx = parseInt(1)");
test("spread positions are still checked", "x = Math.floor(...[1])", ["INVALID_ARGUMENT_SPREAD"]);
for (const name of ["Infinity", "String", "len"]) {
  test(name + " does not name a memory", `x = pre ${name} -> 0`, ["UNBOUND"]);
  for (const change of [`${name} := 1`, `affects ${name}`, `refresh ${name}`]) {
    test("needs a declared target " + change, `action bad() { ${change} }`, ["UNBOUND"]);
  }
}
test("a shadowing source can be written", "source Infinity := 2\naction next() { Infinity := n => n+1 }");
test("a local Number wins", 'Number = { isInteger: x => x }\nx = Number.isInteger("one")');
test("a numeric predicate still checks its argument", 'import { read } from "./api.js"\nfn ok() => Number.isInteger(read())\nx = ok()', ["IO_IN_REACTIVE"]);
test("a local Math wins", "Math = { random: () => 2 }\nx = Math.random()");
test("a local max still has fixed arguments", "Math = { max: x => x }\nx = Math.max(...[1])", ["INVALID_ARGUMENT_SPREAD"]);
test("a spread still checks the arguments", 'import { send } from "./send.js"\nfn n(xs) => Math.max(...xs.map(x => send(x)))\nx = n([1])', ["IO_IN_REACTIVE"]);
test("an imported String keeps its effect", 'import { String } from "./send.js"\nx = String(1)', ["IO_IN_REACTIVE"]);
test("an imported String still works", 'import pure { String } from "./show.js"\nx = String(1)');
for (const [binding, target] of [["read", "read"], ["read as load", "load"], ["save", "save"]]) {
  test("explain a draft " + binding, `import { ${binding} } from "./api.js"\nx = await ${target}(1) catch => 0`,
    ["IO_IN_REACTIVE"], { "api.d.rx": "//@ generated ./api.js (rx-declare)\nexport fn read(id: number): Promise<number>\nexport fn save(id: number): Promise<void>\n" });
}
// View rows carry their elements' actions, including names shared with Array methods.
// A possible action on one branch cannot vouch for the other branch.
for (const [name, rows, want] of [
  ["records", "reverse ? [b, a] : [a, b]", []],
  ["arrays", "[xs]", ["MUTATION_IN_PLACE"]],
  ["alias", "[alias]", ["MUTATION_IN_PLACE"]],
  ["mixed list", "[a, alias]", ["MUTATION_IN_PLACE"]],
  ["mixed branch", "reverse ? [a] : [xs]", ["MUTATION_IN_PLACE"]],
]) test("row push " + name, `
fn make() {
  source n := 0
  action push() { n := v => v + 1 }
  { n, push }
}
export default component App() {
  source reverse := false
  source xs: number[] := []
  alias = xs
  a = make()
  b = make()
  rows = ${rows}
  visible = reverse ? rows.filter(row => true) : rows
  {for row in visible {
    <button onClick={() => { row.push() }}>Push</button>
  }}
}`, want);

const declarations = `
  source handlers: (() => number)[] := []
  source open := true
  source answer := 0
  action register(read: () => number) { handlers := [...handlers, read] }
  action run(read: () => number) { answer := read() }
  action relay(send: (read: () => number) => void, read: () => number) { send(read) }
  fn identity(f) => f
  fn choose(flag) => flag ? relay : relay
`;
const send = (body, local = "") => `export default component App() {
  ${declarations}
  <div>{if open {
    source n := 7
    ${local}
    <button onClick={() => { ${body} }}>send</button>
  }}</div>
}`;
for (const f of ["relay", "[relay][0]", "({ x: relay }).x", "let alias = { x: relay }; alias.x", "let box = [relay]; box[0]", "identity(relay)", "choose(open)", "(open ? relay : relay)"]) {
  test(f + " retains", send(f + "(register, () => n)"), ["REGION_ESCAPE"]);
  test(f + " immediate", send(f + "(run, () => n)"));
  test(f + " constant", send(f + "(register, () => 7)"));
}
// The exported alias is read before retention settles. Its final signature
// must still say which argument the caller's callback receives.
for (const route of ["fn route(read, useIt) => useIt(read)", "action route(read, useIt) { useIt(read) }"]) {
  const files = {
    "route.rx": route + "\nexport pass = route\n",
    "public.rx": 'export { pass as deliver } from "./route.rx"',
  };
  for (const target of ["register", "run"]) {
    const entry = 'import { deliver as forward } from "./public.rx"\n' + send(`forward(() => n, ${target})`);
    test(`retention through ${route} to ${target}`, entry, target === "register" ? ["REGION_ESCAPE"] : [], files);
  }
}
test("relay passed to a relay", send("bridge(relay, register, () => n)", "action bridge(f, send, read) { f(send, read) }"), ["REGION_ESCAPE"]);
test("selected same region", send("relay([store][0], () => n)", "source kept: (() => number)[] := []\n    action store(f: () => number) { kept := [...kept, f] }"));
test("selected captured relay", send("[pass][0](register)", "action pass(send: (f: () => number) => void) { send(() => n) }"), ["REGION_ESCAPE"]);
test("recursive relay", send("[pass][0](register, () => n, true)", "action pass(send, read, again) { if (again) { pass(send, read, false) } else { send(read) } }"), ["REGION_ESCAPE"]);
test("spread", send("relay(...[register, () => n])"), ["ARGUMENT_COUNT", "INVALID_ARGUMENT_SPREAD", "REGION_ESCAPE"]);
test("same region", send("relay(store, () => n)", "source kept: (() => number)[] := []\n    action store(f: () => number) { kept := [...kept, f] }"));
for (const f of ["bump", "[bump][0]", "wrapped"]) test("writes " + f, `export default component App() {
  source n := 0
  action bump() { n := n + 1 }
  action wrapped() { bump() }
  effect (n) { ${f}() }
  <p>{n}</p>
}`, ["EFFECT_WRITES_OWN_SOURCE"]);
for (const client of [false, true]) for (const seed of [false, true]) for (const spa of [false, true]) {
  const files = { "api.d.rx": "export " + (client ? "client " : "") + "pure fn get(): Promise<number>",
    "lib.rx": 'import { get } from "./api.js"\nexport value = await get()' + (seed ? " -> 0" : ""),
    "one.rx": 'export { value } from "./lib.rx"', "two.rx": 'export { value } from "./one.rx"' };
  const main = 'import { value } from "./two.rx"\nexport default component App() { errored fallback(e) { <p>error</p> } { <p>{value}</p> } }';
  test(JSON.stringify({ client, seed, spa }), main, seed ? [] : spa ? ["ASYNC_OUTSIDE_LOADING_BOUNDARY"] : client ? ["CLIENT_QUESTION_UNHELD"] : [], files, spa);
}
const host = { "host.d.rx": "export fn start(): cleanup VoidFunction\nexport fn other(): void" };
for (const fragment of [
  "return stop", "return () => { stop() }", "let alias = stop; return alias", "stop()",
  "let copy = stop", "let unused = () => { stop() }", "if ($0) { return stop }", "if ($0) return; stop()",
  "other(); return stop", "stop(); stop()", "return () => { if ($0) stop() }",
]) test("cleanup " + fragment, `import { start, other } from "./host.js"
export default component App() {
  source flag := true
  effect (flag) { let stop = start(); ${fragment} }
  <p>test</p>
}`, [], host);
for (const [name, declaration] of [["bus", "export const bus: Bus"], ["made", "export pure fn make(): Bus instantiates"]]) {
  for (const cleanup of ["", "cleanup "]) for (const [context, used] of [["handler", false], ["handler", true], ["effect", false]]) {
    const call = name + '.on("x", () => {})';
    const body = used ? "let off = " + call + "; off()" : call;
    const files = { "bus.d.rx": "export type Bus = { on(name: string, f: handler () => void): " + cleanup + "() => void }\n" + declaration };
    test([name, cleanup, context, used].join(" "), `import { ${name === "bus" ? name : "make"} } from "./bus.js"
export default component App() {
  ${name === "made" ? "made = make()" : ""}
  ${context === "effect" ? "effect () { " + body + " }" : ""}
  <button onClick={() => { ${context === "handler" ? body : ""} }}>go</button>
}`, used || cleanup && context === "effect" ? [] : ["DISPOSER_DROPPED"], files);
  }
}
for (const [body, ok] of [["start()"], ["let stop = start()"], ["let stop = start(); try { await wait() } catch (err) {} finally { stop() }", true],
  ["let s = start(); s(); s()", true], ["let alias = start; alias()"]]) {
  test("handler " + body, `import { start, wait } from "./host.js"
export default component App() { <button onClick={() => { ${body} }}>start</button> }`, ok ? [] : ["DISPOSER_DROPPED"],
    { "host.d.rx": "export fn start(): cleanup () => void\nexport fn wait(): Promise<void>" });
}
// A sampled option can reach an opaque SDK argument. Across an import
// the option is still the only field exposed, even inside a record.
for (const value of ["peek(o.initial)", "{ data: peek(o.initial) }", "{ data: peek(o.onMessage) }", "peek(o)"]) {
  const api = `import { channel } from "./sdk.js"
export fn listen(o: { initial: string; onMessage: handler () => void }) {
  data = channel(${value})
  { data }
}`;
  const caller = `export default component App() {
  source n := 0
  feed = listen({ initial: "none", onMessage: () => { n := n + 1 } })
  <p>{n}</p>
}`;
  const sdk = { "sdk.d.rx": "export pure fn channel(item: any): string" };
  const expected = value.includes("o.initial") ? [] : ["HANDLER_NOT_PROVEN", "REACTIVE_WRITE_IN_OWNED_SCOPE"];
  test("sampled options " + value, api + "\n" + caller, expected, sdk);
  test("forwarded sampled options " + value, 'import { connect as listen } from "./barrel.rx"\n' + caller,
    expected, { ...sdk, "barrel.rx": 'export { listen as connect } from "./api.rx"', "api.rx": api });
}
const scheduled = { "host.d.rx": "export pure fn defer(callback: handler (...args: any[]) => void) instantiates" };
for (const [read, pass, reject] of [["currentTarget.value", "e", true], ["key", "e"], ["type", "e"], ["currentTarget.value", "{ currentTarget: { value: 1 } }"], ["length", "e.currentTarget.value"]]) {
  test("event " + read + " " + pass, `import { defer } from "./host.js"
export default component App() {
  source out := ""
  send = defer(x => { out := x.${read} })
  <input onInput={e => { send(${pass}) }} />
}`, reject ? ["EXPIRED_EVENT_FIELD"] : [], scheduled);
}
for (const [body, reject] of [
  ["later(() => { out := e.currentTarget.value })", false],
  ["later(() => { out := e.type })", false],
  ["let value = e.currentTarget.value; later(() => { out := value })", false],
  ["try { await wait() } catch (err) {} ; out := e.type", false],
  ["try { await wait() } catch (err) {} ; out := e.currentTarget.value", false],
  ["try { await wait(); out := e.currentTarget.value } catch (err) {}", false],
  ["try { let snapshot = e.currentTarget.value; await wait(); out := snapshot } catch (err) {}", false],
  ["await wait() catch (err) => 0; out := e.currentTarget.value", false],
  ["if (e.key) { try { await wait() } catch (err) {} } else { out := e.currentTarget.value }", false],
]) test("host event " + body, `import { later, wait } from "./host.js"
export default component App() {
  source out := ""
  <input onInput={e => { ${body} }} />
}`, reject ? ["EXPIRED_EVENT_FIELD"] : [], { "host.d.rx": "export fn later(callback: handler () => void): void\nexport fn wait(): Promise<void>" });
// RG-2e: a draft seeded from props that move on to another entity, sent beside what they say now. Fixed entities, rows,
// keyed editors, a reconciled draft and a payload of one entity say nothing.
const NOTE = "<Editor note={current} id={current.id} body={current.body} />", SEND = "save(props.note.id, draft)";
for (const [label, advice, { view = NOTE, decl = "source draft := peek(props.note.body)", body = SEND, source = "source current", click = "send", extra = "" } = {}] of [
  ["switch", true],
  ["id in a local", true, { body: "let id = props.note.id; save(id, draft)" }],
  ["body in a local", true, { body: "let text = draft; save(props.note.id, text)" }],
  ["separate props", true, { decl: 'source draft := peek(props.body ?? "")', body: "save(props.id ?? 0, draft)" }],
  ["an equation of the props", true, { extra: "id = props.note.id", body: "save(id, draft)" }],
  ["inline handler", true, { click: "() => { save(props.note.id, draft) }" }],
  ["expression handler", true, { click: "() => save(props.note.id, draft)" }],
  ["record payload", true, { body: "save({ id: props.note.id, body: draft }.id, draft)" }],
  ["carried source", true, { view: "{if current.id { shown = current\n <Editor note={shown} /> }}" }],
  ["keyed", false, { view: "<Editor key={current.id} note={current} />" }],
  ["row of the source itself", true, { view: "{for n in [current] { <Editor note={n} /> }}" }],
  ["row of its id", false, { view: "{for id in [current.id] { <Editor note={{ id, body: \"b\" }} /> }}" }],
  ["row of its id, the entity given", false, { view: "{for id in [current.id] { <Editor note={current} /> }}" }],
  ["row of its id, nested", false, { view: "{for id in [current.id] { <div><Editor note={current} /></div> }}" }],
  ["reconcile", false, { extra: 'effect (props.note.id) { draft := "" }' }],
  ["reconcile in a branch", false, { extra: 'effect (props.note.id) { if ($0 > 0) { draft := "" } }' }],
  ["an effect that writes something else", true, { extra: 'source seen := 0\n  effect (props.note.id) { seen := v => v + 1 }' }],
  ["no other field", false, { body: "save(0, draft)" }],
  ["fixed entity", false, { source: "current" }],
  ["fixed id", false, { view: "<Editor note={current} id={7} body={current.body} />", decl: 'source draft := peek(props.body ?? "")', body: "save(props.id ?? 0, draft)" }],
  ["never sent", false, { body: 'save(props.note.id, "")' }],
]) {
  const fixed = source === "current";
  test("draft " + label, `import { save } from "./host.js"
component Editor(props: { note: { id: number; body: string }; id?: number; body?: string }) {
  ${decl}
  ${extra}
  action send() { ${body} }
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button onClick={${click}}>{draft}</button></div>
}
export default component App() {
  ${source} ${fixed ? "=" : ":="} { id: 1, body: "old" }
  <div>${fixed ? "" : '<button onClick={() => { current := { id: 2, body: "new" } }}>next</button>'}${view}</div>
}`, [], { "host.d.rx": "export fn save(id: number, body: string): void" });
  cases.at(-1).draft = advice;
}
// RG-2e (2026-12-23): the same of an editor another module exports, of a draft that starts empty, of one a component hands
// its prop to, and of what a call made with a prop; the module that applies it learns it from the signature.
{
  const files = { "host.d.rx": "export fn save(id: number, body: string): void\nexport pure fn createForm(config: any): any instantiates\nexport fn submit(id: number, form: any): void\nexport fn reset(form: any): void", "ed.rx": `import { save, createForm, submit, reset } from "./host.js"
export component Empty(props: { id: number; tag?: string }) {
  source draft := ""
  <div>{props.tag}<input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button onClick={() => { save(props.id, draft) }}>go</button></div>
}
export component Seeded(props: { note: { id: number; body: string } }) {
  source draft := peek(props.note.body)
  action send() { save(props.note.id, draft) }
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button onClick={send}>go</button></div>
}
export component Made(props: { note: { id: number; body: string } }) {
  form = createForm({ initial: peek(props.note) })
  action send() { submit(props.note.id, form) }
  <button onClick={send}>go</button>
}
export component Again(props: { note: { id: number; body: string } }) {
  form = createForm({ initial: peek(props.note) })
  effect (props.note.id) { reset(form) }
  <button onClick={() => { submit(props.note.id, form) }}>go</button>
}
export component Search(props: { id: number; tag?: string; names: string[] }) {
  source q := ""
  source n := 0
  <div>{props.names.filter(x => x != String(props.id) && x.includes(q)).length}{n}<input value={q} onInput={e => { q := e.currentTarget.value }} /><button onClick={() => { n := n + 1; save(props.id, "") }}>go</button></div>
}
export component Page(props: { note: { id: number; body: string } }) {
  who = props.note.id
  <div><Empty id={who} /></div>
}
export component Outer(props: { note: { id: number; body: string } }) { <Page note={props.note} /> }
export component Safe(props: { note: { id: number; body: string } }) { <div><Empty key={props.note.id} id={props.note.id} /></div> }
export component Rows(props: { note: { id: number; body: string } }) { <div>{for id in [props.note.id] { <Empty id={id} /> }}</div> }` };
  for (const [view, want] of [
    ["<Empty id={note.id} />", true], ["<Empty id={7} tag={note.body} />", false], ["<Empty key={note.id} id={note.id} />", false], ["{for id in [note.id] { <Empty id={id} /> }}", false],
    ["<Seeded note={note} />", true], ["<Seeded key={note.id} note={note} />", false],
    ["<Made note={note} />", true], ["<Made key={note.id} note={note} />", false], ["<Again note={note} />", false],
    ["<Search id={note.id} names={[]} />", false],
    ["<Page note={note} />", true], ["<Page key={note.id} note={note} />", false], ["<Outer note={note} />", true], ["<Safe note={note} />", false], ["<Rows note={note} />", false],
  ]) {
    test("draft of another module " + view, `import { Empty, Seeded, Made, Again, Search, Page, Outer, Safe, Rows } from "./ed.rx"
export default component App() {
  source note := { id: 1, body: "old" }
  <div><button onClick={() => { note := { id: 2, body: "new" } }}>next</button>${view}</div>
}`, [], files);
    cases.at(-1).draft = want;
  }
}
// SC-2e: what a component was given is taken before a wait; callbacks are called where they stand, and `peek` says it is meant.
const CHECKED = "let ok = await check(draft)";
for (const [body, late, extra = "", click = "send"] of [
  [`${CHECKED}; await save(props.note.id, ok)`, true],
  [`${CHECKED}; await save(id, ok)`, true],
  [`${CHECKED}; await save(note.id, ok)`, true],
  [`${CHECKED}; props.done(props.note.id)`, true],
  [`${CHECKED}; draft := v => v + props.note.id`, true],
  [`${CHECKED}; onFlush(() => { draft := props.note.body })`, true],
  [`${CHECKED}; if (props.names.includes(ok)) { draft := ok }`, true],
  ["for (let x of [1, 2]) { await save(props.note.id, draft) }", true],
  [`${CHECKED}; await put(ok)`, true, "action put(ok) { try { await save(props.note.id, ok) } catch (e) {} }"],
  [`${CHECKED}; put(ok)`, true, "action put(ok) { put2(ok) }\n  action put2(ok) { draft := ok + props.note.id }"],
  [`let put = x => { draft := x + props.note.id }; ${CHECKED}; put(ok)`, true],
  ["", true, "", `() => { try { ${CHECKED}; await save(props.note.id, ok) } catch (e) {} }`],
  [`let i = props.note.id; ${CHECKED}; await save(i, ok)`, false],
  [`${CHECKED}; await save(peek(props.note.id), ok)`, false],
  [`${CHECKED}; props.done(1); props.onDone?.()`, false],
  [`onFlush(() => { draft := props.note.body }); ${CHECKED}`, false],
  [`let put = x => { draft := x + props.note.id }; put(""); await check("")`, false],
  [`put(""); await check("")`, false, "action put(ok) { draft := ok + props.note.id }"],
  [`if (draft) { ${CHECKED} } else { draft := props.note.body }`, false],
  ["", false, "", "() => { later(() => { draft := props.note.body }) }"],
  // review fixes 2026-12-17: the props through a `let`; a closure handed on, beside what the run took; early exits
  [`let p = props; ${CHECKED}; await save(p.note.id, ok)`, true],
  [`let p = props.note; ${CHECKED}; await save(p.id, ok)`, false],                         // SC-2d keeps the record as it was
  ["let d = draft; later(() => { draft := d + props.note.id })", true],
  ["let d = draft; later(() => { draft := d + note.id })", true],
  ["let d = draft; later(() => { draft := d + peek(props.note.id) })", false],
  ["let d = draft; let i = props.note.id; later(() => { draft := d + i })", false],
  ["later(() => { draft := draft + props.note.id })", false],
  [`if (draft == "") { try { await check("") } catch (e) {} return }; await save(props.note.id, draft)`, false],
  [`if (draft == "") { try { await check("") } catch (e) { return } return }; await save(props.note.id, draft)`, false],
  [`if (draft == "") { try { await check("") } finally { draft := "" } return }; await save(props.note.id, draft)`, false],
  [`if (draft == "") { if (draft != "") { await check("") } return }; await save(props.note.id, draft)`, false],
  [`if (draft == "") { await check(""); throw Empty() }; await save(props.note.id, draft)`, false],
  [`if (draft == "") { try { await check("") } catch (e) {} }; await save(props.note.id, draft)`, true],
  [`if (draft == "") { try { await check("") } catch (e) {} } else { return }; await save(props.note.id, draft)`, true],
  [`try { await check("") } finally { draft := props.note.body }`, true],
]) test("after a wait " + body + extra + click, `import { check, save, later, Empty } from "./host.js"
component Editor(props: { note: { id: number; body: string }; names: string[]; done: (id: number) => void; onDone?: () => void }) {
  source draft := peek(props.note.body)
  id = props.note.id
  { note } = props
  ${extra}
  action send() { try { ${body} } catch (e) {} }
  <button onClick={${click}}>{id}{note.body}</button>
}
export default component App() {
  source n := { id: 1, body: "" }
  <Editor note={n} names={[]} done={i => {}} />
}`, late ? ["PROP_AFTER_AWAIT"] : [], { "host.d.rx": "export fn check(b: string): Promise<string>\nexport fn save(id: number, body: string): Promise<void>\nexport fn later(f: handler () => void): void\nexport error Empty" });
// RG-1c, SC-2e: `cur` narrowed by `{if cur { … }}` follows a switch to the next entity; a run takes what it needs first.
for (const [body, late] of [
  ["let ok = await check(\"\"); await save(cur.id, ok)", true],
  ["let id = cur.id; let ok = await check(\"\"); await save(id, ok)", false],
  ["let ok = await check(\"\"); await save(peek(cur.id), ok)", false],
  ["let c = cur; let ok = await check(\"\"); await save(c.id, ok)", false],
]) test("narrowed after a wait " + body, `import { check, save } from "./host.js"
export default component App() {
  source cur: { id: number } | null := { id: 1 }
  <div><button onClick={() => { cur := { id: 2 } }}>next</button>{if cur { <button onClick={() => { try { ${body} } catch (e) {} }}>save</button> }}</div>
}`, late ? ["PROP_AFTER_AWAIT"] : [], { "host.d.rx": "export fn check(b: string): Promise<string>\nexport fn save(id: number, body: string): Promise<void>" });
test("dropped reply in expression handler", 'import { start } from "./host.js"\nexport default component App() { <button onClick={() => start()}/> }', ["DISPOSER_DROPPED"], host);
test("instantiation still needs a binding", 'import { mount } from "./host.js"\nexport default component App() { action f() { let s = mount(); s() } <p/> }', ["INSTANTIATION_NOT_BOUND"],
  { "host.d.rx": "export fn mount(): cleanup () => void instantiates" });
test("a pure callback factory owes no cleanup", 'import { factory } from "./host.js"\nexport default component App() { action f() { factory() } <p/> }', [],
  { "host.d.rx": "export pure fn factory(): () => void" });
// EF-5a: where a release answered by a call goes. A position that certainly drops one is refused; in an effect's own run
// any call that returns one may be left bare (compile/cleanup.ts takes it as it runs).
const releases = { "host.d.rx": `export fn start(): cleanup () => void
export fn maybe(): (cleanup () => void) | undefined
export fn on(name: string, f: handler () => void): cleanup () => void
export fn later(f: handler () => void): void
export fn each(f: tracked () => void): void
export const bus: { on(name: string, f: handler () => void): cleanup () => void }` };
const held = (where, body) => `import { start, maybe, on, bus, later, each } from "./host.js"
export default component App() {
  source open := true
  source names := ["a", "b"]
  source stop: (() => void) | undefined := undefined
  source stops: (() => void)[] := []
  action go() { ${where === "action" ? body : ""} }
  ${where === "effect" ? `effect (open) { ${body} }` : ""}
  <button onClick={() => { ${where === "handler" ? body : "go()"} }}>{names.length}{stops.length}{open}</button>
}`;
for (const [body, effect, hand] of [
  ["start()", 0, "DISPOSER_DROPPED"], ["maybe()", 0, "DISPOSER_DROPPED"],
  ['bus.on("a", () => {})', 0, "DISPOSER_DROPPED"],
  ["peek(names).forEach(n => on(n, () => {}))", 0, "DISPOSER_DROPPED"],
  ["peek(names).forEach(n => { on(n, () => {}) })", 0, "DISPOSER_DROPPED"],
  ["if (peek(names).length) start()", 0, "DISPOSER_DROPPED"],
  ["let s = start(); s()", 0, 0], ["let s = start(); stop := () => s", 0, 0],
  ["let rs = peek(names).map(n => on(n, () => {})); rs.forEach(r => r())", 0, 0],
  ["stop := start()", "RELEASE_AS_UPDATER", "RELEASE_AS_UPDATER"],
  ["let s = start(); stop := s", "RELEASE_AS_UPDATER", "RELEASE_AS_UPDATER"],
  ["let s = start(); stops := [...peek(stops), s]", 0, 0],
  ["let s = start(); stops := all => [...all, s]", 0, 0],
  ["later(() => start())", "DISPOSER_DROPPED", "DISPOSER_DROPPED"], ["later(() => { start() })", "DISPOSER_DROPPED", "DISPOSER_DROPPED"],
  ["onFlush(() => start())", "DISPOSER_DROPPED", "DISPOSER_DROPPED"],
]) {
  for (const where of ["effect", "action", "handler"]) { const want = where === "effect" ? effect : hand;
    test("release, " + where + ": " + body, held(where, body), want ? [want] : [], releases); }
}
// A declared action always returns a promise, including one whose body
// runs synchronously. A release inside that promise is never registered.
for (const [body, fail] of [
  ["return begin()", true], ["let f = begin; return f()", true], ["let p = begin(); return p", true],
  ["if (true) { return begin() }", true], ["return true ? begin() : undefined", true],
  ["return { stop: begin() }", true], ["return late()", true], ["return subscribe()", false],
  ["let stop = subscribe(); return stop", false], ["return () => { close() }", false],
  ["let f = () => { return subscribe() }; return f()", false], ["close()", false],
]) across("synchronous effect cleanup " + body, 'import { start } from "./host.js"\nexport action begin() { return start() }\nexport action close() {}\n',
  ["begin", "close"], "effect () { " + body + " }\n<p/>", fail ? ["AWAIT_IN_EFFECT"] : [], {
    top: 'import { subscribe, late } from "./events.js"\n',
    files: { ...releases, "events.d.rx": "export fn subscribe(): () => void\nexport fn late(): Promise<() => void>\n" },
  });
// What an action answers travels in its module's signature.
for (const [body, kept] of [["return start()", false], ["let s = start(); return s", false], ["return { stop: start() }", true], ["return maybe()", false], ["return inner()", false]])
  for (const from of [true, false]) for (const [use, want] of [["begin()", "DISPOSER_DROPPED"], ["let s = begin(); stop := () => s", 0], ["stop := begin()", kept ? 0 : "RELEASE_AS_UPDATER"]]) {
    const lib = `import { start, maybe } from "./host.js"
action inner() { return start() }
export action begin() { ${body} }`;
    test("release through an action " + [body, use, from], `${from ? 'import { begin } from "./two.rx"' : lib}
export default component App() {
  source stop: unknown := undefined
  <button onClick={() => { ${use} }}>{stop ? 1 : 2}</button>
}`, want ? [want] : [], { ...releases, ...(from && { "lib.rx": lib, "two.rx": 'export { begin } from "./lib.rx"' }) });
  }
for (const [type, code] of [
  ["fn f(): cleanup () => void"], ["fn f(): cleanup VoidFunction"], ["fn f(): (cleanup () => void) | undefined"], ["fn f(): null | (cleanup () => void)"],
  ["const b: { on(n: string): cleanup () => void }"], ["const b: { on: (n: string) => cleanup () => void }"], ["fn f(): { on(n: string): (cleanup () => void) | null }"],
  ["type Bus = { on(n: string): cleanup () => void }"], ["interface Bus { on(n: string): cleanup () => void }"], ["fn f(): (g: () => void) => cleanup () => void"],
  ["fn f(): Promise<cleanup () => void>", 1], ["fn f(): { stop: cleanup () => void }", 1], ["fn f(): [number, cleanup () => void]", 1],
  ["fn f(): (cleanup () => void)[]", 1], ["fn f(): Array<cleanup () => void>", 1], ["fn f(stop: cleanup () => void): void", 1],
  ["fn f(): (cleanup () => void) | string", 1], ["const stop: cleanup () => void", 1], ["type Stop = cleanup () => void", 1], ["fn f(): () => Promise<cleanup () => void>", 1],
  ["const b: { on(n: string): (cleanup () => void)[] }", 1], ["const b: { on(n: string, f: cleanup () => void): void }", 1], ["interface Bus { stop: cleanup () => void }", 1],
  ["fn f(): () => cleanup () => number", 1], ["fn f(): cleanup () => number", "PARSE"], ["pure fn f(): cleanup () => void", "PARSE"],
]) test("contract " + type, 'import { x } from "./host.js"\nexport default component App() { <p>{x}</p> }', code ? [code === 1 ? "CONTRACT_WORD_UNREAD" : code] : [], { "host.d.rx": "export const x: number\nexport " + type });
test("dead alias", 'import { start } from "./host.js"\nexport default component App() { action f() { let s = start(); let copy = s } <p/> }', ["DISPOSER_DROPPED"], host);
for (const [body, later] of [
  ["let f = () => { n := v => v + 1 }; f()"],
  ["run(() => { n := v => v + 1 })"],
  ["[1].forEach(() => { n := v => v + 1 })"],
  ["onFlush(() => { n := v => v + 1 })"],
  ["wrapped()"],
  ["later(() => { n := v => v + 1 })", true],
]) test("feedback " + body, `import { later } from "./host.js"
export default component App() {
  source n := 0
  action run(f: () => void) { f() }
  action wrapped() { let f = () => { n := v => v + 1 }; f() }
  effect (n) { ${body} }
  <p>{n}</p>
}`, later ? [] : ["EFFECT_WRITES_OWN_SOURCE"], { "host.d.rx": "export fn later(f: handler () => void): void" });
// eval/results/package-audit-2026-12-17: O-3/O-4 through a record's field and a list's item, and C-3 through a callback an
// action calls, in one module, through a source import and through each printed signature (two.rx re-exports lib.rx).
// Capture-free, immediate, nonretaining, deferred, stored and unused controls stay accepted.
const auditLeaf = `import { later } from "./host.js"
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action relay(send: (read: () => number) => void, read: () => number) { send(read) }
export action boxed(o: { read: () => number }) { register(o.read) }
export action pair(o: { send: (read: () => number) => void; read: () => number }) { o.send(o.read) }
export action via(send: (read: () => number) => void, o: { read: () => number }) { send(o.read) }
export action pack(o: { send: (read: () => number) => void }, read: () => number) { o.send(read) }
export fn pass<T>(v: T): T => v
export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: () => void) { f() }
export action call(read: () => number) { let v = read() }
export action ignore(f: () => void) { }
export source saved: (() => void)[] := []
export action stash(f: () => void) { saved := [...saved, f] }
export action twice(f: () => void) { invoke(f) }
export action each(f: () => void) { [f].forEach(g => { g() }) }
export action field(o: { run: () => void }) { o.run() }
export action aliased(o: { run: () => void }) { let r = o.run; r() }
export action handed(f: () => void) { later(f) }
export action deep(o: { send: (read: () => number) => void }, read: () => number) { pack(o, read) }
export fn apply(f: () => void) => f()
export fn skip(f: () => void) => 0
export fn defer(f: () => void) => () => f()
`;
const auditNames = "register, kept, relay, boxed, pair, via, pack, pass, count, bump, invoke, call, ignore, saved, stash, twice, each, field, aliased, handed, deep, apply, skip, defer";
const auditHost = { "host.d.rx": "export fn later(f: handler () => void): void" };
function audit(id, body, want) {
  const app = "\nexport default component App() {\n" + body + "\n}";
  test("audit local " + id, auditLeaf + app, want, auditHost);
  test("audit import " + id, `import { ${auditNames} } from "./two.rx"` + app, want, { ...auditHost, "lib.rx": auditLeaf, "two.rx": `export { ${auditNames} } from "./lib.rx"` });
}
const region = s => `source show := true\nsource answer := 0\n<div>{if show { source n := 7\n<button onClick={() => { ${s} }}>keep</button> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`;
for (const s of ["register(F)", "relay(register,F)", "boxed({read:F})", "pair({send:register,read:F})", "via(register,{read:F})", "pack({send:register},F)",
  "pass(register)(F)", "pass(relay)(register,F)", "[register].forEach(f => { f(F) })", "let o = {send:register}; o.send(F)", "let r = () => register; r()(F)",
  "invoke(() => { register(F) })", "deep({send:register},F)", "[() => n].forEach(register)", "[() => n].map(f => register(f))",
  "let fs = [register]; fs.forEach(f => { f(F) })", "let o = {send:register}; pack(o, F)", "[{send:register}].forEach(o => { o.send(F) })"]) {
  audit("retains " + s, region(s.replaceAll("F", "() => n")), ["REGION_ESCAPE"]);
  if (s.includes("F")) audit("capture-free " + s, region(s.replaceAll("F", "() => 9")), []);
}
for (const s of ["pack({send:call},() => n)", "pair({send:call,read:() => n})", "[call].forEach(f => { f(() => n) })", "[() => n].forEach(call)", "relay(call, () => n)"])
  audit("immediate " + s, region(s), []);
audit("same region", region("pack({send:keep}, () => n)").replace("source n := 7", "source n := 7\nsource mine: (() => number)[] := []\naction keep(f: () => number) { mine := [...mine, f] }"), []);
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
for (const s of ["bump()", "invoke(bump)", "invoke(() => { bump() })", "let a=invoke; a(bump)", "pass(invoke)(bump)", "pass(bump)()", "[bump].forEach(f => { f() })",
  "let o = {run:bump}; o.run()", "twice(bump)", "each(bump)", "field({run: bump})", "aliased({run: bump})", "[bump].forEach(f => f())", "let fs = [bump]; fs.forEach(f => { f() })",
  "apply(bump)", "let ap = apply; ap(bump)", "pass(apply)(bump)", "invoke(() => { apply(bump) })"])
  audit("feedback " + s, loop(s), ["EFFECT_WRITES_OWN_SOURCE"]);
for (const s of ["ignore(bump)", "stash(bump)", "handed(bump)", "invoke(() => {})", "field({run: () => {}})", "skip(bump)", "let d = defer(bump)"])
  audit("no feedback " + s, loop(s), []);
// eval/results/callback-bounds-2026-12-18: the callback analysis had depth limits past which it took a callback as not
// called and not kept — 8 nested closures, 4 levels of fields and items, 16 alias steps, 8 prop-alias steps, 64 fixpoint
// rounds. Each shape is checked just below, at and above its old limit, local and through a re-exporting two.rx (and the
// printed signatures, by the suite's rerun), with capture-free, ignoring, deferred, handled, same-region and unrelated-data
// controls. Each "above" case was accepted by both checkers before.
const boundsLeaf = `import { later } from "./host.js"
export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export fn apply(f: () => void) => f()
export fn defer(f: () => void) => () => f()
export action handed(f: () => void) { later(f) }
`;
const boundsNames = ["count", "bump", "kept", "register", "apply", "defer", "handed"];
function bound(id, extra, body, want, names = []) {
  const app = "\nexport default component App() {\n" + body + "\n}";
  const all = [...boundsNames, ...names].join(", ");
  test("bounds local " + id, boundsLeaf + extra + app, want, auditHost);
  test("bounds import " + id, `import { ${all} } from "./two.rx"` + app, want, { ...auditHost, "lib.rx": boundsLeaf + extra, "two.rx": `export { ${all} } from "./lib.rx"` });
}
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const nest = (n, inner, wrap) => { let s = inner; for (let i = 0; i < n; i++) s = wrap(s); return s; };
const keys = n => Array.from({ length: n }, (_, i) => "k" + i);
const record = (n, v) => keys(n).reduceRight((s, k) => `{${k}: ${s}}`, v);
const inApply = s => `apply(() => ${s})`;
// closures nested at a call (8), in an fn's body and an action's
for (const n of [1, 8, 9, 24]) {
  bound(`nested closures ${n}`, "", loop(nest(n, "apply(bump)", inApply)), W);
  bound(`fn nests ${n}`, `export fn deep(f: () => void) => ${nest(n, "f()", inApply)}\n`, loop("deep(bump)"), W, ["deep"]);
  bound(`action nests ${n}`, `export action deep(f: () => void) { ${nest(n, "f()", inApply)} }\n`, loop("deep(bump)"), W, ["deep"]);
}
for (const n of [9, 24]) {
  bound(`nested closures, nothing written ${n}`, "", loop(nest(n, "apply(() => 0)", inApply)), []);
  bound(`nested closures, deferred ${n}`, "", loop("let unused = " + nest(n, "defer(bump)", inApply)), []);
  bound(`nested closures, implicit cleanup ${n}`, "", loop(nest(n, "defer(bump)", inApply)), W);
  bound(`nested closures, handled ${n}`, "", loop(nest(n, "handed(bump)", inApply)), []);
  bound(`fn nests, ignored ${n}`, `export fn deep(f: () => void) => ${nest(n, "0", inApply)}\n`, loop("deep(bump)"), [], ["deep"]);
}
// a chain of named closures (each level cost two of the 8 steps)
for (const n of [4, 5, 12]) {
  const chain = (body) => Array.from({ length: n }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => ${body}`).join("; ");
  bound(`closure chain ${n}`, "", loop(`${chain("g()")}; c${n - 1}(bump)`), W);
  if (n === 12) bound(`closure chain, ignored ${n}`, "", loop(`${chain("0")}; c${n - 1}(bump)`), []);
}
// fields and items held deeper than 4 levels, called (C-3) and kept (O-4b)
for (const n of [4, 5, 12]) {
  bound(`field depth ${n}`, `export action reach(o: any) { o.${keys(n).join(".")}() }\n`, loop(`let o = ${record(n, "bump")}; reach(o)`), W, ["reach"]);
  bound(`item depth ${n}`, `export action reach(o: any) { o${"[0]".repeat(n)}() }\n`, loop(`let o = ${nest(n, "bump", s => `[${s}]`)}; reach(o)`), W, ["reach"]);
  const pack = `export action pack(o: any, read: () => number) { o.${keys(n).join(".")}(read) }\n`;
  bound(`receiver depth ${n}`, pack, region(`let o = ${record(n, "register")}; pack(o, () => n)`), K, ["pack"]);
  bound(`receiver depth, capture-free ${n}`, pack, region(`let o = ${record(n, "register")}; pack(o, () => 9)`), [], ["pack"]);
}
bound("field depth, ignored 12", "export action reach(o: any) { let x = o }\n", loop(`let o = ${record(12, "bump")}; reach(o)`), [], ["reach"]);
bound("field depth, nothing written 12", `export action reach(o: any) { o.${keys(12).join(".")}() }\n`, loop(`let o = ${record(12, "() => 0")}; reach(o)`), [], ["reach"]);
bound("unrelated deep data 12", "", loop(`let o = ${record(12, "bump")}; apply(() => 0)`), []);
bound("receiver depth, same region 12", `export action pack(o: any, read: () => number) { o.${keys(12).join(".")}(read) }\n`,
  region(`let o = ${record(12, "keep")}; pack(o, () => n)`).replace("source n := 7", "source n := 7\nsource mine: (() => number)[] := []\naction keep(f: () => number) { mine := [...mine, f] }"), [], ["pack"]);
// a wide record: one of 300 fields
const wide = v => `{${Array.from({ length: 300 }, (_, i) => `w${i}: ${i === 150 ? v : "() => 0"}`).join(", ")}}`;
bound("wide record 300", "export action reach(o: any) { o.w150() }\n", loop(`let o = ${wide("bump")}; reach(o)`), W, ["reach"]);
bound("wide record 300, nothing written", "export action reach(o: any) { o.w150() }\n", loop(`let o = ${wide("() => 0")}; reach(o)`), [], ["reach"]);
// alias chains: a parameter's part through `let` (16), a closure through names (16), a prop through equations (8)
for (const n of [16, 17, 30]) {
  const chain = Array.from({ length: n }, (_, i) => `let m${i} = ${i ? "m" + (i - 1) : "o"}.k${i}`).join("; ");
  bound(`member alias chain ${n}`, `export action reach(o: any) { ${chain}; m${n - 1}() }\n`, loop(`reach(${record(n, "bump")})`), W, ["reach"]);
}
for (const n of [14, 15, 30])
  bound(`closure alias chain ${n}`, "", loop(["let k0 = (g: () => void) => g()", ...Array.from({ length: n }, (_, i) => `let k${i + 1} = k${i}`), `k${n}(bump)`].join("; ")), W);
for (const n of [8, 9, 20]) for (const free of [false, true]) {
  const eqs = Array.from({ length: n }, (_, i) => `  a${i} = ${i ? "a" + (i - 1) : "props.keep"}`).join("\n");
  bound(`prop alias chain ${n}${free ? ", capture-free" : ""}`, "", `${region("").replace(/<div>.*$/s, "")}
<div>{if show { <Child keep={register} /> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`,
    free ? [] : K);
  const last = cases.length;
  for (const c of cases.slice(last - 2)) c.files["main.rx"] = c.files["main.rx"].replace("\nexport default component App()", `\ncomponent Child(props: { keep: (read: () => number) => void }) {\n${eqs}\n  source n := 7\n  <button onClick={() => { a${n - 1}(() => ${free ? "9" : "n"}) }}>keep</button>\n}\nexport default component App()`);
}
// fixpoint rounds: a chain of actions each handing its callback to the next (64)
for (const n of [64, 65, 130]) for (const calls of [true, false]) {
  const chain = Array.from({ length: n }, (_, i) => i === n - 1 ? `export action q${i}(f: () => void) { ${calls ? "f()" : ""} }` : `export action q${i}(f: () => void) { q${i + 1}(f) }`).join("\n") + "\n";
  if (calls || n === 130) bound(`action chain ${n}${calls ? "" : ", never called"}`, chain, loop("q0(bump)"), calls ? W : [], keys(n).map(k => "q" + k.slice(1)));
}
// recursion
bound("recursive fn", "export fn spin(f: () => void, n: number) => n > 0 ? spin(f, n - 1) : f()\n", loop("spin(bump, 3)"), W, ["spin"]);
bound("recursive fn, ignored", "export fn spin(f: () => void, n: number) => n > 0 ? spin(f, n - 1) : 0\n", loop("spin(bump, 3)"), [], ["spin"]);
bound("mutual actions", "export action ping(f: () => void, n: number) { if (n > 0) { pong(f, n - 1) } else { f() } }\nexport action pong(f: () => void, n: number) { ping(f, n) }\n", loop("pong(bump, 3)"), W, ["ping", "pong"]);
// an expression closure's own summary, carried by its value: an export, a selection, a record a fn answers
bound("exported closure", "export apply2 = (f: () => void) => f()\n", loop("apply2(bump)"), W, ["apply2"]);
bound("exported closure, selected", "export apply2 = (f: () => void) => f()\nexport fn pass<T>(v: T): T => v\n", loop("pass(apply2)(bump)"), W, ["apply2", "pass"]);
bound("exported closure, ignored", "export apply2 = (f: () => void) => 0\n", loop("apply2(bump)"), [], ["apply2"]);
const made = "export fn mk() => ({ run: (f: () => void) => f(), skip: (f: () => void) => 0 })\n";
bound("a made record's closure", made, loop("mk().run(bump)"), W, ["mk"]);
bound("a made record's closure, ignored", made, loop("mk().skip(bump)"), [], ["mk"]);
// SC-4a: an event is steered during its dispatch.
for (const [body, late] of [
  ["e.preventDefault(); await check()"], ["e.preventDefault(); try { await check() } catch (x) {}"], ["if (e.key) { e.stopPropagation() } ; await check()"],
  ["await check(); e.preventDefault()", 1], ["let r = await check() catch (x) => 0; if (r) e.preventDefault()", 1], ["try { await check() } catch (x) { e.stopPropagation() }", 1],
  ["let ev = e; await check(); ev.stopImmediatePropagation()", 1], ["for (const n of [1, 2]) { e.preventDefault(); await check() }", 1],
  ["await check(); let keep = e.type; note(keep, props.id)", "both"],
  ["await check(); stop(e)", 1], ["stop(e); await check()"], ["slow(e)", 1],
  ["await check(); later(() => { e.preventDefault() })", 1], ["await check(); later(ev => { ev.preventDefault() })"],
  ["let box = { preventDefault: () => {} }; await check(); box.preventDefault()"], ["await check(); e.preventDefault(); note(1, props.id)", "two"],
]) test("event after a wait: " + body, `import { check, later, note } from "./host.js"
component Form(props: { id: number }) {
  action stop(ev: any) { ev.preventDefault() }
  action slow(ev: any) { ${body === "slow(e)" ? "try { await check() } catch (x) {}; ev.preventDefault()" : ""} }
  <form onSubmit={e => { ${body} }}>{props.id}</form>
}
export default component App() { source id := 1
  <Form id={id} /> }`, late === "both" ? ["PROP_AFTER_AWAIT"] : late === "two" ? ["EXPIRED_EVENT_FIELD", "PROP_AFTER_AWAIT"] : late ? ["EXPIRED_EVENT_FIELD"] : [],
  { "host.d.rx": "export fn check(): Promise<number>\nexport fn note(a: any, id: number): void\nexport fn later(f: handler (ev: any) => void): void" });
// C-3: an effect's cleanup runs when its inputs change, and what it gives onSettled after each run.
for (const [body, want] of [
  ["return () => { n := 0 }", 1], ["return () => { n := v => v + 1 }", 1], ["() => { n := 0 }", 1], ["if ($0) { return () => { n := 0 } }", 1],
  ["let off = () => { n := 0 }; return off", 1], ["return () => { reset() }", 1], ["return reset", 1], ["return () => { outside() }", 1],
  ["return () => { twice = n * 2; n := 0 }", "PARSE"],
  ["onSettled(() => { n := v => v + 1 })", 1], ["onSettled(() => { reset() })", 1], ["onFlush(() => reset())", 1],
  ["return () => { m := 0 }"], ["return () => { later(() => { n := 0 }) }"], ["onSettled(() => { m := 1 })"], ["onSettled(() => { later(reset) })"],
]) for (const input of ["n", "twice"]) if (want !== "PARSE") test("feedback through a cleanup " + [input, body], `import { later } from "./host.js"
import { n, outside } from "./two.rx"
export default component App() {
  source m := 0
  twice = n * 2
  action reset() { outside() }
  effect (${input}) { ${body} }
  effect () { return () => { outside() } }
  <p>{n}{m}</p>
}`.replace(body.includes("n :=") ? /import \{ n, outside \}.*\n/ : /$^/, "import { outside } from \"./two.rx\"\n").replace("  source m := 0", body.includes("n :=") ? "  source m := 0\n  source n := 0" : "  source m := 0")
  .replace("{ outside() }\n  effect (", body.includes("n :=") ? "{ n := 0 }\n  effect (" : "{ outside() }\n  effect ("),
  want ? ["EFFECT_WRITES_OWN_SOURCE"] : [], { "host.d.rx": "export fn later(f: handler () => void): void",
    "lib.rx": "export source n := 0\nexport action outside() { n := 0 }", "two.rx": 'export { n, outside } from "./lib.rx"' });
test("constant equation", "export default component App() { k = 3\n source z := k\n <p>{z}</p> }");
// E-4: a seed that calls a closure of a constant record reads what the closure reads (bench frozen-read)
for (const [init, want] of [["fmt.total()", ["SNAPSHOT_INITIALIZER"]], ["fmt.unit()", []], ["peek fmt.total()", []]])
  test("seed through a record's closure: " + init, `export default component App() {
  source count := 0
  fmt = { total: () => \`\${count} items\`, unit: () => "items" }
  source seeded := ${init}
  <p>{seeded}{fmt.total()}</p>
  <button onClick={() => { count := count + 1 }}>add</button>
}`, want);
for (const dynamic of [true, false]) {
  test("imported constant " + dynamic, 'import { k } from "./two.rx"\nexport default component App() { source z := k\n <p>{z}</p> }',
    dynamic ? ["SNAPSHOT_INITIALIZER"] : [], { "two.rx": 'export { k } from "./lib.rx"', "lib.rx": dynamic ? "export source k := 3" : "export k = 3" });
  const lib = `import { get } from "./api.js"
export fn read(n: number) { x = await get(n)${dynamic ? "" : " -> 0"}
  x }`;
  for (const imported of [true, false]) test("seeded factory " + [dynamic, imported], `${imported ? 'import { read } from "./two.rx"' : lib}
export default component App() {
  x = read(1)
  errored fallback(e) { <p>error</p> } { <p>{x}</p> }
}`, dynamic ? ["ASYNC_OUTSIDE_LOADING_BOUNDARY"] : [], { "api.d.rx": "export pure fn get(n: number): Promise<number>",
    ...(imported && { "lib.rx": lib, "two.rx": 'export { read } from "./lib.rx"' }) }, true);
}
// eval/results/callback-followups-2026-12-18: (1) a function a call answers, called (`defer(bump)()` in an effect that
// reads what `bump` writes), named, handed on or kept, with immediate, deferred and never-called controls; (2) a record
// receiver narrowed to the field called (each unsafe row beside a safe one that moves the writer to another field; a key not
// written as a literal, and the whole argument called, stay whole); (3) a parameter reached through a record, a list, a fn's
// answer (`pick(o)()`), a call's answer (`o.get()()`), or handed to another parameter (`o(f)`). Each "unsafe" row of (1) and
// (3) was accepted by both checkers before; each "safe" row of (2) was refused.
const followLeaf = `import { later } from "./host.js"
export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => void) { f() }
export action ignore(f: () => void) { }
export action handed(f: () => void) { later(f) }
export fn apply(f: () => void) => f()
export fn defer(f: () => void) => () => f()
export fn wrap(f: () => void) => () => apply(f)
export fn defer2(f: () => void) => defer(f)
export fn curry(f: () => void) => () => () => f()
export fn mkRec(f: () => void) => ({ run: () => f(), skip: () => 0 })
export fn mkRec2(f: () => void) => ({ mk: () => () => f() })
export fn deferIgnore(f: () => void) => () => 0
export fn keepVia(reg: (read: () => number) => void, read: () => number) => () => reg(read)
export fn defer3(f: (g: () => void) => void, g: () => void) => () => f(g)
export d0 = defer(bump)
export action act2(f: () => void) { let d = defer(f) }
export fn h2(f: () => void) => defer(f)
export action reach(o: any) { o.k() }
export fn reachF(o: any) => o.k()
export action reach2(o: any) { o.a.b() }
export action reach3(o: any) { let g = o.k; g() }
export action reachDyn(o: any, key: string) { o[key]() }
export action reachAll(o: any) { o() }
export action hand(o: any) { invoke(o.k) }
export fn handF(o: any) => reachF(o.a)
export action relay(o: any, read: () => number) { o.send(read) }
export action relay2(o: any, read: () => number) { let s = o.ch.send; s(read) }
export action relayDyn(o: any, key: string, read: () => number) { o[key](read) }
export action relayVia(o: any, read: () => number) { relay(o.inner, read) }
export action relayGot(o: any, read: () => number) { let s = o.get(); s(read) }
export action wrapped(o: any) { let p = { inner: o }; p.inner.k() }
export action wrapped2(o: any) { let p = [o]; p[0]() }
export action via(o: any) { reachAll(o.k) }
export action got(o: any) { let g = o.get(); g() }
export action got2(o: any) { o.get()() }
export action nested(o: any) { let c = o.a; let d = c.b; d.k() }
export action lit(o: any) { o["k"]() }
export action deep(o: any) { o.a.b.c.d.e.f.g.h.i.j() }
export action twice(o: any) { reach(o.a); reach(o.b) }
export fn pickK(o: any) => o.k
export action viaPick(o: any) { pickK(o)() }
export fn same(o: any) => o
export action viaSame(o: any) { same(o)() }
export action hof(o: any, f: any) { o(f) }
export fn hofF(o: any, f: any) => o(f)
export action hofK(o: any, f: any) { o.k(f) }
`;
const followNames = [...followLeaf.matchAll(/^export (?:source|action|fn) (\w+)|^export (\w+) =/gm)].map(m => m[1] ?? m[2]).join(", ");
function follow(id, body, want) {
  const app = "\nexport default component App() {\n" + body + "\n}";
  test("followups local " + id, followLeaf + app, want, auditHost);
  test("followups import " + id, `import { later } from "./host.js"\nimport { ${followNames} } from "./two.rx"` + app, want, { ...auditHost, "lib.rx": followLeaf, "two.rx": `export { ${followNames} } from "./lib.rx"` });
}
{
  const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
  const loop = (s, pre = "") => `${pre}effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
  for (const s of ["defer(bump)()", "let d = defer(bump); d()", "let d = defer(bump); let e = d; e()", "wrap(bump)()", "defer2(bump)()", "defer(defer(bump))()()",
    "curry(bump)()()", "mkRec(bump).run()", "let r = mkRec(bump); r.run()", "d0()", "let d = defer(bump); invoke(d)", "apply(defer(bump))",
    "[defer(bump)].forEach(f => f())", "defer(() => bump())()", "defer(() => apply(bump))()", "apply(() => defer(bump)())", "let d = defer(bump); apply(() => d())",
    "({ k: defer(bump) }).k()", "invoke(defer(bump))", "defer3(invoke, bump)()", "let d = defer3(invoke, bump); d()", "let g = defer; g(bump)()"])
    follow("returned " + s, loop(s), W);
  for (const s of ["defer(bump)", "let d = defer(bump)", "defer(() => 0)()", "later(defer(bump))", "deferIgnore(bump)()", "curry(bump)()", "mkRec(bump).skip()",
    "let d = defer(bump); later(d)", "let d = defer(bump); let e = () => d()", "wrap(() => 0)()", "defer3(invoke, () => 0)()", "act2(bump)",
    "h2(bump)", "mkRec2(bump).mk()", "handed(defer(bump))", "let d = defer(bump); let o = { d }"])
    if (["defer(bump)", "curry(bump)()", "h2(bump)", "mkRec2(bump).mk()"].includes(s)) {
      follow("implicit cleanup " + s, loop(s), W);
      follow("returned control " + s, loop("let unused = " + s), []);
    } else follow("returned control " + s, loop(s), []);
  // what is given to a callee not known here is taken as run by it (callback-simplify-2026-12-19)
  follow("returned refused, conservatively: defer3(ignore, bump)()", loop("defer3(ignore, bump)()"), W);
  for (const s of ["keepVia(register, () => n)()", "let r = keepVia(register, () => n); r()", "keepVia(register, () => n)"]) follow("returned retain " + s, region(s), K);
  follow("returned retain control keepVia(register, () => 9)()", region("keepVia(register, () => 9)()"), []);
  follow("returned cleanup defer(bump)", "effect (count) { return defer(bump) }\n<p>{count}</p>", W);
  follow("returned cleanup let d", "effect (count) { let d = defer(bump); return d }\n<p>{count}</p>", W);
  follow("returned cleanup control", "effect (count) { return defer(() => 0) }\n<p>{count}</p>", []);
  for (const [unsafe, safe] of [
    ["reach({ k: bump, o: () => 0 })", "reach({ k: () => 0, o: bump })"], ["reachF({ k: bump, o: () => 0 })", "reachF({ k: () => 0, o: bump })"],
    ["reach2({ a: { b: bump }, c: () => 0 })", "reach2({ a: { b: () => 0, c: bump }, c: bump })"], ["reach3({ k: bump, o: () => 0 })", "reach3({ k: () => 0, o: bump })"],
    ["hand({ k: bump, o: () => 0 })", "hand({ k: () => 0, o: bump })"], ["handF({ a: { k: bump }, o: bump })", "handF({ a: { k: () => 0, o: bump }, o: bump })"],
    ["let r = { k: bump, o: () => 0 }; reach(r)", "let r = { k: () => 0, o: bump }; reach(r)"], ["let r = { k: bump }; let q = r; reach(q)", "let r = { k: () => 0, o: bump }; let q = r; reach(q)"],
    ["reach($0 > 1 ? { k: bump } : { k: () => 0 })", "reach($0 > 1 ? { k: () => 0, o: bump } : { k: () => 0 })"], ["reach({ ...{ k: bump }, o: () => 0 })", "reach({ ...{ o: bump }, k: () => 0 })"],
    ["let o = { k: bump, x: () => 0 }; o.k()", "let o = { k: () => 0, x: bump }; o.k()"], ["twice({ a: { k: () => 0 }, b: { k: bump } })", "twice({ a: { k: () => 0 }, b: { k: () => 0 }, c: bump })"],
    ["deep({ a: { b: { c: { d: { e: { f: { g: { h: { i: { j: bump } } } } } } } } } })", "deep({ a: { b: { c: { d: { e: { f: { g: { h: { i: { j: () => 0 } } } } } } } } }, z: bump })"],
    ["hofK({ k: invoke }, bump)", "hofK({ k: invoke, o: bump }, () => 0)"], ["got({ get: () => bump })", "got({ get: () => () => 0, o: bump })"], ["viaPick({ k: bump })", "viaPick({ k: () => 0, o: bump })"],
  ]) { follow("field unsafe " + unsafe, loop(unsafe), W); follow("field safe " + safe, loop(safe), []); }
  for (const s of ["reachDyn({ k: () => 0, o: bump }, \"k\")", "reachAll(bump)", "via({ k: bump, o: () => 0 })", "nested({ a: { b: { k: bump } } })", "lit({ k: bump })",
    "reach([{ k: bump }][0])", "reach({ k: () => bump() })", "got2({ get: () => bump })", "viaSame(bump)", "wrapped({ k: bump })", "wrapped2(bump)", "hof(invoke, bump)", "hofF(invoke, bump)"])
    follow("field unsafe " + s, loop(s), W);
  follow("field unsafe reach(mk())", loop("reach(mk())", "fn mk() => { k: bump }\n"), W);
  follow("field safe hof(invoke, () => 0)", loop("hof(invoke, () => 0)"), []);
  for (const [unsafe, safe] of [
    ["relay({ send: register, o: invoke }, () => n)", "relay({ send: invoke, o: register }, () => n)"],
    ["relay2({ ch: { send: register }, o: invoke }, () => n)", "relay2({ ch: { send: invoke, o: register }, o: register }, () => n)"],
    ["let r = { send: register, o: invoke }; relay(r, () => n)", "let r = { send: invoke, o: register }; relay(r, () => n)"],
    ["let o = { send: register, x: invoke }; o.send(() => n)", "let o = { send: invoke, x: register }; o.send(() => n)"],
  ]) { follow("field unsafe " + unsafe, region(unsafe), K); follow("field safe " + safe, region(safe), []); }
  for (const s of ["relayDyn({ send: invoke, o: register }, \"send\", () => n)", "relayVia({ inner: { send: register } }, () => n)", "relayGot({ get: () => register }, () => n)"])
    follow("field unsafe " + s, region(s), K);
}
// eval/results/callback-followups-2-2026-12-18: (1) what a source may hold, called or handed on in an effect (`$1()`,
// `reach($1)`, `$1.k()`) or called with a closure of a nested region: its first value and each value written, an updater's
// answer, through aliases, records, choices, a local action or closure that writes a parameter, and opaque where given from
// elsewhere (an exported action's parameter typed `any`); (2) what an action answers from part of its parameter (`return
// o.k`), called by its caller directly, nested, aliased, awaited or handed on; (3) both across modules, by the signature
// (version 8). Each "unsafe" row was accepted by both checkers before; each "safe" row stays accepted.
{
  const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
  const pair = (leaf, top = "") => {
    const names = [...leaf.matchAll(/^export (?:source|action|fn) (\w+)/gm)].map(m => m[1]).join(", ");
    return (id, body, want) => {
      const app = (top ? "\n" + top : "") + "\nexport default component App() {\n" + body + "\n}";
      test("held local " + id, leaf + app, want);
      test("held import " + id, `import { ${names} } from "./two.rx"` + app, want, { "lib.rx": leaf, "two.rx": `export { ${names} } from "./lib.rx"` });
    };
  };
  const heldLeaf = `export source count := 0
export action bump() { count := count + 1 }
export action reach(o: any) { o.k() }
export action reachAll(o: any) { o() }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => number) { f() }
`;
  const held = pair(heldLeaf);
  const fx = (decls, call, write, inputs = "count, f") => `${decls}\neffect (${inputs}) { if ($0 < 4) { ${call} } }\n<p>{count}</p><button onClick={() => { ${write} }}>swap</button>`;
  for (const [label, decls, call, unsafe, safe] of [
    ["updater answers bump", "source f := () => 0", "$1()", "f := () => bump", "f := () => () => 1"],
    ["replaced by bump", "source f := () => 0", "$1()", "f := () => bump", "f := () => () => 1"],
    ["record written", "source f := { k: () => 0 }", "$1.k()", "f := { k: bump }", "f := { k: () => 1, o: bump }"],
    ["field updater", "source f := { k: () => 0 }", "$1.k()", "f.k := () => bump", "f.k := () => () => 1"],
    ["record via reach", "source f := { k: () => 0 }", "reach($1)", "f := { k: bump }", "f := { k: () => 1, o: bump }"],
    ["whole via reachAll", "source f := () => 0", "reachAll($1)", "f := () => bump", "f := () => () => 1"],
    ["alias in the effect", "source f := () => 0", "let g = $1; g()", "f := () => bump", "f := () => () => 1"],
    ["selection", "source f := () => 0", "($0 > 1 ? $1 : () => 0)()", "f := () => bump", "f := () => () => 1"],
    ["local action calls it", "source f := () => 0\naction call(h: any) { h() }", "call($1)", "f := () => bump", "f := () => () => 1"],
    ["written by a local action", "source f := () => 0\naction set(h: any) { f := () => h }", "$1()", "set(bump)", "set(() => 1)"],
    ["written by a named closure", "source f := () => 0", "$1()", "let set = (h: any) => { f := () => h }; set(bump)", "let set = (h: any) => { f := () => h }; set(() => 1)"],
    ["written through a let", "source f := () => 0", "$1()", "let h = bump; f := () => h", "let h = () => 1; f := () => h"],
    ["two writes, one unsafe", "source f := () => 0", "$1()", "f := () => () => 1; f := () => bump", "f := () => () => 1; f := () => () => 2"],
    ["written by an unnamed closure", "source f := () => 0", "$1()", "[bump].forEach(h => { f := () => h })", "[1].forEach(h => { f := () => () => h })"],
    ["unnamed closure, a record item", "source f := { k: () => 0 }", "$1.k()", "[{ k: bump }].forEach(r => { f := r })", "[{ k: () => 1 }].forEach(r => { f := r })"],
    ["outer action's parameter", "source f := () => 0\naction outer(h: any) { let set = (x: number) => { f := () => h }; set(1) }", "$1()", "outer(bump)", "outer(() => 1)"],
  ]) { held("unsafe " + label, fx(decls, call, unsafe), W); held("safe " + label, fx(decls, call, safe), []); }
  // a parameter of a closure bound to no name is read by mention (MO-10k): all its call gives, at every path; since
  // follow-ups 3 a list method's item, from a list written here, is each item as it is (this row was refused then)
  held("safe an unnamed closure's item, another field", fx("source f := { k: () => 0 }", "$1.k()", "[{ k: () => 1, o: bump }].forEach(r => { f := { k: r.k } })"), []);
  held("unsafe an unnamed closure's item, that field", fx("source f := { k: () => 0 }", "$1.k()", "[{ k: bump, o: () => 1 }].forEach(r => { f := { k: r.k } })"), W);
  held("unsafe equation alias", fx("source f := () => 0\ng = f", "$1()", "f := () => bump", "count, g"), W);
  held("safe equation alias", fx("source f := () => 0\ng = f", "$1()", "f := () => () => 1", "count, g"), []);
  held("unsafe first value", `source f := bump\neffect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, W);
  held("safe first value", `source f := () => 0\neffect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, []);
  held("safe made, not called", fx("source f := () => 0", "let later = () => $1()", "f := () => bump"), []);
  held("safe effect not reading count", `source other := 0\nsource f := () => 0\neffect (other, f) { if ($0 < 4) { $1() } }\n<p>{other}</p><button onClick={() => { f := () => bump }}>swap</button>`, []);
  held("safe a ref callback (the element)", `source el: HTMLElement | null := null\neffect (count, el) { if ($0 < 4) { $1?.remove() } }\n<p ref={e => { el := e }}>{count}</p>`, []);
  held("safe outer action's parameter, data", fx("source f := () => 0\naction outer(h: number) { let set = (x: number) => { f := () => () => h + x }; set(1) }", "$1()", "outer(1)"), []);
  const given = t => pair(heldLeaf, `source f := () => 0\nexport action install(h: ${t}) { f := () => h }`);
  given("any")("unsafe given from elsewhere (opaque)", `effect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, W);
  given("number")("safe given from elsewhere, data", `effect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, []);
  // a local type is read (`data_type`): a local alias of a function type, a record alias with a function field and an
  // interface with a method may hold a function; a source declared at the top of the module with such a type is read, and
  // one declared as data holds none (adversarial/types.mjs)
  const typed = (top, body, want, id) => pair(heldLeaf, top)(id, body, want);
  const eff = call => `effect (count, f) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
  const swap = (call, write) => eff(call) + `<button onClick={() => { ${write} }}>swap</button>`;
  const install = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
  for (const [label, types, t, want] of [
    ["a function alias", "type H = () => void", "H", W], ["an alias of a function alias", "type G = () => void\ntype H = G | null", "H", W],
    ["a record alias with a function", "type H = { k: () => void }", "H", W], ["an interface with a method", "interface H { k(): void }", "H", W],
    ["a data alias", "type H = { id: string; n: number }", "H", []],
    ["an alias of a data alias", "type D = { id: string; done?: boolean }\ntype H = D[]", "H", []], ["literals", "", '"a" | "b" | 1', []],
  ]) typed(install(types, t), eff("$1()"), want, (want.length ? "unsafe" : "safe") + " given, " + label);
  // a host object's type is data (its methods are the platform's); other names this module does not declare are read below
  // (eval/results/callback-followups-3-2026-12-18)
  typed(install("", "Element"), eff("$1()"), [], "accepted, as before: given, a type from elsewhere");
  typed("type R = { k: () => void }\nsource f: R := { k: () => 0 }", swap("$1.k()", "f := { k: bump }"), W, "unsafe source typed, a record alias with a function");
  typed("interface R { k(): void }\nsource f: R := { k: () => 0 }", swap("$1.k()", "f := { k: bump }"), W, "unsafe source typed, an interface with a method");
  typed("source f: () => void := () => 0", swap("$1()", "f := () => bump"), W, "unsafe source typed, a function type");
  // 2026-12-21: a component's source declared as data holds no function, as a module's does — unless a function is
  // written to it where it stands, which is read as written (each unsafe row as at the top of the module)
  held("unsafe component source typed as data, an updater answers bump", fx("source f: number := 0", "$1()", "f := () => bump"), W);
  held("unsafe component source typed as data, a record holds bump", fx("source f: { k: number } := { k: 0 }", "$1.k()", "f := { k: bump }"), W);
  held("unsafe component source typed as data, written by a local action", fx("source f: number := 0\naction set(h: any) { f := () => h }", "$1()", "set(bump)"), W);
  // eval/results/followups-2026-12-21: written by an action given an updater, which a child calls through a prop: it holds
  // a Draft, and a closure given to its list's filter captures nothing that outlives it (REGION_ESCAPE was said)
  test("component source typed as data, written by an updater an action is given", `type Line = { id: number; item: string }
type Draft = { lines: Line[] }
component Row(props: { line: Line; onChange: (f: (d: Draft) => Draft) => void }) {
  <button onClick={() => { props.onChange(d => d) }}>{props.line.item}</button>
}
export default component App() {
  source draft: Draft := { lines: [] }
  source filter := ""
  needle = filter.toLowerCase()
  shown = draft.lines.filter(l => l.item.includes(needle))
  action change(f: (d: Draft) => Draft) { draft := f }
  <ul>{for line in shown { <Row line={line} onChange={change} /> }}</ul>
}`);
  test("refused, conservatively, as before: the same source with no type", `type Line = { id: number; item: string }
type Draft = { lines: Line[] }
component Row(props: { line: Line; onChange: (f: (d: Draft) => Draft) => void }) {
  <button onClick={() => { props.onChange(d => d) }}>{props.line.item}</button>
}
export default component App() {
  source draft := { lines: [{ id: 1, item: "a" }] }
  source filter := ""
  needle = filter.toLowerCase()
  shown = draft.lines.filter(l => l.item.includes(needle))
  action change(f: (d: Draft) => Draft) { draft := f }
  <ul>{for line in shown { <Row line={line} onChange={change} /> }}</ul>
}`, K);
  // the same source first given what an imported fn declared to answer a Draft gives (`peek(draftOf(…))` in the benchmark):
  // that answer is no `any`. A printed signature does not say so, so an installed package's is still read conservatively
  {
    const shape = (init) => `import { blank } from "./two.rx"
import type { Draft, Line } from "./two.rx"
component Row(props: { line: Line; onChange: (f: (d: Draft) => Draft) => void }) {
  <button onClick={() => { props.onChange(d => d) }}>{props.line.item}</button>
}
export default component App(props: { n: number }) {
  source draft: Draft := peek(${init})
  source filter := ""
  needle = filter.toLowerCase()
  shown = draft.lines.filter(l => l.item.includes(needle))
  action change(f: (d: Draft) => Draft) { draft := f }
  <ul>{for line in shown { <Row line={line} onChange={change} /> }}</ul>
}`;
    const two = 'export { blank } from "./lib.rx"\nexport type { Draft, Line } from "./lib.rx"';
    const lib = (ret) => `export type Line = { id: number; item: string }\nexport type Draft = { lines: Line[] }\nexport fn blank(n: number)${ret} => ({ lines: [{ id: n, item: "a" }] })\n`;
    test("component source typed as data, first given an imported fn's declared data answer", shape("blank(props.n)"), [], { "lib.rx": lib(": Draft"), "two.rx": two });
    cases.at(-1).printedWant = K;
    test("refused, conservatively: first given an imported fn's `any` answer", shape("blank(props.n)"), K, { "lib.rx": lib(": any"), "two.rx": two });
    test("refused, conservatively: first given an imported fn's undeclared answer", shape("blank(props.n)"), K, { "lib.rx": lib(""), "two.rx": two });
    test("refused, conservatively: first given an imported generic fn's answer", shape("blank(props.n)"), K, { "lib.rx": lib(": Draft").replace("fn blank(", "fn blank<T>("), "two.rx": two });
  }
  typed("source f: () => number := () => 0", swap("$1()", "f := () => () => 1"), [], "safe source typed, a function type");
  typed("type R = { k: () => void; o?: () => void }\nsource f: R := { k: () => 0 }", swap("$1.k()", "f := { k: () => 1, o: bump }"), [], "safe source typed, a record alias, another field");
  const region = (decls, write, call) => `${decls}\nsource show := true\n<div>{if show { source n := 7\n<button onClick={() => { ${call} }}>keep</button> }}<button onClick={() => { ${write} }}>swap</button><button onClick={() => { show := false }}>close</button></div>`;
  held("unsafe source holds a keeper", region("source g := { send: invoke }", "g := { send: register }", "g.send(() => n)"), K);
  held("safe source holds no keeper", region("source g := { send: invoke }", "g := { send: invoke, o: register }", "g.send(() => n)"), []);
  held("unsafe source holds a keeper (whole)", region("source g := invoke", "g := () => register", "g(() => n)"), K);
  held("safe source holds no keeper (whole)", region("source g := invoke", "g := () => invoke", "g(() => n)"), []);
  const actLeaf = `export source count := 0
export action bump() { count := count + 1 }
export fn defer(f: () => void) => () => f()
export action pick(o: any) { return o.k }
export action pickW(o: any) { return { cb: o.k } }
export action alias(o: any) { let g = o.k; return g }
export action wrapA(f: () => void) { return () => f() }
export action viaFn(o: any) { return defer(o.k) }
export action twice(o: any) { return pick(o) }
export action either(o: any, flag: boolean) { if (flag) { return o.a } return o.b }
export action runP(o: any) { let c = await pick(o); c() }
export action invoke(f: () => number) { f() }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action keeper(o: any) { return o.reg }
`;
  const act = pair(actLeaf);
  const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
  const keep = s => `source show := true\nsource answer := 0\n<div>{if show { source n := 7\n<button onClick={() => { ${s} }}>keep</button> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`;
  for (const [unsafe, safe] of [
    ["pick({ k: bump, o: () => 0 })()", "pick({ k: () => 0, o: bump })()"], ["pickW({ k: bump }).cb()", "pickW({ k: () => 0, o: bump }).cb()"],
    ["alias({ k: bump })()", "alias({ k: () => 0, o: bump })()"], ["let c = pick({ k: bump }); c()", "let c = pick({ k: () => 0, o: bump }); c()"],
    ["let c = pick({ k: bump }); let d = c; d()", "let c = pick({ k: () => 0, o: bump }); let d = c; d()"], ["wrapA(bump)()", "wrapA(() => 0)()"],
    ["viaFn({ k: bump })()", "viaFn({ k: () => 0, o: bump })()"], ["twice({ k: bump })()", "twice({ k: () => 0, o: bump })()"],
    ["either({ a: bump, b: () => 0 }, true)()", "either({ a: () => 0, b: () => 0, c: bump }, true)()"], ["invoke(pick({ k: bump }))", "invoke(pick({ k: () => 0, o: bump }))"],
    ["runP({ k: bump })", "runP({ k: () => 0, o: bump })"],
  ]) { act("answer unsafe " + unsafe, loop(unsafe), W); act("answer safe " + safe, loop(safe), []); }
  act("answer safe pick({ k: bump }) not called", loop("let c = pick({ k: bump })"), []);
  act("answer unsafe keeper({ reg: register })(() => n)", keep("keeper({ reg: register, o: invoke })(() => n)"), K);
  act("answer safe keeper({ reg: invoke })(() => n)", keep("keeper({ reg: invoke, o: register })(() => n)"), []);
  act("answer unsafe let r = keeper({ reg: register }); r(() => n)", keep("let r = keeper({ reg: register }); r(() => n)"), K);
  const exported = pair(`export source count := 0
export action bump() { count := count + 1 }
export source f := () => 0
export action install(h: any) { f := () => h }
export source g := () => 0
export action setG(h: number) { g := () => () => h }
export source r := { k: () => 0 }
export action swap() { r := { k: bump } }
export source q := { k: () => 0 }
export action swapSafe() { q := { k: () => 1, o: bump } }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action pick(o: any) { return o.k }
`);
  const ex = (inputs, call) => `effect (${inputs}) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
  exported("module unsafe f given from elsewhere", ex("count, f", "$1()"), W);
  exported("module safe g given data", ex("count, g", "$1()()"), []);
  exported("module unsafe r written with bump", ex("count, r", "$1.k()"), W);
  exported("module safe q's k never bump", ex("count, q", "$1.k()"), []);
  exported("module unsafe kept item called", ex("count, kept", "$1[0]()"), W);
  exported("module unsafe pick answers bump", ex("count", "pick({ k: bump })()"), W);
  exported("module safe pick answers a closure", ex("count", "pick({ k: () => 0, o: bump })()"), []);
}
// eval/results/callback-followups-3-2026-12-18: (1) a callback stored through a parameter whose type this module does not
// write — imported from an .rx module (directly, renamed, through two type-only barrels), from a JS module's .d.rx, a type
// parameter, a name nothing declares — then called in an effect (C-3) or kept (O-4b). Before, such a name was data, so
// every "unsafe" row was accepted by both checkers; each "safe" row is the data control of the same layout. (2) a source
// declared as data written a function where it stands (a TypeScript error rx-tsc reports): no longer skipped. (3) an
// answer from a parameter a fn declares as data is data, where it is given an opaque value (packages/edits' shape); the
// same fn untyped, or given a value of `any` or of a type parameter given `any`, stays refused, locally and through the
// signature's `data` row and `checked` opacity (version 9).
{
  const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
  const leaf = `export source count := 0
export action bump() { count := count + 1 }
`;
  const both = (id, top, body, want, files = {}) => {
    const app = "\n" + top + "\nexport default component App() {\n" + body + "\n}";
    test("types local " + id, leaf + app, want, files);
    test("types import " + id, `import { count, bump } from "./two.rx"` + app, want, { ...files, "lib.rx": leaf, "two.rx": 'export { count, bump } from "./lib.rx"' });
  };
  const fx = call => `effect (count, f) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
  const given = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
  const fnT = { "types.rx": "export type H = () => void\nexport type R = { k: () => void }\nexport type K = (g: () => void) => void\n" };
  const dataT = { "types.rx": "export type H = { id: string }\nexport type R = { k: string }\nexport type K = { id: string }\n" };
  const barrels = t => ({ ...t, "tb1.rx": 'export type { H, R, K } from "./types.rx"\n', "tb2.rx": 'export type { H, R, K } from "./tb1.rx"\n' });
  for (const [label, types, t, call, files] of [
    ["an imported type", 'import type { H } from "./types.rx"', "H", "$1()", {}],
    ["an imported type, renamed", 'import type { H as Handler } from "./types.rx"', "Handler", "$1()", {}],
    ["an imported type through two barrels", 'import type { H } from "./tb2.rx"', "H", "$1()", "barrels"],
    ["an imported record type", 'import type { R } from "./types.rx"', "R", "$1.k()", {}],
    ["a local wrapper of an imported type", 'import type { H } from "./types.rx"\ntype Box<T> = { v: T }', "Box<H>", "$1.v()", {}],
    ["an imported type in a union", 'import type { H, R } from "./types.rx"', "R | H", "$1()", {}],
  ]) {
    const fs = files === "barrels" ? barrels : x => x;
    both("unsafe " + label, given(types, t), fx(call), W, fs(fnT));
    both("safe " + label + ", data", given(types, t), fx(call), [], fs(dataT));
  }
  const keepK = "source local := 0\n<button onClick={() => { f(() => { local := 1 }) }}>{local}</button>";
  const givenK = (types, t) => `${types}\nsource f := (g: () => void) => 0\nexport action install(h: ${t}) { f := () => h }`;
  both("unsafe an imported keeper type, kept (O-4b)", givenK('import type { K } from "./tb2.rx"', "K"), keepK, K, barrels(fnT));
  both("safe an imported data type, not kept", givenK('import type { K } from "./tb2.rx"', "K"), keepK, [], barrels(dataT));
  const js = t => ({ "api.js": "export const x = 1\n", "api.d.rx": `export type H = ${t}\nexport pure fn x(): number\n` });
  both("unsafe a .d.rx function type", given('import type { H } from "./api.js"', "H"), fx("$1()"), W, js("() => void"));
  both("safe a .d.rx data type", given('import type { H } from "./api.js"', "H"), fx("$1()"), [], js("{ id: string }"));
  both("unsafe a name nothing declares", given("", "Handler"), fx("$1()"), W);
  both("unsafe a type from a module with no declarations", given('import type { H } from "./bare.js"', "H"), fx("$1()"), W, { "bare.js": "export const y = 1\n" });
  both("safe a host event type", given("", "MouseEvent"), fx("$1()"), []);
  const gen = tp => `export fn holder${tp}() {
  source f := () => 0
  action install(h: T) { f := () => h }
  effect (count, f) { if ($0 < 4) { $1() } }
  { install }
}`;
  for (const [tp, want, files] of [["<T>", W], ["<T extends () => void>", W], ["<T = string>", W], ["<U, T extends U>", W],
    ["<T extends H>", W, fnT], ["<T extends string>", []], ["<T extends H>", W, dataT]])
    both(`${files === dataT ? "refused, conservatively: a subtype of it may be a function," : want.length ? "unsafe" : "safe"} type parameter ${tp}${files ? (files === fnT ? ", an imported function" : ", imported data") : ""}`,
      (files ? 'import type { H } from "./types.rx"\n' : "") + gen(tp), "h = holder()\n<p>{count}</p>", want, files);
  const swap = (call, write) => fx(call) + `<button onClick={() => { ${write} }}>swap</button>`;
  both("unsafe a data source written a function updater", "source f: string := \"\"", swap("$1()", "f := () => bump"), W);
  both("unsafe a data source written a record with a function", "source f: { k: string } := { k: \"\" }", swap("$1.k()", "f := { k: bump }"), W);
  both("unsafe a data source given a function first", "source f: number := bump", fx("$1()"), W);
  both("safe a data source written data by an updater", "source f: number := 0", swap("$1.toFixed()", "f := n => n + 1"), []);
  both("safe a data source written through a list callback", "source f: string[] := []", swap("$1.at(0)", "f := xs => xs.filter(x => x != \"\")"), []);
  // (3) the edits shape: `pick`'s answer from its data parameter `change`, given an item a type parameter types
  const editsLeaf = `export source count := 0
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn pickAny(items: Item[], change): Item[] => change.keep ? items : change.items
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
export fn anyHolder() {
  source kept: { op: any }[] := []
  action run(op) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
  const searched = (f, h = "holder") => `export default component App() {\nh = ${h}()\ncur = ${f}([], h.kept[0].op)
<div>{if count > 0 { source sel := ""\n  found = cur.find(i => i.id == sel)\n  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>\n}`;
  // only a value of a bare type parameter is checked by TypeScript at the data parameter (adversarial/boundary.mjs): one
  // of `any`, or of a type parameter given `any` or a function at the call, is not
  for (const [f, h, want] of [["pick", "holder", []], ["pickAny", "holder", K], ["pick", "anyHolder", K], ["pick", "holder<any>", K], ["pick", "holder<() => void>", K]]) {
    test(`types local ${f}'s answer of ${h} searched with a region's closure`, editsLeaf + searched(f, h), want);
    test(`types import ${f}'s answer of ${h} searched with a region's closure`, 'import { count, pick, pickAny, holder, anyHolder } from "./two.rx"\n' + searched(f, h), want,
      { "lib.rx": editsLeaf, "two.rx": 'export { count, pick, pickAny, holder, anyHolder } from "./lib.rx"' });
  }
  // an imported fn's data positions are its signature's, never the importer's type of the same name
  test("types import a same-named data type of the importer's", `import { count, bump, pass } from "./two.rx"\ntype D = string\nexport default component App() {
effect (count, pass(bump)) { if ($0 < 4) { $1.d() } }\n<p>{count}</p>\n}`, W,
    { "lib.rx": leaf + "export type D = () => void\nexport fn pass(d: D) => ({ d })\n", "two.rx": 'export { count, bump, pass } from "./lib.rx"' });
}
// eval/results/callback-followups-3-2026-12-18 (item 2) as settled by callback-simplify-2026-12-19: a function given to a
// callee not known here — a parameter, a part of one, what calling one answers, a local closure's parameter — is run there
// and then, with everything calling it answers, by the body that gives it. The signature's `passes` and `hands`, which let
// `hof(ignore, bump)` by, are gone: they missed an answer called (`o(f)()`), a rest parameter and a choice, and no real
// program used what they allowed. Those rows are refused now, and say so. Locally and through each printed signature.
{
  const W = ["EFFECT_WRITES_OWN_SOURCE"];
  const leaf = `import { later } from "./host.js"
export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action poke() { other := other + 1 }
export action ignore(f: () => void) { }
export action keep(f: () => void) { later(f) }
export action invoke(f: () => void) { f() }
export action hof(o: any, f: any) { o(f) }
export action hofField(o: any, f: any) { o.k(f) }
export action wrap(o: any) { hof(o, bump) }
export fn hofFn(o, f) => o(f)
export action hofW(o: any) { o(bump) }
export action hofP(o: any) { o(poke) }
export action hofAt(o: any) { o.k(bump) }
export action hofSecond(o: any) { o(0, bump) }
export action hofChain(o: any) { hofW(o) }
export fn hofWF(o) => o(bump)
export fn give() => (o) => o(bump)
export action hofK(o: any) { o.k(bump) }
export fn applyR(f) => f((g) => g())
export fn giveP(o) => () => o(bump)
export action innerW(o: any) { [1].forEach(() => o(bump)) }
export action hofX(o: any, r: any) { o(() => r()) }
`;
  const names = [...leaf.matchAll(/^export (?:source|action|fn) (\w+)/gm)].map(m => m[1]).join(", ");
  const host = { "host.js": "export const later = f => setTimeout(f)\n", "host.d.rx": "export fn later(f: handler () => void): void\n" };
  const both = (id, call, want) => {
    const app = `\nexport default component App() {\neffect (count) { if ($0 < 4) { ${call} } }\n<p>{count}</p>\n}`;
    test("hands local " + id, leaf + app, want, host);
    test("hands import " + id, `import { later } from "./host.js"\nimport { ${names} } from "./two.rx"` + app, want, { ...host, "lib.rx": leaf, "two.rx": `export { ${names} } from "./lib.rx"` });
  };
  for (const [id, call, want] of [
    ["refused, conservatively: hof(ignore, bump)", "hof(ignore, bump)", W],
    ["refused, conservatively: hof(keep, bump): a handler later", "hof(keep, bump)", W],
    ["unsafe hof(invoke, bump)", "hof(invoke, bump)", W],
    ["refused, conservatively: hof(a closure ignoring it, bump)", "hof((g) => 0, bump)", W],
    ["unsafe hof(a closure calling it, bump)", "hof((g) => g(), bump)", W],
    ["unsafe hof(a block closure calling it, bump)", "hof((g) => { g() }, bump)", W],
    ["unsafe hof(a JS function, bump)", "hof(later, bump)", W],
    ["unsafe hof(hof, bump): the callee passes on", "hof(hof, bump)", W],
    ["unsafe a choice of ignore or invoke", "hof($0 > 1 ? ignore : invoke, bump)", W],
    ["refused, conservatively: a let alias of ignore (a let is never written again)", "let o = ignore; hof(o, bump)", W],
    ["unsafe a let of a choice of ignore or invoke", "let o = $0 > 1 ? ignore : invoke; hof(o, bump)", W],
    ["refused, conservatively: a part of the callee", "hofField({ k: ignore }, bump)", W],
    ["refused, conservatively: wrap(ignore), the callee a parameter where it is handed on", "wrap(ignore)", W],
    ["unsafe wrap(invoke)", "wrap(invoke)", W],
    ["refused, conservatively: fn hofFn(ignore, bump)", "let x = hofFn(ignore, bump)", W],
    ["unsafe fn hofFn(invoke, bump)", "let x = hofFn(invoke, bump)", W],
    ["unsafe hofW(invoke)", "hofW(invoke)", W],
    ["refused, conservatively: hofW(ignore)", "hofW(ignore)", W],
    ["refused, conservatively: hofW(keep): a handler later", "hofW(keep)", W],
    ["unsafe hofW(a closure calling it)", "hofW((g) => g())", W],
    ["refused, conservatively: hofW(a closure ignoring it)", "hofW((g) => 0)", W],
    ["unsafe hofW(a JS function)", "hofW(later)", W],
    ["safe hofP(invoke): a writer of another source", "hofP(invoke)", []],
    ["unsafe hofAt({ k: invoke }): at a path", "hofAt({ k: invoke })", W],
    ["unsafe hofSecond: at position 1", "hofSecond((a, f) => f())", W],
    ["refused, conservatively: hofSecond: position 1 not called", "hofSecond((a, f) => a)", W],
    ["unsafe hofChain(invoke): through a forwarding action", "hofChain(invoke)", W],
    ["unsafe fn hofWF(invoke)", "let x = hofWF(invoke)", W],
    ["refused, conservatively: fn hofWF(ignore)", "let x = hofWF(ignore)", W],
    ["unsafe a returned closure's hand", "let h = give(); h(invoke)", W],
    ["unsafe forEach [invoke], a block", "[invoke].forEach(f => { f(bump) })", W],
    ["refused, conservatively: forEach [ignore], a block", "[ignore].forEach(f => { f(bump) })", W],
    ["unsafe forEach [invoke]", "[invoke].forEach(f => f(bump))", W],
    ["refused, conservatively: forEach [ignore]", "[ignore].forEach(f => f(bump))", W],
    ["unsafe let block g(invoke)", "let g = (o) => { o(bump) }; g(invoke)", W],
    ["refused, conservatively: let block g(ignore)", "let g = (o) => { o(bump) }; g(ignore)", W],
    ["unsafe let block h(bump)", "let h = (f) => { f() }; h(bump)", W],
    ["safe let block h(() => 0)", "let h = (f) => { f() }; h(() => 0)", []],
    ["unsafe let block h(invoke, bump)", "let h = (o, f) => { o(f) }; h(invoke, bump)", W],
    ["refused, conservatively: let block h(ignore, bump)", "let h = (o, f) => { o(f) }; h(ignore, bump)", W],
    ["refused, conservatively: hofK({ k: ignore }): the record written there", "hofK({ k: ignore })", W],
    ["unsafe hofK({ k: invoke })", "hofK({ k: invoke })", W],
    ["unsafe hofK(a let of a record holding invoke)", "let r = { k: invoke }; hofK(r)", W],
    ["unsafe applyR(hofW): hofW called with a function unseen", "let x = applyR(hofW)", W],
    ["safe applyR(ignore)", "let x = applyR(ignore)", []],
    ["unsafe giveP(invoke), its answer called", "let h = giveP(invoke); h()", W],
    ["refused, conservatively: giveP(ignore), its answer called", "let h = giveP(ignore); h()", W],
    ["unsafe innerW(invoke)", "innerW(invoke)", W],
    ["refused, conservatively: innerW(ignore)", "innerW(ignore)", W],
    ["unsafe hofX(invoke, bump): a closure given a parameter callee calls r", "hofX(invoke, bump)", W],
    ["refused, conservatively: hofX(ignore, bump)", "hofX(ignore, bump)", W],
  ]) both(id, call, want);
}
// eval/results/callback-followups-3-2026-12-18 (item 2, items.mjs): a list method's callback given an item first, over a
// list written here, reads each item as it is (`r.k` is each item's `k`; MO-10k read every function the list holds), stored
// into a source and called in the effect. Each "safe" row was refused before; a list not written here, a spread and a
// `reduce` that stores keep the old reading.
{
  const W = ["EFFECT_WRITES_OWN_SOURCE"];
  const leaf = `export source count := 0
export source f := { k: () => 0 }
export action bump() { count := count + 1 }
export action show() { }
`;
  const held = w => `effect (count, f) { if ($0 < 4) { $1.k() } }\n<p>{count}</p><button onClick={() => { ${w} }}>x</button>`;
  const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
  const app = body => `\nexport default component App() {\n${body}\n}`;
  for (const [id, body, want] of [
    ["held safe an item's field", held("[{ k: show, j: bump }].forEach(r => { f := { k: r.k } })"), []],
    ["held unsafe an item's field", held("[{ k: bump, j: show }].forEach(r => { f := { k: r.k } })"), W],
    ["held unsafe the second item's field", held("[{ k: show }, { k: bump }].forEach(r => { f := { k: r.k } })"), W],
    ["held safe a let of a list", held("let ys = [{ k: show, j: bump }]; ys.forEach(r => { f := { k: r.k } })"), []],
    ["held unsafe a choice of lists", held("let ys = count > 1 ? [{ k: show }] : [{ k: bump }]; ys.forEach(r => { f := { k: r.k } })"), W],
    ["held unsafe the list, third", held("[{ k: show, j: bump }].forEach((r, i, a) => { f := { k: a[0].j } })"), W],
    ["held refused, conservatively: a spread list", held("[...[{ k: show, j: bump }]].forEach(r => { f := { k: r.k } })"), W],
    ["held refused, conservatively: reduce", held("[{ k: show, j: bump }].reduce((acc, r) => { f := { k: r.k }; return acc }, 0)"), W],
    ["loop safe an item's field called", loop("[{ k: show, j: bump }].forEach(r => r.k())"), []],
    ["loop unsafe an item's field called", loop("[{ k: bump, j: show }].forEach(r => r.k())"), W],
    ["loop unsafe the list, third", loop("[{ k: show, j: bump }].forEach((r, i, a) => a[0].j())"), W],
    ["loop safe, reduce", loop("[{ k: show, j: bump }].reduce((acc, r) => { r.k(); return acc }, 0)"), []],
    ["loop unsafe, reduce", loop("[{ k: bump, j: show }].reduce((acc, r) => { r.k(); return acc }, 0)"), W],
  ]) {
    test("items local " + id, leaf + app(body), want);
    if (id.startsWith("loop")) test("items import " + id, 'import { count, bump, show } from "./two.rx"' + app(body), want, { "lib.rx": leaf, "two.rx": 'export { count, bump, show } from "./lib.rx"' });
  }
}
// CP-9 (eval/results/callback-followups-2026-12-18): nesting past 256 counted levels is NESTING_TOO_DEEP in both parsers, at
// the same level for each shape (the deepest read is accepted, one more is refused, and far past it is refused, not a stack
// overflow); a chain of names past 256 nested inferences is ANALYSIS_TOO_DEEP, where it was 27 s (128 fns) or a crash.
{
  const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport fn apply(f: () => void) => f()\nexport fn defer(f: () => void) => () => f()\n";
  const app = s => `import { count, bump, apply, defer, h0 } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}</p>\n}\n`;
  const nest = (k, s, w) => { for (let i = 0; i < k; i++) s = w(s); return s; };
  const fns = m => Array.from({ length: m }, (_, i) => i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
  const lib = (m = 1) => ({ "lib.rx": leaf + fns(m) });
  const W = ["EFFECT_WRITES_OWN_SOURCE"], DEEP = ["NESTING_TOO_DEEP"];
  for (const [name, text, k, want] of [
    ["nested closures", k => nest(k, "apply(bump)", x => `apply(() => ${x})`), 61, W],
    ["nested statement closures", k => nest(k, "bump()", x => `apply(() => { ${x} })`), 41, W],
    ["returned closures", k => nest(k, "bump", x => `defer(${x})`) + "()", 83, W],
    ["nested arrays", k => `let o = ${nest(k, "bump", x => `[${x}]`)}`, 125, []],
    ["a sum", k => `let o = ${Array.from({ length: k }, () => "1").join(" + ")}`, 251, []],
    ["member chain", k => `let o = bump${".k".repeat(k)}`, 250, []],
    ["nested ifs", k => nest(k, "bump()", x => `if ($0 > 1) { ${x} }`), 124, W],
  ]) {
    test(`CP-9a ${name} ${k}`, app(text(k)), want, lib());
    test(`CP-9a ${name} ${k + 1}`, app(text(k + 1)), DEEP, lib());
  }
  test("CP-9a nested markup 255", `export default component App() {\n  ${nest(255, "x", x => `<div>${x}</div>`)}\n}\n`);
  test("CP-9a nested markup 256", `export default component App() {\n  ${nest(256, "x", x => `<div>${x}</div>`)}\n}\n`, DEEP);
  test("CP-9a parentheses 5000", app(`let o = ${"(".repeat(5000)}1${")".repeat(5000)}`), DEEP, lib());
  test("CP-9b fn chain 128", app("h0(bump)"), W, lib(128));
  test("CP-9b fn chain 128, ignored", app("h0(bump)"), [], { "lib.rx": leaf + fns(128).replace("=> f()", "=> 0") });
  test("CP-9b fn chain 129", app("h0(bump)"), ["ANALYSIS_TOO_DEEP"], lib(129));
  // CP-9b counts open inferences. A previous pass cannot warm this
  // pass's cache, and a hit in this pass does not reopen its children.
  const related = (what, n, body, last, line = 0, shown = "x") => {
    const chain = Array.from({ length: n + 1 }, (_, i) => body(i)).join("\n");
    const view = `export default component App() { <p>{${shown}}</p> }`;
    test("CP-9b " + what, [chain, last, view, ""].join("\n"), line ? ["ANALYSIS_TOO_DEEP"] : []);
    if (line) cases.at(-1).cutLine = line;
  };
  const link = i => `fn f${i}(): number => ${i ? "f" + (i - 1) + "() + 1" : "1"}`;
  const id = "fn id(v: number): number => v\nx = id";
  for (const count of [253, 254]) {
    const names = Array.from({ length: count }, (_, i) => `e${i} = ${i ? "e" + (i - 1) : "1"}`);
    const app = "export default component App() { <p>{x}</p> }";
    const lines = [...names, id + "(e" + (count - 1) + ")", app];
    for (const [i, order] of [lines, lines.toReversed(), [app, ...names, lines.at(-2)]].entries())
      test(`CP-9b ${count} names order ${i}`, order.join("\n") + "\n", count === 254 ? ["ANALYSIS_TOO_DEEP"] : []);
  }
  related("call as argument", 84, link, id + "(f84())");
  related("call as item", 84, link, "x = [f84()][0]", 2);
  related("exported caller", 85, link, "export fn top(): number => f85()\nx = 1", 2);
  related("unused helpers", 86, link, "x = 1", 2);
  related("call in the view", 127, i => link(i).replace(" + 1", ""), "x = 1", 0, "f127()");
  related("unused fields", 86, i => `r${i} = { a: ${i ? "r" + (i - 1) + ".a" : "1"} }`, "x = 1", 2);
  related("method chain", 51, i => `o${i} = { m: () => ${i ? "o" + (i - 1) + ".m()" : "1"} }`, "y = o51.m()\nx = 1", 1);
  // Following each path *into* a recursive helper can take exponential
  // time. The depth check only needs the recursive call itself.
  test("CP-9b diamond into recursion", [
    "fn rec(x: any): any => x ? rec(x) : x",
    ...Array.from({ length: 24 }, (_, i) =>
      `${i ? "" : "export "}fn f${i}(x: any): any => ${i === 23 ? "rec(x)" : `f${i + 1}(x) ? f${i + 1}(x) : x`}`),
    "",
  ].join("\n"));
  // Mutually recursive calls can reach one frame by many routes. A
  // provisional empty mutation summary must not hide a depth refusal.
  for (const [n, twice, line] of [[3, false, 0], [10, false, 2], [16, true, 15]]) {
    const ring = Array.from({ length: n }, (_, i) => {
      const next = `f${(i + 1) % n}(n - 1)`;
      return `fn f${i}(n: number): number => n <= 0 ? 1 : ${twice ? next + " + " + next : next}`;
    });
    for (const [place, tail] of [
      ["handler", "export default component App() {\n source result := 0\n <button onClick={() => { result := f0(7) }}>{result}</button>\n}"],
      ["view", "fn last(n: number) => f0(n)\nexport default component App() { <b>{f0(7)}</b> }"],
    ]) {
      test(`CP-9b ring ${n} ${place}`, [...ring, tail, ""].join("\n"), line ? ["ANALYSIS_TOO_DEEP"] : []);
      if (line) cases.at(-1).cutLine = line;
      if (!twice) for (const [i, order] of [[tail, ...ring], [...ring.toReversed(), tail], [ring[0], tail, ...ring.slice(1).reverse()]].entries())
        test(`CP-9b ring ${n} ${place} order ${i}`, order.join("\n") + "\n", line ? ["ANALYSIS_TOO_DEEP"] : []);
    }
  }
  // A previously checked shorter route to the same tail must not hide the
  // limit or move the diagnostic when the long route is checked next.
  for (const n of [128, 129]) for (const reverse of [false, true]) {
    const lines = Array.from({ length: n }, (_, i) =>
      `${i ? "" : "export "}fn h${i}(x: any): any => ${i + 1 === n ? "x" : "h" + (i + 1) + "(x)"}`);
    lines.unshift("export fn short(x: any): any => h7(x)");
    if (reverse) lines.reverse();
    test(`CP-9b shared tail ${n} reverse=${reverse}`, lines.join("\n") + "\n", n === 128 ? [] : ["ANALYSIS_TOO_DEEP"]);
    if (n === 129) cases.at(-1).cutLine = reverse ? 1 : 130;
  }
  // Visiting several arms of one expression can warm different suffixes
  // of a chain. Each call site still has its own inference depth.
  for (const [answer, line] of [["x ? g0(x) : h0(x)", 129], ["[g0(x), h4(x), h0(x)]", 133]]) {
    const arm = Array.from({ length: 7 }, (_, i) => `fn h${i}(x: any): any => ${i === 6 ? "g0" : "h" + (i + 1)}(x)`);
    const tail = Array.from({ length: 126 }, (_, i) => `fn g${i}(x: any): any => ${i === 125 ? "x" : "g" + (i + 1) + "(x)"}`);
    test("CP-9b shared across " + answer, [`export fn test(x: any): any => ${answer}`, ...arm, ...tail].join("\n") + "\n",
      ["ANALYSIS_TOO_DEEP"]);
    cases.at(-1).cutLine = line;
  }
  // an import of a module refused at the limit is refused where it is written, through a barrel too (each module that reads
  // it is cut in turn), so a module read apart — the editor's — never trusts the cut facts; a type import and a module
  // beside it that does not import it are unaffected
  const barrel = `export { count, bump, apply, defer, h0 } from "./lib.rx"\n`;
  test("CP-9b fn chain 129, through a barrel", app("h0(bump)").replace('"./lib.rx"', '"./mid.rx"'), ["ANALYSIS_TOO_DEEP"], { ...lib(129), "mid.rx": barrel });
  test("CP-9b fn chain 129, a type import", `import type { T } from "./lib.rx"\nimport { count, bump, apply } from "./ok.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { apply(bump) } }\n  <p>{count}</p>\n}\n`,
    ["ANALYSIS_TOO_DEEP", "EFFECT_WRITES_OWN_SOURCE"], { "lib.rx": leaf + fns(129) + "export type T = number\n", "ok.rx": leaf });
  // which modules say it: the module cut and each that reads it, not one that only imports a type from it
  const said = files => [...checkModules(loadModules("main.rx", f => files[f]), true).diags, ...JSON.parse(runCompiler(bin, ["conform"], { input: JSON.stringify([{ id: "cut", entry: "main.rx", files, spa: true }]) }))[0].diags]
    .filter(d => d.code === "ANALYSIS_TOO_DEEP").map(d => d.msg.startsWith("what this reads") ? "cut" : d.msg.split(" ")[0]);
  assert.deepEqual(said({ ...lib(129), "mid.rx": barrel, "main.rx": app("h0(bump)").replace('"./lib.rx"', '"./mid.rx"') }), ["cut", "./lib.rx", "./mid.rx", "cut", "./lib.rx", "./mid.rx"]);
  assert.deepEqual(said({ "lib.rx": leaf + fns(129) + "export type T = number\n", "ok.rx": leaf, "main.rx": `import type { T } from "./lib.rx"\nimport { count } from "./ok.rx"\nexport default component App() { <p>{count}</p> }\n` }), ["cut", "cut"]);
  // far past the limit both refuse at the same line, which run() asserts for each row below: the crate's line for a 200-fn
  // chain was any of a dozen (its frames were kept in a hash map), the reference's 133 (eval/results/
  // callback-followups-2-2026-12-18, lines-repeat.mjs); the other rows already agreed and are guards
  const closures = n => Array.from({ length: n }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => g()`).join(";\n ") + `; c${n - 1}(bump)`;
  const records = n => ({ "lib.rx": `export fn f(p, on) {\n  a0 = p\n${Array.from({ length: n }, (_, i) => `  a${i + 1} = { x: a${i}, y: a${i} }\n`).join("")}  a${n}\n}\n` });
  const user = `import { f } from "./lib.rx"\nexport default component App() {\n  x = f([1], true)\n  <p>{x ? "a" : "b"}</p>\n}\n`;
  for (const n of [200, 400, 1000]) test(`CP-9b fn chain ${n}, the same line`, app("h0(bump)"), ["ANALYSIS_TOO_DEEP"], lib(n));
  test("CP-9b closure chain 200, the same line", app(closures(200)), ["ANALYSIS_TOO_DEEP"], lib());
  test("CP-9b records 128 deep, the same line", user, ["ANALYSIS_TOO_DEEP"], records(128));
  // and refusing far past it costs about as much as the input is long: a 10,000-fn chain was 5.8 s natively and 5.4 s in
  // the reference, a 1,000-closure chain 5.4 s and 2.7 s (now 0.25 s and 0.7 s or less in each, at load 6–9); the bound
  // is loose enough for a loaded machine and still fails the old cost
  for (const [id, files] of [["fn chain 10000", { ...lib(10000), "main.rx": app("h0(bump)") }], ["closure chain 1000", { ...lib(), "main.rx": app(closures(1000)) }]]) {
    let crateMs = Infinity, refMs = Infinity;
    for (let k = 0; k < 3 && (crateMs >= 3000 || refMs >= 3000); k++) {   // the best of three for the crate, a process of its own: other work on the machine is no cost of ours
      let t = Date.now();
      const [r] = JSON.parse(runCompiler(bin, ["conform"], { input: JSON.stringify([{ id, entry: "main.rx", files }]), maxBuffer: 1 << 28 }));
      crateMs = Math.min(crateMs, Date.now() - t);
      // slow by the clock: other work on the machine is no cost of ours, so its own time decides, where `time` can tell it
      if (crateMs >= 3000) {
        const own = spawnSync("/usr/bin/time", ["-p", bin, "conform"], { input: JSON.stringify([{ id, entry: "main.rx", files }]), encoding: "utf8", maxBuffer: 1 << 28, timeout: 60_000 });
        const [user, sys] = ["user", "sys"].map(k => Number(own.stderr?.match(new RegExp(`^${k}\\s+([\\d.]+)`, "m"))?.[1] ?? NaN));
        if (own.status === 0 && user + sys > 0) crateMs = Math.min(crateMs, Math.round((user + sys) * 1000));
      }
      const cpu = process.threadCpuUsage();   // this thread's own time, whatever else runs
      const ref = checkModules(loadModules("main.rx", f => files[f]), false);
      const { user, system } = process.threadCpuUsage(cpu); refMs = Math.min(refMs, Math.round((user + system) / 1000));
      assert.deepEqual([r.diags.map(d => d.code), ref.diags.map(d => d.code)].map(c => [...new Set(c)]), [["ANALYSIS_TOO_DEEP"], ["ANALYSIS_TOO_DEEP"]], id);
    }
    assert.ok(crateMs < 3000 && refMs < 3000, `CP-9b ${id}: refused in ${crateMs} ms (crate) and ${refMs} ms (reference), past 3 s`);
  }
}
// Moving part of a computation across a boundary must keep the dependency on the
// original source. Exercise both ordinary renames and a second generation of rows.
function across(id, lib, names, body, want = [], { top = "", files = {} } = {}) {
  const app = top + `export default component App() {\n${body}\n}\n`;
  const alias = (from, to) => names.map(n => from + n + " as " + to + n).join(", ");
  test(id + " local", lib + app, want, files);
  test(id + " imported", `import { ${names.join(", ")} } from "./lib.rx"\n` + app, want, { ...files, "lib.rx": lib });
  test(id + " forwarded", `import { ${alias("b_", "")} } from "./two.rx"\n` + app, want, {
    ...files, "lib.rx": lib, "one.rx": `export { ${alias("", "a_")} } from "./lib.rx"\n`, "two.rx": `export { ${alias("a_", "b_")} } from "./one.rx"\n`,
  });
}
// The first need is learned after the factory has already been read.
for (const provided of [false, true]) {
  const read = call => (provided ? 'provide Theme = "dark"\n' : "") + `label = ${call}\n<i>{label}</i>`;
  const want = provided ? [] : ["CONTEXT_NOT_FOUND"];
  across("first need through returned closure " + provided, `fn mk0() => (a) => f1(a)
export fn f0(a) { r = mk0(); v = r(a); v }
fn f1(a) => use Theme
export context Theme: string
`, ["f0", "Theme"], read("f0(1)"), want);
  const lib = `export fn ap0(k) { v = k(); v }
export fn f1() => use Theme
export context Theme: string
`;
  for (const cb of ["f1", "() => use Theme", "true ? f1 : f1"])
    across(`invoked context reader ${cb} ${provided}`, lib, ["ap0", "f1", "Theme"], read(`ap0(${cb})`), want);
  across("ignored context reader " + provided, lib + "export fn skip(k) { v = 1; v }\n",
    ["skip", "f1", "Theme"], read("skip(f1)"));
}

// Bounded fact chains. Vary wrapper shape, order and consumer independently.
// Each layout checks an expected verdict, both checkers and printed contracts.
{
  const facts = [
    ["CONTEXT_NOT_FOUND", "fn", "use Theme", "export context Theme: string", ["Theme"],
      ok => (ok ? 'provide Theme = "dark"\n' : "") + "label = f0(1)\n<i>{label}</i>"],
    ["MUTATION_IN_PLACE", "fn", "a.push(1)", "type Q = { push: (x: number) => number }", [],
      ok => `source rows := [1, 2]
source result := 0
<button onClick={() => { result := f0(${ok ? "[...rows]" : "rows"}) }}>{result}</button>`],
    ["REGION_ESCAPE", "action", "handlers := [...handlers, a]", "export source handlers: any := []", ["handlers"],
      ok => `source open := true
<div>{if open {
 source n := 7
 <button onClick={() => { f0(() => ${ok ? "7" : "n"}) }}>send</button>
}}{handlers.length}</div>`],
    ["EFFECT_WRITES_OWN_SOURCE", "action", "count := count + 1", "export source count := 0\nexport source other := 0", ["count", "other"],
      ok => `effect (${ok ? "other" : "count"}) { if ($0 < 4) { f0(1) } }\n<p>{count}</p>`],
  ];
  for (const [code, kind, leaf, extra, names, body] of facts) {
    const context = code === "CONTEXT_NOT_FOUND";
    const def = (name, args, call) => kind === "action" ? `action ${name}(${args}) { ${call} }`
      : context ? `fn ${name}(${args}) { v = ${call}; v }` : `fn ${name}(${args}) => ${call}`;
    for (const pattern of [
      ["callback", "direct"], ["direct", "callback"], ["selected", "callback", "direct"],
      ["direct", "selected", "callback", "direct", "selected"],
    ]) {
      const lines = [];
      for (const [i, shape] of pattern.entries()) {
        const g = "f" + (i + 1);
        let call = g + "(a)";
        if (shape === "callback") {
          lines.push(def("ap" + i, "k, a", "k(a)"));
          call = `ap${i}(${g}, a)`;
        } else if (shape === "selected") {
          if (context) {
            lines.push(`fn mk${i}() => (a) => ${g}(a)`);
            lines.push(`${i ? "" : "export "}fn f${i}(a) { r = mk${i}(); v = r(a); v }`);
            continue;
          }
          lines.push(`o${i} = { m: ${g} }`);
          call = `o${i}.m(a)`;
        }
        lines.push((i ? "" : "export ") + def("f" + i, "a", call));
      }
      const last = "f" + pattern.length;
      lines.push(context ? `fn ${last}(a) => ${leaf}` : kind === "action" ? def(last, "a", leaf) : `fn ${last}(a: Q): number => ${leaf}`, extra);
      for (const [order, declarations] of [lines, lines.toReversed(), [...lines.slice(2), ...lines.slice(0, 2)]].entries())
        for (const ok of [false, true]) across(`chain ${code} ${pattern} order ${order} safe=${ok}`,
          declarations.join("\n") + "\n", ["f0", ...names], body(ok), ok ? [] : [code]);
    }
  }
}
// The pricing extraction uses all three changing arguments and returns
// computed fields. Publishing a live record still needs ref parameters.
across("extracted pricing formula", `type Stock = "plain" | "gold"
type Estimate = { fit: number; sheets: number; price: number; spare: number }
export fn estimate(width: number, copies: number, stock: Stock): Estimate {
  fit = Math.floor(48 / width)
  sheets = Math.ceil(copies / fit)
  raw = stock === "gold"
    ? (sheets <= 10 ? sheets * 27 : 270 + (sheets - 10) * 21)
    : sheets * 19
  minimum = stock === "gold" ? 120 : 75
  { fit, sheets, price: Math.max(raw, minimum), spare: sheets * fit - copies }
}
`, ["estimate"], `source width := "8"
source copies := "50"
source stock := "plain"
w = Number(width)
n = Number(copies)
order = estimate(w, n, stock)
<b>{order.price}</b>`);
// A helper forwards a block twice. The second call can change the
// other argument. Pack only identical actuals within the same call.
for (const mixed of [false, true]) for (const reverse of [false, true]) {
  const helpers = [
    `fn pair(k: (a: Q, b: Q) => number, a: Q, b: Q): number => k(a, a) + k(${mixed ? "b" : "a"}, a)`,
    "export fn twice(k: (a: Q, b: Q) => number, a: Q, b: Q): number => pair(k, a, b) + pair(k, a, b)",
  ];
  if (reverse) helpers.reverse();
  const lib = ["type Q = { push: (x: number) => number }", ...helpers, ""].join("\n");
  for (const [args, bad] of [["rows, [...rows]", true], ["[...rows], rows", mixed], ["[...rows], [...rows]", false]]) {
    across(`repeated callbacks mixed=${mixed} reverse=${reverse} ${args}`, lib, ["twice"], `source rows := [1,2]
source result := 0
<button onClick={() => { result := twice(change, ${args}) }}>{result}</button>`,
      bad ? ["MUTATION_IN_PLACE"] : [], { top: "fn change(a: { push: (x: number) => number }, b): number => a.push(1)\n" });
  }
}
// Count substitutions independently of time, and compare a compact
// block against the public flat form on both sides of exhaustion.
{
  const arg = i => ({ args: [[0, i, []]] });
  const ctx = arg({ context: "a#theme" });
  const call = value => ({ runs: [[arg(0), [value], "sync"]] });
  const captured = id => call({ origins: [[id, false]], owned: true, cleanup: true });
  assert.equal(V.period(V.join(captured("a"), captured("b")).runs).length, 2);
  const from = region => call({ inputs: [[region, ["theme"]]] });
  assert.equal(V.period(V.join(from({ id: 1 }), from({ id: 1 })).runs).length, 2);
  const nested = call({ answers: [[arg(0), [], [], false]] });
  let row = nested;
  for (let i = 0; i < 10; i++) row = V.join(row, row);
  assert.equal(V.callsFit(row), true);
  assert.equal(V.callsFit(V.join(row, nested)), false);
  let value = { runs: [[ctx, [arg(1), 0], "return"], [arg(0), [arg(2), arg(1)], "sync"]] };
  for (let n = 1; n <= 11; n++) {
    assert.equal(value.runs.length, 2 ** n);
    assert.equal(V.period(value.runs).length, 2);
    assert.equal(V.callsFit(value), true);
    let visits = 0;
    const { effects } = V.invoke({ result: value }, [arg(2), arg(1), arg(0)], "await", () => { visits++; return arg(3); });
    assert.equal(visits, 1);
    assert.equal(V.period(effects.runs).length, 2);
    assert.equal(effects.runs.length, 2 ** n);
    if (n === 3) for (const fuel of [1, 2, 32]) for (let left = 0; left <= 12; left++) {
      const check = result => {
        const budget = { left };
        const resultValue = V.invoke({ result }, [{ effect: "action" }, arg(1), arg(2)], "await", () => arg(3), undefined, fuel, budget);
        return [V.canonical(resultValue.effects), budget.left];
      };
      assert.deepEqual(check(value), check(V.canonical(value)));
    }
    value = V.join(value, value);
  }
  assert.equal(V.callsFit(value), false);
}
// Recursive mutation summaries can meet the same helper while different
// calls are open. Keep the source protected without forbidding a fresh copy.
{
  const ring = "type Q = { push: (x: number) => number }\n" + Array.from({ length: 3 }, (_, i) => {
    const next = `f${(i + 1) % 3}(n - 1, xs)`;
    return `${i ? "" : "export "}fn f${i}(n: number, xs: Q): number => n <= 0 ? ${i ? "0" : "xs.push(1)"} : ${next} + ${next}\n`;
  }).join("");
  for (const xs of ["rows", "[...rows]"]) {
    across("W-1a recursive receiver " + xs, ring, ["f0"], `source rows := [1, 2]
  source result := 0
  <button onClick={() => { result := f0(3, ${xs}) }}>{result}</button>`,
      xs === "rows" ? ["MUTATION_IN_PLACE"] : []);
  }
  // Reach the mutator only after forwarding through other frames. Change
  // the entry point, declaration order and position of the consumer.
  const helpers = Array.from({ length: 5 }, (_, i) => {
    const call = `g${(i + 1) % 5}(n - 1, xs)`;
    return `${i ? "" : "export "}fn g${i}(n: number, xs: Q): number => n <= 0 ? ${i === 3 ? "xs.push(1)" : "0"} : ${call} + ${call}`;
  });
  const type = "type Q = { push: (x: number) => number }\n";
  const button = call => `source rows := [1, 2]
source result := 0
<button onClick={() => { result := ${call} }}>{result}</button>`;
  for (const xs of ["rows", "[...rows]"]) {
    const want = xs === "rows" ? ["MUTATION_IN_PLACE"] : [];
    const body = button(`g0(3, ${xs})`);
    const shuffled = [2, 4, 1, 3, 0].map(i => helpers[i]).join("\n") + "\n";
    across("W-1a shuffled cycle " + xs, type + shuffled, ["g0"], body, want);
    test("W-1a cycle caller first " + xs, `${type}export default component App() {\n${body}\n}\n${helpers.toReversed().join("\n")}\n`, want);
  }
  // Keep the original call-budget boundary distinct from nested depth.
  for (const [n, code, line] of [[9, "MUTATION_IN_PLACE"], [12, "ANALYSIS_TOO_DEEP", 2], [16, "ANALYSIS_TOO_DEEP", 16]]) {
    const group = Array.from({ length: n }, (_, i) => {
      const call = `f${(i + 1) % n}(n - 1, xs)`;
      return `fn f${i}(n: number, xs: Q): number => n <= 0 ? ${i ? "0" : "xs.push(1)"} : ${call} + ${call}`;
    });
    test("W-1a and CP-9b ring " + n, type + group.join("\n") + `\nexport default component App() {
${button("f0(3, rows)")}
}\n`, [code]);
    if (line) {
      cases.at(-1).cutLine = line;
      cases.at(-1).hint = n === 12 ? "nested callback calls" : "more than 256 values";
    }
  }
  // A dependency can gain or lose a mutation without changing its public
  // parameter types. Compare every edit to a fresh editor workspace.
  const entry = "/cycle/app.rx", dep = "/cycle/lib.rx";
  const caller = `import { g0 } from "./lib.rx"
export default component App() {
${button("g0(3, rows)")}
}`;
  const changing = type + helpers.join("\n") + "\n";
  const edits = [false, true, false].flatMap((mutates, i) => [false, true].map(incremental =>
    JSON.stringify({ id: 2 * i + Number(incremental), method: "analyze", params: {
      file: entry, overlays: { [entry]: caller, [dep]: mutates ? changing : changing.replace("xs.push(1)", "0") },
      spa: false, editor: true, incremental,
    } })));
  const replies = runCompiler(bin, ["serve"], { input: edits.join("\n") + "\n" }).trim().split("\n").map(l => JSON.parse(l).result);
  for (let i = 0; i < 3; ++i) {
    const [fresh, warm] = replies.slice(i * 2, i * 2 + 2).map(({ stats, ...rest }) => rest);
    assert.deepEqual(warm, fresh);
    assert.deepEqual(warm.diagnostics.map(d => d.code), i === 1 ? ["MUTATION_IN_PLACE"] : []);
  }
  // The same callee can receive different positions on different routes.
  // Its row must be projected separately, including through a shallow copy.
  for (const [arg, bad] of [["{ a: rows, b: [1] }", true], ["{ a: [1], b: rows }", true], ["{ a: [...rows], b: [1] }", false]]) {
    const lib = type + `type Pair = { a: Q, b: Q }
export fn visit(n: number, p: Pair): number => n <= 0 ? 0 : touch(n, p.a) + touch(n, p.b)
fn touch(n: number, xs: Q): number => n <= 1 ? xs.push(1) : visit(n - 1, { a: xs, b: xs })
`;
    across("W-1a split cycle " + arg, lib, ["visit"], button(`visit(2, { ...${arg} })`), bad ? ["MUTATION_IN_PLACE"] : []);
  }
  // Value-position references and computed method keys require the full
  // ordered traversal. Test both a real mutation and a non-mutating key.
  for (const [key, bad] of [["reverse", true], ["join", false]]) {
    test("W-1a recursive computed key " + key, `fn apply(n, xs, key) => n <= 0 ? xs[key]() : again(n - 1, xs, key)
fn again(n, xs, key) => [apply][0](n, xs, key)
export default component App() {
${button(`apply(2, rows, "${key}")`)}
}
`, bad ? ["MUTATION_IN_PLACE"] : []);
  }
}
// The context requirement reaches the returned closure only after the
// intermediate functions have been checked. Earlier reads must expire.
{
  const helpers = [
    "export fn get() { reader = make(); text = reader(); text }",
    "fn make() => () => read()",
    "fn read() { value = indirect(); value }",
    "fn indirect() { value = needTheme(); value }",
    "fn needTheme() => use Theme",
  ];
  for (const reverse of [false, true]) for (const provide of [false, true]) {
    const order = reverse ? [...helpers].reverse() : helpers;
    across(`returned reader reverse=${reverse} provide=${provide}`,
      "export context Theme: string\n" + order.join("\n") + "\n", ["get", "Theme"],
      (provide ? 'provide Theme = "dark"\n' : "") + "label = get()\n<i>{label}</i>",
      provide ? [] : ["CONTEXT_NOT_FOUND"]);
  }
}
{
  const lib = `source tax := 1
export action raise() { tax := n => n + 1 }
export fn quote(price: number) { fee = tax * 2; price + fee }
export fn double(price: number) { half = price / 2; half * 4 }
export fn through(price: number) { x = double(price); x + 1 }
export fn ask(f) => f(2)
export fn publish(n) { current = n + 1; current }
export fn first(n) { answer = third(n); answer + 1 }
fn third(n) { value = publish(n); value * 2 }
`;
  const names = ["quote", "raise", "double", "through", "ask", "publish", "first"];
  const one = "fn box(n) { source own := n; own }";
  for (const [id, body, want] of [
    ["handler and nested calculations", `source n := 2
      source text := ""
      xs = [n].map(double)
      <button onClick={() => { text := String(through(n)) }}>{text} {double(n)} {xs[0]}</button>`],
    ["an ordinary calculation in a view", "source n := 2\n<b>{through(n)}</b>"],
    ["a source read once by a named calculation", "source n := quote(2)\n<b>{n}</b>", ["SNAPSHOT_INITIALIZER"]],
    ["a callback in a seed", "source n := ask(quote)\n<b>{n}</b>", ["SNAPSHOT_INITIALIZER"]],
    ["a sampled calculation", "source n := peek(quote(2))\n<b>{n}</b>"],
    ["a live calculation", "n = quote(2)\n<b>{n}</b>"],
    ["a fixed calculation", "init = through(2)\nsource n := init\n<b>{n}</b>"],
    ["a fixed value argument", one + "\ninit = double(2)\nn = box(init)\n<b>{n}</b>"],
    ["a changing value argument", one + "\nn = box(quote(2))\n<b>{n}</b>", ["SNAPSHOT_ARGUMENT"]],
    ["a named changing value", one + "\ninit = quote(2)\nn = box(init)\n<b>{n}</b>", ["SNAPSHOT_ARGUMENT"]],
    ["a declaration that publishes its own equation", "source n := 1\nanswer = publish(n)\n<b>{answer}</b>", ["SNAPSHOT_ARGUMENT"]],
    ["a transitive, forward setup", "source n := 1\nanswer = first(n)\n<b>{answer}</b>", ["SNAPSHOT_ARGUMENT"]],
    ["a calculation watches a source", "answer = quote(1)\neffect (answer) { raise() }\n<b>{answer}</b>", ["EFFECT_WRITES_OWN_SOURCE"]],
  ]) across("calculations " + id, lib, names, body, want);
}
{
  const lib = `error Missing(message: string)
source count := 2
fn relay(x) => x
export fn estimate(n: number, fit: number) {
  sheets = Math.ceil(n / fit)
  { sheets, spare: sheets * fit - n }
}
export fn readers(n: number) { total = count * n; relay([() => total]) }
export fn report(n: number) { total = count * n; { total } }
export fn details(n: number) { total = n * 2; { total, detail: throw Missing("price") } }
`;
  const names = ["estimate", "readers", "report", "details"];
  for (const [id, body, want] of [
    ["formula", "source n := 7\ncard = estimate(n, 3)\n<b>{card.sheets}/{estimate(n, 3).spare}</b>"],
    ["nested closure", "source n := 7\nlist = readers(n)\n<b>{list[0]()}</b>", ["SNAPSHOT_ARGUMENT"]],
    ["live record", "source n := 7\ncard = report(n)\n<b>{card.total}</b>", ["SNAPSHOT_ARGUMENT"]],
    ["other field", "card = details(3)\n<b>{card.total}</b>"],
    ["checked field", "card = details(3)\n<b>{card.detail}</b>", ["UNHANDLED_FAILURE"]],
  ]) across("record calculations " + id, lib, names, body, want);
}
{
  const helper = (v, body) => `fn get() { fee = ${v} * 2; fee + 1 }
    fn box(start: number) { source count := start; count }
    ${body}`;
  for (const [body, want] of [
    ["source shown := get()", ["SNAPSHOT_INITIALIZER"]],
    ["shown = box(get())", ["SNAPSHOT_ARGUMENT"]],
    ["source shown := peek(get())", []],
    ["shown = get()", []],
  ]) {
    test("captured prop " + body, `export component Price(props: { n: number }) {
      ${helper("props.n", body)}
      <span>{shown}</span>
    }`, want);
    test("captured ref " + body, `export fn price(ref n: number) {
      ${helper("n", body)}
      shown
    }`, want);
  }
  for (const setup of [true, false]) {
    across("returning a " + (setup ? "factory" : "calculation"), `
fn base() { ${setup ? "source n := 1; n" : "n = 1; n + 1"} }
fn next() { n = base(); n + 1 }
fn make() => () => next()
fn read() { f = make(); n = f(); n * 2 }
export fn total(x: number) { n = read(); n + x }
`, ["total"], "source n := 2\nx = total(n)\n<b>{x}</b>", setup ? ["SNAPSHOT_ARGUMENT"] : []);
  }
}
{
  // An implicit wait has the same calling convention through a value.
  const files = { "host.js": "", "host.d.rx": "export pure fn fetchOne(n: number): Promise<number>\n" };
  for (const call of ["load", "go", "box.run", "fs[0]", "pick"]) {
    const lib = `import { fetchOne } from "./host.js"
export fn load(n: number) => await fetchOne(n) catch => 0
fn now(n: number) => n
export go = load
export box = { run: load }
export fs = [load]
export pick = true ? load : now
`;
    const app = `source n := 1
answer = calculate(n)
loading fallback { <i>wait</i> } { <b>{answer}</b> }`;
    for (const [body, want] of [
      [`=> ${call}(n)`, []],
      [`=> ${call}(n) + 1`, ["LATER_NOT_LIFTED"]],
      [`{ x = ${call}(n); x + 1 }`, ["SNAPSHOT_ARGUMENT"]],
    ]) across("answer through " + body, lib, ["load", "go", "box", "fs", "pick"], app, want, { files, top: `fn calculate(n: number) ${body}\n` });
  }
}
{
  const files = { "router.js": "", "router.d.rx": `export type History = { push: (path: string) => void; back(): void }
export type Nav = { history: History }
export pure fn useNav(): Nav instantiates
` };
  const lib = `import { useNav } from "./router.js"
export fn usePage() { router = useNav(); router }
`;
  for (const [choice, want] of [["nav.history", []], ["ok ? nav.history : paths", ["MUTATION_IN_PLACE"]]]) {
    across("declared command through type aliases " + choice, lib, ["usePage"], `source paths := ["home"]
source ok := true
nav = usePage()
history = ${choice}
<button onClick={() => { history.push("about") }}>Go</button>`, want, { files });
  }
}
{
  const lib = `source count := 0
source other := 0
export action bump() { count := v => v + 1 }
export action poke() { other := v => v + 1 }
export shown = count * 2
export read = () => count
export fn get() => count
export fn lookup() => ({ value: () => count })
export fn twice() => get() * 2
export fn apply(f: () => number) => f() + 1
export fn ignore(f: () => number) => 0
export methods = { score: read, marker: () => other }
export label = twice() + 1
`;
  const names = "bump poke shown read get lookup twice apply ignore methods label".split(" ");
  for (const input of ["shown", "read()", "get()", "lookup().value()", "twice()", "apply(get)", "methods.score()", "label", "ignore(read)", "peek(shown)"]) {
    for (const call of ["bump", "poke"]) {
      const want = call === "bump" && !["ignore(read)", "peek(shown)"].includes(input) ? ["EFFECT_WRITES_OWN_SOURCE"] : [];
      across(`derived ${input} calls ${call}`, lib, names, `effect (${input}) { if ($0 < 4) { ${call}() } }\n<p>{shown}</p>`, want);
    }
  }
  across("derived cleanup", lib, names, "effect (shown) { return bump }\n<p>{shown}</p>", ["EFFECT_WRITES_OWN_SOURCE"]);
  across("unrelated cleanup", lib, names, "effect (shown) { return poke }\n<p>{shown}</p>");
  for (const input of ["get()", "read()", "(() => count)()", "methods.score()", "apply(read)", "(peek(read))()", "ignore(read)", "peek(read())"]) {
    test("component " + input, `export default component App() {
      ${lib.replaceAll("export ", "")}
      effect (${input}) { if ($0 < 4) { bump() } }
      <p>{shown}</p>
    }`, ["ignore(read)", "peek(read())"].includes(input) ? [] : ["EFFECT_WRITES_OWN_SOURCE"]);
  }
}
{
  const lib = `export fn counter() {
  source n := 0
  action inc() { n := v => v + 1 }
  { n, inc, get: () => n }
}
export left = counter()
export right = counter()
export action increment() { left.inc() }
export fn pair() {
  first = counter()
  second = counter()
  { first, second, total: first.n + second.n }
}
`;
  const names = ["counter", "left", "right", "increment", "pair"];
  for (const [input, same, different] of [
    ["left.n", "increment", "right.inc"], ["left.get()", "left.inc", "right.inc"],
    ["right.n", "right.inc", "increment"], ["p.first.n", "p.first.inc", "p.second.inc"],
    ["p.first.get()", "p.first.inc", "q.first.inc"], ["q.total", "q.second.inc", "p.first.inc"],
  ]) for (const action of [same, different]) {
    for (const body of [`if ($0 < 4) { ${action}() }`, `return () => { ${action}() }`]) {
      across(`separate counters ${input} ${body}`, lib, names,
        `p = pair()\nq = pair()\neffect (${input}) { ${body} }\n<p>{left.n}</p>`,
        action === same ? ["EFFECT_WRITES_OWN_SOURCE"] : []);
    }
  }
}
{
  const lib = `source n := 0
source other := 0
export pair = { score: n, marker: other }
export rows = [n, other]
export fn get() => n
export source saved := peek(pair)
export source answer = n * 2
export source last: number := 0
export source read: () => number := () => n
export action save() { last := n }
export action bump() { n := v => v + 1 }
export action poke() { other := v => v + 1 }
`;
  const helpers = `export fn double(p: any) => p.score * 2
export field = (p: any) => p.score * 2
export fn values(p: any) => ({ score: p.score + 1, marker: p.marker + 1 })
export fn later(p: any) => () => double(p)
export fn measure(p: any, by: any) => by(p)
`;
  const publicNames = "pair rows get saved answer last read save bump poke";
  const functions = "double field values later measure";
  for (const [input, writer] of [
    ["pair.score", "bump"], ["rows[1]", "poke"], ["double(pair)", "bump"], ["field(pair)", "bump"],
    ["values(pair).marker", "poke"], ["later(pair)()", "bump"], ["measure(pair, field)", "bump"],
    ["[1].filter(() => get() > 0).length", "bump"], ["[1].some(get)", "bump"], ["read()", "bump"],
    ["(peek(pair)).score", ""], ["saved.score", ""], ["last", ""], ["answer", "bump"],
  ]) for (const action of ["bump", "poke"]) {
    const body = `effect (${input}) { if ($0) { ${action}() } }\n<p>{pair.score}</p>`;
    const want = writer === action ? ["EFFECT_WRITES_OWN_SOURCE"] : [];
    const id = `read ${input} with ${action}`;
    across(id, lib + helpers, (publicNames + " " + functions).split(" "), body, want);
    test(id + " helper module", `import { ${publicNames.split(" ").join(", ")} } from "./data.rx"
import { ${functions.split(" ").join(", ")} } from "./calc.rx"
export default component App() {
${body}
}`, want, { "data.rx": lib, "calc.rx": helpers });
  }
}
{
  const lib = `source a := 0
source b := 0
export action up() { a := v => v + 1 }
export action next() { b := v => v + 1 }
export fn one() => a
export fn two() => b
export pair = { a, b }
export fn record() => ({ a, b })
export fn lazy(f: any) => peek(f()) * 2
export fn mixed(f: any) => ({ watched: f(), sampled: peek(f()) })
export fn selectBy(f: any, g: any) => f() ? g() : 0
export fn field(f: any) => f().a * 2
export fn both(f: any, g: any) => ({ a: f() + 1, b: g() + 1 })
export fn sampled(p: any) => peek(p.a) * 2
export fn computed(p: any) => peek(p.a + 1)
export fn nested(box: any) => peek(box.item.a)
export fn forwarded(p: any) => ((...args) => peek(args[0].a))(p)
export fn correlated(f: any) => ({ watched: f(), sampled: peek(f() + 1) })
export fn make() {
  source a := 0
  action up() { a := v => v + 1 }
  { a, up, both: { a, b }, read: () => a }
}
export fn before(p: any) => computed(p.both)
export fn after(p: any) => (peek(p.both)).a
export fn results(p: any) => ({ watch: p.a, sampled: peek(p.both) })
export fn split(p: any) => a ? (peek(p.both)).a : p.both.b
export fn inner(ref p: any) { x = p.a
  { a: x, call: p.read() }
}
export fn outer(ref p: any) { sub = inner(p)
  { sub }
}
`;
  const names = "one two up next pair record lazy mixed selectBy field both sampled computed nested forwarded correlated make before after results split outer".split(" ");
  for (const [input, action, loop] of [
    ["mixed(one).sampled", "up", true], ["mixed(one).sampled", "next", false],
    ["selectBy(one, two)", "up", true], ["selectBy(one, two)", "next", true],
    ["lazy(one)", "up", false], ["field(record)", "up", true], ["field(record)", "next", false],
    ["both(one, two).a", "up", true], ["both(one, two).a", "next", false],
    ["sampled(pair)", "up", true], ["sampled(m)", "m.up", false], ["(peek(m)).a", "m.up", true],
    ["peek(m.a)", "m.up", false],
    // peek runs in the callee. A record argument was built before it,
    // a getter is first touched inside it, and a spread ran the getter.
    ["computed(pair)", "up", true], ["computed(pair)", "next", false],
    ["computed(m)", "m.up", false], ["computed({...m})", "m.up", true],
    ["computed(pair.b ? m : pair)", "up", true], ["computed(pair.b ? m : pair)", "m.up", false],
    ["nested({item: m})", "m.up", false], ["nested({item: pair})", "up", true],
    ["forwarded(m)", "m.up", false], ["forwarded(pair)", "up", true],
    ["correlated(one).sampled", "up", true], ["correlated(one).sampled", "next", false],
    ["({...m})", "m.up", true], ["m", "m.up", false],
    ["before(m)", "m.up", true], ["after(m)", "m.up", false],
    ["results(m).sampled.a", "m.up", true], ["results(m).sampled.b", "next", false],
    ["split(m)", "m.up", false], ["split(m)", "next", true], ["split(m)", "up", true],
    ["o.sub", "m.up", false], ["o.sub.call", "m.up", true], ["computed(o.sub)", "m.up", false],
  ]) across(`selected callback ${input} calls ${action}`, lib, names,
    `m = make()\no = outer(m)\neffect (${input}) { if ($0 < 4) { ${action}() } }\n<p>{m.a}</p>`,
    loop ? ["EFFECT_WRITES_OWN_SOURCE"] : []);
}
// R-f-1, MO-8: the constructor a declaration names must reach every row
// that carries it. A catch can rename a class, never substitute a namesake.
{
  const host = `export error Offline
export pure fn get(id: number): Promise<number> rejects(Offline)
export fn save(): Promise<void> rejects(Offline)
export pure fn query(): { data: fails(Offline) number } instantiates
export component Guard(props: { children: catches(Offline) any })
export component Risk(props: {}) fails(Offline)
`;
  const files = { "api.d.rx": host, "other.d.rx": host };
  const api = 'import { get, query, save, Risk } from "./api.js"\n';
  const view = 'loading fallback { <i>wait</i> } { <p>{x}</p> }';
  for (const [from, name, matches] of [
    ["api", "Offline", true], ["api", "Down", true], ["other", "Offline", false], ["other", "Down", false],
  ]) {
    const use = `import { Offline as ${name} } from "./${from}.js"\n`;
    const id = `declared class ${from} as ${name} `;
    const want = matches ? [] : ["UNHANDLED_FAILURE"];
    const app = (body, head = "") => api + use + head + "export default component App() {\n" + body + "\n}";
    test(id + "catch", app(`x = await get(1) catch (e: ${name}) => 0\n${view}`), want, files);
    test(id + "component", app(`errored fallback(e: ${name}) { <i>err</i> } { <Risk /> }`), want, files);
    test(id + "component catches", app("x = await get(1)\n" + view.replace("{x}", "<Guard>{x}</Guard>"),
      `import { Guard } from "./${from}.js"\n`), want, files);
    test(id + "action", app(`action go() rejects(${name}) { await save() }\n<p>ok</p>`), matches ? [] : ["UNCAUGHT_ACTION_FAILURE"], files);
    test(id + "written", app(`x: pending fails(${name}) number = await get(1)\nerrored fallback(e) { <i>err</i> } { ${view} }`),
      matches ? [] : ["ROW_NARROWER_THAN_INFERRED"], files);
    across(id + "held field", use + `export component Result(props: { q: { data: fails(${name}) number } }) {
  errored fallback(e: ${name}) { <i>err</i> } { <p>{props.q.data}</p> }
}
`, ["Result"], "q = query()\n<Result q={q} />", matches ? [] : ["RESULT_AS_VALUE"], { top: api, files });
    across(id + "callback", use + `export fn attempt(f: () => Promise<number>) => await f() catch (e: ${name}) => 0\n`,
      ["attempt"], `x = attempt(() => get(1))\n${view}`, want, { top: api, files });
    const lib = api + "export fn load(n: number) => await get(n)\nexport fn commands() => ({ run: get })\n";
    for (const call of ["load(1)", "await commands().run(1)"]) across(id + call, lib, ["load", "commands"],
      `x = ${call}\nerrored fallback(e: ${name}) { <i>err</i> } { ${view} }`, want, { top: use, files });
  }
  test("a private native class is distinct", api + `error Offline(why: string)
export default component App() {
  x = await get(1) catch (e: Offline) => 0
  ${view}
}`, ["UNHANDLED_FAILURE"], files);
  test("a written import row can name a later error", `import pure { request } from "./transport.js" fails Down
import { Offline as Down } from "./api.js"
export default component App() {
  x = await request(1) catch (e: Down) => 0
  ${view}
}`, [], files);
}
// C-3. Evaluate eager arguments before the callback. The sampled result
// changes only with a read of that same source, including discarded data.
{
  const lib = `source n := 0
source m := 0
export action inc() { n := x => x + 1 }
export fn get() => n
export fn other() => m
export fn both() => ({ a: n, b: m })
export fn scale(x: number) => x * 2
export fn sample(x: any) => peek(n)
export fn compose(f: any, g: any) => g(f())
export fn delayed(f: any) => (g: any) => compose(f, g)
export fn lazy(f: any, g: any) => g(() => f())
export fn last(f: any, g: any) => [f(), peek(g())][1]
`;
  for (const [x, loop] of [
    ["compose(get, scale)", true], ["delayed(other)(scale)", false],
    ["compose(get, sample)", true], ["delayed(both)(sample)", true],
    ["sample([get()])", true], ["sample({ x: other() })", false],
    ["last(get, get)", true], ["last(both, get)", true], ["last(other, get)", false],
    ["lazy(get, sample)", false], ["peek(compose(get, scale))", false],
  ]) across("eager callback " + x, lib, "inc get other both scale sample compose delayed lazy last".split(" "),
    `effect (${x}) { if ($0 < 4) { inc() } }\n<p>{get()}</p>`, loop ? ["EFFECT_WRITES_OWN_SOURCE"] : []);

  const chain = step => "export fn build(p: any) {\na0 = p.f()\n"
    + Array.from({ length: 12 }, (_, i) => `a${i + 1} = ${step("a" + i)}\n`).join("") + "a12\n}\n";
  const same = chain(a => `p.g(${a}, ${a})`);
  for (const source of ["n", "m"]) across("repeated answer " + source, same, ["build"], `source n := 0
source m := 0
x = build({ f: () => ${source}, g: (a: number, b: number) => a + b })
effect (x) { if ($0 < 4) { n := x => x + 1 } }
<p>{x}</p>`, source === "n" ? ["EFFECT_WRITES_OWN_SOURCE"] : []);
  test("different nested answers exceed the work limit", chain(a => `p.g({ a: ${a} }, { b: ${a} })`), ["ANALYSIS_TOO_DEEP"]);
}
// W-1a/b. A call can make a new list, borrow it, or hand on the exact
// receiver of a mutator. All three facts survive a renamed re-export.
{
  const lib = `type Q = { push: (x: number) => number }
export fn copy(xs: number[]) => xs.slice()
export fn duplicate(xs: number[]) => copy(xs)
export fn fresh() => [1, 2]
export fn size(xs: number[]) => xs.length
export fn same(xs: number[]) => xs
export fn wrap(xs: number[]) => ({ xs })
export fn queue() => ({ push: (x: number) => x + 1 })
export fn item(xs: number[][]) => [...xs]
export fn send(xs: any, key: string) => xs[key]()
export action add(q: Q) { q.push(1) }
export action update(o: { tags: Q }) { o.tags.push(1) }
export action outer(xs: number[]) { update({ tags: xs }) }
export action via(f: (q: Q) => void, q: Q) { f(q) }
source stash: number[] := []
export action keep(xs: number[]) { stash := xs }
export action kept(xs: number[]) { let y = [...xs]; stash := y; return y }
`;
  const names = "copy duplicate fresh size same wrap queue item send add update outer via keep kept".split(" ");
  for (const [s, code] of [
    ["let xs = fresh(); xs.push(2); rows := xs"],
    ["let xs = copy(rows); xs.push(2); rows := xs"],
    ["let xs = duplicate(rows); let n = size(xs); xs.push(n); rows := xs"],
    ["let xs = copy(rows); keep(xs); xs.push(1)", "LIST_NOT_OWN"],
    ["let xs = kept(rows); xs.push(1)", "LIST_NOT_OWN"],
    ["let xs = [...rows]; let o = wrap(xs); xs.push(1)", "LIST_NOT_OWN"],
    ["same(rows).push(1)", "MUTATION_IN_PLACE"], ["item(grid)[0].push(1)", "MUTATION_IN_PLACE"],
    ["add(rows)", "MUTATION_IN_PLACE"], ["let a = add; a(grid[0])", "MUTATION_IN_PLACE"],
    ["add([...rows])"], ["add(q)"], ["update({ tags: q })"], ["update({ tags: copy(rows) })"],
    ["update({ tags: rows })", "MUTATION_IN_PLACE"], ["outer(rows)", "MUTATION_IN_PLACE"],
    ["via(add, rows)", "MUTATION_IN_PLACE"], ["via(add, [...rows])"],
    ["send(rows, \"reverse\")", "MUTATION_IN_PLACE"], ["send(rows, \"join\")"],
  ]) across("list helper " + s, lib, names, `source rows := [3, 1, 2]
source grid := [[3, 1, 2]]
q = queue()
<button onClick={() => { ${s} }}>{rows.length}</button>`, code ? [code] : []);
}
// Type and value exports may take different routes. A private type
// beside a forwarded function is never the public type of that name.
const typeConsumer = t => `import type { T } from "${t}"\nsource count := 0\naction bump() { count := count + 1 }\nsource f: any := () => 0\nexport action install(h: T) { f := () => h }\nexport default component App() {\n  effect (count, f) { if ($0 < 4) { $1() } }\n  <p>{count}</p><button onClick={bump}>b</button>\n}\n`;
for (const [def, want] of [["{ id: string }", []], ["() => void", ["EFFECT_WRITES_OWN_SOURCE"]]]) {
  const value = 'export { make as T } from "./make.rx"\n';
  for (const [kind, type] of [["local", `export type T = ${def}\n`], ["forwarded", 'export type { Row as T } from "./fields.rx"\n']]) {
    for (const first of [true, false]) {
      const files = {
        "fields.rx": `export type Row = ${def}\n`,
        "make.rx": "type make = number\nexport fn make() => 1\n",
        "barrel.rx": first ? type + value : value + type,
        "one.rx": 'export { T as Public } from "./barrel.rx"\n',
        "two.rx": 'export { Public as T } from "./one.rx"\n',
      };
      const id = `MO-6c ${kind} type ${def} ${first ? "first" : "last"}`;
      test(id, typeConsumer("./barrel.rx"), want, files);
      test(id + " forwarded twice", typeConsumer("./two.rx").replace("import type", "import"), want, files);
    }
  }
}
// A cycle through a declaration is valid. A cycle through aliases
// alone has no public type. A JS declaration can also re-export an import.
const alias = 'export type { Row as T } from "./data.rx"\n';
test("MO-5 recursive record", typeConsumer("./alias.rx"), [], {
  "alias.rx": alias, "data.rx": 'import type { T } from "./alias.rx"\nexport type Row = { child: T | null }\n',
});
test("MO-5 empty type cycle", 'import type { T } from "./alias.rx"\n', ["NOT_EXPORTED"], {
  "alias.rx": alias, "data.rx": 'export type { T as Row } from "./alias.rx"\n',
});
for (const [code, want] of [["export type Row = { child: T | null }", []], ["export { T as Row }", ["EFFECT_WRITES_OWN_SOURCE"]]]) {
  test("typed JS forwarding " + code, typeConsumer("./alias.js"), want, {
    "alias.d.ts": 'import type { Row } from "./data.js"\nexport { Row as T }\n',
    "data.d.ts": 'import type { T } from "./alias.js"\n' + code + "\n",
  });
}
// An ordinary helper tail repeats its lexical captures. Actuals still belong
// to each call, including a direct identity, a rest or a later unsafe actual.
{
  const helpers = `fn id(x: any): any => x
fn box(x: any): any => ({ list: [{ read: x }] })
fn chooseRead(x: any): any => x ? box(x) : box(x)
fn many(...xs: any[]): any => xs[0]
fn loop(n: number, x: any): any => n ? loop(n - 1, x) : box(x)
`;
  const store = (body, local = "") => helpers + send(body, local).replace("source handlers", "source held: any := []\n  source handlers");
  for (const read of ["1", "n"]) {
    const want = read === "n" ? ["REGION_ESCAPE"] : [];
    for (const wrap of ["id(X)", "box(X)", "chooseRead(X)", "many(...[X])", "loop(1, X)", "alias(X)"]) {
      const pair = `[${wrap.replace("X", "() => 1")}, ${wrap.replace("X", "() => " + read)}]`;
      for (const body of ["held := " + pair, "let both = " + pair + "; held := both"]) {
        test("O-3 " + body, store(body, "alias = chooseRead"), want);
      }
    }
  }
  test("O-3 ordered first escape", store("held := [chooseRead(() => m), chooseRead(() => n)]", "source m := 2"), ["REGION_ESCAPE"]);
  cases.at(-1).firstCapture = "m";
  const local = "fn make() { source x := 0; { read: () => x } }\n    a = make()\n    b = make()";
  for (const [value, name] of [["[a, b]", "an instance of make"], ["[b.read, a.read]", "b"]]) {
    test("O-3 instance " + value, store("held := " + value, local), ["REGION_ESCAPE"]);
    cases.at(-1).firstCapture = name;
  }
}
// A provisional negative belongs to one sink search. Both parameters
// receive all actuals, in order, even after a recursive back edge.
{
  const lib = "export pure fn createTable(ref options: { columns: { cell: Component }[] }): any renders\nexport fn stashJs(x: any): void\n";
  for (const [args, first] of [["first, second", "first"], ["second, first", "second"], ["1, second", "second"], ["1, 2", null]]) {
    test("MO-11l cycle " + args, `import { createTable, stashJs } from "./lib.js"
component Cell() { <b>c</b> }
action a(x: any, y: any) { b(x, y); b(y, x) }
action b(u: any, v: any) { if (false) { a(u, v) } stashJs(u); stashJs(v) }
export default component App() {
  first = createTable({ columns: [{ cell: Cell }] })
  second = createTable({ columns: [{ cell: Cell }] })
  <button onClick={() => { a(${args}) }}>send</button>
}
`, first ? ["RENDERS_ESCAPES"] : [], { "lib.d.rx": lib });
    cases.at(-1).witness = first;
  }
  // 2026-12-21: 253 where it was 254, since a call that hands a parameter on is read for what it does with it too
  for (const n of [253, 255]) {
    const links = Array.from({ length: n }, (_, i) => `action d${i}(x: any) { ${i + 1 === n ? "sink" : "d" + (i + 1)}(x) }\n`);
    test("CP-9b deeper repeated taint " + n, `import { stashJs } from "./lib.js"
action sink(x: any) { stashJs(x) }
action s(x: any) { if (false) { s(x) } sink(x); d0(x) }
${links.join("")}`, n === 255 ? ["ANALYSIS_TOO_DEEP"] : [], { "lib.d.rx": lib });
    if (n === 255) cases.at(-1).cutLine = 1;
  }
}
// Only the exact literal projection can defer the mutation row.
// Keep the original logical call count and first CP-9b location.
for (const [n, xs, want] of [[11, "rows", ["MUTATION_IN_PLACE"]], [9, "[...rows]", []], [12, "rows", ["ANALYSIS_TOO_DEEP"]]]) {
  const group = Array.from({ length: n }, (_, i) => {
    const next = "f" + ((i + 1) % n);
    return `fn f${i}(n: number, xs: Q): number => n <= 0 ? ${i ? "0" : "xs.push(1)"} : ${next}(n - 1, xs) + [${next}][0](n - 1, xs)`;
  });
  test("W-1a projected ring " + n, `type Q = { push: (x: number) => number }
${group.join("\n")}
export default component App() {
 source rows := [1, 2]
 source result := 0
 <button onClick={() => { result := f0(3, ${xs}) }}>{result}</button>
}`, want);
  cases.at(-1).lines = n === 12 ? [2] : want.length ? [n + 5] : [];
  if (n === 12) cases.at(-1).hint = "too many nested callback calls";
}
// A later updater, alias or list element must survive a cycle even if
// the first value is a number. The last selection is a sibling control.
for (const [write, path, unsafe] of [["() => bump", "[0]", true], ["alias", "[0]", true],
  ["[bump]", "[0][0]", true], ["[bump]", "[0][1]", false]]) {
  test("C-3 cyclic held " + write + path, `export default component App() {
  source n := 0
  action bump() { n := n + 1 }
  source v0: any := 0
  source v1: any := 0
  source v2: any := 0
  alias = bump
  action set0() { v0 := [v1, v2] }
  action set1() { v1 := [v2, v0] }
  action set2() { v2 := [v0, v1] }
  action install() { v1 := ${write} }
  effect (n, v0) { if ($0 < 4) { $1${path}() } }
  <button onClick={install}>{n}</button>
}`, write === "alias" ? ["ACTION_IN_SETTER", "EFFECT_WRITES_OWN_SOURCE"] : unsafe ? ["EFFECT_WRITES_OWN_SOURCE"] : []);
  // A bare alias applies bump as the updater. Returning it or storing it in a list does not.
  cases.at(-1).lines = write === "alias" ? [11, 3] : unsafe ? [3] : [];
}
// Distinguish the callbacks at two indices, with a later write in
// either declaration order. Repeat the imported cases from signatures.
for (const reverse of [false, true]) {
  const n = reverse ? 12 : 9;
  const ids = Array.from({ length: n }, (_, i) => i);
  if (reverse) ids.reverse();
  const sources = ids.map(i => `  source v${i}: any := 0`).join("\n");
  const edges = ids.map(i => `  action set${i}() { v${i} := [v${(i + 1) % n}, v${(i + 2) % n}] }`).join("\n");
  const lib = `export source count := 0
export action bump() { count := count + 1 }
source sink: any := []
export action register(cb: any) { sink := [cb] }`;
  const files = reverse ? { "one.rx": lib, "two.rx": 'export { count, bump, register } from "./one.rx"\n' } : {};
  const head = `${reverse ? 'import { count, bump, register } from "./two.rx"' : lib}
export default component App() {
${sources}
  source other := 0
  action quiet() { other := 1 }`;
  for (const unsafe of [false, true]) {
    const action = unsafe ? "bump" : "quiet";
    const install = `  action install() { v1 := ${reverse ? "() => " + action : "() => alias"} }`;
    test(`C-3 dense callback lists ${reverse} ${unsafe}`, `${head}
  alias = ${action}
${reverse ? install : edges}
${reverse ? edges : install}
  effect (count, v0) { if ($0 < 4) { $1[0]() } }
  <button onClick={install}>go</button>
}`, unsafe ? ["EFFECT_WRITES_OWN_SOURCE"] : [], files);
    cases.at(-1).lines = unsafe ? [reverse ? 1 : 2] : [];
    test(`O-4b dense keeper lists ${reverse} ${unsafe}`, `${head}
${edges}
  source open := true
  action install() { v1 := () => register; v2 := () => quiet }
  <div>{if open {
    source local := 0
    <button onClick={() => { v0[${unsafe ? 0 : 1}](() => local) }}>send</button>
  }}</div>
  <button onClick={install}>go</button>
}`, unsafe ? ["REGION_ESCAPE"] : [], files);
    test(`O-3 dense owned action ${reverse} ${unsafe}`, `${head}
${edges}
  source open := true
  <div>{if open {
    source local := 0
    action inner() { local := 3 }
    <button onClick={() => { v1 := () => ${unsafe ? "inner" : "quiet"} }}>send</button>
  }}</div>
}`, unsafe ? ["REGION_ESCAPE"] : [], files);
  }
}
// Keep the updater's
// eight-round opacity, sibling keys, closure answers and local identity.
for (const reverse of [false, true]) {
  const n = reverse ? 10 : 8;
  const ids = Array.from({ length: n }, (_, i) => i);
  if (reverse) ids.reverse();
  const lib = `export source count := 0
export action bump() { count := count + 1 }
source sink: any := []
export action register(cb: any) { sink := [cb] }`;
  const files = reverse ? { "one.rx": lib, "two.rx": 'export { count, bump, register } from "./one.rx"\n' } : {};
  const app = (write, body) => {
    const edges = ids.map(i => `  action set${i}() { v${i} := [v${(i+1)%n}, v${(i+2)%n}] }`).join("\n");
    const install = `  action install() { ${write} }`;
    return `${reverse ? 'import { count, bump, register } from "./two.rx"' : lib}
export default component App() {
${ids.map(i => `  source v${i}: any := 0`).join("\n")}
  source other := 0
  action quiet() { other := 1 }
${reverse ? install : edges}
${reverse ? edges : install}
${body}
  <button onClick={install}>go</button>
}`;
  };
  for (const unsafe of [false, true]) {
    const name = unsafe ? "bump" : "quiet";
    for (const [write, call] of [
      [`v1[0] := () => ${name}`, "$1[0][0]()"],
      [`v1 := () => () => ${name}`, "$1[0]()()"],
      [`v1 := [v3, v4]; v1[0] := () => ${name}`, "$1[0][0]()"],
      [`v1[0] := () => ${name}; v2 := () => () => quiet`, "$1[0][0]()"],
      ["v1 := prev => [prev, bump]", unsafe ? "$1[0]()" : "let later = () => $1[0]()"],
    ]) {
      test(`C-3 held variants ${reverse} ${write} ${call}`, app(write, `  effect (count, v0) { if ($0 < 4) { ${call} } }`),
        unsafe ? ["EFFECT_WRITES_OWN_SOURCE"] : [], files);
      if (write.includes("prev")) cases.at(-1).lines = unsafe ? (reverse ? [1, 26] : [2, 25]) : [];
    }
    test(`O-4b held path ${reverse} ${unsafe}`, app("v1[0] := () => register; v1[1] := () => quiet", `  source open := true
  <div>{if open {
    source local := 0
    <button onClick={() => { v0[0][${unsafe ? 0 : 1}](() => local) }}>send</button>
  }}</div>`), unsafe ? ["REGION_ESCAPE"] : [], files);
  }
}
// A source may contain an earlier snapshot of itself, even through
// another source. A different branch of the same array stays independent.
for (const mutual of [false, true]) for (const reverse of [false, true]) {
  const put = "action put() { v := [bump, quiet] }";
  const wrap = mutual ? "action copy() { w := [v] }\n action wrap() { v := [w] }" : "action wrap() { v := [v] }";
  for (const [index, length] of [[0, 1], [1, 1], [0, 12]]) {
    const target = "$1" + "[0]".repeat(length * (mutual ? 2 : 1)) + "[" + index + "]";
    test(`C-3 wrapped snapshot ${mutual} ${reverse} ${target}`, `export default component App() {
 source count := 0
 source other := 0
 source v: any := [0]
 source w: any := [0]
 action bump() { count := count + 1 }
 action quiet() { other := 1 }
 ${reverse ? put : wrap}
 ${reverse ? wrap : put}
 effect (count, v) { if ($0 < 4 && ${target}) { ${target}() } }
 <p>{count}</p>
}`, index ? [] : ["EFFECT_WRITES_OWN_SOURCE"]);
    cases.at(-1).lines = index ? [] : [6];
  }
}
// The wildcard may introduce a key before any concrete field is
// known. In either order, put(0) then wrap() reaches bump.
for (const reverse of [true, false]) {
  const put = "action put(k: number) { v[k] := [bump] }", wrap = "action wrap() { v := [v] }";
  test("C-3 recursive dynamic write " + reverse, `export default component App() {
 source count := 0
 source v: any := [0]
 action bump() { count := count + 1 }
 ${reverse ? put : wrap}
 ${reverse ? wrap : put}
 effect (count, v) { if ($0 < 4 && $1[0][0][0]) { $1[0][0][0]() } }
 <button onClick={() => { put(0) }}>{count}</button>
}`, ["EFFECT_WRITES_OWN_SOURCE"]);
}
// The same deferred call in successive rounds is one alternative.
// Repeats within a single closure body remain ordered.
for (const name of ["bump", "quiet"]) {
  test("C-3 wrapped invocation " + name, `export default component App() {
 source count := 0
 source other := 0
 source v: any := 0
 action bump() { count := count + 1 }
 action quiet() { other := 1 }
 action wrap() { v := [v] }
 action put() { v := [f => f()] }
 effect (count, v) { if ($0 < 4) { $1[0][0](${name}) } }
 <button onClick={put}>{count}</button>
}`, name === "bump" ? ["EFFECT_WRITES_OWN_SOURCE"] : []);
}
// Caller arguments and mixed callback sites on either side of the old
// context limit. The dense clique has many paths but just nine equations.
for (const [n, degree, param] of [[18, 2, true], [12, 3, false], [9, 8, false]]) for (const unsafe of [false, true]) {
  const ids = Array.from({ length: n }, (_, i) => i);
  const items = i => Array.from({ length: degree }, (_, j) => "v" + (i + j + 1) % n).join(", ");
  const lib = `export component App() {
${ids.map(i => ` source v${i}: any := 0`).join("\n")}
${ids.map(i => ` action set${i}() { v${i} := [${items(i)}] }`).join("\n")}
 source count := 0
 source other := 0
 action bump() { ${unsafe ? "count" : "other"} := 1 }
 action install(cb: any) { ${param ? "v1 := () => cb" : "v1[0] := () => bump; v2 := () => () => bump"} }
 effect (count, v0) { if ($0 < 4) { $1[0]${param ? "" : "[0]"}() } }
 <button onClick={() => { install(bump) }}>go</button>
}`;
  test("C-3 source component " + [n, unsafe], 'import { App } from "./mid.rx"\nexport default component Main() { <App /> }',
    unsafe ? ["EFFECT_WRITES_OWN_SOURCE"] : [], { "lib.rx": lib, "mid.rx": 'export { App } from "./lib.rx"' });
  cases.at(-1).lines = unsafe ? [2*n+4] : [];
}
// Repeatedly spreading a handler list observes each ordered callback
// block again. Two distinct blocks must both survive without doubling.
for (const split of [false, true]) {
  test("C-3 spread callback alternatives " + split, `export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action quiet() { other := other + 1 }
export source handlers: any := []
fn later(x: any) => () => x()
export action add() { handlers := [...handlers, later(bump)${split ? "] }\nexport action addOther() { handlers := [...handlers" : ""}, later(quiet)] }`, []);
}
// Regression matrix for source groups. Effect, lifetime and ordinary
// statement checks must all survive a solve and a printed re-export.
{
  for (const [type, getter] of [
    ["", "() => todos.length"], [": any", "() => todos.length"], [": Todo[]", "() => todos.length"],
    [": any", "() => todos[0]"], [": any", "() => todos.filter(x => x.title != t)"],
    [": any", "(k: string) => todos.find(x => x.title == k)"], [": any", "() => todos"],
  ]) test("source getter " + type + getter, `type Todo = { title: string, size: () => number }
export default component App() {
 source todos${type} := []
 action add(t: string) { todos := [...todos, { title: t, size: ${getter} }] }
 <button onClick={() => { add("x") }}>add</button>
}`);
  for (const mutual of [true, false]) for (const action of [true, false]) {
    const back = mutual ? "b" : "a";
    test("return through source " + [mutual, action], `export source a: any := []
source b: any := []
action get() { return ${back} }
action setup() { a := [${action ? "get" : "() => " + back}]; b := [() => a] }
export fn read() => a`);
  }
  for (const save of [false, true]) {
    const lib = `source kept: any := []
export action save(cb: any) { kept := [cb] }
export action ignore(cb: any) {}
source v: any := []
source w: any := []
action a() { v := [() => w] }
action b() { w := [v, ${save ? "save" : "ignore"}] }
export fn read() => v`;
    test("keeper in a recursive answer " + save, `import { get } from "./two.rx"
export default component App() {
 source open := true
 <div>{if open {
   source local := 0
   <button onClick={() => { get()[0]()[1](() => local) }}>store</button>
 }}</div>
}`, save ? K : [], { "lib.rx": lib, "two.rx": 'export { read as get } from "./lib.rx"' });
  }
  test("first held writer orders fields in an exported result", `export source n := 0
export source m := 0
export action b() { n := 1 }
export action c() { m := 1 }
export source v: any := 0
action put() { v := { z: b, a: c } }
export fn read() => v`);
  const writes = ["w := [...hs]", "hs := [...w, later(bump)]", "hs := [...hs, later(quiet)]"];
  for (const i of [0,1,2]) for (const j of [0,1,2]) if (i !== j) {
    const order = [i,j,3-i-j];
    const source = `export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action quiet() { other := other + 1 }
fn later(x: any) => () => x()
export source hs: any := []
source w: any := []
${order.map(k => `action install${k}() { ${writes[k]} }`).join("\n")}
export fn read() => hs`;
    test("callback writer permutation " + order, source);
    cases.at(-1).sameSignature = "callback writer";
    test("stale read survives " + order, source + "\naction bad() { hs := []; let old = hs }", ["STALE_OWN_READ"]);
    for (const read of ["count", "other", "unrelated"]) {
      test("spread selects " + [order, read], source + `
export default component App() {
 source unrelated := 0
 effect (${read}, hs) { if ($0 < 4 && $1[0]) { $1[0]() } }
 <p>{count}</p>
}`, read === "unrelated" ? [] : W);
    }
  }
  for (const [n, wraps] of [[36,1], [40,1], [100,2], [120,3]]) for (const bad of [true,false]) {
    const ids = Array.from({length:n}, (_,i) => i);
    test("sparse ring " + [n, wraps, bad], `export default component App() {
 source count := 0
 source other := 0
 action bump() { ${bad ? "count" : "other"} := 1 }
${ids.map(i => ` source v${i}: any := 0`).join("\n")}
${ids.map(i => ` action set${i}() { v${i} := ${i < wraps ? "[v"+(i+1)+"]" : "v"+((i+1)%n)} }`).join("\n")}
 action install() { v${n/2} := [bump] }
 effect (count, v0) { if ($0 < 4) { $1${"[0]".repeat(wraps+1)}() } }
 <button onClick={install}>{count}</button>
}`, bad ? W : []);
  }
  for (const [body, bad] of [
    ["$1[0]()()", true], ["if ($0 < 4) { $1[0]()() }", true],
    ["return $1[0]()()", true], ["if ($0 < 4) { $1[1]()() }", false],
    ["$1[0]()(); 0", false], ["let discarded = $1[0]()()", false], ["[$1[0]()()]", false],
  ]) test("held cleanup " + body, `export default component App() {
 source count := 0
 source other := 0
 action bump() { count := count + 1 }
 action quiet() { other := 1 }
 source v: any := []
 action set() { v := [() => () => bump, () => () => quiet] }
 effect (count, v) { ${body} }
 <p>{count}</p>
}`, bad ? W : []);
  for (const [expr, bad] of [["a",true], ["a[0]",true], ["a[1]",false], ["a[2]",true], ["a[3]",false],
    ["b[0][0]",true], ["b[0][1]",false], ["alias",true]]) {
    // A selected action is applied as an updater. Keep the independent
    // lifetime verdict for the inner action, including through b.
    const invoked = ["a[0]", "a[1]", "b[0][0]", "b[0][1]"].includes(expr);
    test("snapshot lifetime " + expr, `export default component App() {
 source open := true
 source outer: any := []
 action quiet() { open := true }
 <div>{if open {
   source local := 0
   source a: any := []
   source b: any := []
   action inc() { local := local + 1 }
   action put() { a := [inc, quiet, () => local, 1, b] }
   action copy() { b := [a] }
   <button onClick={() => { let alias = a; outer := ${expr} }}>send</button>
 }}</div>
}`, [...(invoked ? ["ACTION_IN_SETTER"] : []), ...(bad ? K : [])]);
  }
}
// Two recursive answers fit after widening. Three exceed the independent node budget.
// Refuse all importers and recover on subsequent incremental requests.
const growing = `export source v: any := 0
export action grow() { v := [() => v, () => v, () => v] }
export fn read() => v`;
test("CP-9b bounded branching answers", growing.replace(", () => v]", "]"));
test("CP-9b duplicating previous answers", growing.replace("v := [() => v, () => v, () => v]", "v := [v]; v := p => [() => p, () => p]"), ["ANALYSIS_TOO_DEEP"]);
cases.at(-1).hint = "cyclic source writes";
const barrel = 'export { read } from "./lib.rx"', consumer = 'import { read } from "./mid.rx"\nexport fn useIt() => read()';
test("CP-9b growing callback answers", consumer, ["ANALYSIS_TOO_DEEP"], { "lib.rx": growing, "mid.rx": barrel });
cases.at(-1).hint = "cyclic source writes";
cases.at(-1).lines = [1, 1, 1];
// Each sink starts a fresh search. In the first, q failed while p
// was open. In the second, q must see the witness just found for p.
{
  const lib = "export pure fn createTable(ref options: { columns: { cell: Component }[] }): any renders\nexport fn stashJs(x: any): void\n";
  test("MO-11l stale negative across sinks", `import { createTable, stashJs } from "./lib.js"
component Cell() { <b>c</b> }
action f(p: any) { stashJs(p); g(p) }
action g(q: any) { if (false) { f(q) } stashJs(q) }
export default component App() {
  first = createTable({ columns: [{ cell: Cell }] })
  <button onClick={() => { f(first) }}>send</button>
}`, ["RENDERS_ESCAPES"], { "lib.d.rx": lib });
  cases.at(-1).lines = [3, 4];
  cases.at(-1).witness = "first";
}
test("MO-11k cyclic field must retain h", `type T3 = { g: View } & Component & T0
type T0 = T0 | T3
export type P = { f0: T3 & T0, h: T0 }
`);
cases.at(-1).slots = ["<f0>", "<h>"];
test("MO-11k cyclic field must retain h, a view", `type T3 = { g: View } & ((x: any) => View) & T0
type T0 = T0 | T3
export type P = { f0: T3 & T0, h: T0 }
`);
cases.at(-1).slots = ["f0", "h"];
test("RG-4e names that lead back to each other", "type A = Component | B\ntype B = A\nexport type P = { first: B, last: A, mixed: Component | string, none: N }\ntype N = N\n");
cases.at(-1).slots = ["<first>", "<last>"];
// Each ordered route through the loop contributes another pair of keys.
test("C-3 cyclic stars preserve repeated keys", `import type { Item as X } from "./m6.ts"
import type { U as Y } from "./m5.ts"
type V = X
source count := 0
action bump() { count := count + 1 }
source f: any := () => 0
export action install(h: V) { f := () => h }
export action other(h: Y) { f := () => h }
export type P = X
export type Q = { row: Y, both: X | Y }
export default component App() {
  effect (count, f) { if ($0 < 4) { $1() } }
  <p>{count}</p><button onClick={bump}>b</button>
}
`, [], {
  "m0.ts": "export { U as T } from './m2'\nexport type T = { a: number; b: string[] }\n",
  "m1.ts": "export type T = { id: string }\nexport { T as Item } from './m3'\nexport * from './m0'\nexport * from './m0'\n",
  "m2.ts": "export type U = () => void\nexport * from './m1'\nexport interface T { extra: () => void }\n",
  "m3.ts": "export * from './m4'\nexport * from './m5'\nexport type T = 'a' | 'b'\n",
  "m4.ts": "export * from './m3'\nexport * from './m3'\nexport type U = { list: Array<{ id: number }> }\n",
  "m5.ts": "export { T as U } from './m5'\nexport * from './m1'\n",
  "m6.ts": "export * from './m3'\nexport type T = { next?: T }\nexport * from './m5'\nexport * from './m4'\n",
});
cases.at(-1).typesPrinted = [
  'export type P views({"render":false,"plain":false,"slots":[],"data":["=a","=b","=a","=b","=a","=b","=a","=b"]})',
  'export type Q views({"render":false,"plain":false,"slots":[],"data":["row","both"]})',
];
// Calling the first result and keeping the second expose different
// captures. On the recursive path g first meets an open box.
for (const [id, lib, items, line] of [
  ["result mode", "fn box(x: any): any => () => x", "box(1)(), box(2)", 7],
  ["recursive cut", `fn wrap(x: any): any => [x]
fn box(x: any): any => x ? () => 1 : [x, wrap(g())]
fn g(): any => box(1)`, "box(1)(), g()", 9],
]) {
  test("O-3 store " + id, `${lib}
export default component App() {
  source open := true
  source held: any := []
  <div>{if open {
    source n := 7
    local = box(() => n)
    <button onClick={() => { held := [${items}] }}>send</button>
  }}</div>
}`, ["REGION_ESCAPE"]);
  cases.at(-1).lines = [line];
}
// look is bound before later. Only walking its tail in the second
// instance recovers the capture at the shorter lifetime.
test("O-3 factory remaps each helper", `fn make() {
  source n := 1
  fn look() => later()
  fn later() => () => n
  look()
}
export default component App() {
  source open := true
  source held: any := []
  a = make()
  <div>{if open {
    local = make()
    <button onClick={() => { held := [a, local] }}>send</button>
  }}</div>
}`, ["REGION_ESCAPE"]);
cases.at(-1).lines = [13];
cases.at(-1).firstCapture = "an instance of make";
// Visiting B in the first record must not hide the cut at A in the second.
test("MO-11k field under a different active alias", "type A = ((x: any) => View) | { self: B }\ntype B = A\nexport type P = { first: B } & A\n");
cases.at(-1).slots = ["first"];
test("MO-11k field and record modes", "type A = { view: Component }\nexport type P = { nested: A } & A\n");
cases.at(-1).slots = ["<view>"];
// Every route still spends tokens. At 12 layers there is no fuel to
// resolve the trailing alias, even though earlier branches supplied data.
for (const n of [11, 12, 17]) {
  const files = { "m0.ts": "export type T = { id: string }\n" };
  for (let i = 1; i <= n; i++) {
    for (const k of ["a", "b"]) files[k + i + ".ts"] = `export * from './m${i - 1}'\n`;
    files["m" + i + ".ts"] = `export * from './a${i}'\nexport * from './b${i}'\n`;
  }
  const main = typeConsumer(`./m${n}.ts`).replace("type { T }", "type { T as X }")
    .replace("source count", "type Z = number\ntype T = X | Z\nsource count");
  test("C-3 star forwarding fuel " + n, main, n === 11 ? [] : ["EFFECT_WRITES_OWN_SOURCE"], files);
}
// Declaration words start after the entire delimiter, even when the
// space is more than one byte in the native reader.
for (const gap of ["\u00a0", "\u202f"]) {
  test("MO-8 Unicode space " + gap.codePointAt(0),
    'import pure { read } from "./api.js"\nexport default component App() { <p>{read()}</p> }',
    ["INSTANTIATION_NOT_BOUND"], { "api.d.rx": `export pure fn read(): number${gap}instantiates\n` });
}
// the programs of callbacks.mjs, in one module and through two that re-export the library
for (const { id, lib, names, types = [], top = "", body, files = {}, want, localWant = want } of callbacks) {
  const app = `${top}\nexport default component App() {\n${body}\n}\n`;
  const from = (word, f) => `${word} { ${names.join(", ")} } from "${f}"\n` + (types.length ? `${word} type { ${types.join(", ")} } from "${f}"\n` : "");
  test("callbacks local " + id, lib + app, localWant, files);
  test("callbacks import " + id, from("import", "./two.rx") + app, want, { ...files, "lib.rx": lib, "one.rx": from("export", "./lib.rx"), "two.rx": from("export", "./one.rx") });
}
const signatures = new Map();
for (const c of simplicity) test(c.id, c.files["main.rx"], c.want, c.files);
for (const c of [...dataSafety, ...dataPlaces, ...givenFunctions, ...settledLocals, ...staleValues, ...clickedReads, ...unasked]) { test(c.id, c.files["main.rx"], c.want, c.files); if (c.advice) cases.at(-1).advised = c.advice; if (c.hint) cases.at(-1).hint = c.hint; }
function run(group) {
  const rust = JSON.parse(runCompiler(bin, ["conform"], { input: JSON.stringify(group), maxBuffer: 1 << 26 }));
  const printed = [];
  for (const [i, c] of group.entries()) {
    const r = rust[i]; let ref;
    // a declaration that does not read stops the program
    try { ref = checkModules(loadModules(c.entry, f => c.files[f]), c.spa); } catch (e) {
      assert.deepEqual([[r.code, r.error], [e.code, e.message]], [[c.want[0], e.message], [c.want[0], e.message]], c.id); continue; }
    assert.equal(r.error ?? r.panic, undefined, c.id + " " + r.error);
    for (const [name, ds] of [["Rust", r.diags], ["reference", ref.diags]])
      assert.deepEqual([...new Set(ds.map(d => d.code))].sort(), c.want, name + " " + c.id + " " + JSON.stringify(ds));
    assert.deepEqual(r.diags.map(d => [d.line, d.msg]), ref.diags.map(d => [d.line, d.msg]), c.id);
    if (c.lines) assert.deepEqual(r.diags.map(d => d.line), c.lines, c.id);
    if (c.sameSignature) {
      const sig = r.sigs[c.entry];
      assert.equal(sig, printSignature(ref.sigs.get(c.entry)), c.id);
      if (!signatures.has(c.sameSignature)) signatures.set(c.sameSignature, sig);
      assert.equal(sig, signatures.get(c.sameSignature), c.id);
    }
    if (c.typesPrinted) {
      const printed = r.sigs[c.entry];
      assert.equal(printed, printSignature(ref.sigs.get(c.entry)), c.id);
      assert.deepEqual(printed.split("\n").filter(l => l.startsWith("export type ")), c.typesPrinted, c.id);
    }
    if (c.firstCapture) assert.ok(r.diags[0].msg.includes("capturing " + c.firstCapture + " ("), c.id);
    if (c.witness) {
      assert.equal(r.diags.length, 2, c.id);
      for (const d of r.diags) assert.ok(d.msg.includes("part of " + c.witness + ","), c.id);
    }
    if (c.slots) {
      const sig = ref.sigs.get(c.entry);
      assert.equal(r.sigs[c.entry], printSignature(sig), c.id);
      assert.deepEqual(sig.types.get("P").slots.map(([name]) => name), c.slots, c.id);
    }
    if (c.hint) assert.ok(r.diags.some(d => d.msg.includes(c.hint)), c.id);
    if (c.cutLine !== undefined) assert.equal(r.diags[0].line, c.cutLine, c.id);
    if (c.pendingAction !== undefined) {
      const feedback = checker => checker.advice.filter(d => d.code === "PENDING_ACTION").map(d => d.msg);
      assert.equal(feedback(r).length, Number(c.pendingAction), c.id);
      assert.deepEqual(feedback(r), feedback(ref), c.id);
    }
    if (c.draft !== undefined) for (const checker of [r, ref])
      assert.equal(checker.advice.some(d => d.code === "DRAFT_IDENTITY"), c.draft, c.id);
    if (c.advised) {
      const said = checker => checker.advice.filter(d => ["CATCH_WITHOUT_AWAIT", "GUESS_WITHOUT_REFRESH", "REFRESH_TOO_EARLY", "STALE_AFTER_UPDATE", "SERVER_IMPORT"].includes(d.code)).map(d => [d.line, d.code, d.msg]);
      assert.deepEqual(said(ref).map(d => d[1]), c.advised, c.id);
      assert.deepEqual(said(r), said(ref), c.id);
    }
    if (c.files["two.rx"]) {
      // JS modules and their declarations stay as they are (only .rx modules are replaced by their signatures)
      const files = { ...Object.fromEntries(Object.entries(c.files).filter(([f]) => !f.endsWith(".rx") || f.endsWith(".d.rx"))), "main.rx": c.files["main.rx"] };
      for (const [file, sig] of ref.sigs) if (file !== "main.rx") {
        assert.equal(r.sigs[file], printSignature(sig));
        files[file.replace(".rx", ".d.rx")] = r.sigs[file];
      }
      printed.push({ ...c, files, want: c.printedWant ?? c.want });
    }
  }
  return printed;
}
// 2026-12-21: a list method called on a value declared as data (a parameter typed `Row[]`, a field, an item, a `find`)
// is the built-in, not a deferred call of what the value may hold. Nested in fn after fn, the deferred calls grew ×5 a
// level: four levels were refused (ANALYSIS_TOO_DEEP), a Board check took 40 s, and a pure model split into two modules
// was refused as io. Each safe row is beside an unsafe twin: the callback a built-in is given is still checked, and a
// value not declared as data (`any`, a type holding a function) is still read as before.
{
  const types = "export type Row = { id: number; a: number }\nexport type Edit = { id: number; a: number }\n";
  const model = types + `export fn one(rows: Row[], e: Edit): Row[] => rows.map(x => x.id === e.id ? { ...x, a: e.a } : x)
export fn step(rows: Row[], es: Edit[]): Row[] => es.reduce((r, e) => one(r, e), rows.map(x => ({ id: x.id, a: x.a })))
export fn all(rows: Row[], es: Edit[]): Row[] => step(step(step(step(step(step(rows, es), es), es), es), es), es)
export fn counted(row: Row, pairs: Edit[][]): number {
  pair = pairs.find(p => p.some(e => e.id === row.id))
  items = pair == null ? [] : pair.filter(e => e.a > row.a)
  (items ?? []).map(e => e.a).filter(a => a > 0).length
}
export fn live(es: Edit[], n: number): Edit[] => es.filter(e => e.a > n)
`;
  const app = (from, extra = "") => `import { all, counted, live } from "${from}"
import type { Row, Edit } from "${from}"${extra}
fn pruned(es: Edit[]): Edit[] => live(es, 1).filter(e => e.id > 0).slice(0, 2)
export default component App() {
  source rows: Row[] := []
  source es: Edit[] := []
  out = all(rows, pruned(pruned(es)))
  n = rows.map(r => counted(r, [es, live(es, 0)]))
  <p>{out.length}{n.length}</p>
}`;
  test("data receivers: six nested pure list functions, one module", model.replaceAll("export fn", "fn").replace("export type Row", "type Row").replace("export type Edit", "type Edit") + app("./none.rx").split("\n").slice(2).join("\n"));
  test("data receivers: six nested pure list functions, imported", app("./two.rx"), [], { "lib.rx": model, "two.rx": 'export { all, counted, live } from "./lib.rx"\nexport type { Row, Edit } from "./lib.rx"' });
  // (2026-12-21) a reduction's accumulator and item, twelve fns deep: each reduces into the one before
  {
    let chain = types + "export fn c0(rows: Row[], es: Edit[]): Row[] => rows.filter(x => es.some(e => e.id === x.id))\n";
    for (let i = 1; i < 12; i++) chain += `export fn c${i}(rows: Row[], es: Edit[]): Row[] => es.reduce((r, e) => c${i - 1}(r.map(x => ({ ...x, a: x.a + e.a })), [e]), rows.slice(0))\n`;
    const use = (from) => `${from ? `import { c11 } from "${from}"\nimport type { Row, Edit } from "${from}"\n` : ""}export default component App() {
  source rows: Row[] := []
  source es: Edit[] := []
  out = c11(rows, es)
  <p>{out.length}</p>
}`;
    test("data receivers: twelve nested reductions, one module", chain.replaceAll("export fn", "fn").replace("export type Row", "type Row").replace("export type Edit", "type Edit") + use(null));
    test("data receivers: twelve nested reductions, imported", use("./lib.rx"), [], { "lib.rx": chain });
  }
  const io = { "api.d.rx": "export fn tick(): number\n" };
  const twins = [
    // the callback a built-in is given, from the caller
    ["a data list's map given an io callback", "fn each(rows: Row[], g: (r: Row) => number): number[] => rows.map(g)", "each(rows, r => tick())", ["IO_IN_REACTIVE"]],
    ["through a filter of a data list", "fn each(rows: Row[], g: (r: Row) => number): number[] => rows.filter(r => r.id > 0).map(g)", "each(rows, r => tick())", ["IO_IN_REACTIVE"]],
    ["through a find and a choice", "fn each(rows: Row[], g: (r: Row) => number): number[] {\n  hit = rows.find(r => r.id > 0)\n  (hit == null ? rows : [hit]).map(g)\n}", "each(rows, r => tick())", ["IO_IN_REACTIVE"]],
    // a value not declared as data: its method may be anything
    ["an any receiver", "fn each(rows: any): number[] => rows.map((r: number) => r)", "each({ map: (g: (r: number) => number) => [tick()] })", ["IO_IN_REACTIVE"]],
    // the built-in still changes its list in place
    ["a data list sorted in place", "fn each(rows: Row[]): Row[] => rows.sort((x, y) => x.id - y.id)", "each(rows)", ["LIST_NOT_OWN", "MUTATION_IN_PLACE"]],
    // a reduction: the callback it is given, and an accumulator whose first value holds a function
    ["a data list's reduce calling an io callback", "fn each(rows: Row[], g: (r: Row) => number): number => rows.reduce((n, r) => n + g(r), 0)", "each(rows, r => tick())", ["IO_IN_REACTIVE"]],
    ["an accumulator first given a function", "fn each(rows: Row[], g: () => number): number => rows.reduce((acc, r) => ({ f: acc.f, n: acc.f() + r.id }), { f: g, n: 0 }).n", "each(rows, () => tick())", ["IO_IN_REACTIVE"]],
    ["a reduceRight's accumulator first given a function", "fn each(rows: Row[], g: () => number): number => rows.reduceRight((acc, r) => ({ f: acc.f, n: acc.f() + r.id }), { f: g, n: 0 }).n", "each(rows, () => tick())", ["IO_IN_REACTIVE"]],
  ];
  for (const [what, fn, call, want] of twins) {
    const main = (from) => `import { tick } from "./api"\n${from ? `import { each } from "${from}"\nimport type { Row } from "${from}"\n` : "type Row = { id: number }\n" + fn + "\n"}export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = ${call}
  <p>{out.length}</p>
}`;
    test("data receivers, unsafe twin: " + what, main(null), want, io);
    test("data receivers, unsafe twin: " + what + ", imported", main("./two.rx"), want, { ...io, "lib.rx": "export type Row = { id: number }\nexport " + fn, "two.rx": 'export { each } from "./lib.rx"\nexport type { Row } from "./lib.rx"' });
    // known before this change: through a printed signature, the sort is refused as MUTATION_IN_PLACE only
    if (want.includes("LIST_NOT_OWN")) cases.at(-1).printedWant = ["MUTATION_IN_PLACE"];
  }
}
// 2026-12-21: what a list declared as data answers holds its rows, and nothing of a search's callback. A mapping's or a
// reduction's answer holds what its callback answers, through a helper too. Found writing a booking form: `trip =
// trips.find(t => t.id == chosen)`, then `trip.time` given to a prop that keeps it past the form.
{
  const form = (type, picked, given, { list = "Time[]", first = "[]", local = "", lib = false } = {}) => [`${lib ? 'import { mk, on } from "./two.rx"\n' : ""}type Time = { id: number; time: string }
type Box = { id: number; run: () => number }
component Form(props: { onDone: (x: ${type}) => void }) {
  source list: ${list} := ${first}
  source chosen: number | null := null
  ${lib ? "" : "fn mk(n: number) => () => n + (chosen ?? 0)\n  fn on(n: number): boolean => n == chosen"}
  ${local}
  picked = ${picked}
  action send(x: ${type}) { props.onDone(x) }
  <button onClick={() => { chosen := 1 }}>choose</button>
  <button onClick={() => { send(${given}) }}>send</button>
}
export default component App() {
  source done: (${type})[] := []
  source open := true
  <main><button onClick={() => { open := false }}>close</button>{if open { <Form onDone={x => { done := d => [...d, x] }} /> } else { <p>{done.length}</p> }}</main>
}`, [], lib ? { "two.rx": 'export { mk, on } from "./one.rx"', "one.rx": "export fn mk(n: number) => () => n\nexport fn on(n: number): boolean => n == 1" } : {}];
  const picks = (id, want, ...rest) => { const [code, , files] = form(...rest); test(`picked rows: ${id}`, code, want, files); };
  const find = "list.find(t => t.id == chosen) ?? null", K = ["REGION_ESCAPE"];
  picks("a field of the row found", [], "string", find, "picked == null ? \"\" : picked.time");
  picks("the row found", [], "Time | null", find, "picked");
  picks("the row found, of a list that may be missing", [], "Time | null", "(list ?? []).find(t => t.id == chosen) ?? null", "picked", { list: "Time[] | null", first: "null" });
  picks("written in a template", [], "string", find, "`at ${picked == null ? 0 : picked.time}, ${chosen}`");
  picks("rows filtered, sorted and cut", [], "Time[]", "list.filter(t => t.id != chosen).toSorted((a, b) => a.id == chosen ? -1 : b.id - a.id).slice(0, 2)", "picked");
  picks("rows found through a helper that reads", [], "Time[]", "list.filter(t => on(t.id))", "picked");
  picks("rows mapped to data", [], "{ id: number; on: boolean }[]", "list.map(t => ({ id: t.id, on: t.id == chosen }))", "picked");
  picks("rows mapped to data through a helper that reads", [], "{ id: number; on: boolean }[]", "list.map(t => ({ id: t.id, on: on(t.id) }))", "picked");
  picks("a count", [], "number", "list.reduce((n, t) => t.id == chosen ? n + 1 : n, 0)", "picked");
  picks("through an imported helper", [], "Time[]", "list.filter(t => on(t.id) || t.id == chosen)", "picked", { lib: true });
  picks("a closure for each row", K, "(() => number)[]", "list.map(t => () => t.id + (chosen ?? 0))", "picked");
  picks("a closure for each row, made by a helper", K, "(() => number)[]", "list.map(t => mk(t.id))", "picked");
  picks("...from a list written there", K, "(() => number)[]", "[1, 2].map(t => mk(t))", "picked");
  picks("...in a record", K, "{ run: () => number }[]", "list.map(t => ({ run: mk(t.id) }))", "picked");
  picks("...kept by a reduction", K, "() => number", "list.reduce((f, t) => mk(t.id), () => 0)", "picked");
  picks("...found again in the mapped list", K, "Box | null", "list.map(t => ({ id: t.id, run: mk(t.id) })).find(b => b.id == 1) ?? null", "picked");
  picks("a row that holds a closure", K, "Box | null", "list.find(b => b.id == chosen) ?? null", "picked", { list: "Box[]", first: "[{ id: 1, run: () => chosen ?? 0 }]" });
  picks("a method of its own called find", K, "() => number", "api.find(() => chosen ?? 0)", "picked", { local: "api = { find: (f: () => number) => f }" });
}
const printed = run(cases);
run(printed);
// 2026-12-19: a type read from a relative TypeScript file is an input of the module that imports it: the editor's
// incremental worker says what a fresh one does after each edit of that file, or of one it imports, or of an .rx module
// between (CP-8f), and names the file among its inputs.
{
  const main = typeConsumer;
  const data = "export type T = { id: string }\n", fn = "export type T = () => void\n", through = 'import type { U } from "./deep.ts"\nexport type T = { u: U }\n';
  const steps = [
    [{ "/a/api.ts": data }, false], [{ "/a/api.ts": fn }, true], [{ "/a/api.ts": data }, false], [{ "/a/api.ts": through, "/a/deep.ts": "export type U = number\n" }, false],
    [{ "/a/api.ts": through, "/a/deep.ts": "export type U = () => void\n" }, true], [{ "/a/api.ts": through, "/a/deep.ts": "export type U = string[]\n" }, false], [{ "/a/api.ts": "export const x = 1\n" }, true], [{ "/a/api.ts": data }, false],
  ].map(([files, bad]) => [{ ...files, "/a/main.rx": main("./api.ts") }, bad]);
  for (const [t, bad] of [[data, false], [fn, true], [data, false]]) steps.push([{ "/a/main.rx": main("./types.rx"), "/a/types.rx": 'import type { T as V } from "./api.ts"\nexport type T = V\n', "/a/api.ts": t }, bad]);
  // A value import also brings the type of the same name. Its fields
  // can cease to be data without changing the function at all.
  for (const forward of [false, true]) {
    const barrels = forward ? {
      "/a/one.rx": 'export { T as Public } from "./api.rx"\n',
      "/a/two.rx": 'export { Public as T } from "./one.rx"\n',
    } : {};
    const entry = main(forward ? "./two.rx" : "./api.rx").replace("import type", "import");
    for (const [t, bad] of [[data, false], [fn, true], [data, false]]) {
      steps.push([{ ...barrels, "/a/main.rx": entry, "/a/api.rx": t + "export fn T() => 1\n" }, bad]);
    }
  }
  // A barrel can also collect the type and value from different files.
  // Only the type changes the verdict. Only the value defines the symbol.
  const type = 'export type { T } from "./fields.rx"\n', value = 'export { make as T } from "./create.rx"\n';
  for (const barrel of [type + value, value + type]) {
    for (const [t, bad] of [[data, false], [fn, true], [data, false]]) {
      steps.push([{
        "/a/main.rx": main("./barrel.rx").replace("import type", "import"),
        "/a/barrel.rx": barrel, "/a/create.rx": "export fn make() => 1\n", "/a/fields.rx": t,
      }, bad]);
    }
  }
  for (const cut of [false, true, false, true, false]) {
    const lib = cut ? growing : growing.replace("[() => v, () => v, () => v]", "[v]");
    steps.push([{ "/a/main.rx": consumer, "/a/mid.rx": barrel, "/a/lib.rx": lib }, false, cut]);
  }
  const input = steps.flatMap(([overlays], i) => [false, true].map(incremental => JSON.stringify({ id: 2 * i + incremental, method: "analyze", params: { file: "/a/main.rx", overlays, spa: false, editor: true, incremental } }))).join("\n");
  const said = runCompiler(bin, ["serve"], { input, maxBuffer: 1 << 28 }).trim().split("\n").map(l => JSON.parse(l).result);
  for (const [i, [files, bad, cut]] of steps.entries()) {
    const [fresh, warm] = said.slice(2 * i, 2 * i + 2).map(({ stats: _, ...x }) => x), what = `editor, step ${i}`;
    assert.deepEqual(warm, fresh, what);
    assert.equal(JSON.stringify(fresh).includes("EFFECT_WRITES_OWN_SOURCE"), bad, what);
    if (cut !== undefined) assert.equal(JSON.stringify(fresh).includes("ANALYSIS_TOO_DEEP"), cut, what);
    if (files["/a/api.rx"] || files["/a/create.rx"]) {
      const origin = warm.symbols.find(s => s.name === "T" && s.imported).trace.at(-1);
      assert.deepEqual(origin, files["/a/create.rx"]
        ? { file: "/a/create.rx", line: 1, name: "make" }
        : { file: "/a/api.rx", line: 2, name: "T" }, what);
    }
    for (const f of Object.keys(files)) assert.ok(JSON.stringify(fresh.inputs).includes(f), `${what}: ${f} is no input`);
  }
}
console.log("✓", cases.length + printed.length, "safety and control programs in both checkers");
