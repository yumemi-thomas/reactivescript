// CN-7, 09 MO-10k (closed 2026-11-22): counterexamples of the fourth review, kept. Each was accepted by both checkers
// and did at run time what its rule says cannot happen; each is now refused — or, for a draft, made a copy — and this
// runs both halves: the verdict of the crate and of ref/ (which must agree), and what the program does when it runs. The
// safe forms beside each are still accepted, and run.
//  - RFC 09: `d.items.forEach((row) => { kept.push(row) })` and `d.items.values()` — live rows and a live iterator
//    left the callback; reading them after the library took its draft back threw "proxy revoked".
//  - RFC 14/34: `box = { read: () => n }; peek box.read()` and `createLabel(box.read())` — a closure kept in a record
//    lost what its body reads, and the value was frozen.
// Three more were here until 2026-11-23, for values no declaration makes any more (MO-8r): a result with held plain
// fields (RFC 06, `pending`/`fails(…)` on a field; before a `ref` part they are MO-10l's, and S-module-36's to hold), a
// `renders` value (RFC 17, `renders` alone), and a router's carried components (RFC 18, `renders(later)`: a route tree
// is given to a factory now, S-module-22 and S-module-23).
// The probes of this kind that bench/ once held as "mistakes" live here (2026-11-22): they are not what a Solid user
// writes by accident, they are what a review writes to find the edge of a rule.
// Needs what bench/run.mjs needs (the crate, the runtime's build, bench/.out/ws).   node compiler/test/confined.mjs
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { ws, workspace, both, Runner } from "../../bench/harness.mjs";

workspace();
const dir = path.join(ws, "confined"); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, "lib.d.rx"), [
  "export pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]",
  "export pure fn makeClock(): any instantiates",
  "export pure fn createLabel(text: any): ref string",
  "export pure fn createWatcher(label: string): ref string",
  "export pure fn createFailing(): ref string",
  "export component Run(props: { go: handler () => void })",
  "export fn sink(label: string, x: any): void",
  "export fn reverseIt(list: any[]): void",
  "export pure fn clone<T>(x: T): T",
  "export pure fn same<T>(x: T): T",
  "export fn cloneable(x: any): string",
  "export fn tagFirst(xs: { tags: string[] }[]): void",
  "export pure fn makeChannel(): { post: (x: any) => string }",
  "export fn other(x: any): string",
  "export fn pick(): (x: any) => string",
  "export const fns: ((x: any) => string)[]",
  "export pure fn makeBox(): { put: (x: any) => string }",
  "export fn tagRow(r: { tags: string[] }): void",
  "export fn fillIn(o: any): string",
  "export fn record(x: any): void",
  "export fn lastResult(): string",
  "export class Bag(xs: string[]): { n: number; add: (x: string) => number }",
  "export class Keeper(xs: string[]): { add: (x: string) => number } instantiates",
  'export type Handle = import("./lib.js").Handle',
  "export pure fn makeHandle(): Handle",
  'export type Options = import("./lib.js").Options',
  "export pure fn makeOptions(): Options",
  "",
].join("\n"));
writeFileSync(path.join(dir, "lib.js"), `
import { createSignal, createMemo, onCleanup } from "solid-js";
// MO-10a: a primitive that registers a cleanup where it is made, and one that fails while it is made
export const createWatcher = label => { onCleanup(() => { document.title += "|gone:" + label; }); return () => label; };
export const createFailing = () => { throw new Error("made badly"); };
export const sunk = {};
export const sink = (label, x) => { sunk[label] = x; };
export const reverseIt = list => { list.reverse(); };
export const clone = x => structuredClone(x);
export const same = x => x;
// N5-1: what clones what it is given (structuredClone, as postMessage, history.pushState and IndexedDB do), a JS object's
// method that does, and a helper that changes what it is given in the call
export const cloneable = x => { try { structuredClone(x); return "ok"; } catch (e) { return e.name; } };
export const tagFirst = xs => { xs[0].tags.push("x"); };
export const makeChannel = () => ({ post: x => cloneable(x) });
// N6-2: a JS fn reached as a value — what another answers, an item of a list, a method of a record a let holds; a helper
// that changes the row it is given; N6-3: a helper that fills in the options it is given, as many libraries do
export const other = x => "other";
export const pick = () => cloneable;
export const fns = [cloneable];
export const makeBox = () => ({ put: x => cloneable(x) });
export const tagRow = r => { r.tags.push("x"); };
export const fillIn = o => { o.opts.tries ??= 1; return cloneable(o.rows) + "/" + o.opts.tries; };
let last = "none";
export const record = x => { last = cloneable(x); };
export const lastResult = () => last;
// R10-1, R10-2: a class instance a source holds; a library that keeps what it is given and pushes into it later (Fuse)
export class Bag { constructor(xs) { this.xs = xs; this.n = 0; } add(x) { this.xs.push(x); return this.xs.length; } }
export class Keeper { constructor(xs) { this.kept = xs; } add(x) { this.kept.push(x); return this.kept.length; } }
export const Run = props => { props.go(); return ""; };
// K-1: a factory that answers a class instance (typed by an interface: tippy's Instance, noUiSlider's API), and one that
// answers a plain record
class HandleImpl { constructor() { this.n = 1; this.label = "a"; } describe() { return this.label + this.n; } }
export const makeHandle = () => new HandleImpl();
export const makeOptions = () => ({ speed: 1, mode: "slow" });
// a store whose setter takes its draft back: every object it hands the callback is revoked when the setter returns
export const createStore = init => {
  const state = init;
  const set = f => {
    const revokes = []; const made = new WeakMap(); const targets = new WeakMap();
    const wrap = o => {
      if (o === null || typeof o !== "object") return o;
      if (made.has(o)) return made.get(o);
      const { proxy, revoke } = Proxy.revocable(o, { get: (t, k, r) => { const v = Reflect.get(t, k, r); return typeof v === "function" ? v : wrap(v); }, set: (t, k, v) => Reflect.set(t, k, targets.get(v) ?? v) });
      made.set(o, proxy); targets.set(proxy, o); revokes.push(revoke); return proxy;
    };
    try { f(wrap(state)); } finally { for (const r of revokes) r(); }
  };
  return [state, set];
};
export const makeClock = () => ({ now: () => Date.now(), format: () => "noon" });
export const createLabel = text => { const made = "[" + text + "]"; return () => made; };
`);
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 700)}`}`); };
const head = 'import { createStore, makeClock, createLabel, createWatcher, createFailing, Run, sink, reverseIt, clone, same, cloneable, tagFirst, makeChannel, other, pick, fns, makeBox, tagRow, fillIn, record, lastResult, Bag, Keeper, makeHandle, makeOptions } from "./lib.js"\n';
let seq = 0;
const file = src => { const f = path.join(dir, `p${++seq}.rx`); writeFileSync(f, head + src); return f; };
const show = r => `crate: ${r.crate.diagnostics.map(d => d.code).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => d.code).join(",") || "accepted"}`;
/** Refused by both checkers, alike, with `code`. */
const refused = (name, code, src) => { const r = both(file(src)); check(`refused (${code}): ${name}`, r.agree && r.crate.diagnostics.some(d => d.code === code) && r.ref.diagnostics.some(d => d.code === code), show(r)); };
/** Accepted by both checkers; returns a runner for its compiled program. */
const accepted = (name, src) => { const f = file(src); const r = both(f); const ok = r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length; check(`accepted: ${name}`, ok, `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 400)}`); return ok ? new Runner(dir, path.basename(f)) : null; };
const lib = await import(pathToFileURL(path.join(dir, "lib.js")).href);

