// Unit checks for what the scenarios cannot reach (the crate holds the same cases as #[test]s, under the same names).
// Run by run.ts after the scenarios; exits non-zero on the first failure.
import { deepStrictEqual } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Runtime } from "./src/runtime.ts";
import { parseStmts } from "./src/parse.ts";
import { readDisk } from "./disk.ts";
import { packageRelative, besideDeclaration } from "./src/modules.ts";
import { compileModules } from "./compile/emit.ts";
import { createApp } from "./compile/rt.ts";
import { acquisitions, collecting, drain, onEffectCleanup } from "./compile/cleanup.ts";
import { keeper } from "./compile/keep.ts";
import { kept } from "./src/kept.ts";
import { runFacts, runFindings } from "./src/infer.ts";
import { add, covers, once, part, widen, type Read, type Take } from "./src/taken.ts";
import { createRoot, createStore, flush, snapshot, untrack } from "@solidjs/signals";
import { looksLikeTypes, parseDeclarations, parseProgram } from "./src/parse.ts";
import { printSignature } from "./src/signature.ts";
import { loadModules, runtimeOrder } from "./src/modules.ts";
import { checkModules, checkWithSignature, show, tyStep, tyScalar, tyFields } from "./src/check.ts";
import { copied, setField, select, join as joinValue, invoke, overwrite, shared as sharedValue, publicValue, localized, collectionResult, type Value } from "./src/value.ts";

// the turn's count is the module's
type Flush = typeof import("./compile/effect.ts");
const fresh: Flush[] = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(n => import("./compile/effect.ts?" + n)));

const files = (fs: Record<string, string>) => (p: string) => fs[p];

