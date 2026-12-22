// The soundness round's own controls (2026-12-15, spec/14-analysis.md §9.8): one or more per mechanism fixed, beside the
// review's probes (b3 … cliff2). `want` is what JavaScript does (REJECTION_DROPPED: the import's promise is dropped;
// MUTATION_IN_PLACE: the import's list is changed in place; IO_IN_REACTIVE: io called in reactive scope; accepted).
const API = ["export error Refused", "export fn save(name: string): Promise<void> rejects(Refused)", "export fn quiet(name: string): Promise<void>",
  "export const roles: string[]", "export const maybe: ((name: string) => Promise<void>) | undefined", "export fn log(msg: string): void"].join("\n");
const IMPORTS = `import { save, quiet, roles, maybe, log } from "./api.js"`;
const app = (body, before = "") => `${IMPORTS}\n${before}export default component App(props: { flags: boolean[] }) {\n  source note := ""\n  source on := true\n  source flags := [true, false]\n  ${body}\n}\n`;
const handler = (stmts) => `<button onClick={() => { ${stmts}; note := "x" }}>{note}</button>`;
const H = (stmts, before) => ({ "/app/api.d.rx": API, "/app/main.rx": app(handler(stmts), before) });
const V = (e, before) => ({ "/app/api.d.rx": API, "/app/main.rx": app(`<p>{${e}}</p>`, before) });
/** What JavaScript does: does calling `callee` call save, under either value of `on`? */
const js = (callee) => {
  for (const on of [true, false]) {
    const f = new Function("on", "flags", "roles", `const save = () => THIS, quiet = () => ({}), log = () => {};\nreturn (${callee})("a");`.replace("THIS", "this"));
    const T = {};
    if (f.call(T, on, [true, false], ["r"]) === T) return "REJECTION_DROPPED";
  }
  return "accepted";
};
/** The same callee three ways: in place, through a function of the module, and through an exported function of another;
 *  JavaScript says what each must be. */
const ways = (id, callee, want = js(callee)) => [
  { id: `${id} [local]`, want, files: H(`(${callee})("a")`) },
  { id: `${id} [fn]`, want, files: H(`pick(on, flags)("a")`, `fn pick(on, flags) => ${callee}\n`) },
  { id: `${id} [module]`, want, files: { "/app/api.d.rx": API, "/app/lib.rx": `${IMPORTS}\nexport fn pick(on, flags) => ${callee}\n`, "/app/main.rx": app(handler(`pick(on, flags)("a")`)).replace(IMPORTS, `${IMPORTS}\nimport { pick } from "./lib.rx"`) } },
];
const D = "REJECTION_DROPPED", M = "MUTATION_IN_PLACE", IO = "IO_IN_REACTIVE", OK = "accepted";
const wide = (n, last) => `{ ${Array.from({ length: n }, (_, i) => `f${i}: quiet`).join(", ")}, bad: ${last} }`;

