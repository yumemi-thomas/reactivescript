// The followups section of compiler/test/safety.mjs (eval/results/callback-followups-2026-12-18), counted per checker
// instead of asserted, so that it runs on the before build: RXC=<rxc> [REF=<ref dir>] node followups-count.mjs

// No browser or package installation required. The same programs are checked
// by the crate and reference directly and with each .rx dependency printed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REF = process.env.REF ?? new URL("../../../ref", import.meta.url).pathname;
const { loadModules } = await import(REF + "/src/modules.ts");
const { checkModules } = await import(REF + "/src/check.ts");

const bin = process.env.RXC;
const cases = [];
function test(id, code, want = [], files = {}, spa = false) {
  cases.push({ id, entry: "main.rx", files: { ...files, "main.rx": code }, want, spa });
}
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
for (const s of ["ignore(bump)", "stash(bump)", "handed(bump)", "invoke(() => {})", "field({run: () => {}})", "[ignore].forEach(f => { f(bump) })", "skip(bump)", "let d = defer(bump)"])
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
  bound(`nested closures, deferred ${n}`, "", loop(nest(n, "defer(bump)", inApply)), []);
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
    "let d = defer(bump); later(d)", "let d = defer(bump); let e = () => d()", "wrap(() => 0)()", "defer3(ignore, bump)()", "defer3(invoke, () => 0)()", "act2(bump)",
    "h2(bump)", "mkRec2(bump).mk()", "handed(defer(bump))", "let d = defer(bump); let o = { d }"])
    follow("returned control " + s, loop(s), []);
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
const only = cases.filter(c => c.id.startsWith("followups"));
const rust = JSON.parse(execFileSync(bin, ["conform"], { input: JSON.stringify(only), maxBuffer: 1 << 26 }));
let badR = 0, badF = 0; const rows = [];
for (const [i, c] of only.entries()) {
  const r = rust[i]; const rc = r.error ?? r.panic ?? [...new Set(r.diags.map(d => d.code))].sort();
  let fc; try { fc = [...new Set(checkModules(loadModules(c.entry, f => c.files[f]), c.spa).diags.map(d => d.code))].sort(); } catch (e) { fc = "THROW " + e.message; }
  const okR = JSON.stringify(rc) === JSON.stringify(c.want), okF = JSON.stringify(fc) === JSON.stringify(c.want);
  if (!okR) badR++; if (!okF) badF++;
  rows.push((okR ? "ok " : "BAD") + " " + (okF ? "ok " : "BAD") + " " + c.id + " | rust " + JSON.stringify(rc) + " | ref " + JSON.stringify(fc) + " | want " + JSON.stringify(c.want));
}
console.log(rows.join("\n"));
console.log(`${only.length} followups rows: crate wrong ${badR}, reference wrong ${badF}`);
