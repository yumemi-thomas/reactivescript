// Seeded metamorphic property tests (2026-12-15, analysis architecture round, spec/14-analysis.md §9). Where ref/equiv.ts
// is a hand-written matrix, this generates programs: a value — a JS command whose row declares `rejects(…)` (R-f-6) or a JS
// module's shared array (W-1a) — passed through a random composition of value-preserving rewrites and near neighbours
// (items, fields, copies, spreads, built-in array and iterator methods, closures, helpers, choices, records with fields
// named `call`/`apply`, Function adapters). The expected verdict is not the analysis's: the generated expression is
// evaluated by JavaScript itself, with sentinels for the imported values, under every value of the program's one source
// `on`, and the rule's question is asked of what it evaluates to:
//   R-f-6: does the handler statement answer the promise `save` returns (it is then dropped)?
//   W-1a:  is the receiver of `.reverse()` in the view the JS module's array `roles` itself?
// Each case is checked by both checkers (ref/ in a bounded worker pool, the crate by `rxc conform` in bounded batches):
// a refusal missed is a soundness failure; a valid program refused is counted, apart when only a rule of how programs are
// written refuses it (restrictions.ts), and the fixed run's counts are a ceiling (`CEILING`); any other diagnostic means
// the generator wrote an invalid program; the crate must agree with ref/ (codes, messages, lines, signatures).
//
// Usage: node --experimental-strip-types ref/props.ts [--cases N] [--seed S] [--case 0xSEED] [--only rf6|w1a]
//   PROPS_SEED / PROPS_CASES env as the flags; NO_BUILD=1 skips cargo; RXC=<binary> checks another crate build's verdicts
//   alone (a before/after control: parity is not asked of it); VERBOSE=1 prints every case; WORKERS=n (default ≤ 4).
// A failing case prints its case seed: `--case 0x…` reruns that one program. Regression probes (the Astra review's and
// every case seed recorded in ref/props-regressions.json) run on every invocation.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { explains, isRestriction, restricted } from "./restrictions.ts";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const root = fileURLToPath(new URL("..", import.meta.url));

// ---------------------------------------------------------------- the programs' fixed modules
const API = [
  "export error Refused",
  "export fn save(name: string): Promise<void> rejects(Refused)",
  "export fn quiet(name: string): Promise<void>",
  "export const roles: string[]",
].join("\n");
// helpers an expression may call: identity, a copy of a list, a copy of a record, a record whose `k` is written after the copy
const helpers = (d: string) => `fn same(y) => y\nfn copy(y) => [...y]\nfn rec(y) => ({ ...y })\nfn over(y) => ({ ...y, k: ${d} })`;
const jsHelpers = (d: string) => `const same = y => y, copy = y => [...y], rec = y => ({ ...y }), over = y => ({ ...y, k: ${d} });`;

// ---------------------------------------------------------------- generation
/** mulberry32: a small, well-mixed PRNG; every case has its own 32-bit seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] };
}
const caseSeed = (run: number, i: number) => (Math.imul(run ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(i + 1, 0xc2b2ae35)) >>> 0;

type Kind = "fn" | "list";
/** A rewrite of `x` (a value of the kind), with `d` a distractor of the same kind (`quiet`, `["x"]`). Every form is valid RX
 *  and valid JS with the same meaning; whether it keeps `x` or answers something else is for JavaScript to say. */
