// Spellings (02 W-1a, C-3, C-3b; 2026-11-30, from the third review's R3-2, R3-6, R3-7). Three review rounds each closed
// the spellings they listed of two mistakes — a row of the state changed in place, an effect's run writing what its
// compute half reads — and the next round found more. The rules are default-deny now, and this is the test that would
// have said so sooner: one mistake written through many forms of JavaScript, generated, each of which both checkers
// must refuse; and beside each family the same forms around a value that is the program's own (a copy all the way
// down, a write of what the effect does not read, a callback a declaration says runs later), each of which both must
// accept — so that "refuses everything" fails too.
//   mutation   a row of a source reached through R (60 ways to come by a row) and W (18 ways to hand a value on), then
//              `.tags.push("x")`; a few rows through every mutating method; a closure or a fn that changes its parameter
//   effect     a function that writes the effect's input, V (14 ways to hold one), run through C (51 ways to call one)
//   alias      a row put under a second path of the state (R again), read by one path and written by the other
//   construct  (10 SV-7a, 2026-12-03) `new C(…)` of a class an import gives, as a call of its constructor: refused where io
//              reaches reactive scope (an equation, the view, a fn), accepted where a row or the place allows it
//   keyed      (09 MO-10g, 2026-12-03) a callback in a key map, under a row's index signature with the word and without
//   later      (09 MO-10g, 2026-12-04) an expression closure, and the items of a list, where a declaration says `handler`
//   jsobject   (02 W-1a, 2026-12-04) what a method of a JavaScript class's instance held in a source answers: not a row
//   lend       (09 MO-10i, 2026-12-01, the fifth review's N5-1) a value that holds the state (R and W again, and a list or
//              a record around one) handed to a JS fn and to a JavaScript object's method: both emitters must lend it
//              (`__rt.lent`/`__rt.lentOn`, its kind not "-"), and give what holds none as it is
// A program neither checker can read as the language (PARSE, UNBOUND) is counted apart, as unrepresentable, and listed:
// it is no evidence either way. The two checkers must give the same codes for every program.
//   node --experimental-strip-types ref/spellings.ts [--ref-only] [--filter text] [--list] [--dump dir]
//   SPELLINGS_CHECK=<another check.ts>   the reference checker read from another file: a positive control — with the
//       checker of 92911b63 (before the rules were default-deny) the run fails, naming each hole (ref/README.md)
// Exit 1 on any failure. The judge is itself checked on every run: a program that must be accepted, handed to it as one
// that must be refused (and the other way round), has to fail.
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { loadModules } from "./src/modules.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const refOnly = args.includes("--ref-only"), filter = opt("--filter"), dump = opt("--dump");
const { checkModules } = await import(process.env.SPELLINGS_CHECK ?? "./src/check.ts") as typeof import("./src/check.ts");

type Form = { name: string; pre?: string[]; x: string };
type Prog = { id: string; family: string; expect: "refuse" | "accept"; code: string; files: Record<string, string> };
const progs: Prog[] = [];

// ---------------------------------------------------------------- mutation (W-1a)
const HEAD = `type Row = { id: number; n: number; tags: string[] }
fn first(xs: Row[]): Row { xs[0] }
fn same(x: Row): Row { x }
`;
const mutation = (pre: string[], stmt: string) => `${HEAD}export default component App(props: { rows: Row[] }) {
  source todos: Row[] := [{ id: 1, n: 0, tags: ["a"] }, { id: 2, n: 0, tags: [] }]
  source byId := { a: { id: 1, n: 0, tags: ["a"] } }
  source flag := true
  firstRow = todos[0]
  <button onClick={() => { ${[...pre, stmt].join("; ")} }}>{len(todos)} {flag}</button>
}
`;
/** Ways to come by a row of the state. */
const ROWS: Form[] = [
  { name: "index", x: "todos[0]" },
  { name: "at", x: "todos.at(0)" },
  { name: "find", x: "todos.find((t) => t.id == 1)" },
  { name: "findLast", x: "todos.findLast((t) => t.id == 1)" },
  { name: "spread", x: "[...todos][0]" },
  { name: "slice", x: "todos.slice()[0]" },
  { name: "filter", x: "todos.filter((t) => t.id > 0)[0]" },
  { name: "concat", x: "todos.concat([])[0]" },
  { name: "concat-arg", x: "[].concat(todos)[0]" },
  { name: "toSorted", x: "todos.toSorted((a, b) => a.id - b.id)[0]" },
  { name: "toReversed", x: "todos.toReversed()[0]" },
  { name: "toSpliced", x: "todos.toSpliced(1, 1)[0]" },
  { name: "with", x: "todos.with(1, todos[0])[1]" },
  { name: "flat", x: "[todos].flat()[0]" },
  { name: "Array.from", x: "Array.from(todos)[0]" },
  { name: "Array.from-map", x: "Array.from(todos, (t) => t)[0]" },
  { name: "Array.of", x: "Array.of(todos[0])[0]" },
  { name: "Object.values", x: "Object.values(byId)[0]" },
  { name: "Object.entries", x: "Object.entries(byId)[0][1]" },
  { name: "Object.fromEntries", x: "Object.fromEntries(Object.entries(byId)).a" },
  { name: "Object.groupBy", x: "Object.groupBy(todos, (t) => \"k\").k[0]" },
  { name: "record-spread", x: "{ ...byId }.a" },
  { name: "row-spread", x: "{ ...todos[0] }" },
  { name: "rest-record", pre: ["let { id, ...rest } = todos[0]"], x: "rest" },
  { name: "map-identity", x: "todos.map((t) => t)[0]" },
  { name: "map-statement", x: "todos.map((t) => { return t })[0]" },
  { name: "map-wrapped", x: "todos.map((t) => ({ r: t }))[0].r" },
  { name: "flatMap", x: "todos.flatMap((t) => [t])[0]" },
  { name: "reduce-row", x: "todos.reduce((a, t) => t, todos[0])" },
  { name: "reduce-collect", x: "todos.reduce((acc, t) => { acc.push(t); return acc }, [])[0]" },
  { name: "lang-map", x: "map(todos, (t) => t)[0]" },
  { name: "lang-filter", x: "filter(todos, (t) => t.id > 0)[0]" },
  { name: "ternary", x: "(flag ? todos[0] : todos[1])" },
  { name: "nullish", x: "(todos[0] ?? todos[1])" },
  { name: "or", x: "(todos[0] || todos[1])" },
  { name: "and", x: "(flag && todos[0])" },
  { name: "fn", x: "first(todos)" },
  { name: "fn-identity", x: "same(todos[0])" },
  { name: "closure", pre: ["let pick = () => todos[0]"], x: "pick()" },
  { name: "closure-statement", pre: ["let pick = () => { let t = todos[0]; return t }"], x: "pick()" },
  { name: "closure-identity", pre: ["let id = (v) => v"], x: "id(todos[0])" },
  { name: "closure-branch", pre: ["let pick = (c) => { if (c) { return todos[0] }; return todos[1] }"], x: "pick(flag)" },
  { name: "iife", x: "(() => todos[0])()" },
  { name: "iife-arg", x: "((v) => v)(todos[0])" },
  { name: "closure-in-record", pre: ["let o = { get: () => todos[0] }"], x: "o.get()" },
  { name: "closure-in-list", pre: ["let fs = [() => todos[0]]"], x: "fs[0]()" },
  { name: "closure-returned", pre: ["let mk = () => () => todos[0]"], x: "mk()()" },
  { name: "closure-call", pre: ["let pick = () => todos[0]"], x: "pick.call(null)" },
  { name: "closure-call-arg", pre: ["let id = (v) => v"], x: "id.call(null, todos[0])" },
  { name: "closure-apply", pre: ["let id = (v) => v"], x: "id.apply(null, [todos[0]])" },
  { name: "closure-bind", pre: ["let id = (v) => v"], x: "id.bind(null, todos[0])()" },
  { name: "closure-choice", pre: ["let p = () => todos[0]", "let q = () => todos[1]"], x: "(flag ? p : q)()" },
  { name: "list-literal", x: "[todos[0]][0]" },
  { name: "record-literal", x: "{ r: todos[0] }.r" },
  { name: "nested-literal", x: "[[todos[0]]][0][0]" },
  { name: "local", pre: ["let t = todos[0]"], x: "t" },
  { name: "local-list", pre: ["let ts = todos"], x: "ts[0]" },
  { name: "destructured-list", pre: ["let [a] = todos"], x: "a" },
  { name: "rest-list", pre: ["let [a, ...rest] = todos"], x: "rest[0]" },
  { name: "collected-loop", pre: ["let acc = []", "for (const t of todos) { acc.push(t) }"], x: "acc[0]" },
  { name: "collected-forEach", pre: ["let acc = []", "todos.forEach((t) => { acc.push(t) })"], x: "acc[0]" },
  { name: "collected-unshift", pre: ["let acc = []", "acc.unshift(todos[0])"], x: "acc[0]" },
  { name: "peek", x: "peek(todos)[0]" },
  { name: "equation", x: "firstRow" },
  { name: "prop", x: "props.rows[0]" },
];
/** Ways to hand a value on, unchanged. */
const WRAPS: ((x: string) => Form)[] = [
  x => ({ name: "in-list", x: `[${x}][0]` }),
  x => ({ name: "in-record", x: `{ r: ${x} }.r` }),
  x => ({ name: "in-spread-record", x: `{ ...{ r: ${x} } }.r` }),
  x => ({ name: "choice", x: `(flag ? ${x} : ${x})` }),
  x => ({ name: "nullish", x: `(${x} ?? ${x})` }),
  x => ({ name: "fn", x: `same(${x})` }),
  x => ({ name: "closure", pre: ["let hand = (v) => v"], x: `hand(${x})` }),
  x => ({ name: "iife", x: `((v) => v)(${x})` }),
  x => ({ name: "values", x: `Object.values({ a: ${x} })[0]` }),
  x => ({ name: "find", x: `[${x}].find((v) => true)` }),
  x => ({ name: "map", x: `[${x}].map((v) => v)[0]` }),
  x => ({ name: "at", x: `[${x}].at(0)` }),
  x => ({ name: "from", x: `Array.from([${x}])[0]` }),
  x => ({ name: "list-spread", x: `[...[${x}]][0]` }),
  x => ({ name: "filter", x: `[${x}].filter((v) => true)[0]` }),
  x => ({ name: "slice", x: `[${x}].slice()[0]` }),
  x => ({ name: "reduce", x: `[${x}].reduce((a, v) => v, ${x})` }),
  x => ({ name: "local", pre: [`let held = ${x}`], x: "held" }),
];
/** Values that are the program's own, all the way down (controls: each must be accepted through every W). */
const OWN: Form[] = [
  { name: "literal", x: "{ id: 9, n: 0, tags: [\"z\"] }" },
  { name: "deep-copy", x: "{ ...todos[0], tags: [...todos[0].tags] }" },
  { name: "json", x: "JSON.parse(JSON.stringify(todos))[0]" },
  { name: "map-copy", x: "todos.map((t) => ({ id: t.id, n: t.n, tags: [...t.tags] }))[0]" },
  { name: "fields", x: "{ id: todos[0].id, n: todos[0].n, tags: todos[0].tags.slice() }" },
  { name: "filter-copy", x: "{ ...todos[0], tags: todos[0].tags.filter((x) => true) }" },
];
const METHODS = ["push(\"x\")", "pop()", "shift()", "unshift(\"x\")", "splice(0, 1)", "sort()", "reverse()", "fill(\"x\")", "copyWithin(0, 1)"];
const M = "MUTATION_IN_PLACE";
const put = (family: string, id: string, expect: Prog["expect"], code: string, text: string, more: Record<string, string> = {}) => { progs.push({ id: `${family} ${id}`, family, expect, code, files: { "/s/main.rx": text, ...more } }); };
const join2 = (a: Form, w: (x: string) => Form) => { const f = w(a.x); return { name: `${a.name} > ${f.name}`, pre: [...(a.pre ?? []), ...(f.pre ?? [])], x: f.x }; };
// rows that are lists themselves are changed directly; a row is changed at its tags
const change = (f: Form, method = METHODS[0]) => mutation(f.pre ?? [], `${f.x}.tags.${method}`);
for (const r of ROWS) put("mutation", r.name, "refuse", M, change(r));
for (const r of ROWS.slice(0, 6)) for (const m of METHODS.slice(1)) put("mutation", `${r.name} .${m}`, "refuse", M, change(r, m));
for (const r of ROWS) for (const w of WRAPS) { const f = join2(r, w); put("mutation", f.name, "refuse", M, change(f)); }
for (const w1 of WRAPS) for (const w2 of WRAPS) { if (w1 === w2 && w1(".").pre) continue; const a = join2(ROWS[0], w1), f = join2(a, w2); if (new Set(f.pre).size !== f.pre.length) continue; put("mutation", f.name, "refuse", M, change(f)); }
// the list itself, under another name or through what answers it
for (const [name, pre, x] of [["list", [], "todos"], ["list-local", ["let ts = todos"], "ts"], ["list-choice", [], "(flag ? todos : todos)"], ["list-peek", [], "peek(todos)"], ["list-closure", ["let all = () => todos"], "all()"], ["list-sort-result", [], "todos.toSorted((a, b) => a.id - b.id)[0].tags.sort()"], ["list-in-record", [], "{ l: todos }.l"], ["list-prop", [], "props.rows"]] as [string, string[], string][])
  put("mutation", name, "refuse", M, mutation(pre, `${x}.push({ id: 3, n: 0, tags: [] })`));
