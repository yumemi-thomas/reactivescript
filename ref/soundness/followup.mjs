// The review after the evaluator was taken out (2026-12-16; spec/14-analysis.md §9.8): the programs both checkers accepted
// with a promise dropped (D), a list another reader holds changed (M) or an update lost between two clicks (L), and their
// safe neighbours (ok). Each verdict is what JavaScript does with the program as written; `compiler/test/followup.mjs` runs
// the faults' compiled shapes in a browser.
const want = { D: "REJECTION_DROPPED", M: "MUTATION_IN_PLACE", L: "LOST_UPDATE", ok: "accepted" };
const program = (main, files) => ({ "/app/main.rx": main, ...files });

// ---- a component's props, a helper's parameters and a context: who handles what a callback answers
const api = `export error Refused
export fn save(name?: string): Promise<void> rejects(Refused)
export fn quiet(name?: string): void
export fn register(x: any): void
export fn later(f: () => unknown): void
export fn takes(o: { run: () => Promise<void>; label: string }): void
export component Panel(props: { onSave?: any; label?: string })
export component Form(props: { onSubmit: handler () => Promise<void> })`;
const app = (body, decls = "", top = "", names = "") => `import { save, quiet, register, later, takes, Panel, Form } from "./api.js"
${names}
${top}
export default component App() {
  source note := ""
  ${decls}
  ${body}
}`;
const bar = (type, use = "<button onClick={() => { a.run() }}>{a.label}</button>") => `component Toolbar(props: { actions: ${type} }) {
  <div>{for a in props.actions { ${use} }}</div>
}`;
const promised = "{ label: string; run: () => Promise<void> }[]", actions = `<Toolbar actions={[{ label: "Save", run: save }]} />`;
const caught = `action safe() { try { await save() } catch (e) { note := e.message } }`;
const click = body => `<button onClick={() => { ${body} }}>{note}</button>`;
const run = `export action run(o) { try { await o.run() } catch (e) { } }`;
const cmd = `context Cmd: { save: () => Promise<void> }
component Inner() {
  cmd = use Cmd
  <button onClick={() => { cmd.save() }}>save</button>
}`;
const P = [
  // a list of actions a component goes through
  ["D", "a row's action, untyped", app(actions, "", bar("any"))],
  ["D", "a row's action, typed as a promise", app(actions, "", bar(promised))],
  ["D", "a row's action, typed void", app(actions, "", bar("{ label: string; run: () => void }[]"))],
  ["D", "a row's action as the handler", app(actions, "", bar(promised, "<button onClick={a.run}>{a.label}</button>"))],
  ["D", "a row's action, from a module", app(actions, "", "", `import { Toolbar } from "./ui.rx"`), { "/app/ui.rx": "export " + bar(promised) }],
  ["D", "a row's action, from a barrel", app(actions, "", "", `import { Toolbar } from "./barrel.rx"`), { "/app/ui.rx": "export " + bar(promised), "/app/barrel.rx": `export { Toolbar } from "./ui.rx"` }],
  ["D", "a row's action, no prop", app(`<div>{for a in [{ label: "Save", run: save }] { <button onClick={() => { a.run() }}>{a.label}</button> }}</div>`)],
  ["ok", "a row's action that catches", app(`<Toolbar actions={[{ label: "Save", run: safe }]} />`, caught, bar(promised))],
  ["ok", "a row's action, caught by the component", app(actions, "", `component Toolbar(props: { actions: ${promised} }) {
  action go(f) { try { await f() } catch (e) { } }
  <div>{for a in props.actions { <button onClick={() => { go(a.run) }}>{a.label}</button> }}</div>
}`)],
  // a prop handed on
  ["D", "a prop given to a helper that answers its call", app("<Save onSave={save} />", "", `fn call(f: () => unknown) => f()
component Save(props: { onSave: () => Promise<void> }) { <button onClick={() => { call(props.onSave) }}>save</button> }`)],
  ["ok", "a prop given to a helper that handles it", app("<Save onSave={save} />", "", `action call(f) { try { await f() } catch (e) { } }
component Save(props: { onSave: () => Promise<void> }) { <button onClick={() => { call(props.onSave) }}>save</button> }`)],
  ["D", "a prop put in a context", app("<Shell onSave={save} />", "", `${cmd}
component Shell(props: { onSave: () => Promise<void> }) {
  provide Cmd = { save: props.onSave }
  <Inner />
}`)],
  ["D", "an action put in a context", app("<Inner />", "provide Cmd = { save }", cmd)],
  ["ok", "an action that catches, put in a context", app("<Inner />", `${caught}\n  provide Cmd = { save: safe }`, cmd)],
  ["D", "every prop given to a JS function typed any", app("<Field onSave={save} />", "", `component Field(props: { onSave: () => Promise<void> }) { <button onClick={() => { register(props) }}>save</button> }`)],
  ["D", "a prop read as a string", app("<Field onSave={save} />", "", "component Field(props: { onSave: () => Promise<void> }) { <p>{`${{ toString: props.onSave }}`}</p> }")],
  ["D", "a prop added to a string", app("<Field onSave={save} />", "", `component Field(props: { onSave: () => Promise<void> }) { <p>{"" + { toString: props.onSave }}</p> }`)],
  ["D", "a prop called by forEach", app("<Field all={[save]} />", "", `component Field(props: { all: (() => Promise<void>)[] }) { <button onClick={() => { props.all.forEach(f => { f() }) }}>save</button> }`)],
  ["D", "a prop found and called", app("<Field all={[{ k: 1, go: save }]} />", "", `component Field(props: { all: { k: number; go: () => Promise<void> }[] }) { <button onClick={() => { props.all.find(a => a.k === 1).go() }}>save</button> }`)],
  ["D", "a JS component's prop typed any", app("<Panel onSave={save} />")],
  ["ok", "a JS component's prop typed as a promise", app("<Form onSubmit={save} />")],
  ["D", "a JS parameter typed () => unknown", app(click("later(save)"))],
  // a record whose field is called
  ["ok", "a field the callee handles", app(click(`run({ run: save, label: "Save" })`), "", run.replace("export ", ""))],
  ["ok", "a field the callee handles, from a module", app(click(`run({ run: save, label: "Save" })`), "", "", `import { run } from "./lib.rx"`), { "/app/lib.rx": run }],
  ["ok", "a field the callee hands to one that handles it", app(click(`go({ run: save, label: "Save" })`), "", "", `import { go } from "./lib.rx"`), { "/app/lib.rx": `${run}\nexport action go(o) { await run(o) }` }],
  ["D", "a field the callee calls and drops", app(click(`run({ run: save, label: "Save" })`), "", "", `import { run } from "./lib.rx"`), { "/app/lib.rx": "export action run(o) { o.run() }" }],
  ["D", "a field the callee handles, and another it drops", app(click("run({ run: quiet, done: save })"), "", "", `import { run } from "./lib.rx"`), { "/app/lib.rx": "export action run(o) { try { await o.run() } catch (e) { } o.done() }" }],
  ["ok", "a field the callee does not call", app(click("run({ run: save, done: save })"), "", "", `import { run } from "./lib.rx"`), { "/app/lib.rx": run }],
  ["ok", "a record a JS declaration says handles it", app(click(`takes({ run: save, label: "Save" })`))],
  ["D", "what a helper's record calls", app(click("let h = hold(save); h.go()"), "", "fn hold(g) => { go: () => g() }")],
  ["D", "what a helper's record calls, as the handler", app("<button onClick={h.go}>{note}</button>", "h = hold(save)", "fn hold(g) => { go: () => g() }")],
  // a list's method gives its callback what `map` made (`handlers.ts` seed 717171)
  ["D", "a mapped record a callback gives to JS", app(click(`[1].map(k => ({ run: save, label: "a" })).forEach(q => { register(q) })`))],
  ["D", "a mapped record's field a callback gives to JS", app(click("let v = { run: save }; let xs = [1].map(k => v); xs.forEach(q => { register(un(q)) })"), "", "fn un(o) => o.run")],
  ["D", "a mapped record another map gives to JS", app(click("let v = { run: save }; let xs = [1].map(k => v); xs.map(q => register(q))"))],
  ["ok", "a mapped record a callback gives to what handles it", app(click(`[1].map(k => ({ run: save, label: "a" })).forEach(q => { takes(q) })`))],
  ["ok", "a helper that calls itself", app(click("let f = loop(quiet, 2); f()"), "", "fn loop(f, n) => n ? loop(f, n - 1) : f")],
  ["D", "a helper that calls itself, given one that rejects", app(click("loop(save, 2)()"), "", "fn loop(f, n) => n ? loop(f, n - 1) : f")],
];