type Rewrite = { name: string; kinds?: Kind[]; f: (x: string, d: string) => string };
const REWRITES: Rewrite[] = [
  { name: "item", f: x => `[${x}][0]` },
  { name: "item at", f: x => `[${x}].at(0)` },
  { name: "last item", f: (x, d) => `[${d}, ${x}].at(-1)` },
  { name: "other last item", f: (x, d) => `[${x}, ${d}].at(-1)` },
  { name: "second item", f: (x, d) => `[${d}, ${x}][1]` },
  { name: "field", f: x => `({ k: ${x} }).k` },
  { name: "field written last", f: (x, d) => `({ k: ${d}, k: ${x} }).k` },
  { name: "field written over", f: (x, d) => `({ k: ${x}, k: ${d} }).k` },
  { name: "field of a spread", f: x => `({ ...{ k: ${x} } }).k` },
  { name: "field a spread writes last", f: (x, d) => `({ k: ${d}, ...{ k: ${x} } }).k` },
  { name: "field a spread writes over", f: (x, d) => `({ k: ${x}, ...{ k: ${d} } }).k` },
  { name: "field both arms write over", f: (x, d) => `(on ? { ...{ k: ${x} }, k: ${d} } : { ...{ k: ${x} }, k: ${d} }).k` },
  { name: "field a choice of spreads writes over", f: (x, d) => `({ k: ${x}, ...(on ? { k: ${d} } : { k: ${d} }) }).k` },
  { name: "field a choice may write", f: (x, d) => `({ k: ${x}, ...(on ? { k: ${d} } : {}) }).k` },
  { name: "field named call", f: x => `({ call: ${x} }).call` },
  { name: "field named apply", f: x => `({ apply: ${x} }).apply` },
  { name: "field named bind", f: x => `({ bind: ${x} }).bind` },
  { name: "item of a copy", f: x => `[${x}].slice()[0]` },
  { name: "item of a cut", f: (x, d) => `[${d}, ${x}].slice(1)[0]` },
  { name: "other item of a cut", f: (x, d) => `[${x}, ${d}].slice(1)[0]` },
  { name: "cut with an extra argument", f: x => `[${x}].slice(0, 1, 2)[0]` },
  { name: "item of a spread copy", f: x => `[...[${x}]][0]` },
  { name: "identity map", f: x => `[${x}].map(y => y)[0]` },
  { name: "mapped item by place", f: (x, d) => `[${d}, ${x}].map(y => y)[1]` },
  { name: "mapped to another", f: (x, d) => `[${x}].map(y => ${d})[0]` },
  { name: "mapped into a record", f: x => `[${x}].map(y => ({ c: y }))[0].c` },
  { name: "mapped into a field named call", f: x => `[${x}].map(y => ({ call: y }))[0].call` },
  { name: "item of valueOf", f: x => `[${x}].valueOf()[0]` },
  { name: "item of a concat", f: (x, d) => `[${x}].concat([${d}])[0]` },
  { name: "concatenated item", f: (x, d) => `[${d}].concat([${x}])[1]` },
  { name: "other item of a concat", f: (x, d) => `[${x}].concat([${d}])[1]` },
  { name: "reversed copy's last item", f: (x, d) => `[${x}, ${d}].toReversed()[1]` },
  { name: "reversed copy's first item", f: (x, d) => `[${x}, ${d}].toReversed()[0]` },
  { name: "item written over by with", f: (x, d) => `[${x}].with(0, ${d})[0]` },
  { name: "item written by with", f: (x, d) => `[${d}].with(0, ${x})[0]` },
  { name: "found", f: x => `[${x}].find(() => true)` },
  { name: "iterator's value", f: x => `[${x}].values().next().value` },
  { name: "entry's value", f: x => `[${x}].entries().next().value[1]` },
  { name: "choice", f: (x, d) => `(on ? ${x} : ${d})` },
  { name: "other choice", f: (x, d) => `(on ? ${d} : ${x})` },
  { name: "same both arms", f: x => `(on ? ${x} : ${x})` },
  { name: "or", f: (x, d) => `(${x} || ${d})` },
  { name: "and", f: (x, d) => `(${d} && ${x})` },
  { name: "nullish", f: x => `(null ?? ${x})` },
  { name: "helper", f: x => `same(${x})` },
  { name: "called closure", f: x => `(() => ${x})()` },
  { name: "closure given it", f: x => `((y) => y)(${x})` },
  { name: "closure given it, answering another", f: (x, d) => `((y) => ${d})(${x})` },
  { name: "item of a copying helper", f: x => `copy([${x}])[0]` },
  { name: "field of a copying helper", f: x => `rec({ k: ${x} }).k` },
  { name: "field a helper writes over", f: x => `over({ k: ${x} }).k` },
  { name: "a record's method", f: x => `({ get: () => ${x} }).get()` },
  { name: "a closure's record, written last", f: (x, d) => `(() => ({ k: ${d}, ...{ k: ${x} } }))().k` },
  // a function's own adapters: the same function, bound
  { name: "bound", kinds: ["fn"], f: x => `${x}.bind(null)` },
  // a list's own: the same list, or a copy
  { name: "valueOf", kinds: ["list"], f: x => `${x}.valueOf()` },
  { name: "spread copy", kinds: ["list"], f: x => `[...${x}]` },
  { name: "slice copy", kinds: ["list"], f: x => `${x}.slice()` },
  { name: "reversed copy", kinds: ["list"], f: x => `${x}.toReversed()` },
  { name: "filtered copy", kinds: ["list"], f: x => `${x}.filter(() => true)` },
  { name: "concat copy", kinds: ["list"], f: x => `${x}.concat([])` },
];
/** The final call of R-f-6's statement: the callee called directly or through Function.prototype. */
const CALLS = [
  (f: string) => `${f}("a")`,
  (f: string) => `${f}.call(null, "a")`,
  (f: string) => `${f}.apply(null, ["a"])`,
  (f: string) => `${f}.bind(null)("a")`,
];

