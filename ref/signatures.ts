// A module's signature as text (MO-9b), read by both compilers from a `.d.rx` in its module's place. What is asked does not
// rest on the two agreeing (`ref/crate.ts --signatures` asks that of the same programs):
//   - READ, the written rows: each is read as the same text, or refused where it is said to be, with the message said;
//   - every prefix of each, and each with something put in or taken out at every token: it is refused, or all of it is
//     there when the signature is printed again. Nothing a reader does not know is passed over;
//   - MODULES: an importer gets the same verdict from the printed signature as from the module.
// The printed text is the crate's: a barrel re-exports the row, so its own signature says it. `node ref/signatures.ts [rxc]`.
import { runCompiler } from "../tooling/rx-language-server/src/rxc-process.js";
import { fileURLToPath } from "node:url";
import type { Request } from "./typewords.ts";

const HEAD = "// m.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=16\n";
/** A row, and what is said of it: nothing, it is printed as it is written; `{ as }`, as that; `{ no }`, what the error says. */
type Said = { as: string } | { no: string };
const READ: [row: string, said?: Said][] = [
  // every kind, with every row it may have
  ["source x: pending fails(./e.rx#A | Error) = …"], ["source x := …"], ['source x := … value({"fields":[["run",{"effect":"action"}]]})'],
  ["x"], ["x: io fixed pending lane fails(Error)"], ['x: pending value({"fields":[["a;b",{"pending":true}]]})'],
  ['pure fn x(a: string, ref b, c?: number, ...d: T[]): io pending fails(Error) rejects(Error) instantiates uses(./c.rx#k, ./c.rx#j unless c.name, loading) value({"args":[[0,0,[]]]}) borrows([["a",".b","()"]]) keeps([0]) relays([[0,0,1]]) mutates([0]) accepts(["0","1.run"]) answers(["0"])'],
  ["pure fn x()"], ["pure fn x<T extends { a: string }, U = () => void>(a: T, b: (x: U) => (y: T) => void)"],
  ["action x"], ["action x()"], ['action x(a, b?) rejects(./e.rx#A | Error) keeps([0]) relays([[0,0,1]]) awaits nowait([0]) accepts(["0"]) answers(["0"])'],
  ["server fn x(a, b) rejects(Error)"], ["server pure fn x()"],
  ['error x(a, b)\norigin ["x","./m.rx#x",3]'],
  ["context x"], ["context x: source pending fails(Error) Map<string, () => void> = …"], ["context x: { a: string; b?: (n: number) => void }"], ['context x = … value({"effect":"action"})'],
  // C-3, O-4b (version 10): a write of any source, a path of a parameter kept, relayed and called, a rest parameter's, with all
  // its answers; the sources a part of an instance reads; what a type is as data
  ['action x() writes(["*"])'], ['action x(a, b) keeps([0,[1,["k","()"]]]) relays([[0,0,[1,["k"]],["send","**"]]]) invokes([[0,["()"]],[1,["**"]]]) writes(["*","./m.rx#n"])'],
  ['pure fn x() value({"any":true,"fields":[["n",{"reads":["./m.rx#x.m","./m.rx#x.n"]}],["up",{"effect":"action","writes":["*","./m.rx#x.n"]}],["run",{"invokes":[[0,["...","1"]]]}]]})'],
  ['type x views({"render":false,"plain":false,"slots":[],"data":["id","due?"]})'], ['type x views({"render":false,"plain":false,"slots":[],"data":["=a","=*"]})'],
  // SF-3: what of its page a function reaches
  ['pure fn x(id): fixed page(["K"])'], ['x: fixed page(["x"])'], ['pure fn x(id): fixed page([""])', { no: "what of its page it reaches" }],
  // AC-4b: the declared questions a function asks, and those it puts out of date
  ['pure fn x(id) rejects(Error) asks(["./db.d.rx#one","*"])'], ['server pure fn x(id) rejects(Error) asks(["./db.d.rx#one"])'], ['server fn x(id) rejects(Error) updates(["./db.d.rx#all","./db.d.rx#one"])'],
  // AC-4b: what a component's runs do with what it is given
  ['component x(props: {}) runs([{"calls":["done"]},{"calls":["done","save"],"updates":[["./db.d.rx#all","move"]],"asks":["./db.d.rx#one"],"used":true},{"calls":["save"],"asks":["*"]}])'],
  ...['[]', '{}', '[{}]', '[{"calls":[]}]', '[{"calls":[""]}]', '[{"calls":["a"],"updates":[]}]', '[{"calls":["a"],"updates":[["n","move"]]}]', '[{"calls":["a"],"updates":[["./m.rx#n"]]}]', '[{"calls":["a"],"asks":["n"]}]', '[{"calls":["a"],"asks":[]}]', '[{"calls":["a"],"used":false}]', '[{"calls":["a"],"more":1}]'].map((s): [string, Said] => [`component x(props: {}) runs(${s})`, { no: "what its runs call" }]),
  ['action x runs([{"calls":["a"]}])', { no: "not an export" }],
  ["type x"], ['type x views({"render":true,"plain":false,"slots":[["a b",{"optional":true,"plain":false}]]})'],
  ["component x(props: {})"], ["component x(props: { a })"],
  ['component x(props: { ...props; a: view?|static syncResult; b: renders catches(*) provides(./c.rx#k, ./c.rx#j); c: takes(d pending fails(./e.rx#A | Error), e.f pending, g); d: unrendered action go catches(Error); e: catches(A | B) action (inline) catches(nothing); f: provides(*) }) made outlet fails(./e.rx#A | Error) uses(./c.rx#k, loading) retains(...props: module, a: ./c.rx#k, a: module) shape(roots p div; closes-p; a; form; children-at div; children-at p) calls([[["","a"]],[["./c.rx#k","b"]],[["","c"]]]) awaits([["./c.rx#k","b"]]) forwards([[["./c.rx#k","b"],["","a"]]]) nowait([["","a"]]) pends([["a","y"]]) drops(["a","on*!onClick"]) drafts([["d","",[["props.a.id","a"],["id"]]],["f","props.a",[["props.b.id","b"]],"Inner"]]) borrows([["a",".b","()"]]) lends({"a":[0]})'],
  ["component x(props: { a: unrendered action inferred here (AC-1b: it writes and awaits) catches(nothing) })"],
  // an older printer's
  ['x: pending actions([["a","b"]])', { as: 'x: pending value({"fields":[["a",{"fields":[["b",{"effect":"action"}]]}]]})' }],
  ['context x: T = … actions([["a"]])', { as: 'context x: T = … value({"fields":[["a",{"effect":"action"}]]})' }],
  // what a literal holds is TypeScript's
  ['pure fn x(a: number, b: ") : pending fails(")'], ['pure fn x(a: ") rejects(Error) uses(./c.rx#k")'], ['pure fn x<T extends ">(a): pending", U = \'"\'>(a: T)'], ["pure fn x(a: `)${\"`)\"}` | \"it's\", b: '\\') instantiates')"],
  ['pure fn x(a: " value({", b: " //")', { as: JSON.stringify('pure fn x(a: " value({", b: " //")').replaceAll("/", "\\/") }], ['context x: "= … value({" | "source" = …'], ['context x: " actions([" | "a  b"'],
  [JSON.stringify('pure fn x(a: {\n  b: ")"\n  c: string\n}): pending')],
  // a name may be a word of the language, or of a signature
  ...["source", "context", "pure", "server", "value", "keeps", "fails", "awaits", "ref", "made"].flatMap((n): [string][] => [[`${n}: pending`.replace(/^/, "NAME ")], [`pure fn ${n}(ref: string, ref ref, value: T) keeps([0])`.replace(/^/, "NAME ")], [`action ${n} awaits`.replace(/^/, "NAME ")], [`component ${n}(props: { catches: catches(*); action: action action catches(*); takes: takes(takes); view; a }) drops(["a"])`.replace(/^/, "NAME ")]]),
  ['NAME source value({"pending":true})'], ['NAME pure value({"pending":true})'],
  // a prop's name, in quotes where it would be read as something else; a folder may have brackets, commas and apostrophes
  ['component x(props: { "a;b"; "a) fails(X": catches(*); "x: y": takes("p q" pending, r.s); data-x; é }) retains("a: b": module)'],
  ["component x(props: { children: provides(./(auth)/[id]/it's.rx#k, ./a,b/c.rx#k) }) uses(./(auth)/a, b.rx#k, loading) retains(a: ./(x)/y,z.rx#k, a: module)"], ["pure fn x(a) uses(./(auth)/it's, ok.rx#k unless a.b, ./c.rx#k)"],
  // clauses in another order, or with no space between, are the same clauses
  ["pure fn x(a) instantiates uses(./c.rx#k) rejects(Error)", { as: "pure fn x(a) rejects(Error) instantiates uses(./c.rx#k)" }], ["component x(props:{a;b}) shape(a) fails(Error)", { as: "component x(props: { a; b }) fails(Error) shape(a)" }],
  ["source x  :pending=…", { as: "source x: pending = …" }], ["type x = { a: string }", { as: "type x" }], ["type x<T> = T[]", { as: "type x" }], ["x: pending // what it says", { as: "x: pending" }],
  // MO-9b: trivia in a type parameter never hides a row, and a literal keeps its spelling.
  ...["/* don't */", "/* :( */", "/* ` */", '/* " */', "/* > < } mutates([7]) */"].map((c): [string] => [`pure fn x<T ${c}>(a: number[]) mutates([0])`]),
  [JSON.stringify("pure fn x<T, // don't > ( `\nU = string>(a: T[]) mutates([0])").replaceAll("/", "\\/")],
  ['pure fn x<T extends "/* > */" | "//">(a: T)'],
  ["pure fn x(ref : T, ref ?: U)", { as: "pure fn x(ref: T, ref?: U)" }],
  ["pure fn x(a): pending\tio\trejects(Error)\tmutates( [0] )", { as: "pure fn x(a): io pending rejects(Error) mutates([0])" }],
  ["action x(a)\tawaits\tnowait([0])", { as: "action x(a) awaits nowait([0])" }],
  ["pure fn x(a) uses(./a)1/t.rx#k) mutates([0])"],
  ["component x(props: { a: provides(./a(1/t.rx#k) }) uses(./a)1/t.rx#k) retains(a: ./a(1/t.rx#k)"],
  ["pure fn x() uses(./bad) uses(./t.rx#k)", { no: "a context's key" }],
  // AC-1d, AC-1h: places in the module's sources, and what a component does with what it is given
  ['x state({"uses":[["./m.rx#n"]]})'], ['x state({"uses":[["./m.rx#n"]],"made":true})'], ['x state({"uses":[["./m.rx#n"]],"made":false})', { no: "places in the module's state" }], ['action x(a) state({"moves":[["./m.rx#n","*","done"]],"sees":[["use ./c.rx#k","n"]],"asks":[["use ./c.rx#k","set"]],"turns":[["./m.rx#n"]],"hands":[["./m.rx#n"]],"held":[["./m.rx#n"]],"puts":[[0,["./m.rx#n"]]]})'],
  ['pure fn x() instantiates state({"own":"./m.rx#x.","result":{"fields":[["set",{"moves":[["./m.rx#x.n"]]}]]}})'], ['x state({"from":[["./(a)/b, c.rx#n"]]})', { as: 'x state({"from":[["./%28a%29/b,%20c.rx#n"]]})' }],
  ['component x(props: {}) changes([{"kind":"stale","first":{"asks":[["props","set"]]},"then":{"at":[["props","n"]]},"names":["props.set(…)","props.n"]},{"kind":"lost","first":{"asks":[["use ./c.rx#k","set"]]},"then":{"at":[["./m.rx#n"]]},"names":["c.set(…)","n"],"ix":0},{"kind":"beside","first":{"asks":[["props","bump"]]},"then":{"at":[["props","n"]]},"names":["a","b"]}]) gives([["./c.rx#k",{"fields":[["n",{"from":[["./m.rx#x.n"]]}]]}]])'],
  ...['{"from":[[]]}', '{"moves":[]}', '[]', '{"from":[["n"]]}', '{"puts":[[-1,["./m.rx#n"]]]}', '{"puts":[[0,["./m.rx#n"],true]]}', '{"own":"x"}', '{"reads":[["./m.rx#n"]]}', '{"result":{"from":[["n"]]}}', '{"fields":[["n"]]}'].map((s): [string, Said] => [`x state(${s})`, { no: "places in the module's state" }]),
  ['action x() awaits state({"late":[["./m.rx#n"]],"counts":[["./m.rx#n"]],"safe":[]})'], ['context x: {} state({"fields":[["add",{"safe":[]}]]})'],
  ['component x(props: { save; "save()": unrendered action go catches(nothing) }) changes([{"kind":"holds","first":{"asks":[["props","save"]]},"then":{},"names":["go(…) calls props.save(…)",""]}])'],
  ['action x() state({"again":[]})'], ['x state({"fields":[["save",{"again":[["./db.d.rx#one"],["./db.d.rx#two"]]}]]})'],
  ...['[["one"]]', '[["./db.d.rx#one","id"]]', '[[]]', '["./db.d.rx#one"]', 'true', 'null', '[["@run","0"]]'].map((s): [string, Said] => [`action x() state({"again":${s}})`, { no: "places in the module's state" }]),
  ['action x() counts(["n"])', { no: "an action's rows near" }],
  ['source x := … state({"from":[["./m.rx#x"]]})', { no: "not an export" }], ['action x changes([])', { no: "not an export" }],
  ...['[]', '[{}]', '[{"kind":"late","first":{},"then":{},"names":["a","b"]}]', '[{"kind":"lost","first":{},"then":{},"names":["a","b"]}]', '[{"kind":"stale","first":{},"then":{},"names":["a","b"],"ix":0}]', '[{"kind":"stale","first":{"at":[["n"]]},"then":{},"names":["a","b"]}]', '[{"kind":"stale","first":{},"then":{},"names":["a"]}]'].map((s): [string, Said] => [`component x(props: {}) changes(${s})`, { no: "changes across props" }]),
  ...['[["k",{}]]', '[["./c.rx#k",{"at":1}]]', '[]'].map((s): [string, Said] => [`component x(props: {}) gives(${s})`, { no: "provided places" }]),
  ['x value({"args":[[0,{"context":"./c.rx#k"},[]]]})'],
  ['x value({"args":[[0,{"context":""},[]]]})', { no: "value signature" }],
  ['pure fn x(a) value({"result":{"args":[[0,{"context":"./lib.rxe"},[]]]}})', { no: "value signature" }],
  // Version 12. Compact value rows only reference earlier complete nodes.
  ['x value([[{"writes":["./m.rx#n"]},[],null],[{},[["k",0]],0]])',
    { as: 'x value({"fields":[["k",{"writes":["./m.rx#n"]}]],"result":{"writes":["./m.rx#n"]}})' }],
  ...['[]', '[[{},[],0]]', '[[{},[["k",1]],null]]', '[[{},[],null],[{},[],null]]',
    '[[{"result":{"opaque":true}},[],null]]', '[[{"bad":true},[],null]]',
    JSON.stringify(Array.from({ length: 12 }, (_,i) => [{}, i ? [["a",i-1],["b",i-1]] : [], null])),
  ].map((x): [string, Said] => [`x value(${x})`, { no: "value signature" }]),
  // Version 11. Argument references point only to an earlier concrete value of that call.
  ['pure fn x(f) value({"reads":[[0,0,["a"]],{"peek":"./m.rx#x"},{"watch":"./m.rx#x"}],"answers":[[{},[{"pending":true},0],[],false]]})'],
  ['action x(o) mutates([[0,["items","push"]]]) lists([0])'],
  ['pure fn x(a) lists(["return",0])'], ['pure fn x() records([["()"]])'],
  ...["[0]", "[{},1]", "[{},0,1]", "[{},-1]"].map((a): [string, Said] => [`x value({"runs":[[{},${a},"sync"]]})`, { no: "value signature" }]),
  // A second clause must fail at its start even if it is empty, malformed or separated from the first.
  ["pure fn x() rejects(A) rejects(B)", { no: "a fn's rows near 'rejects(B)'" }],
  ["pure fn x() rejects() uses(loading) instantiates rejects(B)", { no: "a fn's rows near 'rejects(B)'" }],
  ["pure fn x() rejects(A) rejects(B) uses(loading)", { no: "a fn's rows near 'rejects(B) uses(" }],
  ["pure fn x() rejects(A) rejects(((", { no: "a fn's rows near 'rejects((('" }],
  ["pure fn x() uses(loading) uses(./t.rx#k)", { no: "a fn's rows near 'uses(./t.rx#k)'" }],
  ["pure fn x() uses() rejects(A) instantiates uses(bad)", { no: "a fn's rows near 'uses(bad)'" }],
  ["pure fn x() uses(loading) uses(", { no: "a fn's rows near 'uses('" }],
  ["component x(props: { a; a: unrendered })", { no: "duplicate prop near 'a:" }],
  ['component x(props: { "a": view; b; a })', { no: "duplicate prop near 'a " }],
  ...["catches(A) renders catches(B)", "provides(*) provides(./t.rx#k)", "view view?|static", "takes() takes(b)", "action s catches(A) action t catches(B)", "syncResult syncResult", "renders renders", "unrendered unrendered"].map((words): [string, Said] => [`component x(props: { a: ${words} })`, { no: "a prop's words near" }]),
  // what is not one
  ["", { no: "a signature declares exports" }], ["fn x(a)", { no: "an equation's rows near 'x(a)'" }], ["const x: T", { no: "an equation's rows near 'x: T'" }], ["9x", { no: "not an export" }],
  ["x: wibble", { no: "an equation's rows near 'wibble'" }], ["x pending", { no: "an equation's rows near 'pending'" }], ["x: pendingfails(Error)", { no: "an equation's rows" }], ["x: fails(A) fails(B)", { no: "an equation's rows near 'fails(B)'" }], ["x: fails(Error", { no: "an equation's rows near 'fails(Error'" }],
  ["source x", { no: "a source's rows at the end" }], ["source x: pending", { no: "a source's rows at the end" }], ["source x: wibble = …", { no: "a source's rows near 'wibble = …'" }], ["source x = … more", { no: "a source's rows near 'more'" }],
  ["action x(a b)", { no: "action parameters" }], ["action x(a?, b)", { no: "action parameters" }], ["action x(a", { no: "an action's rows near '(a'" }], ["action x rejects(Error) junk", { no: "an action's rows near 'junk'" }], ["action x rejects(A) rejects(B)", { no: "an action's rows near 'rejects(B)'" }],
  ["error x(a: string)", { no: "an error's parameters" }], ["server fn x", { no: "a server fn's parameters" }], ["server fn x(a) instantiates", { no: "a server fn's rows near 'instantiates'" }],
  ["pure fn x", { no: "a fn's parameters" }], ["pure fn x(a: {)", { no: "a fn's parameters" }], ["pure fn x(a b)", { no: "a fn's parameters" }], ["pure fn x<T(a)", { no: "a fn's type parameters" }], ["pure fn x(...a, b)", { no: "a final value rest parameter" }],
  ["pure fn x()): pending", { no: "a fn's rows near '): pending'" }], ["pure fn x(a): fixed"], ["pure fn x(a): fixed instantiates", { no: "a fn's rows" }], ["pure fn x(a): pending junk", { no: "a fn's rows near 'junk'" }], ["pure fn x(a): T", { no: "a fn's rows near 'T'" }], ["pure fn x(a) uses(./c.rx#k", { no: "a fn's rows near 'uses(./c.rx#k'" }],
  ["context x T", { no: "a context's rows near 'T'" }], ["type x junk", { no: "a type's rows near 'junk'" }], ["type x views({})", { no: "type views" }],
  ["component x", { no: "a component's props" }], ["component x(props)", { no: "a component's props" }], ["component x(props: { a )", { no: "a component's props" }], ["component x(props: { a } junk)", { no: "a component's props" }], ["component x(props: { a b })", { no: "a prop's words near 'b '" }],
  ["component x(props: { a: wibble })", { no: "a prop's words near 'wibble '" }], ["component x(props: { a: catches })", { no: "a prop's words" }], ["component x(props: { a: catches(A })", { no: "a component's props" }], ["component x(props: { a: action catches(A) })", { no: "a prop's words" }], ["component x(props: { a: takes(b c) })", { no: "a list" }],
  ["component x(props: {}) junk", { no: "a component's rows near 'junk'" }], ["component x(props: {}) fails(Error) junk fails(", { no: "a component's rows near 'junk fails('" }], ["component x(props: {}) fails(Error", { no: "a component's rows near 'fails(Error'" }], ["component x(props: {}) fails(A) fails(B)", { no: "a component's rows near 'fails(B)'" }],
  ["component x(props: {}) madeup", { no: "a component's rows near 'madeup'" }], ["component x(props: {}) outlet made", { no: "a component's rows near 'made'" }], ["component x(props: {}) shape(wibble)", { no: "shape: wibble" }], ["component x(props: {}) retains(a)", { no: "retained props" }],
  ["x value({", { no: "a row's value" }], ['x value({"pending":true}', { no: "a row's value" }], ["x value({}) value({})", { no: "a row written twice" }], ["x keeps([0])", { no: "not an export" }], ["action x value({}) value({})", { no: "a row written twice" }], ["action x awaits([[\"a\"]])", { no: "not an export" }], ["component x(props: {}) awaits", { no: "not an export" }],
  ['"x: pending', { no: "invalid quoted export" }], ["pure fn x(a) keeps([0]) mutates([])", { no: "changed arguments" }], ["component x(props: {}) drafts([])", { no: "drafts" }], ["component x(props: {}) drafts([[\"d\",\"\",[]]])", { no: "drafts" }], ["component x(props: {}) drafts([[\"d\",\"\",[[\"a\"]],\"\"]])", { no: "drafts" }], ["component x(props: {}) drops([])", { no: "drops props" }],
];
const rowOf = (row: string) => row.replace(/^NAME /, "");
/** The export's name: what a barrel asks for. */
const nameOf = (row: string) => row.startsWith("NAME ") ? /^(?:(?:pure fn|action|component) )?(?:source(?= value))?([\w$]+)?/.exec(rowOf(row))![1] ?? "source" : "x";
const barrel = (id: string, row: string): Request => ({ id, entry: "b.rx", files: { "b.rx": `export { ${nameOf(row)} } from "./m.rx"\n`, "m.d.rx": `${HEAD}export ${rowOf(row)}\n` } });
/** Everything a row may lose or gain: its prefixes, and each of its tokens taken out or followed by something else. */
function* changed(row: string): Generator<string> {
  const ends = [...row.matchAll(/"(?:[^"\\]|\\.)*"|[\w$]+|\s+|./gsu)].map(m => [m.index, m.index + m[0].length]);
  for (const [a, z] of ends) { yield row.slice(0, z); yield row.slice(0, a) + row.slice(z); for (const more of [" junk", "junk ", ")", "(", ";", " fails(Error)", '"']) yield row.slice(0, z) + more + row.slice(z); }
}
const CHANGED = READ.filter(([row, said]) => !said && !/^"|^NAME/.test(row)).flatMap(([row]) => [...new Set(changed(row))].filter(r => r !== row && !r.includes("\n") && /^(?:(?:source|pure fn|action|server fn|server pure fn|error|context|type|component) )?x(?![\w$])/.test(r)));
/** A quote against a word is a path's apostrophe outside a type and TypeScript's inside one, where none may stand: on such a
 *  type the two readers need not agree, only read it whole or refuse it (`main`). */
const glued = (row: string) => /^pure fn/.test(row) && /["'`]/.test(row.replace(/(?<![\w$"'`])("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`\)\$\{"`\)"\}`)(?![\w$"'`])/g, " "));
export const signatureRequests = (): Request[] => [...READ.map(([row], i) => barrel(`row ${i}: ${row}`, row)), ...CHANGED.filter(row => !glued(row)).map((row, i) => barrel(`changed ${i}: ${row}`, row))];

/** Modules whose signature has to say something hard, and what applies them. */
const app = (names: string, body: string, more = "") => `import { ${names} } from "./m.rx"\n${more}source s := 1\nexport default component App() {\n  ${body}\n}\n`;
const Q = { "q.js": "", "q.d.rx": "export pure fn q(x: any): Promise<number> rejects(Error)\n" };
const MODULES: [what: string, files: Record<string, string>, codes: string[]][] = [
  ...["/* don't */", "/* :( */", "/* ` */", '/* " */', "/* > < } mutates([7]) */", "// > don't (\n"].map((c): [string, Record<string, string>, string[]] => [
    `a generic comment ${c} preserves a mutation`, {
      "main.rx": 'import { f } from "./m.rx"\nsource a := [1]\nexport default component App() {\n  <button onClick={() => { f(a) }}>add</button>\n}\n',
      "m.rx": `export fn f<T ${c}>(a: number[]) { a.push(1) }\n`,
    }, ["MUTATION_IN_PLACE"],
  ]),
  ...["a(1", "a)1"].map((folder): [string, Record<string, string>, string[]] => [
    `a context in ${folder}`, {
      "main.rx": app("C", "<C />"),
      "m.rx": `import { theme } from "./${folder}/t.rx"\nexport component C() {\n  t = use theme\n  <p>{t}</p>\n}\n`,
      [`${folder}/t.rx`]: "export context theme: string\n",
    }, ["CONTEXT_NOT_FOUND"],
  ]),
  ["a literal that spells a fn's rows", { "main.rx": app("f", `<p>{f(s, ") : pending fails(")}</p>`), "m.rx": `export fn f(a: number, b: ") : pending fails(") { a }\n` }, []],
  ["a literal that closes a generic", { "main.rx": app("f", `<p>{f(s, ") : pending fails(")}</p>`), "m.rx": `export fn f<T extends ") : pending fails(">(a: number, b: T) { a }\n` }, []],
  ["a literal in a nested callback", { "main.rx": app("f", "<p>{f(s, (x) => (y) => y)}</p>"), "m.rx": `export fn f(a: number, g: (x: ") instantiates") => (y: ") uses(") => any) { a }\n` }, []],
  ["a comment in a record type", { "main.rx": app("f", `<p>{f({ n: s, t: "" })}</p>`), "m.rx": `export fn f(a: {\n  n: number // don't ): pending\n  t: string\n}) { a.n }\n` }, []],
  ["a context in a route group", { "main.rx": app("C", "<C />"), "m.rx": `import { theme } from "./(auth)/a,b's.rx"\nexport component C() {\n  t = use theme\n  <p>{t}</p>\n}\n`, "(auth)/a,b's.rx": "export context theme: string\n" }, ["CONTEXT_NOT_FOUND"]],
  ["a provider in a route group", { "main.rx": app("C, P", "<P><C /></P>"), "m.rx": `import { theme } from "./(auth)/a,b's.rx"\nexport component C() {\n  t = use theme\n  <p>{t}</p>\n}\nexport component P(props: { children: View }) {\n  provide theme = "x"\n  <div>{props.children}</div>\n}\n`, "(auth)/a,b's.rx": "export context theme: string\n" }, []],
  ["an action the compiler inferred", { "main.rx": app("C", "<C id={await q(s)} />", `import { q } from "./q.js"\n`), "m.rx": `import { q } from "./q.js"\nexport component C(props: { id: number }) {\n  source n := 0\n  <button onClick={() => { try { let r = await q(1)\n n := r } catch (e) { }\n n := props.id }}>{n}</button>\n}\n`, ...Q }, ["UNCAUGHT_ACTION_FAILURE"]],
  ["a prop named like a row", { "main.rx": app("C", `<C {...{ "a) fails(X": s, "a;b": s }} />`), "m.rx": `export component C(props: { "a) fails(X": number; "a;b": number }) {\n  <p>{props["a) fails(X"]}{props["a;b"]}</p>\n}\n` }, []],
];
/** The programs, and each with the module `m.rx` known by its signature alone (`sig` its text). */
export const moduleRequests = (): Request[] => MODULES.map(([id, files]) => ({ id, entry: "main.rx", files }));