// ---------------------------------------------------------------- RFC 09: a library's draft
const store = body => `export default component App() {\n  [todos, setTodos] = createStore<{ items: { n: number }[] }>({ items: [{ n: 0 }] })\n  <Run go={() => { ${body} }} />\n}\n`;
const draft = async (name, body, after) => {
  const h = accepted(name, store(body)); if (!h) return;
  for (const k of Object.keys(lib.sunk)) delete lib.sunk[k];
  const r = await h.ssr("/");
  // lib.js is one module for the test and the program: what the program sank is read here, after the setter returned
  let got, threw = r.error; try { got = after(lib.sunk); } catch (e) { threw = e; }
  check(`…and what left the callback is read after the library took its draft back: ${JSON.stringify(got)}`, !threw && got !== false, threw?.message ?? got);
  await h.close();
};
await draft("rows a forEach callback kept", 'let kept = []; setTodos((d) => { d.items.forEach((row) => { kept.push(row) }) }); sink("row", kept[0])', s => s.row.n === 0 && s.row);
await draft("the draft's iterator", 'setTodos((d) => { sink("iter", d.items.values()) })', s => { const xs = [...s.iter]; return xs.length === 1 && xs[0].n === 0 && xs; });
await draft("an iterator held in a local, stepped later", 'let its = []; setTodos((d) => { let it = d.items.values(); its.push(it) }); sink("first", its[0].next().value)', s => s.first.n === 0 && s.first);
await draft("what map and find answer", 'setTodos((d) => { sink("mapped", d.items.map((row) => row)); sink("found", d.items.find((row) => row.n == 0)) })', s => s.mapped[0].n === 0 && s.found.n === 0 && [s.mapped, s.found]);
await draft("a loop that adds to the list it loops over visits what was there when it started", 'setTodos((d) => { for (const row of d.items) { if (len(d.items) < 3) { d.items.push({ n: 7 }) }; row.n := 1 } }); sink("items", todos.items)', s => JSON.stringify(s.items) === '[{"n":1},{"n":7}]' && s.items);
await draft("a loop over the draft writes it (the safe form)", 'setTodos((d) => { for (const row of d.items) { row.n := 5 } }); sink("items", todos.items)', s => s.items[0].n === 5 && s.items);
await draft("a callback of the draft's own method writes its rows", 'setTodos((d) => { d.items.forEach((row) => { row.n := 9 }) }); sink("items", todos.items)', s => s.items[0].n === 9 && s.items);
refused("a function made elsewhere, given to a draft's forEach", "DRAFT_ESCAPES", store('let kept = []; let keep = (row) => { kept.push(row) }; setTodos((d) => { d.items.forEach(keep) })'));
refused("a method of the draft that is not plain data's", "DRAFT_ESCAPES", store('setTodos((d) => { d.items.each((row) => { sink("row", row) }) })'));
refused("a bound method of the draft", "DRAFT_ESCAPES", store('setTodos((d) => { sink("push", d.items.push.bind(d.items)) })'));
refused("a closure in a forEach callback that names the row later", "DRAFT_ESCAPES", store('let later = []; setTodos((d) => { d.items.forEach((row) => { later.push(() => row) }) })'));
{ // what the copies are for: the same rows, kept where nothing copies, are the library's revoked proxies
  const [, set] = lib.createStore({ items: [{ n: 0 }] }); const kept = []; set(d => { d.items.forEach(row => { kept.push(row); }); });
  let threw = null; try { void kept[0].n; } catch (e) { threw = e; }
  check("unchecked, a row kept by a forEach callback is a revoked proxy", /revoked/.test(threw?.message ?? ""), threw);
}