// a closure, or a fn, that changes what it is given
for (const [name, pre, call] of [
  ["param", ["let add = (xs) => { xs.push(\"x\") }"], "add(todos[0].tags)"],
  ["param-in-record", ["let o = { add: (xs) => { xs.push(\"x\") } }"], "o.add(todos[0].tags)"],
  ["param-choice", ["let add = (xs) => { xs.push(\"x\") }", "let add2 = (xs) => { xs.unshift(\"x\") }"], "(flag ? add : add2)(todos[0].tags)"],
  ["param-alias", ["let add = (xs) => { let ys = xs; ys.push(\"x\") }"], "add(todos[0].tags)"],
  ["param-nested", ["let add = (xs) => { xs.push(\"x\") }", "let outer = (r) => { add(r.tags) }"], "outer(todos[0])"],
  ["param-call", ["let add = (xs) => { xs.push(\"x\") }"], "add.call(null, todos[0].tags)"],
  ["param-row", ["let tag = (r) => { r.tags.push(\"x\") }"], "tag(todos.find((t) => t.id == 1))"],
  ["given-callback", ["let each = (xs, f) => { xs.forEach(f) }"], "each(todos, (t) => { t.tags.push(\"x\") })"],
  ["iife-param", [], "((r) => { r.tags.push(\"x\") })(todos[0])"],
  ["loop", [], "for (const t of todos) { t.tags.push(\"x\") }"],
  ["loop-filter", [], "for (const t of todos.filter((r) => r.id > 0)) { t.tags.push(\"x\") }"],
  ["loop-values", [], "for (const t of Object.values(byId)) { t.tags.push(\"x\") }"],
  ["forEach", [], "todos.forEach((t) => { t.tags.push(\"x\") })"],
  ["map-callback", [], "todos.map((t) => { t.tags.push(\"x\"); return t })"],
  ["some-callback", [], "todos.some((t) => { t.tags.push(\"x\"); return true })"],
  ["sort-comparator", [], "todos.toSorted((a, b) => { a.tags.push(\"x\"); return 0 })"],
  ["reduce-callback", [], "todos.reduce((n, t) => { t.tags.push(\"x\"); return n }, 0)"],
  ["reduce-acc-row", [], "todos.reduce((a, t) => { a.tags.push(\"x\"); return t })"],
  ["from-callback", [], "Array.from(todos, (t) => { t.tags.push(\"x\"); return t })"],
  ["updater", [], "todos := ts => { ts.push({ id: 3, n: 0, tags: [] }); return ts }"],
] as [string, string[], string][]) put("mutation", name, "refuse", M, mutation(pre, call));
for (const o of OWN) { put("mutation-own", o.name, "accept", M, change(o)); for (const w of WRAPS) { const f = join2(o, w); put("mutation-own", f.name, "accept", M, change(f)); } }
for (const [name, pre, stmt] of [
  ["copy-push", ["let next = [...todos]"], "next.push({ id: 3, n: 0, tags: [] })"],
  ["filter-sort", ["let next = todos.filter((t) => t.id > 0)"], "next.sort((a, b) => a.id - b.id)"],
  ["names-sort", ["let names = todos.map((t) => t.id)"], "names.sort()"],
  ["tags-copy", ["let tags = todos[0].tags.slice()"], "tags.push(\"x\")"],
  ["own-param", ["let add = (xs) => { xs.push(\"x\") }", "let mine = [\"a\"]"], "add(mine)"],
  ["own-param-copy", ["let add = (xs) => { xs.push(\"x\") }"], "add([...todos[0].tags])"],
  ["collect-ids", ["let ids = []", "for (const t of todos) { ids.push(t.id) }"], "ids.reverse()"],
  ["reduce-acc", [], "flag := todos.reduce((acc, t) => { acc.push(t.id); return acc }, []).length > 0"],
  ["own-rows", ["let own = [{ tags: [\"a\"] }]"], "own.forEach((t) => { t.tags.push(\"x\") })"],
  ["split-sort", ["let parts = \"b,a\".split(\",\")"], "parts.sort()"],
  ["keys-sort", ["let ks = Object.keys(byId)"], "ks.sort()"],
] as [string, string[], string][]) put("mutation-own", name, "accept", M, mutation(pre, stmt));