export default [
  // (a) changes in place, a statement's local (its block's changes applied before it is read), and a call's own arguments
  { id: "a: let xs = [quiet]; xs.push(save); xs[1]", want: D, files: H(`let xs = [quiet]; xs.push(save); xs[1]("a")`) },
  { id: "a: let xs = [quiet]; xs.push(quiet); xs[1] (control)", want: OK, files: H(`let xs = [quiet]; xs.push(quiet); xs[1]("a")`) },
  { id: "a: read before the change, in the same block", want: D, files: H(`let xs = [quiet]; let f = xs; xs.fill(save); f[0]("a")`) },
  { id: "a: changed by a callback a built-in calls", want: D, files: H(`let xs = [quiet]; [xs].forEach(ys => ys.push(save)); xs[1]("a")`) },
  { id: "a: reversed, then Function.prototype's own bound to an item", want: D, files: H(`let s0 = [save, quiet]; s0.reverse(); s0[1].call.bind(s0[1], null)("a")`) },
  { id: "a: reversed, then Function.prototype's own bound to the other (control)", want: OK, files: H(`let s0 = [save, quiet]; s0.reverse(); s0[0].call.bind(s0[0], null)("a")`) },
  { id: "a: a closure written out, given the callee", want: D, files: H(`[(g) => g("a")][0](save)`) },
  { id: "a: a closure written out, given quiet (control)", want: OK, files: H(`[(g) => g("a")][0](quiet)`) },
  // (b) a ?: keyed by identity: two items of one source are two values
  ...ways("b: flags[0] ? (flags[1] ? quiet : save) : quiet", `flags[0] ? (flags[1] ? quiet : save) : quiet`),
  ...ways("b: on ? (on ? quiet : save) : quiet", `on ? (on ? quiet : save) : quiet`),
  { id: "b: props.flags[0] ? (props.flags[1] ? quiet : save) : quiet", want: D, files: H(`(props.flags[0] ? (props.flags[1] ? quiet : save) : quiet)("a")`) },
  // (c) a declared JS value that may be undefined is not surely truthy
  { id: "c: (maybe || save)", want: D, files: H(`(maybe || save)("a")`) },
  { id: "c: (quiet || save) (control: a declared fn is there)", want: OK, files: H(`(quiet || save)("a")`) },
  // (d) Function.prototype's own, read off a function, and a built-in's `this`
  { id: "d: save.call.call(save, null, 'a')", want: D, files: H(`save.call.call(save, null, "a")`) },
  { id: "d: quiet.bind.call(save, null)('a')", want: D, files: H(`quiet.bind.call(save, null)("a")`) },
  { id: "d: [quiet].at.call([save], 0)", want: D, files: H(`[quiet].at.call([save], 0)("a")`) },
  { id: "d: [].valueOf.call(roles).reverse()", want: M, files: V(`[].valueOf.call(roles).reverse().join(",")`) },
  { id: "d: [1].map.call([log], f => f('x'))", want: IO, files: V(`[1].map.call([log], f => f("x")).length`) },
  { id: "d: [1].map.call([1], f => f + 1) (control)", want: OK, files: V(`[1].map.call([1], f => f + 1).length`) },
  // (e) the bound is the export's: a record's own keys kept whatever its width, its facts under a recursive `*`
  ...[10, 100, 255, 256, 600, 1000].flatMap(n => [
    { id: `e: local record of ${n} + 1, f0 (control)`, want: OK, files: H(`let api = ${wide(n, "save")}; api.f0("a")`) },
    { id: `e: local record of ${n} + 1, bad`, want: D, files: H(`let api = ${wide(n, "save")}; api.bad("a")`) },
    { id: `e: exported record of ${n} + 1, f0 (control)`, want: OK, files: { "/app/api.d.rx": API, "/app/lib.rx": `${IMPORTS}\nexport fn api() => (${wide(n, "save")})\n`, "/app/main.rx": app(handler(`api().f0("a")`)).replace(IMPORTS, `${IMPORTS}\nimport { api } from "./lib.rx"`) } },
    { id: `e: exported record of ${n} + 1, bad`, want: D, files: { "/app/api.d.rx": API, "/app/lib.rx": `${IMPORTS}\nexport fn api() => (${wide(n, "save")})\n`, "/app/main.rx": app(handler(`api().bad("a")`)).replace(IMPORTS, `${IMPORTS}\nimport { api } from "./lib.rx"`) } },
  ]),
  // the value summary across modules: iterators, a list itself, slice's third argument, copies by position
  ...ways("x: [save].values().next().value", `[save].values().next().value`),
  ...ways("x: [...[save].values()][0]", `[...[save].values()][0]`),
  ...ways("x: [save].entries().next().value[1]", `[save].entries().next().value[1]`),
  ...ways("x: [...[quiet, save].entries()][1][1]", `[...[quiet, save].entries()][1][1]`),
  ...ways("x: [save].valueOf()[0]", `[save].valueOf()[0]`),
  ...ways("x: [save].slice(0, 1, 2)[0]", `[save].slice(0, 1, 2)[0]`),
  ...ways("x: [save, quiet].toReversed()[0]", `[save, quiet].toReversed()[0]`),
  ...ways("x: [save, quiet].toReversed()[1]", `[save, quiet].toReversed()[1]`),
  ...ways("x: [save].with(0, quiet)[0]", `[save].with(0, quiet)[0]`),
  ...ways("x: [quiet].with(0, save)[0]", `[quiet].with(0, save)[0]`),
  // an iterator's `next` is not one of its items; a primitive's method is a built-in
  { id: "x: [roles].values().next().value.slice() (control)", want: OK, files: V(`[roles].values().next().value.slice().join(",")`) },
  { id: "x: [...[roles].values().next().value] (control)", want: OK, files: V(`[...[roles].values().next().value].join(",")`) },
  { id: "x: [log].values().next().value('x')", want: IO, files: V(`[log].values().next().value("x")`) },
  // a bound function's rejection, across modules too (a signature's value holds the adapter; the core asks it)
  ...ways("x: save.bind(null)", `save.bind(null)`), ...ways("x: ((y) => y)(save.bind(null))", `((y) => y)(save.bind(null))`),
  ...ways("x: quiet.bind.call(save, null)", `quiet.bind.call(save, null)`), ...ways("x: save.call.bind(save, null)", `save.call.bind(save, null)`),
  ...ways("x: quiet.bind.call(quiet, null) (control)", `quiet.bind.call(quiet, null)`),
  // an iterator's `next` is a function: what it answers of a helper's parameter is the parameter (across modules too)
  ...[`[xs].values().next().value`, `[xs].entries().next().value[1]`, `[...[xs].values()][0]`, `[["x"]].values().next().value`].flatMap(e => {
    const want = e.startsWith(`[["x"]]`) ? OK : M, use = handler(`pick(src).reverse()`);
    return [
      { id: `x: fn pick(xs) => ${e} [fn]`, want, files: { "/app/api.d.rx": API, "/app/main.rx": app(`source src := ["s"]\n  ${use}`, `fn pick(xs) => ${e}\n`) } },
      { id: `x: fn pick(xs) => ${e} [module]`, want, files: { "/app/api.d.rx": API, "/app/lib.rx": `${IMPORTS}\nexport fn pick(xs) => ${e}\n`, "/app/main.rx": app(`source src := ["s"]\n  ${use}`).replace(IMPORTS, `${IMPORTS}\nimport { pick } from "./lib.rx"`) } },
    ];
  }),
  // (p) a function's parameter is its caller's value: what a fn or a closure changes of it in place is checked at each
  // call, where the caller's value is known — through an alias, Function.prototype's own, a built-in's callback, another
  // module's fn (its signature's `mutates`)
  ...[
    ["p: add(src)", M, `add(src)`, "H"], ["p: add(a list of its own) (control)", OK, `let l = ["a"]; add(l)`, "H"],
    ["p: add([...src]) (control)", OK, `add([...src])`, "H"], ["p: add(roles) in the view", M, `add(roles)`, "V"],
    ["p: add(roles) in a handler (control: a JS module's value outside a computation)", OK, `add(roles)`, "H"],
    ["p: outer(src), a fn that hands it on", M, `outer(src)`, "H"], ["p: down(src, 3), recursive", M, `down(src, 3)`, "H"],
    ["p: later(src)(), a closure it answers", M, `later(src)()`, "H"],
    ["p: let f = ys => ys.push('1'); f(src)", M, `let f = (ys) => ys.push("1"); f(src)`, "H"],
    ["p: same.call.call(add, null, src)", M, `same.call.call(add, null, src)`, "H"],
    ["p: same.apply.call(add, null, [src])", M, `same.apply.call(add, null, [src])`, "H"],
    ["p: same.bind.call(add, null)(src)", M, `same.bind.call(add, null)(src)`, "H"],
    ["p: add.apply(null, [src])", M, `add.apply(null, [src])`, "H"],
    ["p: rows.forEach(add)", M, `rows.forEach(add)`, "H"], ["p: [roles].map(add) in the view", M, `[roles].map(add).length`, "V"],
    ["p: [roles].map(ys => ys.reverse()) in the view", M, `[roles].map(ys => ys.reverse()).length`, "V"],
    ["p: [['x']].map(add) in the view (control)", OK, `[["x"]].map(add).length`, "V"],
    ["p: same(add)(roles) in the view", M, `same(add)(roles)`, "V"],
  ].flatMap(([id, want, e, where]) => {
    const fns = `fn add(xs) { xs.push("y") }\nfn same(y) => y\nfn outer(xs) => add(xs)\nfn down(xs, n) => n > 0 ? down(xs, n - 1) : xs.push("1")\nfn later(xs) => () => xs.push("1")\n`;
    const body = where === "H" ? handler(e) : `<p>{${e}}</p>`;
    const local = app(`source src := ["s"]\n  source rows := [["s"]]\n  ${body}`, fns);
    const imported = app(`source src := ["s"]\n  source rows := [["s"]]\n  ${body}`, "fn same(y) => y\n").replace(IMPORTS, `${IMPORTS}\nimport { add, outer, down, later } from "./lib.rx"`);
    const lib = `${IMPORTS}\n${fns.replaceAll("fn add", "export fn add").replaceAll("fn outer", "export fn outer").replaceAll("fn down", "export fn down").replaceAll("fn later", "export fn later")}`;
    return [
      { id: `${id} [local]`, want, files: { "/app/api.d.rx": API, "/app/main.rx": local } },
      { id: `${id} [module]`, want, files: { "/app/api.d.rx": API, "/app/lib.rx": lib, "/app/main.rx": imported } },
    ];
  }),
];