// ---- a list this function made, and who else may hold it
const listApi = `export fn keep(xs: string[]): void
export type Table = { filter: (by: string) => string[]; slice: () => string[]; concat: (x: string) => string[]; all: () => string[]; sort: () => void }
export fn table(): Table
export fn feed(): any
export fn names(): string[]`;
// `held` starts as nothing where the program gives it a list, so that it holds that list and not a copy of its items
const lists = (body, decls = "", top = "") => `import { keep, table, feed } from "./api.js"
${top}
export default component App() {
  source held: string[] | null := ${/\bheld\b(?! :=)/.test(body + decls) ? '["-"]' : "null"}
  source note := ""
  ${decls}
  <button onClick={() => { ${body} }}>{held?.join(",")}{note}</button>
}`;
const go = body => ["go()", `action go() { let xs = ["a"]; try { ${body} } catch (e) { } }`];
const L = [
  ["M", "a named callback keeps the whole list", `let xs = ["a"]; xs.forEach(keeps); xs.push("b")`, "action keeps(x, i, all) { held := all }"],
  ["M", "a rest callback keeps the whole list", `let xs = ["a"]; xs.forEach((...a) => { held := a[2] }); xs.push("b")`],
  ["M", "a rest callback gives the whole list to JS", `let xs = ["a"]; xs.forEach((...a) => { keep(a[2]) }); xs.push("b")`],
  ["M", "a rest callback changes a source's list", `held.forEach((...a) => { a[2].push("b") })`],
  ["M", "a rest callback answers a source's list", `let all = held.map((...a) => a[2])[0]; all.push("b")`],
  ["M", "an awaited list is the list", ...go(`let ys = await xs; held := ys; xs.push("b")`)],
  ["M", "an awaited list is the list, after a pause", ...go(`let ys = await xs; held := ys; let z = await 1; xs.push("b")`)],
  ["M", "an awaited list given to JS", ...go(`let ys = await xs; keep(ys); xs.push("b")`)],
  ["M", "an awaited source changed", ...go(`let ys = await held; ys.push("b")`)],
  ["M", "a JS object's own filter", `let rows = table().filter("x"); rows.sort(); note := rows[0]`],
  ["M", "a JS object's own filter, at once", `note := table().filter("x").sort()[0]`],
  ["M", "a JS object's own slice", "let r = table().slice(); r.reverse(); note := r[0]"],
  ["M", "a JS object's own concat", `note := table().concat("q").sort()[0]`],
  ["M", "an any's forEach may run later", "let got = []; feed().forEach(x => { got.push(x) }); held := got"],
  ["M", "an exported fn given JavaScript's list, NonNullable", "note := newest([\"a\"])", "", "export fn newest(xs: NonNullable<string[]>) => xs.reverse()[0]"],
  ["M", "an exported fn given JavaScript's list, Iterable", "note := newest([\"a\"])", "", "export fn newest(xs: Iterable<string>) => xs.reverse()[0]"],
  ["ok", "a callback that reads the item only", `let xs = ["a"]; let out = []; xs.forEach(x => { out.push(x) }); held := out`],
  ["ok", "a callback that reads the whole list", `let xs = ["b", "a"]; let out = xs.filter((x, i, all) => all.indexOf(x) === i); out.sort(); held := out`],
  ["ok", "a local closure that fills a list", `let xs = []; let add = x => { xs.push(x) }; add("a"); add("b"); held := xs`],
  ["ok", "a copy a fn of the module makes", `let xs = fresh(held); xs.push("b"); held := xs`, "", "fn fresh(xs: string[]) => [...xs]"],
  ["ok", "a list filled over an await", ...go(`let r = await fetch("a"); xs.push(r); held := xs`)],
  ["ok", "a JS object's own sort", "let t = table(); t.sort()"],
  ["ok", "a copy of a JS object's own filter", `let rows = [...table().filter("x")]; rows.sort(); held := rows`],
];