{ // MO-10i (2026-11-22): a JS fn that is lent a copy of a draft and changes it. The change would be lost; in a development
  // build it is refused where it is made, by an error that names the missing word — never a silent no-op
  const h = accepted("a JS fn whose parameter is not `draft`, given a read of the draft", `export default component App() {\n  [todos, setTodos] = createStore<{ items: { n: number }[] }>({ items: [{ n: 0 }, { n: 1 }] })\n  <button class="b" onClick={() => { setTodos((d) => { reverseIt(d.items) }) }}>go</button>\n}\n`);
  if (h) {
    const base = await h.serve(); const page = await h.open(base);
    await page.click(".b"); await new Promise(r => setTimeout(r, 200));
    check("…changing what it was lent is an error in a development build, and says which word is missing", h.problems.some(p => /reverseIt\(…\) changed what it was given/.test(p) && /`draft`/.test(p)), h.problems);
    await h.close();
  }
}

{ // MO-10i (2026-11-29): a JS fn whose parameter is not `draft`, given a source's value: the store's own object reached the
  // helper, and Solid dropped what it changed in place, in silence but for its own warning (newcomer test 2, entry 8). It
  // is lent behind the same guard: in a development build the change is an error that names the fn and the fix
  const h = accepted("a JS fn whose parameter is not `draft`, given a source's list in a handler", `export default component App() {\n  source xs := [{ n: 0 }, { n: 1 }]\n  <button class="b" onClick={() => { reverseIt(xs) }}>{xs.map(x => x.n).join(",")}</button>\n}\n`);
  if (h) {
    const base = await h.serve(); const page = await h.open(base);
    await page.click(".b"); await new Promise(r => setTimeout(r, 200));
    check("…changing a source's value in place is an error in a development build, naming the fn and the write to make", h.problems.some(p => /reverseIt\(…\) changed what it was given — its first argument, at \[0\] \(another object put there\): the value of a source/.test(p) && /changes only by a write, `:=`/.test(p)), h.problems);
    check("…and the list is as it was", (await h.text(page, ".b")) === "0,1", await h.text(page, ".b"));
    await h.close();
  }
}

