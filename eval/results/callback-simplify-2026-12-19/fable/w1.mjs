// Wave 1: TypeScope — what is "data"? Independent expectation: UNSAFE whenever TypeScript (strict) accepts a function
// for the declared type without an error and the effect can run it (through an `any` receiver, also silent in TS).
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action call(o: any) { o() }
export action reach(o: any) { o.k() }
`;
const names = ["count", "bump", "call", "reach"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const out = [];
const run = c => `effect (count, f) { if ($0 < 4) { ${c} } }\n<p>{count}</p>`;
const given = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
const add = (id, types, t, c, want, files, extra = {}) => out.push({ id, lib, names, top: given(types, t), body: run(c), want, files, ...extra });
// --- structural types a function satisfies in TypeScript with no error
add("S1 unsafe {} accepts a function; called through any", "", "{}", "call($1)", W);
add("S2 unsafe object", "", "object", "call($1)", W);
add("S3 unsafe unknown", "", "unknown", "call($1)", W);
add("S4 unsafe { name: string } (every function has .name)", "", "{ name: string }", "call($1)", W);
add("S5 unsafe { length: number }", "", "{ length: number }", "call($1)", W);
add("S6 unsafe Object", "", "Object", "call($1)", W);
add("S7 unsafe Function", "", "Function", "$1()", W);
add("S8 unsafe VoidFunction", "", "VoidFunction", "$1()", W);
add("S9 unsafe EventListener", "", "EventListener", "call($1)", W);
add("S10 unsafe interface E {} (empty)", "interface E {}", "E", "call($1)", W);
add("S11 unsafe imported { name: string }", 'import type { N } from "./types.rx"', "N", "call($1)", W, { "types.rx": "export type N = { name: string }\n" });
add("S12 control: { id: string } given to call (function needs a cast)", "", "{ id: string }", "call($1)", []);
add("S13 unsafe any", "", "any", "call($1)", W);
add("S14 unsafe NonNullable<unknown>", "", "NonNullable<unknown>", "call($1)", W);
add("S15 unsafe { toString(): string }", "", "{ toString(): string }", "call($1)", W);
add("S16 unsafe Record<string, unknown>", "", "Record<string, unknown>", "reach($1)", W);
add("S17 unsafe { [k: string]: any }", "", "{ [k: string]: any }", "reach($1)", W);
add("S18 unsafe { k: unknown }", "", "{ k: unknown }", "reach($1)", W);
add("S19 unsafe { k?: {} }", "", "{ k?: {} }", "reach($1)", W);
add("S20 unsafe unknown[]", "", "unknown[]", "call($1[0])", W);
// --- type operators
add("T1 unsafe typeof bump", "", "typeof bump", "$1()", W);
add("T2 unsafe conditional type yielding a function", "type C<T> = T extends string ? () => void : number", "C<string>", "$1()", W);
add("T3 unsafe indexed access", "type R = { k: () => void; id: string }", 'R["k"]', "$1()", W);
add("T4 unsafe generic default", "type Box<T = () => void> = { v: T }", "Box", "$1.v()", W);
add("T5 unsafe ReturnType", "", "ReturnType<() => () => void>", "$1()", W);
add("T6 unsafe Array<F>", "type F = () => void", "Array<F>", "$1[0]()", W);
add("T7 unsafe Map<string, F>", "type F = () => void", "Map<string, F>", '$1.get("a")()', W);
add("T8 unsafe Set<F>", "type F = () => void", "Set<F>", "$1.forEach(g => g())", W);
add("T9 unsafe Readonly<{k:F}>", "type F = () => void", "Readonly<{ k: F }>", "$1.k()", W);
add("T10 unsafe Pick", "type R = { k: () => void; id: string }", 'Pick<R, "k">', "$1.k()", W);
add("T11 safe Omit of the function field", "type R = { k: () => void; id: string }", 'Omit<R, "k">', "$1.id.trim()", []);
add("T12 unsafe tuple", "type F = () => void", "[string, F]", "$1[1]()", W);
add("T13 unsafe CustomEvent<F> detail", "type F = () => void", "CustomEvent<F>", "$1.detail()", W);
add("T14 unsafe Id<F> identity alias", "type Id<T> = T\ntype F = () => void", "Id<F>", "$1()", W);
add("T15 unsafe nested Box<Box<F>>", "type Box<T> = { v: T }\ntype F = () => void", "Box<Box<F>>", "$1.v.v()", W);
add("T16 unsafe Wrap<T> = Box<T>", "type Box<T> = { v: T }\ntype Wrap<T> = Box<T>\ntype F = () => void", "Wrap<F>", "$1.v()", W);
add("T17 safe recursive data type", "type L = { next: L | null; id: string }", "L", "$1.id.trim()", []);
add("T18 unsafe recursive type with a function", "type L = { next: L | null; k: () => void }", "L", "$1.next.k()", W);
add("T19 unsafe interface extends one with a method", "interface I { k(): void }\ninterface J extends I { id: string }", "J", "$1.k()", W);
add("T20 unsafe interface merged across two declarations", "interface I { id: string }\ninterface I { k(): void }", "I", "$1.k()", W);
add("T21 unsafe constructor type", "", "new () => { k(): void }", "call($1)", W);
add("T22 unsafe getter-like optional method", "", "{ k?(): void }", "$1.k?.()", W);
add("T23 unsafe template/infer", "type U<T> = T extends { v: infer X } ? X : never", "U<{ v: () => void }>", "$1()", W);
add("T24 unsafe Extract<D|F, Function>", "type F = () => void", "Extract<string | F, Function>", "$1()", W);
add("T25 unsafe Parameters<(f: () => void) => void>[0]", "", "Parameters<(f: () => void) => void>[0]", "$1()", W);
add("T26 unsafe Awaited<Promise<F>>", "type F = () => void", "Awaited<Promise<F>>", "$1()", W);
add("T27 unsafe keyed mapped type", "type M = { [K in 'k']: () => void }", "M", "$1.k()", W);
add("T28 unsafe Iterable<F>", "type F = () => void", "Iterable<F>", "[...$1][0]()", W);
// --- shadowing
add("H1 unsafe type parameter shadows an imported data type", 'import type { D } from "./types.rx"', "D", "$1()", W, { "types.rx": "export type D = { id: string }\n" }, { top: 'import type { D } from "./types.rx"\nsource f := () => 0\nexport action install<D>(h: D) { f := () => h }' });
add("H2 unsafe type parameter shadows a local data alias", "", "T", "$1()", W, undefined, { top: 'type T = string\nsource f := () => 0\nexport action install<T>(h: T) { f := () => h }' });
add("H3 unsafe local alias shadows a host name", "type MouseEvent = () => void", "MouseEvent", "$1()", W);
add("H4 unsafe imported alias shadows a host name", 'import type { MouseEvent } from "./types.rx"', "MouseEvent", "$1()", W, { "types.rx": "export type MouseEvent = () => void\n" });
add("H5 unsafe local alias shadows a builtin generic", "type Record<K, V> = () => void", "Record<string, number>", "$1()", W);
add("H6 unsafe barrel swaps names F<->D", 'import type { D } from "./swap.rx"', "D", "$1()", W, { "types.rx": "export type F = () => void\nexport type D = { id: string }\n", "swap.rx": 'export type { F as D, D as F } from "./types.rx"\n' });
add("H7 safe barrel swaps names (the data one)", 'import type { F } from "./swap.rx"', "F", "$1.id.trim()", [], { "types.rx": "export type F = () => void\nexport type D = { id: string }\n", "swap.rx": 'export type { F as D, D as F } from "./types.rx"\n' });
add("H8 unsafe export * barrel", 'import type { F } from "./star.rx"', "F", "$1()", W, { "types.rx": "export type F = () => void\n", "star.rx": 'export * from "./types.rx"\n' });
add("H9 safe export * barrel data", 'import type { D } from "./star.rx"', "D", "$1.id.trim()", [], { "types.rx": "export type D = { id: string }\n", "star.rx": 'export * from "./types.rx"\n' });
add("H10 unsafe exported alias of an applied generic", 'import type { FB } from "./types.rx"', "FB", "$1.v()", W, { "types.rx": "type Box<T> = { v: T }\nexport type FB = Box<() => void>\n" });
add("H11 unsafe exported alias using a private function alias", 'import type { H } from "./types.rx"', "H", "$1.v()", W, { "types.rx": "type P = () => void\nexport type H = { v: P }\n" });
add("H12 unsafe mutual recursion across modules", 'import type { A } from "./a.rx"', "A", "$1.b.k()", W, { "a.rx": 'import type { B } from "./b.rx"\nexport type A = { b: B }\n', "b.rx": 'import type { A } from "./a.rx"\nexport type B = { a: A | null; k: () => void }\n' });
add("H13 safe mutual recursion across modules, data", 'import type { A } from "./a.rx"', "A", "$1.b.id.trim()", [], { "a.rx": 'import type { B } from "./b.rx"\nexport type A = { b: B }\n', "b.rx": 'import type { A } from "./a.rx"\nexport type B = { a: A | null; id: string }\n' });
export default out;