// ---- MO-10k (ruled 2026-11-22): the guarantees, over every way a value is handed on ----
// Not a list of cases: each confined value is put through every wrapper below and every pair of them (one inside the
// other), and each result into every way out. The crate runs the same matrix (`check.rs`, the tests of these names).
const LIB = "export pure fn createTable(ref options: { columns: { cell: Component }[] }): any renders\nexport pure fn flexRender(comp: any, props: any): any\nexport fn stashJs(x: any): void\nexport pure fn createClock(): any instantiates methods(format)\nexport pure fn createLabel(width: number): any instantiates\nexport pure fn useQ(): { data: pending fails(Error) any; isFetching: boolean }\nexport pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]\nexport fn later(f: handler () => void): void\n";
/** The ways an expression hands a value on: `X` is the value. */
const WRAPS = [
  "X", "[X]", "[X][0]", "({ a: X })", "({ a: X }).a", "keep(X)", "keep(keep(X))", "id(id(X))", "o.f(X)", "[(y) => y][0](X)", "(true ? keep : keep)(X)", "mk(X)()",
  "(() => X)()", "[].concat([X])", "[].concat([X])[0]", "(true ? X : null)", "(X ?? null)", "(X || null)", "map([X], (y) => y)", "map([X], (y) => y)[0]",
  "filter([X], (y) => true)", "[X, 1].filter((y) => true)", "[...[X]]", "({ ...({ a: X }) })", "X.part", "X[\"part\"]", "X[k]", "(peek X)",
];
function wrapped(of: string): string[] {
  const one = WRAPS.map(w => w.replaceAll("X", of)); const out = [...one];
  for (const w of WRAPS) for (const inner of one.slice(1)) out.push(w.replaceAll("X", inner));
  return out;
}
function codesOf(main: string): string[] {
  const src = `import { createTable, flexRender, stashJs, createClock, createLabel, useQ, createStore, later } from "./lib.js"\nfn keep(x) { x }\nfn mk(x) { () => x }\nsource held: any := null\ncontext ctx: any\ncomponent Cell() { <b>c</b> }\ncomponent Grid(props: { t: any }) { <p>ok</p> }\n${main}`;
  const set = loadModules("/app.rx", p => p === "/app.rx" ? src : p === "/lib.d.rx" ? LIB : undefined);
  return checkModules(set).diags.map(d => d.code);
}
const LOCALS = "  o = { f: (x) => x }\n  id = (x) => x\n  k = \"part\"\n";
/** SC-2e: a branch that returns or throws, a handler, a `finally`, a loop that always leaves (src/kept.rs `LATE_PATHS`). */
const LATE_PATHS = ["if (c) { try { await f() } catch (e) {} return }\nout := row.name", "if (c) { await f()\nthrow g(row.id) }\nout := row.name", "try { await f()\nreturn } catch (e) { out := row.name }\nout := row.id", "try { await f()\nreturn } finally { out := row.name }\nout := row.id", "if (c) { await f() } else { return }\nout := row.name", "for (const x of rows) { await f(x)\nreturn }\nout := row.name", "try { await f() } catch (e) { return }\nout := row.name", "try { return } catch (e) { await f() }\nout := row.name"];
const must = (ok: boolean, what: string, src: string) => { if (!ok) throw new Error(`${what}:\n${src}`); };
const readAt = (path: string): Read => ({ k: "s", path: [...path], epoch: 0, at: true });
/** An action's body, read with limits of its own over sources `n`, `k` and `rows`. */
function readRun(body: string, most: [number, number]) {
  const d = parseProgram(`export default component App() {\n  action a() {\n${body}\n  }\n  <p />\n}\n`).decls.flatMap((x: any) => x.k === "component" ? x.decls : [x]).find((x: any) => x.k === "action") as any;
  const facts = runFacts(), found = runFindings(d.body, true, [], false, { facts, most, source: n => ["n", "k", "rows"].includes(n) });
  return { facts, found, deep: found.some(f => f.code === "ANALYSIS_TOO_DEEP") };
}
export const units: [string, () => void][] = [
  ["coupled_writes_and_borrowed_updates", () => {
    const check = (src: string) => checkWithSignature(parseProgram(src));
    const menu = `context menu: { open: boolean; disabled: boolean }
component Popup() { <p>{(use menu).open ? "yes" : "no"}</p> }
component Menu(props: { disabled: boolean }) {
  source open := false
  provide menu = { open: open, disabled: props.disabled }
  <button onClick={() => { open := !open }}>toggle</button>
  <Popup />
}
export default component App() {
  source step := 1
  action next() { step := 2; try { await fetch("save") } catch {} }
  <button onClick={() => { next() }}>go</button>
  <Menu disabled={step == 2} />
}
`;
    const split = `context visible: boolean
context disabled: boolean
component Popup() { <p>{(use visible) ? "yes" : "no"}</p> }
component Menu(props: { disabled: boolean }) {
  source open := false
  provide visible = open
  provide disabled = props.disabled
  <button onClick={() => { open := !open }}>toggle</button>
  <Popup />
}
export default component App() {
  source step := 1
  action next() { step := 2; try { await fetch("save") } catch {} }
  <button onClick={() => { next() }}>go</button>
  <Menu disabled={step == 2} />
}
`;
    for (const [program, expected] of [[menu, 1], [split, 0], [menu.replace("disabled: props.disabled", "disabled: peek(props.disabled)"), 0]] as const) {
      const {diags, advice} = check(program);
      deepStrictEqual(diags, []);
      deepStrictEqual(advice.filter(d => d.code === "COUPLED_WRITES").length, expected);
    }
    const update = (body: string) => check(`export default component App() {
      source store := { users: [1] }
      <button onClick={() => { ${body} }}>add</button>
    }`);
    for (const [body, fix] of [
      ["store.users := us => { let list = us; list.push(2) }", "store.users := current => [...current, 2]"],
      ["store := s => { s.users.pop() }", "store.users := current => current.slice(0, -1)"],
      ["store.users.reverse()", "store.users := current => [...current].reverse()"],
    ]) {
      const d = update(body).diags.find(d => d.code === "MUTATION_IN_PLACE");
      deepStrictEqual(d?.msg.includes(fix), true);
      deepStrictEqual(update(fix).diags, []);
    }
  }],
  ["a_flush_chain_stops_by_count_and_time", () => {   // C-3, the guard in compile/effect.ts
    // A browser without `scheduler.postTask`: `tasks` run in order, each followed by the flush work it queued (`micro`), on
    // a clock that each run advances by `step`. The guard's own tasks join the end of the queue.
    const world = (g: Flush) => {
      let clock = 0; const tasks: (() => void)[] = [], micro: (() => void)[] = [], errors: string[] = [];
      g.feedbackHost({ now: () => clock, boundary: f => { tasks.push(f); }, pair: (a, b) => { tasks.push(a, b); } });
      const flush = g.guardedFlush(f => micro.push(f)), caught = (f: () => void) => { try { f(); } catch (e) { errors.push((e as Error).message.slice(0, 17)); } };
      const settle = () => { while (micro.length) caught(micro.shift()!); };
      return { flush, errors, tick: (ms: number) => { clock += ms; }, post: (f: () => void) => tasks.push(f), run: () => { settle(); while (tasks.length) { caught(tasks.shift()!); settle(); } } };
    };
    // `step`: how long each run takes; a chain of `length`, each run asking for the next
    const chain = (g: Flush, step: number, length: number): [number, string] => {
      const w = world(g); let count = 0;
      const again = () => { count++; w.tick(step); if (count < length) w.flush(again); };
      w.flush(again); w.run();
      return [count, w.errors[0] ?? ""];
    };
    // `n` messages already queued, each a task whose flush runs once
    const burst = (g: Flush, step: number, n: number): [number, string] => {
      const w = world(g); let count = 0;
      for (let i = 0; i < n; i++) w.post(() => w.flush(() => { count++; w.tick(step); }));
      w.run();
      return [count, w.errors[0] ?? ""];
    };
    // a burst that ends, however long, and slow work that repeats little
    deepStrictEqual(chain(fresh[0], 0, 5000), [5000, ""]);
    deepStrictEqual(chain(fresh[1], 20, 900), [900, ""]);
    // a chain past a second of runs waits for a task each time, and ends if it ends within the next second
    deepStrictEqual(chain(fresh[2], 1, 1500), [1500, ""]);
    // messages each in a task of their own, slow, with no task able to come before them: all run, the last ones later
    deepStrictEqual(burst(fresh[3], 1, 3000), [3000, ""]);
    deepStrictEqual(burst(fresh[4], 20, 3000), [3000, ""]);
    // a chain that restarts itself in every window for a second is stopped
    deepStrictEqual(chain(fresh[5], 0.5, 9000), [4002, "REACTIVE_FEEDBACK"]);
    deepStrictEqual(chain(fresh[6], 20, 9000), [1051, "REACTIVE_FEEDBACK"]);
    deepStrictEqual(chain(fresh[7], 1, 9000), [2002, "REACTIVE_FEEDBACK"]);
  }],
  ["a_release_has_one_owner_and_runs_once", () => {   // EF-5a
    const log: string[] = [], owned: (() => void)[] = [], acquire = acquisitions(f => owned.push(f), onEffectCleanup);
    const start = (name: string) => () => { log.push("+" + name); return () => { log.push("-" + name); }; };
    const run: (() => void)[] = [];
    collecting(run, () => {
      acquire(start("a")); const b = acquire(start("b"))!; b(); b();
      acquire(start("hand"), "manual"); acquire(start("setup"), "setup");
      // what the run starts and outlives it is its own
      collecting(undefined, () => acquire(start("action")));
      deepStrictEqual([acquire(() => undefined), acquire(() => null as never)], [undefined, undefined]);
      acquire(() => { log.push("+stopped"); run.at(-1)!(); return () => { log.push("-stopped"); }; });   // ended while starting
    });
    acquire(start("after"));
    drain(run, f => f());
    deepStrictEqual(log, ["+a", "+b", "-b", "+hand", "+setup", "+action", "+stopped", "-stopped", "+after", "-a"]);
    owned.forEach(f => f()); owned.forEach(f => f());
    deepStrictEqual(log.slice(10), ["-setup"]);
    // each is undone whatever fails, and every error is reported, the run's own first
    const fails = (name: string) => () => { log.push(name); throw new Error(name); };
    let error: any; log.length = 0;
    try { drain([fails("first"), () => { log.push("second"); }, fails("third")], f => f(), [new Error("apply")]); } catch (e) { error = e; }
    deepStrictEqual([log, error.errors.map((e: Error) => e.message)], [["third", "second", "first"], ["apply", "third", "first"]]);
    try { drain([fails("alone")], f => f()); } catch (e) { error = e; }
    deepStrictEqual(error.message, "alone");
  }],
  ["cleanup_scopes", () => {
    const set = loadModules("/app.rx", files({
      "/api.d.rx": "export fn start(): cleanup () => void\nexport fn mount(): cleanup () => void instantiates",
      "/app.rx": `import { start, mount } from "./api.js"
fn factory(): VoidFunction { stop = mount()
  stop }
export default component App() {
  source open := true
  source n := 0
  <div>{if open {
    setup = mount()
    effect (n) { start(); let early = factory(); early(); early() }
    <p>{n}</p>
  }}</div>
}`,
    }));
    let live = 0, released = 0;
    const start = () => { live++; return () => { live--; released++; }; };
    const rt = new Runtime(set, new Map([["./api.js#start", start], ["./api.js#mount", start]]));
    rt.step([]);
    deepStrictEqual([live, released], [2, 1]);
    rt.handler(parseStmts("n := 1"));
    deepStrictEqual([live, released], [2, 3]);
    rt.handler(parseStmts("open := false"));
    deepStrictEqual([live, released], [0, 5]);
  }],
  ["an_index_signature_is_every_other_key", () => {   // R-d (2026-12-14): it was a field named `[key`
    deepStrictEqual(tyFields('{ getParentRoute: () => any; [key: string]: () => void; readonly [k: number]?: any; ["a-b"]: string; [Symbol.iterator](): Iterator<any> }'),
      [["getParentRoute", "() => any"], ["*", "() => void"], ["*", "any"], ["a-b", "string"]]);
    deepStrictEqual(tyFields("{ [K in Keys]-?: (x: K) => void }"), [["*", "(x: K) => void"]]);
    deepStrictEqual([tyStep("{ onX: () => number; [key: string]: () => void }", { field: "loader" }), tyStep("{ onX: () => number; [key: string]: () => void }", { field: "onX" }), tyStep("{ onX: () => number }", { field: "loader" })],
      ["() => void", "() => number", undefined]);
  }],
  ["a_renders_value_leaves_through_no_way_out", () => {   // MO-11l
    const outs = ["  <Grid t={E} />", "  <Grid t={() => E} />", "  provide ctx = E\n  <p>x</p>", "  <button onClick={() => { held := E }}>x</button>", "  <button onClick={() => { stashJs(E) }}>x</button>", "  v = true ? throw E : 1\n  <p>x</p>"];
    for (const e of wrapped("table")) {
      for (const out of outs) { const src = `export default component App() {\n  table = createTable({ columns: [{ cell: Cell }] })\n${LOCALS}${out.replaceAll("E", e)}\n}\n`; must(codesOf(src).includes("RENDERS_ESCAPES"), "accepted", src); }
      const src = `table = createTable({ columns: [{ cell: Cell }] })\no = { f: (x) => x }\nid = (x) => x\nk = "part"\nexport out = ${e}\nexport default component App() {\n  <p>x</p>\n}\n`;
      must(codesOf(src).includes("RENDERS_ESCAPES"), "accepted", src);
    }
  }],
  ["a_primitive_made_of_a_renders_value_leaves", () => {   // MO-11l: the rule refuses values, not mentions
    const prims = ["len(E)", "str(E)", "E == null", "!E", "`${E}`", "(E ? 1 : 2)", "len(E) + 1"];
    // (a call of a function the checker cannot name is refused itself, whatever is made of its result)
    for (const e of wrapped("table").slice(0, WRAPS.length).filter(e => !["o.f(", "[0](", "? keep", "concat"].some(u => e.includes(u)))) for (const p of prims) {
      const v = p.replaceAll("E", e);
      const src = `export default component App() {\n  table = createTable({ columns: [{ cell: Cell }] })\n${LOCALS}  provide ctx = ${v}\n  <Grid t={${v}} />\n  <Grid t={() => { table.next() }} />\n}\n`;
      must(!codesOf(src).includes("RENDERS_ESCAPES"), "refused", src);
    }
  }],
  ["a_read_through_what_may_be_an_instance_changes", () => {   // E-10, E-5a
    for (const e of wrapped("clock")) for (const [read, code] of [["createLabel(E.now())", "SNAPSHOT_ARGUMENT"], ["createLabel(E.size)", "SNAPSHOT_ARGUMENT"], ["peek E.now()", "SNAPSHOT_KEPT"]]) {
      const src = `export default component App() {\n  clock = createClock()\n${LOCALS}  label = ${read.replaceAll("E", e)}\n  <p>{label}</p>\n}\n`;
      must(codesOf(src).includes(code), `accepted (${code})`, src);
    }
    const src = `export default component App() {\n  clock = createClock()\n  c = clock\n${LOCALS}  a = createLabel(clock.format())\n  b = createLabel(c.format())\n  d = peek clock.format()\n  <p>{a} {b} {d}</p>\n}\n`;
    deepStrictEqual(codesOf(src), []);
  }],
  ["a_result_with_held_fields_is_never_a_value", () => {   // MO-10f
    // a field read out of it by a path (`orig.part`) is a value like any other: every other way of handing it on
    for (const e of wrapped("orig").filter(e => !["orig.part", "orig[\"part\"]", "orig[k]"].some(p => e.includes(p)))) for (const out of ["  <Grid t={E} />", "  y = [E]\n  <p>x</p>", "  <button onClick={() => { held := E }}>x</button>", "  provide ctx = E\n  <p>x</p>"]) {
      const src = `export default component App() {\n  orig = useQ()\n${LOCALS}${out.replaceAll("E", e)}\n}\n`;
      must(codesOf(src).includes("RESULT_AS_VALUE"), "accepted", src);
    }
    deepStrictEqual(codesOf("export default component App() {\n  orig = useQ()\n  q = orig\n  <p>{q.isFetching ? 1 : 2} {orig == null} {!orig}</p>\n  <Grid t={orig.isFetching} />\n}\n"), []);
  }],
  ["a_draft_no_reader_takes_is_refused", () => {   // MO-10i (2026-12-13): every `draft` a declaration writes is read, or it is refused
    const ok = [
      "export pure fn s<T>(i: T): [T, (update: (draft state: T) => T | void) => void]",
      "export pure fn s<T>(i: T): { set: (update: (draft state: T) => void) => void }",
      "export pure fn s<T>(i: T): ({ set: ((update: (draft state: T) => void)) => void })",
      "export fn edit(update: (draft s: any) => void): void",
      "export fn label(x: 'draft x: y', y: \"a draft b\"): void",
      "export fn named(mydraft: number, $draft: string): void",
      "export fn moveItem(draft list: any[], from: number): void",
      "export pure fn n(init: unknown): [state: unknown, set?: (update: <T>(draft s: T) => void) => void]",
      "export pure fn g(init: unknown): ([unknown, ((update: (<T>(draft s: T) => void)) => void)])",
      "export pure fn u(init: unknown): readonly [unknown, (update: (<T>(draft state: T) => T | void) | unknown) => void]",
      "export pure fn q(init: unknown): [unknown, (update: <T>(draft state: T, op?: '>') => T | void) => void]",
      "export type Draft = { draft: boolean }",
    ];
    for (const src of ok) parseDeclarations(src);
    const bad = [
      "export pure fn s<T>(i: T): [T, (update: (draft state: T) => void) => void] | undefined",
      "export pure fn s<T>(i: T): [T, (update: (draft state: T) => void) => void] & { x: 1 }",
      "export pure fn s<T>(i: T): ([T, (update: (draft state: T) => void) => void]) | null",
      "export fn edit(opts: { update: (draft s: any) => void }): void",
      "export fn edit(f: (g: (draft s: any) => void) => void): void",
      "export type Store<T> = [T, (update: (draft state: T) => void) => void]",
      "export interface Store<T> { set(update: (draft state: T) => void): void }",
    ];
    for (const src of bad) { let e = ""; try { parseDeclarations(src); } catch (x) { e = String((x as Error).message ?? x); } if (!e.includes("MO-10i")) throw new Error(`accepted or refused for another reason: ${src}: ${e}`); }
  }],
  ["a_draft_is_named_only_in_its_callback", () => {   // MO-10i
    const store = "  [todos, setTodos] = createStore<{ done: number }>({ done: 0 })\n";
    for (const e of wrapped("d")) {
      let src = `export default component App() {\n${store}${LOCALS}  <button onClick={() => { setTodos((d) => { later(() => { held := ${e} }) }) }}>x</button>\n}\n`;
      must(codesOf(src).includes("DRAFT_ESCAPES"), "accepted", src);
      src = `export default component App() {\n${store}${LOCALS}  <button onClick={() => { setTodos((d) => { held := ${e}; let v = ${e}; later(() => { held := v }) }) }}>x</button>\n}\n`;
      must(codesOf(src).includes("DRAFT_ESCAPES") === e.includes("(() =>"), "a read of the draft in its callback is a copy", src);
    }
  }],
  ["each_confined_value_has_a_closed_set_of_operations", () => {   // MO-10k (closed 2026-11-22); mirrors the crate's test
    const LIB2 = "export pure fn useQ(): { data: pending fails(Error) any; isFetching: boolean; refetch: () => void; inner: { more: pending any; n: number } }\nexport pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]\nexport pure fn createTable(ref options: { columns: { cell: Component }[] }): { label: string; count: () => number; rows: { id: string; cells: any[] }[]; setPage: (n: any) => void; meta: any } renders methods(setPage)\nexport pure fn createClock(): any instantiates methods(format)\nexport pure fn createLabel(width: any): any instantiates\nexport fn later(f: handler () => void): void\nexport fn stashJs(x: any): void\n";
    const run = (main: string): string[] => {
      const src = `import { useQ, createStore, createTable, createClock, createLabel, later, stashJs } from "./lib.js"\nsource held: any := null\nsource n := 0\ncomponent Cell() { <b>c</b> }\ncomponent Grid(props: { t: any; onF: (x: any) => void }) { <p>ok</p> }\n${main}`;
      return checkModules(loadModules("/app.rx", p => p === "/app.rx" ? src : p === "/lib.d.rx" ? LIB2 : undefined)).diags.map(d => d.code);
    };
    // MO-10f: what is read from a result with held fields is a field its declaration names
    for (const m of ["valueOf", "toJSON", "toString", "hasOwnProperty", "constructor", "part"]) for (const read of ["orig.M()", "orig[\"M\"]()", "orig.M", "q.M()", "orig.inner.M()", "orig.inner.M"]) {
      const src = `export default component App() {\n  orig = useQ()\n  q = orig\n  k = "valueOf"\n  <Grid t={${read.replaceAll("M", m)}} onF={(x) => {}} />\n}\n`;
      must(run(src).includes("RESULT_AS_VALUE"), "accepted", src);
    }
    let src = "export default component App() {\n  orig = useQ()\n  k = \"valueOf\"\n  <Grid t={orig[k]()} onF={(x) => {}} />\n}\n";
    must(run(src).includes("RESULT_AS_VALUE"), "accepted", src);
    deepStrictEqual(run("export default component App() {\n  orig = useQ()\n  <Grid t={orig.isFetching} onF={(x) => { orig.refetch() }} />\n  <p>{orig.inner.n}</p>\n}\n"), []);
    // MO-10i: what is called on a draft is a method of plain data, by name; a function it calls is a closure written there
    const store = "  [todos, setTodos] = createStore<{ items: { n: number }[] }>({ items: [] })\n";
    for (const body of ["d.items.forEach(keep)", "d.items.map(keep)", "d.items.sort(keep)", "d.items.each((x) => x)", "d.items.push.bind(d.items)", "d.valueOf.call(d)", "d.items[\"forEach\"](keep)", "d.items[m]((x) => x)", "d.items.forEach((row) => { later(() => { held := row }) })", "d.items.slice(0).forEach(keep)"]) {
      src = `export default component App() {\n${store}  <button onClick={() => { let keep = (x) => { held := x }; let m = "forEach"; setTodos((d) => { ${body} }) }}>x</button>\n}\n`;
      must(run(src).includes("DRAFT_ESCAPES"), "accepted", src);
    }
    deepStrictEqual(run(`export default component App() {\n${store}  <button onClick={() => { setTodos((d) => { d.items.forEach((row) => { held := row; row.n := 1 }); held := d.items.values(); held := d.items.map((row) => row).filter((row) => row.n > 0); d.items.push({ n: 1 }); d.items.sort((a, b) => a.n - b.n); held := d.items.valueOf() }) }}>x</button>\n}\n`), []);
    // MO-11l: a method keeps nothing only when the declaration names it and it is called on the value's own name
    for (const call of ["({ f: props.onF, t: table }).f(table)", "[props.onF, table][0](table)", "box.f(table)", "table.meta.f(table)", "table.rows.push(table)", "table.other(table.rows)", "alias.f(table.rows[0])"]) {
      src = `component Host(props: { onF: (x: any) => void }) {\n  table = createTable({ columns: [{ cell: Cell }] })\n  box = { f: props.onF, t: table }\n  alias = box\n  <button onClick={() => { ${call} }}>x</button>\n}\nexport default component App() {\n  <Host onF={(x) => { held := x }} />\n}\n`;
      must(run(src).includes("RENDERS_ESCAPES"), "accepted", src);
    }
    // …and a declared method on its own name, a declared scalar, a primitive made of a part are free
    deepStrictEqual(run("component Host(props: { onF: (x: any) => void }) {\n  table = createTable({ columns: [{ cell: Cell }] })\n  <button onClick={() => { table.setPage(table.rows); props.onF(table.label); props.onF(table.count()); props.onF(table.rows[0].id); props.onF(len(table.rows)) }}>x</button>\n  <Grid t={table.label} onF={(x) => {}} />\n  {for row in table.rows { <Grid t={row.id} onF={(x) => {}} /> }}\n}\nexport default component App() {\n  <Host onF={(x) => { held := x }} />\n}\n"), []);
    // …but an undeclared field of it, or a part whose type is not a primitive's, is the value's
    for (const arg of ["table.meta", "table.rows[0]", "table.rows[0].cells", "table.rows", "table.other"]) {
      src = `component Host(props: { onF: (x: any) => void }) {\n  table = createTable({ columns: [{ cell: Cell }] })\n  <Grid t={${arg}} onF={(x) => {}} />\n}\nexport default component App() {\n  <Host onF={(x) => {}} />\n}\n`;
      must(run(src).includes("RENDERS_ESCAPES"), "accepted", src);
    }
    // E-10, E-5a: a closure kept in a value reads, when it is called, what its body reads
    for (const holder of ["box.read()", "fs[0]()", "mk()()", "again.read()", "({ read: () => n }).read()", "[() => n][0]()", "pick.any()", "boxes[0].read()"]) for (const [read, code] of [["createLabel(E)", "SNAPSHOT_ARGUMENT"], ["peek E", "SNAPSHOT_KEPT"]]) {
      src = `export default component App() {\n  box = { read: () => n }\n  fs = [() => n]\n  mk = () => () => n\n  again = box\n  pick = true ? box : { any: () => 1 }\n  boxes = [box]\n  label = ${read.replaceAll("E", holder)}\n  <p onClick={() => { n := n + 1 }}>{label}</p>\n}\n`;
      must(run(src).includes(code), `accepted (${code})`, src);
    }
    // …and a slot the expression itself names is that slot: another field, a literal's own item
    deepStrictEqual(run("export default component App() {\n  clock = createClock()\n  box = { read: () => n, unit: () => \"u\" }\n  a = createLabel(box.unit())\n  b = createLabel([clock, 5][1])\n  c = createLabel({ a: clock, b: 5 }.b)\n  d = peek [() => n, () => 1][1]()\n  <p onClick={() => { n := n + 1 }}>{a} {b} {c} {d} {box.read()}</p>\n}\n"), []);
  }],
  ["a_declared_type_is_read_a_step_at_a_time", () => {   // MO-10k: `tyStep`, `tyScalar`
    const t = "{ label: string; count: () => number; rows: { id: string; cells: any[] }[]; state?: { page: number } | undefined; get: (k: string) => readonly (\"a\" | \"b\")[] }";
    const f = (k: string) => ({ field: k });
    deepStrictEqual(tyStep(t, f("label")), "string");
    deepStrictEqual(tyStep(tyStep(t, f("count"))!, "call"), "number");
    const row = tyStep(tyStep(t, f("rows"))!, "elem")!;
    deepStrictEqual([tyStep(row, f("id")), tyScalar(tyStep(row, f("cells"))!)], ["string", false]);
    deepStrictEqual(tyStep(tyStep(t, f("state"))!, f("page")), "number");
    deepStrictEqual(tyScalar(tyStep(tyStep(tyStep(t, f("get"))!, "call")!, "elem")!), true);
    deepStrictEqual(tyStep(t, f("valueOf")), undefined);
    deepStrictEqual(["any", "Row", "string | Row", "{ a: string }", "() => string", "string[]"].map(tyScalar), [false, false, false, false, false, false]);
    deepStrictEqual(["string", "number | undefined", "\"a\" | \"b\"", "boolean | null", "(string)", "1 | 2"].map(tyScalar), [true, true, true, true, true, true]);
  }],
  ["a_wire_id_is_the_declarations_own_place", () => {   // SV-5a (ruled 2026-11-22)
    let read = files({ "/w/app/package.json": `{"name":"shop"}`, "/w/app/a/package.json": `{"type":"module"}` });
    deepStrictEqual(packageRelative("/w/app/a/err.d.rx", read), "shop/a/err.d.rx");
    deepStrictEqual(packageRelative("/w/app/src/err.d.rx", read), "shop/src/err.d.rx");
    read = files({ "/w/app/package.json": `{"type":"module"}`, "/w/app/web/package.json": `{"type":"module"}`, "/w/app/server/package.json": `{"type":"module"}` });
    deepStrictEqual([packageRelative("/w/app/web/err.d.rx", read), packageRelative("/w/app/server/err.d.rx", read), packageRelative("/w/app/shared/err.d.rx", read)], ["err.d.rx", "err.d.rx", "shared/err.d.rx"]);
    read = files({ "/home/u/package.json": "{}", "/home/u/work/proj/package.json": `{"type":"module"}` });
    deepStrictEqual(packageRelative("/home/u/work/proj/err.d.rx", read), "err.d.rx");
    read = files({});
    deepStrictEqual([packageRelative("/w/x/err.d.rx", read), packageRelative("a/err.d.rx", read)], ["err.d.rx", "err.d.rx"]);
    read = files({ "/w/app/package.json": "{}" });
    deepStrictEqual(packageRelative("/w/x/err.d.rx", read), "err.d.rx");
  }],
  ["a_wire_id_holds_no_machine_path_and_no_checkout_name", () => {   // SV-5a
    for (const root of ["/private/tmp/x/my-app", "/home/ci/build-101", "/Users/a/dev/proj"]) {
      const read = files({ [`${root}/package.json`]: `{"type":"module","private":true}` });
      deepStrictEqual(packageRelative(`${root}/err.d.rx`, read), "err.d.rx");
      deepStrictEqual(packageRelative(`${root}/lib/err.d.rx`, read), "lib/err.d.rx");
    }
  }],
  ["a_wire_id_does_not_depend_on_the_entry_and_two_classes_never_share_one", () => {   // SV-5a (ruled 2026-11-22)
    const D = "export error Gone\nexport pure fn load(id: string): Promise<string> rejects(Gone)\n";
    const MAIN = "export default component App() {\n  errored fallback(e: Gone) { <p>gone</p> } {\n    loading fallback { <p>…</p> } {\n      v = await load(\"1\")\n      <p>{v}</p>\n    }\n  }\n}\n";
    const fs: Record<string, string> = {
      "/w/app/package.json": `{"type":"module"}`, "/w/app/web/package.json": `{"type":"module"}`, "/w/app/server/package.json": `{"type":"module"}`,
      "/w/app/web/err.d.rx": D, "/w/app/server/err.d.rx": D,
      "/w/app/main.rx": `import { load, Gone } from "./web/err.js"\n${MAIN}`,
      "/w/app/web/main.rx": `import { load, Gone } from "./err.js"\n${MAIN}`,
      "/w/app/server/main.rx": `import { load, Gone } from "../web/err.js"\n${MAIN}`,
      "/w/app/server/both.rx": `import { load, Gone } from "../web/err.js"\nimport { Gone as Gone2 } from "./err.js"\n${MAIN}`,
    };
    deepStrictEqual(["/w/app/main.rx", "/w/app/web/main.rx", "/w/app/server/main.rx"].map(e => loadModules(e, files(fs)).declarationIds!.get("/w/app/web/err.d.rx")), ["err.d.rx", "err.d.rx", "err.d.rx"]);
    let err: any; try { loadModules("/w/app/server/both.rx", files(fs)); } catch (e) { err = e; }
    deepStrictEqual([err?.code, /"err\.d\.rx#Gone"/.test(err?.message), /\/w\/app\/web\/err\.d\.rx/.test(err?.message), /"name"/.test(err?.message)], ["DUPLICATE_WIRE_ID", true, true, true]);
    const set = loadModules("/w/app/server/both.rx", files({ ...fs, "/w/app/web/package.json": `{"name":"web"}` }));
    deepStrictEqual([set.declarationIds!.get("/w/app/web/err.d.rx"), set.declarationIds!.get("/w/app/server/err.d.rx")], ["web/err.d.rx", "err.d.rx"]);
  }],
  ["type_arguments_with_a_brace_in_a_string", () => {   // R4 (RFC 11): the crate's type_arguments_are_parsed_completely cases
    for (const t of ["`x${\"}\"}`", "`x${'}'}`", "`x${`}`}`", "`x${\"{\"}`", "{ k: `x${\"}\"}` }", "\"}\""]) deepStrictEqual([t, looksLikeTypes(t)], [t, true]);
    for (const t of ["`x${\"}\" + 1}`", "`x${\"}\"`"]) deepStrictEqual([t, looksLikeTypes(t)], [t, false]);
  }],
  ["a_brace_in_a_string_type_argument_keeps_the_call", () => {   // R4
    for (const [src, targs] of [["x = f<`k${\"}\"}`>(1)\n", "`k${\"}\"}`"], ["x = f<\"}\">(1)\n", "\"}\""], ["x = f<{ a: `${'}'}` }>(1)\n", "{ a: `${'}'}` }"]]) {
      const json = JSON.stringify(parseProgram(src));
      if (!json.includes(`"targs":${JSON.stringify(targs)}`)) throw new Error(`${src}: ${json}`);
    }
  }],
  ["a_feature_signature_moves_with_its_origins", () => {
    const set = loadModules("/src/ui/index.rx", files({
      "/src/ui/index.rx": 'export { read, Missing as Gone, count } from "../model"',
      "/src/model.rx": 'export error Missing()\nexport fn read() => throw Missing()\nexport source count := 0',
    }));
    const text = printSignature(checkModules(set).sigs.get(set.entry)!);
    const app = loadModules("/pkg/app.rx", files({
      "/pkg/ui/index.d.rx": text,
      "/pkg/app.rx": 'import { read, Gone, count } from "./ui"\nexport default component App() { errored fallback(e: Gone) { <p /> } { <b>{read()}</b> } }',
    }));
    deepStrictEqual(checkModules(app).diags, []);
    deepStrictEqual(app.signatures?.get("/pkg/ui/index.rx")?.origins?.get("count"), ["/pkg/model.rx#count", 3]);
  }],
  ["extensionless_imports_prefer_files_and_type_alias_cycles_need_a_declaration", () => {
    const set = loadModules("main.rx", files({
      "main.rx": 'import { x } from "./f"\nimport type { T } from "./f/"',
      "f.rx": "export x = 1",
      "f/index.rx": 'export type { T } from "./loop"',
      "f/loop.rx": 'export type { T } from "./index"',
    }));
    deepStrictEqual(runtimeOrder(set), ["f.rx", "main.rx"]);
    deepStrictEqual(set.diags.map(d => d.code), Array(3).fill("NOT_EXPORTED"));
  }],
  ["a_relative_js_import_is_declared_by_its_whole_name_then_its_stem", () => {   // MO-8a
    let read = files({ "/w/old.cjs.d.rx": "", "/w/old.d.rx": "", "/w/v.d.rx": "", "/w/lib.d.rx": "" });
    deepStrictEqual(["./old.cjs", "./v.jsx", "./lib.mjs", "./lib.js", "./api"].map(f => besideDeclaration("/w/main.rx", f, read)), ["/w/old.cjs.d.rx", "/w/v.d.rx", "/w/lib.d.rx", "/w/lib.d.rx", "/w/api.d.rx"]);
    read = files({ "/w/v.jsx.d.rx": "" });
    deepStrictEqual(["./v.jsx", "./old.cjs"].map(f => besideDeclaration("/w/main.rx", f, read)), ["/w/v.jsx.d.rx", "/w/old.d.rx"]);
    read = files({ "/w/x.d.rx": "", "/w/y.tsx.d.rx": "", "/w/y.d.rx": "", "/w/z.d.rx": "" });   // TypeScript's are JavaScript's (RFC 23)
    deepStrictEqual(["./x.tsx", "./y.tsx", "./z.mts", "./z.cts"].map(f => besideDeclaration("/w/main.rx", f, read)), ["/w/x.d.rx", "/w/y.tsx.d.rx", "/w/z.d.rx", "/w/z.d.rx"]);
  }],
  ["a_folder_named_as_a_module_is_no_module", () => {   // MO-6: MODULE_NOT_FOUND, as the crate says, not a read error (EISDIR)
    const dir = mkdtempSync(join(tmpdir(), "rx-dir-"));
    try {
      mkdirSync(join(dir, "x.rx")); writeFileSync(join(dir, "main.rx"), 'import { a } from "./x.rx"\nexport default component App() {\n  <p>{a}</p>\n}\n');
      deepStrictEqual(readDisk(join(dir, "x.rx")), undefined);
      const run = (f: string) => { try { return execFileSync(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("./check.ts", import.meta.url)), f], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return String((e as { stdout?: string }).stdout); } };
      deepStrictEqual([/error MODULE_NOT_FOUND \[MO-6\]/.test(run("x.rx")), /EISDIR|parse error/.test(run("x.rx"))], [true, false]);
      deepStrictEqual([/MODULE_NOT_FOUND/.test(run("main.rx")), /EISDIR|parse error/.test(run("main.rx"))], [true, false]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["void_twin_keeps_identity_this_and_arguments", () => {   // EF-7c: the runtime's twin, the same in rt.ts, rt-web.ts, rt-server.ts
    const rt = createApp() as unknown as { voided: (f: unknown) => any };
    const seen: unknown[] = [];
    const f = function (this: unknown, ...a: unknown[]) { seen.push(this, ...a); return Promise.resolve(1); };
    const t = rt.voided(f);
    deepStrictEqual([t === rt.voided(f), t === f, createApp().voided(f) === t], [true, false, true]);   // one twin per function: register and unregister see the same one
    deepStrictEqual(rt.voided(t) === t, true);   // a host hands back the registered callback
    const self = { t };
    deepStrictEqual([self.t(1, 2), seen], [undefined, [self, 1, 2]]);
    deepStrictEqual([rt.voided(undefined), rt.voided(null), rt.voided(3)], [undefined, null, 3]);
  }],
  ["void_callbacks_discard_their_value", () => {   // EF-7b, as the crate (tests/cli.rs a_closure_for_a_declared_void_callback_discards_its_value)
    const dir = mkdtempSync(join(tmpdir(), "rx-void-"));
    try {
      mkdirSync(join(dir, "node_modules/voidhost"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/voidhost/package.json"), '{"name":"voidhost","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/voidhost/index.js"), "export const afterSettle = f => f(), keepsCleanup = f => f(), keepsPromise = f => f(), generic = (f, x) => f(x), optional = f => f?.(), named = f => f(), mapper = f => f(1);\n");
      writeFileSync(join(dir, "rx-types/voidhost.d.rx"), ["export fn afterSettle(callback: handler () => void): void", "export fn keepsCleanup(callback: handler () => VoidFunction): void", "export fn keepsPromise(callback: handler () => Promise<void>): void", "export fn generic<T>(callback: handler (x: T) => void, x: T): void", "export fn optional(callback?: (() => void) | undefined): void", "export fn named(callback: VoidFunction): void", "export fn mapper(callback: (x: number) => number): number", ""].join("\n"));
      writeFileSync(join(dir, "main.rx"), ['import { afterSettle, keepsCleanup, keepsPromise, generic, optional, named, mapper } from "voidhost"', "source m := 0", "action bump() { m := m + 1 }", "export default component App() {", "  <button onClick={() => {", "    afterSettle(() => bump())", "    keepsCleanup(() => () => bump())", "    keepsPromise(() => bump())", "    generic((x) => bump(), 1)", "    optional(() => bump())", "    named(() => bump())", "    m := mapper((x) => x + 1)", "    let later = () => bump()", "    afterSettle(later)", "    afterSettle(bump)", "    named(bump)", "    generic(later, 1)", "    keepsPromise(bump)", "    keepsPromise(later)", "  }}>{m}</button>", "}", ""].join("\n"));
      const set = loadModules(join(dir, "main.rx"), readDisk);
      const flat = [...compileModules(set).files.values()].join("\n").split(/\s+/).join(" ");
      const has = (x: string) => flat.includes(x);
      deepStrictEqual(["v$afterSettle(() => { v$bump(); })", "v$generic((v$x) => { v$bump(); }", "v$optional(() => { v$bump(); })", "v$named(() => { v$bump(); })"].filter(x => !has(x)), []);
      deepStrictEqual(["v$keepsCleanup(() => () => v$bump())", "v$keepsPromise(() => v$bump())", "v$mapper((v$x) => (v$x + 1))"].filter(x => !has(x)), []);
      // EF-7c: a function handed by name goes as its void twin where the callback answers void, as written elsewhere
      deepStrictEqual(["v$afterSettle(__rt.voided(v$later))", "v$afterSettle(__rt.voided(v$bump))", "v$named(__rt.voided(v$bump))", "v$generic(__rt.voided(v$later), 1)", "v$keepsPromise(v$bump)", "v$keepsPromise(v$later)", "let v$later = () => v$bump()"].filter(x => !has(x)), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["void_positions_follow_the_checker", () => {   // EF-7b/7c (2026-12-14), as the crate (tests/cli.rs void_callbacks_follow_the_checker_positions)
    // the lowerings read the checker's callbackPositions: an alias-typed callback, a method (direct, aliased, an .rx hook's
    // answer), an aliased receiver, a record literal's field, a setup call; a callback typed to answer a cleanup keeps it
    const dir = mkdtempSync(join(tmpdir(), "rx-void-pos-"));
    try {
      mkdirSync(join(dir, "node_modules/voidpos"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/voidpos/package.json"), '{"name":"voidpos","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/voidpos/index.js"), "export const watchAlias = (s, f) => f(s()), makeWatcher = s => ({ on: f => f(s()), onAlias: f => f(s()) }), watchOpts = o => o.onChange(o.src()), keepsCleanup = watchAlias, settle = f => f(), settleOpts = o => o.onDone();\n");
      writeFileSync(join(dir, "rx-types/voidpos.d.rx"), ["export type Listener = handler (v: number) => void", "export type Watcher = { on(cb: handler (v: number) => void): void instantiates, onAlias(cb: Listener): void instantiates }", "export fn watchAlias(src: () => number, cb: Listener): void instantiates", "export fn makeWatcher(src: () => number): Watcher instantiates", "export fn watchOpts(opts: { src: () => number, onChange: handler (v: number) => void }): void instantiates", "export fn keepsCleanup(src: () => number, cb: handler (v: number) => VoidFunction): void instantiates", "export fn settle(cb: handler () => void): void", "export fn settleOpts(opts: { onDone: handler () => void, keep: handler () => VoidFunction }): void", ""].join("\n"));
      writeFileSync(join(dir, "hooks.rx"), 'import { makeWatcher } from "voidpos"\nexport fn useWatcher(src: () => number) {\n  x = makeWatcher(src)\n  x\n}\n');
      writeFileSync(join(dir, "main.rx"), ['import { settle, watchAlias, makeWatcher, watchOpts, keepsCleanup, settleOpts } from "voidpos"', 'import { useWatcher } from "./hooks"', "source n := 0", "source hits := 0", "action bump(v: number) { hits := hits + 1 }", "action go() { hits := hits + 1 }", "export default component App() {", "  w = settle", "  a2 = watchAlias(() => n, bump)", "  m = makeWatcher(() => n)", "  a3 = m.on(bump)", "  a4 = m.onAlias(bump)", "  h = useWatcher(() => n)", "  a5 = h.on(bump)", "  a6 = watchOpts({ src: () => n, onChange: bump })", "  a7 = keepsCleanup(() => n, (v) => () => {})", "  a8 = keepsCleanup(() => n, bump)", "  <button onClick={() => {", "    w(go)", "    settleOpts({ onDone: go, keep: go })", "    settleOpts({ onDone: () => go(), keep: () => go })", "  }}>{hits}</button>", "}", ""].join("\n"));
      const set = loadModules(join(dir, "main.rx"), readDisk);
      deepStrictEqual(checkModules(set).diags.map(d => d.code), []);
      const flat = [...compileModules(set).files.values()].join("\n").split(/\s+/).join(" ");
      const has = (x: string) => flat.includes(x);
      deepStrictEqual(["v$watchAlias(__rt.untrack(() => () => v$n()), __rt.untrack(() => __rt.voided(v$bump)))", "v$m()?.on(__rt.voided(v$bump))", "v$m()?.onAlias(__rt.voided(v$bump))", "v$h()?.on(__rt.voided(v$bump))", '"onChange": __rt.voided(v$bump)', "(v$w)(__rt.voided(v$go))", '"onDone": __rt.voided(v$go), "keep": v$go', '"onDone": () => { v$go(); }, "keep": () => v$go'].filter(x => !has(x)), [], flat);
      deepStrictEqual(["v$keepsCleanup(__rt.untrack(() => () => v$n()), __rt.untrack(() => (v$v) => () => ({ })))", "v$keepsCleanup(__rt.untrack(() => () => v$n()), __rt.untrack(() => v$bump))"].filter(x => !has(x)), [], flat);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["possible_void_positions_keep_the_answer", () => {   // review P1 (2026-12-14), as the crate (tests/cli.rs, the test of this name)
    // the answer is erased only where every callee the position may be discards it (a union member, a choice of callees, an
    // intersection part may read it); a possible drop is still REJECTION_DROPPED; a handler's permission needs every member
    // and callee to call later; a definite void still discards (the control)
    const dir = mkdtempSync(join(tmpdir(), "rx-void-maybe-"));
    try {
      mkdirSync(join(dir, "node_modules/voidmaybe"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/voidmaybe/package.json"), '{"name":"voidmaybe","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/voidmaybe/index.js"), "export const pick = s => s.cb(), read = f => f(), drop = f => { f() }, both = f => f(), settle = f => f(), later = f => f(), now = f => f(), mixed = s => s.cb(), load = async () => 1;\n");
      writeFileSync(join(dir, "rx-types/voidmaybe.d.rx"), ['export fn pick(spec: { kind: "discard", cb: () => void } | { kind: "read", cb: () => number }): number', "export fn read(cb: () => number): number", "export fn drop(cb: () => void): void", "export fn both(cb: (() => void) & (() => number)): number", "export fn settle(cb: () => void): void", "export fn later(cb: handler () => void): void instantiates", "export fn now(cb: () => void): void instantiates", 'export fn mixed(spec: { kind: "a", cb: handler () => void } | { kind: "b", cb: () => void }): void instantiates', "export fn load(): Promise<number>", ""].join("\n"));
      writeFileSync(join(dir, "main.rx"), ['import { pick, read, drop, both, settle } from "voidmaybe"', "source choose := true", "source got := 0", "export default component App() {", "  <button onClick={() => {", "    let selected = choose ? read : drop", '    got := pick({ kind: "read", cb: () => 41 })', "    selected(() => 42)", "    got := both(() => 43)", "    settle(() => 44)", "  }}>{got}</button>", "}", ""].join("\n"));
      writeFileSync(join(dir, "mixed.rx"), ['import { later, now, mixed } from "voidmaybe"', "source choose := true", "source got := 0", "export default component App() {", "  f = choose ? later : now", "  a1 = f(() => { got := 1 })", '  a2 = mixed({ kind: "b", cb: () => { got := 2 } })', "  a3 = later(() => { got := 3 })", "  <p>{got}</p>", "}", ""].join("\n"));
      ["selected(go)", 'pick({ kind: "read", cb: go })', "both(go)"].forEach((call, i) => writeFileSync(join(dir, `rej${i}.rx`), ['import { pick, read, drop, both, load } from "voidmaybe"', "source choose := true", "export default component App() {", "  action go() rejects(Error) { await load() }", "  <button onClick={() => {", "    let selected = choose ? read : drop", `    ${call}`, "  }}>x</button>", "}", ""].join("\n")));
      const set = loadModules(join(dir, "main.rx"), readDisk);
      deepStrictEqual(checkModules(set).diags.map(d => d.code), []);
      const flat = [...compileModules(set).files.values()].join("\n").split(/\s+/).join(" ");
      deepStrictEqual(['"cb": () => 41 }', "v$selected(() => 42)", "v$both(() => 43)", "v$settle(() => { 44; })"].filter(x => !flat.includes(x)), [], flat);
      const codes = (f: string) => checkModules(loadModules(join(dir, f), readDisk)).diags.map(d => `${d.code}:${d.line}`);
      const m = codes("mixed.rx");
      deepStrictEqual([m.includes("REACTIVE_WRITE_IN_OWNED_SCOPE:6"), m.includes("REACTIVE_WRITE_IN_OWNED_SCOPE:7"), m.some(c => c.endsWith(":8"))], [true, true, false], m.join(" "));
      for (let i = 0; i < 3; i++) deepStrictEqual(codes(`rej${i}.rx`), ["REJECTION_DROPPED:7"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["wildcard_void_beside_named_reader", () => {   // 2026-12-14, as the crate (tests/cli.rs, the test of this name)
    // a callee's "*" covers a field another callee it may be names: compared at the field given, not at the spelling — the
    // reader's answer is kept and the closure is no handler's (writes there are refused); within one object a named field
    // still overrides "*" (S-module-70 routeMix)
    const dir = mkdtempSync(join(tmpdir(), "rx-void-star-"));
    try {
      mkdirSync(join(dir, "node_modules/voidstar"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/voidstar/package.json"), '{"name":"voidstar","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/voidstar/index.js"), "export const setter = s => { s.loader(); return 0 }, reader = s => s.loader(), later = s => s.loader(), now = s => s.loader();\n");
      writeFileSync(join(dir, "rx-types/voidstar.d.rx"), ["export type Listener = handler () => void", "export fn setter(spec: { [k: string]: () => void }): number", "export fn reader(spec: { loader: () => number }): number", "export fn later(spec: { [k: string]: Listener }): void instantiates", "export fn now(spec: { loader: () => number }): void instantiates", ""].join("\n"));
      writeFileSync(join(dir, "main.rx"), ['import { setter, reader } from "voidstar"', "source choose := true", "source got := 0", "export default component App() {", "  <button onClick={() => {", "    let f = choose ? setter : reader", "    got := f({ loader: () => 41 })", "    got := setter({ other: () => 42 })", "  }}>{got}</button>", "}", ""].join("\n"));
      writeFileSync(join(dir, "mixed.rx"), ['import { later, now } from "voidstar"', "source choose := true", "source got := 0", "export default component App() {", "  g = choose ? later : now", "  a1 = g({ loader: () => { got := 1 } })", "  a2 = later({ loader: () => { got := 2 } })", "  <p>{got}</p>", "}", ""].join("\n"));
      const set = loadModules(join(dir, "main.rx"), readDisk);
      deepStrictEqual(checkModules(set).diags.map(d => d.code), []);
      const flat = [...compileModules(set).files.values()].join("\n").split(/\s+/).join(" ");
      deepStrictEqual(['"loader": () => 41', "() => { 42; }"].filter(x => !flat.includes(x)), [], flat);
      const m = checkModules(loadModules(join(dir, "mixed.rx"), readDisk)).diags.map(d => `${d.code}:${d.line}`);
      deepStrictEqual([m.includes("REACTIVE_WRITE_IN_OWNED_SCOPE:6"), m.some(c => c.endsWith(":7"))], [true, false], m.join(" "));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["indexed_and_handler_answers_are_kept", () => {   // review P1 (2026-12-14), as the crate (tests/cli.rs, the test of this name)
    const dir = mkdtempSync(join(tmpdir(), "rx-void-index-"));
    try {
      mkdirSync(join(dir, "node_modules/voidindex"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/voidindex/package.json"), '{"name":"voidindex","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/voidindex/index.js"), "export const each = a => { a.forEach(f => f()); return 0 }, tup = a => a[0](), pick = s => s.cb(), drop = f => { f() };\n");
      writeFileSync(join(dir, "rx-types/voidindex.d.rx"), ["export type Later = handler () => number", "export fn each(cbs: Array<() => void>): number", "export fn tup(cbs: [() => number]): number", 'export fn pick(spec: { kind: "d", cb: () => void } | { kind: "r", cb: Later }): number', "export fn drop(cb: () => void): void", ""].join("\n"));
      writeFileSync(join(dir, "main.rx"), ['import { each, tup, pick, drop } from "voidindex"', "source choose := true", "source got := 0", "export default component App() {", "  <button onClick={() => {", "    let f = choose ? each : tup", "    got := f([() => 43])", '    got := pick({ kind: "r", cb: () => 45 })', "    got := each([() => 46])", "    drop(() => 47)", "  }}>{got}</button>", "}", ""].join("\n"));
      const set = loadModules(join(dir, "main.rx"), readDisk);
      deepStrictEqual(checkModules(set).diags.map(d => d.code), []);
      const flat = [...compileModules(set).files.values()].join("\n").split(/\s+/).join(" ");
      deepStrictEqual(["[() => 43]", '"cb": () => 45', "() => { 46; }", "() => { 47; }"].filter(x => !flat.includes(x)), [], flat);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["computed_keys_are_emitted_as_computed_properties", () => {   // 02 E-13, RG-6d, as the crate (tests/cli.rs, the test of this name)
    const dir = mkdtempSync(join(tmpdir(), "rx-keys-"));
    try {
      mkdirSync(join(dir, "node_modules/brandlib"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/brandlib/package.json"), '{"name":"brandlib","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/brandlib/index.js"), "export const INTERNAL = Symbol(), keys = { TAG: Symbol() }, createStore = n => ({ count: n }), countOf = s => s.count;\n");
      writeFileSync(join(dir, "rx-types/brandlib.d.rx"), "export const INTERNAL: unique symbol\nexport const keys: { readonly TAG: unique symbol }\nexport pure fn createStore(initial: number): { count: number } instantiates\nexport pure fn countOf(store: { count: number }): number\n");
      writeFileSync(join(dir, "main.rx"), ['import { INTERNAL, keys, createStore, countOf } from "brandlib"', "fn createCounter(initial: number) {", "  store = createStore(initial)", "  count = countOf(store)", "  { [INTERNAL]: store, count }", "}", "export default component App() {", "  c = createCounter(1)", '  t = { [keys.TAG]: c.count, label: "x" }', "  <p>{c.count} {t.label}</p>", "}", ""].join("\n"));
      const set = loadModules(join(dir, "main.rx"), readDisk);
      const flat = [...compileModules(set).files.values()].join("\n").split(/\s+/).join(" ");
      deepStrictEqual(['__rt.lazy({ [v$INTERNAL]: v$store, "count": v$count }, [v$INTERNAL, "count"], [v$INTERNAL, "count"])', "[v$keys?.TAG]:"].filter(x => !flat.includes(x)), [], flat);
      // the runtime's lazy record takes a symbol key as any other: one live getter, an own key
      const rt = createApp() as unknown as { lazy: (r: unknown, keys: PropertyKey[], refs: PropertyKey[]) => () => Record<PropertyKey, unknown> };
      const K = Symbol("k"); let n = 1;
      const o = rt.lazy({ [K]: () => n, label: () => "x" }, [K, "label"], [K, "label"])();
      const first = o[K]; n = 2;
      deepStrictEqual([first, o[K], Reflect.ownKeys(o).includes(K), o.label], [1, 2, true, "x"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["every_declared_error_class_is_registered_named_or_not", () => {   // 10 SV-5a, as the crate (tests/cli.rs, the test of this name)
    const dir = mkdtempSync(join(tmpdir(), "rx-errs-"));
    try {
      mkdirSync(join(dir, "node_modules/peoplelib"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/peoplelib/package.json"), '{"name":"peoplelib","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/peoplelib/index.js"), "export class NotFound extends Error {}\nexport const fetchPerson = async id => id;\n");
      writeFileSync(join(dir, "rx-types/peoplelib.d.rx"), "export error NotFound(id: string)\nexport error Gone\nexport pure fn fetchPerson(id: string): Promise<string> rejects(NotFound)\n");
      // a program that names no class: each is registered through the module's namespace, with its declared fields
      writeFileSync(join(dir, "main.rx"), ['import { fetchPerson } from "peoplelib"', "export default component App() {", '  p = await fetchPerson("9")', "  {errored fallback(e) { <p>{e.message}</p> } { <p>{p}</p> }}", "}", ""].join("\n"));
      const flat = [...compileModules(loadModules(join(dir, "main.rx"), readDisk)).files.values()].join("\n").split(/\s+/).join(" ");
      deepStrictEqual(['import * as w$$errors$peoplelib from "peoplelib";', '__rt.jsClass(w$$errors$peoplelib.NotFound, "peoplelib#NotFound", ["id"]);', '__rt.jsClass(w$$errors$peoplelib.Gone, "peoplelib#Gone");'].filter(x => !flat.includes(x)), [], flat);
      // a program that names one: that one as before, the other through the namespace
      writeFileSync(join(dir, "main.rx"), ['import { fetchPerson, NotFound } from "peoplelib"', "export default component App() {", '  p = await fetchPerson("9")', "  {errored fallback(e: NotFound) { <p>{e.message}</p> } { <p>{p}</p> }}", "}", ""].join("\n"));
      const named = [...compileModules(loadModules(join(dir, "main.rx"), readDisk)).files.values()].join("\n").split(/\s+/).join(" ");
      deepStrictEqual(['__rt.jsClass(w$NotFound, "peoplelib#NotFound", ["id"])', '__rt.jsClass(w$$errors$peoplelib.Gone, "peoplelib#Gone");'].filter(x => !named.includes(x)), [], named);
      deepStrictEqual(named.includes("w$$errors$peoplelib.NotFound"), false, named);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["factories_read_ref_arguments_and_path_fields_live", () => {   // 02 E-9b, 03 RG-6d, as the crate (tests/cli.rs, the test of this name)
    const dir = mkdtempSync(join(tmpdir(), "rx-refarg-"));
    try {
      mkdirSync(join(dir, "node_modules/storelib"), { recursive: true }); mkdirSync(join(dir, "rx-types"));
      writeFileSync(join(dir, "node_modules/storelib/package.json"), '{"name":"storelib","type":"module","exports":{".":"./index.js"}}');
      writeFileSync(join(dir, "node_modules/storelib/index.js"), "export const createStore = n => ({ items: { value: [] } });\n");
      writeFileSync(join(dir, "rx-types/storelib.d.rx"), "export pure fn createStore(initial: number): { items: { value: string[] } } instantiates\n");
      writeFileSync(join(dir, "main.rx"), ['import { createStore } from "storelib"', "fn list(ref config: { size: number }) {", "  store = createStore(peek(config.size))", "  { items: store.items.value, size: config.size, count: store.items.value.length + 1 }", "}", "fn sized(ref config: { size: number }): number => config.size", "export default component App() {", "  l = list({ size: 2 })", "  s = sized({ size: 3 })", "  <p>{l.count} {s}</p>", "}", ""].join("\n"));
      const set = loadModules(join(dir, "main.rx"), readDisk);
      const flat = [...compileModules(set).files.values()].join("\n").split(/\s+/).join(" ");
      deepStrictEqual(["function v$list(v$config) { v$config = __rt.refArg(v$config);", "function v$sized(v$config) { v$config = __rt.refArg(v$config);", '"items": () => v$store()?.items?.value', '"size": () => v$config()?.size', '"count": __rt.memo(null, () =>'].filter(x => !flat.includes(x)), [], flat);
      // the runtime keeps a getter and reads anything else (or nothing) as a constant
      const rt = createApp() as unknown as { refArg: (p: unknown) => () => unknown };
      const get = () => 4;
      deepStrictEqual([rt.refArg(get) === get, rt.refArg(5)(), rt.refArg(undefined)()], [true, 5, undefined]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }],
  ["copy_provenance_stays_one_entry_per_origin", () => {   // W-1a (2026-12-15, third review), as the crate (value.rs, the test of this name)
    const shared: [string, boolean] = ["roles", true];
    const has = (v: Value, o: [string, boolean]) => (v.origins ?? []).some(([w, m]) => w === o[0] && m === o[1]);
    let a: Value = copied({ origins: [shared] });
    for (let i = 1; i <= 64; i++) {
      a = joinValue(setField(copied(a), `k${i}`, {}), a);
      deepStrictEqual(a.restOrigins?.length, 1, `depth ${i}`);
    }
    deepStrictEqual(a.restOrigins![0][2], []);
    deepStrictEqual([has(select(a, "name"), shared), has(select(a, "k5"), shared)], [true, true]);
    const both = (x: Value, v: Value) => setField(copied(x), "k", v);
    const c = joinValue(both(a, {}), both(a, { awaits: true }));
    deepStrictEqual([c.restOrigins?.length, has(select(c, "k"), shared), has(select(c, "name"), shared)], [1, false, true]);
    const d = joinValue(both(a, {}), copied({ origins: [["cfg", false]] }));
    deepStrictEqual([d.restOrigins?.length, has(select(d, "k"), shared), has(select(d, "k"), ["cfg", false])], [2, false, true]);
  }],
  ["copy_steps_and_shares_survive_substitution", () => {   // (2026-12-15, item 3), as the crate (value.rs, the test of this name)
    const roles: Value = { origins: [["roles", true]] };
    const has = (v: Value, w: string, m: boolean) => (v.origins ?? []).some(([a, b]) => a === w && b === m);
    const param = (): Value => ({ args: [[0, 0, []]] });
    const call = (body: Value, arg: Value) => invoke({ result: body }, [arg], "return").answer;
    const copy = call(copied(param()), roles);
    deepStrictEqual([!!copy.origins?.length, has(select(copy, "0"), "roles", true)], [false, true]);
    deepStrictEqual(has(call(param(), roles), "roles", true), true);
    const answer = call(overwrite(copied(param()), "k"), { fields: [["k", roles], ["j", roles]] });
    deepStrictEqual([!!select(answer, "k").origins?.length, has(select(answer, "j"), "roles", true)], [false, true]);
    const read = JSON.parse(JSON.stringify(publicValue(copied(param()))));
    deepStrictEqual(!!call(read, roles).origins?.length, false);
    const gives: Value = { origins: [["roles", true]], fields: [["cfg", { restOrigins: [["src", false, ["x"]]], fields: [["list", { origins: [["cfg", true]] }]] }]] };
    const printed = JSON.stringify(publicValue(sharedValue(gives)));
    deepStrictEqual([printed.includes('"origins"'), printed.includes('"shares"')], [false, true]);
    const back = localized(JSON.parse(printed), m => m ? "module" : "state");
    deepStrictEqual(back.origins, [["module", true]]);
    deepStrictEqual([has(select(select(back, "cfg"), "y"), "state", false), has(select(select(back, "cfg"), "x"), "state", false), has(select(select(back, "cfg"), "list"), "module", true)], [true, false, true]);
    const list: Value = { fields: [["0", roles]] };
    deepStrictEqual([
      !!collectionResult("at", list, [{}], [-1], 2)!.origins?.length, has(collectionResult("at", list, [{}], [-2], 2)!, "roles", true),
      !!select(collectionResult("slice", list, [{}], [1], 2)!, "0").origins?.length, has(select(collectionResult("slice", list, [{}], [0], 2)!, "0"), "roles", true),
    ], [false, true, false, true]);
  }],
  // SC-2d (2026-12-16): what a run keeps is plain data as it was; what has behaviour of its own stays what it is
  ["kept_values_are_copied_data_and_live_behaviour", () => {
    const [store, set] = createRoot(() => createStore<any>({ rows: [{ id: 1, name: "one", at: { x: 1 } }, { id: 2, name: "two", at: { x: 2 } }], form: { draft: { title: "a" }, submit() { return this.draft.title; } } }));
    const keep = (v: unknown): any => untrack(() => keeper(snapshot as never)(v));
    class Handle { n = 1; } const handle = new Handle(), map = new Map([["k", 1]]), when = new Date(0), f = () => 1;
    for (const v of [null, undefined, 1, "x", f, handle, map, when]) deepStrictEqual(keep(v) === v, true);
    const answer = { list: [{ id: 1 }], map }; deepStrictEqual(keep(answer) === answer, true);      // plain, with no store in it: nothing is copied
    const getter = { get now() { return store.rows.length; } }; deepStrictEqual(keep(getter) === getter, true);
    const row = keep(store.rows[0]), all = keep(store.rows), mixed = keep({ row: store.rows[1], list: store.rows.filter((r: any) => r.id > 1), handle, f }), record = keep({ row: store.rows[1], list: store.rows.filter((r: any) => r.id > 1), handle });
    const whole = keep(store); deepStrictEqual(whole.form === untrack(() => store.form), true);      // the object with a method stays the store's
    const cycle: any = { row: store.rows[0] }; cycle.self = cycle; const turned = keep(cycle); deepStrictEqual(turned.self === turned, true);
    set((d: any) => { d.rows[0].name = "ONE"; d.rows[1].at.x = 9; d.rows.push({ id: 3, name: "three", at: { x: 3 } }); d.form.draft.title = "b"; }); flush();
    deepStrictEqual([row, all.length, all[1].at.x, record.row.at.x, record.list[0].at.x, record.handle === handle, whole.rows.length, turned.row.name], [{ id: 1, name: "one", at: { x: 1 } }, 2, 2, 2, 2, true, 2, "one"]);
    deepStrictEqual([untrack(() => mixed.row.at.x), untrack(() => whole.form.submit())], [9, "b"]);   // a record that holds a function is not plain data: it is handed on as it was written
    deepStrictEqual(keep(store.rows[0]).name, "ONE");
  }],
  // 2026-12-21: what the reading of a run holds is bounded, and says no less for it (the crate's tests in infer.rs and taken.rs)
  ["a_path_written_is_held_once", () => {
    for (const body of ["n := 1\nif (c) { f(1) }\nif (c) { f(2) }\nif (c) { f(3) }\nf(4)", "for (const a of rows) { for (const b of rows) { n := v => v + 1\nf(b) } }", "for (const a of rows) { await f(a)\nn := v => v + 1\nf(a) }"]) {
      const { deep, facts } = readRun(body, [100, 100]);
      deepStrictEqual([body, deep, facts.calls.length > 0 && facts.calls.length <= 12, facts.calls.every(c => [...c.before?.values() ?? []].flat(1).length <= 1)], [body, false, true, true]);
    }
  }],
  ["past_a_limit_a_run_is_refused", () => {
    const body = "for (const a of rows) { for (const b of rows) { f(b) } }", inside = "let v = rows.map(a => rows.map(b => b))\nif (c) { n := 1 }";
    deepStrictEqual([[100, 100], [3, 100], [100, 1]].map(most => readRun(body, most as [number, number]).deep), [false, true, true]);
    deepStrictEqual([100, 1].map(n => readRun(inside, [n, 100]).deep), [false, true]);
    // and in the last statement, where no block follows
    deepStrictEqual([100, 1].map(n => readRun(inside.split("\n")[0], [n, 100]).deep), [false, true]);
    deepStrictEqual([100, 0].map(n => readRun("for (const a of rows) { f(a) }", [100, n]).deep), [false, true]);
  }],
  ["what_fails_after_a_try_is_told_from_what_it_let_by", () => {
    const stale = (last: string, leave: string, after: string) => readRun(`const old = n; await wait(); let u = 0; let v = 0; try { try { u = old; ${leave}note(1); u = 0; v = ${last} } ${after}; note(2) } catch (e) { n := v + 1 }`, [1000, 1000]).found.some(f => f.code === "STALE_WRITE_BACK");
    for (const after of ["finally { k := 1 }", "catch (e: Lost) { k := 1 }", "catch (e: Lost) { k := 1 } finally { k := 2 }"])
      for (const leave of ["", "if (c) { return }; "]) deepStrictEqual([leave, after, stale("old", leave, after), stale("0", leave, after)], [leave, after, true, false]);
  }],
  ["what_a_local_holds_is_bounded_and_says_no_less", () => {
    const all = ["a", "b", "aa", "ab", "ba", "bb", "aaa", "aab", "bba"].map(readAt), cut = [...all], other: Read = { ...readAt("xyz"), epoch: 1 }, two = [...all, other], flat = [..."abcdefg"].map(readAt);
    widen(cut, 4); widen(two, 4); widen(flat, 4);
    deepStrictEqual([cut.length <= 4, all.every(r => cut.some(c => covers(c, r))), cut.every(r => r.path.length > 0), cut.some(c => covers(c, readAt("c"))), two.includes(other), flat.length], [true, true, true, false, true, 7]);
    deepStrictEqual(add(cut, all.map(r => part(r, ["a", "b"], true))), false);   // a loop that goes on naming longer paths ends
  }],
  ["what_a_closure_takes_is_bounded_and_says_no_less", () => {
    const all: Take[] = ["a", "b", "aa", "ab", "ba", "bb", "aa"].map(to => ({ read: readAt("n"), to: [...to] })), cut = once(all, 4);
    deepStrictEqual([once(all, 9).length, cut.length <= 4, all.every(t => cut.some(c => c.to.every((k, i) => k === t.to[i]) && covers(c.read, t.read)))], [6, true, true]);
  }],
  ["late_reads_follow_the_first_wait", () => {   // LATE_PATHS: the crate's, in src/kept.rs   // SC-2e, as the crate (src/kept.rs, the test of this name)
    const late = (body: string, waited: boolean) => { const d = parseProgram(`export default component App() {\n  action a(row) {\n${body}\n  }\n  <p />\n}\n`).decls.flatMap((x: any) => x.k === "component" ? x.decls : [x]).find((x: any) => x.k === "action") as any; return kept(d.body, d.params, () => false, waited).late.map(l => show(l.e)).join("; "); };
    deepStrictEqual([
      late("let n = row.name\nawait f(row)\nout := n", false), late("out := row.name", false), late("out := row.name", true),
      late("let say = () => row.x\nawait f()\nsay()", false), late("if (c) { await f() }\nout := row.name", false),
      late("try { await f() } catch (e) { out := e }", false), late("out := v => v + row.name\nawait f()", false),
      // 2026-12-17: only a path that goes on reaches what follows
      ...LATE_PATHS.map(b => late(b, false)),
    ], ["n", "", "row.name", "say(…); row.x", "row.name", "e", "", "", "g(…)", "row.name; row.id", "row.name", "row.name", "", "row.name", "row.name"]);
  }],
  ["only_values_read_later_are_kept", () => {
    const kept1 = (body: string, params = "row") => { const d = parseProgram(`export default component App() {\n  action a(${params}) {\n${body}\n  }\n  <p />\n}\n`).decls.flatMap((x: any) => x.k === "component" ? x.decls : [x]).find((x: any) => x.k === "action") as any; const k = kept(d.body, d.params, n => n === "every"); return [...k.params, ...[...k.sites].map((s: any) => s.name), ...[...k.fns.values()].flatMap(ps => [...ps])].sort().join(); };
    deepStrictEqual([
      kept1("let n = row.name\nawait f(row)\nout := n"), kept1("await f(row)\nout := row.name"), kept1("await f(row)\nlet r = row\nout := r.name"),
      kept1("let r = rows[0]\nout := r.name\nawait f(r)"), kept1("let r = rows.map(x => x.id + row.id)\nawait f(r)"), kept1("onFlush(() => { out := row.name })"),
      kept1("if (c) { await f() }\nout := row.name"), kept1("for (const x of rows) { await f(x.id) }"), kept1("for (const x of rows) { out := x.name }"),
      kept1("try { await f() } catch (row) { out := row.name }"), kept1("try { await f() } catch (e) { out := row.name }"), kept1("out := v => v + row.name\nawait f()"),
      kept1("await f()\nout := v => v + row.name"), kept1("let say = () => row.name\nsay()"), kept1("action { await f(row.id) }\nout := row.name"),
      // a callback run now: its own `await`, a closure or an inline action in it
      kept1("ids.forEach(i => { await f(i)\nout := row.name })"), kept1("ids.forEach(i => { await f(row.id)\nout := i })"), kept1("ids.forEach(i => { action { await f(i)\nout := row.name } })"),
      kept1("let fs = ids.map(i => () => row.name)\nfs[0]()"), kept1("let fs = ids.map(i => { return () => row.name })\nfs[0]()"), kept1("let fs = rows.map(r => () => r.name)\nfs[0]()"),
      kept1("let ns = ids.map(i => ids.filter(j => j != row.id).length)"), kept1("let ns = ids.map(row => () => i.name)"), kept1("out := v => v.map(x => () => row.name)"), kept1("out := v => v.map(x => x + row.name)\nawait f()"),
      kept1("let n = (() => { return row.name })()"), kept1("let g = (() => () => row.name)()"), kept1("Promise.all(ids.map(i => { let r = await f(i)\nout := row.name }))"),
      // the prelude's, unless the module declares the name (here, `every`)
      kept1("await f()\nout := v => filter(v, x => x != row.id)"), kept1("out := v => filter(v, x => x != row.id)\nawait f()"), kept1("out := v => every(v, x => x != row.id)\nawait f()"), kept1("let filter = held\nout := v => filter(v, x => x != row.id)"),
      kept1("ids.forEach(i => { let n = row.name\nlet m = rows[i]\nawait f(n)\nout := m.name })"),
    ], ["n", "row", "row", "", "", "row", "row", "x", "", "", "row", "", "row", "row", "",
      "row", "", "row", "row", "row", "r", "", "", "row", "", "", "row", "row", "row", "", "row", "row", "m"]);
  }],
];