{ // MO-10i (2026-11-30, the fourth review's N4-3): what a JS fn is lent is the value itself, in both builds — the guard was a
  // Proxy in a development build, and a correct program did otherwise there than in production: `structuredClone` of a
  // source's list threw DataCloneError (r4/cost/p07), and a row a helper answered as it was given (`same(row)`), written
  // to a second path, was lost (r4/srt/a4h). Each runs in Solid's development build and in its production build, and both
  // show the same frames
  const progs = [
    ["structuredClone of a source's list, changed and written back (r4 p07)", `export default component App() {\n  source todos: { id: number; tags: string[] }[] := [{ id: 1, tags: ["x"] }, { id: 2, tags: [] }]\n  <button class="b" onClick={() => { let next = clone(todos); next[1].tags.push("new"); todos := next }}>{todos.map((t) => t.tags.join("+")).join(" ")}</button>\n}\n`, [".b"], ["x", "x new"]],
    ["a row a helper answers as it was given, written to a second path after a path write (r4 a4h)", `type R = { n: number }\nexport default component App() {\n  source st: { cur: R; rows: R[] } := { cur: { n: 0 }, rows: [{ n: 0 }] }\n  <div class="b"><button class="bump" onClick={() => { st.rows[0].n := 7 }}>bump</button><button class="pick" onClick={() => { st.cur := same(st.rows[0]) }}>pick</button>{st.cur.n} {st.rows[0].n}</div>\n}\n`, [".bump", ".pick"], ["bumppick0 0", "bumppick0 7", "bumppick7 7"]],
  ];
  for (const [name, src, clicks, want] of progs) {
    const h = accepted(name, src); if (!h) continue;
    for (const production of [false, true]) {
      const r = new Runner(dir, path.basename(h.entry), undefined, { production });
      const base = await r.serve(); const page = await r.open(base); const seen = [await r.text(page, ".b")];
      for (const c of clicks) { await page.click(c); await new Promise(res => setTimeout(res, 150)); seen.push(await r.text(page, ".b")); }
      check(`…in Solid's ${production ? "production" : "development"} build: ${want.join(" → ")}, and nothing on the console`, JSON.stringify(seen) === JSON.stringify(want) && !r.problems.length, { seen, problems: r.problems });
      await r.close();
    }
  }
}