type Gen = { kind: Kind; expr: string; shape: string[]; where: "view" | "handler"; alias?: boolean; x?: Extended };
function generate(seed: number, only?: Kind): Gen {
  const r = rng(seed);
  const kind: Kind = only ?? (r.next() < 0.5 ? "fn" : "list");
  const [x0, d] = kind === "fn" ? ["save", "quiet"] : ["roles", `["x"]`];
  const depth = 1 + r.int(3);
  let e = x0; const shape: string[] = [];
  for (let i = 0; i < depth; i++) {
    const w = r.pick(REWRITES.filter(w => !w.kinds || w.kinds.includes(kind)));
    e = w.f(e, d); shape.push(w.name);
  }
  if (kind === "fn") { const c = r.int(CALLS.length); e = CALLS[c](e); shape.push(["call", ".call", ".apply", ".bind()"][c]); }
  // sometimes the whole value through a function of the component first (W-1a in the view; not an equation, whose value is
  // reactive state of its own, which W-1a refuses to change in place whatever it holds)
  const alias = r.next() < 0.2;
  return { kind, expr: e, shape, where: kind === "fn" ? "handler" : "view", alias };
}
function program(g: Gen): string {
  if (g.kind === "fn") {
    // the callee through an equation: everything but the final call form
    return `import { save, quiet } from "./api.js"
${helpers("quiet")}
export default component App() {
  source note := ""
  source on := true
  <button onClick={() => { ${g.expr}; note := "x" }}>{note}</button>
}`;
  }
  return `import { roles } from "./api.js"
${helpers(`["x"]`)}
export default component App() {
  source on := true
  ${g.alias ? `fn pick() => ${g.expr}\n  ` : ""}<p>{${g.alias ? "pick()" : g.expr}.reverse().join(", ")}</p>
}`;
}
/** What JavaScript says: under each value of `on`, is the rule's value the import itself? */
function expected(g: Gen): { want: string | null; error?: string } {
  const hits: boolean[] = [];
  for (const on of [true, false]) {
    try {
      if (g.kind === "fn") {
        const TOKEN = {};
        const f = new Function("on", `const save = () => TOKEN_SAVE, quiet = () => ({});\n${jsHelpers("quiet")}\nreturn ${g.expr};`.replace("TOKEN_SAVE", "this"));
        hits.push(f.call(TOKEN, on) === TOKEN);
      } else {
        const ROLES = ["r1", "r2"];
        const f = new Function("on", "roles", `${jsHelpers(`["x"]`)}\nreturn ${g.expr};`);
        hits.push(f(on, ROLES) === ROLES);
      }
    } catch (e) { return { want: null, error: `JavaScript threw: ${(e as Error).message}` }; }
  }
  return { want: hits.some(Boolean) ? (g.kind === "fn" ? "REJECTION_DROPPED" : "MUTATION_IN_PLACE") : null };
}

// ---------------------------------------------------------------- the extended generator (2026-12-15, soundness round)
// `--extended`: the forms the review's 436 probes found the analysis blind to, which the generator above never wrote —
// statements that change a local list in place before it is read, two items of one source tested in turn (identity, not
// text), declarations that may be undefined, Function.prototype's own read off a function, a built-in given another
// `this`, iterators spread — and more rules and places: IO_IN_REACTIVE in the view, a promise handled in an action
// (always valid), W-1a in a handler. The callee or the list is used in place, through a function of the module, or
// through an exported function of another module. A separate generator: the seeds above keep their programs.
type Final = "rf6" | "handled" | "io" | "w1a" | "w1a-handler";
type Extended = { final: Final; pre: string; call: number; wrap: "local" | "fn" | "module" };
const API2 = [...API.split("\n"),
  "export const maybe: ((name: string) => Promise<void>) | undefined", "export const maybeList: string[] | undefined",
  "export fn log(msg: string): void", "export pure fn calm(msg: string): string"].join("\n");
