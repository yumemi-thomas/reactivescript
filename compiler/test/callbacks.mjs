// The callback and type programs of eval/results/callback-simplify-2026-12-19 (and Fable's review of the round before it):
// each says what running it does, checked by safety.mjs in one module and through two re-exporting ones, from source and
// from printed signatures, by the crate and ref/. "unsafe" rows loop, call or keep what they must not and must be refused;
// "safe" rows are the controls beside them; "refused, conservatively" rows are fine when run: the rule does not look
// inside what it is given (docs: spec/02-computation.md C-3), and each says so here rather than going unseen.
// A row: { id, lib, names, types, top, body, files, want }: lib is the library, top and body the application's.
const C3 = ["EFFECT_WRITES_OWN_SOURCE"];
const group = (name, rows) => rows.map(r => ({ ...r, id: name + ": " + r.id }));

// what is data: a value of the type can hold no function, in any reading TypeScript lets through without an error
const w1 = () => {
// for the declared type without an error and the effect can run it (through an `any` receiver, also silent in TS).
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action call(o: any) { o() }
export action reach(o: any) { o.k() }
`;
const names = ["count", "bump", "call", "reach"];
const W = C3;
const out = [];
const run = c => `effect (count, f) { if ($0 < 4) { ${c} } }\n<p>{count}</p>`;
const given = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
const add = (id, types, t, c, want, files, extra = {}) => out.push({ id, lib, names, top: given(types, t), body: run(c), want, files, ...extra });
// --- structural types a function satisfies in TypeScript with no error
add("unsafe {} accepts a function; called through any", "", "{}", "call($1)", W);
add("unsafe object", "", "object", "call($1)", W);
add("unsafe unknown", "", "unknown", "call($1)", W);
add("unsafe { name: string } (every function has .name)", "", "{ name: string }", "call($1)", W);
add("unsafe { length: number }", "", "{ length: number }", "call($1)", W);
add("unsafe Object", "", "Object", "call($1)", W);
add("unsafe Function", "", "Function", "$1()", W);
add("unsafe VoidFunction", "", "VoidFunction", "$1()", W);
add("unsafe EventListener", "", "EventListener", "call($1)", W);
add("unsafe interface E {} (empty)", "interface E {}", "E", "call($1)", W);
add("unsafe imported { name: string }", 'import type { N } from "./types.rx"', "N", "call($1)", W, { "types.rx": "export type N = { name: string }\n" });
add("safe { id: string } given to call (function needs a cast)", "", "{ id: string }", "call($1)", []);
add("unsafe any", "", "any", "call($1)", W);
add("unsafe NonNullable<unknown>", "", "NonNullable<unknown>", "call($1)", W);
add("unsafe { toString(): string }", "", "{ toString(): string }", "call($1)", W);
add("unsafe Record<string, unknown>", "", "Record<string, unknown>", "reach($1)", W);
add("unsafe { [k: string]: any }", "", "{ [k: string]: any }", "reach($1)", W);
add("unsafe { k: unknown }", "", "{ k: unknown }", "reach($1)", W);
add("unsafe { k?: {} }", "", "{ k?: {} }", "reach($1)", W);
add("unsafe unknown[]", "", "unknown[]", "call($1[0])", W);
// --- type operators
add("unsafe typeof bump", "", "typeof bump", "$1()", W);
add("unsafe conditional type yielding a function", "type C<T> = T extends string ? () => void : number", "C<string>", "$1()", W);
add("unsafe indexed access", "type R = { k: () => void; id: string }", 'R["k"]', "$1()", W);
add("unsafe generic default", "type Box<T = () => void> = { v: T }", "Box", "$1.v()", W);
add("unsafe ReturnType", "", "ReturnType<() => () => void>", "$1()", W);
add("unsafe Array<F>", "type F = () => void", "Array<F>", "$1[0]()", W);
add("unsafe Map<string, F>", "type F = () => void", "Map<string, F>", '$1.get("a")()', W);
add("unsafe Set<F>", "type F = () => void", "Set<F>", "$1.forEach(g => g())", W);
add("unsafe Readonly<{k:F}>", "type F = () => void", "Readonly<{ k: F }>", "$1.k()", W);
add("unsafe Pick", "type R = { k: () => void; id: string }", 'Pick<R, "k">', "$1.k()", W);
add("safe Omit of the function field", "type R = { k: () => void; id: string }", 'Omit<R, "k">', "$1.id.trim()", []);
add("unsafe tuple", "type F = () => void", "[string, F]", "$1[1]()", W);
add("unsafe CustomEvent<F> detail", "type F = () => void", "CustomEvent<F>", "$1.detail()", W);
add("unsafe Id<F> identity alias", "type Id<T> = T\ntype F = () => void", "Id<F>", "$1()", W);
add("unsafe nested Box<Box<F>>", "type Box<T> = { v: T }\ntype F = () => void", "Box<Box<F>>", "$1.v.v()", W);
add("unsafe Wrap<T> = Box<T>", "type Box<T> = { v: T }\ntype Wrap<T> = Box<T>\ntype F = () => void", "Wrap<F>", "$1.v()", W);
add("safe recursive data type", "type L = { next: L | null; id: string }", "L", "$1.id.trim()", []);
add("unsafe recursive type with a function", "type L = { next: L | null; k: () => void }", "L", "$1.next.k()", W);
add("unsafe interface merged across two declarations", "interface I { id: string }\ninterface I { k(): void }", "I", "$1.k()", W);
add("unsafe constructor type", "", "new () => { k(): void }", "call($1)", W);
add("unsafe getter-like optional method", "", "{ k?(): void }", "$1.k?.()", W);
add("unsafe template/infer", "type U<T> = T extends { v: infer X } ? X : never", "U<{ v: () => void }>", "$1()", W);
add("unsafe Extract<D|F, Function>", "type F = () => void", "Extract<string | F, Function>", "$1()", W);
add("unsafe Parameters<(f: () => void) => void>[0]", "", "Parameters<(f: () => void) => void>[0]", "$1()", W);
add("unsafe Awaited<Promise<F>>", "type F = () => void", "Awaited<Promise<F>>", "$1()", W);
add("unsafe keyed mapped type", "type M = { [K in 'k']: () => void }", "M", "$1.k()", W);
add("unsafe Iterable<F>", "type F = () => void", "Iterable<F>", "[...$1][0]()", W);
// --- shadowing
add("unsafe local alias shadows a host name", "type MouseEvent = () => void", "MouseEvent", "$1()", W);
add("unsafe imported alias shadows a host name", 'import type { MouseEvent } from "./types.rx"', "MouseEvent", "$1()", W, { "types.rx": "export type MouseEvent = () => void\n" });
add("unsafe local alias shadows a builtin generic", "type Record<K, V> = () => void", "Record<string, number>", "$1()", W);
add("unsafe barrel swaps names F<->D", 'import type { D } from "./swap.rx"', "D", "$1()", W, { "types.rx": "export type F = () => void\nexport type D = { id: string }\n", "swap.rx": 'export type { F as D, D as F } from "./types.rx"\n' });
add("safe barrel swaps names (the data one)", 'import type { F } from "./swap.rx"', "F", "$1.id.trim()", [], { "types.rx": "export type F = () => void\nexport type D = { id: string }\n", "swap.rx": 'export type { F as D, D as F } from "./types.rx"\n' });
add("unsafe exported alias of an applied generic", 'import type { FB } from "./types.rx"', "FB", "$1.v()", W, { "types.rx": "type Box<T> = { v: T }\nexport type FB = Box<() => void>\n" });
add("unsafe exported alias using a private function alias", 'import type { H } from "./types.rx"', "H", "$1.v()", W, { "types.rx": "type P = () => void\nexport type H = { v: P }\n" });
add("unsafe mutual recursion across modules", 'import type { A } from "./a.rx"', "A", "$1.b.k()", W, { "a.rx": 'import type { B } from "./b.rx"\nexport type A = { b: B }\n', "b.rx": 'import type { A } from "./a.rx"\nexport type B = { a: A | null; k: () => void }\n' });
add("safe mutual recursion across modules, data", 'import type { A } from "./a.rx"', "A", "$1.b.id.trim()", [], { "a.rx": 'import type { B } from "./b.rx"\nexport type A = { b: B }\n', "b.rx": 'import type { A } from "./a.rx"\nexport type B = { a: A | null; id: string }\n' });
return out;
};

// a generic default, a conditional type, a type parameter's name, and what TypeScript infers for one (`any` stays any)
const w1b = () => {
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action call(o: any) { o() }
export source kept: ((s: string) => boolean)[] := []
export action keep(cb: (s: string) => boolean) { kept := [...kept, cb] }
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn anyOf(): any => 0
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
export fn holderS<T>(seed: T) {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
const names = ["count", "bump", "call", "kept", "keep", "pick", "anyOf", "holder", "holderS"], types = ["Item", "Change"];
const W = C3, K = ["REGION_ESCAPE"];
const out = [];
const run = c => `effect (count, f) { if ($0 < 4) { ${c} } }\n<p>{count}</p>`;
const given = (ty, t) => `${ty}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
const add = (id, ty, t, c, want, files) => out.push({ id, lib, names, types, top: given(ty, t), body: run(c), want, files });
add("unsafe generic default, imported", 'import type { Box } from "./types.rx"', "Box", "$1.v()", W, { "types.rx": "export type Box<T = () => void> = { v: T }\n" });
add("unsafe generic default any", "type Box<T = any> = { v: T }", "Box", "call($1.v)", W);
add("unsafe conditional naming a function alias in the true branch", "type F = () => void\ntype Sel<T> = T extends string ? F : number", "Sel<string>", "$1()", W);
add("unsafe conditional, imported alias", 'import type { Sel } from "./types.rx"', "Sel<string>", "$1()", W, { "types.rx": "type F = () => void\nexport type Sel<T> = T extends string ? F : number\n" });
add("unsafe conditional inline in the parameter type", "type F = () => void", "true extends true ? F : number", "$1()", W);
add("unsafe conditional with any in the true branch", "", "true extends true ? any : number", "call($1)", W);
add("unsafe conditional with the function alias in the false branch", "type F = () => void\ntype Sel<T> = T extends string ? number : F", "Sel<number>", "$1()", W);
// a fn's type parameter that shadows an imported data type / a local data alias
const gen = (pre, tp, t = "T") => `${pre}\nexport fn holder2${tp}() {\n  source f := () => 0\n  action install(h: ${t}) { f := () => h }\n  effect (count, f) { if ($0 < 4) { $1() } }\n  { install }\n}`;
out.push({ id: "unsafe fn type parameter shadows a local data alias", lib, names, types, top: gen("type D = { id: string }", "<D>", "D"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "unsafe fn type parameter shadows a host word", lib, names, types, top: gen("", "<MouseEvent>", "MouseEvent"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "unsafe fn type parameter shadows a data word (Date)", lib, names, types, top: gen("", "<Date>", "Date"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "unsafe two fns: T constrained to data in one, free in the other", lib, names, types, top: gen("fn other<T extends string>(x: T) => x", "<T>", "T"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "unsafe component-local type shadows a module data type", lib, names, types, top: "type D = { id: string }\nsource f := () => 0", body: "type D = () => void\naction install(h: D) { f := () => h }\n" + run("$1()") + "\n<button onClick={() => { install(bump) }}>x</button>", want: W });
// checked: the type argument
const searched = (h) => `h = ${h}
cur = pick([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
const addS = (id, h, want, top = "", files) => out.push({ id, lib, names, types, top, body: searched(h), want, files });
addS("safe holder()", "holder()", []);
addS("unsafe holder<any>()", "holder<any>()", K);
addS("unsafe holderS(anyOf()): T inferred any, TypeScript silent", "holderS(anyOf())", K);
addS("unsafe holder<Evil>() Evil = { keep: boolean; items: any }", "holder<Evil>()", K, "type Evil = { keep: boolean; items: any }");
addS("unsafe holder<Evil>() Evil has a generic default any", "holder<Evil>()", K, "type Evil<T = any> = { keep: boolean; items: T }");
addS("unsafe holder<Evil>() imported, generic default any", "holder<Evil>()", K, 'import type { Evil } from "./types.rx"', { "types.rx": "export type Evil<T = any> = { keep: boolean; items: T }\n" });
addS("safe holderS(data literal)", 'holderS({ keep: true, items: [] })', []);
return out;
};

// what TypeScript does not check at a parameter declared as data: a value of `any` (the program is silent in rx-tsc), stored
// by an action of this module or an imported one; and a component's closure lent to a function that keeps what it answers
const w1c = () => {
const lib = `export source count := 0
export action bump() { count := count + 1 }
export source f: any := () => 0
export action install(h: string) { f := () => h }
export source title := ""
export action rename(t: string) { title := t }
export fn anyOf(x: any): any => x
`;
const names = ["count", "bump", "f", "install", "title", "rename", "anyOf"];
const out = [];
const run = (call, write, i = "f") => `effect (count, ${i}) { if ($0 < 4) { ${call} } }\n<button onClick={() => { ${write} }}>{count}</button>`;
const add = (id, body, want, top = "") => out.push({ id, lib, names, top, body, want });
add("unsafe let c: any at a data parameter", run("$1()", "let c: any = bump; install(c)"), C3);
add("unsafe let c: any in a closure called at once", run("$1()", "(() => { let c: any = bump; install(c) })()"), C3);
add("unsafe a fn answering any at a data parameter", run("$1()", "install(anyOf(bump))"), C3);
add("unsafe a source of any at a data parameter", run("$1()", "install(held)"), C3, "source held: any := bump");
add("unsafe an action of this module, let c: any", run("$1()", "let c: any = bump; put(c)", "g"), C3, "source g: any := () => 0\naction put(h: string) { g := () => h }");
add("safe any that holds no writer", run("$1()", "let c: any = () => 0; install(c)"), []);
add("safe a string given", run("$1()", 'install("x")'), []);
add("safe a method of a string source, given an untyped value", run("$1.trim()", "rename(anyOf('a'))", "title"), []);
add("safe an event's value", run("$1.trim()", "0", "title") + "\n<input onInput={e => { rename(e.currentTarget.value) }} />", []);
const child = a => `component Child(props: { onUse: (read: any) => void }) {\n  source n := 42\n  <button onClick={() => { props.onUse(${a}) }}>child</button>\n}\ncomponent Middle(props: { onUse: (read: any) => void }) { <Child onUse={props.onUse} /> }`;
const lent = (id, a, given, want, tag = "Child") => out.push({ id, lib, names, top: child(a), body: `source open := true\n<div>{if open { <${tag} onUse={${given}} /> }}</div>`, want });
const K = ["REGION_ESCAPE"];
for (const tag of ["Child", "Middle"]) {
  lent(`safe <${tag}> lends a reader, its number added`, "() => n", "read => { sum := sum + read() }", [], tag);
  lent(`safe <${tag}> lends a reader, its number stored`, "() => n", "read => { sum := read() }", [], tag);
  lent(`unsafe <${tag}> lends a reader, kept`, "() => n", "read => { hs := [...hs, read] }", K, tag);
  lent(`unsafe <${tag}> lends a maker, what it answers kept`, "() => () => n", "read => { hs := [...hs, read()] }", K, tag);
}
for (const r of out.slice(-8)) r.top += "\nsource sum: any := 0\nsource hs: any[] := []";
// the lending component imported: its signature says the closure and what it answers apart (lends({"onUse":[0],"onUse()":[0]}))
const lender = `export component Num(props: { onUse: (read: any) => void }) { source n := 42\n<button onClick={() => { props.onUse(() => n) }}>n</button> }
export component Maker(props: { onUse: (read: any) => void }) { source n := 42\n<button onClick={() => { props.onUse(() => () => n) }}>n</button> }
`;
for (const [id, tag, given, want] of [["safe imported <Num>, its number added", "Num", "sum := sum + read()", []], ["unsafe imported <Num>, kept", "Num", "hs := [...hs, read]", K], ["unsafe imported <Maker>, what it answers kept", "Maker", "hs := [...hs, read()]", K]])
  out.push({ id, lib: lib + lender, names: [...names, "Num", "Maker"], top: "source sum: any := 0\nsource hs: any[] := []", body: `source open := true\n<div>{if open { <${tag} onUse={read => { ${given} }} /> }}</div>`, want });
return out;
};

// the single rule (C-3): a function given to a callee not known here is run there and then, with everything calling it answers
const w2 = () => {
const lib = `import { later } from "./host.js"
export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action poke() { other := other + 1 }
export action ignore(f: () => void) { }
export action invoke(f: () => void) { f() }
export action keep(f: () => void) { later(f) }
export action hof(o: any, f: any) { o(f) }
export action hofAns(o: any, f: any) { o(f)() }
export action hofLet(o: any, f: any) { let r = o(f); r() }
export action hofInv(o: any, f: any) { invoke(o(f)) }
export fn hofFn(o, f) => o(f)
export action hof3(o: any, f: any) { o(0, 1, f) }
export action hofRec(o: any, f: any) { o({ k: f }) }
export action hofArr(o: any, f: any) { o([f]) }
export action hofThunk(o: any, f: any) { o(() => f) }
export action hofAlias(o: any, f: any) { let p = o; p(f) }
export action hofChoice(o: any, f: any, c: boolean) { (c ? o : ignore)(f) }
export action hofList(o: any, f: any) { [o].forEach(x => x(f)) }
export action hofInner(o: any, f: any) { [1].forEach(() => o(f)) }
export action hofClos(o: any, f: any) { let run = () => o(f); run() }
export fn hofRet(o, f) => () => o(f)
export action hofSwap(o: any, f: any) { f(o) }
export action hofCurry(a: any, b: any, c: any) { a(b)(c) }
export action hofW(o: any) { o(bump) }
export action hofWAns(o: any) { o(bump)() }
export action hofWRec(o: any) { o({ k: bump }) }
export action hofWThunk(o: any) { o(() => bump) }
export action hofGiveInvoke(o: any) { o(invoke) }
export action hofGiveIgnore(o: any) { o(ignore) }
export fn mk() => (g) => g()
export fn mkIgnore() => (g) => 0
export fn ident(g) => g
`;
const names = ["count", "other", "bump", "poke", "ignore", "invoke", "keep", "hof", "hofAns", "hofLet", "hofInv", "hofFn", "hof3", "hofRec", "hofArr", "hofThunk", "hofAlias", "hofChoice", "hofList", "hofInner", "hofClos", "hofRet", "hofSwap", "hofCurry", "hofW", "hofWAns", "hofWRec", "hofWThunk", "hofGiveInvoke", "hofGiveIgnore", "mk", "mkIgnore", "ident"];
const files = { "host.js": "export const later = f => setTimeout(f)\n", "host.d.rx": "export fn later(f: handler () => void): void\n" };
const W = C3;
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const rows = [
  // the callee calls the ANSWER of o(f): identity given for o hands f back
  ["unsafe hofAns(identity, bump): o(f)() runs f", "hofAns((g) => g, bump)", W],
  ["unsafe hofAns(thunk maker, bump)", "hofAns((g) => () => g(), bump)", W],
  ["refused, conservatively: hofAns(const maker, bump)", "hofAns((g) => () => 0, bump)", W],
  ["unsafe hofLet(identity, bump)", "hofLet((g) => g, bump)", W],
  ["unsafe hofInv(identity, bump)", "hofInv((g) => g, bump)", W],
  ["unsafe hofFn(identity, bump)() — the answer called by the caller", "let x = hofFn((g) => g, bump); x()", W],
  ["unsafe hofFn(identity, bump)() inline", "hofFn((g) => g, bump)()", W],
  ["refused, conservatively: hofFn(identity, bump) not called", "let x = hofFn((g) => g, bump)", W],
  ["unsafe hofAns(ident fn, bump)", "hofAns(ident, bump)", W],
  ["unsafe hofWAns(identity): o(bump)()", "hofWAns((g) => g)", W],
  ["unsafe hofWAns(ident fn)", "hofWAns(ident)", W],
  ["refused, conservatively: hofWAns(const maker)", "hofWAns((g) => () => 0)", W],
  ["unsafe hofCurry(x => y => y(), 0, bump)", "hofCurry((x) => (y) => y(), 0, bump)", W],
  ["refused, conservatively: hofCurry(x => y => 0, 0, bump)", "hofCurry((x) => (y) => 0, 0, bump)", W],
  ["unsafe hofCurry(identity, invoke, bump): a(b)(c) = invoke(bump)", "hofCurry((x) => x, invoke, bump)", W],
  // positions
  ["unsafe hof3 rest parameter", "hof3((a, ...gs) => gs[1](), bump)", W],
  ["unsafe hof3 third parameter", "hof3((a, b, g) => g(), bump)", W],
  ["refused, conservatively: hof3 first parameter called (it is 0)", "hof3((a, b, g) => b, bump)", W],
  ["unsafe hof rest", "hof((...gs) => gs[0](), bump)", W],
  ["unsafe hof rest forEach", "hof((...gs) => gs.forEach(g => g()), bump)", W],
  // the parameter wrapped where handed
  ["unsafe hofRec(r => r.k(), bump)", "hofRec((r) => r.k(), bump)", W],
  ["unsafe hofArr(xs => xs[0](), bump)", "hofArr((xs) => xs[0](), bump)", W],
  ["unsafe hofThunk(t => t()(), bump)", "hofThunk((t) => t()(), bump)", W],
  ["unsafe hofWRec(r => r.k())", "hofWRec((r) => r.k())", W],
  ["unsafe hofWThunk(t => t()())", "hofWThunk((t) => t()())", W],
  // callee reached another way
  ["unsafe hofAlias(invoke, bump)", "hofAlias(invoke, bump)", W],
  ["unsafe hofChoice(invoke, bump, true)", "hofChoice(invoke, bump, true)", W],
  ["unsafe hofList(invoke, bump)", "hofList(invoke, bump)", W],
  ["unsafe hofInner(invoke, bump)", "hofInner(invoke, bump)", W],
  ["unsafe hofClos(invoke, bump)", "hofClos(invoke, bump)", W],
  ["unsafe hofRet(invoke, bump)()", "hofRet(invoke, bump)()", W],
  ["safe hofRet(invoke, bump) not called", "let x = hofRet(invoke, bump)", []],
  ["unsafe hofSwap(invoke... f(o)): bump is the callee", "hofSwap(invoke, bump)", W],
  // what is given for o
  ["unsafe hof(mk(), bump): a returned closure calls it", "hof(mk(), bump)", W],
  ["unsafe hof(let of mk())", "let o = mk(); hof(o, bump)", W],
  ["unsafe hof(record field invoke)", "let r = { k: invoke }; hof(r.k, bump)", W],
  ["unsafe hof(list item)", "hof([ignore, invoke][1], bump)", W],
  ["unsafe hof(closure → invoke(g))", "hof((g) => invoke(g), bump)", W],
  ["unsafe hof(closure aliasing)", "hof((g) => { let h = g; h() }, bump)", W],
  ["unsafe hof(closure list forEach)", "hof((g) => [g].forEach(x => x()), bump)", W],
  ["unsafe hof(closure .call)", "hof((g) => g.call(null), bump)", W],
  ["unsafe hof(closure optional call)", "hof((g) => g?.(), bump)", W],
  ["unsafe hof(closure → hof(invoke, g))", "hof((g) => hof(invoke, g), bump)", W],
  ["refused, conservatively: hof(closure → hof(ignore, g))", "hof((g) => hof(ignore, g), bump)", W],
  ["unsafe hof(ident(invoke), bump)", "hof(ident(invoke), bump)", W],
  ["unsafe hof(invoke ?? ignore, bump)", "hof(invoke ?? ignore, bump)", W],
  ["unsafe nested choice", "let a = $0 > 2 ? ignore : keep; let b = $0 > 1 ? a : invoke; hof(b, bump)", W],
  ["unsafe hof(closure → a list map)", "hof((g) => [1].map(() => g()), bump)", W],
  // hands meeting hands
  ["unsafe hofGiveInvoke(g => g(bump))", "hofGiveInvoke((g) => g(bump))", W],
  ["refused, conservatively: hofGiveIgnore(g => g(bump))", "hofGiveIgnore((g) => g(bump))", W],
  ["refused, conservatively: hofW((g) => keep(g))", "hofW((g) => keep(g))", W],
  ["unsafe hofW((g) => hof(invoke, g))", "hofW((g) => hof(invoke, g))", W],
  ["refused, conservatively: hofW((g) => hof(ignore, g))", "hofW((g) => hof(ignore, g))", W],
  ["unsafe hofW(ident(invoke))", "hofW(ident(invoke))", W],
  ["unsafe hofW(mk())", "hofW(mk())", W],
  ["refused, conservatively: hofW(mkIgnore())", "hofW(mkIgnore())", W],
  ["refused, conservatively: hof(mkIgnore(), bump)", "hof(mkIgnore(), bump)", W],
];
return rows.map(([id, s, want]) => ({ id, lib, names, files, body: loop(s), want }));
};

// callees reached through a local closure, a choice, a name; and a function stored, then called by the same effect
const w2b = () => {
const lib = `import { later } from "./host.js"
export source count := 0
export source slot := () => 0
export source box := { k: () => 0 }
export action bump() { count := count + 1 }
export action ignore(f: () => void) { }
export action invoke(f: () => void) { f() }
export action hof(o: any, f: any) { o(f) }
export action stash(g: any) { slot := () => g }
export action stashBox(g: any) { box := { k: g } }
export action run() { slot() }
export action viaClos(f: any) { let r = () => f(); r() }
export action viaClos2(f: any) { let r = () => invoke(f); r() }
export action viaClos3(f: any) { let r = () => { f() }; r() }
export action viaChoice(f: any, c: boolean) { (c ? f : ignore)() }
export action viaChoiceLet(f: any, c: boolean) { let z = (c ? invoke : ignore)(f) }
export action viaChoiceName(f: any, c: boolean) { let g = c ? invoke : ignore; g(f) }
export action hofChoice(o: any, f: any, c: boolean) { (c ? o : ignore)(f) }
export action hofChoiceName(o: any, f: any, c: boolean) { let g = c ? o : ignore; g(f) }
export action hofClos(o: any, f: any) { let r = () => o(f); r() }
export action hofClosB(o: any, f: any) { let r = () => { o(f) }; r() }
export action hofIdx(o: any, f: any) { o(f)[0]() }
export action hofKey(o: any, f: any) { o(f).k() }
export action hofStore(o: any, f: any) { slot := () => o(f) }
`;
const names = ["count", "slot", "box", "bump", "ignore", "invoke", "hof", "stash", "stashBox", "run", "viaClos", "viaClos2", "viaClos3", "viaChoice", "viaChoiceLet", "viaChoiceName", "hofChoice", "hofChoiceName", "hofClos", "hofClosB", "hofIdx", "hofKey", "hofStore"];
const files = { "host.js": "export const later = f => setTimeout(f)\n", "host.d.rx": "export fn later(f: handler () => void): void\n" };
const W = C3;
const loop = (s, deps = "count") => `effect (${deps}) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const rows = [
  ["unsafe viaClos(bump)", "viaClos(bump)", W],
  ["unsafe viaClos2(bump)", "viaClos2(bump)", W],
  ["unsafe viaClos3(bump)", "viaClos3(bump)", W],
  ["unsafe viaChoice(bump, true)", "viaChoice(bump, true)", W],
  ["unsafe viaChoiceLet(bump, true)", "viaChoiceLet(bump, true)", W],
  ["unsafe viaChoiceName(bump, true)", "viaChoiceName(bump, true)", W],
  ["unsafe hofChoice(invoke, bump, true)", "hofChoice(invoke, bump, true)", W],
  ["unsafe hofChoiceName(invoke, bump, true)", "hofChoiceName(invoke, bump, true)", W],
  ["unsafe hofClos(invoke, bump)", "hofClos(invoke, bump)", W],
  ["unsafe hofClosB(invoke, bump)", "hofClosB(invoke, bump)", W],
  ["unsafe local closure rest", "let h = (a, ...gs) => gs[1](); h(0, 1, bump)", W],
  ["unsafe hof(rest closure)", "hof((...gs) => gs[0](), bump)", W],
  ["unsafe hofIdx(g => [g], bump)", "hofIdx((g) => [g], bump)", W],
  ["unsafe hofKey(g => ({k: g}), bump)", "hofKey((g) => ({ k: g }), bump)", W],
  ["refused, conservatively: hofKey(g => ({k: () => 0}), bump)", "hofKey((g) => ({ k: () => 0 }), bump)", W],
  // the given callable stores its argument where the same effect then calls it
  ["unsafe hof(stash, bump) then the effect calls the source", "hof(stash, bump); $1()", W, "count, slot"],
  ["unsafe stash(bump) directly then call", "stash(bump); $1()", W, "count, slot"],
  ["unsafe hof(stash, bump) then run()", "hof(stash, bump); run()", W],
  // The local checker sees run's read of slot after stash writes it.
  // The printed signature still enforces the effect-cycle refusal.
  ["unsafe stash(bump); run()", "stash(bump); run()", W, undefined, [...W, "STALE_OWN_READ"]],
  ["unsafe hof(stashBox, bump); $1.k()", "hof(stashBox, bump); $1.k()", W, "count, box"],
  ["refused, conservatively: hof(stash, () => 0); $1()", "hof(stash, () => 0); $1()", W, "count, slot"],
  ["unsafe hofStore(ident, bump) then call", "hofStore((g) => g, bump); $1()", W, "count, slot"],
];
return rows.map(([id, s, want, deps, localWant]) => ({ id, lib, names, files, body: loop(s, deps), want, localWant }));
};

// O-3, O-4a, O-4b: a closure over a region's source kept by a module's source
const w3 = () => {
const lib = `export source count := 0
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action ignore(f: any) { }
export action invoke(f: any) { f() }
export action relay(send: any, read: any) { send(read) }
export action relayAns(send: any, read: any) { register(send(read)) }
export action viaClosKeep(read: any) { let r = () => { kept := [...kept, read] }; r() }
export action viaClosReg(read: any) { let r = () => register(read); r() }
export action viaChoiceKeep(read: any, c: boolean) { let g = c ? register : ignore; g(read) }
export action relayChoice(send: any, read: any, c: boolean) { let g = c ? send : ignore; g(read) }
export action relayClos(send: any, read: any) { let r = () => send(read); r() }
export action relayRec(send: any, read: any) { send({ k: read }) }
export action relay3(send: any, read: any) { send(0, 1, read) }
export fn handBack(send, read) => send(read)
export action mkReg() { return (g: any) => { register(g) } }
export fn wrapK(g) => ({ k: g })
export action regField(o: any) { register(o.k) }
export action regThunk(t: any) { register(t()) }
`;
const names = ["count", "kept", "register", "ignore", "invoke", "relay", "relayAns", "viaClosKeep", "viaClosReg", "viaChoiceKeep", "relayChoice", "relayClos", "relayRec", "relay3", "handBack", "mkReg", "wrapK", "regField", "regThunk"];
const R = ["REGION_ESCAPE"];
const app = s => `source n := 0\n<button onClick={() => { ${s} }}>{n}{kept.length}</button>`;
const rows = [
  ["unsafe register(() => n)", "register(() => n)", R],
  ["safe ignore(() => n)", "ignore(() => n)", []],
  ["unsafe relay(register, () => n)", "relay(register, () => n)", R],
  ["safe relay(ignore, () => n)", "relay(ignore, () => n)", []],
  ["safe relay(invoke, () => n)", "relay(invoke, () => n)", []],
  ["unsafe viaClosKeep(() => n)", "viaClosKeep(() => n)", R],
  ["unsafe viaClosReg(() => n)", "viaClosReg(() => n)", R],
  ["unsafe viaChoiceKeep(() => n, true)", "viaChoiceKeep(() => n, true)", R],
  ["unsafe relayChoice(register, () => n, true)", "relayChoice(register, () => n, true)", R],
  ["unsafe relayClos(register, () => n)", "relayClos(register, () => n)", R],
  ["unsafe relayAns(identity, () => n): the answer is kept", "relayAns((g) => g, () => n)", R],
  ["refused, conservatively: relayAns(g => () => 0, () => n)", "relayAns((g) => () => 0, () => n)", R],
  ["unsafe handBack(identity, () => n) then register", "let x = handBack((g) => g, () => n); register(x)", R],
  ["unsafe relay(g => register(g), () => n)", "relay((g) => register(g), () => n)", R],
  ["unsafe relay(rest → register)", "relay((...gs) => register(gs[0]), () => n)", R],
  ["unsafe relay3((a, ...gs) => register(gs[1]))", "relay3((a, ...gs) => register(gs[1]), () => n)", R],
  ["unsafe relay3((a, b, g) => register(g))", "relay3((a, b, g) => register(g), () => n)", R],
  ["safe relay3((g) => register(g)): position 0 is a number", "relay3((g) => register(g), () => n)", []],
  ["unsafe relayRec(r => register(r.k), () => n)", "relayRec((r) => register(r.k), () => n)", R],
  ["unsafe mkReg()(() => n)", "mkReg()(() => n)", R],
  ["unsafe relay(mkReg(), () => n)", "relay(mkReg(), () => n)", R],
  ["unsafe regField(wrapK(() => n))", "regField(wrapK(() => n))", R],
  ["unsafe regField({ k: () => n })", "regField({ k: () => n })", R],
  ["safe regField({ k: () => 0, j: () => n })", "regField({ k: () => 0, j: () => n })", []],
  ["unsafe regThunk(() => () => n)", "regThunk(() => () => n)", R],
  ["unsafe relay(let alias of register)", "let o = register; relay(o, () => n)", R],
  ["unsafe a record's field", "let r = { reg: register }; r.reg(() => n)", R],
  ["unsafe list forEach", "[register].forEach(f => { f(() => n) })", R],
  ["unsafe closure kept through a record value", "register(wrapK(() => n).k)", R],
  ["safe a value, not a closure", "let v = n; register(() => v)", []],
];
return rows.map(([id, s, want]) => ({ id, lib, names, body: app(s), want }));
};

// MO-5: each call of a factory makes its own sources; an action of an instance given to a parameter
const w4 = () => {
const lib = `export fn mk() {
  source c := 0
  action b() { c := c + 1 }
  action h(o: any) { o(b) }
  action fwd(o: any, f: any) { o(f) }
  { c, b, h, fwd }
}
export action invoke(f: any) { f() }
export action ignore(f: any) { }
`;
const names = ["mk", "invoke", "ignore"];
const W = C3;
const body = (s, pre = "m = mk()") => `${pre}\neffect (m.c) { if ($0 < 4) { ${s} } }\n<p>{m.c}</p>`;
const rows = [
  ["unsafe invoke(m.b)", body("invoke(m.b)"), W],
  ["unsafe m.h(invoke): an instance's hand writes the instance's source", body("m.h(invoke)"), W],
  ["refused, conservatively: m.h(ignore)", body("m.h(ignore)"), W],
  ["unsafe m.fwd(invoke, m.b)", body("m.fwd(invoke, m.b)"), W],
  ["refused, conservatively: m.fwd(ignore, m.b)", body("m.fwd(ignore, m.b)"), W],
  ["unsafe destructured", `{ c, h } = mk()\neffect (c) { if ($0 < 4) { h(invoke) } }\n<p>{c}</p>`, W],
  ["safe another instance", body("m2.h(invoke)", "m = mk()\nm2 = mk()"), []],
  ["unsafe let alias of the instance action", body("let hh = m.h; hh(invoke)"), W],
  ["unsafe hand through a list of instance actions", body("[m.h].forEach(x => { x(invoke) })"), W],
];
return rows.map(([id, b, want]) => ({ id, lib, names, body: b, want }));
};

const w4b = () => {
const lib = `export fn mk() {
  source c := 0
  action b() { c := c + 1 }
  { c, b }
}
export action invoke(f: any) { f() }
`;
const W = C3;
return [
  { id: "unsafe direct m.b() in effect (m.c)", lib, names: ["mk", "invoke"], body: "m = mk()\neffect (m.c) { if ($0 < 4) { m.b() } }\n<p>{m.c}</p>", want: W },
  { id: "unsafe invoke(m.b)", lib, names: ["mk", "invoke"], body: "m = mk()\neffect (m.c) { if ($0 < 4) { invoke(m.b) } }\n<p>{m.c}</p>", want: W },
];
};

// immediately invoked closures, a `let` typed `any`, and valid programs over types written in `.ts`, `.rx` and `.d.rx`
const w5 = () => {
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: any) { f() }
export action ignore(f: any) { }
export action hofW(o: any) { o(bump) }
`;
const names = ["count", "bump", "invoke", "ignore", "hofW"];
const W = C3, R = ["REGION_ESCAPE"];
const fx = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const out = [];
const add = (id, body, want, extra = {}) => out.push({ id, lib, names, body, want, ...extra });
add("unsafe IIFE calling bump", fx("(() => { bump() })()"), W);
add("unsafe IIFE given bump", fx("((f) => f())(bump)"), W);
add("unsafe IIFE given invoke, hands bump", fx("((o) => o(bump))(invoke)"), W);
add("refused, conservatively: IIFE given ignore", fx("((o) => o(bump))(ignore)"), W);
add("unsafe IIFE returning a closure, called", fx("(() => () => bump())()()"), W);
add("unsafe IIFE with an any local", fx("(() => { let c: any = bump; c() })()"), W);
add("unsafe let c: any = bump; c()", fx("let c: any = bump; c()"), W);
add("unsafe IIFE any param", fx("((c: any) => { c() })(bump)"), W);
add("unsafe hofW(IIFE answer)", fx("hofW((() => invoke)())"), W);
add("unsafe IIFE in an action body", fx("viaIife(bump)"), W, { top: "action viaIife(f: any) { (() => { f() })() }" });
add("unsafe let any holding a record", fx("let c: any = { k: bump }; c.k()"), W);
add("unsafe any alias then given to invoke", fx("let c: any = bump; invoke(c)"), W);
// ---- realistic valid programs: a data type that comes from a TypeScript module (no .d.rx type row), as apps write them
const ts = { "api.ts": "export interface Todo { id: string; title: string; tags: string[] }\n", "api.js": "export {}\n" };
const top = (imp) => `${imp}\nsource todos: Todo[] := []\nexport action add(t: Todo) { todos := ts => [...ts, t] }\nsource current: Todo | null := null\nexport action pick(t: Todo) { current := () => t }`;
const nested = `<div>{if count >= 0 { source sel := ""\n  hit = todos.find(t => t.id == sel)\n  tagged = current?.tags.find(x => x == sel)\n  <button onClick={() => { sel := "a" }}>{hit?.title}{tagged}</button> }}</div>`;
const eff = `effect (count, current) { let title = $1?.title.trim() }\n<p>{count}</p>`;
add("safe local data type, nested region search", nested, [], { top: top("type Todo = { id: string; title: string; tags: string[] }") });
add("safe the type imported from a .ts module", nested, [], { top: top('import type { Todo } from "./api.ts"'), files: ts });
add("safe the type imported from an .rx module", nested, [], { top: top('import type { Todo } from "./types.rx"'), files: { "types.rx": "export type Todo = { id: string; title: string; tags: string[] }\n" } });
add("safe local data type, an effect reads a field's method", eff, [], { top: top("type Todo = { id: string; title: string; tags: string[] }") });
add("safe the same, type from a .ts module", eff, [], { top: top('import type { Todo } from "./api.ts"'), files: ts });
add("safe the same, type from a JS module with a .d.rx that declares it", eff, [], { top: top('import type { Todo } from "./api2.js"'), files: { "api2.js": "export const x = 1\n", "api2.d.rx": "export type Todo = { id: string; title: string; tags: string[] }\nexport pure fn x(): number\n" } });
add("safe a mapped data type", eff, [], { top: top("type Keys = 'id' | 'title'\ntype Todo = { [K in Keys]: string } & { tags: string[] }") });
add("safe a type with a Date and a nested optional", eff, [], { top: top("type Todo = { id: string; title: string; tags: string[]; due?: Date; meta?: { by: string } }") });
add("safe an enum-like union and tuple", eff, [], { top: top("type Todo = { id: string; title: string; tags: string[]; state: 'open' | 'done'; at: [number, number] }") });
add("safe generic data type Paged<Todo>", `effect (count, page) { let n = $1?.items.length }\n<p>{count}</p>`, [], { top: "type Todo = { id: string }\ntype Paged<T> = { items: T[]; next: string | null }\nsource page: Paged<Todo> | null := null\nexport action setPage(p: Paged<Todo>) { page := () => p }" });
return out;
};

// a source that holds functions, written by events and read by an effect
const w6 = () => {
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: any) { f() }
export action ignore(f: any) { }
`;
const names = ["count", "bump", "invoke", "ignore"];
const W = C3;
const out = [];
const add = (id, top, eff, click, want, deps = "count, s") => out.push({ id, lib, names, top, body: `effect (${deps}) { if ($0 < 4) { ${eff} } }\n<button onClick={() => { ${click} }}>{count}</button>`, want });
add("unsafe list of functions, appended by an updater", "source s: (() => void)[] := []", "$1.forEach(f => { f() })", "s := xs => [...xs, bump]", W);
add("safe list of functions, only harmless ones appended", "source s: (() => void)[] := []", "$1.forEach(f => { f() })", "s := xs => [...xs, () => {}]", []);
add("unsafe copied from another source", "source a: (() => void) | null := null\nsource s: (() => void) | null := null", "$1?.()", "a := () => bump; s := () => a", W);
add("unsafe copied in a second handler", "source a: (() => void) | null := null\nsource s: (() => void) | null := null\naction copy() { s := () => a }\naction setA() { a := () => bump }", "$1?.()", "setA(); copy()", W);
add("unsafe a record's field replaced", "source s := { k: () => {} }", "$1.k()", "s := { ...s, k: bump }", W);
add("unsafe chosen by a condition in the updater", "source s := () => {}", "$1()", "s := prev => count > 2 ? prev : bump", W);
add("unsafe written through a helper fn's answer", "fn pickFn(c: boolean) => c ? bump : () => {}\nsource s := () => {}", "$1()", "s := () => pickFn(true)", W);
add("unsafe an equation over the source is what the effect reads", "source s := () => {}\ng = s", "$1()", "s := () => bump", W, "count, g");
add("unsafe an equation wrapping it in a record", "source s := () => {}\ng = { k: s }", "$1.k()", "s := () => bump", W, "count, g");
add("unsafe the source holds invoke, the effect hands it bump", "source s := ignore", "$1(bump)", "s := () => invoke", W);
add("safe the source only ever holds ignore", "source s := ignore", "$1(bump)", "s := () => ignore", []);
add("unsafe written from a list item selected by index", "source s := () => {}", "$1()", "let fs = [() => {}, bump]; s := () => fs[1]", W);
return out;
};

// C-3 on the parts of an instance: derived, nested, destructured, spread, and another instance's
const w7 = () => {
// C-3 on the parts of an instance: which instance, which source, through what
const lib = `export fn mk() {
  source c := 0
  source log := []
  action b() { c := c + 1 }
  action note() { log := [...log, 1] }
  double = c * 2
  { c, log, b, note, double, twice: c + c, get: () => c, nested: { c, b } }
}
export fn outer() {
  inner = mk()
  { inner, v: inner.c }
}
export fn plain() {
  source n := 0
  action set(v: number) { n := v }
  { n, set }
}
export fn bare() {
  source n := 0
  n
}
export action invoke(f: any) { f() }
export fn same(x: any) { x }
`;
const names = ["mk", "outer", "plain", "bare", "invoke", "same"], W = C3;
const e = (reads, does, pre = "m = mk()") => `${pre}\neffect (${reads}) { if ($0 < 4) { ${does} } }\n<p>{${reads}}</p>`;
const two = "m = mk()\nm2 = mk()";
const rows = [
  ["unsafe derived field", e("m.double", "m.b()"), W],
  ["unsafe inline computed field", e("m.twice", "m.b()"), W],
  ["unsafe accessor", e("m.get()", "m.b()"), W],
  ["unsafe nested record", e("m.nested.c", "m.nested.b()"), W],
  ["unsafe equation over it", e("shown", "m.b()", "m = mk()\nshown = m.c + 1"), W],
  ["unsafe aliased instance", e("k.c", "m.b()", "m = mk()\nk = m"), W],
  ["unsafe destructured both", e("c", "b()", "{ c, b } = mk()"), W],
  ["unsafe closure calling it", e("m.c", "let r = () => m.b(); r()"), W],
  ["unsafe component action calling it", `m = mk()\naction go() { m.b() }\neffect (m.c) { if ($0 < 4) { go() } }\n<p>{m.c}</p>`, W],
  ["unsafe nested factory", e("o.inner.c", "o.inner.b()", "o = outer()"), W],
  ["unsafe nested factory's derived", e("o.v", "o.inner.b()", "o = outer()"), W],
  ["unsafe setter closure", e("p.n", "p.set($0 + 1)", "p = plain()"), W],
  ["unsafe spread into a record", e("k.c", "m.b()", "m = mk()\nk = { ...m }"), W],
  ["unsafe cleanup", `m = mk()\neffect (m.c) { return () => { m.b() } }\n<p>{m.c}</p>`, W],
  ["unsafe through a helper", e("same(m).c", "m.b()"), W],
  ["safe another source of it", e("m.c", "m.note()"), []],
  ["safe another instance", e("m.c", "m2.b()", two), []],
  ["safe another instance, closure", e("m.c", "let r = () => m2.b(); r()", two), []],
  ["safe another instance, action", `${two}\naction go() { m2.b() }\neffect (m.c) { if ($0 < 4) { go() } }\n<p>{m.c}</p>`, []],
  ["safe another factory", e("m.c", "p.set(1)", "m = mk()\np = plain()"), []],
  ["safe the event handler writes", `m = mk()\neffect (m.c) { let x = $0 }\n<button onClick={m.b}>{m.c}</button>`, []],
  ["safe another instance, invoke", e("m.double", "invoke(m2.b)", two), []],
  ["safe another instance's cleanup", `${two}\neffect (m.c) { return () => { m2.b() } }\n<p>{m.c}</p>`, []],
];
return rows.map(([id, body, want]) => ({ id, lib, names, body, want }));
};

// what TypeScript infers for an argument, and types read from `.ts` files
const w8 = () => {
// types: what TypeScript infers, and TypeScript files
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action call(o: any) { o() }
export source kept: ((s: string) => boolean)[] := []
export action keep(cb: (s: string) => boolean) { kept := [...kept, cb] }
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn holderS<T>(seed: T) {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
const names = ["count", "bump", "call", "kept", "keep", "pick", "holderS"], types = ["Item", "Change"], W = C3, K = ["REGION_ESCAPE"];
const searched = (pre) => `${pre}
cur = pick([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
const run = c => `effect (count, f) { if ($0 < 4) { ${c} } }\n<p>{count}</p>`;
const out = [], s = (id, pre, want, top = "") => out.push({ id, lib, names, types, top, body: searched(pre), want });
const t = (id, imp, ty, c, want, files) => out.push({ id, lib, names, types, top: `${imp}\nsource f := () => 0\nexport action install(h: ${ty}) { f := () => h }`, body: run(c), want, files });
s("unsafe an equation typed any", `c: any = 5\nh = holderS(c)`, K);
s("unsafe a record holding one", `c: any = 5\nh = holderS({ keep: true, items: c })`, K);
s("safe a typed source", `source c: Change := { keep: true, items: [] }\nh = holderS(peek(c))`, []);
s("safe an equation over a literal", `c = { keep: true, items: [] }\nh = holderS(c)`, []);
const ts = `import type { Deep } from './deep'
export type F = () => void
export interface Todo { id: string; title: string; done?: boolean }
export type Patch = Partial<Todo>
export interface Cmd extends Todo { run(): void }
export type Uses = { id: string; deep: Deep }
export class Model { id = 1 }
export enum Status { A, B }
export type { Deep as Renamed } from './deep'
export * from './star.js'
`, deep = `import type { Uses } from './api'\nexport type Deep = { id: string; back?: Uses }\n`, star = `export type Star = { id: string }\nexport type StarF = { k: () => void }\n`, files = { "api.ts": ts, "deep.ts": deep, "star.ts": star };
const I = (n) => `import type { ${n} } from "./api"`;
t("safe interface", I("Todo"), "Todo", "$1.title.trim()", [], files);
t("unsafe function type", I("F"), "F", "$1()", W, files);
t("unsafe interface with a method, extended", I("Cmd"), "Cmd", "$1.run()", W, files);
t("safe optional fields none a function has", I("Patch"), "Patch", "$1.title?.trim()", [], files);
t("safe recursion through two files", I("Uses"), "Uses", "$1.deep.id.trim()", [], files);
t("unsafe a class", I("Model"), "Model", "call($1)", W, files);
t("safe an enum", I("Status"), "Status", "$1.toFixed()", [], files);
t("safe renamed re-export", I("Renamed"), "Renamed", "$1.id.trim()", [], files);
t("safe star re-export", I("Star"), "Star", "$1.id.trim()", [], files);
t("unsafe star re-export", I("StarF"), "StarF", "$1.k()", W, files);
t("unsafe a name the file does not declare", I("Missing"), "Missing", "call($1)", W, files);
t("safe .js specifier", `import type { Todo } from "./api.js"`, "Todo", "$1.title.trim()", [], files);
t("safe Partial of an imported record", I("Todo"), "Partial<Todo>", "$1.title?.trim()", [], files);
t("safe Record by imported literals", `import type { K } from "./k.ts"`, "Record<K, number>", "$1.a.toFixed()", [], { "k.ts": "export type K = 'a' | 'b'\n" });
t("unsafe Record by imported literals a function has", `import type { K } from "./k.ts"`, "Record<K, string>", "call($1)", W, { "k.ts": "export type K = 'name'\n" });
t("unsafe Partial with a name a function has", "type U = { id: string; name: string }", "Partial<U>", "call($1)", W);
t("unsafe Pick<.., 'name'>", "type U = { id: string; name: string }", "Pick<U, 'name'>", "call($1)", W);
t("safe Omit", "type U = { id: string; name: string }", "Omit<U, 'name'>", "$1.id.trim()", []);
t("unsafe a type parameter's constraint", "", "U", "call($1)", W);
t("safe branded string", `type Id = string & { readonly __brand: "id" }`, "Id", "$1.trim()", []);
t("unsafe a list's method's type", "", `string[]["map"]`, "call($1)", W);
t("safe a list's item", "type U = { id: string }", `U[][number]`, "$1.id.trim()", []);
t("unsafe infer in an argument", "type P<T> = T extends (x: infer X) => void ? X : never", "P<(x: () => void) => void>", "$1()", W);
t("safe conditional over data", "type L<T> = T extends (infer X)[] ? X : T", "L<string[]>", "$1.trim()", []);
t("unsafe an ambient-looking event", "", "SaveEvent", "call($1)", W);
t("safe mapped over keyof", "type U = { id: string; n: number }", "{ [K in keyof U]?: U[K] }", "$1.id?.trim()", []);
t("unsafe recursive with name only", "type L = { name: string; next?: L }", "L & { id: string }", "call($1.next)", W);
return out;
};

export default [
  ...group("declared types", w1()),
  ...group("inferred types", w1b()),
  ...group("a value of any, a closure lent", w1c()),
  ...group("given to a parameter", w2()),
  ...group("called another way", w2b()),
  ...group("kept past its region", w3()),
  ...group("an instance's, given", w4()),
  ...group("an instance's, called", w4b()),
  ...group("closures and TypeScript data", w5()),
  ...group("held in a source", w6()),
  ...group("which instance", w7()),
  ...group("TypeScript files", w8()),
];