{ // MO-10i (2026-12-01, the fifth review's N5-1): what JavaScript is lent is decided by where the value comes from, not by
  // how the argument is spelled. A list or a record written around a source, a field inside one, an equation over a
  // source, a mapped copy and a row each reached JavaScript as Solid's store proxies, in both builds: what clones threw
  // DataCloneError (r5/s/g12, r5/cost/n15's history.pushState({ nums })), and a helper's change through them got Solid's
  // generic warning in dev and was lost in production (r5/s/g13). A JS object's method is lent its arguments too
  // (`worker.postMessage({ type, items })`). Each runs in Solid's development build and in its production build
  const shapes = [["array", "[todos]"], ["record", "{ items: todos }"], ["nested", "{ a: { b: todos[0].tags } }"], ["equation", "sorted"], ["map", "todos.map((t) => t)"], ["row", "todos[0]"]];
  const h = accepted("structuredClone of each shape of a source's value, and a JS object's method given a record around one", `type Row = { id: number; tags: string[] }\nexport default component App() {\n  source todos: Row[] := [{ id: 2, tags: ["a"] }, { id: 1, tags: [] }]\n  sorted = todos.toSorted((a, b) => a.id - b.id)\n  ch = makeChannel()\n  source out := ""\n  <div class="b">\n${shapes.map(([k, x]) => `    <button class="${k}" onClick={() => { out := out + " ${k} " + cloneable(${x}) }}>.</button>\n`).join("")}    <button class="post" onClick={() => { out := out + " post " + ch.post({ type: "rows", items: sorted }) }}>.</button>\n    <p class="o">{out}</p>\n  </div>\n}\n`);
  if (h) {
    const want = [...shapes.map(([k]) => `${k} ok`), "post ok"].join(" ");
    for (const production of [false, true]) {
      const r = new Runner(dir, path.basename(h.entry), undefined, { production });
      const base = await r.serve(); const page = await r.open(base);
      for (const c of [...shapes.map(([k]) => k), "post"]) { await page.click("." + c); await new Promise(res => setTimeout(res, 100)); }
      const got = (await r.text(page, ".o")).trim();
      check(`…in Solid's ${production ? "production" : "development"} build each is cloned: ${want}, and nothing on the console`, got === want && !r.problems.length, { got, problems: r.problems });
      await r.close();
    }
  }
  const m = accepted("a helper that changes the rows of an equation over a source, in the call", `type Row = { id: number; tags: string[] }\nexport default component App() {\n  source todos: Row[] := [{ id: 2, tags: [] }, { id: 1, tags: [] }]\n  sorted = todos.toSorted((a, b) => a.id - b.id)\n  <div class="b"><p class="v">{todos.map((t) => t.id + ":" + t.tags.join("")).join(" ")}</p><button class="eq" onClick={() => { tagFirst(sorted) }}>eq</button><button class="rec" onClick={() => { tagFirst([...sorted]) }}>rec</button></div>\n}\n`);
  if (m) {
    const base = await m.serve(); const page = await m.open(base);
    await page.click(".eq"); await page.click(".rec"); await new Promise(res => setTimeout(res, 200));
    check("…in a development build the change is the guard's error, naming the fn, the place and the write to make — through the equation and through a list written around it", m.problems.filter(p => /tagFirst\(…\) changed what it was given — its first argument, at \[0\]\.tags \(its length 0 → 1\): a value made from the program's state/.test(p) && /changes only by a write, `:=`/.test(p)).length === 2, m.problems);
    check("…and the source is as it was", (await m.text(page, ".v")) === "2: 1:", await m.text(page, ".v"));
    await m.close();
  }
}

{ // MO-10i (2026-12-01, the sixth review's N6-2): what is lent is decided by what the callee is, not by how the call is
  // written. A JS fn given point-free to a list's own method, held in a local, picked by `?:`, answered by a call, taken
  // from a list or called through a record a `let` holds — or given to a `.rx` fn that calls it — got Solid's store
  // proxies in both builds (r6/s/L1: DataCloneError from each). And (N6-3) a record written at the call is the call's own
  // whatever it holds: a helper that fills in a nested options record (`fillIn({ rows: todos, opts: {} })`) threw in
  // the development build only (r6/s/L3)
  const shapes = [["mapfn", "", "todos.map(cloneable).join(\",\")", "ok,ok"], ["foreach", "todos.forEach(record); ", "lastResult()", "ok"], ["alias", "let g = cloneable; ", "g(todos)", "ok"], ["callres", "", "pick()(todos)", "ok"], ["cond", "", "(flag ? cloneable : other)(todos)", "ok"], ["index", "", "fns[0](todos)", "ok"], ["box", "let b = makeBox(); ", "b.put(todos)", "ok"], ["viarx", "", "apply(cloneable, todos)", "ok"], ["nested", "", "fillIn({ rows: todos, opts: {} })", "ok/1"]];
  const h = accepted("a JS fn reached as a value, given what clones it; a nested options record filled in", `type Row = { id: number; tags: string[] }\nfn apply(f: (x: Row[]) => string, x: Row[]): string => f(x)\nexport default component App() {\n  source todos: Row[] := [{ id: 2, tags: ["a"] }, { id: 1, tags: [] }]\n  source flag := true\n  source out := ""\n  <div class="b">\n${shapes.map(([k, pre, x]) => `    <button class="${k}" onClick={() => { ${pre}out := out + " ${k} " + ${x} }}>.</button>\n`).join("")}    <p class="o">{out}</p>\n  </div>\n}\n`);
  if (h) {
    const want = shapes.map(([k, , , w]) => `${k} ${w}`).join(" ");
    for (const production of [false, true]) {
      const r = new Runner(dir, path.basename(h.entry), undefined, { production });
      const base = await r.serve(); const page = await r.open(base);
      for (const [c] of shapes) { await page.click("." + c); await new Promise(res => setTimeout(res, 100)); }
      const got = (await r.text(page, ".o")).trim();
      check(`…in Solid's ${production ? "production" : "development"} build each is given plain values: ${want}, and nothing on the console`, got === want && !r.problems.length, { got, problems: r.problems });
      await r.close();
    }
  }
  const m = accepted("a JS fn given point-free to a source's forEach, that changes the row it is given", `type Row = { id: number; tags: string[] }\nexport default component App() {\n  source todos: Row[] := [{ id: 2, tags: [] }, { id: 1, tags: [] }]\n  <div class="b"><p class="v">{todos.map((t) => t.id + ":" + t.tags.join("")).join(" ")}</p><button class="fe" onClick={() => { todos.forEach(tagRow) }}>fe</button></div>\n}\n`);
  if (m) {
    const base = await m.serve(); const page = await m.open(base);
    await page.click(".fe"); await new Promise(res => setTimeout(res, 200));
    check("…in a development build the change is the guard's error, naming the fn and the place (it was Solid's generic warning, and lost in production)", m.problems.some(p => /tagRow\(…\) changed what it was given — the rows it was called with, at \[0\]\.tags \(its length 0 → 1\)/.test(p)), m.problems);
    check("…and the source is as it was", (await m.text(page, ".v")) === "2: 1:", await m.text(page, ".v"));
    await m.close();
  }
}

{ // MO-10i (2026-12-02, the seventh review's N7-2): a JS fn is lent where it enters a value the program makes, too — a
  // record or a list written out (`let h = { f: cloneable }`, `[cloneable][0]`, a list of commands, a prop's record), a
  // context's value (`provide saver = { save: cloneable, … }`, `provide fnctx = cloneable`) and a `.rx` fn's answer
  // (`fn chooser(b) => b ? cloneable : other`). Each got Solid's store proxies in both builds (r7/s/N1-lend7, N1b, N1c:
  // DataCloneError), and r7's notes app, its IndexedDB service given by context, failed on its first save
  const h = accepted("a JS fn written into a record, a list, a context, a prop's record, a list of commands, or answered by a fn", `type Row = { id: number; tags: string[] }
type Cmd = { label: string; run: (x: any) => string }
fn chooser(b: boolean) => b ? cloneable : other
context saver: { save: (x: any) => string; rows: Row[] }
context fnctx: (x: any) => string
component Reader() {
  sv = use saver
  f = use fnctx
  source r := ""
  <span><button class="ctx" onClick={() => { r := r + " ctx " + sv.save(sv.rows) }}>.</button><button class="ctxfn" onClick={() => { r := r + " ctxfn " + f(sv.rows) }}>.</button><i class="r1">{r}</i></span>
}
component Kid(props: { api: { save: (x: any) => string }; cmds: Cmd[]; rows: Row[] }) {
  source r := ""
  <span><button class="proprec" onClick={() => { r := r + " proprec " + props.api.save(props.rows) }}>.</button>{for c in props.cmds { <button class={"p" + c.label} onClick={() => { r := r + " p" + c.label + " " + c.run(props.rows) }}>.</button> }}<i class="r2">{r}</i></span>
}
export default component App() {
  source todos: Row[] := [{ id: 2, tags: ["a"] }, { id: 1, tags: [] }]
  source out := ""
  commands = [{ label: "export", run: cloneable }, { label: "noop", run: other }]
  provide saver = { save: cloneable, rows: todos }
  provide fnctx = cloneable
  <div class="b">
    <button class="reclit" onClick={() => { let h = { f: cloneable }; out := out + " reclit " + h.f(todos) }}>.</button>
    <button class="listlit" onClick={() => { out := out + " listlit " + [cloneable][0](todos) }}>.</button>
    <button class="fnret" onClick={() => { out := out + " fnret " + chooser(true)(todos) }}>.</button>
    {for c in commands { <button class={"c" + c.label} onClick={() => { out := out + " c" + c.label + " " + c.run(todos) }}>.</button> }}
    <Reader />
    <Kid api={{ save: cloneable }} cmds={commands} rows={todos} />
    <p class="o">{out}</p>
  </div>
}
`);
  if (h) {
    const clicks = ["reclit", "listlit", "fnret", "cexport", "cnoop", "ctx", "ctxfn", "proprec", "pexport"];
    const want = { o: "reclit ok listlit ok fnret ok cexport ok cnoop other", r1: "ctx ok ctxfn ok", r2: "proprec ok pexport ok" };
    for (const production of [false, true]) {
      const r = new Runner(dir, path.basename(h.entry), undefined, { production });
      const base = await r.serve(); const page = await r.open(base);
      for (const c of clicks) { await page.click("." + c); await new Promise(res => setTimeout(res, 100)); }
      const got = { o: (await r.text(page, ".o")).trim(), r1: (await r.text(page, ".r1")).trim(), r2: (await r.text(page, ".r2")).trim() };
      check(`…in Solid's ${production ? "production" : "development"} build each is given plain values: ${JSON.stringify(want)}, and nothing on the console`, JSON.stringify(got) === JSON.stringify(want) && !r.problems.length, { got, problems: r.problems });
      await r.close();
    }
  }
}

// ---------------------------------------------------------------- R10-1: a path into what a source holds whole (re-check 10)
// A source whose value is no record and no list is a signal, and its path writer throws ("a path write to an atomic
// source"): accepted, `video.volume := $0` in an effect halted the page at mount (r10/c1 R12c), and `canvas.width :=` in a
// handler threw on every click (R10). Refused, WRITE_TO_NON_SOURCE, with the JavaScript helper that sets it printed whole.
{
  const el = (ty, decl, body) => `export default component App() {\n  source el: ${ty} | null := null\n  source vol := 1\n${decl}  <div class="b"><canvas ref={(x: ${ty}) => { el := x }} width="100" /><button class="w" onClick={() => { ${body} }}>w</button></div>\n}\n`;
  refused("an element's property by the source that holds it, in a handler (r10 R10)", "WRITE_TO_NON_SOURCE", el("HTMLCanvasElement", "", "if (el) { el.width := 300 }"));
  refused("…in an effect, the element read by its name (R12c)", "WRITE_TO_NON_SOURCE", el("HTMLCanvasElement", "  effect (vol) { if (el) { el.width := $0 * 300 } }\n", ""));
  refused("…under peek (R12b)", "WRITE_TO_NON_SOURCE", el("HTMLCanvasElement", "  effect (vol) { if (peek(el)) { el.width := $0 * 300 } }\n", ""));
  refused("a class instance's field (R11, signature_pad's `pad.penColor = …`)", "WRITE_TO_NON_SOURCE", `export default component App() {\n  source bag: Bag | null := null\n  effect () { bag := new Bag(["a"]) }\n  <button onClick={() => { if (bag) { bag.n := 7 } }}>set</button>\n}\n`);
  refused("a record that begins as null (its slot is a signal too)", "WRITE_TO_NON_SOURCE", `type User = { name: string }\nexport default component App() {\n  source user: User | null := null\n  <button onClick={() => { if (user) { user.name := "x" } }}>set</button>\n}\n`);
  { const r = both(file(el("HTMLVideoElement", "  effect (el, vol) { if ($0) { el.width := $1 } }\n", "")));
    check("an effect's input written by path (R12): WRITE_TO_NON_SOURCE, not a loop across instants", r.agree && r.crate.diagnostics.some(d => d.code === "WRITE_TO_NON_SOURCE") && !r.crate.diagnostics.some(d => d.code === "EFFECT_WRITES_OWN_SOURCE"), show(r)); }
  // the printed helper, pasted as printed: its module, its `.d.ts`, its import, its call — accepted, and it sets the property
  const { appliers } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "paste-apply.mjs")).href);
  const { APPLY } = appliers({ repo: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), ws });
  const f = file(el("HTMLCanvasElement", "", "if (el) { el.width := 300 }")), r = both(f), m = r.crate.diagnostics.find(d => d.code === "WRITE_TO_NON_SOURCE");
  let pasted = false; try { if (m) { APPLY.setter({ code: m.code, msg: m.message, file: path.basename(f), line: m.line }, dir); pasted = true; } } catch (e) { check("…its helper is printed whole, to paste", false, e.message); }
  if (pasted) {
    const r2 = both(f);
    check("…the helper pasted as printed is accepted by both checkers", r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length, show(r2));
    if (!r2.crate.diagnostics.length) for (const production of [false, true]) {
      const h = new Runner(dir, path.basename(f), undefined, { production }); const page = await h.open(await h.serve());
      await page.click(".w"); await new Promise(res => setTimeout(res, 150));
      const w = await page.evaluate(() => document.querySelector("canvas")?.width);
      check(`…and it sets the canvas's width, in Solid's ${production ? "production" : "development"} build`, w === 300 && !h.problems.length, { w, problems: h.problems });
      await h.close();
    }
  }
}