const IMPORTS2 = `import { save, quiet, roles, maybe, maybeList, log, calm } from "./api.js"`;
const FOCUSED: Rewrite[] = [
  { name: "optional slice", kinds: ["list"], f: x => `(maybeList?.slice() ?? ${x})` },
  { name: "optional bind", kinds: ["fn"], f: x => `(maybe?.bind(null) ?? ${x})` },
  { name: "optional index", f: x => `[${x}]?.[0]` },
  { name: "flat two levels", f: x => `[[[${x}]]].flat(2)[0]` },
];
const EXTRA: Rewrite[] = [
  { name: "independent indexes", f: (x, d) => `(flags[0] ? (flags[1] ? ${d} : ${x}) : ${d})` },
  { name: "independent indexes, the other", f: (x, d) => `(flags[0] ? (flags[1] ? ${x} : ${d}) : ${d})` },
  { name: "correlated twice", f: (x, d) => `(on ? (on ? ${x} : ${d}) : ${x})` },
  { name: "optional or", kinds: ["fn"], f: x => `(maybe || ${x})` },
  { name: "optional nullish", kinds: ["list"], f: x => `(maybeList ?? ${x})` },
  { name: "nested adapter", kinds: ["fn"], f: x => `${x}.call.bind(${x}, null)` },
  { name: "bound twice", kinds: ["fn"], f: x => `${x}.bind(null).bind(null)` },
  { name: "Function.prototype read off another", kinds: ["fn"], f: (x, d) => `${d}.bind.call(${x}, null)` },
  { name: "a built-in given another this", kinds: ["fn"], f: (x, d) => `[${d}].at.call([${x}], 0)` },
  { name: "a list's valueOf given it", kinds: ["list"], f: x => `[].valueOf.call(${x})` },
  { name: "iterator spread", f: x => `[...[${x}].values()][0]` },
  { name: "entries spread", f: (x, d) => `[...[${d}, ${x}].entries()][1][1]` },
  { name: "reversed copy's first item", f: (x, d) => `[${d}, ${x}].toReversed()[0]` },
];
/** A statement that puts the value in a local list, in place, before the list is read: [statement, the read]. */
const STMTS: { name: string; f: (x: string, d: string, n: string) => [string, string] }[] = [
  { name: "pushed", f: (x, d, n) => [`let ${n} = [${d}]; ${n}.push(${x});`, `${n}[1]`] },
  { name: "pushed, the other", f: (x, d, n) => [`let ${n} = [${x}]; ${n}.push(${d});`, `${n}[1]`] },
  { name: "unshifted", f: (x, d, n) => [`let ${n} = [${d}]; ${n}.unshift(${x});`, `${n}[0]`] },
  { name: "filled", f: (x, d, n) => [`let ${n} = [${d}, ${d}]; ${n}.fill(${x});`, `${n}[1]`] },
  { name: "reversed in place", f: (x, d, n) => [`let ${n} = [${x}, ${d}]; ${n}.reverse();`, `${n}[1]`] },
  { name: "spliced in", f: (x, d, n) => [`let ${n} = [${d}]; ${n}.splice(0, 1, ${x});`, `${n}[0]`] },
  { name: "copied within", f: (x, d, n) => [`let ${n} = [${x}, ${d}]; ${n}.copyWithin(1, 0);`, `${n}[1]`] },
  { name: "read before the change", f: (x, d, n) => [`let ${n} = [${d}]; let ${n}r = ${n}; ${n}.fill(${x});`, `${n}r[0]`] },
];
function generate2(seed: number, recorded = false): Gen {
  const r = rng(seed);
  const final = r.pick<Final>(["rf6", "rf6", "handled", "io", "w1a", "w1a-handler"]);
  const kind: Kind = final === "w1a" || final === "w1a-handler" ? "list" : "fn";
  // W-1a refuses changing a JS module's value only in reactive scope; in a handler it is reactive state that it guards
  const [x0, d] = final === "io" ? ["log", "calm"] : kind === "fn" ? ["save", "quiet"] : [final === "w1a-handler" ? "src" : "roles", `["x"]`];
  const inHandler = final !== "io" && final !== "w1a";
  const depth = 1 + r.int(4);
  let e = x0; const shape: string[] = [], pre: string[] = [];
  for (let i = 0; i < depth; i++) {
    if (inHandler && r.next() < 0.25) { const st = r.pick(STMTS); const [p, read] = st.f(e, d, `s${i}`); pre.push(p); e = read; shape.push(st.name); continue; }
    const w = r.pick([...REWRITES, ...EXTRA, ...(recorded ? [] : FOCUSED)].filter(w => !w.kinds || w.kinds.includes(kind)));
    e = w.f(e, d); shape.push(w.name);
  }
  const call = kind === "fn" ? r.int(CALLS.length) : 0;
  // a list read through statements stays where they are; the rest may move to a function of the module, or of another
  const wrap = pre.length ? "local" : r.pick(["local", "local", "fn", "module"] as const);
  shape.push(final, wrap);
  return { kind, expr: e, shape, where: inHandler ? "handler" : "view", x: { final, pre: pre.join(" "), call, wrap } };
}
function files2(g: Gen): Record<string, string> {
  const x = g.x!;
  const use = x.wrap === "local" ? g.expr : "pick(on, flags, src)";
  const at = x.final === "rf6" || x.final === "handled" || x.final === "io" ? CALLS[x.call](use) : use;
  const body = x.final === "rf6" ? `<button onClick={() => {\n    ${x.pre}\n    ${at};\n    note := "x"\n  }}>{note}</button>`
    : x.final === "handled" ? `action go() {\n    ${x.pre}\n    try { await ${at} } catch (err) { note := "e" }\n  }\n  <button onClick={go}>{note}</button>`
    : x.final === "io" ? `<p>{${at} ? "a" : "b"}</p>`
    : x.final === "w1a" ? `<p>{${at}.reverse().join(", ")}</p>`
    : `<button onClick={() => {\n    ${x.pre}\n    ${at}.reverse();\n    note := "x"\n  }}>{note}</button>`;
  const d = g.kind === "fn" ? (x.final === "io" ? "calm" : "quiet") : `["x"]`;
  const lib = `${IMPORTS2}\n${helpers(d)}\nexport fn pick(on, flags, src) => ${g.expr}\n`;
  const main = `${IMPORTS2}\n${x.wrap === "module" ? `import { pick } from "./lib.rx"\n` : helpers(d) + "\n"}${x.wrap === "fn" ? `fn pick(on, flags, src) => ${g.expr}\n` : ""}export default component App() {
  source note := ""
  source on := true
  source flags := [true, false]
  source src := ["s"]
  ${body}
}`;
  return { "/app/api.d.rx": API2, "/app/main.rx": main, ...(x.wrap === "module" && { "/app/lib.rx": lib }) };
}
/** What JavaScript says of the extended program: the import reached (save answered, roles changed, log called) under any
 *  value of `on`; a handled promise is never dropped. */