// ---- an update lost between two clicks: an id computed from the committed value, and given to what awaits
const sendApi = `export fn send(n: any): Promise<string>
export fn log(x: any): void`;
const ids = (handler, decls = "", top = "") => `import { send, log } from "./api.js"
${top}
export default component App() {
  source seq := 0
  source got := ""
  action add(id) { try { let r = await send(id); got := v => v + r } catch (e) { } }
  ${decls}
  <button onClick={() => { ${handler} }}>{seq}:{got}</button>
}`;
const I = [
  ["L", "read in a let", "let n = seq + 1; seq := v => v + 1; add(n)"],
  ["L", "read in the argument, before the write", "add(seq + 1); seq := v => v + 1"],
  ["L", "read in the argument, after the write", "seq := v => v + 1; add(seq)"],
  ["L", "read by an equation", "let n = next; seq := v => v + 1; add(n)", "next = seq + 1"],
  ["L", "an equation in the argument", "seq := v => v + 1; add(next)", "next = seq + 1"],
  ["L", "read by a fn", "let n = mint(); seq := v => v + 1; add(n)", "fn mint() => seq + 1"],
  ["L", "read by a local closure", "let mint = () => seq + 1; let n = mint(); seq := v => v + 1; add(n)"],
  ["L", "read in a template", "let n = `id-${seq}`; seq := v => v + 1; add(n)"],
  ["L", "read in a record", "let n = { id: seq + 1 }; seq := v => v + 1; add(n.id)"],
  ["L", "read by peek", "let n = peek seq + 1; seq := v => v + 1; add(n)"],
  ["L", "written by an action", "let n = seq + 1; bump(); add(n)", "action bump() { seq := v => v + 1 }"],
  ["L", "all of it in an action", "both()", "action both() { let n = seq + 1; seq := v => v + 1; add(n) }"],
  ["L", "written by a named updater", "let n = seq + 1; seq := inc; add(n)", "", "fn inc(v) => v + 1"],
  ["ok", "read by latest", "let n = latest seq + 1; seq := v => v + 1; add(n)"],
  ["ok", "a guard", "if (seq > 5) { return undefined } seq := v => v + 1; add(1)"],
  ["ok", "a log", "log(seq); seq := v => v + 1; add(1)"],
  ["ok", "a message of the value before", "let was = seq; seq := v => v + 1; add(1); log(was)"],
  ["ok", "another field", "let n = c.a; c.b := v => v + 1; add(n)", "source c := { a: 1, b: 2 }"],
];

export default [
  ...P.map(([w, id, main, files]) => ({ id: `callback: ${id}`, want: want[w], files: program(main, { "/app/api.d.rx": api, ...files }) })),
  ...L.map(([w, id, ...xs]) => ({ id: `list: ${id}`, want: want[w], files: program(lists(...xs), { "/app/api.d.rx": listApi }) })),
  ...I.map(([w, id, ...xs]) => ({ id: `update: ${id}`, want: want[w], files: program(ids(...xs), { "/app/api.d.rx": sendApi }) })),
];