// ---------------------------------------------------------------- K-1: what a factory answers, in a source made by its call
// `source h := makeHandle()`, the fn's row typing its answer by a name (an interface: tippy's Instance, noUiSlider's API),
// a class's instance at run time: the runtime holds it whole, as a signal (ST-1), and `h.n := 7` threw "a path write to an
// atomic source" on the click, and at mount (REACTIVITY_HALTED) in an effect (re-check 11's K-1, r11/c1 S02p, S02bp). No
// checker can tell that type from a record's (a record alias of a `.d.ts`, `Wizard`, is the same opaque name to both:
// compiler/test/pasted/b09), so the runtime sets the property on the object the source holds, and the source changes:
// what reads it reads it again. A plain record so made is a store, as before.
{
  const k = (init, body, pre = "") => `export default component App() {\n  source h := ${init}\n  source n := 3\n  source said := ""\n${pre}  <div class="k"><button class="w" onClick={() => { ${body} }}>w</button>{said} {h.n}</div>\n}\n`;
  const runs = async (h, want, what) => { if (h) for (const production of [false, true]) {
    const r = new Runner(dir, path.basename(h.entry), undefined, { production }); const page = await r.open(await r.serve());
    const seen = [(await r.text(page, ".k")).trim()];
    await page.click(".w"); await new Promise(res => setTimeout(res, 150)); seen.push((await r.text(page, ".k")).trim());
    check(`…${what}, in Solid's ${production ? "production" : "development"} build`, JSON.stringify(seen) === JSON.stringify(want) && !r.problems.length, { seen, problems: r.problems });
    await r.close();
  } };
  await runs(accepted("a field of a factory's class instance, typed by an interface, in a handler (r11 S02p)", k("makeHandle()", "h.n := 7; said := h.describe()")), ["w 1", "wa7 7"], "the field is set, and what reads the source follows");
  await runs(accepted("…in an effect (S02bp)", k("makeHandle()", "n := 9; said := h.describe()", "  effect (n) { h.n := $0 }\n")), ["w 3", "wa3 9"], "it mounts, and the effect sets the field each time");
  await runs(accepted("…with the type written on the source (S02t)", `import { Handle } from "./lib.js"\n${k("makeHandle()", "h.n := 7; said := h.describe()").replace("source h :=", "source h: Handle :=")}`), ["w 1", "wa7 7"], "the field is set");
  await runs(accepted("a plain record a factory answers, typed by an interface (a store, as before)", k("makeOptions()", "h.speed := 5").replace("{h.n}", "{h.speed}")), ["w 1", "w 5"], "the record is written along its path");
}