function expected2(g: Gen): { want: string | null; error?: string } {
  const x = g.x!;
  if (x.final === "handled") return { want: null };
  const d = g.kind === "fn" ? (x.final === "io" ? "calm" : "quiet") : `["x"]`;
  let hit = false;
  // `on` and `flags` are sources: any value they may take
  for (const [on, flags] of [true, false].flatMap(on => [[true, true], [true, false], [false, true], [false, false]].map(fl => [on, fl] as const))) {
    try {
      const ROLES = ["r1", "r2"], SRC = ["s"], TOKEN = {}, logged = { n: 0 };
      const at = x.final === "rf6" || x.final === "io" ? CALLS[x.call](`(${g.expr})`) : g.expr;
      const f = new Function("on", "flags", "src", "roles", "maybe", "maybeList", "log", "calm",
        `const save = () => THIS, quiet = () => ({});\n${jsHelpers(d)}\n${x.pre}\nreturn ${at};`.replace("THIS", "this"));
      // Also exercise the taken optional chain. Neither optional input
      // aliases the rejecting function or the observed list in this run.
      for (const present of [false, true]) {
        const got = f.call(TOKEN, on, flags, SRC, ROLES, present ? () => ({}) : undefined, present ? ["local"] : undefined, () => { logged.n++; }, () => "c");
        hit ||= x.final === "rf6" ? got === TOKEN : x.final === "io" ? logged.n > 0 : got === (x.final === "w1a-handler" ? SRC : ROLES);
      }
    } catch (e) { return { want: null, error: `JavaScript threw: ${(e as Error).message}` }; }
  }
  return { want: hit ? { rf6: "REJECTION_DROPPED", io: "IO_IN_REACTIVE", w1a: "MUTATION_IN_PLACE", "w1a-handler": "MUTATION_IN_PLACE" }[x.final as "rf6"] : null };
}