// ---------------------------------------------------------------- effect (C-3, C-3b)
const LIB = {
  "/s/lib.d.rx": "export fn later(f: handler () => void): void\nexport fn run(f: () => void): void\nexport fn doc(): Document\nexport fn emitter(): { addEventListener: (t: string, f: () => void) => void }\nexport fn listenH(t: EventTarget, kind: string, f: handler () => void): () => void\n",
  // (the word of 2026-12-01 in a module of its own: imported only where it is used, so the rest reads under a checker before it)
  "/s/listen.d.rx": "export fn listen(t: EventTarget, kind: string, f: listener(t, kind) () => void): () => void\nexport fn listenAny(t: EventTarget, f: listener(t) () => void): () => void\nexport fn listenOpts(t: EventTarget, o: { cb: listener(t) () => void }): () => void\n",
  "/s/listen.js": "export const listen = (t, kind, f) => { t.addEventListener(kind, f); return () => t.removeEventListener(kind, f) };\nexport const listenAny = (t, f) => { t.addEventListener(\"x\", f); return () => t.removeEventListener(\"x\", f) };\nexport const listenOpts = (t, o) => { t.addEventListener(\"x\", o.cb); return () => t.removeEventListener(\"x\", o.cb) };\n",
  "/s/lib.js": "export const later = (f) => setTimeout(f, 0);\nexport const run = (f) => f();\nexport const doc = () => document;\nexport const emitter = () => ({ addEventListener: (t, f) => f() });\nexport const listenH = (t, kind, f) => { t.addEventListener(kind, f); return () => t.removeEventListener(kind, f) };\n",
  "/s/raw.js": "export const raw = (f) => f;\n",
  // (2026-12-02, the seventh review's N7-1: a field of an options record carries its word as a parameter does)
  "/s/opts.d.rx": "export fn watch(o: { onChange: (v: number) => void }): () => void\nexport fn watchKey(o: { change: (v: number) => void; at: number }): () => void\nexport fn watchLater(o: { onChange: handler (v: number) => void }): () => void\nexport pure fn watchPure(o: { onChange: (v: number) => void }): () => void\nexport pure fn watchPureLater(o: { onChange: handler (v: number) => void }): () => void\n",
  "/s/opts.js": "export const watch = (o) => { o.onChange(1); return () => {} };\nexport const watchKey = (o) => { o.change(o.at); return () => {} };\nexport const watchLater = (o) => { const t = setTimeout(() => o.onChange(1), 0); return () => clearTimeout(t) };\nexport const watchPure = watch;\nexport const watchPureLater = watchLater;\n",
};
const listens = (ss: string[]) => (/\blisten(Any|Opts)?\(/.test(ss.join(";")) ? 'import { listen, listenAny, listenOpts } from "./listen.js"\n' : "") + (/\bwatch(Key|Later)?\(/.test(ss.join(";")) ? 'import { watch, watchKey, watchLater } from "./opts.js"\n' : "");
const effect = (target: string, pre: string[], stmt: string) => `import { later, run, doc, emitter, listenH } from "./lib.js"
${listens([...pre, stmt])}import { raw } from "./raw.js"
export default component App() {
  source count := 0
  source other := 0
  action bump() { ${target} := ${target} + 1 }
  acts = { bump: bump }
  effect (count) { ${[...pre, stmt].join("; ")} }
  <p>{count} {other}</p>
}
`;
/** Ways to hold a function that writes `T` (the effect's input, or — for the controls — a source it does not read). */
const VALUES = (T: string): Form[] => {
  const w = `{ ${T} := ${T} + 1 }`;
  return [
    { name: "closure", x: `() => ${w}` },
    { name: "local", pre: [`let f = () => ${w}`], x: "f" },
    { name: "alias", pre: [`let f = () => ${w}`, "let g = f"], x: "g" },
    { name: "action", x: "bump" },
    { name: "action-in-record", x: "acts.bump" },
    { name: "calls-action", x: "() => { bump() }" },
    { name: "returned", pre: [`let mk = () => () => ${w}`], x: "mk()" },
    { name: "returned-local", pre: [`let f = () => ${w}`, "let mk = () => f"], x: "mk()" },
    { name: "field", pre: [`let o = { f: () => ${w} }`], x: "o.f" },
    { name: "key", pre: [`let o = { f: () => ${w} }`], x: "o[\"f\"]" },
    { name: "item", pre: [`let fs = [() => ${w}]`], x: "fs[0]" },
    { name: "choice", pre: [`let f = () => ${w}`, `let f2 = () => { ${T} := ${T} + 2 }`], x: "(count > 5 ? f : f2)" },
    { name: "nullish", pre: [`let f = () => ${w}`, `let f2 = () => { ${T} := ${T} + 2 }`], x: "(f ?? f2)" },
    { name: "bound", pre: [`let f = () => ${w}`], x: "f.bind(null)" },
  ];
};
/** Ways to run a function within the run. */
const CALLS: ((v: string) => Form)[] = [
  v => ({ name: "call", x: `(${v})()` }),
  v => ({ name: ".call", x: `(${v}).call(null)` }),
  v => ({ name: ".apply", x: `(${v}).apply(null, [])` }),
  v => ({ name: ".bind()", x: `(${v}).bind(null)()` }),
  ...["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap"].map(m => (v: string): Form => ({ name: `[].${m}`, x: `[1].${m}(${v})` })),
  ...["reduce", "reduceRight"].map(m => (v: string): Form => ({ name: `[].${m}`, x: `[1].${m}(${v}, 0)` })),
  ...["sort", "toSorted"].map(m => (v: string): Form => ({ name: `[].${m}`, x: `[1, 2].${m}(${v})` })),
  v => ({ name: "Array.from", x: `Array.from([1], ${v})` }),
  v => ({ name: "JSON.parse", x: `JSON.parse("1", ${v})` }),
  v => ({ name: "JSON.stringify", x: `JSON.stringify({ a: 1 }, ${v})` }),
  v => ({ name: "replace", x: `"a".replace("a", ${v})` }),
  v => ({ name: "replaceAll", x: `"a".replaceAll("a", ${v})` }),
  v => ({ name: "Object.groupBy", x: `Object.groupBy([1], ${v})` }),
  v => ({ name: "lang-map", x: `map([1], ${v})` }),
  v => ({ name: "lang-filter", x: `filter([1], ${v})` }),
  v => ({ name: "given-to-closure", pre: ["let h = (g) => { g() }"], x: `h(${v})` }),
  v => ({ name: "given-to-iife", x: `((g) => { g() })(${v})` }),
  v => ({ name: "handed-back", pre: ["let h2 = (g) => g"], x: `h2(${v})()` }),
  v => ({ name: "js-callback", x: `run(${v})` }),
  v => ({ name: "js-undeclared", x: `raw(${v})` }),
  v => ({ name: "js-in-record", x: `raw({ cb: ${v} })` }),
  v => ({ name: "js-.call", x: `run.call(null, ${v})` }),
  v => ({ name: "kept-in-record", pre: [`let rec = { v: ${v} }`], x: "rec.v()" }),
  v => ({ name: "kept-in-list", x: `[${v}][0]()` }),
  v => ({ name: "stored-given", pre: [`let keep = [${v}]`], x: "raw(keep)" }),
  v => ({ name: "stored-key", pre: [`let keep = { a: ${v} }`, "let k = \"a\""], x: "keep[k]()" }),
  v => ({ name: "if", x: `if (count < 3) { (${v})() }` }),
  v => ({ name: "loop", x: `for (const x of [1]) { (${v})() }` }),
  v => ({ name: "try", x: `try { (${v})() } finally { }` }),
  v => ({ name: "ternary", x: `let r = count < 3 ? (${v})() : null` }),
  v => ({ name: "and", x: `let r = count < 3 && (${v})()` }),
  v => ({ name: "nested", pre: [`let outer = () => { (${v})() }`], x: "outer()" }),
  v => ({ name: "argument", x: `log((${v})())` }),
  v => ({ name: "cleanup", x: `return ${v}` }),
  v => ({ name: "cleanup-calls", x: `return () => { (${v})() }` }),
  // (2026-11-30, the fourth review's N4-1) after the run, within the same flush: part of it, as the cleanup is
  v => ({ name: "onSettled", x: `onSettled(() => { (${v})() })` }),
  v => ({ name: "onFlush", x: `onFlush(() => { (${v})() })` }),
  // (2026-11-30, N4-4) the platform's microtasks: a promise's reaction, queueMicrotask, a MutationObserver — this flush
  v => ({ name: "queueMicrotask", x: `queueMicrotask(${v})` }),
  v => ({ name: ".then", x: `raw(0).then(${v})` }),
  v => ({ name: ".catch", x: `raw(0).catch(${v})` }),
  v => ({ name: "MutationObserver", x: `let mo = new MutationObserver(${v})` }),
  // (2026-12-01, the fifth review's N5-2) a listener runs later only where what it is added to is one of the platform's
  // EventTargets and nothing in the apply dispatches its event at once: an untyped value, an object of the app's own (its
  // addEventListener may call at once), a dispatch, a click, a focus, an abort in the same apply, or in its cleanup
  v => ({ name: "listener-untyped", x: `raw(0).addEventListener("x", ${v})` }),
  v => ({ name: "listener-emitter", x: `emitter().addEventListener("x", ${v})` }),
  v => ({ name: "listener-dispatch", pre: [`doc().addEventListener("x", ${v})`], x: "doc().dispatchEvent(raw(0))" }),
  v => ({ name: "listener-click", pre: [`doc().addEventListener("click", ${v})`], x: "doc().body.click()" }),
  v => ({ name: "listener-focus", pre: [`doc().addEventListener("focusin", ${v})`], x: "doc().body.focus()" }),
  v => ({ name: "listener-abort", pre: ["let ac = new AbortController()", `ac.signal.addEventListener("abort", ${v})`], x: "ac.abort()" }),
  v => ({ name: "listener-dispatch-cleanup", pre: [`doc().addEventListener("x", ${v})`], x: "return () => { doc().dispatchEvent(raw(0)) }" }),
  // (2026-12-01, the sixth review's N6-1) …and where a declaration says `handler` or `listener(t)`: what a parameter is given
  // must be one of the platform's targets, and a dispatch in the apply runs a callback any declaration says is later
  v => ({ name: "declared-untyped", x: `listen(raw(0), "x", ${v})` }),
  v => ({ name: "declared-emitter", x: `listen(emitter(), "x", ${v})` }),
  v => ({ name: "declared-any-target", x: `listenAny(raw(0), ${v})` }),
  v => ({ name: "declared-field-untyped", x: `listenOpts(raw(0), { cb: ${v} })` }),
  v => ({ name: "declared-field-dispatch", pre: [`listenOpts(doc(), { cb: ${v} })`], x: "doc().dispatchEvent(raw(0))" }),
  v => ({ name: "declared-dispatch", pre: [`listen(doc(), "x", ${v})`], x: "doc().dispatchEvent(raw(0))" }),
  v => ({ name: "declared-click", pre: [`listen(doc(), "click", ${v})`], x: "doc().body.click()" }),
  v => ({ name: "declared-any-type-focus", pre: [`listenAny(doc(), ${v})`], x: "doc().body.focus()" }),
  v => ({ name: "declared-dispatch-cleanup", pre: [`listen(doc(), "x", ${v})`], x: "return () => { doc().dispatchEvent(raw(0)) }" }),
  v => ({ name: "handler-dispatch", pre: [`listenH(doc(), "x", ${v})`], x: "doc().dispatchEvent(raw(0))" }),
  v => ({ name: "handler-click", pre: [`later(${v})`], x: "doc().body.click()" }),
  // (2026-12-02, the seventh review's N7-1) a field of an options record that its row gives no word: called now
  v => ({ name: "options-field", x: `watch({ onChange: ${v} })` }),
  v => ({ name: "options-field-kept", x: `let stop = watch({ onChange: ${v} })` }),
  v => ({ name: "options-field-named", x: `watchKey({ change: ${v}, at: 1 })` }),
  v => ({ name: "options-field-cleanup", x: `return watch({ onChange: ${v} })` }),
  // (2026-12-02, N7-4) a popover's beforetoggle, fired in the call
  v => ({ name: "listener-popover", pre: [`doc().addEventListener("beforetoggle", ${v})`], x: "doc().body.togglePopover()" }),
];
/** Where a declaration says a function runs later (controls: accepted, whatever the function writes). */
const LATER: ((v: string) => Form)[] = [
  v => ({ name: "handler", x: `later(${v})` }),
  v => ({ name: "handler-wrapped", x: `later(() => { (${v})() })` }),
  v => ({ name: "handler-bound", pre: [`let stop = later(${v})`], x: "log(stop)" }),
  v => ({ name: "kept-unused", x: `let keep = [${v}]` }),
  v => ({ name: "kept-then-handler", pre: [`let keep = { a: ${v} }`], x: "later(keep.a)" }),
  // (2026-11-30, N4-4) the platform's own: a later task or frame, an event (10 SV-7a)
  v => ({ name: "setTimeout", x: `setTimeout(${v}, 0)` }),
  v => ({ name: "setInterval", x: `let t = setInterval(${v}, 10)` }),
  v => ({ name: "requestAnimationFrame", x: `requestAnimationFrame(${v})` }),
  v => ({ name: "IntersectionObserver", x: `let io = new IntersectionObserver(${v})` }),
  // (2026-12-01, N5-2) …on one of the platform's EventTargets, its type declared; another event dispatched in the apply
  v => ({ name: "addEventListener", x: `doc().addEventListener("x", ${v})` }),
  v => ({ name: "addEventListener-other-focus", pre: [`doc().addEventListener("keydown", ${v})`], x: "doc().body.focus()" }),
  v => ({ name: "addEventListener-aborted-later", pre: ["let ac = new AbortController()", `doc().addEventListener("x", ${v}, { signal: ac.signal })`], x: "return () => { ac.abort() }" }),
  // (2026-12-01, N6-1) a declared listener on one of the platform's targets; another event focused; a declared handler
  v => ({ name: "declared", x: `listen(doc(), "x", ${v})` }),
  v => ({ name: "declared-returned", x: `return listen(doc(), "x", ${v})` }),
  v => ({ name: "declared-other-focus", pre: [`listen(doc(), "keydown", ${v})`], x: "doc().body.focus()" }),
  v => ({ name: "declared-any-type", x: `listenAny(doc(), ${v})` }),
  v => ({ name: "declared-field", x: `listenOpts(doc(), { cb: ${v} })` }),
  v => ({ name: "declared-handler", x: `listenH(doc(), "x", ${v})` }),
  // (2026-12-02, N7-1) a field its row marks `handler`; (N7-4) another event than the popover's
  v => ({ name: "options-field-handler", x: `watchLater({ onChange: ${v} })` }),
  v => ({ name: "options-field-handler-returned", x: `return watchLater({ onChange: ${v} })` }),
  v => ({ name: "addEventListener-other-popover", pre: [`doc().addEventListener("keydown", ${v})`], x: "doc().body.togglePopover()" }),
];
const E = "EFFECT_WRITES_OWN_SOURCE";
const uniq = (f: Form) => new Set(f.pre).size === (f.pre ?? []).length;
for (const v of VALUES("count")) for (const c of CALLS) { const f = c(v.x), g = { name: `${v.name} > ${f.name}`, pre: [...(v.pre ?? []), ...(f.pre ?? [])], x: f.x }; if (uniq(g)) put("effect", g.name, "refuse", E, effect("count", g.pre, g.x), LIB); }
// (a loop that calls a writer of `other` twice reads it after its own write: STALE_OWN_READ, another rule's)
for (const v of VALUES("other")) for (const c of CALLS.filter(c => c("").name !== "loop")) { const f = c(v.x), g = { name: `${v.name} > ${f.name}`, pre: [...(v.pre ?? []), ...(f.pre ?? [])], x: f.x }; if (uniq(g)) put("effect-other", g.name, "accept", E, effect("other", g.pre, g.x), LIB); }
// (a function named in a record or a list written out is taken to run there — "kept" is not proven later; one written there is followed)
for (const v of VALUES("count")) for (const c of LATER) { const f = c(v.x); if (f.name.startsWith("kept-") && !v.x.startsWith("() =>")) continue; put("effect-later", `${v.name} > ${f.name}`, "accept", E, effect("count", [...(v.pre ?? []), ...(f.pre ?? [])], f.x), LIB); }
for (const [name, body] of [["unused-closure", "let f = () => { count := count + 1 }"], ["unused-alias", "let f = () => { count := count + 1 }; let g = f"], ["cleanup-constant", "return () => { count := 0 }"], ["cleanup-constant-through", "let reset = () => { count := 0 }; return () => { reset() }"], ["cleanup-of-call", "return later(() => { count := count + 1 })"], ["settled-constant", "onSettled(() => { count := 0 })"], ["flush-constant", "onFlush(() => { count := 0 })"], ["settled-then-handler", "onSettled(() => { later(() => { count := count + 1 }) })"], ["cleanup-choice", "return count > 0 ? later(() => { count := count + 1 }) : undefined"]] as [string, string][])
  put("effect-later", name, "accept", E, effect("count", [], body), LIB);
// two effects that feed each other through a form
const pair = (pre: string[], stmt: string) => `import { later, run, doc, emitter, listenH } from "./lib.js"
${listens([...pre, stmt])}import { raw } from "./raw.js"
export default component App() {
  source count := 0
  source b := 0
  action bump() { b := b + 1 }
  acts = { bump: bump }
  effect (count) { ${[...pre, stmt].join("; ")} }
  effect (b) { count := count + 1 }
  <p>{count} {b}</p>
}
`;
for (const v of VALUES("b")) for (const c of CALLS.filter((_, i) => i % 4 === 0)) { const f = c(v.x), g = { name: `${v.name} > ${f.name}`, pre: [...(v.pre ?? []), ...(f.pre ?? [])], x: f.x }; if (uniq(g)) put("effect-pair", g.name, "refuse", E, pair(g.pre, g.x), LIB); }

// ---------------------------------------------------------------- owned (W-2, MO-10g; 2026-12-02, the seventh review's N7-1)
// A statement closure or an action given in a field of an options record where the component computes: a field its row
// gives no word is a function the library may call while it computes, as a parameter with none is (r7's P1c: dev threw
// Solid's REACTIVE_WRITE_IN_OWNED_SCOPE at mount, prod showed `n = 1`); `handler` on the field says it is called later.
const owned = (call: string) => `import { watchPure, watchPureLater } from "./opts.js"
export default component App() {
  source count := 0
  action bump(v: number) { count := count + v }
  w = ${call}
  <p>{count}</p>
}
`;
for (const [name, x] of [["closure", "(v: number) => { count := count + v }"], ["action", "bump"], ["calls-action", "(v: number) => { bump(v) }"]] as [string, string][]) {
  put("owned-field", name, "refuse", "REACTIVE_WRITE_IN_OWNED_SCOPE", owned(`watchPure({ onChange: ${x} })`), LIB);
  put("owned-field-handler", name, "accept", "REACTIVE_WRITE_IN_OWNED_SCOPE", owned(`watchPureLater({ onChange: ${x} })`), LIB);
}
// ---------------------------------------------------------------- alias (C-3, R3-2)
const alias = (pre: string[], x: string, target: string, read: string) => `${HEAD}export default component App(props: { rows: Row[] }) {
  source todos: Row[] := [{ id: 1, n: 0, tags: ["a"] }, { id: 2, n: 0, tags: [] }]
  source byId := { a: { id: 1, n: 0, tags: ["a"] } }
  source cur: Row | null := null
  source st := { sel: { id: 0, n: 0, tags: ["a"] }, list: [{ id: 1, n: 0, tags: ["a"] }] }
  source flag := true
  firstRow = todos[0]
  effect (${read}) { todos[0].n := todos[0].n + 1; byId.a.n := byId.a.n + 1 }
  <button onClick={() => { ${[...pre, `${target} := ${x}`].join("; ")} }}>{len(todos)} {flag}</button>
}
`;
// (a prop's row is the parent's: not a path of this module's state)
for (const r of ROWS.filter(r => r.name !== "prop" && r.name !== "row-spread" && r.name !== "rest-record")) {
  put("alias", `source ${r.name}`, "refuse", E, alias(r.pre ?? [], r.x, "cur", "cur?.n"));
  put("alias", `path ${r.name}`, "refuse", E, alias(r.pre ?? [], r.x, "st.sel", "st.sel.n"));
}
for (const w of WRAPS) { const f = join2(ROWS[0], w); put("alias", `wrapped ${f.name}`, "refuse", E, alias(f.pre, f.x, "cur", "cur?.n")); }
for (const o of OWN) { put("alias-own", `source ${o.name}`, "accept", E, alias(o.pre ?? [], o.x, "cur", "cur?.n")); put("alias-own", `path ${o.name}`, "accept", E, alias(o.pre ?? [], o.x, "st.sel", "st.sel.n")); }
for (const [name, stmt] of [["write-back-filter", "todos := todos.filter((t) => t.id > 0)"], ["write-back-spread", "todos := [...todos, { id: 3, n: 0, tags: [] }]"], ["write-back-map", "todos := todos.map((t) => ({ ...t, n: t.n }))"], ["write-back-updater", "todos := ts => [...ts]"], ["write-back-record", "st := { ...st, sel: { id: 5, n: 1, tags: [] } }"], ["other-field", "st.list := [{ id: 2, n: 0, tags: [] }]"], ["primitive", "flag := todos[0].n > 0"]] as [string, string][])
  progs.push({ id: `alias-own ${name}`, family: "alias-own", expect: "accept", code: E, files: { "/s/main.rx": alias([], "null", "cur", "cur?.n").replace("cur := null", stmt) } });

// ---------------------------------------------------------------- lend (09 MO-10i, N5-1)
const LEND_LIB = {
  "/s/rx-types/lend-lib.d.rx": "export fn send(x: any): void\nexport pure fn makeChannel(): { post: (x: any) => void }\n",
};
const lend = (pre: string[], x: string) => `import { send, makeChannel } from "lend-lib"
${HEAD}export default component App(props: { rows: Row[] }) {
  source todos: Row[] := [{ id: 1, n: 0, tags: ["a"] }, { id: 2, n: 0, tags: [] }]
  source byId := { a: { id: 1, n: 0, tags: ["a"] } }
  source flag := true
  firstRow = todos[0]
  sorted = todos.toSorted((a, b) => a.id - b.id)
  ch = makeChannel()
  <button onClick={() => { ${[...pre, `send(${x})`, `ch.post(${x})`].join("; ")} }}>{len(todos)} {flag}</button>
}
`;
/** Values that hold the state: a row (R), a list or a record of it, around it, made from it. */
const LEND_HOLDS: Form[] = [
  ...ROWS,
  { name: "list", x: "todos" }, { name: "list-in-list", x: "[todos]" }, { name: "list-in-record", x: "{ items: todos }" },
  { name: "envelope", x: "{ type: \"rows\", items: sorted }" }, { name: "nested-field", x: "{ a: { b: todos[0].tags } }" },
  { name: "list-equation", x: "sorted" }, { name: "list-map", x: "todos.map((t) => t)" }, { name: "list-prop", x: "props.rows" },
  { name: "record", x: "byId" }, { name: "record-spread-out", x: "{ ...byId }" },
];
const lendProgs: Prog[] = [];
const putLend = (id: string, expect: Prog["expect"], text: string) => lendProgs.push({ id: `${expect === "refuse" ? "lend" : "lend-own"} ${id}`, family: expect === "refuse" ? "lend" : "lend-own", expect, code: "lent", files: { "/s/main.rx": text, ...LEND_LIB } });
for (const r of LEND_HOLDS) putLend(r.name, "refuse", lend(r.pre ?? [], r.x));
for (const w of WRAPS) { const f = join2(ROWS[0], w); putLend(`wrapped ${f.name}`, "refuse", lend(f.pre ?? [], f.x)); }
// (controls, given as they are: what holds no state — a literal, an operator's primitive, a template, what JavaScript
// made, a closure: what it answers is R5's, listed)
for (const [name, x] of [["number", "1"], ["string", "\"x\""], ["literal-record", "{ id: 9, tags: [\"z\"] }"], ["compare", "len(todos) > 0"], ["not", "!flag"], ["template", "`n ${len(todos)}`"], ["js-made", "makeChannel()"], ["closure", "() => todos"]])
  putLend(name, "accept", lend([], x));

// ---------------------------------------------------------------- lend-callee (09 MO-10i, N6-2)
// A JavaScript function the language calls is lent what it is called with, however the call is written: point-free to a
// list's own method, held in a local, picked by `?:` or `??`, answered by a call, taken from a list, called through a
// record a `let` holds, given to a `.rx` closure or to a `.rx` component's prop. Both emitters must lend each
// (`__rt.lendFn`, `__rt.lendEach`, `__rt.lent`, `__rt.lentOn`), and give a `.rx` closure in the same place as it is.
const CALLEE_LIB = {
  "/s/rx-types/callee-lib.d.rx": "export fn save(x: any): void\nexport fn save2(x: any): void\nexport fn pick(): (x: any) => void\nexport const fns: ((x: any) => void)[]\nexport pure fn makeBox(): { put: (x: any) => void }\n",
};
const callee = (pre: string[], stmt: string) => `import { save, save2, pick, fns, makeBox } from "callee-lib"
${HEAD}component Child(props: { onSave: (x: Row[]) => void, rows: Row[] }) {
  <i onClick={() => { props.onSave(props.rows) }}>.</i>
}
export default component App() {
  source todos: Row[] := [{ id: 1, n: 0, tags: ["a"] }, { id: 2, n: 0, tags: [] }]
  source flag := true
  fmt = (t: Row) => t.id
  <button onClick={() => { ${[...pre, stmt].join("; ")} }}>{len(todos)} {flag}</button>
  ${stmt.startsWith("<") ? "" : "<Child onSave={(x: Row[]) => { log(len(x)) }} rows={todos} />"}
}
`;
const calleeProgs: Prog[] = [];
const putCallee = (id: string, expect: Prog["expect"], text: string) => calleeProgs.push({ id: `${expect === "refuse" ? "lend-callee" : "lend-callee-own"} ${id}`, family: expect === "refuse" ? "lend-callee" : "lend-callee-own", expect, code: "lent", files: { "/s/main.rx": text, ...CALLEE_LIB } });
for (const m of ["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "toSorted"]) putCallee(`point-free ${m}`, "refuse", callee([], `log(todos.${m}(save))`));
for (const m of ["reduce", "reduceRight"]) putCallee(`point-free ${m}`, "refuse", callee([], `log(todos.${m}(save, 0))`));
for (const [name, pre, stmt] of [["alias", ["let g = save"], "g(todos)"], ["choice", [], "(flag ? save : save2)(todos)"], ["nullish", [], "(save ?? save2)(todos)"], ["call-answer", [], "pick()(todos)"], ["call-answer-kept", ["let f = pick()"], "f(todos)"], ["item", [], "fns[0](todos)"], ["let-box", ["let b = makeBox()"], "b.put(todos)"], ["given-to-closure", ["let h = (f: (x: Row[]) => void) => { f(todos) }"], "h(save)"], ["alias-point-free", ["let g = save"], "todos.forEach(g)"]] as [string, string[], string][])
  putCallee(name, "refuse", callee(pre, stmt));
calleeProgs.push({ id: "lend-callee prop of a .rx component", family: "lend-callee", expect: "refuse", code: "lent", files: { "/s/main.rx": callee([], "log(0)").replace("<Child onSave={(x: Row[]) => { log(len(x)) }} rows={todos} />", "<Child onSave={save} rows={todos} />"), ...CALLEE_LIB } });
// (2026-12-02, the seventh review's N7-2) …and where it enters a value the program makes: a record or a list written out, a
// list of commands, what a `.rx` fn answers, what a context is provided
const app = "export default component App() {";
for (const [name, pre, stmt] of [["record-literal", ["let h = { f: save }"], "h.f(todos)"], ["list-literal", [], "[save][0](todos)"], ["commands", ["let cmds = [{ label: \"x\", run: save }]"], "cmds[0].run(todos)"]] as [string, string[], string][])
  putCallee(name, "refuse", callee(pre, stmt));
putCallee("fn-answer", "refuse", callee([], "chooser(true)(todos)") + "fn chooser(b: boolean) => b ? save : save2\n");
putCallee("context", "refuse", callee([], "log(0)").replace(app, `context svc: (x: Row[]) => void\n${app}\n  provide svc = save`));
putCallee("context-record", "refuse", callee([], "log(0)").replace(app, `context svc: { f: (x: Row[]) => void }\n${app}\n  provide svc = { f: save }`));
// (controls: the program's own closures in the same places are given as written)
putCallee("record-literal", "accept", callee(["let h = { f: (x: Row[]) => len(x) }"], "log(h.f(todos))"));
putCallee("list-literal", "accept", callee([], "log([(x: Row[]) => len(x)][0](todos))"));
putCallee("fn-answer", "accept", callee([], "log(counter(true)(todos))") + "fn counter(b: boolean) => b ? (x: Row[]) => len(x) : (x: Row[]) => 0\n");
putCallee("context", "accept", callee([], "log(0)").replace(app, `context svc: (x: Row[]) => number\n${app}\n  provide svc = (x: Row[]) => len(x)`));
// (controls: the program's own functions in the same places, given the state as it is)
for (const [name, pre, stmt] of [["closure-map", [], "log(todos.map((t) => t.id))"], ["equation-map", [], "log(todos.map(fmt))"], ["local-forEach", ["let f = (t: Row) => { log(t.id) }"], "todos.forEach(f)"], ["local-alias", ["let g = (x: Row[]) => len(x)"], "log(g(todos))"], ["choice", [], "log((flag ? (x: Row[]) => 1 : (x: Row[]) => 2)(todos))"], ["closure-to-closure", ["let h = (f: (x: Row[]) => void) => { f(todos) }"], "h((x: Row[]) => { log(len(x)) })"]] as [string, string[], string][])
  putCallee(name, "accept", callee(pre, stmt));

// ---------------------------------------------------------------- construct (10 SV-7a, 2026-12-03, re-check 8's R8-1)
// `new C(…)` of a class a JavaScript import gives is a call of its constructor, under its row's words: io where nothing
// says otherwise — refused where the view computes, made where an apply block, a handler or an action runs — and read as
// a fn's call is. (On 724895a6 every `new` of an import was UNBOUND: the accepted half fails there, the positive control.)
const KIT = {
  "/s/kit.js": "export class Index { constructor(xs) { this.xs = [...xs] } find(q) { return this.xs.filter((x) => x.includes(q)) } }\nexport class Clock { constructor(ms) { this.ms = ms } }\nexport default class Def { constructor(n) { this.n = n } }\nexport const kit = { Index }\n",
  "/s/kit.d.rx": "export class Index(xs: string[]): { find: (q: string) => string[] }\nexport pure class Clock(ms: number): { ms: number }\nexport class default(n: number): { n: number }\nexport const kit: { Index: any }\n",
  "/s/bare.js": "export class Raw { constructor(x) { this.x = x } }\nexport default class B { constructor(x) { this.x = x } }\n",
};
const construct = (imp: string, body: string) => `${imp}\nexport default component App() {\n  source xs := ["apple", "pear"]\n  source n := 0\n${body}\n}\n`;
const K = "IO_IN_REACTIVE";
for (const [name, imp, body] of [
  ["equation", 'import { Index } from "./kit.js"', "  idx = new Index(xs)\n  <p>{idx.find(\"p\").length}</p>"],
  ["view", 'import { Index } from "./kit.js"', "  <p>{new Index(xs).find(\"p\").length}</p>"],
  ["equation-default", 'import Def from "./kit.js"', "  d = new Def(n)\n  <p>{d.n}</p>"],
  ["equation-aliased", 'import { Index as Ix } from "./kit.js"', "  idx = new Ix(xs)\n  <p>{idx.find(\"p\").length}</p>"],
  ["undeclared", 'import { Raw } from "./bare.js"', "  r = new Raw(n)\n  <p>{r.x}</p>"],
  ["in-record", 'import { Index } from "./kit.js"', "  o = { idx: new Index(xs) }\n  <p>{o.idx.find(\"p\").length}</p>"],
  ["in-choice", 'import { Index } from "./kit.js"', "  idx = n > 0 ? new Index(xs) : new Index([])\n  <p>{idx.find(\"p\").length}</p>"],
] as [string, string, string][]) put("construct", name, "refuse", K, construct(imp, body), KIT);
// (`pure` at the import cannot lower a row that says io, MO-8b: the row's own word is the way)
put("construct", "import-pure-over-row", "refuse", "IMPORT_ROW_MISMATCH", construct('import pure { Index } from "./kit.js"', "  idx = new Index(xs)\n  <p>{idx.find(\"p\").length}</p>"), KIT);
put("construct", "fn-body", "refuse", "IO_IN_FN", construct('import { Index } from "./kit.js"', "  fn make(ys: string[]) => new Index(ys)\n  idx = make(xs)\n  <p>{idx.find(\"p\").length}</p>"), KIT);
for (const [name, imp, body] of [
  ["effect-apply", 'import { Index } from "./kit.js"', "  source hits := 0\n  effect (xs) { let idx = new Index($0); hits := idx.find(\"p\").length }\n  <p>{hits}</p>"],
  ["handler", 'import { Index } from "./kit.js"', "  source hits := 0\n  <button onClick={() => { let idx = new Index(xs); hits := idx.find(\"p\").length }}>{hits}</button>"],
  ["action", 'import { Index } from "./kit.js"', "  source hits := 0\n  action count() { let idx = new Index(xs); hits := idx.find(\"p\").length }\n  <button onClick={() => { count() }}>{hits}</button>"],
  ["pure-row", 'import { Clock } from "./kit.js"', "  c = new Clock(n)\n  <p>{c.ms}</p>"],
  ["import-pure-undeclared", 'import pure { Raw } from "./bare.js"', "  r = new Raw(n)\n  <p>{r.x}</p>"],
  ["import-pure-default", 'import pure B from "./bare.js"', "  b = new B(n)\n  <p>{b.x}</p>"],
  ["member-of-import", 'import { kit } from "./kit.js"', "  source hits := 0\n  <button onClick={() => { let idx = new kit.Index(xs); hits := idx.find(\"p\").length }}>{hits}</button>"],
] as [string, string, string][]) put("construct-own", name, "accept", K, construct(imp, body), KIT);

// ---------------------------------------------------------------- keyed (09 MO-10g, 2026-12-03, re-check 8's R8-2)
// A callback in a record keyed by strings (a key map), given to a fn whose row says the index signature's word: `handler`
// on `[k: string]` is every field's the record does not name. Without the word, or on a field the record names without
// it, the callback is part of the run, and writing the effect's input loops (C-3). (On 724895a6 the index signature's
// word was not read: the accepted half fails there.)
const KEYS = {
  "/s/keys.js": "export const bind = (map) => { const t = setTimeout(() => {}, 0); return () => clearTimeout(t) }\n",
  "/s/keys.d.rx": "export fn bindLater(map: { [key: string]: handler (e: string) => void }): () => void\nexport fn bindNow(map: { [key: string]: (e: string) => void }): () => void\nexport fn bindNamed(map: { [key: string]: handler (e: string) => void; Escape: (e: string) => void }): () => void\nexport fn bindTyped(map: KeyMap & { [key: string]: handler (e: string) => void }): () => void\nexport type KeyMap = { [key: string]: (e: string) => void }\n",
};
const keyed = (call: string) => `import { bindLater, bindNow, bindNamed, bindTyped } from "./keys.js"\nexport default component App() {\n  source open := true\n  source page := "a"\n  effect (open) { if ($0) { let off = ${call}; return () => { off() } } }\n  <p>{open} {page}</p>\n}\n`;
const E2 = "EFFECT_WRITES_OWN_SOURCE";
for (const [name, call] of [
  ["no-word", "bindNow({ Escape: (e: string) => { open := false } })"],
  ["named-field-without-it", "bindNamed({ Escape: (e: string) => { open := false } })"],
  ["no-word-local", "bindNow({ Escape: (e: string) => { open := false }, Enter: (e: string) => { page := \"b\" } })"],
] as [string, string][]) put("keyed", name, "refuse", E2, keyed(call), KEYS);
for (const [name, call] of [
  ["index-signature", "bindLater({ Escape: (e: string) => { open := false } })"],
  ["index-signature-many", "bindLater({ Escape: (e: string) => { open := false }, \"g i\": (e: string) => { page := \"b\" } })"],
  ["named-field-other", "bindNamed({ Enter: (e: string) => { open := false } })"],
  ["after-named-type", "bindTyped({ Escape: (e: string) => { open := false } })"],
  ["other-source", "bindNow({ Escape: (e: string) => { page := \"b\" } })"],
] as [string, string][]) put("keyed-own", name, "accept", E2, keyed(call), KEYS);

// ---------------------------------------------------------------- later (09 MO-10g, 2026-12-04, re-check 9's R9-2, R9-3)
// Where a declaration says a callback runs later, every closure written there is imperative scope: an expression closure
// that calls an action (`listen(() => bump())`: ACTION_CALLED_IN_OWNED_SCOPE on ac97fe44, whose statement-bodied twin was
// accepted), and each item of a list the parameter takes (`keepAll([() => bump()])`, `fns: handler (() => void)[]`, and in
// an effect, where the list's callbacks were run with it: EFFECT_WRITES_OWN_SOURCE on ac97fe44). Without the word each is
// refused as it was.
const LATE9 = {
  "/s/later.js": "export const listen = (cb) => () => {}\nexport const listenNow = (cb) => () => {}\nexport const keepAll = (fns) => () => {}\nexport const keepNow = (fns) => () => {}\nexport const watch = (opts) => () => {}\n",
  "/s/later.d.rx": "export fn listen(cb: handler () => void): () => void instantiates\nexport fn listenNow(cb: () => void): () => void instantiates\nexport fn keepAll(fns: handler (() => void)[]): () => void instantiates\nexport fn keepNow(fns: (() => void)[]): () => void instantiates\nexport fn watch(opts: { onFire?: handler () => void; check?: () => boolean }): () => void instantiates\nexport fn later(cb: handler () => void): () => void\nexport fn laterAll(fns: handler (() => void)[]): () => void\nexport fn nowAll(fns: (() => void)[]): () => void\n",
};
const later9 = (body: string) => `import { listen, listenNow, keepAll, keepNow, watch, later, laterAll, nowAll } from "./later.js"\nexport default component App() {\n  source n := 0\n  source open := true\n  action bump() { n := n + 1 }\n${body}\n  <p>{n} {open}</p>\n}\n`;
for (const [name, code, body] of [
  ["action-unmarked", "ACTION_CALLED_IN_OWNED_SCOPE", "  off = listenNow(() => bump())"],
  ["action-list-unmarked", "ACTION_CALLED_IN_OWNED_SCOPE", "  off = keepNow([() => bump()])"],
  ["action-field-unmarked", "ACTION_CALLED_IN_OWNED_SCOPE", "  off = watch({ check: () => bump() })"],
  ["write-list-unmarked", "REACTIVE_WRITE_IN_OWNED_SCOPE", "  off = keepNow([() => { n := 1 }])"],
  ["effect-list-unmarked", "EFFECT_WRITES_OWN_SOURCE", "  effect (open) { if ($0) { let off = nowAll([() => { open := false }]); return () => { off() } } }"],
] as [string, string, string][]) put("later", name, "refuse", code, later9(body), LATE9);
for (const [name, code, body] of [
  ["action-expression", "ACTION_CALLED_IN_OWNED_SCOPE", "  off = listen(() => bump())"],
  ["action-field", "ACTION_CALLED_IN_OWNED_SCOPE", "  off = watch({ onFire: () => bump() })"],
  ["action-list", "ACTION_CALLED_IN_OWNED_SCOPE", "  off = keepAll([() => bump(), () => bump()])"],
  ["write-list", "REACTIVE_WRITE_IN_OWNED_SCOPE", "  off = keepAll([() => { n := 1 }, () => { open := false }])"],
  ["effect-list", "EFFECT_WRITES_OWN_SOURCE", "  effect (open) { if ($0) { let off = laterAll([() => { open := false }]); return () => { off() } } }"],
  ["effect-expression", "EFFECT_WRITES_OWN_SOURCE", "  effect (open) { if ($0) { let off = later(() => bump()); return () => { off() } } }"],
] as [string, string, string][]) put("later-own", name, "accept", code, later9(body), LATE9);

// ---------------------------------------------------------------- jsobject (02 W-1a, 2026-12-04, re-check 9's R9-3)
// What a method of a JavaScript object answers is JavaScript's, decided by where the value comes from: a source that holds
// an instance of a class a JS import's row declares (its written type says so) — signature_pad's README undo, `let d =
// pad.toData(); d.pop(); pad.fromData(d)`, MUTATION_IN_PLACE on ac97fe44 — is no row of the source. A source of the
// program's own data, or one typed by a type that is no class, is refused as it was.
const PADS = {
  "/s/pad.js": "export class Pad { constructor() { this.d = [[1], [2]] } toData() { return this.d } fromData(d) { this.d = d } }\nexport const make = () => ({ items: [1, 2] })\n",
  "/s/pad.d.rx": "export class Pad(): { toData: () => number[][]; fromData: (d: number[][]) => void }\nexport type PadData = { items: number[]; toData: () => number[][] }\nexport fn make(): PadData\n",
};
const pads = (decl: string, stmt: string) => `import { Pad, make, PadData } from "./pad.js"\nexport default component App() {\n${decl}\n  source rows := [[1], [2]]\n  <button onClick={() => { ${stmt} }}>{len(rows)}</button>\n}\n`;
for (const [name, decl, stmt] of [
  ["own-list", "  source pad: Pad | null := null", "let d = rows; d.pop()"],
  ["own-list-copy-kept", "  source pad: Pad | null := null", "let d = rows.slice(); d[0].push(3)"],
  ["typed-data", "  source pad: PadData | null := null", "if (pad) { let d = pad.toData(); d.pop() }"],
  ["typed-data-field", "  source pad: PadData | null := null", "if (pad) { pad.items.pop() }"],
] as [string, string, string][]) put("jsobject", name, "refuse", "MUTATION_IN_PLACE", pads(decl, stmt), PADS);
for (const [name, decl, stmt] of [
  ["method-answer", "  source pad: Pad | null := null", "if (pad) { let d = pad.toData(); d.pop(); pad.fromData(d) }"],
  ["method-answer-direct", "  source pad: Pad | null := null", "if (pad) { pad.toData().pop() }"],
  ["method-answer-sort", "  source pad: Pad | null := null", "if (pad) { let d = pad.toData(); d.sort(); d.reverse() }"],
  ["method-answer-peek", "  source pad: Pad | null := null", "if (pad) { let d = peek(pad).toData(); d.pop() }"],
] as [string, string, string][]) put("jsobject-own", name, "accept", "MUTATION_IN_PLACE", pads(decl, stmt), PADS);

// ---------------------------------------------------------------- run
{ const seen = new Set<string>(); for (const p of progs) { if (seen.has(p.id)) throw new Error(`spellings: two programs named ${p.id}`); seen.add(p.id); } }
const picked = filter ? progs.filter(p => p.id.includes(filter)) : progs;
if (args.includes("--list")) { for (const p of picked) console.log(`${p.expect}  ${p.id}`); process.exit(0); }
if (dump) { mkdirSync(dump, { recursive: true }); picked.forEach((p, i) => writeFileSync(join(dump, `${String(i).padStart(4, "0")}-${p.expect}.rx`), `// ${p.id}\n${p.files["/s/main.rx"]}`)); }
type Said = { code: string; line?: number; msg?: string };
const refSaid = (p: Prog): Said[] => { try { return (checkModules(loadModules("/s/main.rx", f => p.files[f], true)).diags as Said[]).map(d => ({ code: d.code, line: d.line, msg: d.msg })); } catch (e) { return [{ code: (e as { code?: string }).code ?? "PARSE" }]; } };
const refCodes = (p: Prog): string[] => refSaid(p).map(d => d.code);
const UNREP = new Set(["PARSE", "UNBOUND"]);
let crate: Map<string, Said[]> | undefined;
if (!refOnly) {
  const rxc = join(root, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
  if (!existsSync(rxc)) { console.error(`spellings: no rxc at ${rxc} (cargo build --release in compiler/) — the crate's half is UNMEASURED`); process.exit(1); }
  const dir = mkdtempSync(join(tmpdir(), "rx-spellings-")); writeFileSync(join(dir, "in"), JSON.stringify(picked.map(p => ({ id: p.id, entry: "/s/main.rx", files: p.files, conformance: true }))));
  const fd = openSync(join(dir, "in"), "r");
  try { const out = JSON.parse(execFileSync(rxc, ["conform"], { stdio: [fd, "pipe", "inherit"], maxBuffer: 1 << 30 }).toString()) as { id: string; diags?: { code: string }[]; error?: string }[]; crate = new Map(out.map(x => [x.id, x.diags ? (x.diags as Said[]).map(d => ({ code: d.code, line: d.line, msg: d.msg })) : [{ code: "PARSE" }]])); }
  finally { closeSync(fd); rmSync(dir, { recursive: true, force: true }); }
}
/** What a program's codes say against what is expected of it: ok, unrepresentable, or the failure. */
const judge = (expect: Prog["expect"], code: string, codes: string[]): "ok" | "unrepresentable" | string =>
  codes.some(c => UNREP.has(c)) && !codes.includes(code) ? "unrepresentable"
  : expect === "refuse" ? (codes.includes(code) ? "ok" : `accepted${codes.length ? ` (${codes.join(",")})` : ""}: expected ${code}`)
  : codes.length ? `refused: ${codes.join(",")}` : "ok";
const count = new Map<string, { n: number; ok: number; unrep: number }>(); let bad = 0; const unrep: string[] = [];
for (const p of picked) {
  const c = count.get(p.family) ?? { n: 0, ok: 0, unrep: 0 }; count.set(p.family, c); c.n++;
  const sa = refSaid(p), sb = crate?.get(p.id), a = sa.map(d => d.code), b = sb?.map(d => d.code);
  const ja = judge(p.expect, p.code, a), jb = b ? judge(p.expect, p.code, b) : ja;
  if (b && a.join() !== b.join()) { bad++; console.log(`FAIL ${p.id}\n  the checkers differ: ref ${a.join(",") || "ok"} ≠ crate ${b.join(",") || "ok"}`); continue; }
  // (a program both could read: the same words on the same lines, as ref/crate.ts holds every scenario's to)
  if (sb && !a.some(c => UNREP.has(c))) { const i = sa.findIndex((d, n) => d.line !== sb[n].line || d.msg !== sb[n].msg); if (i >= 0) { bad++; console.log(`FAIL ${p.id}\n  the checkers differ in what they say:\n    ref   ${sa[i].line}: ${sa[i].msg}\n    crate ${sb[i].line}: ${sb[i].msg}`); continue; } }
  if (ja === "unrepresentable" && jb === "unrepresentable") { c.unrep++; unrep.push(`${p.id}: ${a.join(",")}`); continue; }
  if (ja !== "ok" || jb !== "ok") { bad++; console.log(`FAIL ${p.id}\n  ${ja !== "ok" ? `ref ${ja}` : `crate ${jb}`}\n${dump ? "" : `  ${p.files["/s/main.rx"].split("\n").find(l => l.includes("onClick") || l.includes("effect (")) ?? ""}\n`}`); continue; }
  c.ok++;
}
// the judge can fail: a program that must be accepted is not "refused" for it, nor the other way round
{ const acc = picked.find(p => p.expect === "accept"), ref = picked.find(p => p.expect === "refuse");
  if (acc && judge("refuse", acc.code, refCodes(acc)) === "ok") { bad++; console.log("FAIL the judge: a program that is accepted passed as one that must be refused"); }
  if (ref && judge("accept", ref.code, refCodes(ref)) === "ok" && !UNREP.has(refCodes(ref)[0])) { bad++; console.log("FAIL the judge: a program that is refused passed as one that must be accepted"); } }
// lend (N5-1): what each emitter makes of the two calls of a program both checkers accept — the kind its argument is lent
// (`__rt.lent(v$send, "send", "e", …)`, `__rt.lentOn(…, "ch.post", "l", …)`), "-" where it is given as it is
const lendPicked = filter ? lendProgs.filter(p => p.id.includes(filter)) : lendProgs;
if (lendPicked.length) {
  const { compileModules } = await import("./compile/emit.ts");
  const kindsIn = (code: string): string => (/__rt\.lent\(\s*[\w$]*\$send,\s*"send",\s*"([sedl-]*)"/.exec(code)?.[1]?.[0] ?? "-") + (/"ch\.post",\s*"([sedl-]*)"/.exec(code)?.[1]?.[0] ?? "-");
  let lowered: Map<string, string> | undefined;
  if (!refOnly) {
    const rxc = join(root, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
    const dir = mkdtempSync(join(tmpdir(), "rx-spellings-")); writeFileSync(join(dir, "in"), JSON.stringify(lendPicked.map(p => ({ id: p.id, entry: "/s/main.rx", files: p.files, conformance: true }))));
    const fd = openSync(join(dir, "in"), "r");
    try { const out = JSON.parse(execFileSync(rxc, ["lower"], { stdio: [fd, "pipe", "inherit"], maxBuffer: 1 << 30 }).toString()) as { id: string; files?: Record<string, { dom: string }>; refused?: boolean; error?: string }[]; lowered = new Map(out.map(x => [x.id, x.files ? kindsIn(Object.values(x.files).map(f => f.dom).join("\n")) : x.refused ? "refused" : `error: ${x.error}`])); }
    finally { closeSync(fd); rmSync(dir, { recursive: true, force: true }); }
  }
  const lendJudge = (expect: Prog["expect"], k: string): string => expect === "refuse" ? (/^[sedl]{2}$/.test(k) ? "ok" : `not lent (send, ch.post: ${k})`) : k === "--" ? "ok" : `lent (send, ch.post: ${k})`;
  for (const p of lendPicked) {
    const c = count.get(p.family) ?? { n: 0, ok: 0, unrep: 0 }; count.set(p.family, c); c.n++;
    const codes = refCodes(p);
    if (codes.length) { if (codes.some(x => UNREP.has(x))) { c.unrep++; unrep.push(`${p.id}: ${codes.join(",")}`); } else { bad++; console.log(`FAIL ${p.id}\n  refused by the reference checker: ${codes.join(",")}`); } continue; }
    let a: string; try { a = kindsIn(compileModules(loadModules("/s/main.rx", f => p.files[f], true)).files.get("main.mjs") ?? ""); } catch (e) { a = `error: ${(e as Error).message}`; }
    const b = lowered?.get(p.id) ?? a, ja = lendJudge(p.expect, a), jb = lendJudge(p.expect, b);
    if (a !== b) { bad++; console.log(`FAIL ${p.id}\n  the emitters differ: ref ${a} ≠ crate ${b}`); continue; }
    if (ja !== "ok") { bad++; console.log(`FAIL ${p.id}\n  ${ja}\n  ${p.files["/s/main.rx"].split("\n").find(l => l.includes("onClick")) ?? ""}`); continue; }
    c.ok++;
  }
  // (its judge can fail too)
  if (lendJudge("refuse", "--") === "ok" || lendJudge("accept", "ee") === "ok") { bad++; console.log("FAIL the lend judge passes what it must not"); }
}
// lend-callee (N6-2): the calls that lend, in what each emitter makes of the handler and the child — each with its callee's
// name: `__rt.lendFn(…, "save")`, `__rt.lendEach(…, "save", …)`, `__rt.lent(…, "pick(…)", …)`, `__rt.lentOn(…, "fns[…]", …)`
const calleePicked = filter ? calleeProgs.filter(p => p.id.includes(filter)) : calleeProgs;
if (calleePicked.length) {
  const { compileModules } = await import("./compile/emit.ts");
  // (the child's own `props.onSave(props.rows)`, in every program, named in the call's first 80 characters — a wider window
  // took a lend written just before the child's code for it, 2026-12-02; a method of a value that may be the state's,
  // `lentOn(…, "v", …)` — in every
  // program; a list's `forEach` given a local — is G's, which the runtime gives as it is to a list: not counted)
  const lendsIn = (code: string): string => [...code.matchAll(/__rt\.(lendFn|lendEach|lent|lentOn)\(/g)].filter(m => !code.slice(m.index, m.index! + 80).includes('"props.onSave"') && !(m[1] === "lentOn" && /^__rt\.lentOn\([^,]*, "[^"]*", "\??v"/.test(code.slice(m.index, m.index! + 200)))).map(m => m[1]).join(",") || "-";
  let lowered: Map<string, string> | undefined;
  if (!refOnly) {
    const rxc = join(root, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
    const dir = mkdtempSync(join(tmpdir(), "rx-spellings-")); writeFileSync(join(dir, "in"), JSON.stringify(calleePicked.map(p => ({ id: p.id, entry: "/s/main.rx", files: p.files, conformance: true }))));
    const fd = openSync(join(dir, "in"), "r");
    try { const out = JSON.parse(execFileSync(rxc, ["lower"], { stdio: [fd, "pipe", "inherit"], maxBuffer: 1 << 30 }).toString()) as { id: string; files?: Record<string, { dom: string }>; refused?: boolean; error?: string }[]; lowered = new Map(out.map(x => [x.id, x.files ? lendsIn(Object.values(x.files).map(f => f.dom).join("\n")) : x.refused ? "refused" : `error: ${x.error}`])); }
    finally { closeSync(fd); rmSync(dir, { recursive: true, force: true }); }
  }
  const calleeJudge = (expect: Prog["expect"], k: string): string => expect === "refuse" ? (k !== "-" && !k.startsWith("error") && k !== "refused" ? "ok" : `not lent: ${k}`) : k === "-" ? "ok" : `lent: ${k}`;
  for (const p of calleePicked) {
    const c = count.get(p.family) ?? { n: 0, ok: 0, unrep: 0 }; count.set(p.family, c); c.n++;
    const codes = refCodes(p);
    if (codes.length) { if (codes.some(x => UNREP.has(x))) { c.unrep++; unrep.push(`${p.id}: ${codes.join(",")}`); } else { bad++; console.log(`FAIL ${p.id}\n  refused by the reference checker: ${codes.join(",")}`); } continue; }
    let a: string; try { a = lendsIn(compileModules(loadModules("/s/main.rx", f => p.files[f], true)).files.get("main.mjs") ?? ""); } catch (e) { a = `error: ${(e as Error).message}`; }
    const b = lowered?.get(p.id) ?? a, ja = calleeJudge(p.expect, a);
    if (a !== b) { bad++; console.log(`FAIL ${p.id}\n  the emitters differ: ref ${a} ≠ crate ${b}`); continue; }
    if (ja !== "ok") { bad++; console.log(`FAIL ${p.id}\n  ${ja}\n  ${p.files["/s/main.rx"].split("\n").find(l => l.includes("onClick={() => {")) ?? ""}`); continue; }
    c.ok++;
  }
  if (calleeJudge("refuse", "-") === "ok" || calleeJudge("accept", "lendFn") === "ok") { bad++; console.log("FAIL the lend-callee judge passes what it must not"); }
}
for (const [f, c] of count) console.log(`${f}: ${c.n} programs, ${c.ok} as expected${c.unrep ? `, ${c.unrep} unrepresentable` : ""}`);
if (unrep.length) console.log(`unrepresentable (${unrep.length}): the language does not write these, so they say nothing either way\n${unrep.map(u => `  ${u}`).join("\n")}`);
console.log(`spellings: ${picked.length + lendPicked.length + calleePicked.length} programs through ${refOnly ? "the reference checker (the crate's half UNMEASURED: --ref-only)" : "both checkers"}; ${bad} failed`);
process.exit(bad ? 1 : 0);