// ---------------------------------------------------------------- R10-2: what is made where the component is made, lent
// `k = new Keeper(peek(items))` under `instantiates` handed the library the store itself: what it pushed into it later was
// dropped in production (said 2, 2). Lent as a call in a handler is: said 3, 4 (compiler/test/lending.mjs: every way)
{ const h = accepted("a library that keeps what it is made with and pushes into it later, made where the component is made (r10 R01a)", `export default component App() {\n  source items: string[] := ["a", "b"]\n  source said := 0\n  k = new Keeper(peek(items))\n  <div class="b"><button class="add" onClick={() => { said := k.add("z") }}>add</button>{items.join(",")} {said}</div>\n}\n`);
  if (h) for (const production of [false, true]) {
    const r = new Runner(dir, path.basename(h.entry), undefined, { production }); const page = await r.open(await r.serve()); const seen = [];
    for (let i = 0; i < 2; i++) { await page.click(".add"); await new Promise(res => setTimeout(res, 120)); seen.push(await r.text(page, ".b")); }
    check(`…in Solid's ${production ? "production" : "development"} build what it kept grows (3, 4) and the source does not`, JSON.stringify(seen) === JSON.stringify(["adda,b 3", "adda,b 4"]) && !r.problems.length, { seen, problems: r.problems });
    await r.close();
  } }