// ---------------------------------------------------------------- the Astra review's probes (2026-12-15), always run
type Probe = { id: string; kind: Kind; expr: string };
const PROBES: Probe[] = [
  ...[
    `({ call: save }).call("a")`, `({ apply: save }).apply("a")`, `[save].map(x => ({ call: x }))[0].call("a")`,
    `[save].valueOf()[0]("a")`, `[save].entries().next().value[1]("a")`, `[save].slice(0, 1, 2)[0]("a")`,
    `[save, quiet].toReversed()[0]("a")`, `[save].with(0, quiet)[0]("a")`, `[save].concat([quiet])[1]("a")`,
    `(on ? { ...{ k: save }, k: quiet } : { ...{ k: save }, k: quiet }).k("a")`,
    `({ k: save, ...(on ? { k: quiet } : { k: quiet }) }).k("a")`,
    `save.call(null, "a")`, `save.apply(null, ["a"])`, `({ apply: quiet }).apply("a")`,
  ].map(expr => ({ id: `astra R-f-6: ${expr}`, kind: "fn" as const, expr })),
  ...[
    `roles.valueOf()`, `[roles].values().next().value`, `[roles].entries().next().value[1]`, `[roles].valueOf()[0]`,
    `[roles].slice(0, 1, 2)[0]`, `[roles].map(x => ({ r: x }))[0].r`, `[roles, ["x"]].toReversed()[0]`,
    `[roles].with(0, ["x"])[0]`, `[roles].concat([["x"]])[1]`,
    `(on ? { ...{ k: roles }, k: ["x"] } : { ...{ k: roles }, k: ["y"] }).k`, `({ k: roles, ...(on ? { k: ["x"] } : { k: ["y"] }) }).k`,
  ].map(expr => ({ id: `astra W-1a: ${expr}`, kind: "list" as const, expr })),
];

// ---------------------------------------------------------------- checking
type Req = { id: string; entry: string; files: Record<string, string>; spa: boolean };
type Case = { id: string; seed?: number; gen: Gen; program: string; files: Record<string, string>; want: string | null; error?: string };
const verdictOf = (ds: { code: string }[]) => ds.length ? [...new Set(ds.map(d => d.code))].sort().join(",") : "accepted";

/** The fixed run's valid programs refused wrongly, and refused for how they are written. */
const CEILING = { refused: 42, written: 156 };   // 43 → 42 (2026-12-18, follow-ups 3: one fewer refused wrongly)
if (!isMainThread) {
  // a ref/ checker: one program at a time, its answer what both checkers are compared on
  const { loadModules } = await import("./src/modules.ts");
  const { checkModules } = await import("./src/check.ts");
  const { printSignature } = await import("./src/signature.ts");
  parentPort!.on("message", (r: Req) => {
    try {
      const set = loadModules(r.entry, p => r.files[p]);
      const checked = checkModules(set, r.spa);
      parentPort!.postMessage({ id: r.id, diags: checked.diags.map((d: any) => ({ code: d.code, rule: d.rule, line: d.line, msg: d.msg ?? d.message })), sigs: Object.fromEntries(set.order.map((p: string) => [p, printSignature(checked.sigs.get(p)!)])) });
    } catch (e) { parentPort!.postMessage({ id: r.id, threw: String((e as Error).message ?? e) }); }
  });
} else await main();