function main(bin: string): number {
  const run = (rs: Request[]): any[] => JSON.parse(runCompiler(bin, ["conform"], { input: JSON.stringify(rs), maxBuffer: 1 << 30 }));
  let bad = 0, refused = 0; const say = (what: string) => { if (bad++ < 30) console.log(`FAIL ${what}`); };
  const printed = (p: any) => (p.sigs["b.rx"] as string).split("\n").slice(1).filter(l => !/^origin \["\w+","\.\/m\.rx#\w+",\d+\]$/.test(l) || !p.known).join("\n").trimEnd();
  run(READ.map(([row], i) => barrel(String(i), row))).forEach((p, i) => {
    const [row, said] = READ[i];
    if (said && "no" in said) { const at = `m.d.rx:2: ${said.no}`; if (!p.error?.includes(at)) say(`${row}\n  is ${p.error ? `refused with ${p.error}` : "read"}, not refused with ${at}`); return; }
    if (p.error) return say(`${row}\n  is refused: ${p.error}`);
    if (row.startsWith("type ")) return;   // a barrel prints none
    const want = `export ${said ? said.as : rowOf(row)}`, have = printed(p).replace(/\norigin .*$/, row.includes("\norigin") ? "$&" : "");
    if (have.replace(/"\.\/m\.rx#x",\d+/, "") !== want.replace(/"\.\/m\.rx#x",\d+/, "")) say(`${row}\n  is read as ${have}`);
  });
  run(CHANGED.map((row, i) => barrel(String(i), row))).forEach((p, i) => {
    if (p.error) { refused++; return; }
    const line = printed(p).split("\n")[0].slice(7), have = line.startsWith('"') ? JSON.parse(line) : line, want = CHANGED[i];
    if (want.startsWith("type ")) return;   // a type is TypeScript's: the barrel prints none
    // every word is there; a path may be written shorter, what a row repeats once, and a clause that holds nothing not at all
    const facts = (s: string) => [...new Set(s.replace(/\s\/\/.*$/, "").replace(/%([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\(\s*nothing\s*\)/g, "()").replace(/\b(fails|rejects|catches|provides|uses|retains|takes|shape|keeps)\((?:\s*|\[\])\)/g, "").match(/[\w$]+|[*?…]/g))].sort().join(" ");
    if (facts(have) !== facts(want)) say(`${want}\n  is read as ${have}: something in it was passed over`);
  });
  const whole = run(moduleRequests()), codes = (p: any, file: string) => p.error ?? (p.diags as any[]).filter(d => (d.file ?? "main.rx") === file).map(d => d.code).join(" ");
  const back = run(MODULES.map(([id, files], i) => { const { "m.rx": _, ...rest } = files; return { id, entry: "main.rx", files: { ...rest, "m.d.rx": whole[i].sigs?.["m.rx"] ?? "" } }; }));
  MODULES.forEach(([what,, want], i) => { for (const [how, p] of [["its modules", whole[i]], ["its signature", back[i]]] as const) if (codes(p, "main.rx") !== want.join(" ")) say(`${what}: by ${how} the importer gets ${codes(p, "main.rx") || "no diagnostic"}, not ${want.join(" ") || "none"}`); });
  console.log(`${READ.length} rows, ${CHANGED.length} changed ones (${refused} refused, the rest read whole), ${MODULES.length} modules by their signature: ${bad ? `${bad} wrong` : "all as said"}`);
  return bad ? 1 : 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv[2] ?? fileURLToPath(new URL("../compiler/target/release/rxc", import.meta.url))));