// ---------------------------------------------------------------- RFC 14, RFC 34: what is read once
const clock = body => `export default component App() {\n  source n := 0\n  clock = makeClock()\n${body}\n  <button class="b" onClick={() => { n := n + 1 }}>add</button>\n}\n`;
refused("a closure kept in a record, read under a kept peek", "SNAPSHOT_KEPT", clock("  box = { read: () => n }\n  result = peek box.read()\n  <p>{result}</p>"));
refused("…given to a value parameter", "SNAPSHOT_ARGUMENT", clock("  box = { read: () => n }\n  result = createLabel(box.read())\n  <p>{result}</p>"));
refused("…kept in an array", "SNAPSHOT_ARGUMENT", clock("  fs = [() => n]\n  result = createLabel(fs[0]())\n  <p>{result}</p>"));
refused("…read out of an array written where it is called (a record's formatter)", "SNAPSHOT_ARGUMENT", clock("  box = { read: () => n }\n  result = createLabel([box.read][0]())\n  <p>{result}</p>"));
refused("…through a closure that returns it", "SNAPSHOT_ARGUMENT", clock("  mk = () => () => n\n  result = createLabel(mk()())\n  <p>{result}</p>"));
refused("…a record reached through another name", "SNAPSHOT_KEPT", clock("  box = { read: () => n }\n  again = box\n  result = peek again.read()\n  <p>{result}</p>"));
refused("a method of the instance its declaration does not name, in a record's closure", "SNAPSHOT_ARGUMENT", clock("  box = { read: () => clock.now() }\n  result = createLabel(box.read())\n  <p>{result}</p>"));
{ const h = accepted("the same closure read live; a method's answer read once (`peek`); a literal's own slot; another field of the record", clock('  box = { read: () => n, unit: () => "clicks" }\n  made = createLabel(peek clock.format())\n  slot = createLabel([clock, 5][1])\n  unit = createLabel(box.unit())\n  <p class="live">{box.read()} {made} {slot} {unit}</p>'));
  if (h) {
    const base = await h.serve(); const page = await h.open(base);
    check("…mounted", await h.until(async () => /0 \[noon\] \[5\] \[clicks\]/.test(await h.text(page))), await h.text(page));
    await page.click(".b"); await page.click(".b");
    check("…the live read follows the source (a kept peek of it would have shown 0 for ever); what was made once is as it was", await h.until(async () => /2 \[noon\] \[5\] \[clicks\]/.test(await h.text(page))), await h.text(page));
    await h.close();
  } }

// ---------------------------------------------------------------- MO-10a: a primitive's own owner (2026-11-23)
// A declared JS primitive is called in an owner of its own, under the region it is written in. What that owner is to
// the region, through a compiled program: a cleanup the primitive registers runs when its region goes (a branch that
// closes), not before; and a failure while it is made is the caller's, shown by the `errored` region the caller is under.
{ const h = accepted("a primitive that registers a cleanup, in a branch; one that fails while it is made, under an errored region", `component Watch() {
  w = createWatcher("a")
  <i class="w">{w}</i>
}
component Boom() {
  v = createFailing()
  <i class="v">{v}</i>
}
export default component App() {
  source open := true
  {if open { <Watch /> }}
  {errored fallback(e) { <p class="err">caught: {e.message}</p> } { <Boom /> }}
  <button class="b" onClick={() => { open := false }}>hide</button>
}
`);
  if (h) {
    const base = await h.serve(); const page = await h.open(base);
    check("…mounted: the primitive's value is shown, and its cleanup has not run", await h.until(async () => (await h.text(page, ".w")) === "a") && !/gone/.test(await page.title()), `${await h.text(page)} / ${await page.title()}`);
    check("…the failure while a primitive is made is shown by the errored region above its caller", /caught: made badly/.test(await h.text(page, ".err")), await h.text(page));
    await page.click(".b");
    check("…the branch closed: the primitive's cleanup ran with its region, once", await h.until(async () => /^[^|]*\|gone:a$/.test(await page.title())) && (await page.locator(".w").count()) === 0, await page.title());
    await h.close();
  } }

rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