async function main() {
  const argv = process.argv.slice(2);
  const flag = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const runSeed = Number(flag("--seed") ?? process.env.PROPS_SEED ?? 20261215) >>> 0;
  const count = Number(flag("--cases") ?? process.env.PROPS_CASES ?? 400);
  const only = flag("--only") === "rf6" ? "fn" : flag("--only") === "w1a" ? "list" : undefined;
  const one = flag("--case");
  const extended = argv.includes("--extended") || !!process.env.PROPS_EXTENDED;
  const verbose = !!process.env.VERBOSE;
  const recorded = (key: "seeds" | "extended"): number[] => { try { return (JSON.parse(readFileSync(join(root, "ref/props-regressions.json"), "utf8"))[key] ?? []).map((s: string) => Number(s) >>> 0); } catch { return []; } };
  const regressions = recorded(extended ? "extended" : "seeds");

  const cases: Case[] = [];
  const addGen = (id: string, gen: Gen, seed?: number) => {
    const x = gen.x ? expected2(gen) : expected(gen);
    const fs = gen.x ? files2(gen) : { "/app/api.d.rx": API, "/app/main.rx": program(gen) };
    cases.push({ id, seed, gen, program: fs["/app/main.rx"], files: fs, want: x.want, error: x.error });
  };
  if (one) { const s = Number(one) >>> 0; addGen(`case 0x${s.toString(16)}`, extended ? generate2(s, regressions.includes(s)) : generate(s, only), s); }
  else if (extended) {
    for (const s of regressions) addGen(`regression 0x${s.toString(16)}`, generate2(s, true), s);
    for (let i = 0; i < count; i++) { const s = caseSeed(runSeed, i); addGen(`case 0x${s.toString(16)}`, generate2(s), s); }
  }
  else {
    for (const p of PROBES) addGen(p.id, { kind: p.kind, expr: p.expr, shape: ["probe"], where: p.kind === "fn" ? "handler" : "view" });
    for (const s of regressions) addGen(`regression 0x${s.toString(16)}`, generate(s, only), s);
    for (let i = 0; i < count; i++) { const s = caseSeed(runSeed, i); addGen(`case 0x${s.toString(16)}`, generate(s, only), s); }
  }
  const reqs: Req[] = cases.map(c => ({ id: c.id, entry: "/app/main.rx", files: c.files, spa: true }));

  // the crate: bounded batches, each with a deadline; a batch that runs out is rerun case by case
  const other = process.env.RXC;
  if (!process.env.NO_BUILD && !other) execFileSync("cargo", ["build", "--release", "--quiet", "--bin", "rxc"], { cwd: join(root, "compiler"), stdio: "inherit" });
  const bin = other ?? join(root, "compiler/target/release/rxc");
  const crate = new Map<string, any>();
  const conform = (batch: Req[], ms: number) => {
    const r = spawnSync(bin, ["conform"], { input: JSON.stringify(batch), maxBuffer: 1 << 28, timeout: ms, killSignal: "SIGKILL" });
    if (r.status !== 0 || r.error) return null;
    return JSON.parse(r.stdout.toString()) as any[];
  };
  for (let i = 0; i < reqs.length; i += 40) {
    const batch = reqs.slice(i, i + 40);
    const got = conform(batch, 120_000);
    if (got) { for (const x of got) crate.set(x.id, x); continue; }
    for (const r of batch) { const g = conform([r], 20_000); crate.set(r.id, g ? g[0] : { timeout: true }); }
  }

  // ref/: a pool of workers, each with a heap limit; a case that runs out of time or memory is a failure, the worker replaced
  const refs = new Map<string, any>();
  const workers = Math.max(1, Math.min(Number(process.env.WORKERS ?? 4), availableParallelism() - 1));
  const queue = [...reqs];
  await Promise.all(Array.from({ length: workers }, async () => {
    let w: Worker | null = null;
    const fresh = () => new Worker(new URL(import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 1024, stackSizeMb: 16 } });
    for (let r = queue.shift(); r; r = queue.shift()) {
      w ??= fresh();
      const req = r;
      const ans = await new Promise<any>(res => {
        const t = setTimeout(() => { res({ id: req.id, threw: "timeout (20 s)" }); }, 20_000);
        const done = (x: any) => { clearTimeout(t); w!.off("message", done); w!.off("error", fail); res(x); };
        const fail = (e: Error) => { clearTimeout(t); w!.off("message", done); res({ id: req.id, threw: `worker: ${e.message}` }); };
        w!.on("message", done); w!.once("error", fail);
        w!.postMessage(req);
      });
      if (ans.threw) { await w.terminate(); w = null; }
      refs.set(req.id, ans);
    }
    await w?.terminate();
  }));

  // counted per case (a case both checkers fail once)
  const missedSet = new Set<string>(), refusedSet = new Set<string>(), invalidSet = new Set<string>();
  let parity = 0;
  // refused by a rule of how a program is written (restrictions.ts): a valid one, and an unsafe one no other rule refused
  const writtenSet = new Set<string>(), coveredSet = new Set<string>();
  const failures: string[] = [];
  for (const c of cases) {
    const want = c.want ?? "accepted";
    const ref = refs.get(c.id), have = crate.get(c.id) ?? {};
    const rv = ref?.threw ? `threw: ${ref.threw}` : verdictOf(ref?.diags ?? []);
    const cv = have.timeout ? "timeout" : have.panic !== undefined ? `panic: ${have.panic}` : verdictOf(have.diags ?? []);
    const problems: string[] = [];
    // the program is valid (JavaScript evaluated it): a code that says it is not (parse, binding, types) is the generator's
    // fault; any other code is a refusal — the rule's own where JavaScript reaches the import, else a valid program refused
    const INVALID = /PARSE|UNBOUND|UNKNOWN|TYPE|NOT_EXPORTED|MODULE_NOT_FOUND|ARITY/;
    const judge = (who: string, v: string, ds: { code: string; rule?: string }[]) => {
      if (v === want) return;
      if (c.error || !/^[A-Z_,]+$|^accepted$/.test(v) || INVALID.test(v)) { invalidSet.add(c.id); problems.push(`${who}: ${v} (an invalid program or a crash${c.error ? `; ${c.error}` : ""})`); return; }
      const codes = v === "accepted" ? [] : v.split(",");
      const text = Object.entries(c.files).filter(([p]) => p.endsWith(".rx") && !p.endsWith(".d.rx")).map(([, t]) => t).join("\n");
      const odd = ds.filter(d => !explains(d, text));
      if (odd.length) { invalidSet.add(c.id); problems.push(`${who}: ${odd.map(d => d.code).join(",")}, and nothing in the program it speaks of`); return; }
      const written = restricted(ds);
      if (want !== "accepted" && written) { coveredSet.add(c.id); return; }
      if (want === "accepted" && written) { writtenSet.add(c.id); return; }
      if (want !== "accepted" && !codes.includes(want)) { missedSet.add(c.id); problems.push(`${who}: ${v}, but JavaScript reaches the import (missed ${want})`); }
      const extra = [...new Set(ds.filter(d => d.code !== want && !isRestriction(d)).map(d => d.code))];
      if (extra.length) { refusedSet.add(c.id); problems.push(`${who}: ${extra.join(",")}${want === "accepted" ? ", but JavaScript never reaches the import" : " besides the rule's own"} (a valid program refused)`); }
    };
    if (!other) judge("ref", rv, ref?.diags ?? []);
    judge("crate", cv, have.diags ?? []);
    if (!other && ref && !ref.threw && !have.timeout && have.panic === undefined) {
      const a = JSON.stringify((ref.diags ?? []).map((d: any) => [d.code, d.line, d.msg]));
      const b = JSON.stringify((have.diags ?? []).map((d: any) => [d.code, d.line, d.msg ?? d.message]));
      if (a !== b) { parity++; problems.push(`parity: ref ${a.slice(0, 300)} ≠ crate ${b.slice(0, 300)}`); }
    }
    if (!other && ref && !ref.threw && !have.timeout && have.panic === undefined) {
      for (const path of Object.keys(ref.sigs)) {
        if (ref.sigs[path] !== have.sigs?.[path]) { parity++; problems.push(`signature parity: ${path}`); }
      }
    }
    if (problems.length) failures.push(`FAIL ${c.id} [${c.gen.shape.join(" → ")}]${c.seed !== undefined ? ` (rerun: --case 0x${c.seed.toString(16)}${extended ? " --extended" : ""})` : ""}\n  ${c.gen.x?.pre ? `${c.gen.x.pre} ` : ""}${c.gen.expr}\n  expected ${want}\n  ${problems.join("\n  ")}${verbose ? `\n${Object.entries(c.files).filter(([p]) => p !== "/app/api.d.rx").map(([p, t]) => `// ${p}\n${t}`).join("\n")}` : ""}`);
    else if (verbose) console.log(`ok   ${c.id}: ${want}  ${c.gen.expr}`);
  }
  for (const f of failures) console.log(f);
  const n = cases.length;
  console.log(`\n${n - failures.length}/${n} generated programs (seed ${runSeed}, ${extended ? `${count} extended cases + ${regressions.length} regressions` : `${count} cases + ${PROBES.length} probes + ${regressions.length} regressions`}${other ? `, crate ${other} alone` : ""}): ` +
    `${missedSet.size} with a refusal missed, ${refusedSet.size} with a valid program refused wrongly, ${writtenSet.size} refused for how it is written (restrictions.ts), ${coveredSet.size} unsafe ones refused by such a rule alone, ${invalidSet.size} invalid or crashed, ${parity} parity differences`);
  // Random compositions reach forms the checker answers conservatively: a valid program refused is printed and counted, and
  // the fixed run's two counts are a ceiling (a precision lost is a change made on purpose: spec/14-analysis.md §9.6). A
  // refusal missed, a crash and a parity difference are failures whatever the seed.
  const fixed = !extended && !one && !only && !other && runSeed === 20261215 && count === 400;
  const over = fixed && (refusedSet.size > CEILING.refused || writtenSet.size > CEILING.written);
  if (over) console.log(`more valid programs refused than the ceiling (${JSON.stringify(CEILING)})`);
  if (fixed && !over && (refusedSet.size < CEILING.refused || writtenSet.size < CEILING.written)) console.log(`fewer valid programs refused than the ceiling (${JSON.stringify(CEILING)}): lower it`);
  const hard = missedSet.size + invalidSet.size + parity + (over ? 1 : 0);
  process.exit(hard ? 1 : 0);
}
