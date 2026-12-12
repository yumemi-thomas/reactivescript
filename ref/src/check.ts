// The checker: spec/08-constraints.md made executable. Runs over the AST before the interpreter.
// Every diagnostic is an error (CN-1a). Codes keep Solid's names where one exists (CN-1b); `rule`
// is the spec rule enforced. Names resolve lexically (a component body sees its declaration
// site, never its caller — RG-7a); provisions resolve through the static application tree (RG-7b).
import * as V from "./value.ts";
import { instantiates, readsContext, factoryFields } from "./ast.ts";
import type { Decl, Expr, Markup, Param, Program, Stmt } from "./ast.ts";
import type { Diagnostic } from "./errors.ts";
import type { ModuleSet } from "./modules.ts";
import { splitTop, fieldRows, type JsDecl, type Shape } from "./parse.ts";
import { misnested, misnestedInside, P_CLOSERS, P_SCOPE, EMPTY_SHAPE, type Shape } from "./content.ts";
import { ModelBuilder, type Model, type RegionKind, type CompKind } from "./model.ts";
import { inferredAction, runFindings, scalarType, triggerText, type RunOpts } from "./infer.ts";

/** MO-10i (closed 2026-11-22): what is called on a draft is a method of plain data, by name — an Array's, a Map's, a Set's,
 *  a string's or a number's. `DRAFT_CALLBACKS` are the ones that call a function they are given, now, with parts of the data. */
const DRAFT_METHODS = new Set([
  "push", "pop", "shift", "unshift", "splice", "reverse", "fill", "copyWithin", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat", "join", "flat", "keys", "values", "entries", "with", "toReversed", "toSpliced",
  "set", "get", "has", "add", "delete", "clear",
  "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
  "toFixed", "toPrecision", "toString", "toLocaleString", "valueOf", "hasOwnProperty",
]);
const DRAFT_CALLBACKS = new Set(["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "reduce", "reduceRight", "sort", "toSorted"]);
/** W-1a: an Array's methods that change it in place. */
const ARRAY_MUTATORS = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);
const BUILTINS = new Set(["len", "str", "map", "filter", "sum", "fail", "fetch", "every", "indexOf"]);   // the scenario prelude; all pure
const isHandler = (attr: string) => /^on[A-Z:]/.test(attr) || attr === "ref";                // SC-4; `ref`: called once with the element (07 §4)

// ---------------------------------------------------------------- regions and symbols
export type Region = {
  id: number; depth: number;
  parent: Region | null;               // lexical
  component: Region | null;            // nearest enclosing component root (possibly self)
  isComponentRoot: boolean;
  provParent: Region | null;           // where provisions come from when not a component root (children: the component's root)
  appSites: Region[];                  // component roots: the regions it is applied in
  provides: Set<string>;
  catches?: Catch;                     // an `errored` body: what its boundary discharges (R-f-4)
  kids?: { comp: Region; site: Region; field?: string };   // children passed to a component: read where it reads props.children (R-f-5); `field`: what a prop carries, rendered where the component renders that prop (MO-11o)
  slots?: Record<string, RenderProp>;
  js?: boolean;                        // a declared JS component's root (MO-11a)
  sig?: CompSig;                       // an imported component's root: its signature stands in for its body (MO-3)
  key?: string;                        // E-5a: a component root's identity across modules (`file#name`), for what its props are given
};
// ---------------------------------------------------------------- failures (R-f)
/** What a catch or a boundary discharges: named classes, or every failure. `Error` is the top: only "all" discharges it. */
type Catch = Set<string> | "all";
/** A read of a component's prop: its failures are the argument's, known only at each application (R-f-5). `pre`: catches already applied. */
type PropRef = { comp: Region; field: string; pre: Catch[] };
type Fails = { cls: Set<string>; props: PropRef[] };
/** One step on the way up from a read: what it discharges — failures (`f`: a boundary or a catch) and provisions (`p`). */
type Step = { f?: Catch; p?: Catch };
/** Where a prop goes once read: up to the component's root (`term` null) or out of an action (an error). */
type PFEntry = { chain: Step[]; term: null | { line: number; name: string } };
const caught = (c: Catch, cls: string) => c === "all" || (cls !== "Error" && c.has(cls));
const escF = (chain: Step[], cls: string) => !chain.some(s => s.f && caught(s.f, cls));
const escP = (chain: Step[], name: string) => !chain.some(s => s.p && (s.p === "all" || s.p.has(name)));
/** MO-3: an exported component as an importer sees it — what escapes its root, the provisions it needs from above, and per prop
 *  what it discharges on every path from its reads (`f`, `p`), and what an action reading it catches. */
type RenderProp = { render: true; optional: boolean; plain: boolean };
export type TypeViews = { render: boolean; plain: boolean; slots: [string, Omit<RenderProp, "render">][] };
export type CompSig = { borrows?: string[][]; calls?: string[][]; providedActions?: string[][]; providedIo?: string[][]; made?: boolean; own: { cls: string; what: string; at?: string }[]; requires: string[]; props: Record<string, { f: Catch; p: Catch; rendered: boolean; action?: { f: Catch; name: string }; component?: boolean; render?: boolean; optional?: boolean; plain?: boolean; callback?: boolean; pure?: boolean; renders?: boolean; takes?: [string, boolean, string[]][] }>; shape?: Shape; stored?: Record<string, string[]> };   // shape: SV-7d; stored: O-3, a prop the component stores where it outlives it ("module", or a provision's key)
const noFails = (): Fails => ({ cls: new Set(), props: [] });
/** A context key (`file#name`, `@n` for one declared in a block) → its name. */
export const keyName = (k: string) => k.split("#").pop()!.replace(/@\d+$/, "");
const addF = (a: Fails, b: Fails) => { for (const x of b.cls) a.cls.add(x); a.props.push(...b.props); return a; };
const catchOf = (classes?: string[]): Catch => classes ? new Set(classes) : "all";
/** EF-5's cleanup shapes: a `return` of a closure anywhere in the body, a closure as its last expression, or an expression body that is one. */
function returnsClosure(f: Extract<Expr, { k: "fn" }>): boolean {
  const inStmts = (ss: Stmt[]): boolean => ss.some(s => (s.k === "return" && s.e?.k === "fn") || (s.k === "sif" && (inStmts(s.t) || inStmts(s.f))) || (s.k === "for" && inStmts(s.body)) || (s.k === "try" && (inStmts(s.body) || inStmts(s.handler ?? []) || inStmts(s.fin ?? []))));
  if (!f.stmts) return f.body.k === "fn";
  const last = f.stmts[f.stmts.length - 1];
  return inStmts(f.stmts) || (last?.k === "expr" && last.e.k === "fn");
}
/** A closure whose body makes another closure (O-3: what calling it returns may hold one). */
function containsFn(f: Extract<Expr, { k: "fn" }>): boolean {
  const any = (v: unknown): boolean => !!v && typeof v === "object" && (Array.isArray(v) ? v.some(any) : ((v as { k?: string }).k === "fn" || Object.values(v as object).some(any)));
  return any(f.body) || any(f.stmts ?? []);
}
/** A short rendering of an expression, for messages. */
function show(e: Expr): string {
  switch (e.k) {
    case "lit": return JSON.stringify(e.v); case "id": return e.name; case "member": return `${show(e.o)}.${e.p}`;
    case "call": return `${show(e.f)}(…)`; case "await": return `await ${show(e.e)}`; case "latest": return `latest ${show(e.e)}`;
    case "peek": return `peek ${show(e.e)}`; case "throw": return `throw ${show(e.e)}`; case "index": return `${show(e.o)}[…]`;
    case "use": return `use ${e.name}`; case "catch": return `${show(e.e)} catch …`; case "tpl": return "`…`"; case "bin": return `${show(e.l)} ${e.op} ${show(e.r)}`; case "if": return `${show(e.c)} ? … : …`;
    default: return "…";
  }
}
type SymKind = "source" | "eq" | "props" | "value" | "fn" | "action" | "comp" | "import" | "errclass" | "context" | "server";
/** MO-10k: the kinds of value the checker confines by mention (`Checker.tainted`): a value `renders` checked where it is
 *  bound (MO-11l); the instance a declared primitive made (E-10, E-5a). */
type Taint = "renders" | "instance";
type Sym = {
  kind: SymKind; name: string; region: Region; line: number;
  question?: boolean;                  // source x = e
  eqDecl?: Extract<Decl, { k: "eq" }>;  // a declared equation: a guess may sit over it (AC-3, ST-5c)
  value?: V.Value;
  callRead?: V.Value;
  io?: boolean;                        // calling it is io (R-io)
  borrows?: string[][];
  param?: boolean;                     // a fn's parameter: never a write target (O-4)
  instantiating?: boolean;             // fn with ref params or declarations (E-9)
  params?: Param[];
  arity?: [number, number];            // an action's required and total parameters (AC-1f)
  captures?: Sym[];                    // a value holding a closure: the reactive names it captured (O-3)
  retCaptures?: Sym[];                 // what calling that value can return holding (O-3)
  propOf?: { comp: Region; field: string };   // O-3: not a name but a prop's argument, stored — its captures are the caller's ("*": all of props)
  mapsRecords?: boolean;               // an unkeyed equation that maps into fresh records (ST-4b)
  rows?: () => Set<string>;            // inferred rows of its value (R-13)
  comp?: Extract<Decl, { k: "component" }>;
  expr?: Expr; env?: Env;              // an equation's (or a question source's) expression and the scope it reads in — C-3
  compRegion?: Region; compEnv?: Env;   // a component: its root region, and the scope its body names from
  failsT?: () => Fails;                // R-f-2: the failures of its value (an equation, a question source) or of a call (a fn)
  fnTail?: Expr; fnEnv?: Env;          // a fn: its result, for what an `await` of a call to it rejects with
  returnsPromise?: boolean;
  rejects?: Set<string>;               // an import: what its promises reject with (R-f-8)
  imported?: string;                   // a source imported from an .rx module: read-only here (MO-2)
  fromModule?: string;                 // MO-11o: an equation or source imported from this .rx module
  ctx?: { key: string; source: boolean; dflt: boolean; contract: { rows: Set<string>; fails: Set<string> } | null };
  side?: "server" | "client";          // 12 SF-5: JS that runs on one side only
  ioVia?: string;                      // 12 SF-1: a server fn that is io — the call in its body that makes it so
  serverRejects?: () => Set<string>;   // SF-6b: what a call's promise rejects with — its body's failures, and Error (transit)
  foreign?: Shape;                     // MO-10: a declared JS primitive (a fn) or an instance of one (an equation): what its result is
  rowOf?: { e: Expr; env: Env };       // E-5a: a `for` row's binding — the list it is a row of
  viaField?: boolean;                  // RFC 14: bound from a field of an instance (`w = size.width`), which tracks (MO-10b)
  reader?: boolean;                    // MO-10d: bound from a foreign accessor — it may hold, as a question's reader does
  cbs?: ([boolean, string[]] | null)[];   // MO-10g: where a declared JS fn takes callbacks
  held?: [string, boolean, string[]][];   // MO-10f: a JS fn's result fields that may hold or fail (field, holds, classes); on a binding of its result too
  needs?: string[];                    // MO-12b: the JS contexts a declared hook reads (keys) — a use at each call
  gives?: string[];                    // MO-12c: the JS contexts a declared factory's component provides to what it renders
  generated?: string;                  // MO-8l: a JS fn declared by a generated draft (node_modules/.rx-types): its package's specifier
  forwards?: boolean;                  // MO-11g: a declared JS fn that, inside a factory's arguments, hands the components it is given on
  undeclared?: string;                 // MO-8k: a JS import with no declaration in any of the four places: its specifier
  carrier?: boolean;                   // MO-11o: a declared fn whose result carries the components in its arguments
  carried?: { args: Expr[]; env: Env; under?: { parent: string; inside: string } };   // MO-11o: on an equation bound to such a call, those arguments; MO-11p: where it renders
  under?: { parent: string; inside: string };   // MO-11p: a carrying fn whose result renders at its parent's outlet
  drafts?: [number, number[]][];       // MO-10i: a JS fn's callbacks whose parameters are its drafts (argument index, parameter positions)
  partDrafts?: Record<string, [number, number[]][]>;   // MO-10i: the same, for its result's function parts (tuple index or field)
  jsDraft?: boolean;                   // MO-10i: a callback's parameter the library declares a draft: its paths are written
  draftFn?: number;                    // MO-10i: the closure whose parameter the draft is (its fnStack id)
  methods?: string[];
  rowKey?: string;                     // ST-4: `xs key id`, the field its rows are keyed by
  draftArgs?: number[];                // MO-10i (2026-11-22): a declared JS fn's parameters marked `draft`: changed in place by the call
  disposer?: boolean;                  // EF-5a (2026-11-22): a declared JS fn whose result is `() => void`: what undoes the call (a subscription's disposer)
  updater?: number[];                  // MO-10i (2026-11-22): a closure bound to this name that is used only as the callback of a function that hands it a draft: the parameter positions that are drafts
  retTy?: string;                      // MO-10k: a declared JS fn's result type as written (rows and `ref` taken out), and on a binding of its result or of a part of it, that part's: the closed set of what the value answers (`tyStep`)                  // E-10 (RFC 14, bounded): a primitive's declared methods(…), and on an instance it made, its own
  localRenders?: boolean;              // MO-11l (revised 2026-11-21): components `renders` checked where this was bound — it may not travel
  outlet?: boolean;                    // MO-11p: a JS component that renders, where it is written, what nests under its component
  carriedExpr?: { e: Expr; env: Env };   // MO-11o: every equation's expression, looked through for what it carries
  val?: { e: Expr; env: Env };          // MO-10k: the expression a name is bound to — an equation's, a local's
  srcs?: { e: Expr; env: Env }[];       // MO-10k: what else a name's value may come from — a closure's parameter: the call's other arguments and its receiver; a loop's variable: what it loops over; an effect's `$n`: its input
  paramOf?: Sym;                        // MO-10k: a parameter of an `.rx` fn or an action of this module: that name, whose calls' arguments it may be
  ofFn?: Expr;                          // MO-10k: a closure literal's parameter: that closure (the name it is bound to, if any, is fnOwner's)
  callArgs?: { e: Expr; env: Env }[];   // MO-10k: on such a name, every argument its calls in this module pass
  retFlows?: { names: Set<string>; env: Env };   // MO-10k: what an `.rx` fn or an action of this module may give back: the names its result mentions, in its scope
  canFail?: boolean;                    // MO-11l: an `.rx` fn of another module whose signature says it can fail (a failure carries what it was thrown with)
  rendersRoot?: boolean;               // MO-11n: renders(root), under a root of the library's own
  carries?: string[];                  // MO-11n: renders(root, ctx…): the JS contexts (keys) it provides inside that root
  renders?: boolean;                   // MO-11l: a declared JS fn that renders the components in its arguments where its result is bound
  nests?: { kids: string; inside: string };   // MO-11i: how a declared factory nests what it is given
  factory?: { args: Expr[]; env: Env; values?: string[]; nests?: { kids: string; inside: string }; exported?: Sym; here?: boolean; root?: boolean; carries?: string[] };   // here: MO-11l, applied where the result is bound   // MO-11f; exported: MO-11j, the component an importer sees: a component a JS factory made — the call's arguments, and the components in them
  origin?: string;
  errorKey?: string;
  exportKey?: string;                  // E-5a: an .rx import's `file#name`, whose changing the whole-program pass knows
  noProps?: string;                    // RG-4b: the props of `component C()`, which declares none — C's name: reading them is UNBOUND
  fnDecl?: Extract<Decl, { k: "fn" }>; declEnv?: Env;   // a fn's declaration and the scope it names from (SF-3: what it reaches)   // a context (RG-7): its identity, whether it carries a source, and its declared rows (null: inferred from its provisions)
};
function parameter(params: Param[] | undefined, i: number) {
  const last = params?.at(-1);
  return params?.[i] ?? (last?.rest ? last : undefined);
}
const reactiveKinds = new Set<SymKind>(["source", "eq", "props"]);

class Env {
  vars = new Map<string, Sym>(); parent: Env | null; region: Region;
  constructor(parent: Env | null, region: Region) { this.parent = parent; this.region = region; }
  lookup(n: string): Sym | undefined { return this.vars.get(n) ?? this.parent?.lookup(n); }
}
type Consumer = Region | Sym;
// Shared only within one inference. Summarizing the result and walking
// immediate calls often visit the same callee and its entire body.
class Inference extends Set<Sym> {
  cache = new Map<Expr, { depth: number; value: V.Value }>();
}
type PropUse = { steps: string[]; target?: never } | { target: [Consumer, string]; steps?: never };
type Ctx = { scope: "reactive" | "imperative"; inFn?: boolean; inAction?: boolean; server?: boolean };   // server: inside a server function's body (12)

// ---------------------------------------------------------------- free names
/** Free identifiers of an expression (`pre:x` for `pre x`), minus names bound inside it. */
export function freeNames(e: Expr, bound: Set<string>, out: Set<string>): void {
  const go = (x: Expr) => freeNames(x, bound, out);
  switch (e.k) {
    case "lit": case "use": return;
    case "id": if (!bound.has(e.name)) out.add(e.name); return;
    case "pre": if (!bound.has(e.name)) out.add(`pre:${e.name}`); return;
    case "peek": go(e.e); return;
    case "await": go(e.e); if (e.init) go(e.init); return;
    case "latest": case "pending": case "un": case "spread": case "omit": go(e.e); return;
    case "bin": go(e.l); go(e.r); return;
    case "if": go(e.c); go(e.t); go(e.f); return;
    case "tpl": for (const p of e.parts) if (typeof p !== "string") go(p); return;
    case "member": go(e.o); return;
    case "index": go(e.o); go(e.i); return;
    case "call": go(e.f); e.args.forEach(go); return;
    case "arr": e.items.forEach(go); return;
    case "rec": for (const f of e.fields) go("spread" in f ? f.spread : f.v); return;
    case "fn": { const b = new Set([...bound, ...e.params]); freeNames(e.body, b, out); if (e.stmts) freeNamesStmts(e.stmts, b, out); return; }
    case "draft": { go(e.seed); freeNamesStmts(e.body, new Set([...bound, "d"]), out); return; }
    case "throw": go(e.e); return;
    case "catch": go(e.e); freeNames(e.alt, e.name ? new Set([...bound, e.name]) : bound, out); return;
  }
}
/** C-3a: what a value written by an apply block is computed from — the names its expression reads, and the names it
 *  calls. Not what is under `peek(…)` (a reading said to be taken once), nor what a statement-bodied closure reads (it
 *  runs later, as an event of its own). */
export function writeReads(e: Expr, bound: Set<string>, names: Set<string>, callees: Set<string>): void {
  const go = (x: Expr) => writeReads(x, bound, names, callees);
  switch (e.k) {
    case "lit": case "use": case "pre": case "peek": case "draft": case "stylemap": case "serverfn": return;
    case "id": if (!bound.has(e.name)) names.add(e.name); return;
    case "await": go(e.e); if (e.init) go(e.init); return;
    case "latest": case "pending": case "un": case "spread": case "omit": case "throw": go(e.e); return;
    case "bin": go(e.l); go(e.r); return;
    case "if": go(e.c); go(e.t); go(e.f); return;
    case "tpl": for (const p of e.parts) if (typeof p !== "string") go(p); return;
    case "member": go(e.o); return;
    case "index": go(e.o); go(e.i); return;
    case "call": if (e.f.k === "id" && !bound.has(e.f.name)) callees.add(e.f.name); else go(e.f); e.args.forEach(go); return;
    case "arr": e.items.forEach(go); return;
    case "rec": for (const f of e.fields) go("spread" in f ? f.spread : f.v); return;
    case "fn": if (!e.stmts) writeReads(e.body, new Set([...bound, ...e.params]), names, callees); return;
    case "catch": go(e.e); writeReads(e.alt, e.name ? new Set([...bound, e.name]) : bound, names, callees); return;
  }
}
function freeNamesStmts(ss: Stmt[], bound0: Set<string>, out: Set<string>): void {
  const bound = new Set(bound0);
  for (const s of ss) {
    const go = (x: Expr) => freeNames(x, bound, out);
    switch (s.k) {
      case "let": go(s.e); bound.add(s.name); break;
      case "write": case "optimistic": if (!s.target.ctx && !bound.has(s.target.name)) out.add(s.target.name); s.target.path.forEach(p => typeof p !== "string" && go(p)); go(s.e); break;
      case "expr": case "throw": go(s.e); break;
      case "return": if (s.e) go(s.e); break;
      case "refresh": case "affects": if (!bound.has(s.name)) out.add(s.name); break;
      case "action": freeNamesStmts(s.body, bound, out); break;
      case "sif": go(s.c); freeNamesStmts(s.t, bound, out); freeNamesStmts(s.f, bound, out); break;
      case "for": go(s.e); freeNamesStmts(s.body, new Set([...bound, s.name]), out); break;
      case "try": freeNamesStmts(s.body, bound, out); if (s.handler) freeNamesStmts(s.handler, new Set([...bound, ...(s.catchName ? [s.catchName] : [])]), out); if (s.fin) freeNamesStmts(s.fin, bound, out); break;
    }
  }
}
/** MO-10k: the builtins that answer a primitive, whatever they are given */
const SCALAR_BUILTINS = new Set(["len", "str", "sum", "every", "indexOf"]);
/** MO-10k (ruled 2026-11-22): the names an expression's value may come from, **by mention**. One syntactic rule, no values
 *  followed: a value comes from the names written in the expression, except where what is written there cannot be handed
 *  on — an operand of an operator that makes a primitive (arithmetic, a comparison, `!`, `typeof`, a template), a
 *  condition, a key, the argument of a builtin that answers a primitive (`len`, `str`, `sum`, `every`, `indexOf`). A call
 *  is opaque: what it gives may be anything it was given (its callee, its arguments); a closure gives what it returns (its
 *  parameters give nothing by themselves: the call that hands them a value is where they are named). Names bound inside
 *  (`bound`) give nothing; a closure's own locals (`locals`) give what their values do. `use c` is written `use:c`, for
 *  the checks that must know a value came from where they cannot look. */
/** Where a name is written as a call's whole argument: `f(x)` gives `x → (f, 0)`. Read off the module's tree as data, so it
 *  sees every call, in every view, handler and statement. */
export function argCalls(v: unknown, out: Map<string, [string, number][]>): void {
  if (Array.isArray(v)) { for (const x of v) argCalls(x, out); return; }
  if (!v || typeof v !== "object") return;
  const o = v as { k?: string; f?: { k?: string; name?: string }; args?: { k?: string; name?: string }[] };
  if (o.k === "call" && o.f?.k === "id" && typeof o.f.name === "string" && Array.isArray(o.args)) o.args.forEach((a, i) => { if (a?.k === "id" && typeof a.name === "string") { let xs = out.get(a.name); if (!xs) { xs = []; out.set(a.name, xs); } xs.push([o.f!.name!, i]); } });
  for (const x of Object.values(v)) argCalls(x, out);
}
/** ST-4d: a key two rows of a list literal share — `[{ id: 1, … }, { id: 1, … }]` keyed by `id` — as written. */
function duplicateKey(e: Expr, key: string): string | undefined {
  if (e.k !== "arr") return undefined;
  const seen: string[] = [];
  for (const it of e.items) {
    if (it.k !== "rec") continue;
    const v = recField(it.fields, key); if (!v || v.k !== "lit" || v.v === undefined || v.v === null) continue;
    const shown = show(v);
    if (seen.includes(shown)) return shown;
    seen.push(shown);
  }
  return undefined;
}
/** What `flows` asks of where it is read: whether a name is a builtin there (not bound), and whether an expression is a
 *  primitive by its declaration (`Checker.declPrim`). */
type Look = { builtin: (n: string) => boolean; prim: (e: Expr) => boolean };
/** The name a path is read from: `table` of `table.getState().page`. */
function pathRoot(e: Expr): string | undefined {
  if (e.k === "id") return e.name;
  if (e.k === "member" || e.k === "index") return pathRoot(e.o);
  if (e.k === "call") return pathRoot(e.f);
  return undefined;
}
function matchesActionPath(path: string[], pick: string[]) {
  const deep = pick.at(-1) === "**";
  const n = pick.length - Number(deep);
  return (deep ? path.length >= n : path.length === n) && pick.slice(0, n).every((k, i) => k === "*" || path[i] === "*" || k === path[i]);
}
type RecFields = Extract<Expr, { k: "rec" }>["fields"];
function recField(fields: RecFields, key: string): Expr | undefined {
  if (fields.some(f => "spread" in f)) return undefined;
  const hit = fields.filter(f => !("spread" in f) && f.key === key);
  return hit.length === 1 ? (hit[0] as { v: Expr }).v : undefined;
}
/** A slot of a literal written where it is read: `[clock, 5][1]` is `5`, `{ a: x, b: y }.b` is `y`. Only what the
 *  expression itself says: no spread before the slot, one field of that name. */
function literalPart(e: Expr): Expr | undefined {
  if (e.k === "index") {
    if (e.o.k === "arr" && e.i.k === "lit" && typeof e.i.v === "number") { const k = litKey(e.i); if (k === undefined) return undefined; const n = Number(k); if (e.o.items.slice(0, n + 1).some(x => x.k === "spread")) return undefined; return e.o.items[n]; }
    if (e.o.k === "rec") { const k = litKey(e.i); return k === undefined ? undefined : recField(e.o.fields, k); }
    return undefined;
  }
  if (e.k === "member" && e.o.k === "rec") return recField(e.o.fields, e.p);
  return undefined;
}
function flows(e: Expr, bound: Set<string>, locals: Map<string, Set<string>>, builtin: Look, out: Set<string>): void {
  const go = (x: Expr) => flows(x, bound, locals, builtin, out);
  // what its declaration says is a primitive holds nothing (a declared scalar field, what a declared method answers)
  if ((e.k === "member" || e.k === "index" || e.k === "call") && (() => { const n = pathRoot(e); return n !== undefined && !bound.has(n) && !locals.has(n); })() && builtin.prim(e)) return;
  switch (e.k) {
    case "lit": case "tpl": case "un": case "pending": case "stylemap": case "serverfn": return;
    case "id": { const l = locals.get(e.name); if (l) { for (const n of l) out.add(n); } else if (!bound.has(e.name)) out.add(e.name); return; }
    case "pre": if (!bound.has(e.name)) out.add(e.name); if (e.init) go(e.init); return;
    case "use": out.add(`use:${e.name}`); return;
    case "peek": case "latest": case "spread": case "omit": case "throw": go(e.e); return;
    case "await": go(e.e); if (e.init) go(e.init); return;
    case "bin": if (e.op === "??" || e.op === "||" || e.op === "&&") { go(e.l); go(e.r); } return;
    case "if": go(e.t); go(e.f); return;
    case "member": case "index": go(literalPart(e) ?? e.o); return;                       // a slot of a literal written here is that slot: `[clock, 5][1]` is `5`
    case "call": if (e.f.k === "id" && SCALAR_BUILTINS.has(e.f.name) && !bound.has(e.f.name) && !locals.has(e.f.name) && builtin.builtin(e.f.name)) return; go(e.f); e.args.forEach(go); return;
    case "arr": e.items.forEach(go); return;
    case "rec": for (const f of e.fields) go("spread" in f ? f.spread : f.v); return;
    case "fn": {
      const ps = e.params.map(p => p.replace(/^\.\.\./, "")); const b = new Set([...bound, ...ps]); const ls = new Map(locals); for (const p of ps) ls.delete(p);
      if (e.stmts) flowsReturns(e.stmts, b, ls, builtin, out); else flows(e.body, b, ls, builtin, out);
      return;
    }
    case "catch": { go(e.e); if (e.name) { const ls = new Map(locals); ls.delete(e.name); flows(e.alt, new Set([...bound, e.name]), ls, builtin, out); } else go(e.alt); return; }
    case "draft": {
      go(e.seed); const b = new Set([...bound, "d"]); const ls = new Map(locals); ls.delete("d");
      for (const s of e.body) {
        if (s.k === "let") { const v = new Set<string>(); flows(s.e, b, ls, builtin, v); b.delete(s.name); ls.set(s.name, v); }
        else if (s.k === "write") flows(s.e, b, ls, builtin, out);
      }
      return;
    }
  }
}
/** What a statement body returns (`flows`): each `return`'s value, its `let`s standing for their values. */
function flowsReturns(ss: Stmt[], bound: Set<string>, locals: Map<string, Set<string>>, builtin: Look, out: Set<string>): void {
  for (const s of ss) {
    switch (s.k) {
      case "let": { const v = new Set<string>(); flows(s.e, bound, locals, builtin, v); bound.delete(s.name); locals.set(s.name, v); break; }
      case "return": if (s.e) flows(s.e, bound, locals, builtin, out); break;
      case "sif": flowsReturns(s.t, new Set(bound), new Map(locals), builtin, out); flowsReturns(s.f, new Set(bound), new Map(locals), builtin, out); break;
      case "for": { const v = new Set<string>(); flows(s.e, bound, locals, builtin, v); const b = new Set(bound); const ls = new Map(locals); b.delete(s.name); ls.set(s.name, v); flowsReturns(s.body, b, ls, builtin, out); break; }
      case "action": flowsReturns(s.body, new Set(bound), new Map(locals), builtin, out); break;
      case "try": {
        flowsReturns(s.body, new Set(bound), new Map(locals), builtin, out);
        if (s.handler) { const b = new Set(bound); const ls = new Map(locals); if (s.catchName) { b.add(s.catchName); ls.delete(s.catchName); } flowsReturns(s.handler, b, ls, builtin, out); }
        if (s.fin) flowsReturns(s.fin, new Set(bound), new Map(locals), builtin, out);
        break;
      }
    }
  }
}
/** What an `.rx` fn gives (`flows`): its tail, its own equations and sources standing for their values, its parameters for
 *  nothing. */
function flowsFn(params: Param[], decls: Decl[], tail: Expr, builtin: Look, out: Set<string>): void {
  const bound = new Set(params.map(p => p.name)); const locals = new Map<string, Set<string>>();
  for (const d of decls) if ("name" in d) bound.add(d.name);
  // equations may be read before they are written: to a fixpoint (a name gives what any name it reads gives)
  for (;;) {
    let grew = false;
    for (const d of decls) {
      if (d.k !== "eq" && d.k !== "source") continue;
      const v = new Set<string>(); const b = new Set(bound); for (const k of locals.keys()) b.delete(k);
      flows(d.k === "eq" ? d.e : d.init, b, locals, builtin, v);
      let old = locals.get(d.name); if (!old) { old = new Set(); locals.set(d.name, old); }
      const n0 = old.size; for (const x of v) old.add(x); if (old.size !== n0) grew = true;
    }
    if (!grew) break;
  }
  for (const k of locals.keys()) bound.delete(k);
  flows(tail, bound, locals, builtin, out);
}
/** Free names outside `peek` — the reads that make an initializer a snapshot (E-4). */
/** RFC 14: the names read outside `peek` at the root of a field or index read (`size.width`, `todos.items[0]`): a
 *  primitive's instance never changes, but what is read through it tracks (MO-10b); a method called on it is not a read
 *  of a field. */
/** A method callee: `o.p`, or `o["p"]` — a literal key names the method as a dot does (RFC 14, 34). */
function methodCallee(f: Expr): { o: Expr; p: string } | undefined {
  if (f.k === "member") return { o: f.o, p: f.p };
  if (f.k === "index" && !(f.i.k === "lit" && typeof f.i.v === "number")) { const p = litKey(f.i); if (p !== undefined) return { o: f.o, p }; }
  return undefined;
}
function rootedReads(e: Expr, out: Set<string>): void {
  if (e.k === "peek" || e.k === "fn") return;
  const mc = e.k === "call" ? methodCallee(e.f) : undefined;
  if (e.k === "call" && mc) {                                            // a method called on the instance (`route.addChildren(…)`) reads
    if (mc.o.k !== "id") rootedReads(mc.o, out);                         // no field of it; a field on the way does (`a.b.m()` reads b)
    for (const x of e.args) rootedReads(x, out);
    return;
  }
  if (e.k === "member" || e.k === "index") {
    let x: Expr = e; while (x.k === "member" || x.k === "index") { if (x.k === "index") rootedReads(x.i, out); x = x.o; }
    if (x.k === "id") out.add(x.name); else rootedReads(x, out);
    return;
  }
  for (const v of Object.values(e as object)) {
    if (Array.isArray(v)) v.forEach(x => { if (x && typeof x === "object") { if ("k" in x) rootedReads(x as Expr, out); else if ("v" in x) rootedReads((x as { v: Expr }).v, out); else if ("spread" in x) rootedReads((x as { spread: Expr }).spread, out); } });
    else if (v && typeof v === "object" && "k" in (v as object)) rootedReads(v as Expr, out);
  }
}
/** RFC 14 (bounded, 2026-11-21): the methods called on a name outside `peek` and closures (`route.addChildren(…)`):
 *  what a stable instance keeps stable only when its declaration names the method. */
function methodCalls(e: Expr, out: [string, string][]): void {
  if (e.k === "peek" || e.k === "fn") return;
  const m = e.k === "call" ? methodCallee(e.f) : undefined;
  if (m && m.o.k === "id") out.push([m.o.name, m.p]);
  for (const x of subExprs(e)) methodCalls(x, out);
}
function readsOutsidePeek(e: Expr, out: Set<string>): void {
  if (e.k === "peek") return;
  if (e.k === "fn") return;                                             // a closure literal reads nothing now
  const tmp = new Set<string>();
  switch (e.k) {
    case "id": out.add(e.name); return;
    case "pre": out.add(e.name); return;
    default: {
      for (const v of Object.values(e as object)) {
        if (Array.isArray(v)) v.forEach(x => { if (x && typeof x === "object") { if ("k" in x) readsOutsidePeek(x as Expr, out); else if ("v" in x) readsOutsidePeek((x as { v: Expr }).v, out); else if ("spread" in x) readsOutsidePeek((x as { spread: Expr }).spread, out); } });
        else if (v && typeof v === "object" && "k" in (v as object)) readsOutsidePeek(v as Expr, out);
      }
      void tmp;
    }
  }
}
/** The expressions directly under `e` (a record's field values and spreads included). */
function subExprs(e: Expr): Expr[] {
  const out: Expr[] = [];
  for (const v of Object.values(e as object)) {
    if (Array.isArray(v)) { for (const x of v) if (x && typeof x === "object") { if ("k" in x) out.push(x as Expr); else if ("v" in x) out.push((x as { v: Expr }).v); else if ("spread" in x) out.push((x as { spread: Expr }).spread); } }
    else if (v && typeof v === "object" && "k" in (v as object)) out.push(v as Expr);
  }
  return out;
}
/** E-5a: the outermost `peek`s of an expression, outside closures (a closure's body is read when it is called). */
/** MO-11a, MO-8k: what UNKNOWN_COMPONENT says for a JS import — where its declaration goes, and for a package how to draft one. */
export function unknownJsComponent(tag: string, from?: string): string {
  const pkg = from !== undefined && !from.startsWith(".") && !from.startsWith("/");
  return pkg
    ? `<${tag}> is imported from ${from}, which has no declaration: write rx-types/${from}.d.rx with \`export component ${tag}(props: { … })\`, or draft it from the package's types: \`npx rx-declare ${from} --out rx-types/${from}.d.rx\` (MO-8k, MO-11a)`
    : `<${tag}> is imported from JS, which declares no component ${tag}: declare it beside the module, \`export component ${tag}(props: { … })\` (MO-11a)`;
}

function peeksIn(e: Expr, out: Extract<Expr, { k: "peek" }>[] = []): Extract<Expr, { k: "peek" }>[] {
  if (e.k === "peek") { out.push(e); return out; }
  if (e.k === "fn" || e.k === "serverfn") return out;
  for (const x of subExprs(e)) peeksIn(x, out);
  return out;
}
/** E-5a: whether a value can change: by what this module sees (`yes`), or only if one of `deps` does — a prop of a component
 *  (`prop|file#Comp|field`, `*` for all of them), a context's provisions (`ctx|key`), an .rx module's export (`exp|file#name`). */
type Ch = { yes: boolean; deps: Set<string> };
const noCh = (): Ch => ({ yes: false, deps: new Set() });
/** E-5a: what a module tells the whole-program pass — the arguments its applications give each prop, its provisions, its
 *  exports, the components it passes as values (their props come from JS), and the kept peeks that wait on the rest. */
export type PeekFacts = { apps: { key: string; field: string; ch: Ch }[]; provs: { key: string; ch: Ch }[]; exports: { key: string; ch: Ch }[];
  escapes: string[]; exported: string[]; aliases: [string, string][]; deferred: { line: number; peek: Expr; p: Ch; o: Ch }[] };
const keptMsg = (p: Extract<Expr, { k: "peek" }>, why: string) => `\`${show(p)}\` is kept where it is read, but ${why} — it would keep its first value: drop peek to read it live, or name the snapshot, \`source saved := ${show(p)}\``;
/** E-5a: why a kept peek's value can change, when this module alone cannot tell that it does not. */
function whyOf(p: Extract<Expr, { k: "peek" }>, c: Ch): string {
  const what = show(p.e); const d = [...c.deps];
  return c.yes ? `${what} changes` : d.some(x => x.startsWith("prop|")) ? `${what} ${d.some(x => x.startsWith("prop|") && what.includes(".") && x.split("|").pop() === what.slice(what.indexOf(".") + 1)) ? "is a prop" : "comes from a prop"}: the parent can change it` :   // `props.value` is the prop; `r.x`, a row of `props.rows`, comes from one
     d.some(x => x.startsWith("ctx|")) ? `${what} reads a provision, which can change` : `${what} is imported and can change`;
}
/** E-5a, the whole-program pass: each prop, provision and export changes when what can reach it does (a least fixpoint);
 *  then each kept peek that waited on them is decided. A component the entry exports, or one passed as a value, is applied by
 *  JS: its props can change. A module known only by its signature (MO-9) is not seen: what comes from it can change. */
function resolvePeeks(all: [string, PeekFacts][], set: ModuleSet, hosts: string[] = []): Diagnostic[] {   // hosts: modules a JS host imports with ?rx-lib (CP-4d): their exported components are applied by JS
  const alias = new Map<string, string>(); for (const [, f] of all) for (const [a, b] of f.aliases) alias.set(a, b);
  const K = (k: string) => alias.get(k) ?? k;
  const seen = (k: string) => set.programs.has(k.split("#")[0]);
  const escapes = new Set<string>(); for (const [path, f] of all) { for (const k of f.escapes) escapes.add(K(k)); if (path === set.entry || hosts.includes(path)) for (const k of f.exported) escapes.add(K(k)); }
  const apps = all.flatMap(([, f]) => f.apps); const provs = all.flatMap(([, f]) => f.provs); const exps = new Map(all.flatMap(([, f]) => f.exports.map(x => [x.key, x.ch] as [string, Ch])));
  const truth = new Set<string>();
  const val = (c: Ch) => c.yes || [...c.deps].some(d => truth.has(d));
  const nodes = new Set<string>();
  for (const c of [...apps.map(a => a.ch), ...provs.map(p => p.ch), ...exps.values(), ...all.flatMap(([, f]) => f.deferred.flatMap(x => [x.p, x.o]))]) for (const d of c.deps) nodes.add(d);
  const holds = (n: string): boolean => {
    const [kind, key0, field] = n.split("|"); const key = K(key0);
    if (!seen(key)) return true;
    if (kind === "prop") return escapes.has(key) || apps.some(a => K(a.key) === key && (field === "*" || a.field === field || a.field === "*") && val(a.ch));
    if (kind === "ctx") return provs.some(p => p.key === key && val(p.ch));
    const x = exps.get(key); return !x || val(x);
  };
  for (let grew = true; grew;) { grew = false; for (const n of nodes) if (!truth.has(n) && holds(n)) { truth.add(n); grew = true; } }
  const out: Diagnostic[] = [];
  for (const [path, f] of all) for (const x of f.deferred) {
    if (!val(x.p) || val(x.o)) continue;
    const d: Diagnostic = { code: "SNAPSHOT_KEPT", rule: "E-5a", line: x.line, msg: keptMsg(x.peek as Extract<Expr, { k: "peek" }>, `${show((x.peek as Extract<Expr, { k: "peek" }>).e)} changes`), file: path };
    if (!out.some(y => y.file === d.file && y.line === d.line && y.msg === d.msg)) out.push(d);
  }
  return out;
}
const mapsIntoRecords = (e: Expr): boolean => {                         // `map(xs, x => ({…}))` / `xs.map(x => ({…}))`
  if (e.k !== "call") return false;
  const fnArg = e.f.k === "id" && e.f.name === "map" ? e.args[1] : e.f.k === "member" && e.f.p === "map" ? e.args[0] : undefined;
  return !!fnArg && fnArg.k === "fn" && !fnArg.stmts && fnArg.body.k === "rec";
};
/** SV-7b: the provision a `loading` region makes for its content — what a reader of a client question needs above it. */
const HOLD = "$hold";
/** 12 SF-1d: the server fn a declaration's value is — itself, or wrapped by calls (\`GET(server fn …)\`, \`live(GET(…))\`). */
export function unwrapServer(e: Expr): Extract<Expr, { k: "serverfn" }> | null {
  if (e.k === "serverfn") return e;
  if (e.k === "call") { const inner = e.args.map(unwrapServer).filter(Boolean); return inner.length === 1 ? inner[0] : null; }
  return null;
}
const ROW_WORDS = /^((?:io|pending|lane|fails\([^)]*\))\s+)+/;

// ---------------------------------------------------------------- the checker
/** MO-3: what an importer sees of each export — rows, parameters, and for a component its summary. Never its body. */
export type ExportSig =
  | { kind: "source"; value?: V.Value; question: boolean; rows: string[]; fails: string[] }
  | { kind: "eq"; value?: V.Value; rows: string[]; fails: string[]; io: boolean }
  | { kind: "fn"; tparams?: string; needs?: string[]; borrows?: string[][]; value?: V.Value; params: Param[]; instantiating: boolean; rows: string[]; fails: string[]; rejects: string[] }
  | { kind: "action"; params?: string[] }
  | { kind: "server"; io: boolean; params: string[]; rejects: string[] }   // 12 SF-1c
  | { kind: "errclass"; params: string[] }
  | { kind: "comp"; sig: CompSig }
  | { kind: "context"; value?: V.Value; key: string; source: boolean; dflt: boolean; rows: string[]; fails: string[]; type?: string }
  | { kind: "type"; views: TypeViews };                                                                   // `export type T`: importable, binds no value (MO-6c)   // an exported context: its written type is the contract (RG-7e)
export type ModSig = { file: string; origins?: Map<string, [string, number]>; exports: Map<string, ExportSig> };
export type SetupCalls = Map<Expr, "native" | "host">;
type Opts = { setups?: SetupCalls; sigs?: Map<string, ModSig>; file?: string; declarations?: Map<string, JsDecl[]>; spa?: boolean; whole?: boolean };   // whole: E-5a, the modules checked are the whole program   // spa: 08 CN-3d, a client-only build

export function check(p: Program, opts: Opts = {}): Diagnostic[] { const c = new Checker(opts); c.run(p); return c.diags; }
export function checkWithSignature(p: Program, opts: Opts = {}): { diags: Diagnostic[]; advice: Diagnostic[]; sig: ModSig; model: Model; peeks: PeekFacts } { const c = new Checker(opts); c.run(p); return { diags: c.diags, advice: c.advice, sig: c.signature(p), model: c.model.build(opts.file ?? "main.rx"), peeks: c.peekFacts(p) }; }
/** CN-4b / MO-3: check every module of a program, dependencies first, each against its imports' signatures only. */
export function checkModules(set: ModuleSet, spa = false, whole = false, hosts: string[] = []): { diags: Diagnostic[]; advice: Diagnostic[]; sigs: Map<string, ModSig>; models: Map<string, Model>; setups: SetupCalls } {   // whole: E-5a, the modules are the whole program
  const setups: SetupCalls = new Map();
  const sigs = typeSignatures(set); const diags: Diagnostic[] = [...set.diags];   // MO-9: a module known by its .d.rx
  const models = new Map<string, Model>();                              // CP-6: each module's resolved model
  const facts: [string, PeekFacts][] = []; const advice: Diagnostic[] = [];   // advice: 99, the advisory rows — about a correct program, never an error
  for (const path of set.order) { const r = checkWithSignature(set.programs.get(path)!, { setups, sigs, file: path, declarations: set.declarations, spa, whole }); diags.push(...r.diags); advice.push(...r.advice); sigs.set(path, r.sig); models.set(path, r.model); facts.push([path, r.peeks]); }
  if (whole) { diags.push(...resolvePeeks(facts, set, hosts)); diags.push(...hostExports(sigs, hosts, spa)); }
  return { diags, advice, sigs, models, setups };
}

/** 11 CP-4d: a component a JS host renders (`pages.rx?rx-lib`) is applied where the checker cannot see, so nothing above
 *  it is credited to it — the cautious placement (09 MO-11s), a root of its own. What its summary lets out of its root is
 *  therefore unhandled: a failure no boundary of its own discharges, a context nothing in it provides, a first load
 *  nothing in it holds. */
function hostExports(sigs: Map<string, ModSig>, hosts: string[], spa: boolean): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const h of hosts) for (const [name, x] of sigs.get(h)?.exports ?? []) {
    if (x.kind !== "comp") continue;
    const why = `${name} is exported from a module a JS host renders (\`?rx-lib\`): JS applies it where the checker cannot see, so no boundary or provision above it is credited (CP-4d)`;
    for (const o of x.sig.own) { const n = Number(o.at?.split(":").pop()); out.push({ code: "UNHANDLED_FAILURE", rule: "R-f-5", line: Number.isInteger(n) ? n : 1, msg: `a reader of ${o.what} (in <${name}>) can fail with ${o.cls} and no catch or errored boundary inside ${name} discharges it — ${why}: show it where it is read, \`errored fallback(e) { … } { … }\` inside the component`, file: h }); }
    for (const k of x.sig.requires) {
      if (k === HOLD) out.push({ code: spa ? "ASYNC_OUTSIDE_LOADING_BOUNDARY" : "CLIENT_QUESTION_UNHELD", rule: spa ? "CN-3d" : "SV-7b", line: 1, msg: `a reader in <${name}> can have no value yet, and no \`loading\` region inside ${name} holds it — ${why}: put the reader under \`loading fallback { … } { … }\` inside the component`, file: h });
      else out.push({ code: "CONTEXT_NOT_FOUND", rule: "RG-7b", line: 1, msg: `use ${keyName(k)} (in <${name}>): no provision of it inside ${name} — ${why}: provide it inside the component, or take the value as a prop`, file: h });
    }
  }
  return out;
}

class Checker {
  diags: Diagnostic[] = [];
  advice: Diagnostic[] = [];                                             // 99, the advisory rows: what the checker says about a correct program
  model = new ModelBuilder();                                           // CP-6: the resolved facts, recorded as the walk resolves them
  private opts: Opts;
  private rootEnv: Env | null = null;
  constructor(opts: Opts = {}) { this.opts = opts; }
  private line = 1;
  private seq = 0;
  private fnRegions = new Map<Region, Sym>();
  private fnSites: { region: Region; needs: () => string[] | undefined; display: string; line: number }[] = [];
  private uses: { region: Region; name: string; line: number; display: string }[] = [];   // name: the context's key
  // R-f: recorded during the walk, resolved after it (every symbol's thunks exist by then)
  private readers: { region: Region; e: Expr; env: Env; line: number }[] = [];
  // CN-3e: `loading on(…)` regions (the region made, its `on`) and effect inputs, by where they are
  private loadOns: { region: Region; e: Expr; env: Env; line: number }[] = [];
  private effectIns: { region: Region; e: Expr; env: Env; line: number }[] = [];
  private apps: { comp: Region; site: Region; line: number; tag: string; args: { field: string; e: Expr; env: Env }[]; passed: { field: string; e: Expr; env: Env }[] }[] = [];   // passed: every attribute, handlers too (O-3)
  private actions: { name: string; body: Stmt[]; env: Env; line: number }[] = [];
  private scalarAliases = new Set<string>();
  private handlers: { attrs: { name: string; e: Expr }[]; kids: Markup[]; h: Expr; env: Env; region: Region; line: number; what: string }[] = [];   // AC-3a: element handlers, by where they are
  private provisions: { key: string; e: Expr; env: Env; dflt?: boolean }[] = [];
  private importSyms = new Set<Sym>();                                                     // MO-1d: what imports bound; a nested block may not shadow it
  private later: (() => void)[] = [];
  private compSyms = new Map<Region, Sym>();
  private rowsBusy = new Set<string>();
  private retains = new Map<Region, Map<string, Set<string>>>();   // O-3: per component, the props it stores where they outlive it — "d:<depth>" (a source), "p:<key>" (a provision above)
  private err(code: string, rule: string, msg: string) { if (!this.diags.some(d => d.code === code && d.line === this.line && d.msg === msg)) this.diags.push({ code, rule, line: this.line, msg, ...(this.opts.file ? { file: this.opts.file } : {}) }); }
  private region(parent: Region | null, kind: RegionKind, opts: { component?: boolean; provParent?: Region | null; name?: string } = {}): Region {
    const r: Region = { id: this.seq++, depth: parent ? parent.depth + 1 : 0, parent, component: null, isComponentRoot: !!opts.component, provParent: opts.provParent === undefined ? parent : opts.provParent, appSites: [], provides: new Set() };
    r.component = opts.component ? r : parent?.component ?? null;
    this.model.region(r.id, kind, parent, opts.name);
    return r;
  }
  /** MO-11n: a library's own root, providing the JS contexts it carries into it */
  private rootOf(carries: string[]): Region { const r = this.region(null, "root"); for (const k of carries) r.provides.add(k); return r; }
  /** CP-6: a computation the walk enters — its reads, writes and calls are recorded on it. */
  private comp(kind: CompKind, env: Env, info: { name?: string; at?: string }, f: () => void) { this.model.within(kind, env.region, this.line, info, f); }
  /** CP-6: a symbol bound in `env`, recorded for the model. */
  private bind(env: Env, name: string, sym: Sym) { env.vars.set(name, sym); this.model.sym(sym); }

  run(p: Program) {
    argCalls(p, this.argCalls);
    const root = new Env(null, this.region(null, "program")); this.rootEnv = root;
    if (p.legacyView) { this.line = p.view[0]?.line ?? 1; this.err("TOP_LEVEL_MARKUP", "MO-1c", "markup at a module's top level: a module is declarations; the app's view is a component — `export default component App() { … }`"); }
    this.block(p.decls, p.view, root, { scope: "reactive" });
    // RG-6d: reading a getter observes only its own rows. Keep prop
    // dependencies and other rows on the call until they can be discharged.
    for (const f of this.valueFns) {
      const fields = f.instantiating && f.fnTail && factoryFields(f.fnTail);
      if (!fields || !f.fnEnv) continue;
      const inner = f.fnEnv;
      const rows = new Set<string>();
      const failures = noFails();
      for (const [key, expr] of fields) {
        const reads = this.rowsThunk(expr, inner)();
        const fails = this.failsOf(expr, inner, false, new Map());
        for (const row of reads) if (row !== "pending") rows.add(row);
        failures.props.push(...fails.props);
        f.value = V.join(f.value ?? {}, V.field(key, {
          ...(reads.has("pending") && { pending: true }),
          ...(fails.cls.size && { fails: [...fails.cls] }),
        }));
      }
      f.rows = () => rows;
      f.failsT = () => failures;
    }
    // RG-6d: taking a snapshot of a factory keeps its live object. Resolve
    // after function bodies are bound, before checking calls and writes.
    for (const [sym, init, env] of this.seeds) {
      const v = this.value(init, env);
      if (V.hasOwned(v)) sym.value = v;
    }
    this.rendersSinks();                                                                   // MO-11l: every call's arguments are known now
    // MO-11o: a prop taken (by syntax) for one its component gives on to a prop that renders it, which the walk did not find
    for (const f of this.forwardedDecl.values()) if (!this.forwards.some(o => o.comp === f.comp && o.field === f.field)) { this.line = f.line; this.err("RENDERS_ESCAPES", "MO-11o", `component ${f.name} was read as rendering what its prop ${f.field} carries (\`props.${f.field}\` given to a prop that renders it), but where it does is not one the checker can see: give it on as \`props.${f.field}\`, at the top of the component's own view`); }
    // MO-11o: a component a value carries is checked where a prop renders it; one nothing renders is not checked anywhere
    for (const c of this.carriedPending) if (!this.carriedRendered.has(c.e)) { this.line = c.line; this.err("COMPONENT_AS_VALUE", "RG-4a", `component ${c.name} is carried by ${c.by}(…), but nothing renders it: pass what carries it to a JS component's prop declared \`renders\` (MO-11o)`); }
    this.later.push(() => this.contentCheck(p.view, root, []));
    for (const f of this.later) f();
    // Named function rows describe evaluation of a call, including calls through fields.
    for (const f of this.valueFns) {
      const fails = [...(f.failsT?.().cls ?? [])];
      f.callRead = { ...(f.rows?.().has("pending") && { pending: true }), ...(fails.length && { fails }) };
    }
    this.resolveFnContexts();
    this.resolveCalls();
    this.retained();
    this.resolveTree();
    this.loadingOnOutside();
    this.guessWhileLoading();
    this.keptPeekCheck();
  }

  // ---- AC-3a: a guess a click can make while its value loads a new question ----
  /** A guess composes on the value as it stands. If a click can run `guess x := …` while `x` is loading a new question that
   *  the click itself started (its question reads what the click reads), the guess sits on the previous answer and the new
   *  answer replaces it, so the change disappears while it is out (D-34; Solid's OPTIMISTIC_WRITE_WHILE_LOADING, at run time).
   *  Covered when the element is inside a `loading` region whose content reads `x`, or is disabled on `x` (a form: all its
   *  submit buttons are). Mirrors compiler/src/check.rs `guess_while_loading`. */
  private guessWhileLoading() {
    type N = Expr | Stmt;
    const kidsOf = (n: N): N[] => {
      const out: N[] = [];
      for (const v of Object.values(n as object)) {
        if (Array.isArray(v)) { for (const x of v) if (x && typeof x === "object") { if ("k" in x) out.push(x as N); else if ("v" in x) out.push((x as { v: Expr }).v); else if ("spread" in x) out.push((x as { spread: Expr }).spread); } }
        else if (v && typeof v === "object" && "k" in (v as object)) out.push(v as N);
      }
      return out;
    };
    const depends = (e: Expr, env: Env, t: Sym, busy: Set<Sym>): boolean => {
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "serverfn") return false;
        if (x.k === "id") { const u = env.lookup(x.name); if (!u) return false; if (u === t) return true; return !!(u.expr && u.env && !busy.has(u) && (busy.add(u), depends(u.expr, u.env, t, busy))); }
        return subExprs(x).some(go);
      };
      return go(e);
    };
    const awaits = (t: Sym, busy: Set<Sym>): boolean => {
      if (!t.expr || !t.env || busy.has(t)) return false;
      busy.add(t);
      const env = t.env;
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "serverfn" || x.k === "peek") return false;
        if (x.k === "await") return true;
        if (x.k === "id") { const u = env.lookup(x.name); return !!u && u !== t && (u.kind === "eq" || u.kind === "source") && awaits(u, busy); }
        return subExprs(x).some(go);
      };
      return go(t.expr);
    };
    const asksAbout = (t: Sym, inputs: Sym[]) => !!t.expr && !!t.env && inputs.some(i => i !== t && !(i.expr && i.env && depends(i.expr, i.env, t, new Set())) && depends(t.expr!, t.env!, i, new Set()));
    const inside = (r: Region | null, anc: Region) => { for (let c = r; c; c = c.parent) if (c === anc) return true; return false; };
    const heldBy = (r: Region, t: Sym) => {
      for (let c: Region | null = r; c; c = c.parent) {
        if (c.provides.has(HOLD) && this.readers.some(rd => inside(rd.region, c!) && depends(rd.e, rd.env, t, new Set()))) return true;
        if (c.isComponentRoot) break;
      }
      return false;
    };
    const disabledOn = (attrs: { name: string; e: Expr }[], env: Env, t: Sym) => attrs.some(a => a.name === "disabled" && depends(a.e, env, t, new Set()));
    const submitButtons = (ms: Markup[], out: { name: string; e: Expr }[][]) => {
      for (const m of ms) {
        if (m.k === "el") { if (m.tag === "button" && !m.attrs.some(a => a.name === "type" && !(a.e.k === "lit" && a.e.v === "submit"))) out.push(m.attrs); submitButtons(m.children, out); }
        else if (m.k === "mif") { submitButtons(m.t, out); submitButtons(m.f, out); }
        else if (m.k === "mfor" || m.k === "mview" || m.k === "loading" || m.k === "errored" || m.k === "portal") submitButtons(m.body, out);
      }
    };
    const done = new Set<Expr>();
    for (const hr of this.handlers) {
      if (done.has(hr.h)) continue;
      done.add(hr.h);
      const submits: { name: string; e: Expr }[][] = [];
      if (hr.what === "<form> onSubmit") submitButtons(hr.kids, submits);
      // the bodies the click runs: the handler, and the actions it calls by name
      const bodies: { root: N; env: Env; via?: string }[] = [{ root: hr.h, env: hr.env }];
      const stack: N[] = [hr.h];
      while (stack.length) {
        const n = stack.pop()!;
        if (n.k === "call" && (n as Extract<Expr, { k: "call" }>).f.k === "id") {
          const name = ((n as Extract<Expr, { k: "call" }>).f as Extract<Expr, { k: "id" }>).name;
          const a = hr.env.lookup(name);
          if (a?.kind === "action") for (const act of this.actions) if (act.name === name && act.line === a.line) bodies.push(...act.body.map(st => ({ root: st as N, env: act.env, via: name })));
        }
        stack.push(...kidsOf(n));
      }
      // what the click is about: the names those bodies read, outside their own writes and guesses
      const inputs: Sym[] = [];
      for (const b of bodies) {
        const st: N[] = [b.root];
        while (st.length) {
          const n = st.pop()!;
          if (n.k === "optimistic" || n.k === "write") continue;
          if (n.k === "id") { const v = b.env.lookup((n as Extract<Expr, { k: "id" }>).name); if (v && (v.kind === "source" || v.kind === "eq" || v.kind === "value" || v.kind === "props") && !inputs.includes(v)) inputs.push(v); }
          st.push(...kidsOf(n));
        }
      }
      const seen = new Set<Sym>();
      for (const b of bodies) {
        const st: N[] = [b.root];
        while (st.length) {
          const n = st.pop()!;
          if (n.k === "optimistic") {
            const tn = (n as Extract<Stmt, { k: "optimistic" }>).target.name;
            const t = b.env.lookup(tn);
            if (t && !seen.has(t) && (seen.add(t), true)
              && awaits(t, new Set()) && asksAbout(t, inputs)
              && !disabledOn(hr.attrs, hr.env, t)
              && !(submits.length > 0 && submits.every(at => disabledOn(at, hr.env, t)))
              && !heldBy(hr.region, t)) {
              this.line = hr.line;
              this.err("GUESS_WHILE_LOADING", "AC-3a", `${hr.what} ${b.via ? `starts \`${b.via}\`, which can run` : "can run"} \`guess ${tn}\` while ${tn} is loading a new question (its question reads what the click reads): the guess composes on the previous answer, and the new answer replaces it, so the change disappears while it is out (D-34) — put the element inside the \`loading\` region whose content reads ${tn}, or give it \`disabled={pending? ${tn}}\`, or keep the pending change in a source of its own until it lands`);
            }
          }
          st.push(...kidsOf(n));
        }
      }
    }
  }

  // ---- CN-3e: an outside read holds a `loading on(…)` region's change ----
  /** A `loading on(k)` region re-arms when `k` changes, to show its fallback while what it waits on loads again. A reader
   *  outside the region of an equation that region waits on, and that `k` re-asks, holds the same change (nothing above it
   *  shows a fallback), so the region's fallback can never show: the change waits silently. Solid's dev build warns this at
   *  run time (LOADING_ON_OUTSIDE_HOLD); the checker sees it when both reads are in one component. A reader inside another
   *  region that re-arms on the same change shows that region's fallback and holds nothing. `latest`, `pending?` and
   *  `peek` reads hold nothing. */
  private loadingOnOutside() {
    const inside = (r: Region | null, anc: Region) => { for (let c = r; c; c = c.parent) if (c === anc) return true; return false; };
    type Key = { s: Sym; f?: string };
    const keysOf = (lo: { e: Expr; env: Env }): Key[] => {
      const out: Key[] = [];
      const go = (x: Expr): void => {
        if (x.k === "member" && x.o.k === "id") { const t = lo.env.lookup(x.o.name); if (t?.kind === "props") { out.push({ s: t, f: x.p }); return; } }
        if (x.k === "id") { const t = lo.env.lookup(x.name); if (t) out.push({ s: t }); return; }
        if (x.k === "fn") return;
        subExprs(x).forEach(go);
      };
      go(lo.e);
      return out;
    };
    const sameKey = (a: Key, b: Key) => a.s === b.s && a.f === b.f;
    const readsKey = (e: Expr, env: Env, k: Key, busy: Set<Sym>): boolean => {
      const go = (x: Expr): boolean => {
        if (x.k === "fn") return false;
        if (k.f !== undefined && x.k === "member" && x.p === k.f && x.o.k === "id" && env.lookup(x.o.name) === k.s) return true;
        if (x.k === "id") {
          const t = env.lookup(x.name); if (!t) return false;
          if (k.f === undefined && t === k.s) return true;
          return !!(t.expr && t.env && !busy.has(t) && (busy.add(t), readsKey(t.expr, t.env, k, busy)));
        }
        return subExprs(x).some(go);
      };
      return go(e);
    };
    const absentMemo = new Map<Sym, boolean>();
    const absent = (t: Sym, busy: Set<Sym>): boolean => {
      if (absentMemo.has(t)) return absentMemo.get(t)!;
      if (t.reader) return true; if (t.foreign === "fn" || t.foreign === "value") return false;   // MO-10: a reader may hold; a primitive's other parts are bound as they are
      if (!t.expr || !t.env || busy.has(t)) return false;
      busy.add(t);
      const env = t.env;
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "peek") return false;
        if (x.k === "await") return !x.init;
        if (x.k === "call" && this.invocation(x, env, "return").effects.pending) return true;
        if ((x.k === "member" || x.k === "index") && this.heldField(x, env)?.[1]) return true;   // MO-10f: a field that holds
        if (x.k === "id") { const u = env.lookup(x.name); return !!u && u !== t && (u.kind === "eq" || u.kind === "source") && (!!u.reader || absent(u, busy)); }   // MO-10d: a foreign reader may hold
        return subExprs(x).some(go);
      };
      const out = go(t.expr);
      busy.delete(t); absentMemo.set(t, out);
      return out;
    };
    const heldReads = (e0: Expr, env0: Env): Sym[] => {
      const out: Sym[] = []; const busy = new Set<Sym>(); const stack: [Expr, Env][] = [[e0, env0]];
      while (stack.length) {
        const [e, env] = stack.pop()!;
        const go = (x: Expr): void => {
          if (x.k === "fn" || x.k === "peek" || x.k === "latest" || x.k === "pending") return;
          if (x.k === "id") {
            const t = env.lookup(x.name);
            if (t && (t.kind === "eq" || t.kind === "source") && !busy.has(t)) { busy.add(t); if (absent(t, new Set())) out.push(t); if (t.expr && t.env) stack.push([t.expr, t.env]); }
            return;
          }
          subExprs(x).forEach(go);
        };
        go(e);
      }
      return out;
    };
    const allKeys = this.loadOns.map(keysOf);
    const found: { line: number; name: string; on: string }[] = [];
    this.loadOns.forEach((lo, li) => {
      const keys = allKeys[li];
      const rearmed = (r: Region) => this.loadOns.some((o, oi) => oi !== li && inside(r, o.region) && allKeys[oi].some(k => keys.some(q => sameKey(k, q))));
      const waits: Sym[] = [];
      for (const rd of this.readers) {
        if (!inside(rd.region, lo.region)) continue;
        for (const t of heldReads(rd.e, rd.env)) if (!waits.includes(t) && keys.some(k => (k.f === undefined && t === k.s) || (!!t.expr && !!t.env && readsKey(t.expr, t.env, k, new Set())))) waits.push(t);
      }
      for (const rd of [...this.readers, ...this.effectIns]) {
        if (inside(rd.region, lo.region) || rd.e === lo.e || rd.region.component !== lo.region.component || rearmed(rd.region)) continue;
        const held = heldReads(rd.e, rd.env);
        const t = waits.find(w => held.includes(w));
        if (t) found.push({ line: rd.line, name: t.name, on: show(lo.e) });
      }
    });
    for (const f of found) {
      this.line = f.line;
      this.err("LOADING_ON_OUTSIDE_HOLD", "CN-3e", `\`${f.name}\` is read here, outside the \`loading on(${f.on})\` region that waits on it: when \`${f.on}\` changes this read holds the change, so the region's fallback never shows and the old content stays up with no sign of the wait — move the read under the region, or read \`latest ${f.name}\` here`);
    }
  }

  // ---- blocks: declarations, then a view (02 §1, 03) ----
  private block(decls: Decl[], view: Markup[], env: Env, ctx: Ctx) {
    // 1. names (E-7: one declaration per name in a block)
    for (const d of decls) {
      this.line = d.line;
      if (d.k === "import") {
        if (d.typeOnly || d.reexport) {
          if (env.region.parent) this.err("NOT_EXPORTED", "MO-6", "type imports and re-exports belong at the top level of a module");
          continue;
        }
        if (d.resolved) this.importRx(d, env);                                                                    // MO-1/MO-3: an .rx module's signature
        else if (d.declared) this.importDeclared(d, env);                                                         // MO-8: a JS module's declaration file
        else for (const { alias } of d.names) this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: !d.pure, rejects: new Set(d.fails ?? ["Error"]), side: d.side, undeclared: d.from });   // R-io-4, R-f-8, SF-5
        for (const { alias } of d.names) { const s = env.vars.get(alias); if (s) this.importSyms.add(s); }
        continue;
      }
      if (d.k === "typedecl") { const m = /^type\s+\w+\s*=\s*([\s\S]*)$/.exec(d.text ?? ""); if (m && scalarType(m[1].trim())) this.scalarAliases.add(d.name); continue; }   // AC-1g: a local alias of a plain value
      if (d.k === "effect" || d.k === "provide") continue;
      if (d.k === "context") {                                                             // RG-7: a declared context — its identity is the declaration, not its spelling
        if (env.vars.has(d.name)) this.err("DUPLICATE_DECLARATION", "E-7", `${d.name} is declared twice in one block`);
        const contract = (d.type && ROW_WORDS.test(d.type)) || d.exported ? this.contractOf(d.type) : null;   // RG-7e: written rows, or exported (its type is then the contract: no row words, no rows)
        if (d.source) this.err("SOURCE_CONTEXT", "O-4", `context ${d.name}: source … is withdrawn (RG-7c, 2026-10-31): what is provided is read beneath it — provide the writes you allow, as actions (\`context ${d.name}: { current: T; set: (v: T) => void }\`)`);
        this.bind(env, d.name, { kind: "context", name: d.name, region: env.region, line: d.line, ctx: { key: `${this.opts.file ?? "main.rx"}#${d.name}${env.region.parent ? `@${this.seq++}` : ""}`, source: d.source, dflt: !!d.dflt, contract } });
        if (d.dflt) this.provisions.push({ key: env.vars.get(d.name)!.ctx!.key, e: d.dflt, env, dflt: true });
        continue;
      }
      if (env.vars.has(d.name) && env.vars.get(d.name)!.kind !== "import") this.err("DUPLICATE_DECLARATION", "E-7", `${d.name} is declared twice in one block`);
      const shadowed = env.parent?.lookup(d.name);
      if (shadowed && this.importSyms.has(shadowed)) this.err("SHADOWED_IMPORT", "MO-1d", `${d.name} shadows the imported ${d.name}: rename one (\`import { ${d.name} as … }\`)`);
      const sym: Sym = { ...(d.k === "error" && d.exported && { errorKey: (this.opts.file ?? "main.rx") + "#" + d.name }), kind: d.k === "fn" ? "fn" : d.k === "component" ? "comp" : d.k === "action" ? "action" : d.k === "server" ? "server" : d.k === "source" ? "source" : d.k === "error" ? "errclass" : "eq", name: d.name, region: env.region, line: d.line };
      if (d.k === "server") sym.params = d.params.map(name => ({ name, ref: false }));
      if (d.k === "source") sym.question = !!d.question;
      if ((d.k === "source" || d.k === "eq") && d.key !== undefined) sym.rowKey = d.key;   // ST-4d: what its rows are keyed by
      if (d.k === "action") { sym.io = true; sym.arity = [d.optionalFrom ?? d.params.length, d.params.length]; }                 // R-io-2: an action is io; AC-1f: its parameters
      if (d.k === "fn") { sym.params = d.params; sym.instantiating = instantiates(d); sym.fnDecl = d; sym.declEnv = env; if (sym.instantiating && factoryFields(d.tail)) sym.value = { owned: true }; }
      if (d.k === "component") { sym.comp = d; sym.compRegion = this.region(env.region, "component", { component: true, name: d.name }); if (d.propsType) sym.compRegion.slots = Object.fromEntries(typeViews(d.propsType, decls, this.opts).slots.map(([name, slot]) => [name, { render: true as const, ...slot }])); this.compSyms.set(sym.compRegion, sym); sym.compRegion.key = `${this.opts.file ?? "main.rx"}#${d.name}${env.region.parent ? `@${sym.compRegion.id}` : ""}`; }   // E-5a
      if (d.k === "eq") sym.eqDecl = d;
      if (d.k === "eq") { sym.mapsRecords = !d.key && mapsIntoRecords(d.e); if (d.e.k === "id") { const t = env.lookup(d.e.name); if (t?.io) sym.io = true; } this.foreignPart(sym, d.e, env); if (d.e.k === "call" && d.e.f.k === "id" && env.lookup(d.e.f.name)?.carrier) { const by = env.lookup(d.e.f.name)!; sym.carried = { args: d.e.args, env, ...(by.under ? { under: by.under } : {}) }; } sym.carriedExpr = { e: d.e, env }; sym.val = { e: d.e, env }; }   // MO-11o; MO-10k
      if (d.k === "eq") { const sf = unwrapServer(d.e); if (sf) { sym.kind = "server"; sym.params = sf.params.map(name => ({ name, ref: false })); this.serverExprs.set(sf, sym); } }   // SF-1d: a wrapped server fn is one, its rows the function's
      this.bind(env, d.name, sym);
      if (d.k === "eq" && d.e.k === "fn") this.fnOwner.set(d.e, sym);                      // MO-10k
    }
    // Resolve written error names only after aliases and forward declarations are in scope.
    for (const d of decls) if (d.k === "context") {
      const contract = env.vars.get(d.name)?.ctx?.contract;
      if (contract) contract.fails = new Set([...contract.fails].map(n => env.lookup(n)?.errorKey ?? n));
    }
    this.serverIo(decls, env);
    this.forwardedProps(decls, env);
    // MO-10k: what a fn or an action of this module may give back, by mention (every name of the block is bound now)
    for (const d of decls) {
      if (d.k !== "fn" && d.k !== "action") continue;
      const names = new Set<string>(); const look: Look = { builtin: (n: string) => !env.lookup(n), prim: x => this.declPrim(x, env) };
      if (d.k === "fn") flowsFn(d.params, d.decls, d.tail, look, names); else flowsReturns(d.body, new Set(d.params), new Map(), look, names);
      env.vars.get(d.name)!.retFlows = { names, env };
    }
    for (const d of decls) if (d.k === "source" && !d.question) env.vars.get(d.name)!.failsT = this.failsThunk(d.init, env);   // R-f-2: a source holds what its initializer gave it — an error, if that failed (found by S-ai2-settings)
    for (const d of decls) if ((d.k === "eq" || (d.k === "source" && d.question))) { const e = d.k === "eq" ? d.e : d.init; const sym = env.vars.get(d.name)!; sym.rows = this.rowsThunk(e, env); sym.expr = e; sym.env = env; sym.failsT = this.failsThunk(e, env); }
    // 2. C-1 over this block's equations (the static graph, CN-3a): only an equation's own `pre` breaks a cycle
    this.cycles(decls, env);
    // 3. each declaration
    for (const d of decls) { this.line = d.line; this.decl(d, env, ctx); }
    // 4. the view
    this.markup(view, env, env.region.isComponentRoot || !env.region.parent);   // CSS-1: a component's view, or the program's, may hold its <style>
  }

  /** 12 SF-1: a server fn is io when its body calls io — JS declared io, `log`, or another server fn that is (to a fixpoint).
   *  Called in reactive scope it is a question, which may be asked again, so io there is IO_IN_REACTIVE at the call. */
  private serverIo(decls: Decl[], env: Env) {
    const servers = decls.flatMap(d => d.k === "server" ? [d] : d.k === "eq" && unwrapServer(d.e) ? [{ name: d.name, params: unwrapServer(d.e)!.params, body: unwrapServer(d.e)!.body }] : []);
    const callsIn = (x: unknown, out: string[]): string[] => {
      if (!x || typeof x !== "object") return out; if (Array.isArray(x)) { x.forEach(y => callsIn(y, out)); return out; }
      const o = x as Record<string, any>; if (o.k === "call" && o.f?.k === "id") out.push(o.f.name);
      for (const v of Object.values(o)) callsIn(v, out); return out;
    };
    for (let changed = true; changed;) {
      changed = false;
      for (const d of servers) {
        const sym = env.vars.get(d.name)!; if (sym.io) continue;
        const local = new Set(d.params);
        const hit = callsIn(d.body, []).find(n => !local.has(n) && (n === "log" ? !env.lookup(n) : !!env.lookup(n)?.io));
        if (hit) { sym.io = true; sym.ioVia = `${hit}(…)`; changed = true; }
      }
    }
  }
  /** MO-3/MO-4: bind an `.rx` import's names from its module's signature. Its rows are the signature's: `pure` must agree and
   *  `fails` is refused. An imported source is read-only here (MO-2). */
  private importRx(d: Extract<Decl, { k: "import" }>, env: Env) {
    const sig = this.opts.sigs?.get(d.resolved!);
    if (d.fails) this.err("IMPORT_ROW_MISMATCH", "MO-4", `\`fails\` asserts rows at the JS boundary; ${d.from} is .rx and its rows are its signature's`);
    for (const { name, alias } of d.names) {
      const base: Sym = { kind: "import", name: alias, region: env.region, line: d.line };
      const x = sig?.exports.get(name);
      if (!sig) { this.bind(env, alias, base); continue; }                                      // the module was not found or not checked (reported there)
      if (!x) { this.err("NOT_EXPORTED", "MO-6", `${d.from} does not export ${name === "default" ? "a default" : name}`); this.bind(env, alias, base); continue; }
      if (x.kind === "type") continue;                                                      // a type name: text to the checker (07 §2), nothing to bind
      const [key, line] = sig.origins?.get(name) ?? [d.resolved + "#" + name, 0];
      const origin = key === d.resolved + "#" + name ? "" : " (declared at " + key.slice(0, key.lastIndexOf("#")) + (line ? ":" + line : "") + ")";
      const rowsOf = (r: string[]) => () => new Set(r);
      const failsOf = (f: string[]) => () => ({ cls: new Set(f), props: [] as PropRef[] });
      let sym: Sym;
      switch (x.kind) {
        case "source": sym = { kind: "source", name: alias, region: env.region, line: d.line, question: x.question, value: x.value, imported: d.from, fromModule: d.from, rows: rowsOf(x.rows), failsT: failsOf(x.fails) }; break;
        case "eq": sym = { kind: "eq", name: alias, region: env.region, line: d.line, io: x.io, value: x.value, fromModule: d.from, rows: rowsOf(x.rows), failsT: failsOf(x.fails) }; break;
        case "fn": sym = { kind: "fn", name: alias, region: env.region, line: d.line, value: x.value, needs: x.needs, borrows: x.borrows, callRead: { ...(x.rows.includes("pending") && { pending: true }), ...(x.fails.length && { fails: x.fails }) }, params: x.params, instantiating: x.instantiating, rows: rowsOf(x.rows), failsT: failsOf(x.fails), canFail: [...x.fails].length > 0, rejects: new Set(x.rejects) }; break;
        case "action": sym = { kind: "action", name: alias, region: env.region, line: d.line, io: true,
          arity: x.params && [x.params.filter(n => !n.endsWith("?")).length, x.params.length] }; break;
        case "server": { const rj = new Set(x.rejects); sym = { kind: "server", name: alias, region: env.region, line: d.line, io: x.io, params: x.params.map(n => ({ name: n, ref: false })), rejects: rj, serverRejects: () => rj }; break; }
        case "errclass": sym = { kind: "errclass", errorKey: sig.origins?.has(name) ? key : name, name: alias, region: env.region, line: d.line }; break;
        case "comp": { const r = this.region(null, "imported", { component: true, name: alias }); r.sig = x.sig; r.key = key; sym = { kind: "comp", name: alias, region: env.region, line: d.line, compRegion: r }; { const cp = Object.entries(x.sig.props).filter(([, v]) => v.renders).map(([k]) => k); if (cp.length) this.carriedProps.set(r, new Set(cp)); } { const ph = Object.entries(x.sig.props).flatMap(([k, v]) => (v.takes ?? []).map(([p, h, c]) => [`${k}.${p}`, h, c] as [string, boolean, string[]])); if (ph.length) this.propHeld.set(r, ph); } break; }   // E-5a; MO-11o: the props it renders what they carry
        case "context": sym = { kind: "context", value: x.value, name: alias, region: env.region, line: d.line, ctx: { key: x.key, source: x.source, dflt: x.dflt, contract: { rows: new Set(x.rows), fails: new Set(x.fails) } } }; break;
      }
      sym.origin = origin;
      if (sym.kind === "source" || sym.kind === "eq" || sym.kind === "fn") sym.exportKey = key;   // E-5a
      if (d.pure && sym.io) this.err("IMPORT_ROW_MISMATCH", "MO-4", `${name} is io in ${d.from}'s signature; \`pure\` cannot lower an .rx row`);
      this.bind(env, alias, sym);
    }
  }
  /** RG-7: the context a `provide`/`use` names — lexically, like any name. */
  private ctxOf(name: string, env: Env): Sym | undefined {
    const s = env.lookup(name);
    if (!s) { this.err("UNBOUND", "RG-7", `${name} is not declared here: declare the context (\`context ${name}: T\`) or import it`); return undefined; }
    if (s.kind !== "context") { this.err("NOT_A_CONTEXT", "RG-7", `${name} is ${s.kind === "source" ? "a source" : s.kind === "eq" ? "an equation" : `a ${s.kind}`}, not a context: \`provide\` and \`use\` name a \`context\` declaration`); return undefined; }
    return s;
  }
  /** RG-7e: a context's written rows — the row words before its type (`context user: pending fails(Error) User`). */
  private contractOf(type?: string): { rows: Set<string>; fails: Set<string> } {
    const m = type ? ROW_WORDS.exec(type) : null; const rows = new Set<string>(); const fails = new Set<string>();
    if (m) for (const w of m[0].trim().split(/\s+(?![^(]*\))/)) { if (w.startsWith("fails(")) w.slice(6, -1).split("|").map(x => x.trim()).filter(Boolean).forEach(x => fails.add(x)); else rows.add(w); }
    return { rows, fails };
  }
  /** MO-8: bind a JS import's names from its declaration file. The file is the row: `pure` on the import must agree with it,
   *  `fails` is refused, and a name it does not declare is not exported. */
  private importDeclared(d: Extract<Decl, { k: "import" }>, env: Env) {
    const decls = this.opts.declarations?.get(d.declared!) ?? []; const file = d.declared!.split("/").pop();
    const generated = /(^|\/)node_modules\/\.rx-types\//.test(d.declared!) ? d.from : undefined;   // MO-8l
    const jsKeys = (names?: string[]) => (names ?? []).map(n => {                          // MO-12a: a JS context's key is its declaration file's
      if (!decls.some(y => y.kind === "context" && y.name === n)) this.err("NOT_EXPORTED", "MO-12", `${file} names context ${n} in uses(…) or provides(…) but declares none: add \`export context ${n}\``);
      return `${d.declared}#${n}`;
    });
    if (d.fails) this.err("IMPORT_ROW_MISMATCH", "MO-8", `${d.from}'s rows are declared in ${file}: \`fails\` on the import cannot restate them`);
    const bindComp = (x: Extract<JsDecl, { kind: "comp" }>, alias: string) => {   // MO-11a: a Solid component — its declaration is its summary
        const gives = jsKeys(x.provides);   // MO-12c: provided to everything it renders
        const sig: CompSig = { own: x.fails.map(cls => ({ cls, what: `${alias}'s root`, at: file })), requires: jsKeys(x.uses), props: { "*": { f: new Set(), p: new Set(gives), rendered: true } }, shape: x.content };   // MO-11b: an undeclared prop is read too; MO-12b: what it uses itself
        for (const p of x.props) sig.props[p.name] = { f: p.catches === "*" ? "all" : new Set(p.catches ?? []), p: new Set(gives), rendered: true, ...(p.component ? { component: true } : {}), ...(p.render ? { render: true, optional: p.optional } : {}), ...(p.callback ? { callback: true } : {}), ...(p.pure ? { pure: true } : {}) };
        const r = this.region(null, "imported", { component: true, name: alias }); r.sig = sig; r.js = true;
        const cp = x.props.filter(p => p.carried).map(p => p.name); if (cp.length) this.carriedProps.set(r, new Set(cp));   // MO-11o
        this.bind(env, alias, { kind: "comp", name: alias, region: env.region, line: d.line, compRegion: r, ...(x.outlet ? { outlet: true } : {}) });
    };
    for (const { name, alias } of d.names) {
      const x = decls.find(y => y.name === name);
      // MO-11q: `export component Dialog.Root(…)`: the import's members, each a component named as it is written (`<Dialog.Root>`)
      const members = decls.filter((y): y is Extract<JsDecl, { kind: "comp" }> => y.kind === "comp" && y.name.startsWith(name + "."));
      for (const m of members) bindComp(m, alias + m.name.slice(name.length));
      if (!x && members.length) { this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: false, rejects: new Set(["Error"]) }); continue; }   // the object itself: a value
      if (!x) { this.err("NOT_EXPORTED", "MO-8", `${file} declares no export ${name} (declare it, or it is not ${d.from}'s)${generated ? `; ${file} was drafted from ${d.from}'s types (MO-8l): a build redrafts it when they change, or declare ${d.from} in rx-types/${d.from}.d.rx` : ""}`); this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: true }); continue; }
      if (x.kind === "type" || x.kind === "context") continue;   // MO-12a: a JS context is named only by its declaration file's rows
      if (x.kind === "value") { this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: false, rejects: new Set(["Error"]) }); continue; }   // MO-8g: a value, read as any import, never io
      if (x.kind === "error") { this.bind(env, alias, { kind: "errclass", name: alias, region: env.region, line: d.line }); continue; }
      if (x.kind === "comp") { bindComp(x, alias); continue; }   // MO-11a
      if (d.pure && !x.pure) this.err("IMPORT_ROW_MISMATCH", "MO-8", `${name} is declared io in ${file} (\`export fn\`, not \`export pure fn\`); \`pure\` on the import cannot lower it`);
      if (d.side && x.side !== d.side) this.err("IMPORT_ROW_MISMATCH", "SF-5", `${name} is declared ${x.side ? `\`${x.side}\`` : "for both sides"} in ${file}; \`${d.side}\` on the import cannot restate it`);
      const result = x.ret ? jsResultEffects(x.ret) : undefined;
      const value = x.shape === "setup" ? { setup: "host" as const, ...result } : result;
      if (x.instantiates) { this.bind(env, alias, { kind: "fn", ...(value && { value }), name: alias, region: env.region, line: d.line, params: x.params.map((n, i) => ({ name: n, ref: !!x.refs?.[i] })), instantiating: true, foreign: x.shape, rows: () => new Set(), failsT: () => ({ cls: new Set(), props: [] }), rejects: new Set(), ...(x.uses ? { needs: jsKeys(x.uses) } : {}), ...(x.provides ? { gives: jsKeys(x.provides) } : {}), ...(x.nests ? { nests: x.nests } : {}), ...(x.held ? { held: x.held } : {}), ...(x.cbs ? { cbs: x.cbs } : {}), ...(x.renders ? { renders: true } : {}), ...(x.rendersRoot ? { rendersRoot: true } : {}), ...(x.carries ? { carries: jsKeys(x.carries) } : {}), ...(x.carrier ? { carrier: true } : {}), ...(x.under ? { under: x.under } : {}), ...(x.drafts ? { drafts: x.drafts } : {}), ...(x.partDrafts ? { partDrafts: x.partDrafts } : {}), ...(x.forwards ? { forwards: true } : {}), ...(x.methods ? { methods: x.methods } : {}), ...(x.ret ? { retTy: x.ret } : {}) }); continue; }   // MO-10a: a primitive is an instantiation (RG-6)
      this.bind(env, alias, { kind: "import", ...(value && { value }), name: alias, region: env.region, line: d.line, io: !x.pure, returnsPromise: x.kind === "fn" && (!!x.rejects || x.ret?.trim().startsWith("Promise<")), ...(x.kind === "fn" && x.ret !== undefined && tyDisposer(x.ret) ? { disposer: true } : {}), rejects: new Set(x.rejects ?? ["Error"]), side: x.side, ...(x.kind === "fn" && x.cbs ? { cbs: x.cbs } : {}), ...(x.kind === "fn" && x.drafts ? { drafts: x.drafts } : {}), ...(x.kind === "fn" && x.draftArgs ? { draftArgs: x.draftArgs } : {}), ...(x.kind === "fn" && x.partDrafts ? { partDrafts: x.partDrafts } : {}), ...(x.kind === "fn" && x.forwards ? { forwards: true } : {}), ...(generated ? { generated } : {}) });
    }
  }
  /** CN-3d: `e` can have no value on the first load: it awaits without a first paint, here or in an equation it reads,
   *  counting only what the first load surely asks (a question behind a condition, `c ? null : await f()`, `c && await
   *  f()`, a `catch`'s alternative, waits only if `c` lets it). The crate's `expr_absent` with `first`, step for step. */
  private firstAbsent(e0: Expr, env: Env, own: Sym | undefined, memo: Map<Sym, boolean>, busy: Set<Sym>): boolean {
    const stack: Expr[] = [e0];
    while (stack.length) {
      const x = stack.pop()!;
      switch (x.k) {
        case "fn": case "serverfn": continue;
        case "await": if (!x.init) return true; continue;
        case "if": stack.push(x.c); continue;
        case "bin": if (x.op === "&&" || x.op === "||" || x.op === "??") { stack.push(x.l); continue; } break;
        case "catch": stack.push(x.e); continue;
        case "call": if (this.invocation(x, env, "return").effects.pending) return true; break;
        case "member": case "index": if (this.heldField(x, env)?.[1]) return true; break;   // MO-10f: a field that holds
        case "id": { const t = env.lookup(x.name); if (t && t !== own && (t.kind === "eq" || t.kind === "source") && this.symFirstAbsent(t, memo, busy)) return true; continue; }
      }
      stack.push(...subExprs(x));
    }
    return false;
  }
  private symFirstAbsent(s: Sym, memo: Map<Sym, boolean>, busy: Set<Sym>): boolean {
    if (memo.has(s)) return memo.get(s)!;
    if (!s.expr || !s.env || busy.has(s)) return false;
    busy.add(s); const out = this.firstAbsent(s.expr, s.env, s, memo, busy); busy.delete(s); memo.set(s, out); return out;
  }
  /** MO-10g: closures passed where a declared JS fn takes a callback — their bodies are imperative scope, as a handler's. */
  private callbackFns = new WeakSet<Expr>();
  /** MO-11k: view lambdas in a render-prop position (the only child of a JS component whose `children` gives a View). */
  private viewFns = new WeakSet<Markup>();
  private markCallbacks(args: Expr[], cbs?: ([boolean, string[]] | null)[]) {
    if (cbs) args.forEach((a, i) => {
      const c = cbs[i]; if (!c) return;
      if (c[0]) { if (a.k === "fn") this.callbackFns.add(a); }
      else if (a.k === "rec") for (const f of a.fields) if (!("spread" in f) && c[1].includes(f.key) && f.v.k === "fn") this.callbackFns.add(f.v);
    });
  }
  /** MO-10f: the declared rows of a field read, `x.data` where `x` was bound from a JS fn's result. */
  private heldField(e: Expr, env: Env): [string, boolean, string[]] | undefined {
    const fp = fieldPath(e); // `q.result.data`: the path from the bound name; `q["data"]` is `q.data`, `q[k]` any field there
    const known = fp && heldMatch(env.lookup(fp.root)?.held ?? [], fp.path);
    if (known) return known;
    const v = this.value(e, env);
    return v.pending || v.fails?.length ? [fp?.path.join(".") ?? show(e), !!v.pending, v.fails ?? []] : undefined;
  }
  /** MO-10f: a field that fails, at any depth, read by `.` or `[…]` */
  private heldFails(e: Expr, env: Env, bound: Map<string, Set<string>>, out: Fails) {
    const fp = fieldPath(e); if (fp && bound.has(fp.root)) return;
    const h = this.heldField(e, env); if (h) for (const c of h[2]) out.cls.add(c);
  }
  /** MO-10b: an equation bound from a primitive's result, or from a part of it (`[a, b] = f(…)`, `x.k`): a `ref` part is a
   *  reader (it may hold, MO-10d), a function part is io (R-io-3), anything else is a value. */
  private foreignPart(sym: Sym, e: Expr, env: Env) {
    if (e.k === "id") {                                                                    // MO-10b, MO-10f: an alias of a result is the result — its shape, its fields' rows, its methods and draft parts
      const t = env.lookup(e.name);
      if (t && !t.foreign && t.kind === "props" && t.held?.length) { sym.held = t.held; if (t.retTy !== undefined) sym.retTy = t.retTy; return; }   // MO-10f: another name for props whose fields hold or fail is those props
      if (!t?.foreign || t.kind === "comp") return;
      sym.foreign = t.foreign; if (t.held) sym.held = t.held; if (t.methods) sym.methods = t.methods; if (t.partDrafts) sym.partDrafts = t.partDrafts; if (t.retTy) sym.retTy = t.retTy;
      if (t.viaField) sym.viaField = true; if (t.reader) sym.reader = true; if (t.foreign === "fn") sym.io = true;
      return;
    }
    let shape: Shape | undefined;
    if (e.k === "call" && e.f.k === "id") { const f = env.lookup(e.f.name); if (f?.kind === "fn" && f.foreign) shape = f.foreign; }
    else if (e.k === "index" || e.k === "member") {
      const t = e.o.k === "id" ? env.lookup(e.o.name) : undefined; const s = t?.foreign;
      // `x["k"]` is `x.k`; `x[k]` may be any part, so it is the most changing of them (a reader, else io, else a value)
      const strongest = (ps: ("ref" | "fn" | "value")[]) => ps.find(p => p === "ref") ?? ps.find(p => p === "fn") ?? ps[0];
      if (s && typeof s === "object") {
        if (e.k === "member") shape = "fields" in s ? s.fields.find(f => f[0] === e.p)?.[1] : undefined;
        else { const key = litKey(e.i);
          if ("items" in s) shape = key === undefined ? strongest(s.items) : e.i.k === "lit" && typeof e.i.v === "number" ? s.items[e.i.v] : undefined;
          else shape = key === undefined ? strongest(s.fields.map(f => f[1])) : s.fields.find(f => f[0] === key)?.[1]; }
      }
    }
    // MO-10i: a result's function parts that take drafts, and a part bound from them
    if (e.k === "call" && e.f.k === "id") { const f = env.lookup(e.f.name); if (f?.partDrafts) sym.partDrafts = f.partDrafts; }
    else if ((e.k === "index" || e.k === "member") && e.o.k === "id") { const key = e.k === "member" ? e.p : litKey(e.i) ?? ""; const pd = env.lookup(e.o.name)?.partDrafts?.[key]; if (pd) sym.drafts = pd; }
    if (!shape) {                                                                         // MO-10f: a part of props whose fields hold or fail (`q = props.query`) keeps its fields' rows and its type
      const fp = e.k === "member" || e.k === "index" ? fieldPath(e) : undefined;
      const t = fp ? env.lookup(fp.root) : undefined;
      if (fp && t && !t.foreign && t.held?.length && fp.path.every(p => p !== undefined)) {
        const pre = `${fp.path.join(".")}.`;
        const sub = t.held.flatMap(h => h[0].startsWith(pre) ? [[h[0].slice(pre.length), h[1], h[2]] as [string, boolean, string[]]] : []);
        if (sub.length) { sym.held = sub; let ty: string | undefined = t.retTy; for (const seg of fp.path) ty = ty === undefined ? undefined : tyStep(ty, { field: seg! }); if (ty !== undefined) sym.retTy = ty; else delete sym.retTy; }
        if (heldMatch(t.held, fp.path)?.[1]) sym.reader = true;
      }
      return;
    }
    sym.foreign = shape;
    if (e.k === "member" || (e.k === "index" && e.o.k === "id" && (() => { const f = env.lookup((e.o as { name: string }).name)?.foreign; return !!f && typeof f === "object" && "fields" in f; })())) sym.viaField = true;
    if (e.k === "call" && e.f.k === "id") { const f = env.lookup(e.f.name); if (f?.held) sym.held = f.held; if (f?.methods) sym.methods = f.methods; if (f?.retTy) sym.retTy = f.retTy; }   // MO-10f: its fields' rows come with it; E-10: its declared methods; MO-10k: its declared type
    if ((e.k === "member" || e.k === "index") && this.heldField(e, env)?.[1]) sym.reader = true;   // MO-10f: a part bound from a field that holds reads as a reader (MO-10d)
    if ((e.k === "member" || e.k === "index") && e.o.k === "id") {                          // a record part keeps its fields' rows; `x[k]`: whichever part it is, each suffix's combined
      const key = e.k === "member" ? e.p : litKey(e.i); const sub: [string, boolean, string[]][] = [];
      { const ty = env.lookup(e.o.name)?.retTy; const part = key !== undefined && ty !== undefined ? tyStep(ty, { field: key }) : undefined; if (part !== undefined) sym.retTy = part; }   // MO-10k: a named part's declared type
      for (const h of env.lookup(e.o.name)?.held ?? []) {
        const dot = h[0].indexOf("."); if (dot < 0) continue;
        const first = h[0].slice(0, dot), rest = h[0].slice(dot + 1); if (key !== undefined && key !== first) continue;
        const x = sub.find(y => y[0] === rest);
        if (x) { x[1] ||= h[1]; for (const c of h[2]) if (!x[2].includes(c)) x[2].push(c); } else sub.push([rest, h[1], [...h[2]]]);
      }
      if (sub.length) sym.held = sub;
    }
    if (shape !== "comp" && e.k === "call" && e.f.k === "id" && env.lookup(e.f.name)?.renders) { sym.factory = { args: e.args, env, here: true, ...(env.lookup(e.f.name)?.rendersRoot ? { root: true, carries: env.lookup(e.f.name)?.carries ?? [] } : {}) }; if (!env.lookup(e.f.name)?.rendersRoot) sym.localRenders = true; }   // MO-11l: its component values are applied here
    if (shape === "comp" && e.k === "call") {                                              // MO-11f: the bound name is a component
      const gives = e.f.k === "id" ? env.lookup(e.f.name)?.gives ?? [] : [];                 // MO-12c: what it provides to what it renders
      const r = this.region(null, "imported", { component: true, name: sym.name }); r.sig = { own: [], requires: [], props: { "*": { f: new Set(), p: new Set(gives), rendered: true } }, shape: { roots: [], closesP: false, a: false, form: false, childrenAt: [[]] } };   // it renders what it was given where it is applied
      sym.kind = "comp"; sym.compRegion = r; sym.factory = { args: e.args, env, nests: e.f.k === "id" ? env.lookup(e.f.name)?.nests : undefined };
    }
    if (shape === "fn") sym.io = true;
    if (shape === "ref") sym.reader = true;
  }
  /** MO-3: this module's signature — every export as an importer sees it. */
  signature(p: Program): ModSig {
    const origins = new Map<string, [string, number]>();
    const exports = new Map<string, ExportSig>(); const env = this.rootEnv!;
    const arr = (x?: Set<string>) => [...(x ?? [])];
    for (const d of p.decls) {
      if (d.k === "import" && d.reexport) {
        this.line = d.line;
        const sig = d.resolved ? this.opts.sigs?.get(d.resolved) : undefined;
        for (const { name, alias } of d.names) {
          if (exports.has(alias)) { this.err("DUPLICATE_DECLARATION", "E-7", alias + " is exported twice"); continue; }
          if (d.typeOnly) { exports.set(alias, { kind: "type", views: reexportViews(this.opts, d, name) }); continue; }
          const x = sig?.exports.get(name);
          if (!x || x.kind === "type") {
            if (sig) this.err("NOT_EXPORTED", "MO-6", d.from + " does not export value " + name + (x ? " (use export type)" : ""));
            continue;
          }
          origins.set(alias, sig!.origins?.get(name) ?? [d.resolved + "#" + name, 0]);
          exports.set(alias, { ...x });
        }
        continue;
      }
      if (!(d as { exported?: boolean }).exported || !("name" in d)) continue;
      if (exports.has(d.name)) { this.line = d.line; this.err("DUPLICATE_DECLARATION", "E-7", d.name + " is exported twice"); continue; }
      origins.set(d.name, [(this.opts.file ?? "") + "#" + d.name, d.line]);
      if (d.k === "typedecl") { exports.set(d.name, { kind: "type", views: typeViews(d.name, p.decls, this.opts) }); continue; }
      const s = env.vars.get(d.name); if (!s) continue;
      switch (s.kind) {
        case "source": exports.set(d.name, { kind: "source", value: s.value ?? {}, question: !!s.question, rows: arr(s.rows?.()), fails: arr(s.failsT?.().cls) }); break;
        case "eq": {
          const value = s.val ? this.value(s.val.e, s.val.env) : {};
          exports.set(d.name, { kind: "eq", rows: arr(s.rows?.()), fails: arr(s.failsT?.().cls), io: !!s.io || !!value.effect, value });
          break;
        }
        case "fn": exports.set(d.name, { kind: "fn", tparams: s.fnDecl?.tparams, needs: s.needs, borrows: this.borrows(s), params: s.params ?? [], instantiating: !!s.instantiating, rows: arr(s.rows?.()), fails: arr(s.failsT?.().cls), rejects: arr(s.fnTail && s.fnEnv ? this.rejects(s.fnTail, s.fnEnv, new Set()) : s.rejects), value: V.join(s.value ?? {}, s.fnTail && s.fnEnv ? this.summary(s.fnTail, s.fnEnv, new Inference([s]), [], s.fnDecl) : {}) }); break;
        case "action": exports.set(d.name, { kind: "action", params: d.k === "action" ? d.params.map((n, i) => n + (d.optionalFrom !== undefined && i >= d.optionalFrom ? "?" : "")) : undefined }); break;
        case "server": exports.set(d.name, { kind: "server", io: !!s.io, params: (s.params ?? []).map(p => p.name), rejects: arr(s.serverRejects?.()) }); break;
        case "errclass": exports.set(d.name, { kind: "errclass", params: d.k === "error" ? d.params : [] }); break;
        case "comp": exports.set(d.name, { kind: "comp", sig: s.factory?.exported ? { ...this.compSig!(s.factory.exported.compRegion!), made: true } : this.compSig!(s.compRegion!) }); break;   // MO-11j: a made component's summary is its wrapper's, and it is a JS component
        case "context": { const c = s.ctx!; exports.set(d.name, { kind: "context", key: c.key, source: c.source, dflt: c.dflt, rows: arr(c.contract?.rows), fails: arr(c.contract?.fails), type: d.k === "context" ? d.type?.replace(ROW_WORDS, "") : undefined, value: d.k === "context" && d.dflt ? this.value(d.dflt, env) : {} }); break; }
      }
    }
    for (const x of exports.values()) if ("value" in x && x.value) x.value = V.publicValue(x.value);
    return { file: this.opts.file ?? "", exports, origins };
  }

  private cycles(decls: Decl[], env: Env) {
    const eqs = new Map<string, { e: Expr; line: number }>();
    for (const d of decls) { if (d.k === "eq") eqs.set(d.name, { e: d.e, line: d.line }); if (d.k === "source" && d.question) eqs.set(d.name, { e: d.init, line: d.line }); }
    const color = new Map<string, 1 | 2>(); const reported = new Set<string>();
    const visit = (n: string, stack: string[]) => {
      if (color.get(n) === 2) return;
      if (color.get(n) === 1) { const cyc = [...stack.slice(stack.indexOf(n)), n]; const key = [...cyc].sort().join(); if (!reported.has(key)) { reported.add(key); this.line = eqs.get(n)!.line; this.err("CYCLE", "C-1", `instantaneous cycle: ${cyc.join(" → ")} (break it with \`pre\`, C-2)`); } return; }
      color.set(n, 1);
      const names = new Set<string>(); freeNames(eqs.get(n)!.e, new Set(), names);
      for (const m0 of names) { const own = m0 === `pre:${n}`; const m = m0.startsWith("pre:") ? m0.slice(4) : m0; if (own) continue; if (eqs.has(m) && env.vars.get(m) && env.vars.get(m)!.region === env.region) visit(m, [...stack, n]); }
      color.set(n, 2);
    };
    for (const n of eqs.keys()) visit(n, []);
  }

  private rowsThunk(e: Expr, env: Env): () => Set<string> {
    const busyKeys = this.rowsBusy;
    let cache: Set<string> | null = null; let busy = false;
    return () => {
      if (cache) return cache; if (busy) return new Set(); busy = true;
      const rows = new Set<string>();
      const walk = (x: Expr): void => {
        switch (x.k) {
          case "await": rows.add("pending"); if (!x.init && this.clientCall(x.e, env)) rows.add("client"); break;   // SV-7b: a client question (no first paint)
          case "latest": case "pending": rows.add("lane"); break;
          case "call": if (this.invocation(x, env, "return").effects.pending) rows.add("pending"); break;
          case "member": case "index": if (this.heldField(x, env)?.[1]) rows.add("pending"); break;   // MO-10f: a field that holds
          case "fn": case "serverfn": return;                                               // a closure's body is not this value's
          case "use": {                                                                     // RG-7e
            const c = env.lookup(x.name)?.ctx; if (!c) return;
            if (c.contract) { for (const r of c.contract.rows) rows.add(r); return; }
            for (const p of this.provisions) if (p.key === c.key && !busyKeys.has(c.key)) { busyKeys.add(c.key); for (const r of this.rowsThunk(p.e, p.env)()) rows.add(r); busyKeys.delete(c.key); }
            return;
          }
          case "id": { const s = env.lookup(x.name); if (s?.rows) for (const r of s.rows()) rows.add(r); return; }
        }
        for (const v of Object.values(x as object)) {
          if (Array.isArray(v)) v.forEach(y => { if (y && typeof y === "object") { if ("k" in y) walk(y as Expr); else if ("v" in y) walk((y as { v: Expr }).v); else if ("spread" in y) walk((y as { spread: Expr }).spread); } });
          else if (v && typeof v === "object" && "k" in (v as object)) walk(v as Expr);
        }
      };
      walk(e); busy = false; cache = rows; return rows;
    };
  }

  /** SF-5b: a call into `client` JS. */
  private clientCall(e: Expr, env: Env): boolean { const f = e.k === "catch" ? e.e : e; return f.k === "call" && f.f.k === "id" && env.lookup(f.f.name)?.side === "client"; }
  private awaitedCalls = new WeakSet<Expr>();
  private serverExprs = new WeakMap<Expr, Sym>();
  private decl(d: Decl, env: Env, ctx: Ctx) {
    const reactive: Ctx = { scope: "reactive", inFn: ctx.inFn };
    // ST-4d (2026-11-22): the rows of a keyed list written out with two alike keys
    if ((d.k === "source" || d.k === "eq") && d.key !== undefined) {
      const v = duplicateKey(d.k === "source" ? d.init : d.e, d.key);
      if (v !== undefined) this.err("DUPLICATE_KEY", "ST-4d", `${d.name} is keyed by ${d.key}, and two of the rows written here have ${d.key}: ${v} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. Give each row its own ${d.key}`);
    }
    switch (d.k) {
      case "import": if (d.fails) for (const n of d.fails) this.errClass(n, env); return;
      case "typedecl": return;
      case "error": if (d.msg) { const inner = new Env(env, env.region); for (const p of d.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: d.line }); this.expr(d.msg, inner, { scope: "reactive", inFn: true }); } return;
      case "source": {
        this.seeds.push([env.vars.get(d.name)!, d.init, env]);
        this.sink(d.init, env, `written to ${d.name}`);
        if (d.exported) this.sinks.push({ names: [d.name], env, line: this.line, why: "exported, for importers to render elsewhere" });
        if (d.question) { this.comp("question", env, { name: d.name }, () => this.expr(d.init, env, reactive)); this.rowCheck(d.name, d.type, env); return; }
        const reads = new Set<string>(); readsOutsidePeek(d.init, reads);
        const hit = [...reads].find(n => { const s = env.lookup(n); return s && reactiveKinds.has(s.kind); });
        if (hit) this.err("SNAPSHOT_INITIALIZER", "E-4", `source ${d.name} := … reads ${hit} outside peek(…): write the snapshot as one (DV-6)`);
        this.comp("seed", env, { name: d.name }, () => { this.model.snap++; this.expr(d.init, env, { scope: "reactive", inFn: ctx.inFn }); });   // E-4: a seed is a snapshot
        return;
      }
      case "eq": {
        if (!d.deferred && !d.key && d.e.k === "call") this.bindings.add(d.e);
        const kind = d.deferred ? "deferred" : d.key ? "keyed" : "memo";
        const made = env.vars.get(d.name);
        // A direct equation alias is checked at each use of the name.
        if (!d.exported && d.e.k === "member" && this.propField(d.e, env)) {
          this.prefixes.add(d.e);
          this.prefixes.add(d.e.o);
        }
        if (made?.carried) this.carriedValues(made.carried.args, made.carried.env, true, [], d.e.k === "call" && d.e.f.k === "id" ? d.e.f.name : "");   // MO-11o: its component values are values, applied where a prop renders them
        if (made?.factory) { this.factoryValues(made); this.readers.push({ region: env.region, e: d.e, env, line: this.line });   /* the call runs once, here: its failures and holds are a reader's */ if (made.factory.here) this.markup(this.factoryTree(made, d.line), made.factory.root ? new Env(env, this.rootOf(made.factory.carries ?? [])) : env);   /* MO-11n: under a root of its own, nothing above the binding reaches them */ else if (d.exported) this.exportMade(made, d.name, d.line); }   // MO-11l: applied where it is bound
        if (d.exported) {                                                                  // MO-11l: an export is a way out — its importers would render it under their own boundaries
          this.sinks.push({ names: [d.name], env, line: this.line, why: "exported, for importers to render elsewhere" });
          // MO-10f: a signature carries an equation's rows, not its fields': an importer's `x.data` would be unseen
          const h = made?.held?.[0];
          if (h) this.err("RESULT_AS_VALUE", "MO-10f", `${d.name} is a JS result whose fields hold or fail where each is read (${d.name}.${h[0]}), and a module's signature says nothing of a value's fields: export the field, \`export ${h[0].split(".").pop()} = ${d.name}.${h[0]}\`, which carries its rows`);
        }
        if (d.e.k === "id" || d.e.k === "member" || d.e.k === "index") this.wholeOk.add(d.e);   // MO-10f, MO-10i: an equation may give a result another name (`q = orig`, `r = q.result`)
        { const ps = this.updaterPositions(d.name, d.e, env);                               // MO-10i (2026-11-22): a closure bound here and given only to what hands it a draft is that callback
          if (ps) { if (made) made.updater = ps; if (d.exported) this.err("DRAFT_ESCAPES", "MO-10i", `${d.name} is a draft callback: it is used only where it is given to the function that hands it a draft, in this module — an importer would call it with something that is no draft; export an action that calls the setter`); } }
        if (d.e.k === "call" && d.e.f.k === "id") { const f = env.lookup(d.e.f.name); if (f?.kind === "fn" && f.instantiating) { const call = d.e;
          const line = this.line;
          if (f.foreign === undefined) this.later.push(() => { this.line = line; this.checkCallee(call, env, false, !!ctx.inFn); });
          this.callMarks(call.f, call.args, env); this.markCallbacks(call.args, f.cbs); if (f.foreign !== undefined && !f.renders && !f.carrier && f.foreign !== "comp") this.unplaced(call.args, env);   /* MO-11s */ this.snapshotArgs(call, f, env); this.fnSites.push({ region: env.region, needs: () => f.needs, display: f.name, line: this.line });   /* MO-12b: a hook reads its context where it is called */ call.args.forEach((a, i) => { if (f.params![i]?.ref) this.keep(a, env); });   /* E-5a: a ref argument is kept */ this.comp(kind, env, { name: d.name }, () => { this.model.call(f); call.args.forEach((a, i) => { const param = parameter(f.params, i); const value = param && !param.ref; if (value) this.model.snap++; this.expr(a, env, reactive); if (value) this.model.snap--; }); }); this.rowCheck(d.name, d.type, env); return; } }   // E-10: a value parameter's argument is a snapshot
        this.comp(kind, env, { name: d.name }, () => this.expr(d.e, env, reactive)); this.keep(d.e, env); this.rowCheck(d.name, d.type, env); return;
      }
      case "provide": {
        this.sink(d.e, env, `provided as ${d.name}, for the components below to render`);
        this.comp("provide", env, { name: d.name }, () => this.expr(d.e, env, reactive)); this.keep(d.e, env);
        const c = this.ctxOf(d.name, env); if (!c) return;
        env.region.provides.add(c.ctx!.key); this.provisions.push({ key: c.ctx!.key, e: d.e, env });
        const contract = c.ctx!.contract; const line = this.line;
        if (contract) this.later.push(() => {                                              // RG-7e: a provision is checked against the declared rows
          const rows = this.rowsThunk(d.e, env)(); const f = this.failsOf(d.e, env, false, new Map());
          this.line = line;
          for (const r of rows) if (!contract.rows.has(r)) this.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", `context ${d.name} is declared without \`${r}\`, but this provision is ${r}`);
          for (const x of f.cls) if (!contract.fails.has("Error") && !contract.fails.has(x)) this.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", `context ${d.name} is declared without fails(${x}), but this provision can fail with ${x}`);
        });
        return;
      }
      case "context": if (d.dflt) { const dflt = d.dflt; this.comp("default", env, { name: d.name }, () => this.expr(dflt, env, reactive)); this.keep(dflt, env); } return;
      case "effect": {
        for (const i of d.inputs) this.effectIns.push({ region: env.region, e: i, env, line: d.line });
        this.comp("effect", env, {}, () => {
          for (const i of d.inputs) this.expr(i, env, reactive);                             // EF-1: the compute half is reactive scope
          this.comp("apply", env, {}, () => {
            const inner = new Env(env, env.region);
            d.inputs.forEach((i, n) => inner.vars.set(`$${n}`, { kind: "value", name: `$${n}`, region: env.region, line: this.line, srcs: [{ e: i, env }] }));   // MO-10k: `$n` is the value of the n-th input
            this.stmts(d.body, inner, { scope: "imperative" });
          });
          this.runChecks(d.body, false, []);
        });
        this.relayWrites(d, env, this.ownSourceWrites(d, env));
        return;
      }
      case "action": {
        const inner = new Env(env, env.region); const me = env.lookup(d.name);
        for (const p of d.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: d.line, paramOf: me });   // MO-10k
        if (d.exported) this.sinks.push({ names: [d.name], env, line: this.line, why: "what an exported action returns, for importers to render elsewhere" });
        this.comp("action", env, { name: d.name }, () => this.stmts(d.body, inner, { scope: "imperative", inAction: true }));
        this.actions.push({ name: d.name, body: d.body, env: inner, line: d.line });
        this.runChecks(d.body, true, d.params, false, { ptypes: (d.ptypes ?? d.params.map(() => undefined)).map(t => t && this.scalarAliases.has(t.trim()) ? "string" : t), answered: n => { const t = inner.lookup(n); return !!t && t.kind === "source" && !!t.question; }, stateful: n => { const t = inner.lookup(n); return !!t && (t.kind === "source" || t.kind === "eq"); } });
        return;
      }
      case "server": {                                                                       // 12 SF-1/SF-3/SF-4: a statement block that runs on the server
        const inner = new Env(env, env.region);
        for (const p of d.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: d.line });
        this.comp("server", env, { name: d.name }, () => this.stmts(d.body, inner, { scope: "imperative", server: true }));
        let cache: Set<string> | null = null;
        env.lookup(d.name)!.serverRejects = () => cache ??= new Set([...this.stmtsFails(d.body, inner, new Map()).cls, "Error"]);   // SF-6b: every call can also fail in transit
        return;
      }
      case "fn": {
        const r = d.decls.length || readsContext(d.tail) ? this.region(env.region, "fn", { name: d.name }) : env.region;                     // RG-6: an instantiating fn is a region
        const inner = new Env(env, r);
        const me = env.lookup(d.name);
        if (me && r !== env.region) this.fnRegions.set(r, me);
        for (const p of d.params) this.bind(inner, p.name, { kind: p.ref ? "eq" : "value", name: p.name, region: r, line: d.line, param: true, paramOf: me });   // MO-10k
        if (d.exported) this.sinks.push({ names: [d.name], env, line: this.line, why: "what an exported fn gives, for importers to render elsewhere" });
        this.returnedArrows(d.tail);
        this.comp("fn", env, { name: d.name }, () => { this.block(d.decls, [], inner, { scope: "reactive", inFn: true }); this.expr(d.tail, inner, { scope: "reactive", inFn: true }); });
        { const sym = env.lookup(d.name)!; this.valueFns.push(sym); sym.fnTail = d.tail; sym.fnEnv = inner; sym.failsT = this.failsThunk(d.tail, inner); sym.rows = this.rowsThunk(d.tail, inner); }
        return;
      }
      case "component": {
        const sym = env.lookup(d.name)!; const r = sym.compRegion!;
        const inner = new Env(env, r);
        // MO-10f (2026-11-22): a prop whose type is a record with field rows (`query: { data: pending fails(Error) T }`) is
        // read as a JS result with those fields is: a field at a time, each held field's read checked
        const ph = this.propHeld.get(r);
        this.bind(inner, d.props, { kind: "props", name: d.props, region: r, line: d.line, ...(d.noProps ? { noProps: d.name } : {}), ...(ph ? { held: ph, ...(d.propsType !== undefined ? { retTy: fieldRows(d.propsType).text } : {}) } : {}) });
        sym.compEnv = inner;
        this.block(d.decls, d.view, inner, { scope: "reactive" });
        this.later.push(() => this.contentCheck(d.view, inner, []));
        return;
      }
    }
  }

  /** C-3 (ruled 2026-10-23): an apply block's own statements may not write a source its compute half reads, directly or
   *  through the equations it reads — a loop across instants. Writes inside closures the apply creates (timers,
   *  listeners, its cleanup) are later events and stay legal; writes through a provision are not visible here. */
  private ownSourceWrites(d: Extract<Decl, { k: "effect" }>, env: Env) {
    const read = new Map<Sym, string>();                                                   // source → the path that reaches it
    const seen = new Set<Sym>();
    const visit = (e: Expr, scope: Env, via: string) => {
      const names = new Set<string>(); freeNames(e, new Set(), names);
      for (const n0 of names) {
        const s = scope.lookup(n0.startsWith("pre:") ? n0.slice(4) : n0); if (!s || seen.has(s)) continue; seen.add(s);
        if (s.kind === "source" && !read.has(s)) read.set(s, via ? `${via} → ${s.name}` : s.name);
        if (s.expr && s.env) visit(s.expr, s.env, via ? `${via} → ${s.name}` : s.name);
      }
    };
    for (const i of d.inputs) visit(i, env, "");
    const direct = (ss: Stmt[]): void => {
      for (const st of ss) {
        if ((st.k === "write" || st.k === "optimistic") && !st.target.ctx) {
          const t = env.lookup(st.target.name);
          if (t && read.has(t)) this.err("EFFECT_WRITES_OWN_SOURCE", "C-3", `the apply block writes ${t.name}, which its compute half reads (${read.get(t)}): a loop across instants — derive it as an equation, or as \`source ${t.name} = …\` (ST-5), or write it from the event that changes the inputs`);
        }
        if (st.k === "sif") { direct(st.t); direct(st.f); }
        if (st.k === "for") direct(st.body);
        if (st.k === "try") { direct(st.body); if (st.handler) direct(st.handler); if (st.fin) direct(st.fin); }
        if (st.k === "action") direct(st.body);
      }
    };
    direct(d.body);
    return new Set(read.keys());
  }

  /** E-10: a reactive argument for a value parameter of an instantiating fn is snapshotted. */
  /** C-3a (2026-11-22): state derived through an effect. An apply block's own write of a source declared beside the
   *  effect (in its block), with a value or a path computed from reactive values — the effect's inputs (`$n`, or an input read by its name), another source, an
   *  equation, a prop — is `EFFECT_RELAY_TEAR`: it is an equation written the long way, a frame late where the effect
   *  names what it reads, and never again where it does not. What is not derived stays an apply's to write: a constant,
   *  the target's own value, what an io call answers (a measurement, a JS module's state), a reading under `peek(…)`,
   *  and every write of a closure the apply creates (a later event). The same walk gives the advice
   *  `SNAPSHOT_IN_EFFECT` (99): an apply's own statement reads a changing value its effect does not take as an input. */
  private relayWrites(d: Extract<Decl, { k: "effect" }>, env: Env, own: Set<Sym>) {
    const inputs = new Set<string>(); for (const i of d.inputs) freeNames(i, new Set(), inputs);
    const reactive = (s: Sym | undefined) => !!s && (s.kind === "source" || s.kind === "eq" || s.kind === "props") && !this.constantEq(s);
    let advised = false;
    const walk = (ss: Stmt[], locals0: Set<string>, derived0: Set<string>) => {
      const locals = new Set(locals0), derived = new Set(derived0);
      /** The reactive values `e` is computed from; none when it is not derived (or what it reads came from io). */
      const from = (e: Expr, target?: Sym): string[] => {
        const names = new Set<string>(), callees = new Set<string>(); writeReads(e, new Set(), names, callees);
        for (const c of callees) { const f = locals.has(c) ? undefined : env.lookup(c); if (f && ((f.kind === "import" && f.io) || f.kind === "action" || f.kind === "server")) return []; }
        const out: string[] = [];
        for (const n of names) {
          if (/^\$\d+$/.test(n)) { out.push(n); continue; }
          if (locals.has(n)) { if (derived.has(n)) out.push(n); continue; }
          const r = env.lookup(n); if (r !== target && reactive(r)) out.push(n);
        }
        return out;
      };
      /** 99, advice: a changing value read by the apply's own statement, which the effect does not take as an input. */
      const snapshot = (e: Expr) => {
        if (advised) return;
        const names = new Set<string>(); writeReads(e, new Set(), names, new Set());
        const n = [...names].find(x => !locals.has(x) && !inputs.has(x) && reactive(env.lookup(x)));
        if (n === undefined) return;
        advised = true;
        this.advice.push({ code: "SNAPSHOT_IN_EFFECT", rule: "EF-1", line: this.line, msg: `the apply block reads ${n}, which is not one of the effect's inputs: the block runs ${d.inputs.length ? "when its inputs change" : "once, when the effect is declared (it has no inputs)"}, and sees ${n} as it was then — it is not run again when ${n} changes. Name it as an input (\`effect (${[...d.inputs.map(show), n].join(", ")}) { … }\`, read as \`$${d.inputs.length}\`) to run when it changes; where a reading taken once is meant, say so: \`peek(${n})\``, ...(this.opts.file ? { file: this.opts.file } : {}) });
      };
      for (const st of ss) {
        if (st.line !== undefined) this.line = st.line;
        switch (st.k) {
          case "let": locals.add(st.name); if (from(st.e).length) derived.add(st.name); else { derived.delete(st.name); snapshot(st.e); } break;
          case "write": {
            const t = st.target.ctx || locals.has(st.target.name) ? undefined : env.lookup(st.target.name);
            // the state and the effect side by side: a source of an outer block has other writers (each instance of a
            // component registers with it, or reports to it), and no equation written here could stand for it
            if (t?.kind !== "source" || t.region !== env.region || own.has(t)) break;   // own: C-3 has refused it already
            const names = [...new Set([...st.target.path.flatMap(p => typeof p === "string" ? [] : from(p, t)), ...from(st.e, t)])];
            if (!names.length) break;
            const stale = names.find(n => !/^\$\d+$/.test(n) && !locals.has(n) && !inputs.has(n));
            const fix = `write the equation, \`${t.name} = …\` (or \`source ${t.name} = …\`, ST-5, if it is also written by hand; \`pre ${t.name}\` for a value built on its last one), or write ${t.name} from the event that changes what it is computed from; a reading taken once on purpose — a measurement of the page as it is now — says so: \`peek(…)\``;
            this.err("EFFECT_RELAY_TEAR", "C-3a", stale !== undefined
              ? `the apply block writes ${t.name} from ${stale}, which is not one of the effect's inputs: the block runs ${d.inputs.length ? "when its inputs change" : "once, when the effect is declared (it has no inputs)"}, so ${t.name} is computed from ${stale} as it was then and never follows it — ${fix}`
              : `the apply block writes ${t.name} from what the effect fired for (${names.join(", ")}): state derived through an effect is one instant late — the frame in between shows the new value beside the old ${t.name}, and the server, which runs no apply block, never computes it — ${fix}`);
            break;
          }
          case "expr": case "throw": snapshot(st.e); break;
          case "return": if (st.e) snapshot(st.e); break;
          case "sif": snapshot(st.c); walk(st.t, locals, derived); walk(st.f, locals, derived); break;
          case "for": { const l = new Set(locals).add(st.name), dv = new Set(derived); if (from(st.e).length) dv.add(st.name); else { dv.delete(st.name); snapshot(st.e); } walk(st.body, l, dv); break; }
          case "try": { walk(st.body, locals, derived); if (st.handler) walk(st.handler, new Set(st.catchName ? [...locals, st.catchName] : locals), derived); if (st.fin) walk(st.fin, locals, derived); break; }
          case "action": walk(st.body, locals, derived); break;
        }
      }
    };
    const line0 = this.line;
    walk(d.body, new Set(), new Set());
    this.line = line0;
  }

  /** E-10: an equation that never changes — it awaits nothing, reads no context, and every name it reads is a pure import,
   *  a component, an error class or such an equation (`schema = object({ email: string() })`). */
  private constEqs = new Map<Sym, boolean | null>();
  /** MO-10i: closures passed where a JS fn's declaration makes their parameters drafts, with those positions. */
  private draftFns = new Map<Expr, number[]>();
  private constantEq(s: Sym): boolean {
    if (s.kind !== "eq" || !s.carriedExpr) return false;
    const memo = this.constEqs.get(s); if (memo !== undefined) return memo === true;   // null: being decided (a cycle is not constant)
    this.constEqs.set(s, null);
    const { e, env } = s.carriedExpr;
    let ok = !/"k":"(await|latest|use|pre)"/.test(JSON.stringify(e));
    // RFC 14: a field read of an instance tracks (MO-10b), so an equation that reads one, or is bound to one, changes
    if (ok && s.viaField) ok = false;
    if (ok) { const rooted = new Set<string>(); rootedReads(e, rooted); ok = ![...rooted].some(n => !!env.lookup(n)?.foreign); }
    if (ok) {
      const reads = new Set<string>(); readsOutsidePeek(e, reads);
      const ts: Sym[] = []; for (const n of reads) { const t = env.lookup(n); if (t) ts.push(t); }
      for (const [, t] of this.calledReads(e, env)) ts.push(t);                            // a closure the equation calls reads what its body reads
      ok = ts.every(t => (t.kind === "import" && !t.io) || t.kind === "comp" || t.kind === "errclass" || this.constantEq(t));   // an .rx fn may read a source: not constant
    }
    if (ok && this.instanceRead(e, env, false) !== undefined) ok = false;                  // E-10 (ruled 2026-11-22): a read through a value that may be an instance
    this.constEqs.set(s, ok); return ok;
  }
  /** E-10, E-5a (ruled 2026-11-22; a closure held in a value, 2026-11-22): the closures a call may call, where the checker
   *  can see them. One written at the call, or the one its callee's name is bound to, is that closure. A callee read out
   *  of a value — `box.read()`, `fs[0]()`, `mk()()` — is the closure in that slot when the value is a literal the checker
   *  can read the slot of (`staticPart`: a record's field, an array's index, through the equations and locals that name
   *  it); otherwise it may be any closure the value holds, by mention (`heldClosures`). Calling one reads what its body
   *  reads. */
  private calledClosures(call: Expr, env: Env): { f: Extract<Expr, { k: "fn" }>; env: Env }[] {
    if (call.k !== "call") return [];
    if (call.f.k === "fn") return [{ f: call.f, env }];
    let from: { e: Expr; env: Env };
    if (call.f.k === "id") { const v = env.lookup(call.f.name)?.val; if (!v) return []; if (v.e.k === "fn") return [{ f: v.e, env: v.env }]; from = v; }
    else from = { e: call.f, env };
    // a method of a JS value — an import, the instance a declared primitive made — is JS's: what it calls is its
    // declaration's to say (CN-3b), and what it answers is the instance rule's (E-10)
    { const n = pathRoot(from.e); const t = n === undefined ? undefined : from.env.lookup(n); if (t && (t.kind === "import" || t.kind === "errclass" || t.foreign !== undefined)) return []; }
    const x = this.staticPart(from.e, from.env, 0);
    if (x.e.k === "fn") return [{ f: x.e, env: x.env }];
    const out: { f: Extract<Expr, { k: "fn" }>; env: Env }[] = [];
    this.heldClosures(from.e, from.env, new Set(), out);
    return out;
  }
  /** The expression a path denotes, where what is written says so: a name bound by an equation or a local is its value
   *  (neither is ever written), a field of a record literal is that field, an index of an array literal that item.
   *  Anything else is itself. */
  private staticPart(e: Expr, env: Env, depth: number): { e: Expr; env: Env } {
    if (depth > 32) return { e, env };
    if (e.k === "id") { const s = env.lookup(e.name); const v = s && (s.kind === "eq" || s.kind === "value") ? s.val : undefined; return v ? this.staticPart(v.e, v.env, depth + 1) : { e, env }; }
    if (e.k === "member") { const r = this.staticPart(e.o, env, depth + 1); const v = r.e.k === "rec" ? recField(r.e.fields, e.p) : undefined; return v ? this.staticPart(v, r.env, depth + 1) : { e, env }; }
    if (e.k === "index") {
      const r = this.staticPart(e.o, env, depth + 1); const k = litKey(e.i); let v: Expr | undefined;
      if (r.e.k === "rec" && k !== undefined) v = recField(r.e.fields, k);
      else if (r.e.k === "arr" && k !== undefined && e.i.k === "lit" && typeof e.i.v === "number") { const n = Number(k); if (!r.e.items.slice(0, n + 1).some(x => x.k === "spread")) v = r.e.items[n]; }
      return v ? this.staticPart(v, r.env, depth + 1) : { e, env };
    }
    return { e, env };
  }
  /** Every closure a value may hold, by mention: the closures written in its expression (and in the closures those
   *  return), and those of the values its names are bound to. */
  private heldClosures(e: Expr, env: Env, seen: Set<Sym>, out: { f: Extract<Expr, { k: "fn" }>; env: Env }[]) {
    const walk = (x: Expr, env: Env) => {
      if (x.k === "fn") { if (!out.some(o => o.f === x)) out.push({ f: x, env }); }
      else if (x.k === "id") { const s = env.lookup(x.name); if (s && !seen.has(s)) { seen.add(s); if (s.val) walk(s.val.e, s.val.env); } }
      for (const k of subExprs(x)) walk(k, env);
    };
    walk(e, env);
  }
  /** The names read by the closures an expression calls (outside `peek`), each with the symbol it names there. */
  private calledReads(e: Expr, env: Env): [string, Sym][] {
    const out: [string, Sym][] = []; const seen = new Set<Expr>();
    const walk = (x: Expr, env: Env) => {
      if (x.k === "peek" || x.k === "fn" || x.k === "serverfn") return;
      if (x.k === "call") {
        for (const c of this.calledClosures(x, env)) if (!seen.has(c.f)) {
          seen.add(c.f);
          const ns = new Set<string>(); freeNames(c.f, new Set(), ns);
          for (const name of ns) { const n = name.replace(/^pre:/, ""); const t = c.env.lookup(n); if (t) out.push([n, t]); }
          for (const k of subExprs(c.f)) walk(k, c.env);
        }
      }
      for (const k of subExprs(x)) walk(k, env);
    };
    walk(e, env);
    return out;
  }
  /** E-10, E-5a (ruled 2026-11-22): the first read, in `e`, through a value that may be the instance a primitive made
   *  (MO-10k, by mention) — as written. An instance never changes, so naming it, passing it whole and calling a method
   *  its declaration names (`methods(…)`) on its own name read nothing that does; a field of it tracks (MO-10b), and what
   *  any other method answers the declaration does not say. So a field read, an index or a method call on anything that
   *  may be the instance — an alias's record, an array holding it, what a call given it returns, a parameter of a closure
   *  handed it — is a read of what may change, and so is handing it to a function of `.rx` that the checker cannot see
   *  into. A JS fn takes it whole (the exemption). A closure reads when it is called: one written among a call's
   *  arguments, or called by the name it is bound to, is read here. `peeks`: look inside `peek`. */
  private instanceRead(e: Expr, env: Env, peeks: boolean): string | undefined { return this.instRead(e, env, peeks, new Set(), new Set()); }
  private mayBeInstance(e: Expr, env: Env, tp: Set<string>): boolean {
    // what a declared method of the instance answers is a value made once from what it is given (E-10), not the instance:
    // `clock.format().length` reads through nothing that changes
    if (e.k === "call") { const mc = methodCallee(e.f); if (mc && mc.o.k === "id" && !tp.has(mc.o.name)) { const t = env.lookup(mc.o.name); if (t && this.taintRoot(t, "instance") && t.methods?.includes(mc.p)) return e.args.some(a => this.mayBeInstance(a, env, tp)); } }
    for (const n of this.flowNames(e, env)) { if (tp.has(n)) return true; const t = env.lookup(n); if (t && this.tainted(t, "instance")) return true; }
    return false;
  }
  private instRead(e: Expr, env: Env, peeks: boolean, tp: Set<string>, seen: Set<Expr>): string | undefined {
    const kids = (x: Expr, env: Env, tp: Set<string>): string | undefined => { for (const c of subExprs(x)) { const r = this.instRead(c, env, peeks, tp, seen); if (r !== undefined) return r; } return undefined; };
    switch (e.k) {
      case "peek": if (!peeks) return undefined; break;
      case "fn": case "serverfn": return undefined;
      case "member": case "index": if (!literalPart(e) && this.mayBeInstance(e.o, env, tp)) return show(e); break;   // a slot of a literal written here is that slot (`[clock, 5][1]`): no read through the instance
      case "call": {
        // a method the instance's declaration names, called on its own name, reads nothing
        const mc = methodCallee(e.f);
        const own = mc && mc.o.k === "id" && !tp.has(mc.o.name) ? (() => { const t = env.lookup((mc.o as Extract<Expr, { k: "id" }>).name); return t && this.taintRoot(t, "instance") && t.methods?.includes(mc.p) ? t : undefined; })() : undefined;
        const recv = e.f.k === "member" || e.f.k === "index" ? e.f.o : undefined;
        if (!own) { const r = this.instRead(e.f, env, peeks, tp, seen); if (r !== undefined) return mc ? `${r}(…)` : r; }
        // what the call is given
        const given = e.args.map(a => this.mayBeInstance(a, env, tp));
        const recvGiven = !!recv && this.mayBeInstance(recv, env, tp);
        // a JS fn takes an instance whole (E-10); its closures are callbacks, called later
        const fs = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
        const isJs = (t?: Sym) => !!t && (t.kind === "import" || (t.kind === "fn" && t.foreign !== undefined) || t.kind === "errclass");
        let root: Expr = e.f; while (root.k === "member" || root.k === "index") root = root.o;                 // a method of a JS import is JS too
        const js = e.f.k === "id" ? isJs(fs) : (e.f.k === "member" || e.f.k === "index") && root.k === "id" && isJs(env.lookup(root.name));
        const builtin = e.f.k === "id" && !fs;
        if (!js) {
          // a closure written among the arguments is called with the others, or with what it is called on
          for (let i = 0; i < e.args.length; i++) {
            const a = e.args[i]; if (a.k !== "fn") continue;
            const handed = recvGiven || given.some((g, j) => j !== i && g);
            const tp2 = new Set(tp); for (const p of a.params) { if (handed) tp2.add(p); else tp2.delete(p); }
            const r = kids(a, env, tp2); if (r !== undefined) return r;
          }
          // a closure the checker can see is called: its body is read, its parameters what it is given
          const called = this.calledClosures(e, env);
          for (const c of called) if (!seen.has(c.f)) {
            seen.add(c.f);
            const tp2 = new Set<string>(); c.f.params.forEach((p, i) => { if (given[i]) tp2.add(p); });
            const r = kids(c.f, c.env, tp2); if (r !== undefined) return r;
          }
          if (!called.length && !builtin && !own) {
            // a function of `.rx` the checker cannot see into (an .rx fn, a prop, a parameter, a closure held in a record:
            // a method of anything that is not the instance or JS), given it
            const i = given.indexOf(true);
            if (i >= 0) return `${show(e.f)}(…), which is given ${show(e.args[i])} and may read through it`;
          }
        }
        for (const a of e.args) { const r = this.instRead(a, env, peeks, tp, seen); if (r !== undefined) return r; }
        return undefined;
      }
    }
    return kids(e, env, tp);
  }
  private snapshotArgs(call: Extract<Expr, { k: "call" }>, f: Pick<Sym, "params" | "name">, env: Env) {
    call.args.forEach((a, i) => {
      const p = parameter(f.params, i); if (!p || p.ref) return;
      const reads = new Set<string>(); readsOutsidePeek(a, reads);
      const rooted = new Set<string>(); rootedReads(a, rooted);   // RFC 14: the instance passed whole is exempt; a field read through it is not
      // a method called on it keeps it stable only when the primitive's declaration names it, `methods(addChildren)`: what
      // an undeclared method gives back may track
      const methods: [string, string][] = []; methodCalls(a, methods);
      const instance = (s: Sym) => s.foreign === "value" || s.foreign === "comp" || (typeof s.foreign === "object" && "fields" in s.foreign);
      const undeclared = (s: Sym, n: string) => methods.find(([r, m]) => r === n && !s.methods?.includes(m))?.[1];
      const exempt = (s: Sym, n: string) => instance(s) && !s.viaField && !rooted.has(n);
      let hit = [...reads].find(n => { const s = env.lookup(n); return s && reactiveKinds.has(s.kind) && !(exempt(s, n) && undeclared(s, n) === undefined) && !this.constantEq(s); });   // E-10: an instance a primitive made (its value result) is made once and never changes; so does an equation that reads nothing that changes
      if (hit) { const s = env.lookup(hit)!; const m = exempt(s, hit) ? undeclared(s, hit) : undefined; if (m !== undefined) hit = `${hit}.${m}(…), a method its declaration does not name (declare it, \`methods(${m})\` on the fn that made ${hit}, for its value to count as made once)`; }
      // E-10: a field read through a `for` row (`counter(r.x)`): the row is a constant (RG-2b), but its fields are written
      // by path or reconciled by key while it lives (ST-4a). The row passed whole reads no field; `peek r.x` is meant
      if (!hit) { const row = [...rooted].find(n => !!env.lookup(n)?.rowOf); if (row) hit = `a field of the row ${row}`; }
      // E-10 (ruled 2026-11-22): a closure the argument calls reads what its body reads
      if (!hit) for (const [n, s] of this.calledReads(a, env)) if (reactiveKinds.has(s.kind) && !this.constantEq(s)) { hit = `${n}, in a closure it calls`; break; }
      // and a read through anything that may be an instance is a read of what may change
      if (!hit) { const r = this.instanceRead(a, env, false); if (r !== undefined) hit = `${r}, through a value that may be the instance a primitive made: a field of it tracks, and what a method its declaration does not name answers may change (name the instance and call a method declared in \`methods(…)\`, or read it where it is used)`; }
      if (hit) this.err("SNAPSHOT_ARGUMENT", "E-10", `${f.name}(…): the argument for value parameter ${p.name} reads ${hit} and would be snapshotted — declare the parameter \`ref\`, or pass peek(…)`);
    });
  }

  // ---- E-5a: a peek kept where it is read, of a value that changes ----
  /** Expressions whose value is kept and re-read — an equation, a provision, a context's default, what a view reads, a
   *  component's argument, a `ref` argument — that contain a `peek`. A source's seed and a value argument are snapshots by
   *  rule (E-4, E-10), an effect's compute half runs its apply, and a closure reads when it is called: none is kept. */
  private keptPeeks: { e: Expr; env: Env; line: number }[] = [];
  private changed = new Set<Sym>();                                      // written, guessed, refreshed or affected here
  private escapes = new Set<string>();                                   // components passed as values: JS applies them
  private chMemo = new Map<Sym, Ch>();
  private deferred: PeekFacts["deferred"] = [];
  private keep(e: Expr, env: Env) { if (peeksIn(e).length) this.keptPeeks.push({ e, env, line: this.line }); }
  /** Whether `e` can change — counting what it reads outside `peek` (`out`), inside it (`in`), or both (`all`). */
  private chOf(e: Expr, env: Env, mode: "all" | "out" | "in"): Ch {
    const acc = this.chWalk(e, env, mode, noCh(), false);
    // E-5a (ruled 2026-11-22): a read through a value that may be an instance is a read of what may change
    if (!acc.yes && this.instanceRead(e, env, mode !== "out") !== undefined) acc.yes = true;
    return acc;
  }
  private chWalk(e: Expr, env: Env, mode: "all" | "out" | "in", acc: Ch, inPeek: boolean): Ch {
    const counting = mode === "all" || (mode === "in") === inPeek;
    // a closure the checker can see is called (one written at the call, or the one its name is bound to): the call reads
    // what its body reads (ruled 2026-11-22)
    for (const c of this.calledClosures(e, env)) if (!this.chFns.has(c.f)) { this.chFns.add(c.f); for (const k of subExprs(c.f)) this.chWalk(k, c.env, mode, acc, inPeek); this.chFns.delete(c.f); }
    switch (e.k) {
      case "peek": if (mode !== "out") this.chWalk(e.e, env, mode, acc, true); return acc;
      case "fn": case "serverfn": return acc;                                              // a closure reads when it is called
      case "id": if (counting) this.addCh(acc, this.symCh(env.lookup(e.name))); return acc;
      case "pre": if (counting) this.addCh(acc, this.symCh(env.lookup(e.name))); if (e.init) this.chWalk(e.init, env, mode, acc, inPeek); return acc;
      case "use": { const c = env.lookup(e.name); if (counting && c?.kind === "context") { if (/\.d\.rx#/.test(c.ctx!.key)) acc.yes = true; else acc.deps.add(`ctx|${c.ctx!.key}`); } return acc; }   // a JS context's provider is JS
      case "call":                                                                         // a method called on a name reads no field of it (E-10's exemption): the name, and the arguments
        { const mc = methodCallee(e.f); if (mc && mc.o.k === "id" && env.lookup(mc.o.name)?.kind !== "props") { const on = mc.o.name; if (counting) { const r = env.lookup(on); if (r?.kind === "eq" && r.foreign !== undefined && !r.methods?.includes(mc.p)) acc.yes = true;   /* E-10 (bounded): a method a primitive's instance does not declare may answer something that changes */ this.addCh(acc, this.symCh(r)); } for (const a of e.args) this.chWalk(a, env, mode, acc, inPeek); return acc; } }
        break;
      case "member": case "index": {
        const o = e.k === "member" && e.o.k === "id" ? env.lookup(e.o.name) : undefined;
        if (o?.kind === "props") { if (counting) acc.deps.add(`prop|${o.region.key ?? ""}|${(e as Extract<Expr, { k: "member" }>).p}`); return acc; }
        // a field read through a primitive's instance tracks (MO-10b); one through a row changes when its list does: the
        // row is constant (RG-2b), its fields are written by path or reconciled by key (ST-4a)
        let x: Expr = e; while (x.k === "member" || x.k === "index") x = x.o;
        const root = counting && x.k === "id" ? env.lookup(x.name) : undefined;
        if (root?.kind === "eq" && root.foreign) acc.yes = true;
        else if (root?.rowOf) this.addCh(acc, this.rowCh(root));
        break;
      }
      case "await": if (counting) acc.yes = true; break;                                   // it loads: pending, then a value
    }
    for (const x of subExprs(e)) this.chWalk(x, env, mode, acc, inPeek);
    return acc;
  }
  /** E-5a: whether a row's fields can change: whether the list it is a row of does. */
  private rowCh(row: Sym): Ch {
    const m = this.chMemo.get(row); if (m) return m;
    this.chMemo.set(row, noCh());
    const r = this.chOf(row.rowOf!.e, row.rowOf!.env, "out"); this.chMemo.set(row, r); return r;
  }
  private addCh(acc: Ch, c: Ch) { if (c.yes) acc.yes = true; for (const d of c.deps) acc.deps.add(d); }
  private symCh(s: Sym | undefined): Ch {
    if (!s) return noCh();
    const m = this.chMemo.get(s); if (m) return m;
    this.chMemo.set(s, noCh());                                                            // a cycle adds nothing
    const r = this.symChOf(s); this.chMemo.set(s, r); return r;
  }
  private symChOf(s: Sym): Ch {
    const ch = (yes: boolean, dep?: string): Ch => ({ yes, deps: new Set(dep ? [dep] : []) });
    if (s.exportKey) return ch(false, `exp|${s.exportKey}`);                              // an .rx import: its module knows
    switch (s.kind) {
      case "props": return ch(false, `prop|${s.region.key ?? ""}|*`);
      case "import": return ch(!!s.reader);
      case "source": return this.changed.has(s) ? ch(true) : s.question && s.expr && s.env ? this.chOf(s.expr, s.env, "out") : ch(false);
      case "eq": {
        if (s.param || s.reader || this.changed.has(s)) return ch(true);                  // a ref parameter: the caller's, reactive
        if (s.foreign) return ch(!!s.viaField || s.foreign === "ref" || !!s.held?.length || (typeof s.foreign === "object" && ("items" in s.foreign ? s.foreign.items : s.foreign.fields.map(f => f[1])).includes("ref")));   // MO-10b: a value result is made once; a reader, or a field that holds, changes
        return s.carriedExpr ? this.chOf(s.carriedExpr.e, s.carriedExpr.env, "out") : ch(true);
      }
      case "fn": return s.fnTail && s.fnEnv ? this.chOf(s.fnTail, s.fnEnv, "out") : ch(false);   // a JS fn is pure (R-io)
      default: return ch(false);
    }
  }
  /** At the end of the module: a kept peek of what can change. Not when the rest of the expression changes — then the peek is
   *  a sample, read again each time (`a + peek b`). With the whole program (`whole`), what only another module can tell waits. */
  private keptPeekCheck() {
    for (const k of this.keptPeeks) {
      const o = this.chOf(k.e, k.env, "out");
      if (o.yes) continue;
      for (const p of peeksIn(k.e)) {
        const pc = this.chOf(p.e, k.env, "all");
        if (!pc.yes && !pc.deps.size) continue;
        this.line = k.line;
        if (!this.opts.whole) this.err("SNAPSHOT_KEPT", "E-5a", keptMsg(p, whyOf(p, pc)));
        else if (pc.yes && !o.deps.size) this.err("SNAPSHOT_KEPT", "E-5a", keptMsg(p, whyOf(p, pc)));
        else this.deferred.push({ line: k.line, peek: p, p: pc, o });
      }
    }
  }
  /** E-5a: what the whole-program pass needs from this module. */
  peekFacts(p: Program): PeekFacts {
    const file = this.opts.file ?? "main.rx";
    const apps = this.apps.filter(a => a.comp.key).flatMap(a => a.args.map(x => ({ key: a.comp.key!, field: x.field, ch: this.chOf(x.e, x.env, "out") })));
    const provs = this.provisions.map(x => ({ key: x.key, ch: this.chOf(x.e, x.env, "out") }));
    const exports: PeekFacts["exports"] = []; const exported: string[] = []; const aliases: [string, string][] = [];
    for (const d of p.decls) {
      if (!(d as { exported?: boolean }).exported || !("name" in d)) continue;
      const s = this.rootEnv?.vars.get(d.name); if (!s) continue;
      if (s.kind === "comp") { const k = s.compRegion?.key; if (k) { exported.push(k); if (d.k === "component" && d.isDefault) aliases.push([`${file}#default`, k]); } }
      else if (s.kind === "source" || s.kind === "eq" || s.kind === "fn") exports.push({ key: `${file}#${d.name}`, ch: this.symCh(s) });
    }
    return { apps, provs, exports, escapes: [...this.escapes], exported, aliases, deferred: this.deferred };
  }

  /** CN-4a: a written row narrower than the inferred one. Rows are checked only when written (`x: pending T`). */
  private rowCheck(name: string, type: string | undefined, env: Env) {
    if (!type) return; const m = ROW_WORDS.exec(type); if (!m) return;
    const words = m[0].trim().split(/\s+(?![^(]*\))/);
    const written = new Set(words.map(w => w.replace(/\(.*$/, "")));
    const inferred = env.vars.get(name)?.rows?.() ?? new Set();
    for (const r of inferred) if (!written.has(r)) this.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", `${name} is declared \`${m[0].trim()}\` but its value is also \`${r}\``);
    const fw = words.find(w => w.startsWith("fails("));                                    // R-f-9: a written failure row bounds the inferred one
    const line = this.line;
    this.later.push(() => {
      const f = env.vars.get(name)?.failsT?.(); if (!f) return;
      const allowed = fw ? fw.slice(6, -1).split("|").map(x => x.trim()).filter(Boolean) : null;
      const all = !allowed || allowed.includes("Error");
      if (fw === undefined) { if (!f.cls.size) return; }
      for (const c of f.cls) if (fw === undefined || (!all && !allowed!.includes(c))) { this.line = line; this.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", `${name} is declared \`${m[0].trim()}\` but its value also fails with ${c}`); }
    });
  }
  /** R-f-1: a name in a catch, a boundary or an import's `fails` must be an error class (declared, or a JS class imported). */
  private errClass(n: string, env: Env) {
    if (n === "Error" || n === "Panic") return;                                           // the top class; R-f-10's panics-only
    const s = env.lookup(n);
    if (!s || (s.kind !== "errclass" && s.kind !== "import")) this.err("NOT_AN_ERROR_CLASS", "R-f-1", `${n} is not an error class (declare it: \`error ${n}(…)\`)`);
  }

  // ---- expressions ----
  private resolve(name: string, env: Env, ctx: Ctx): Sym | undefined {
    const s = env.lookup(name);
    if (s?.noProps) this.err("UNBOUND", "RG-4b", `${name} is not declared here: component ${s.noProps} declares no props — declare what it takes, \`component ${s.noProps}(props: { … })\`, and pass it where it is applied`);
    if (s) { this.sided(s, ctx); return s; }
    if (BUILTINS.has(name)) return undefined;
    if (ctx.scope === "imperative" && (name === "log" || /^\$\d+$/.test(name))) return undefined;   // the apply block's parameters; `log` is io and only in imperative scope
    this.err("UNBOUND", "SCOPE", `${name} is not declared here (a component sees its declaration site, not its caller — RG-7a)`);
    return undefined;
  }
  /** 12 SF-3/SF-5: what a name may be on this side. In a server body: nothing reactive (captured by kind, not position), and
   *  no `client` JS; elsewhere: no `server` JS. */
  private sided(s: Sym, ctx: Ctx) {
    if (!ctx.server) { if (s.side === "server") this.err("SERVER_ONLY", "SF-5a", `${s.name} is \`server\` JS: it is not in the client bundle — call it in a \`server fn\` body`); return; }
    if (s.side === "client") { this.err("CLIENT_IN_SERVER", "SF-5c", `${s.name} is \`client\` JS and this is a server function's body`); return; }
    const what = reactiveKinds.has(s.kind) ? (s.kind === "source" ? "a source" : s.kind === "eq" ? "an equation" : "the component's props") : s.kind === "context" ? "a context" : s.kind === "comp" ? "a component" : s.kind === "action" ? "a client action" : null;
    const via = what ? null : s.kind === "fn" ? this.reach(s, new Set()) : null;
    if (what || via) this.err("SERVER_CAPTURE", "SF-3", `a server function's body names ${s.name}, ${what ?? `a fn that reads ${via}`}: it runs in its own request on the server, where that is not the client's — pass what it needs as an argument`);
  }
  /** SF-3: the reactive state a value fn reads, through the fns it calls; null if none. */
  private reach(f: Sym, seen: Set<Sym>): string | null {
    if (seen.has(f) || !f.fnDecl || !f.declEnv) return null; seen.add(f);
    const d = f.fnDecl; const names = new Set<string>(); const bound = new Set([...d.params.map(p => p.name), ...d.decls.flatMap(x => "name" in x ? [x.name] : [])]);
    for (const x of d.decls) if (x.k === "eq") freeNames(x.e, bound, names); else if (x.k === "source") freeNames(x.init, bound, names);
    freeNames(d.tail, bound, names);
    const u = /"k":"use","name":"([^"]+)"/.exec(JSON.stringify([d.decls, d.tail])); if (u) return `use ${u[1]}`;
    for (const n0 of names) {
      const n = n0.startsWith("pre:") ? n0.slice(4) : n0; const s = f.declEnv.lookup(n); if (!s) continue;
      if (reactiveKinds.has(s.kind) || s.kind === "context") return n;
      if (s.kind === "fn") { const r = this.reach(s, seen); if (r) return `${n} → ${r}`; }
    }
    return null;
  }
  // ---- MO-10k: values the checker confines, by mention ----
  /** The names `e`'s value may come from (`flows`), read in `env`. */
  private flowNames(e: Expr, env: Env): Set<string> { const out = new Set<string>(); flows(e, new Set(), new Map(), { builtin: n => !env.lookup(n), prim: x => this.declPrim(x, env) }, out); return out; }
  /** MO-10k: the declared type of a path over a declared JS result — the bound name, a field of it, what a method of it
   *  answers, an element (a `for` row, an index) — where the declaration's text says it (`tyStep`). */
  private declTy(e: Expr, env: Env, depth = 0): string | undefined {
    if (depth > 32) return undefined;
    const step = (t: string | undefined, s: TStep) => t === undefined ? undefined : tyStep(t, s);
    switch (e.k) {
      case "id": {
        const sy = env.lookup(e.name); if (!sy || (sy.kind !== "eq" && sy.kind !== "value")) return undefined;
        if (sy.retTy !== undefined) return sy.retTy;
        if (sy.rowOf) return step(this.declTy(sy.rowOf.e, sy.rowOf.env, depth + 1), "elem");
        const v = sy.val; if (!v) return undefined;
        return v.e.k === "id" || v.e.k === "member" || v.e.k === "index" || v.e.k === "call" ? this.declTy(v.e, v.env, depth + 1) : undefined;
      }
      case "member": return step(this.declTy(e.o, env, depth + 1), { field: e.p });
      case "index": { const t = this.declTy(e.o, env, depth + 1); const k = litKey(e.i); return (e.i.k === "lit" && typeof e.i.v === "number") || k === undefined ? step(t, "elem") : step(t, { field: k }); }
      case "call": return e.f.k === "member" || e.f.k === "index" ? step(this.declTy(e.f, env, depth + 1), "call") : undefined;
      default: return undefined;
    }
  }
  /** MO-10k: a value its declaration says is a primitive (a declared scalar field, what a declared method answers) holds
   *  no part of the value it was read from. */
  private declPrim(e: Expr, env: Env): boolean { const t = this.declTy(e, env); return t !== undefined && tyScalar(t); }
  /** MO-10k: whether `e`'s value may be, or hold, a value of kind `k`: the first name it mentions that may, and the binding
   *  that value was made at. */
  private gives(e: Expr, env: Env, k: Taint): { n: string; root: Sym } | undefined {
    for (const n of this.flowNames(e, env)) { const s = env.lookup(n); if (!s) continue; const root = this.tainted(s, k); if (root) return { n, root }; }
    return undefined;
  }
  private taintMemo: Record<Taint, Map<Sym, Sym | null>> = { renders: new Map(), instance: new Map() };
  private taintBusy: Record<Taint, Set<Sym>> = { renders: new Set(), instance: new Set() };
  private taintCut = 0;
  /** MO-10k: a name may be, or hold, a value of kind `k` when it is bound to one (`taintRoot`), or to an expression that
   *  mentions a name that may (`flows`): an equation's or a local's value, the list a row or a loop variable goes through,
   *  the arguments a parameter may be given, what an `.rx` fn or an action of this module returns. A name whose value comes
   *  from where the checker cannot look — a prop, a parameter of a function passed as a value, a source, an import — is not
   *  one: the checks keep such values from getting there (MO-11l's sinks). A least fixpoint: a name being decided adds
   *  nothing, and an answer found short of one is not kept. */
  private tainted(s: Sym, k: Taint): Sym | undefined {
    const memo = this.taintMemo[k]; if (memo.has(s)) return memo.get(s) ?? undefined;
    const busy = this.taintBusy[k]; if (busy.has(s)) { this.taintCut++; return undefined; }
    busy.add(s); const cut = this.taintCut;
    const r = this.taintedOf(s, k);
    busy.delete(s);
    if (r || this.taintCut === cut) memo.set(s, r ?? null);
    return r;
  }
  private taintRoot(s: Sym, k: Taint): boolean {
    return k === "renders" ? !!s.localRenders || (s.kind === "eq" && !!s.value && V.hasRenders(s.value)) : s.kind === "eq" && !s.viaField && (s.foreign === "value" || (typeof s.foreign === "object" && "fields" in s.foreign));
  }
  private taintedOf(s: Sym, k: Taint): Sym | undefined {
    if (this.taintRoot(s, k)) return s;
    const from: { e: Expr; env: Env }[] = [];
    if (s.val) from.push(s.val);
    if (s.rowOf) from.push(s.rowOf);
    if (s.srcs) from.push(...s.srcs);
    // a parameter of a named closure, fn or action: every argument its calls pass. Known once the module is walked, which
    // is when MO-11l asks; E-10 and E-5a ask while walking, and take a call given an instance as a read of it
    if (k === "renders") { const owner = s.paramOf ?? (s.ofFn ? this.fnOwner.get(s.ofFn) : undefined); if (owner?.callArgs) from.push(...owner.callArgs); }
    for (const x of from) { const g = this.gives(x.e, x.env, k); if (g) return g.root; }
    if (s.retFlows) for (const n of s.retFlows.names) { const t = s.retFlows.env.lookup(n); if (!t) continue; const r = this.tainted(t, k); if (r) return r; }
    return undefined;
  }
  // MO-11l. Record a maximal operation once. A bare prop, a computed key or
  // a use of the entire props object prevents a proof for that input.
  private operations = new Map<Consumer, Map<string, PropUse[]>>();
  private operation(r: Consumer, field: string, use: PropUse) {
    const fields = this.operations.get(r) ?? new Map();
    const uses = fields.get(field) ?? [];
    uses.push(use);
    fields.set(field, uses);
    this.operations.set(r, fields);
  }
  private prefixes = new WeakSet<Expr>();
  private commands = new WeakSet<Expr>();
  private recordOperation(e: Expr, env: Env) {
    if (this.prefixes.has(e)) return;
    const steps: string[] = [];
    let x = e;
    while (x.k === "member" || x.k === "index" || x.k === "call") {
      if (x.k === "call") {
        steps.push(x === e && this.commands.has(x) ? "!" : "()");
        x = x.f;
      } else {
        const key = x.k === "member" ? x.p : litKey(x.i);
        steps.push(key === undefined ? "*" : "." + key);
        x = x.o;
      }
      this.prefixes.add(x);
    }
    if (x.k !== "id" && x.k !== "pre") return;
    const s = env.lookup(x.name);
    if (s?.param && s.paramOf) {
      this.operation(s.paramOf, s.name, { steps: this.fnStack.length || steps.includes("*") || x.k === "pre" ? [] : steps.reverse() });
      return;
    }
    if (s?.kind === "eq" && s.val) {
      const source = this.propField(s.val.e, s.val.env);
      if (source) this.operation(source.comp, source.field, { steps: steps.includes("*") || x.k === "pre" ? [] : steps.reverse() });
      return;
    }
    if (s?.kind !== "props") return;
    const first = steps.pop();
    const prop = first?.startsWith(".") ? first.slice(1) : "*";
    this.operation(s.region, prop, { steps: steps.includes("*") || x.k === "pre" ? [] : steps.reverse() });
  }
  // Forwarding changes the prop name, never the operations. Visit each
  // component/prop pair once, even for mutually recursive components.
  private borrows(comp: Consumer): string[][] {
    const imported = (r: Consumer) => "kind" in r ? r.borrows : r.sig && (r.sig.borrows ?? []);
    const summary = imported(comp);
    if (summary) return summary;
    const out: string[][] = [];
    for (const field of this.operations.get(comp)?.keys() ?? []) {
      const queue: [Consumer, string][] = [[comp, field]];
      const seen = new Map<Consumer, Set<string>>();
      const paths = new Map<string, string[]>();
      let blocked = false;
      for (const [r, key] of queue) {
        const visited = seen.get(r) ?? new Set<string>();
        if (visited.has(key)) continue;
        visited.add(key);
        seen.set(r, visited);
        const fields = this.operations.get(r);
        const uses = imported(r)?.filter(p => p[0] === key).map(p => ({ steps: p.slice(1), target: undefined })) ?? fields?.get(key);
        if (!uses?.length || fields?.has("*")) { blocked = true; break; }
        for (const { steps, target } of uses) {
          if (target) queue.push(target);
          else if (steps?.[0]?.startsWith(".") || ("kind" in comp && steps?.[0] === "()")) paths.set(JSON.stringify(steps), [field, ...steps]);
          else blocked = true;
        }
        if (blocked) break;
      }
      if (!blocked) out.push(...paths.values());
    }
    return out;
  }
  // Replay the child's operations against the producer's declaration at
  // this particular application. An opaque consumer supplies no proof.
  private borrowFailure(e: Expr, env: Env, comp: Region, field: string): string | undefined {
    const ty = this.declTy(e, env);
    const uses = this.borrows(comp).filter(p => p[0] === field);
    if (!ty || !uses.length) return "the child may keep or render part of the value";
    for (const [, ...steps] of uses) {
      let t: string | undefined = ty;
      const path = field + steps.map(k => k === "!" ? "()" : k).join("");
      for (const step of steps) {
        t = tyStep(t, step === "()" || step === "!" ? "call" : { field: step.slice(1) });
        if (!t) return `the library declaration does not describe ${path}`;
      }
      if (!tyScalar(t)) return `${path} may carry components`;
      if (tyMembers(t, false).includes("void") && steps.at(-1) !== "!")
        return `call ${path} as a statement inside a handler or action`;
    }
  }
  /** MO-11l (ruled 2026-11-22): bare `renders` checks the components a call is given where its result is bound, so that
   *  result, and anything that may hold a part of it, stays in the region it is bound in. It leaves through a component's
   *  prop, a provision, an export, a source, a thrown value, or an argument of a call that may keep it: each is recorded
   *  here and decided once the module is walked (`rendersSinks`). */
  private sinks: { target?: [Region, string]; e?: Expr; names: string[]; env: Env; line: number; why: string }[] = [];
  private sink(e: Expr, env: Env, why: string, target?: [Region, string]) {
    if (target && target[1] !== "...") {
      const s = e.k === "id" ? env.lookup(e.name) : undefined;
      const source = s?.kind === "eq" && s.val ? this.propField(s.val.e, s.val.env) : this.propField(e, env);
      if (source) {
        this.operation(source.comp, source.field, { target });
        this.prefixes.add(e);
        if (e.k === "member") this.prefixes.add(e.o);
      }
    }
    this.sinks.push({ target, e, names: [], env, line: this.line, why });
  }
  private rendersSinks() {
    for (const sk of this.sinks.splice(0)) {
      let hit: { n: string; root: Sym } | undefined;
      if (sk.e) hit = this.gives(sk.e, sk.env, "renders");
      else for (const n of sk.names) { const t = sk.env.lookup(n); const root = t && this.tainted(t, "renders"); if (root) { hit = { n, root }; break; } }
      if (hit && sk.e && sk.target) {
        const reason = this.borrowFailure(sk.e, sk.env, ...sk.target);
        if (!reason) continue;
        this.line = sk.line;
        this.err("RENDERS_ESCAPES", "MO-11l", `${hit.root.name} is ${sk.why}, but ${reason}. Pass a declared scalar or a handler instead, or render the components where ${hit.root.name} is bound`);
        continue;
      }
      if (hit) { this.line = sk.line; this.rendersEscapeMsg(hit.n, hit.root.name, sk.why); }
    }
  }
  private rendersEscapeMsg(n: string, root: string, why: string) {
    const what = n === root ? `${n} holds components \`renders\` checked where ${n} is bound` : `${n} may hold a part of ${root}, whose components \`renders\` checked where ${root} is bound`;
    this.err("RENDERS_ESCAPES", "MO-11l", `${what}, and here it is ${why}: render it in the view where ${root} is bound — what leaves that view is a primitive made of it (\`str(…)\`, a template, arithmetic, a comparison, \`len(…)\`) — or declare the library \`renders(later)\` with a prop that \`renders\` it (MO-11o), or \`renders(root, …)\` if it mounts them under a root of its own (MO-11n)`);
  }
  /** MO-11l: whether a call may keep an argument, or hand it to what the checker cannot see. It does not when what is
   *  called is known to keep nothing: a builtin; a `pure` JS fn, or a method of a `pure` JS import (the declaration's word,
   *  CN-5); an `.rx` fn of another module that declares no state and cannot fail (a failure carries what it was thrown
   *  with to whichever boundary catches it); a method of the value itself. A fn, an action or a named closure of this
   *  module, and a closure written at the call, are seen into instead: their parameters are what they are given (recorded
   *  here), and their bodies are checked with that. Anything else may keep it, in either scope: an action or a server fn,
   *  an `io` JS fn, a method of another value, a function the checker cannot name (a prop, a parameter, a part of a
   *  record, what a call returns) — which is how a value would be handed up to whatever applied the component. */
  private callKeeps(f: Expr, args: Expr[], env: Env): boolean {
    if (f.k === "fn") return false;
    if (f.k === "id") {
      const sy = env.lookup(f.name); if (!sy) return false;
      const localFn = sy.kind === "fn" && !!sy.fnDecl;
      const localAction = sy.kind === "action" && !!sy.retFlows;
      const closure = (sy.kind === "eq" || sy.kind === "value") && sy.val?.e.k === "fn";
      if (localFn || localAction || closure) { (sy.callArgs ??= []).push(...args.map(a => ({ e: a, env }))); return false; }
      switch (sy.kind) {
        case "import": return !!sy.io;
        case "fn": return sy.foreign === undefined && (!!sy.instantiating || !!sy.canFail);
        case "errclass": return false;                                                     // an error is a value until it is thrown, which is where it leaves
        default: return true;
      }
    }
    if (f.k === "member" || f.k === "index") {
      // a method of the value itself keeps nothing only where the checker knows which method is called: one its
      // declaration names (`methods(…)`), on the value's own name (closed 2026-11-22). A record or an array that
      // mentions the value is not the value: `({ send: props.onSend, t: table }).send(table)`
      { const key = f.k === "member" ? f.p : litKey(f.i); const t = f.o.k === "id" ? env.lookup(f.o.name) : undefined; if (key !== undefined && t?.localRenders && t.methods?.includes(key)) return false; }
      let root: Expr = f.o; while (root.k === "member" || root.k === "index") root = root.o;
      const t = root.k === "id" ? env.lookup(root.name) : undefined;
      return !(t?.kind === "import" && !t.io);
    }
    return true;
  }
  /** A spread can only expand after the last fixed argument. */
  private spreadStart(f: Expr, args: Expr[], env: Env) {
    const first = args.findIndex(a => a.k === "spread");
    if (first < 0) return;
    const target = f.k === "id" ? env.lookup(f.name) : undefined;
    const params = target?.kind === "fn" ? target.params : undefined;
    return params?.at(-1)?.rest && first >= params.length - 1 ? params.length - 1 : -1;
  }
  /** What every call does for the values the checker confines (MO-10i, MO-10k, MO-11l), whether it is written in an
   *  expression or is the instantiation an equation binds. */
  private callMarks(f: Expr, args: Expr[], env: Env) {
    this.calleeIds.add(f);
    if (this.spreadStart(f, args, env) === -1)
      this.err("INVALID_ARGUMENT_SPREAD", "E-9", "spread arguments require a named function with a rest parameter. Pass each fixed argument explicitly before the spread");
    // MO-10i: the callbacks this call hands a library's draft — by the callee's own name, or a part read off a result
    // (`st[1](…)`). Each is a closure written here, so its parameter is known to be the draft
    const drafts = f.k === "id" ? env.lookup(f.name)?.drafts ?? [] : this.partDraftsOf(f, env) ?? [];
    for (const [i, ps] of drafts) {
      const a = args[i];
      if (a?.k === "fn") this.draftFns.set(a, ps);
      else if (a?.k === "id" && (() => { const u = env.lookup(a.name)?.updater; return !!u && JSON.stringify(u) === JSON.stringify(ps); })()) this.updaterOk.add(a);   // …or the name of a closure used for nothing else (`updaterPositions`): its parameter is known as well
      else if (a) this.err("DRAFT_ESCAPES", "MO-10i", `${show(f)}(…) hands this callback a library's draft: write the callback here, as a closure (\`(d) => { … }\`) — a function made elsewhere would be given the draft where the checker cannot see what it does with it`);
    }
    // MO-10i (closed 2026-11-22): a method called on a draft, or on what such a method answers, is one of plain data's, by
    // name. One that calls a function it is given takes it as a closure written here: the closure is called now, with
    // places of the draft, so its parameters are the draft's as a loop's variable is
    if ((f.k === "member" || f.k === "index") && this.draftChain(f.o, env)) {
      const m = f.k === "member" ? f.p : litKey(f.i);
      if (m !== undefined && DRAFT_CALLBACKS.has(m)) args.forEach((a, i) => {
        if (a.k === "fn") { if (!this.draftFns.has(a)) this.draftFns.set(a, a.params.map((_, j) => j)); }
        else if (i === 0) this.err("DRAFT_ESCAPES", "MO-10i", `${show(f)}(…) calls the function it is given with parts of a library's draft: write it here, as a closure (\`(x) => …\`), whose parameters are then places of the draft — a function made elsewhere would be handed them where the checker cannot see what it does with them`);
      });
      else if (m === undefined || !DRAFT_METHODS.has(m)) this.err("DRAFT_ESCAPES", "MO-10i", `${show(f)}(…) is called on a library's draft, and it is not a method of plain data the checker knows (an Array's, a Map's, a Set's, a string's): what it does with the draft, and with what it is given, cannot be seen — read the value first (\`let v = ${show(f.o)}\`, a copy) and call it on that`);
    }
    // MO-10k: a closure written among a call's arguments may be handed any of the others, or what it is called on; one
    // called where it is written, its arguments
    const recv = f.k === "member" || f.k === "index" ? [f.o] : [];
    args.forEach((a, i) => { if (a.k === "fn") this.fnSrcs.set(a, [...recv, ...args.filter((_, j) => j !== i)].map(x => ({ e: x, env }))); });
    if (f.k === "fn") this.fnSrcs.set(f, args.map(x => ({ e: x, env })));
    // Forward a direct prop or parameter to a named .rx helper. Its
    // operations may only be known after the rest of the module is checked.
    const helper = f.k === "id" ? env.lookup(f.name) : undefined;
    if (helper?.kind === "fn" && !helper.instantiating && helper.foreign === undefined) args.forEach((a, i) => {
      const param = parameter(helper.params, i);
      if (!param) return;
      const s = a.k === "id" ? env.lookup(a.name) : undefined;
      const source = s?.param && s.paramOf && !this.fnStack.length ? { comp: s.paramOf, field: s.name }
        : s?.kind === "eq" && s.val ? this.propField(s.val.e, s.val.env) : this.propField(a, env);
      if (!source) return;
      this.operation(source.comp, source.field, { target: [helper, param.name] });
      this.prefixes.add(a);
      if (a.k === "member") this.prefixes.add(a.o);
    });
    // MO-11l: a call may keep what it is given, or hand it to what renders it elsewhere
    if (this.callKeeps(f, args, env)) for (const a of args) this.sink(a, env, `passed to ${show(f)}(…)`);
  }
  /** MO-10i: the closures being walked (ids, innermost last) — a library's draft is its callback's alone */
  private fnStack: number[] = []; private fnSeq = 0;
  private updaters = new Set<Expr>();                                    // MO-10i: a draft path's updater (`d.n := v => v + 1`): applied where it is written, not a closure that runs later
  private draftCbs: number[] = [];                                       // MO-10i: the draft callbacks being walked, innermost last (their fnStack ids)
  private wholeOk = new Set<Expr>();                                     // MO-10f, MO-10i: expressions written where a result with held fields, or one with draft parts, may stand whole
  private calleeIds = new Set<Expr>();                                   // MO-10i: expressions written as what a call calls
  private fnSrcs = new Map<Expr, { e: Expr; env: Env }[]>();             // MO-10k: a closure literal's other arguments in the call it is given to
  private fnOwner = new Map<Expr, Sym>();                                // MO-10k: the name a closure literal is bound to
  private chFns = new Set<Expr>();                                       // E-5a: the closures chOf is reading through a call of them
  /** MO-10i (ruled 2026-11-22): a library's draft is a place, not a value. Its name stands only in the callback it is the
   *  parameter of: a closure made inside may run after the library has taken the draft back, so it may not name it —
   *  except a draft path's updater, which is applied where it is written. */
  private draftHere(s: Sym, name: string) {
    if (s.draftFn !== undefined && this.fnStack[this.fnStack.length - 1] !== s.draftFn) this.err("DRAFT_ESCAPES", "MO-10i", `${name} is a library's draft, its callback's only while that call runs: a closure made inside the callback may run after the library has taken it back — use ${name} in the callback itself (a loop is \`for (const x of xs) { … }\`), or read what the closure needs into a local first (a read of a draft is a copy)`);
  }
  /** MO-10f (closed 2026-11-22): the operations of a result with held fields are its declared fields. `e` reads a member
   *  of one, or of a record of held fields below it: what is read is a field the declaration names. Anything else — a
   *  method every object inherits (`valueOf`, `toJSON`), a field the declaration does not have — is not an operation of
   *  the result: what it answers may be the result itself. A key the checker cannot name reads some field, and is not
   *  called. */
  private heldMember(e: Expr, env: Env) {
    const fp = fieldPath(e); if (!fp) return;
    const t = env.lookup(fp.root); if (!t?.held?.length) return;
    const path = fp.path; const obj = path.slice(0, -1);
    const below = (key: string) => { const segs = key.split("."); return segs.length > obj.length && obj.every((b, i) => b === undefined || b === segs[i]); };
    if (!obj.every(x => x !== undefined) || !t.held.some(h => below(h[0]))) return;
    let ty: string | undefined = t.retTy;
    for (const seg of obj) ty = ty === undefined ? undefined : tyStep(ty, { field: seg! });
    const fields = ty === undefined ? undefined : tyFields(ty);
    const whole = e.k === "member" || e.k === "index" ? show(e.o) : fp.root;
    const k = path[path.length - 1];
    if (k !== undefined && fields && !fields.some(f => f[0] === k)) this.err("RESULT_AS_VALUE", "MO-10f", `${whole}.${k} is not a field ${whole}'s declaration names (${fields.map(f => f[0]).join(", ")}): ${whole} is a JS result whose fields hold or fail where each is read, so what is read from it is one of those fields — a method every object has (\`valueOf\`, \`toJSON\`, \`toString\`) may answer the result itself, and a field the declaration leaves out has no rows; declare the field in the \`.d.rx\``);
    else if (k === undefined && this.calleeIds.has(e)) this.err("RESULT_AS_VALUE", "MO-10f", `${show(e)} is called, and its key is not one the checker can name: ${whole} is a JS result whose fields hold or fail where each is read, and a method every object has (\`valueOf\`) may answer the result itself — call a field its declaration names, \`${whole}.refetch()\``);
  }
  /** MO-10f, MO-10i (ruled 2026-11-22): a JS result whose fields hold or fail, or whose parts take drafts, is read a part
   *  at a time: its name, and a path to a record of such fields, stand only where a part is read from them (the object of
   *  `.` or `[…]`), where an equation gives them another name, or where they are compared or tested. So every read of a
   *  held field is a path the checker sees, and every draft callback is written at its setter's call. */
  private wholeUse(e: Expr, env: Env) {
    if (this.wholeOk.has(e)) return;
    let root: string; let path: (string | undefined)[];
    if (e.k === "id") { root = e.name; path = []; } else { const fp = fieldPath(e); if (!fp) return; root = fp.root; path = fp.path; }
    const t = env.lookup(root); if (!t) return;
    if (t.kind === "eq" || t.kind === "source" || t.kind === "value") {
      const line = this.line;
      this.later.push(() => {
        const v = this.value(e, env);
        const field = v.owned && v.fields?.find(([, read]) => read.pending || read.fails?.length);
        if (!field) return;
        this.line = line;
        this.err("RESULT_AS_VALUE", "RG-6d", `${show(e)} has a field that can hold or fail: read ${show(e)}.${field[0]} under its boundary and pass the field instead`);
      });
    }
    const under = (key: string) => { const segs = key.split("."); return segs.length > path.length && path.every((b, i) => b === undefined || b === segs[i]); };
    const h = t.held?.find(h => under(h[0]));
    if (h) {
      const field = h[0].split(".")[path.length] ?? ""; const what = show(e);
      this.err("RESULT_AS_VALUE", "MO-10f", `${what} is a JS result whose fields hold or fail where each is read (${what}.${field}), so it is read a field at a time: it is not passed, stored, returned, spread or shown whole — read the field here (\`${what}.${field}\`) and pass that, which carries its rows; another name for it is an equation, \`q = ${what}\``);
    } else if (!path.length && t.kind !== "fn" && t.kind !== "import" && t.partDrafts && Object.keys(t.partDrafts).length) {
      const k = Object.keys(t.partDrafts)[0]; const part = /^\d+$/.test(k) ? `${root}[${k}]` : `${root}.${k}`;
      this.err("DRAFT_ESCAPES", "MO-10i", `${root} holds a function that hands its callback a library's draft (${part}): it is called where it is bound from, \`${part}((d) => { … })\`, and not passed or stored whole — a function that travels would be given a callback the checker cannot see; share the change as an action`);
    }
  }
  /** MO-10i: the draft callbacks of a function part read off a result, `st[1]` or `st.set`. */
  private partDraftsOf(f: Expr, env: Env): [number, number[]][] | undefined {
    if (f.k !== "member" && f.k !== "index") return undefined;
    const key = f.k === "member" ? f.p : litKey(f.i);
    if (f.o.k !== "id" || key === undefined) return undefined;
    const pd = env.lookup(f.o.name)?.partDrafts;
    return pd && Object.prototype.hasOwnProperty.call(pd, key) ? pd[key] : undefined;
  }
  /** MO-10i: such a part is called where it is read, or given a name by an equation; it is not a value that travels. */
  private partUse(e: Expr, env: Env) {
    if (this.partDraftsOf(e, env) && !this.calleeIds.has(e) && !this.wholeOk.has(e)) {
      const what = show(e);
      this.err("DRAFT_ESCAPES", "MO-10i", `${what} hands its callback a library's draft: it is called here, with the callback written in the call (\`${what}((d) => { … })\`), and not passed or stored — a function that travels would be given a callback the checker cannot see; share the change as an action`);
    }
  }
  /** MO-10i (2026-11-22): where a name is written as a call's whole argument, in this module: name → (callee's name,
   *  argument index); and the arguments so written that a draft-handing call took as its callback. */
  private argCalls = new Map<string, [string, number][]>();
  private updaterOk = new Set<Expr>();
  /** MO-10i (2026-11-22): a closure bound to `name` — an equation's or a local's — is a draft callback when the name is
   *  written, somewhere in the module, as the argument of a call that hands that position a draft (`setTodos(up)`): its
   *  body is then checked as that callback's, its parameters at those positions the draft's. Read from what is written
   *  (`argCalls`), before the body is walked; the walk holds the name to it — `callMarks` takes the name at such a
   *  position, and any other use of it is refused where it is written. */
  private updaterPositions(name: string, e: Expr, env: Env): number[] | undefined {
    if (e.k !== "fn" || !e.params.length) return undefined;
    let found: number[] | undefined;
    for (const [callee, i] of this.argCalls.get(name) ?? []) {
      const ps = env.lookup(callee)?.drafts?.find(([j]) => j === i)?.[1]; if (!ps) continue;
      if (!found) found = ps; else if (JSON.stringify(found) !== JSON.stringify(ps)) return undefined;   // two kinds of callback: neither is assumed
    }
    if (!found) return undefined;
    this.draftFns.set(e, found); this.callbackFns.add(e);
    return found;
  }
  /** W-1a: the functions of functional writes of a source (`x := xs => …`): their parameter is the slot's value. */
  private writeFns = new Set<Expr>();
  /** W-1a: what `e` reads its value from, when that is reactive state of `.rx` — a source, an equation, a prop, a
   *  provision, a row of one, the value a functional write is given, or a local that names a path of one. A JS instance
   *  (a declared result) is the library's; what a call answers, a literal, and a local bound to either are the program's
   *  own to change. */
  /** MO-10i: `e` reads a JS result one of whose function parts hands out drafts — a store, read beside its setter
   *  (`[board, setBoard] = createStore(…)`, then `board.columns`): what a change in place would change outside it. */
  private storeOfDrafts(e: Expr, env: Env): string | undefined {
    let r = e; while (r.k === "member" || r.k === "index") r = r.o;
    if (r.k !== "id") return undefined;
    const s = env.lookup(r.name); if (!s || s.kind === "fn" || s.kind === "import") return undefined;
    if (s.partDrafts && Object.keys(s.partDrafts).length) return `the store ${r.name}`;
    const x = s.expr;
    if (x && (x.k === "member" || x.k === "index") && x.o.k === "id") { const o = (s.env ?? env).lookup(x.o.name); if (o && o.kind !== "fn" && o.kind !== "import" && o.partDrafts && Object.keys(o.partDrafts).length) return `the store ${r.name}`; }
    return undefined;
  }
  private reactivePlace(e: Expr, env: Env, depth = 0): string | undefined {
    if (depth > 32) return undefined;
    if (e.k === "member" || e.k === "index") return this.reactivePlace(e.o, env, depth + 1);
    if (e.k === "use") return `the provision ${e.name}`;
    if (e.k !== "id") return undefined;
    const sy = env.lookup(e.name); if (!sy || sy.foreign !== undefined || sy.retTy !== undefined || sy.jsDraft) return undefined;
    if (sy.kind === "source") return `the source ${e.name}`;
    if (sy.kind === "props") return `a prop of ${e.name}`;
    if (sy.kind !== "eq" && sy.kind !== "value") return undefined;
    if (sy.rowOf) { const w = this.reactivePlace(sy.rowOf.e, sy.rowOf.env, depth + 1); return w === undefined ? undefined : `a row of ${w.replace(/^(a row of )+/, "")}`; }
    if (sy.ofFn && this.writeFns.has(sy.ofFn)) return `the value the write is given (${e.name})`;
    const v = sy.val; if (!v) return undefined;
    if (v.e.k === "fn") return undefined;
    if (sy.kind === "value") return v.e.k === "id" || v.e.k === "member" || v.e.k === "index" || v.e.k === "use" ? this.reactivePlace(v.e, v.env, depth + 1) : undefined;   // a local that names a path of reactive state is that state
    return `the equation ${e.name}`;
  }
  // A reactive call through a component input requires a pure value at every application.
  // Resolve after the walk so declaration order and forwarding through wrappers do not matter.
  private bindings = new Set<Expr>();
  private returnedCalls = new Set<Expr>();
  private nativeBodies = new Map<Expr, Sym>();
  // Only the entire result of a returned arrow can instantiate a native
  // helper. Ordinary callbacks retain E-9, including callbacks to map.
  private returnedArrows(e: Expr) {
    if (e.k === "fn" && !e.stmts && e.body.k === "call" && !e.body.opt) this.returnedCalls.add(e.body);
    if (e.k === "rec") for (const f of e.fields) if ("v" in f) this.returnedArrows(f.v);
    if (e.k === "if") { this.returnedArrows(e.t); this.returnedArrows(e.f); }
  }
  private arrowEnvs = new WeakMap<Expr, Env>();
  private seeds: [Sym, Expr, Env][] = [];
  private valueFns: Sym[] = [];
  private calls = new Map<Region, string[][]>();
  private needed: { site: Region; path: string[]; line: number }[] = [];
  private checkCallee(e: Extract<Expr, { k: "call" }>, env: Env, imperative: boolean, inFn: boolean) {
    const f = e.f;
    const callee = this.value(f, env);
    const { effects, answer } = this.invocation(e, env, this.awaitedCalls.has(e) ? "await" : "sync");
    const maker = f.k === "id" && env.lookup(f.name);
    if (answer.setup && maker && maker.kind === "fn" && !maker.instantiating) this.snapshotArgs(e, maker, env);
    if (callee.setup) {
      if (callee.setup === "mixed") {
        this.err("INSTANTIATION_NOT_BOUND", "E-9", `${show(f)}(…) selects incompatible factory results. Bind each factory in its own branch`);
      } else if (imperative || !this.bindings.has(e) || callee.instantiates) {
        this.err("INSTANTIATION_NOT_BOUND", "E-9", `${show(f)}(…) is a setup factory: bind its call directly in an equation (RG-6)`);
      } else {
        this.opts.setups?.set(e, callee.setup);
        if (callee.setup === "native") this.fnSites.push({
          region: env.region, needs: () => this.value(f, env).needs, display: show(f), line: this.line,
        });
        this.snapshotArgs(e, { name: show(f), params: [{ name: "args", rest: true, ref: false }] }, env);
      }
    }
    if (effects.instantiates && !callee.instantiates && !callee.setup)
      this.err("INSTANTIATION_NOT_BOUND", "E-9", "a callback declares state: bind the original function directly (RG-6)");
    if (effects.promise && (!callee.result?.promise || callee.result.runs))
      this.err("ASYNC_CALLBACK", "R-io-5", "this callback returns a promise: await the call that returns it, or pass a synchronous callback");
    if (!(f.k === "id" && env.lookup(f.name)?.kind === "fn") && callee.instantiates)
      this.err("INSTANTIATION_NOT_BOUND", "E-9", `${show(f)}(…) declares state: bind the original function directly (RG-6)`);
    const effect = !imperative ? this.recordEffect(effects) : undefined;
    const indirect = effect && !(effect === "io" && f.k === "id" && env.lookup(f.name)?.io && env.lookup(f.name)?.kind !== "eq");
    if (indirect && !callee.effect) {
      const kind = effect === "action" ? "an action" : "an io function";
      this.err(inFn ? "IO_IN_FN" : effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE",
        inFn ? "R-io-2" : "IO-2", show(f) + "(…) invokes " + kind + " through a callback. Pass a pure callback or move this call into a handler or action.");
    } else if (indirect) {
      if (inFn) this.err("IO_IN_FN", "R-io-2", `${show(f)}(…) is io; a fn is pure by definition`);
      else this.err(effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${show(f)}(…) is io and is called in reactive scope (R-io-3)${f.k === "id" ? env.lookup(f.name)?.origin ?? "" : ""}`);
    } else if (!imperative && this.voidMethod(f, env)) {
      if (inFn) this.err("IO_IN_FN", "R-io-2", `${show(f)}(…) is io (its declaration says it answers nothing: it is called for what it does); a fn is pure by definition`);
      else this.err("IO_IN_REACTIVE", "IO-2", `${show(f)}(…) is io and is called in reactive scope (R-io-3): its declaration says it answers nothing (\`() => void\`), so it is called for what it does — from a handler or an action`);
    }
  }
  private callEffect(f: Expr, env: Env, pick: string[] = []) {
    const target = V.project(this.value(f, env), pick);
    if (target.setup) this.err("INSTANTIATION_NOT_BOUND", "E-9", "a component calls this input reactively. Bind the setup factory before passing the result");
    return this.recordEffect(V.invoke(target, [], "sync").effects);
  }
  private recordEffect(v: V.Value) {
    for (const [site, path] of v.inputs ?? []) if (path[0] || path.length > 1) this.needed.push({ site, path, line: this.line });
    return v.effect;
  }
  // A setup helper is owned where it is bound. Propagate requirements
  // through local call edges before checking the component application tree.
  private contextCaller(site: Region, key: string) {
    for (let r: Region | null = site; r; r = r.parent) {
      if (r.isComponentRoot || r.provides.has(key)) break;
      const fn = this.fnRegions.get(r);
      if (fn) return fn;
    }
  }
  private contextInput(site: Region, context: string, depth: number): V.Value {
    return this.contextCaller(site, context)
      ? { args: [[depth, { context }, []]] }
      : { inputs: [[site, [context]]] };
  }
  private resolveFnContexts() {
    const requireAt = (fn: Sym, key: string) => {
      const needs = fn.needs ??= [];
      if (needs.includes(key)) return false;
      needs.push(key);
      return true;
    };
    this.uses = this.uses.filter(u => {
      const fn = this.contextCaller(u.region, u.name);
      if (fn) requireAt(fn, u.name);
      return !fn;
    });
    let changed = true;
    while (changed) {
      changed = false;
      for (const { region, needs } of this.fnSites) for (const key of needs() ?? []) {
        const caller = this.contextCaller(region, key);
        if (caller && requireAt(caller, key)) changed = true;
      }
    }
    for (const { region, needs, display, line } of this.fnSites) for (const name of needs() ?? []) {
      if (!this.contextCaller(region, name)) this.uses.push({ region, name, line, display: `${display}()` });
    }
  }
  private resolveCalls() {
    for (const a of this.apps) for (const path of a.comp.sig?.calls ?? []) this.needed.push({ site: a.comp, path, line: a.line });
    const visited = new Set<string>();
    for (const { site, path: raw, line } of this.needed) {
      // Recursive components can forward ever deeper subtrees. Widen to any action
      // below this input rather than growing an infinite list of requirements.
      const wide = raw.length > 32 || (this.calls.get(site)?.length ?? 0) >= 128;
      const path = wide ? [...raw.slice(0, raw[0] ? 1 : 2), "**"] : raw;
      const id = JSON.stringify([site.id, path]);
      if (visited.has(id)) continue;
      visited.add(id);
      const [key, ...pick] = path;
      const check = (v: Expr, env: Env, p: string[], at: number, what: string) => {
        this.line = at;
        const effect = this.callEffect(v, env, p);
        if (effect) this.err(effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${what} is called in reactive scope but was given ${effect === "action" ? "an action" : "an io function"} — call it inside a handler instead`);
      };
      if (key) {
        let provider: Region | undefined;
        for (let r: Region | null = site; r; r = r.parent) {
          if (r.provides.has(key)) { provider = r; break; }
          const child = r.kids?.comp;
          const gives = child?.sig?.props.children?.p;
          if (child && (child.provides.has(key) || (gives instanceof Set && gives.has(key)))) { provider = child; break; }
          if (r.isComponentRoot) break;
        }
        if (provider) {
          const what = [key.split("#").pop(), ...pick].join(".");
          if (provider.sig?.providedActions?.some(p => matchesActionPath(p, path))) {
            this.line = line;
            this.err("ACTION_CALLED_IN_OWNED_SCOPE", "IO-2", `${what} is called in reactive scope but was given an action — call it inside a handler instead`);
          }
          if (provider.sig?.providedIo?.some(p => matchesActionPath(p, path))) {
            this.line = line;
            this.err("IO_IN_REACTIVE", "IO-2", `${what} is called in reactive scope but was given an io function — call it inside a handler instead`);
          }
          for (const p of this.provisions) if (p.key === key && p.env.region === provider) check(p.e, p.env, pick, line, what);
          continue;
        }
      }
      const comp = site.component;
      if (key && (!comp || !this.apps.some(a => a.comp === comp))) {
        const what = [key.split("#").pop(), ...pick].join(".");
        for (const p of this.provisions) if (p.dflt && p.key === key) check(p.e, p.env, pick, line, what);
        for (const s of this.rootEnv!.vars.values()) if (s.ctx?.key === key) {
          const effect = V.project(s.value ?? {}, pick).effect;
          if (!effect) continue;
          this.line = line;
          this.err(effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${what} is called in reactive scope but its default is ${effect === "action" ? "an action" : "an io function"} — call it inside a handler instead`);
        }
      }
      if (!comp) continue;
      const paths = this.calls.get(comp) ?? [];
      if (paths.some(p => p.length === path.length && p.every((k, i) => k === path[i]))) continue;
      this.calls.set(comp, paths);
      paths.push(path);
      for (const a of this.apps) if (a.comp === comp) {
        if (key) this.needed.push({ site: a.site, path, line: a.line });
        else for (const arg of a.passed) if (arg.field === "*" || pick[0] === "*" || arg.field === pick[0]) {
          check(arg.e, arg.env, arg.field === "*" ? pick : pick.slice(1), a.line, `<${a.tag}> props.${pick.join(".")}`);
        }
      }
    }
  }
  // Record only calls made while evaluating this body. A nested closure
  // starts a new summary, even when its body mentions an outer parameter.
  private summary(body: Expr, env: Env, busy: Inference, arrows: Expr[], decl?: Sym["fnDecl"]): V.Value {
    const go = (e: Expr) => this.value(e, env, busy, arrows);
    let result = go(body);
    const walk = (x: Expr, mode: V.Mode) => {
      if (x.k === "fn" || x.k === "serverfn") return;
      if (x.k === "call") {
        const { runs } = this.invocation(x, env, mode, go, arrows.length).effects;
        if (runs) result = V.join(result, { runs });
      }
      if (x.k === "if") { walk(x.c, "sync"); walk(x.t, mode); walk(x.f, mode); return; }
      if (x.k === "catch" && x.e.k === "await") {
        const c = this.catches(x.classes, env);
        walk(x.e.e, { catch: c === "all" ? [] : [...c] });
        if (x.e.init) walk(x.e.init, mode);
        walk(x.alt, mode);
        return;
      }
      if (x.k === "await") { walk(x.e, "await"); if (x.init) walk(x.init, mode); return; }
      for (const v of Object.values(x as object)) {
        if (Array.isArray(v)) {
          for (const y of v) if (y && typeof y === "object" && (y.k || y.v || y.spread)) walk(y.k ? y : y.v ?? y.spread, "sync");
        } else if (v && typeof v === "object" && "k" in v) walk(v as Expr, "sync");
      }
    };
    for (const d of decl?.decls ?? []) {
      if (d.k === "eq") walk(d.e, "sync");
      if (d.k === "source") walk(d.init, "sync");
    }
    walk(body, "return");
    return result;
  }
  private arrayValue(items: Expr[], go: (e: Expr) => V.Value): V.Value {
    // A direct forward preserves the exact paths, even through another helper.
    if (items.length === 1 && items[0].k === "spread") return go(items[0].e);
    let spread = false;
    return items.reduce<V.Value>((v, x, i) => {
      if (x.k === "spread") spread = true;
      const child = x.k === "spread" ? V.select(go(x.e), "*") : go(x);
      return V.join(v, V.field(spread ? "*" : String(i), child));
    }, {});
  }
  private invocation(e: Extract<Expr, { k: "call" }>, env: Env, mode: V.Mode, go = (x: Expr) => this.value(x, env), depth = 0) {
    const f = e.f;
    const callee = go(f);
    const method = f.k === "member" ? f.p : f.k === "index" ? litKey(f.i) : undefined;
    const prelude = f.k === "id" && !env.lookup(f.name) && ["map", "filter", "every"].includes(f.name);
    const collection = method && !callee.result && !callee.effect && DRAFT_CALLBACKS.has(method);
    const start = this.spreadStart(f, e.args, env);
    const packed = start !== undefined && start >= 0;
    const args = prelude || collection || callee.args || callee.answers || callee.result
      ? (packed ? e.args.slice(0, start) : e.args).map(go) : [];
    const tail = packed ? this.arrayValue(e.args.slice(start), go) : undefined;
    const call = V.invoke(callee, args, mode, key => this.nativeBodies.has(e)
      ? { args: [[0, { context: key }, []]] }
      : this.contextInput(env.region, key, depth), tail);
    if (prelude || (collection && (f.k === "member" || f.k === "index"))) {
      const c = f.k === "id" ? V.collection(f.name, args[0] ?? {}, args[1] ?? {}) : V.collection(method!, go(f.o), args[0] ?? {}, args[1]);
      call.answer = V.join(call.answer, c.answer);
      call.effects = V.join(call.effects, c.effects);
    }
    return call;
  }
  /** Infer the value independently of how its caller selects or stores it. */
  private value(e: Expr, env: Env, busy = new Inference(), arrows: Expr[] = []): V.Value {
    const hit = busy.cache.get(e);
    if (hit?.depth === arrows.length) return hit.value;
    const value = this.inferValue(e, env, busy, arrows);
    busy.cache.set(e, { depth: arrows.length, value });
    return value;
  }
  private inferValue(e: Expr, env: Env, busy: Inference, arrows: Expr[]): V.Value {
    const go = (v: Expr) => this.value(v, env, busy, arrows);
    switch (e.k) {
      case "id": {
        const s = env.lookup(e.name);
        if (!s || busy.has(s)) return {};
        if (s.kind === "action") return { effect: "action", ...(s.region.depth > 0 && { owned: true }) };
        if (s.kind === "props") return { inputs: [[s.region, [""]]] };
        if (s.ofFn?.k === "fn") {
          const d = arrows.indexOf(s.ofFn);
          if (d >= 0) return { args: [[d, s.ofFn.params.indexOf(e.name), []]] };
        }
        if (s.paramOf) {
          const i = s.paramOf.params?.findIndex(p => p.name === e.name) ?? -1;
          if (i >= 0) return { args: [[arrows.length, s.paramOf.params![i].rest ? { rest: i } : i, []]] };
        }
        busy.add(s);
        let v: V.Value = s.value ?? {};
        if (s.val && (s.kind === "eq" || s.kind === "value")) v = this.value(s.val.e, s.val.env, busy, arrows);
        if (s.kind === "fn" || s.kind === "import" || s.kind === "server") {
          let result = s.fnTail && s.fnEnv ? V.join(v, this.summary(s.fnTail, s.fnEnv, busy, [], s.fnDecl)) : v;
          for (const [path, pending, fails] of s.held ?? []) result = V.join(result, V.at(path.split("."), {
            ...(pending && { pending: true }), ...(fails.length && { fails }),
          }));
          if (s.kind === "server" || s.side === "client" || s.returnsPromise)
            result = V.join(result, { promise: s.rejects?.size ? [...s.rejects] : ["Error"] });
          if (s.callRead) result = V.join(result, s.callRead);
          if (s.carrier || s.renders) result = V.join(result, { renders: true });
          v = {
            ...(s.io && { effect: "io" }),
            ...(s.rejects?.size && { rejects: [...s.rejects] }),
            ...(s.instantiating && { instantiates: true }),
            ...(!V.empty(result) && { result }),
          };
        } else if (s.io && !v.effect) v = V.join(v, { effect: "io" });
        busy.delete(s);
        return v;
      }
      case "use": {
        const key = env.lookup(e.name)?.ctx?.key;
        return key ? this.contextInput(env.region, key, arrows.length) : {};
      }
      case "fn": {
        const names = new Set<string>(); freeNames(e, new Set(), names);
        const owned = [...names].some(n => {
          const s = env.lookup(n.replace(/^pre:/, ""));
          return s && reactiveKinds.has(s.kind) && (s.region.depth > 0 || s.param);
        });
        const inner = this.arrowEnvs.get(e);
        const result = !e.stmts && inner ? this.summary(e.body, inner, busy, [e, ...arrows]) : {};
        const target = this.nativeBodies.get(e.body);
        return { ...(target && { setup: "native" as const, ...(target.needs?.length && { needs: target.needs }) }), ...(e.stmts && { effect: "action" }), ...(owned && { owned: true }), ...(!V.empty(result) && { result }) };
      }
      case "member": return V.select(go(e.o), e.p);
      case "index": return V.select(go(e.o), litKey(e.i) ?? "*");
      case "call": return this.invocation(e, env, "return", go, arrows.length).answer;
      case "await": return V.awaited(go(e.e));
      case "rec": return e.fields.reduce<V.Value>((v, f) => V.join(v, "spread" in f ? go(f.spread) : V.field(f.key, go(f.v))), {});
      case "arr": return this.arrayValue(e.items, go);
      case "catch": case "if": case "bin": {
        if (e.k === "bin" && !["&&", "||", "??"].includes(e.op)) return {};
        const [a, b] = e.k === "if" ? [e.t, e.f] : e.k === "catch" ? [e.e, e.alt] : [e.l, e.r];
        const t = go(a), f = go(b);
        if (t.setup !== f.setup && !(a.k === "lit" && a.v == null) && !(b.k === "lit" && b.v == null))
          return { ...V.join(t, f), setup: "mixed" };
        return V.join(t, f);
      }
      case "peek": case "latest": return go(e.e);
      case "omit": {
        const { fields, ...v } = go(e.e);
        for (const [k, f] of fields ?? []) if (!e.keys.includes(k)) Object.assign(v, V.join(v, V.field(k, f)));
        return v;
      }
      default: return {};
    }
  }
  /** MO-10b: a method of a declared JS result whose declared type answers nothing, `() => void`. */
  private voidMethod(f: Expr, env: Env): boolean {
    if (f.k !== "member" && f.k !== "index") return false;
    const t = this.declTy(f, env); const r = t === undefined ? undefined : tyStep(t, "call");
    return r !== undefined && tyClean(r) === "void";
  }
  private deferHandler(e: Expr, env: Env, attr: string) {
    const line = this.line;
    this.later.push(() => { this.line = line; this.handlerCalled(e, env, attr); });
  }
  /** SC-4 (2026-11-22): a handler is a function, called when its event happens. An attribute that takes one, given a call
   *  of something that is io — an action, an io import, a setter, a method declared to answer nothing — would make that
   *  call while the view computes, and hand the handler its result: `onClick={save()}` for `onClick={() => { save() }}`.
   *  The arms of a condition are read the same way. */
  private handlerCalled(e: Expr, env: Env, attr: string) {
    if (this.value(e, env).setup) {
      this.err("INSTANTIATION_NOT_BOUND", "E-9", `${attr} takes a handler. Bind the setup factory in an equation and pass a handler from its result`);
      return;
    }
    if (e.k === "call") {
      let code: string | undefined;
      const effect = this.callEffect(e.f, env);
      if (effect) code = effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE";
      else if (e.f.k === "id") { const s = env.lookup(e.f.name); code = s?.io ? "IO_IN_REACTIVE" : !s && e.f.name === "log" ? "IO_IN_REACTIVE" : undefined; }
      else if (this.voidMethod(e.f, env)) code = "IO_IN_REACTIVE";
      if (code) this.err(code, "SC-4", `${attr}={${show(e)}} calls ${show(e.f)}(…) while the view computes, and gives the handler what it answers: a handler is a function, called when its event happens — \`${attr}={() => { ${show(e)} }}\``);
    } else if (e.k === "if") { this.handlerCalled(e.t, env, attr); this.handlerCalled(e.f, env, attr); }
    else if (e.k === "bin" && (e.op === "&&" || e.op === "||" || e.op === "??")) { if (e.op !== "&&") this.handlerCalled(e.l, env, attr); this.handlerCalled(e.r, env, attr); }
  }
  /** MO-10i: a read through a draft: its name, a path below it, or what a method called on one answers. */
  private draftChain(e: Expr, env: Env): boolean {
    if (e.k === "id") return !!env.lookup(e.name)?.jsDraft;
    if (e.k === "member" || e.k === "index") return this.draftChain(e.o, env);
    if (e.k === "call") return (e.f.k === "member" || e.f.k === "index") && this.draftChain(e.f.o, env);
    return false;
  }
  /** MO-10i: the draft a place belongs to: the draft's name, or a path below it. */
  private draftPlace(e: Expr, env: Env): Sym | undefined {
    if (e.k === "id") { const t = env.lookup(e.name); return t?.jsDraft ? t : undefined; }
    if (e.k === "member" || e.k === "index") return this.draftPlace(e.o, env);
    return undefined;
  }
  /** `field`: the member read of an identifier (`props.title`), for the model (CP-6). */
  private expr(e: Expr, env: Env, ctx: Ctx, field?: string): void {
    this.recordOperation(e, env);
    if (e.k === "fn") {
      if (this.updaters.has(e)) { this.exprK(e, env, ctx, field); return; }                // a draft path's updater is applied where it is written: part of the callback, not a closure of its own
      const id = ++this.fnSeq; this.fnStack.push(id); const draftCb = this.draftFns.has(e); if (draftCb) this.draftCbs.push(id);
      try { this.exprK(e, env, ctx, field); } finally { if (draftCb) this.draftCbs.pop(); this.fnStack.pop(); }
      return;
    }
    this.exprK(e, env, ctx, field);
  }
  private exprK(e: Expr, env: Env, ctx: Ctx, field?: string): void {
    const go = (x: Expr) => this.expr(x, env, ctx);
    switch (e.k) {
      case "lit": return;
      case "id": { { const c = env.lookup(e.name); if (c?.kind === "comp" && c.compRegion?.key) this.escapes.add(c.compRegion.key); }   /* E-5a: a component as a value is applied by JS */ if (this.valueIds.has(e)) return; const s = this.resolve(e.name, env, ctx); if (s) this.draftHere(s, e.name); if (s?.updater && !this.updaterOk.has(e)) this.err("DRAFT_ESCAPES", "MO-10i", `${e.name} is a draft callback (it is given to a function that hands its parameter a library's draft, and writes it): it is used only there, \`setStore(${e.name})\` — called by hand, passed elsewhere or stored, it would be given something that is no draft, or keep one`);   /* MO-10i: a named draft callback is given to what hands it a draft, and used for nothing else */ if (s?.drafts?.length && !this.calleeIds.has(e)) this.err("DRAFT_ESCAPES", "MO-10i", `${e.name} hands its callback a library's draft: it is called by this name, with the callback written in the call (\`${e.name}((d) => { … })\`), and not passed, stored or given another name — a function that travels would be given a callback the checker cannot see; share the change as an action`);   /* MO-10i: such a function is called by its own name, where the callback is written */ if (s) this.wholeUse(e, env); if (s) this.model.read(s, ctx.scope === "imperative", false, field); if (s?.kind === "comp" && !(field !== undefined && s.factory && !s.factory.here)) this.err("COMPONENT_AS_VALUE", "RG-4a", `component ${e.name} used as a value: apply it in a view, or pass it where JS takes a \`Component\`: a JS component's prop, or a JS factory's arguments (MO-11c, MO-11f)`);   /* MO-11m: a made component's properties (`Router.paths`) are values */ if (s?.kind === "context") this.err("CONTEXT_AS_VALUE", "RG-7", `context ${e.name} used as a value: read the nearest provision with \`use ${e.name}\``); return; }
      case "pre": { const s = this.resolve(e.name, env, ctx); if (s) this.model.read(s, ctx.scope === "imperative", true); if (s && !reactiveKinds.has(s.kind)) this.err("PRE_OF_NON_REACTIVE", "C-2", `pre of ${e.name}, which is not reactive`); if (e.init) go(e.init); return; }
      case "use": { if (ctx.server) this.err("SERVER_CAPTURE", "SF-3", `a server function's body reads \`use ${e.name}\`: a provision is the client's — pass it as an argument`); const c = this.ctxOf(e.name, env); if (c) this.model.read(c, ctx.scope === "imperative"); if (c && !c.ctx!.dflt) this.uses.push({ region: env.region, name: c.ctx!.key, line: this.line, display: e.name }); return; }
      case "peek": this.model.snap++; go(e.e); this.model.snap--; return;                  // E-5: a snapshot
      case "latest": case "pending": { const save = this.model.probe; this.model.probe = e.k; go(e.e); this.model.probe = save; return; }   // R-9, R-12: probes
      case "un": this.wholeOk.add(e.e); go(e.e); return;                                  // `!q`, `typeof q`: no field of it is read
      case "spread": go(e.e); return;
      case "omit": {                                                                       // MO-10f: the rest of a result is a value: every field that holds or fails is named beside it
        const x = e.e; const t = x.k === "id" ? env.lookup(x.name) : undefined;
        if (t && (t.held ?? []).every(h => e.keys.some(k => h[0] === k || h[0].startsWith(`${k}.`)))) this.wholeOk.add(x);
        go(x); return;
      }
      case "await":
        if (ctx.scope === "imperative" && !this.stmtAwaits.has(e)) this.err("AWAIT_IN_EXPRESSION", "AC-1", `\`${show(e)}\` inside an expression of imperative scope: a run suspends only at a statement — bind it first, \`let v = ${show(e)}\` (a \`catch (e) => alt\` may follow it)`);
        // MO-10i: the draft is the callback's only while the library's call of it runs
        if (this.draftCbs.length && this.draftCbs[this.draftCbs.length - 1] === this.fnStack[this.fnStack.length - 1]) this.err("DRAFT_ESCAPES", "MO-10i", "an `await` in a callback that is handed a library's draft: the callback ends when the library's call of it does, and what runs after the `await` would write a draft the library has taken back — await first, then call the setter with what was answered");
        this.awaitedCalls.add(e.e); go(e.e); if (e.init) go(e.init); return;
      case "serverfn": {                                                                   // SF-1d: as \`server fn\`, wherever it is written
        const inner = new Env(env, env.region);
        for (const p of e.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: this.line });
        this.comp("server", env, {}, () => this.stmts(e.body, inner, { scope: "imperative", server: true }));
        const sym = this.serverExprs.get(e); let cache: Set<string> | null = null;
        if (sym) sym.serverRejects = () => cache ??= new Set([...this.stmtsFails(e.body, inner, new Map()).cls, "Error"]);
        return;
      }
      case "throw": this.sink(e.e, env, "thrown, to whichever boundary catches it"); go(e.e); return;
      case "catch": {
        if (e.e.k !== "await") this.err("CATCH_NOT_ON_AWAIT", "R-f-4", `\`${show(e.e)} catch …\`: a catch follows an \`await\` — its rejection becomes an answer. A failure read from a value belongs to its own section: show it under \`errored fallback(e) { … } { … }\` where it is read`);
        go(e.e); if (e.classes) for (const n of e.classes) this.errClass(n, env);
        const inner = new Env(env, env.region); if (e.name) inner.vars.set(e.name, { kind: "value", name: e.name, region: env.region, line: this.line });
        this.expr(e.alt, inner, ctx); return;
      }
      case "bin":                                                                         // MO-10f: comparing a result, or testing it, reads no field of it
        if (e.op === "==" || e.op === "!=" || e.op === "===" || e.op === "!==") { this.wholeOk.add(e.l); this.wholeOk.add(e.r); } else if (e.op === "&&") this.wholeOk.add(e.l);
        go(e.l); go(e.r); return;
      case "if": this.wholeOk.add(e.c); go(e.c); go(e.t); go(e.f); return;
      case "tpl": for (const p of e.parts) if (typeof p !== "string") go(p); return;
      case "member": this.wholeOk.add(e.o); this.heldMember(e, env); this.wholeUse(e, env); this.partUse(e, env); if (e.o.k === "id") this.expr(e.o, env, ctx, e.p); else go(e.o); return;
      case "index": this.wholeOk.add(e.o); this.heldMember(e, env); this.wholeUse(e, env); this.partUse(e, env); go(e.o); go(e.i); return;
      case "arr": e.items.forEach(go); return;
      case "rec": for (const f of e.fields) go("spread" in f ? f.spread : f.v); return;
      case "call": {
        this.callMarks(e.f, e.args, env);
        // W-1a (2026-11-22): the value of a source, an equation or a prop is changed by a write, never in place:
        // `rows.push(x)` changes the array every reader holds and tells none of them
        if (e.f.k === "member" && ARRAY_MUTATORS.has(e.f.p) && !this.draftChain(e.f.o, env)) {
          const what = this.reactivePlace(e.f.o, env);
          if (what !== undefined) {
            const o = show(e.f.o);
            const fix = e.f.p === "sort" ? `\`${o}.toSorted(…)\` gives a sorted copy` : e.f.p === "reverse" ? `\`${o}.toReversed()\` gives a reversed copy` : e.f.p === "splice" ? `\`${o}.toSpliced(…)\` gives a changed copy` : "write the new value, `xs := v => [...v, x]`, in the block that declares the source (or through an action it exports)";
            this.err("MUTATION_IN_PLACE", "W-1a", `${show(e.f)}(…) changes ${what} in place: the value of a source, an equation or a prop is changed by a write (\`:=\`), which tells its readers — a change in place tells none, and changes what every other reader of it holds; ${fix}`);
          }
        }
        // MO-10i (2026-11-22): a JS fn whose declaration says it changes a parameter in place (`draft list`) is given a
        // draft as it is; anything else it would change behind its writes — the value of a source, an equation or a
        // prop, a store outside its setter — is refused, as a mutating method called on it is
        if (e.f.k === "id") for (const i of env.lookup(e.f.name)?.draftArgs ?? []) {
          const a = e.args[i]; if (!a || this.draftChain(a, env)) continue;
          const what = this.reactivePlace(a, env) ?? this.storeOfDrafts(a, env);
          if (what !== undefined) this.err("MUTATION_IN_PLACE", "W-1a", `${e.f.name}(…) changes ${what} in place (its declaration marks that parameter \`draft\`): a store is changed inside its setter, on the draft the library hands it — \`set((d) => { ${e.f.name}(d.…) })\` — and the value of a source, an equation or a prop by a write (\`:=\`), which tells its readers; a change in place tells none`);
        }
        // MO-10b (2026-11-22): a function part of a declared result that answers nothing (`nextPage: () => void`) is called
        // for what it does: it is io, called from imperative scope
        const line = this.line;
        this.later.push(() => { this.line = line; this.checkCallee(e, env, ctx.scope === "imperative", !!ctx.inFn); });
        if (e.f.k === "id" && e.f.name === "until" && !env.lookup("until")) {                  // AC-6: `until(() => p)`, a function of the language (Solid's until)
          if (ctx.scope === "reactive") this.err("IO_IN_REACTIVE", "AC-6", "until(…) waits for the world to confirm a condition: it is called from imperative scope (an action or a handler), and awaited");
          const p = e.args[0];
          if (e.args.length !== 1 || !p || p.k !== "fn" || p.params.length) { this.err("UNTIL_PREDICATE", "AC-6", "until takes a predicate, `until(() => e)`: a value would be read once and never change"); e.args.forEach(go); return; }
          this.expr(p, env, { scope: "reactive", server: ctx.server });                         // the predicate is reactive scope: it reads, tracked; it does not write
          return;
        }
        if (e.f.k === "id" && (e.f.name === "onSettled" || e.f.name === "onFlush") && !env.lookup(e.f.name)) {   // EF-7, EF-8: Solid's onSettled / onFlush, functions of the language
          const name = e.f.name;
          if (ctx.scope === "reactive") this.err("IO_IN_REACTIVE", name === "onSettled" ? "EF-7" : "EF-8", name === "onSettled" ? "onSettled(…) schedules work from imperative scope (a handler, an apply block, an action); in a component body the mount hook is `effect () { … }` (EF-4)" : "onFlush(…) is called from imperative scope (a handler, an apply block, an action): it starts a run of its own after this flush");
          const p = e.args[0];
          if (e.args.length !== 1 || !p || p.k !== "fn" || p.params.length) { this.err("HOOK_CALLBACK", name === "onSettled" ? "EF-7" : "EF-8", `${name} takes a closure, \`${name}(() => { … })\`: its body is the run it schedules`); e.args.forEach(go); return; }
          if (name === "onSettled" && returnsClosure(p)) this.err("SETTLED_CLEANUP_UNOWNED", "EF-7", "an onSettled callback returns a cleanup, but it has no region to bind it to: setup with teardown is `effect () { … }` (EF-4, EF-5)");
          this.expr(p, env, { scope: "imperative", server: ctx.server });                       // the callback is imperative scope
          return;
        }
        if (e.f.k === "id") {
          const s = env.lookup(e.f.name);
          if (ctx.scope === "reactive" && ((s?.io && s.kind !== "action" && s.kind !== "eq") || (!s && e.f.name === "log"))) {
            if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${e.f.name}(…) is io; a fn is pure by definition`);
            else this.err("IO_IN_REACTIVE", "IO-2", `${e.f.name}(…) is io and is called in reactive scope (R-io-3)${s?.ioVia ? ` — its server body calls ${s.ioVia}` : ""}${s?.generated ? ` — its declaration is a draft generated from ${s.generated}'s types, which never guesses \`pure\`: if calling it writes nothing, declare it \`pure fn\` in rx-types/${s.generated}.d.rx (MO-8l)` : ""}`);
          }
          if (s?.side === "client" && ctx.scope === "reactive" && !ctx.server && !this.awaitedCalls.has(e)) this.err("CLIENT_NOT_AWAITED", "SF-5b", `${e.f.name}(…) is \`client\` JS: in reactive scope it is awaited — a client question, asked once the browser has the page (SV-7b) — never called for its value now`);
          if (s?.kind === "fn" && s.instantiating && s.foreign === undefined && this.returnedCalls.has(e)) {
            this.nativeBodies.set(e, s);
            this.snapshotArgs(e, s, env);
          } else if (s?.kind === "fn" && s.instantiating) this.err("INSTANTIATION_NOT_BOUND", "E-9", `${e.f.name}(…) declares state: bind it, \`x = ${e.f.name}(…)\` (RG-6)`);
          if (s?.kind === "comp") this.err("COMPONENT_AS_VALUE", "RG-4a", `component ${e.f.name} called as a function: apply it in a view`);
          this.markCallbacks(e.args, s?.cbs);
          if (s?.kind === "action" && s.arity) {
            const [min, max] = s.arity;
            if (e.args.length < min || e.args.length > max) {
              const takes = min !== max ? `${min} to ${max} arguments` : max === 0 ? "no arguments" : max === 1 ? "1 argument" : `${max} arguments`;
              this.err("ARGUMENT_COUNT", "AC-1f", `${e.f.name} takes ${takes} and is called with ${e.args.length}: pass all required arguments and only the optional arguments it declares`);
            }
          }
          this.model.call(s);
          if (s && (s.kind === "import" || (s.kind === "fn" && s.foreign !== undefined)) && !s.renders && !s.carrier && s.foreign !== "comp") this.unplaced(e.args, env);   // MO-11s
        }
        go(e.f); e.args.forEach(go); return;
      }
      case "fn": {
        const inner = new Env(env, env.region); this.arrowEnvs.set(e, inner); const drafts = this.draftFns.get(e); const srcs = this.fnSrcs.get(e) ?? [];
        e.params.forEach((p, j) => inner.vars.set(p, { kind: "value", name: p, region: env.region, line: this.line, srcs: [...srcs], ofFn: e, ...(drafts?.includes(j) ? { jsDraft: true, draftFn: this.fnStack[this.fnStack.length - 1] } : {}) }));   // MO-10k: what the parameter may be given; MO-10i
        if (e.stmts) {
          if (ctx.scope === "reactive" && !this.callbackFns.has(e)) { this.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", "a statement-bodied closure in reactive scope (SC-3: a closure created here is a pure function)"); return; }
          const why = ctx.server ? null : inferredAction(e.stmts);                          // AC-1b: an arrow that guesses, or writes and awaits, is an action
          this.stmts(e.stmts, inner, { scope: "imperative", server: ctx.server, inAction: !!why });
          if (why) this.actions.push({ name: `inferred here (AC-1b: ${triggerText(why)})`, body: e.stmts, env: inner, line: this.line });
          if (!ctx.server) this.runChecks(e.stmts, !!why, e.params, !!why);
          return;
        }
        this.expr(e.body, inner, { scope: ctx.scope, inFn: ctx.inFn, server: ctx.server }); return;
      }
      case "draft": {
        go(e.seed);
        const inner = new Env(env, env.region); inner.vars.set("d", { kind: "value", name: "d", region: env.region, line: this.line });
        for (const s of e.body) {
          if (s.k === "let") { this.expr(s.e, inner, ctx); inner.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: this.line }); }
          else if (s.k === "expr") this.expr(s.e, inner, ctx);
          else if (s.k === "write") { if (s.target.name !== "d" || s.target.ctx) this.err("DRAFT_WRITE_OUTSIDE_DRAFT", "ST-3a", `a draft block writes only its draft, not ${s.target.ctx ? "use " : ""}${s.target.name}`); s.target.path.forEach(p => typeof p !== "string" && this.expr(p, inner, ctx)); this.expr(s.e, inner, ctx); }
          else this.err("ASYNC_STORE_SETTER", "ST-3b", `${s.k} in a draft block: it is reactive scope (only let, expressions and writes to d)`);
        }
        return;
      }
    }
  }

  /** AC-1c, AC-1d, AC-1e over one imperative run (ref/src/infer.ts). */
  private runChecks(stmts: Stmt[], action: boolean, bound: string[], inferred = false, opts: RunOpts = {}) {
    for (const f of runFindings(stmts, action, bound, inferred, opts)) {
      if (f.code === "STALE_CAPTURE") { this.err("STALE_CAPTURE", "AC-1g", `${f.name} := … after an \`await\` writes ${f.via}, which is not the server's: ${f.name} is the server's answer, and after the \`await\` it takes only what the server answered, plain arguments (an id, a title, an index) and its own value at the write (\`${f.name} := rs => …\`, finding rows there by id). A row passed in, or read from a source before the \`await\` or after it, is what the screen showed, and may be stale by now (a rename accepted, a reload, an earlier write declined, a write another action holds) — when the answer alone doesn't say where a row is now, re-ask the answers it left and joined (\`refresh\`)`); continue; }
      if (f.code === "HELD_WRITE") this.err("HELD_WRITE", "AC-1c", `${f.name} := … comes before an \`await\` in a body that is an action because it writes and awaits (AC-1b), so it is held until the body ends (AC-1): for state that shows while the work runs, \`guess ${f.name} := …\` (a source with a question, ST-5c); for a reset that lands now, \`onFlush(() => { ${f.name} := … })\` (EF-8); to hold it on purpose, declare the action (\`action name() { … }\`); or write it after the \`await\``);
      else if (f.code === "STALE_WRITE_BACK") this.err("STALE_WRITE_BACK", "AC-1e", `${f.name} := … after an \`await\` is computed from ${f.name} as it was read before that \`await\`: whatever changed ${f.name} in between (another action, a reload) is overwritten — write functionally (\`${f.name} := v => …\`, W-6), which applies to ${f.name} as it stands at the write, or guess it (\`guess\`, AC-3) and let the answer replace the guess`);
      else this.err("STALE_OWN_READ", "AC-1d", `${f.name} is read after this change wrote it: the read sees the committed value, not the write (W-4) — keep the value you wrote in a local (\`let v = …; ${f.name} := v\`) and read that, or write functionally (\`${f.name} := v => …\`, W-6)`);
    }
  }

  // ---- imperative scope (SC-2) ----
  /** AC-1: the awaits a run suspends at — a statement's whole expression (`await e`, `let v = await e`), with its catch. */
  private stmtAwaits = new WeakSet<Expr>();
  private stmts(ss: Stmt[], env0: Env, ctx: Ctx) {
    const env = new Env(env0, env0.region);
    let asked: { first: string; bound: Set<string> } | undefined;        // 99, advice (ASYNC_WATERFALL): the last question this run awaited, and the locals bound since
    const line0 = this.line;                                             // a statement's diagnostics are placed on its own line; what follows the block, where it was
    for (const [at, s] of ss.entries()) {
      if (s.line !== undefined) this.line = s.line;
      if (s.k === "let" || s.k === "expr") {
        const t = s.e.k === "catch" ? s.e.e : s.e;
        if (t.k === "await") {
          const q = t.e; const f = q.k === "call" && q.f.k === "id" ? env.lookup(q.f.name) : undefined; const question = f?.kind === "import" && !f.io;
          if (asked && question) {
            const names = new Set<string>(); freeNames(q, new Set(), names);
            if (![...names].some(n => asked!.bound.has(n.replace(/^pre:/, "")))) this.advice.push({ code: "ASYNC_WATERFALL", rule: "R-pending", line: this.line, msg: `\`await ${show(q)}\` reads nothing that \`await ${asked.first}\` answered: asked one after the other, the second waits for the first for nothing — ask both first and await them together (a JS helper over \`Promise.all\`: \`let [a, b] = await all([f(…), g(…)])\`), or make each an equation (\`a = await f(…)\`), which Solid asks side by side`, ...(this.opts.file ? { file: this.opts.file } : {}) });
          }
          asked = question ? { first: show(q), bound: new Set() } : undefined;
        }
      }
      if (asked && s.k === "let") asked.bound.add(s.name);
      // EF-5a (2026-11-22): a call that answers the function that undoes it (`onShortcut(…): () => void`), with that
      // function dropped — the statement's value, or a local the rest of the block never names
      if ((s.k === "let" || s.k === "expr") && s.e.k === "call" && s.e.f.k === "id" && env.lookup(s.e.f.name)?.disposer) {
        let why: string | undefined = "the call is a statement, and what it answers is dropped";
        if (s.k === "let") { const used = new Set<string>(); freeNamesStmts(ss.slice(at + 1), new Set(), used); why = used.has(s.name) ? undefined : `\`${s.name}\` is never used after it is bound`; }
        if (why !== undefined) { const n = s.e.f.name; this.err("DISPOSER_DROPPED", "EF-5a", `${n}(…) answers the function that undoes it (its declaration: \`() => void\`), and ${why}: what it set up — a listener, a subscription, a timer — then outlives the component — keep it and call it when the region ends: in \`effect () { let stop = ${n}(…); return () => { stop() } }\`, or from the handler that ends it`); }
      }
      if (s.k === "let" || s.k === "expr") { const t = s.e.k === "catch" ? s.e.e : s.e; if (t.k === "await") this.stmtAwaits.add(t); }
      switch (s.k) {
        case "let": {
          const updater = this.updaterPositions(s.name, s.e, env);                           // MO-10i: a named draft callback
          this.expr(s.e, env, ctx);
          const sym: Sym = { kind: "value", name: s.name, region: env.region, line: this.line, captures: this.stored(s.e, env), retCaptures: this.stored(s.e, env, new Set(), true), val: { e: s.e, env }, ...(updater ? { updater } : {}) };   // MO-10k
          if (s.e.k === "fn") this.fnOwner.set(s.e, sym);
          env.vars.set(s.name, sym);
          break;
        }
        case "expr": if (ctx.scope === "imperative") this.commands.add(s.e); this.expr(s.e, env, ctx); break;
        case "throw": this.sink(s.e, env, "thrown, to whichever boundary catches it"); this.expr(s.e, env, ctx); break;
        case "return": if (s.e) this.expr(s.e, env, ctx); break;
        case "for": {                                                                        // 07 §5: a loop over what `e` holds now; its variable is a constant of each turn
          this.expr(s.e, env, ctx);
          const lenv = new Env(env, env.region); const d = this.draftPlace(s.e, env);       // MO-10i: a turn of a loop over a path of a draft is a place of that draft
          lenv.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: this.line, srcs: [{ e: s.e, env }], ...(d ? { jsDraft: true, draftFn: d.draftFn } : {}) });   // MO-10k
          this.stmts(s.body, lenv, ctx);
          break;
        }
        case "write": case "optimistic": {
          // ST-4d (2026-11-22): rows written out with two alike keys, where a keyed list is written or guessed — the new
          // value, or what an updater answers (`rows := rs => [{ id: 9 }, { id: 9 }, ...rs]`)
          if (!s.target.path.length && !s.target.ctx) {
            const t = env.lookup(s.target.name);
            if (t?.rowKey !== undefined) {
              const v = duplicateKey(s.e.k === "fn" && !s.e.stmts ? s.e.body : s.e, t.rowKey);
              if (v !== undefined) this.err("DUPLICATE_KEY", "ST-4d", `${t.name} is keyed by ${t.rowKey}, and two of the rows written here have ${t.rowKey}: ${v} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. Give each row its own ${t.rowKey}`);
            }
          }
          if (s.e.k === "fn" && !s.target.path.length && env.lookup(s.target.name)?.kind === "source") this.writeFns.add(s.e);   // W-1a: a functional write's function is given the slot's value: it answers the next one, and does not change the one it is given
          this.sink(s.e, env, `written to ${s.target.name}`);
          if (ctx.server) {                                                                  // SF-4: return the value; the action that awaited the call writes it
            this.err("SERVER_WRITE", "SF-4", `a server function writes ${s.target.ctx ? "use " : ""}${s.target.name}: return the value, and write it in the action that awaited the call (\`let r = await f(…); ${s.target.name} := r\`)`);
            s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx)); this.expr(s.e, env, ctx); break;
          }
          let target: Sym | undefined;
          if (s.target.ctx) {
            const c = this.ctxOf(s.target.name, env);
            if (c) { this.model.write(c, s.k, s.target.path.length > 0); this.uses.push({ region: env.region, name: c.ctx!.key, line: this.line, display: s.target.name }); if (!c.ctx!.source) this.err("WRITE_TO_NON_SOURCE", "O-4", `context ${s.target.name} is read beneath its provision: call an action it provides that writes it`); }
          }
          else {
            target = this.resolve(s.target.name, env, ctx);
            if (target?.jsDraft && s.k === "write" && s.target.path.length) {                  // MO-10i: a path of a library's draft: the library's write, not a source's
              this.draftHere(target, s.target.name);
              if (s.e.k === "fn" && !s.e.stmts && s.e.params.length === 1) this.updaters.add(s.e);   // W-6: an updater is applied in place, as this statement
              s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx)); this.expr(s.e, env, ctx); break;
            }
            this.model.write(target, s.k, s.target.path.length > 0); if (target) this.changed.add(target);   // E-5a
            const guessable = s.k === "optimistic" && target?.kind === "eq" && !!target.eqDecl && !target.param && !target.imported;   // AC-3: a guess may sit over an equation (Solid's createOptimistic(fn)); it is not a write of the truth
            if (guessable && target!.eqDecl!.deferred) this.err("GUESS_ON_DEFERRED", "AC-3", `${s.target.name} is deferred: its value is a lagging copy (V-16), so nothing would confirm a guess on it — guess the equation it lags`);
            else if (guessable) {}
            else if (target && target.kind !== "source") this.err("WRITE_TO_NON_SOURCE", "W-1", `${s.target.name} is ${target.kind === "eq" ? "an equation" : target.kind === "props" ? "props" : `a ${target.kind}`}: only sources are written${target.jsDraft ? " — a library's draft is written along its paths (`" + s.target.name + ".field := …`), or the callback returns the new value (MO-10i)" : target.kind === "value" && s.target.path.length ? " — a field of a callback's parameter is written only when the library declares it a draft, `(draft state: T) => void` (MO-10i)" : target.kind === "props" || target.kind === "value" || target.param ? " — a source is written only in the region that declares it: have its owner pass an action that writes it (O-4)" : ""}`);
            else if (target?.imported) this.err("WRITE_TO_NON_SOURCE", "MO-2", `${s.target.name} is a source of ${target.imported}${target.origin ?? ""}: a module boundary is a value boundary — write it through an action ${target.imported} exports`);
          }
          if (s.k === "optimistic") {
            if (!ctx.inAction) this.err("GUESS_OUTSIDE_HOLD", "AC-3", "a guess outside an action: it needs a hold to live in — an apply block is never an action (its return is the cleanup, EF-5): declare one, `action save(v) { guess … }`, and call it from the block");
          }
          s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx));
          this.expr(s.e, env, ctx);
          { const line = this.line; this.later.push(() => { this.line = line; this.escape(s, target, env); }); }   // O-3: after every fn's result is known
          break;
        }
        case "refresh": case "affects": case "action": if (ctx.server) { this.err("SERVER_CAPTURE", "SF-3", `\`${s.k}${s.k === "action" ? " { … }" : ` ${(s as { name: string }).name}`}\` in a server function's body: it is the client's (do it in the action that awaited the call)`); break; }
          if (s.k === "action") { this.comp("action", env, { name: "(inline)" }, () => this.stmts(s.body, env, { scope: "imperative", inAction: true })); this.actions.push({ name: "(inline)", body: s.body, env, line: this.line }); this.runChecks(s.body, true, []); break; }
          if (s.k === "affects") { const t = this.resolve(s.name, env, ctx); this.model.write(t, "affects"); if (t) this.changed.add(t); if (t && !reactiveKinds.has(t.kind)) this.err("INVALID_AFFECTS_TARGET", "AC-5", `${s.name} is not reactive`); break; }
          { const t = this.resolve(s.name, env, ctx); this.model.write(t, "refresh"); if (t) this.changed.add(t); if (t && !(t.kind === "eq" || (t.kind === "source" && t.question))) this.err("INVALID_REFRESH_TARGET", "AC-4", `${s.name} has no question to re-ask`); break; }
        case "sif": this.wholeOk.add(s.c); this.expr(s.c, env, ctx); this.stmts(s.t, env, ctx); this.stmts(s.f, env, ctx); break;   // MO-10f: a condition reads no field
        case "try": {
          this.stmts(s.body, env, ctx);
          if (s.catchClasses) for (const n of s.catchClasses) this.errClass(n, env);
          if (s.handler) { const h = new Env(env, env.region); if (s.catchName) h.vars.set(s.catchName, { kind: "value", name: s.catchName, region: env.region, line: this.line }); this.stmts(s.handler, h, ctx); }
          if (s.fin) this.stmts(s.fin, env, ctx);
          break;
        }
      }
    }
    this.line = line0;
  }

  /** The reactive names captured by closures that a value stores (O-3). A functional write's own function is applied, not stored,
   *  and so is a closure handed to a prelude function (`map(xs, x => …)`). Through a name: a `let`'s captures, an equation's
   *  expression; through a call: what the fn's result captures — for an instantiation (RG-6), a name of the instance stands for
   *  the instance, which lives as long as the region of the call. A prop is marked (`propOf`): what it captures is the caller's. */
  private stored(e: Expr, env: Env, seen = new Set<Sym>(), result = false): Sym[] {
    const out: Sym[] = [];
    // `res`: the value is called, and only what the call returns is stored — a closure stores nothing then unless its body makes one
    const walk = (x: Expr, res: boolean): void => {
      if (x.k === "fn") {
        if (res && !containsFn(x)) return;
        const names = new Set<string>(); freeNames(x, new Set(), names);
        for (const n of names) { const s = env.lookup(n.startsWith("pre:") ? n.slice(4) : n); if (s && reactiveKinds.has(s.kind)) out.push(s); if (s?.captures) out.push(...s.captures); }
        return;
      }
      if (x.k === "id") {
        const s = env.lookup(x.name); if (!s) return;
        if (!res && s.kind === "source" && s.value?.owned) out.push(s);
        const caps = res ? s.retCaptures ?? s.captures : s.captures; if (caps) out.push(...caps);
        if (s.kind === "props") out.push({ kind: "props", name: s.name, region: s.region, line: s.line, propOf: { comp: s.region, field: "*" } });
        if (s.kind === "eq" && s.expr && s.env && !seen.has(s)) { seen.add(s); out.push(...this.stored(s.expr, s.env, seen, res)); }
        return;
      }
      // O-3: a selected field of an imported instance carries only that field's lifetime.
      if (!res && (x.k === "member" || x.k === "index")) {
        const fp = fieldPath(x);
        const root = fp && env.lookup(fp.root);
        const init = root?.val;
        if (init?.e.k === "call" && init.e.f.k === "id") {
          const fn = init.env.lookup(init.e.f.name);
          if (fn?.instantiating && fn.value && V.hasOwned(fn.value)) {
            if (V.hasOwned(this.value(x, env))) out.push(root!);
            return;
          }
        }
      }
      if (x.k === "member" && x.o.k === "id") { const s = env.lookup(x.o.name); if (s?.kind === "props") { out.push({ kind: "props", name: `${s.name}.${x.p}`, region: s.region, line: s.line, propOf: { comp: s.region, field: x.p } }); return; } }
      if (x.k === "call") {
        const f = x.f.k === "id" ? env.lookup(x.f.name) : undefined;
        if (x.f.k === "id" && !f && BUILTINS.has(x.f.name)) { x.args.forEach(a => walk(a, res || a.k === "fn")); return; }   // a prelude function applies the closures it is given
        if (!res && f?.instantiating && f.value && V.hasOwned(f.value)) out.push({ kind: "eq", name: `an instance of ${f.name}`, region: env.region, line: this.line });
        if (f?.kind === "fn" && f.fnTail && f.fnEnv && !seen.has(f)) {
          seen.add(f); const R = f.fnEnv.region; let inst: Sym | null = null;
          for (const c of this.stored(f.fnTail, f.fnEnv, seen, res)) {
            let r: Region | null = c.region; while (r && r !== R) r = r.parent;
            if (f.instantiating && r && !c.propOf) out.push(inst ??= { kind: "eq", name: `an instance of ${f.name}`, region: env.region, line: this.line });
            else out.push(c);
          }
          seen.delete(f);
        }
        // An argument used exclusively as a callee contributes only what
        // it returns. A bare use, including a capture, invalidates the proof.
        const ops = f?.kind === "fn" && !f.instantiating ? this.borrows(f) : [];
        const method = x.f.k === "member" ? x.f.p : x.f.k === "index" ? litKey(x.f.i) : undefined;
        walk(x.f, true);
        x.args.forEach((a, i) => {
          const uses = ops.filter(p => p[0] === parameter(f?.params, i)?.name);
          const array = (x.f.k === "member" || x.f.k === "index") && x.f.o.k === "arr";
          const immediate = (array && i === 0 && !!method && DRAFT_CALLBACKS.has(method)) || (uses.length > 0 && uses.every(p => p[1] === "()"));
          walk(a, immediate);
        });
        return;
      }
      for (const v of Object.values(x as object)) {
        if (Array.isArray(v)) v.forEach(y => { if (y && typeof y === "object") { if ("k" in y) walk(y as Expr, res); else if ("v" in y) walk((y as { v: Expr }).v, res); else if ("spread" in y) walk((y as { spread: Expr }).spread, res); } });
        else if (v && typeof v === "object" && "k" in (v as object)) walk(v as Expr, res);
      }
    };
    walk(e, result); return out;
  }
  private escape(s: Extract<Stmt, { k: "write" | "optimistic" }>, target: Sym | undefined, env: Env) {
    if (target?.kind === "source" && !target.imported && s.target.path.length && target.value?.owned)
      this.err("WRITE_TO_NON_SOURCE", "RG-6d", `${target.name} holds a read-only instance: call its action to change a field`);
    const value = s.e.k === "fn" && !s.e.stmts ? s.e.body : s.e;                          // W-6: `x := f` applies f; f's result is what is stored
    const captured = this.stored(value, env); if (!captured.length) return;
    let tDepth: number; let prov: string | null = null;
    if (target) tDepth = target.region.depth;
    else {                                                                                   // `use p := …`: the provision is in this component, or above it
      let r: Region | null = env.region; let found: Region | null = null;
      const key = env.lookup(s.target.name)?.ctx?.key ?? s.target.name;
      while (r) { if (r.provides.has(key)) { found = r; break; } if (r.isComponentRoot) break; r = r.parent; }
      tDepth = found ? found.depth : env.region.component ? env.region.component.depth - 1 : 0;
      if (!found) prov = key;
    }
    const leak = captured.find(c => !c.propOf && c.region.depth > tDepth);
    if (leak) this.err("REGION_ESCAPE", "O-3", `a closure capturing ${leak.name} (declared in a region that ends sooner) is stored into ${s.target.ctx ? "use " : ""}${s.target.name}, which outlives it`);
    for (const c of captured) if (c.propOf && tDepth < c.propOf.comp.depth) this.retain(c.propOf.comp, c.propOf.field, prov !== null ? `p:${prov}` : `d:${tDepth}`);   // checked where the component is applied
  }
  private retain(comp: Region, field: string, t: string): boolean {
    let m = this.retains.get(comp); if (!m) this.retains.set(comp, m = new Map());
    let ts = m.get(field); if (!ts) m.set(field, ts = new Set());
    if (ts.has(t)) return false; ts.add(t); return true;
  }
  /** O-3 at an application: a closure passed for a prop the component stores must not capture a name that ends before where it is
   *  stored. A provision's place is found from the site; a prop passed on (`x={props.y}`) is stored by this component too. */
  private retained() {
    const targets = (C: Region, field: string): string[] => {
      if (C.sig) return (field === "*" ? Object.values(C.sig.stored ?? {}).flat() : [...(C.sig.stored?.[field] ?? []), ...(C.sig.stored?.["*"] ?? [])]).map(t => t === "module" ? "d:0" : `p:${t}`);   // a spread ("*") goes wherever any field goes
      const m = this.retains.get(C); return m ? (field === "*" ? [...m.values()].flat() : [...(m.get(field) ?? []), ...(m.get("*") ?? [])]) : [];
    };
    for (let changed = true; changed;) {
      changed = false;
      for (const a of this.apps) for (const x of a.passed) {
        const ts = targets(a.comp, x.field); if (!ts.length) continue;
        const cap = this.stored(x.e, x.env);
        for (const t of ts) {
          const limit = t.startsWith("d:") ? +t.slice(2) : this.provAnchor(a.site, t.slice(2));
          const leak = cap.find(c => !c.propOf && c.region.depth > limit);
          if (leak) { this.line = a.line; this.err("REGION_ESCAPE", "O-3", `<${a.tag} ${x.field === "*" ? "{...…}" : `${x.field}={…}`}>: the closure passed captures ${leak.name} (declared in a region that ends sooner), and ${a.tag} stores ${x.field === "*" ? "a field of it" : x.field} (itself, or through a component it passes it to) where it outlives it`); }
          for (const c of cap) if (c.propOf && limit < c.propOf.comp.depth && this.retain(c.propOf.comp, c.propOf.field, t)) changed = true;
        }
      }
    }
  }
  /** The depth, in the site's lexical tree, of the region a provision written from beneath `site` lives as long as. */
  private provAnchor(site: Region, key: string): number {
    let r: Region | null = site;
    while (r) {
      if (r.provides.has(key)) return r.depth;
      if (r.kids) { if (r.kids.comp.provides.has(key)) return r.kids.site.depth; r = r.kids.site; continue; }   // RG-4c: children see the component's provisions, then the site's
      if (r.isComponentRoot) return r.depth - 1;                                           // above the component: it outlives every name in it
      r = r.parent;
    }
    return 0;
  }

  // ---- views ----
  private markup(ms: Markup[], env: Env, viewRoot = false) {
    let styles = 0;
    for (const m of ms) {
      if (m.line) this.line = m.line;
      switch (m.k) {
        case "text": break;
        case "style":                                                                         // 07 §6b CSS-1
          if (!viewRoot) this.err("STYLE_PLACEMENT", "CSS-1", "a <style> is written at the top level of a component's view (or the program's): it scopes that whole view, branches and loops included — move it there");
          else if (++styles > 1) this.err("STYLE_PLACEMENT", "CSS-1", "a second <style> in one view: a view has one stylesheet");
          break;
        case "read": this.comp("reader", env, { at: "{…}" }, () => this.expr(m.e, env, { scope: "reactive" })); this.keep(m.e, env); this.readers.push({ region: env.region, e: m.e, env, line: this.line }); break;
        case "el": {
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag);
            if (!s || s.kind !== "comp") { this.err("UNKNOWN_COMPONENT", "RG-4a", s?.kind === "import" ? unknownJsComponent(m.tag, s.undeclared) : `<${m.tag}> is not a component declared here`); }
            for (const a of m.attrs) this.sink(a.e, env, `passed to <${m.tag}> as ${a.name}`, s?.compRegion && [s.compRegion, a.name]);
            // MO-11o (revised 2026-11-21): a value another .rx module made carries what that module checked; its signature
            // does not say. A prop of this component, given on to a prop that renders what it carries, is one this
            // component renders in turn (2026-11-22): its components are named and checked where this component is applied
            const cp = s?.compRegion ? this.carriedProps.get(s.compRegion) : undefined;
            const forwards: { attr: string; comp: Region; field: string }[] = [];
            if (cp) for (const a of m.attrs) if (cp.has(a.name)) {
              const pf = this.propField(a.e, env);
              if (pf && this.carriedProps.get(pf.comp)?.has(pf.field)) { forwards.push({ attr: a.name, ...pf }); continue; }
              const opaque: [string, string][] = []; this.carriedNames(a.e, env, new Set(), [], opaque);
              if (opaque.length) { const [n, why] = opaque[0]; this.err("RENDERS_ESCAPES", "MO-11o", `<${m.tag}> renders what its ${a.name} carries, and ${n} is ${why}: the components it carries cannot be named here, so they would render unchecked — give ${a.name} a value this module builds from its own \`renders(later)\` calls, or a prop of this component read as it is (\`props.x\`), which is then one this component renders`); }
            }
            // MO-10f (2026-11-22): a result with held fields, or a record of them, is given whole to a prop whose type says
            // those fields hold or fail (at least as the result's do): the component reads them as such, each read checked
            { const ph = s?.compRegion ? this.propHeld.get(s.compRegion) : undefined;
              if (ph) for (const a of m.attrs) {
                const given = this.heldUnder(a.e, env); if (!given.length) continue;
                if (given.every(([p, holds, fails]) => ph.some(([q, qh, qf]) => q === `${a.name}.${p}` && (qh || !holds) && fails.every(c => qf.includes(c) || qf.includes("Error"))))) this.wholeOk.add(a.e);
              } }
            const values = this.componentValues(m, env);
            const args = m.attrs.filter(a => !values.has(a));
            // RG-4d: a native ref can be a handler. Reactive invocations still
            // reach the caller through the component's calls contract.
            const native = s?.compRegion && !s.factory && !s.compRegion.js && !s.compRegion.sig?.made;
            // A direct statement closure is an explicit action. Native components
            // publish every reactive call through their props, including forwards.
            const handles = ({ name, e }: { name: string; e: Expr }) => {
              const d = s?.compRegion?.sig?.props[name];
              return !!d?.callback || (native && name !== "..." && e.k === "fn" && !!e.stmts) ||
                ((native || name !== "ref") && !d?.pure && isHandler(name));
            };
            for (const a of args) { if (handles(a)) this.deferHandler(a.e, env, a.name); this.comp(handles(a) ? "handler" : "prop", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: handles(a) ? "imperative" : "reactive" })); if (!handles(a)) this.keep(a.e, env); }   // R-2: an argument is read where the component reads it
            if (s?.kind === "comp") {
              s.compRegion!.appSites.push(env.region);
              this.apps.push({ comp: s.compRegion!, site: env.region, line: this.line, tag: m.tag, args: args.filter(a => !handles(a)).map(a => ({ field: a.name === "..." ? "*" : a.name, e: a.e, env })), passed: args.map(a => ({ field: a.name === "..." ? "*" : a.name, e: a.e, env })) });   // a spread is every field: "*"   // R-2: passing is not reading — checked where the component reads it
              const kids = this.region(env.region, "children", { provParent: s.compRegion!, name: m.tag });              // RG-4c: children are named by the caller, owned where the component reads them
              kids.kids = { comp: s.compRegion!, site: env.region };
              const sigProps = s.compRegion!.sig?.props ?? s.compRegion!.slots;
              const supplied = new Set(m.attrs.map(a => a.name));
              for (const x of m.children) if (x.k === "mview" && x.prop) {                     // MO-11k: a named render prop
                if (x.prop === "children" || supplied.has(x.prop)) this.err("VIEW_FN_MISPLACED", "MO-11k", `<${m.tag}> requires a distinct name for each named view. Use the unnamed view for children`);
                else if (!sigProps?.[x.prop]?.render) this.err("VIEW_FN_MISPLACED", "MO-11k", `<${m.tag}> declares no render prop ${x.prop} (a prop typed as a function giving a View)`);
                supplied.add(x.prop);
                this.viewFns.add(x);                                                           // reported once; its body is still checked
              }
              if (sigProps?.children?.render) {                                               // MO-11k: children are one view lambda
                const real = m.children.filter(x => !(x.k === "text" && !x.s.trim()) && !(x.k === "mview" && x.prop));
                const viaProps = args.some(a => a.name === "children");
                const valid = !real.length
                  ? sigProps.children.optional || (native && (viaProps || args.some(a => a.name === "...")))
                  : (sigProps.children.plain && !real.some(x => x.k === "mview")) || (real.length === 1 && real[0].k === "mview");
                if (!valid || (viaProps && (!native || real.length))) this.err("VIEW_FN_EXPECTED", "MO-11k", `<${m.tag}>'s children are a function of what it renders: write them as \`{view (item) { … }}\``);
                for (const x of real) if (x.k === "mview") this.viewFns.add(x);
              }
              const kenv = new Env(env, kids);
              for (const child of m.children) {
                if (child.k === "mview" && child.prop) {
                  const slot = this.region(env.region, "children", { provParent: s.compRegion!, name: m.tag });
                  slot.kids = { comp: s.compRegion!, site: env.region, field: child.prop };
                  this.markup([child], new Env(env, slot));
                } else this.markup([child], kenv);
              }
              for (const value of values.values()) this.markup([value], kenv);
              // MO-11o: where what a prop carries is rendered — for a JS component, among its children; for an .rx one,
              // where it renders that prop itself
              const carriedAt = (field: string) => { if (s.compRegion!.js) return kids; const r = this.region(env.region, "children", { provParent: s.compRegion!, name: m.tag }); r.kids = { comp: s.compRegion!, site: env.region, field }; return r; };
              for (const f of forwards) { this.forwards.push({ comp: f.comp, field: f.field, region: carriedAt(f.attr) }); }
              if (cp && !s.compRegion!.js) for (const a of m.attrs) if (cp.has(a.name) && !forwards.some(f => f.attr === a.name)) {
                const names: string[] = []; const seen = new Set<Sym>(); this.carriedNames(a.e, env, seen, names);
                const tree = this.carriedTree(seen, names, m.line); if (tree.length) this.markup(tree, new Env(env, carriedAt(a.name)));
              }
              if (s.outlet) { const p = this.propsOf(env); if (p) this.outlets.push({ region: env.region, comp: p.region }); }   // MO-11p: what nests under this component renders here, as if it read props.children
              if (s.factory && !this.expanding.markup.has(s)) { this.expanding.markup.add(s); this.markup(this.factoryTree(s, m.line), new Env(s.factory.env, kids)); this.expanding.markup.delete(s); }   // MO-11f: named where the factory was called
            } else this.markup(m.children, env);
            break;
          }
          for (const a of m.attrs) { if (isHandler(a.name) && a.name !== "ref") this.deferHandler(a.e, env, a.name); this.comp(isHandler(a.name) ? "handler" : "reader", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: isHandler(a.name) ? "imperative" : "reactive" })); if (!isHandler(a.name)) this.keep(a.e, env); if (!isHandler(a.name)) this.readers.push({ region: env.region, e: a.e, env, line: this.line }); else this.handlers.push({ attrs: m.attrs, kids: m.children, h: a.e, env, region: env.region, line: this.line, what: `<${m.tag}> ${a.name}` }); }
          this.markup(m.children, env);
          break;
        }
        case "mif": {
          this.wholeOk.add(m.c);                                                             // MO-10f: a condition reads no field
          this.comp("reader", env, { at: "if" }, () => this.expr(m.c, env, { scope: "reactive" })); this.keep(m.c, env); this.readers.push({ region: env.region, e: m.c, env, line: this.line });
          this.block(m.tDecls, m.t, new Env(env, this.region(env.region, "then")), { scope: "reactive" });
          this.block(m.fDecls, m.f, new Env(env, this.region(env.region, "else")), { scope: "reactive" });
          break;
        }
        case "mview": {                                                                     // MO-11k: a render prop's body, owned where the component calls it
          if (!this.viewFns.has(m)) { this.err("VIEW_FN_MISPLACED", "MO-11k", "a `view (…) { … }` is a render prop: it is the only child of a component whose declaration types `children` as a function giving a View"); break; }
          const r = this.region(env.region, "for"); const inner = new Env(env, r);
          for (const p of m.params) inner.vars.set(p, { kind: "value", name: p, region: r, line: this.line });   // what the component passes: a value per call
          this.block(m.decls, m.body, inner, { scope: "reactive" });
          break;
        }
        case "mfor": {
          this.comp("reader", env, { at: "for" }, () => this.expr(m.xs, env, { scope: "reactive" })); this.keep(m.xs, env); this.readers.push({ region: env.region, e: m.xs, env, line: this.line });
          const src = m.xs.k === "id" ? env.lookup(m.xs.name) : undefined;
          if ((src?.mapsRecords) || mapsIntoRecords(m.xs)) this.err("UNSTABLE_LIST_IDENTITY", "ST-4b", `for ${m.name} in …: the rows are rebuilt as fresh records on every change — declare a key (\`x key id = …\`)`);
          const r = this.region(env.region, "for"); const inner = new Env(env, r);
          inner.vars.set(m.name, { kind: "value", name: m.name, region: r, line: this.line, rowOf: { e: m.xs, env } });   // RG-2b: the row binding is a constant
          this.block(m.decls, m.body, inner, { scope: "reactive" });
          break;
        }
        case "loading": {
          if (m.on) { const on = m.on; this.comp("reader", env, { at: "loading on" }, () => this.expr(on, env, { scope: "reactive" })); this.readers.push({ region: env.region, e: m.on, env, line: this.line }); }
          this.markup(m.fallback, env);
          const body = this.region(env.region, "loading"); body.provides.add(HOLD);                       // SV-7b: what holds a client question on the server
          if (m.on) this.loadOns.push({ region: body, e: m.on, env, line: this.line });
          this.block(m.decls, m.body, new Env(env, body), { scope: "reactive" });
          break;
        }
        case "portal": {                                                                      // RG-8: a region owned here, rendered elsewhere
          if (m.to) { const to = m.to; this.comp("reader", env, { at: "portal to" }, () => this.expr(to, env, { scope: "reactive" })); this.readers.push({ region: env.region, e: m.to, env, line: this.line }); }
          const body = this.region(env.region, "portal"); body.provides.add(HOLD);                       // PT-3: the server renders nothing for it — a client question inside is held by it
          this.block(m.decls, m.body, new Env(env, body), { scope: "reactive" });
          this.later.push(() => this.contentCheck(m.body, env, ["body"]));                     // its place is the end of the document
          break;
        }
        case "errored": {
          const f = new Env(env, env.region); if (m.errName) f.vars.set(m.errName, { kind: "value", name: m.errName, region: env.region, line: this.line });
          this.markup(m.fallback, f);
          if (m.classes) for (const n of m.classes) this.errClass(n, env);
          const body = this.region(env.region, "errored"); body.catches = this.catches(m.classes, env);                 // R-f-4: the boundary discharges its classes for its content
          this.block(m.decls, m.body, new Env(env, body), { scope: "reactive" });
          break;
        }
      }
    }
  }

  /** MO-11c: a component passed to a JS component's `Component` prop — checked as applied, with no arguments, among the
   *  application's children (DV-24). */
  private componentValues(m: Extract<Markup, { k: "el" }>, env: Env): Map<unknown, Markup> {
    const out = new Map<unknown, Markup>();
    const sig = env.lookup(m.tag)?.compRegion?.sig;
    for (const a of m.attrs) if (sig?.props[a.name]?.component && a.e.k === "id" && /^[A-Z]/.test(a.e.name) && env.lookup(a.e.name)?.kind === "comp") { out.set(a, this.applied([a.e.name], m.line)[0]); const k = env.lookup(a.e.name)!.compRegion?.key; if (k) this.escapes.add(k); }   // E-5a: a JS component applies it
    const cp = env.lookup(m.tag)?.compRegion ? this.carriedProps.get(env.lookup(m.tag)!.compRegion!) : undefined;   // MO-11o: what a prop renders
    if (cp && env.lookup(m.tag)!.compRegion!.js) { const names: string[] = []; const seen = new Set<Sym>(); for (const a of m.attrs) if (cp.has(a.name)) this.carriedNames(a.e, env, seen, names); for (const el of this.carriedTree(seen, names, m.line)) out.set({ carried: el }, el); }
    return out;
  }
  /** MO-11o, MO-11p: the carried components as applied: each value carried `under(parent in inside)` is its `inside`
   *  component, applied among the children of its parent's (where that one's `outlet` renders them, `<Outlet />`); the
   *  rest, and any whose parent is not carried here, side by side. */
  private carriedTree(seen: Set<Sym>, names: string[], line?: number): Markup[] {
    const field = (s: Sym, key: string): Expr | undefined => { for (const a of s.carried!.args) if (a.k === "rec") for (const x of a.fields) if (!("spread" in x) && x.key === key) return x.v; return undefined; };
    const els = new Map<Sym, Extract<Markup, { k: "el" }>>();
    const host = (s: Sym, inside: string) => {   // a carried value's component, at its `inside` field
      const v = field(s, inside);
      if (!els.has(s) && v?.k === "id" && /^[A-Z]/.test(v.name) && s.carried!.env.lookup(v.name)?.kind === "comp") els.set(s, this.applied([v.name], line)[0] as Extract<Markup, { k: "el" }>);
    };
    const parentOf = (s: Sym): Sym | undefined => {
      if (!s.carried?.under) return undefined;
      let v = field(s, s.carried.under.parent); if (v?.k === "fn" && !v.stmts?.length) v = v.body;   // `getParentRoute: () => rootRoute`
      const p = v?.k === "id" ? s.carried.env.lookup(v.name) : undefined;
      return p?.carried && seen.has(p) ? p : undefined;
    };
    for (const s of seen) if (s.carried?.under) { host(s, s.carried.under.inside); const p = parentOf(s); if (p) host(p, s.carried.under.inside); }   // a parent with no `under` of its own (the root) is found by its child's field
    const top: Markup[] = []; const placed = new Set<string>();
    for (const [s, el] of els) {
      placed.add(el.tag);
      const p = parentOf(s); const up = new Set<Sym>();   // a parent chain that comes back to s is a cycle: s stays side by side
      for (let q = p; q && els.has(q) && !up.has(q); q = parentOf(q)) up.add(q);
      if (p && els.has(p) && !up.has(s)) els.get(p)!.children.push(el); else top.push(el);
    }
    for (const n of [...new Set(names)]) if (!placed.has(n)) top.push(...this.applied([n], line));
    return top;
  }
  /** MO-11o: the props that render what their value carries, by component: a JS component's props declared `renders`,
   *  and an .rx component's props it gives on to such a prop (`forwardedProps`; an imported one's, from its signature). */
  private carriedProps = new Map<Region, Set<string>>();
  /** MO-11o (2026-11-22): each place a component gives a prop of its own on to a prop that renders what it carries: the
   *  component and its prop, and the region what the prop carries is rendered in. */
  private forwards: { comp: Region; field: string; region: Region }[] = [];
  /** A prop of the component being walked, read as it is: `props.router`. */
  private propField(e: Expr, env: Env): { comp: Region; field: string } | undefined {
    if (e.k !== "member" || e.o.k !== "id") return undefined;
    const p = env.lookup(e.o.name); return p?.kind === "props" && p.region.isComponentRoot ? { comp: p.region, field: e.p } : undefined;
  }
  /** MO-11o (2026-11-22): the props each component of a block gives on, as they are (`props.x`), to a prop that renders
   *  what it carries — a JS component's `renders` prop, or such a prop of another component — to a fixpoint. Found before
   *  any view is walked, so an application written above the component's declaration sees it. A summary by syntax: the
   *  walk records each (`forwards`), and one the walk does not confirm is refused (`run`). */
  private forwardedProps(decls: Decl[], env: Env) {
    const comps = decls.flatMap(d => d.k === "component" ? [d] : []);
    // MO-10f: each component's prop interfaces, before any view is walked
    for (const d of comps) {
      const R = env.lookup(d.name)?.compRegion; if (!R || d.propsType === undefined) continue;
      const held = (fieldRows(d.propsType).held ?? []).filter(h => h[0].includes("."));
      if (held.length) this.propHeld.set(R, held);
    }
    const inView = (ms: Markup[], f: (m: Extract<Markup, { k: "el" }>) => void) => {
      for (const m of ms) switch (m.k) {
        case "el": f(m); inView(m.children, f); break;
        case "mif": inView(m.t, f); inView(m.f, f); break;
        case "mfor": case "mview": case "portal": inView(m.body, f); break;
        case "loading": case "errored": inView(m.fallback, f); inView(m.body, f); break;
        default: break;
      }
    };
    for (;;) {
      let grew = false;
      for (const d of comps) {
        const R = env.lookup(d.name)?.compRegion; if (!R) continue;
        inView(d.view, m => {
          if (!/^[A-Z]/.test(m.tag)) return;
          const t = env.lookup(m.tag); const cp = t?.kind === "comp" && t.compRegion ? this.carriedProps.get(t.compRegion) : undefined; if (!cp) return;
          for (const a of m.attrs) if (cp.has(a.name) && a.e.k === "member" && a.e.o.k === "id" && a.e.o.name === d.props) {
            let fs = this.carriedProps.get(R); if (!fs) { fs = new Set(); this.carriedProps.set(R, fs); }
            if (!fs.has(a.e.p)) { fs.add(a.e.p); this.forwardedDecl.set(`${R.id}:${a.e.p}`, { comp: R, field: a.e.p, name: d.name, line: d.line }); grew = true; }
          }
        });
      }
      if (!grew) break;
    }
  }
  private forwardedDecl = new Map<string, { comp: Region; field: string; name: string; line: number }>();
  /** MO-10f (2026-11-22): per component, the fields of its props that its type says hold or fail where they are read
   *  (`query.data`, holds, classes): the interface a JS result with held fields may be given whole through. */
  private propHeld = new Map<Region, [string, boolean, string[]][]>();
  /** MO-10f: the held fields at or below what `e` names — a result with held fields, or a path to a record of them — by
   *  their paths from it. Empty when `e` is neither. */
  private heldUnder(e: Expr, env: Env): [string, boolean, string[]][] {
    let root: string; let path: (string | undefined)[];
    if (e.k === "id") { root = e.name; path = []; } else { const fp = fieldPath(e); if (!fp) return []; root = fp.root; path = fp.path; }
    if (!path.every(p => p !== undefined)) return [];
    const pre = path.map(p => `${p}.`).join("");
    return (env.lookup(root)?.held ?? []).flatMap(h => h[0].startsWith(pre) ? [[h[0].slice(pre.length), h[1], h[2]] as [string, boolean, string[]]] : []);
  }
  /** MO-11o: the component values carrying calls were given, and those a `renders` prop reached. */
  private carriedPending: { e: Expr; name: string; line: number; by: string }[] = [];
  private carriedRendered = new Set<Expr>();
  /** MO-11o: the components in a carrying call's arguments, as a factory's are found (MO-11c, MO-11g); `mark` registers
   *  them as values (no COMPONENT_AS_VALUE where they are written). */
  private carriedValues(args: Expr[], env: Env, mark: boolean, out: string[] = [], by = ""): string[] {
    const walk = (e: Expr) => {
      if (e.k === "id" && /^[A-Z]/.test(e.name) && env.lookup(e.name)?.kind === "comp") { if (mark) { this.valueIds.add(e); this.carriedPending.push({ e, name: e.name, line: this.line, by }); } else this.carriedRendered.add(e); out.push(e.name); }
      else if (e.k === "rec") { for (const x of e.fields) if (!("spread" in x)) walk(x.v); }
      else if (e.k === "arr") { for (const x of e.items) if (x.k !== "spread") walk(x); }
      else if (e.k === "call" && e.f.k === "id") { const g = env.lookup(e.f.name); if (g && (g.kind === "import" || (g.kind === "fn" && g.foreign !== undefined)) && !!g.forwards) e.args.forEach(walk); }
    };
    args.forEach(walk); return out;
  }
  /** MO-11o (ruled 2026-11-22): the components an expression's value carries, by mention (`flows`): through every name its
   *  value may come from — an equation's or a local's value, the list a row goes through, what a closure's parameter may be
   *  given, what an `.rx` fn of this module returns — to the carrying calls they were bound to
   *  (`rootRoute.addChildren([…])`, `createRouter({ routeTree })`). `opaque`: the names whose value comes from where the
   *  checker cannot look (a prop, a parameter, a source, a provision, another `.rx` module): what they carry cannot be
   *  named here, so a `renders` prop refuses them. */
  private carriedNames(e: Expr, env: Env, seen: Set<Sym>, out: string[], opaque: [string, string][] = []) {
    for (const n of this.flowNames(e, env)) {
      if (n.startsWith("use:")) { opaque.push([`use ${n.slice(4)}`, "a provision, which whatever is above may give"]); continue; }
      const s = env.lookup(n); if (!s || seen.has(s)) continue; seen.add(s);
      if (s.carried) this.carriedValues(s.carried.args, s.carried.env, false, out);
      const from = [...(s.val ? [s.val] : []), ...(s.rowOf ? [s.rowOf] : []), ...(s.srcs ?? [])];
      if (from.length) { for (const x of from) this.carriedNames(x.e, x.env, seen, out, opaque); continue; }
      if (s.retFlows) { for (const m of s.retFlows.names) this.carriedNames({ k: "id", name: m }, s.retFlows.env, seen, out, opaque); continue; }
      const why = s.fromModule ? `imported from ${s.fromModule}`
        : (s.kind === "fn" && s.exportKey) || s.kind === "action" ? "made by another `.rx` module"
        : s.kind === "props" ? "a prop, which whatever applies the component may give"
        : s.kind === "source" ? "a source, which may be written anything"
        : s.kind === "value" || (s.kind === "eq" && s.param) ? "a parameter, which whatever calls may give" : undefined;
      if (why) opaque.push([n, why]);
    }
  }
  /** MO-11c: `<C />` for each component value, as the checks see it. */
  private applied(tags: string[], line?: number): Markup[] { return tags.map(tag => ({ k: "el", tag, attrs: [], children: [], line }) as Markup); }
  /** MO-11f: the factories being expanded, per walk (a factory may be given itself; C-1 reports that cycle). */
  private expanding = { markup: new Set<Sym>(), content: new Set<Sym>(), shape: new Set<Sym>() };

  /** MO-11f: the components in a factory call's arguments — anywhere inside its record and array literals, and the arguments of
   *  JS calls among them (MO-11g). */
  private valueIds = new Set<Expr>();
  private factoryValues(s: Sym): string[] {
    const f = s.factory!; if (f.values) return f.values;
    const out: string[] = [];
    const walk = (e: Expr) => {
      if (e.k === "id" && /^[A-Z]/.test(e.name) && f.env.lookup(e.name)?.kind === "comp") { this.valueIds.add(e); out.push(e.name); }   // a value is applied by its tag, so it is capitalised as one
      else if (e.k === "rec") { for (const x of e.fields) if (!("spread" in x)) walk(x.v); }
      else if (e.k === "arr") { for (const x of e.items) if (x.k !== "spread") walk(x); }
      else if (e.k === "call" && e.f.k === "id") { const g = f.env.lookup(e.f.name); if (g && (g.kind === "import" || (g.kind === "fn" && g.foreign !== undefined)) && !!g.forwards) e.args.forEach(walk); }   // MO-11g: a JS call inside the arguments (`defineRoute({ … })`) hands what it is given on to the factory
    };
    f.args.forEach(walk);
    return f.values = out;
  }

  /** MO-11s: components given to a JS fn that says nothing of where it renders them (no factory, `renders` or
   *  `renders(later)` row, or no declaration at all) — as values in its arguments, their record and array literals and the
   *  JS calls among them — are checked as the most cautious placement allows: applied under a root of their own, at any
   *  time, so nothing above the call (errored, loading, provide) is credited to them. */
  private unplaced(args: Expr[], env: Env) {
    const out: string[] = [];
    const walk = (e: Expr) => {
      if (e.k === "id" && /^[A-Z]/.test(e.name) && env.lookup(e.name)?.kind === "comp" && !this.valueIds.has(e)) { this.valueIds.add(e); out.push(e.name); }
      else if (e.k === "rec") { for (const x of e.fields) if (!("spread" in x)) walk(x.v); }
      else if (e.k === "arr") { for (const x of e.items) if (x.k !== "spread") walk(x); }
      else if (e.k === "call" && e.f.k === "id") { const g = env.lookup(e.f.name); if (g && (g.kind === "import" || (g.kind === "fn" && g.foreign !== undefined))) e.args.forEach(walk); }
    };
    args.forEach(walk);
    if (out.length) this.markup(this.applied(out, this.line), new Env(env, this.rootOf([])));
  }
  /** MO-11j: an exported factory's component, summarised as a component whose view applies it — what its values let out
   *  and need from above, and its content shape, are what an importer's `<Router />` gets (MO-3). */
  private exportMade(made: Sym, name: string, line: number) {
    const w = this.region(made.region, "component", { component: true, name });
    const view: Markup[] = [{ k: "el", tag: name, attrs: [], children: [], line } as Markup];
    const wenv = new Env(this.rootEnv!, w);
    const wrap: Sym = { kind: "comp", name, region: made.region, line, compRegion: w, comp: { k: "component", name, props: "props", decls: [], view, line } as unknown as Sym["comp"], compEnv: wenv };
    this.compSyms.set(w, wrap); made.factory!.exported = wrap;
    this.markup(view, wenv);
  }
  /** MO-11f, MO-11i: what a factory was given, as the markup the checks walk: each component applied with no arguments; with
   *  `nests(kids in inside)`, a record's `kids` entries are applied among its `inside` component's children. */
  private factoryTree(s: Sym, line?: number): Markup[] {
    const f = s.factory!; this.factoryValues(s); const n = f.nests;
    const isValue = (e: Expr): e is Extract<Expr, { k: "id" }> => e.k === "id" && this.valueIds.has(e);
    const walk = (e: Expr): Markup[] => {
      if (isValue(e)) return this.applied([e.name], line);
      if (e.k === "arr") return e.items.flatMap(x => x.k === "spread" ? [] : walk(x));
      if (e.k === "call") return e.f.k === "id" && (() => { const g = f.env.lookup(e.f.name); return !!g && (g.kind === "import" || (g.kind === "fn" && g.foreign !== undefined)) && !!g.forwards; })() ? e.args.flatMap(walk) : [];
      if (e.k !== "rec") return [];
      const kv = (name: string) => e.fields.find(x => !("spread" in x) && x.key === name) as { key: string; v: Expr } | undefined;
      const host = n ? kv(n.inside) : undefined; const kids = n ? kv(n.kids) : undefined;
      if (!host || !isValue(host.v)) return e.fields.flatMap(x => "spread" in x ? [] : walk(x.v));
      const el = this.applied([host.v.name], line)[0] as Extract<Markup, { k: "el" }>;
      el.children = kids ? walk(kids.v) : [];
      return [el, ...e.fields.flatMap(x => "spread" in x || x === host || x === kids ? [] : walk(x.v))];
    };
    return f.args.flatMap(walk);
  }

  // ---- SV-7d: the content model across templates ----
  private shapes = new Map<Sym, Shape | null>();   // null: being computed (a recursive component contributes nothing more)
  /** What a component contributes where it is applied (content.ts Shape): from its signature, or its body. */
  private shape(c: Sym): Shape {
    if (c.compRegion?.sig) return c.compRegion.sig.shape ?? EMPTY_SHAPE;
    if (this.shapes.has(c)) return this.shapes.get(c) ?? EMPTY_SHAPE;
    if (!c.comp || !c.compEnv) return EMPTY_SHAPE;
    this.shapes.set(c, null);
    const sh: Shape = { roots: [], closesP: false, a: false, form: false, childrenAt: [] }; const roots = new Set<string>();
    const walk = (ms: Markup[], anc: string[], scoped: boolean, env: Env) => {
      for (const m of ms) switch (m.k) {
        case "text": if (!anc.length) roots.add("#text"); break;
        case "read": if (this.readsChildren(m.e, env)) sh.childrenAt.push(anc); break;
        case "el": {
          if (m.tag === "") { walk(m.children, anc, scoped, env); break; }
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag); if (s?.kind !== "comp") break; const S = this.shape(s);
            if (s.outlet && this.propsOf(env)) sh.childrenAt.push(anc);   // MO-11p: the caller's children, at the outlet
            if (!anc.length) S.roots.forEach(r => roots.add(r));
            if (S.closesP && !scoped) sh.closesP = true; if (S.a) sh.a = true; if (S.form) sh.form = true;
            for (const ch of S.childrenAt) {                                               // the caller's children, where that component puts them
              const sc = scoped || ch.some(t => P_SCOPE.has(t));
              walk([...m.children, ...this.componentValues(m, env).values()], [...anc, ...ch], sc, env);
              if (s.factory && !this.expanding.shape.has(s)) { this.expanding.shape.add(s); walk(this.factoryTree(s, m.line), [...anc, ...ch], sc, s.factory.env); this.expanding.shape.delete(s); }
            }
            break;
          }
          if (!anc.length) roots.add(m.tag);
          if (P_CLOSERS.has(m.tag) && !scoped) sh.closesP = true; if (m.tag === "a") sh.a = true; if (m.tag === "form") sh.form = true;
          walk(m.children, [...anc, m.tag], scoped || P_SCOPE.has(m.tag), env); break;
        }
        case "mif": walk(m.t, anc, scoped, env); walk(m.f, anc, scoped, env); break;
        case "mfor": case "mview": walk(m.body, anc, scoped, env); break;
        case "loading": case "errored": walk(m.fallback, anc, scoped, env); walk(m.body, anc, scoped, env); break;
      }
    };
    walk(c.comp.view, [], false, c.compEnv);
    sh.roots = [...roots]; this.shapes.set(c, sh); return sh;
  }
  /** The props of the component a view belongs to (MO-11p: `<Outlet />` renders its children). */
  private propsOf(env: Env): Sym | undefined { for (let e: Env | null = env; e; e = e.parent) for (const s of e.vars.values()) if (s.kind === "props") return s; return undefined; }
  /** MO-11p: each outlet, where it is (its region) and whose children it renders (the component's region). */
  private outlets: { region: Region; comp: Region }[] = [];
  private readsChildren(e: Expr, env: Env) { return e.k === "member" && e.p === "children" && e.o.k === "id" && env.lookup(e.o.name)?.kind === "props"; }
  /** SV-7d: every element, text and component root of a view against the elements open above it (in this view; a view's
   *  root is an unknown place), and a component's caller's children where that component places them. */
  private contentCheck(ms: Markup[], env: Env, anc: string[]) {
    const report = (what: string, why: string | null) => { if (why) this.err("CONTENT_MODEL", "SV-7d", `${what} inside <${anc[anc.length - 1]}>: the browser's HTML parser ${why}, so the served page is not the tree the client builds`); };
    for (const m of ms) {
      if (m.line) this.line = m.line;
      switch (m.k) {
        case "text": if (m.s.trim()) report("text", misnested(anc, "#text")); break;
        case "el": {
          if (m.tag === "") { this.contentCheck(m.children, env, anc); break; }
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag); if (s?.kind !== "comp") break; const S = this.shape(s);
            for (const r of S.roots) report(r === "#text" ? `<${m.tag}>'s text` : `<${r}>, the root of <${m.tag}>,`, misnested(anc, r));
            report(`<${m.tag}>`, misnestedInside(anc, S));
            for (const ch of S.childrenAt) {
              this.contentCheck([...m.children, ...this.componentValues(m, env).values()], env, [...anc, ...ch]);
              if (s.factory && !this.expanding.content.has(s)) { this.expanding.content.add(s); this.contentCheck(this.factoryTree(s, m.line), s.factory.env, [...anc, ...ch]); this.expanding.content.delete(s); }
            }
            break;
          }
          report(`<${m.tag}>`, misnested(anc, m.tag));
          this.contentCheck(m.children, env, [...anc, m.tag]); break;
        }
        case "mif": this.contentCheck(m.t, env, anc); this.contentCheck(m.f, env, anc); break;
        case "mfor": case "mview": this.contentCheck(m.body, env, anc); break;
        case "loading": case "errored": this.contentCheck(m.fallback, env, anc); this.contentCheck(m.body, env, anc); break;
      }
    }
  }

  // ---- R-f: failures ----
  private failsThunk(e: Expr, env: Env): () => Fails {
    let cache: Fails | null = null; let busy = false;
    return () => { if (cache) return cache; if (busy) return noFails(); busy = true; const f = this.failsOf(e, env, false, new Map()); busy = false; cache = f; return f; };
  }
  /** R-f-2/3/4: the failures an expression's evaluation can produce. `imp`: imperative scope, where closures are not run now.
   *  `bound`: catch bindings in scope and what they caught (for a rethrow). */
  private failsOf(e: Expr, env: Env, imp: boolean, bound: Map<string, Set<string>>): Fails {
    const out = noFails(); const go = (x: Expr) => addF(out, this.failsOf(x, env, imp, bound));
    switch (e.k) {
      case "lit": case "pending": case "pre": case "serverfn": return out;                // making a server fn fails nothing                                 // `pending? e` is a verdict, never e's error (R-f-4); `pre` is a value seen
      case "id": {
        if (bound.has(e.name)) return out;
        const s = env.lookup(e.name); if (!s) return out;
        if (s.kind === "props") { out.props.push({ comp: s.region, field: "*", pre: [] }); return out; }
        if (s.failsT && (s.kind === "eq" || s.kind === "source")) return addF(out, s.failsT());
        return out;
      }
      case "member": {
        if (e.o.k === "id" && !bound.has(e.o.name)) { const s = env.lookup(e.o.name); if (s?.kind === "props") { out.props.push({ comp: s.region, field: e.p, pre: [] }); return out; } }
        this.heldFails(e, env, bound, out);
        go(e.o); return out;
      }
      case "index": {
        if (e.o.k === "id" && !bound.has(e.o.name)) { const s = env.lookup(e.o.name); if (s?.kind === "props") { out.props.push({ comp: s.region, field: litKey(e.i) ?? "*", pre: [] }); go(e.i); return out; } }   // `props["x"]` is `props.x`; `props[k]` may be any
        this.heldFails(e, env, bound, out);
        go(e.o); go(e.i); return out;
      }
      case "use": {                                                                        // RG-7e: the declared rows, else what this module's provisions of it can fail with
        const c = env.lookup(e.name)?.ctx; if (!c) return out;
        if (c.contract) { for (const x of c.contract.fails) out.cls.add(x); return out; }
        for (const p of this.provisions) if (p.key === c.key) addF(out, this.failsOf(p.e, p.env, false, new Map())); return out;
      }
      case "await": go(e.e); if (e.init) go(e.init); for (const c of this.rejects(e.e, env, new Set())) out.cls.add(c); return out;
      case "throw": go(e.e); out.cls.add(this.classOf(e.e, env, bound)); return out;
      case "catch": {
        const inner = this.failsOf(e.e, env, imp, bound); const c = this.catches(e.classes, env);
        const got = new Set([...inner.cls].filter(x => caught(c, x)));
        for (const x of inner.cls) if (!caught(c, x)) out.cls.add(x);
        for (const pr of inner.props) out.props.push({ ...pr, pre: [...pr.pre, c] });
        const b2 = new Map(bound); if (e.name) b2.set(e.name, c === "all" ? new Set([...inner.cls]) : got);
        return addF(out, this.failsOf(e.alt, env, imp, b2));
      }
      case "fn": {
        if (imp || e.stmts) return out;                                                    // an imperative closure runs later, not now
        const b2 = new Map(bound); for (const p of e.params) b2.set(p, new Set());         // a parameter shadows: not a catch binding, not a symbol
        const inner = new Env(env, env.region); for (const p of e.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: 0 });
        return addF(out, this.failsOf(e.body, inner, imp, b2));                             // a pure closure may be called during this evaluation (map, filter)
      }
      case "call": {
        if (e.f.k === "id" && !bound.has(e.f.name)) {
          const s = env.lookup(e.f.name);
          if (s?.kind === "fn" && s.failsT) addF(out, s.failsT());
          else if (s && s.kind !== "errclass" && s.kind !== "import" && s.kind !== "action" && s.kind !== "server") go(e.f);
        } else go(e.f);
        for (const cls of this.invocation(e, env, "return").effects.fails ?? []) out.cls.add(cls);
        e.args.forEach(go); return out;
      }
      case "draft": { go(e.seed); for (const st of e.body) { if (st.k === "let" || st.k === "expr" || st.k === "write") go(st.e); } return out; }
      default: {
        for (const v of Object.values(e as object)) {
          if (Array.isArray(v)) v.forEach(y => { if (typeof y === "string") return; if (y && typeof y === "object") { if ("k" in y) go(y as Expr); else if ("v" in y) go((y as { v: Expr }).v); else if ("spread" in y) go((y as { spread: Expr }).spread); } });
          else if (v && typeof v === "object" && "k" in (v as object)) go(v as Expr);
        }
        return out;
      }
    }
  }
  /** R-f-8: what an awaited value's promise may reject with. A call into a JS import: its declared failure (Error unless narrowed). */
  private rejects(e: Expr, env: Env, seen: Set<Sym>): Set<string> {
    const root = (x: Expr): Expr => x.k === "member" || x.k === "index" ? root(x.o) : x;
    switch (e.k) {
      case "lit": case "tpl": case "arr": case "rec": case "bin": case "un": return new Set();   // values: `await` is the value (R-1)
      case "if": return new Set([...this.rejects(e.t, env, seen), ...this.rejects(e.f, env, seen)]);
      case "call": {
        const r = root(e.f);
        if (e.f.k === "id") {
          const sym = env.lookup(e.f.name);
          // A callback's rejection classes are supplied at the application.
          if (sym?.paramOf?.kind === "fn") return new Set();
          const server = sym?.serverRejects;
          if (server) return server();
        }
        const declared = this.invocation(e, env, "return").effects.rejects ?? this.value(e.f, env).rejects;
        if (declared?.length) return new Set(declared);
        if (e.f.k === "id" && e.f.name === "until" && !env.lookup("until")) { const p = e.args[0]; return p?.k === "fn" && !p.stmts ? new Set(this.failsOf(p.body, env, false, new Map()).cls) : new Set(); }   // AC-6: until rejects with what its predicate fails with
        if (r.k === "id") {
          const s = env.lookup(r.name);
          if (s?.kind === "import") return new Set(s.rejects ?? ["Error"]);
          if (s?.kind === "server") return s.serverRejects?.() ?? new Set(["Error"]);       // SF-6b
          if (s?.kind === "fn" && s.fnTail && s.fnEnv && e.f.k === "id" && !seen.has(s)) { seen.add(s); return this.rejects(s.fnTail, s.fnEnv, seen); }
          if (s?.kind === "fn" && s.rejects) return new Set(s.rejects);                     // an imported fn: its signature (MO-3)
          if (s?.kind === "action") return new Set();                                        // an action never fails (R-f-6)
        }
        return new Set(["Error"]);
      }
      case "id": {
        const s = env.lookup(e.name);
        if (s?.expr && s.env && !seen.has(s)) { seen.add(s); return this.rejects(s.expr, s.env, seen); }
        if (s && (s.kind === "source" || s.kind === "value")) return new Set(["Error"]);
        return new Set(["Error"]);
      }
      default: return new Set(["Error"]);
    }
  }
  /** R-f-3: the class a `throw` fails with — a declared class's construction, a rethrown catch binding, else Error. */
  private catches(classes: string[] | undefined, env: Env): Catch {
    return catchOf(classes?.map(n => env.lookup(n)?.errorKey ?? n));
  }
  private classOf(e: Expr, env: Env, bound: Map<string, Set<string>>): string {
    if (e.k === "call" && e.f.k === "id") { const s = env.lookup(e.f.name); if (s?.kind === "errclass" || s?.kind === "import") return s.errorKey ?? e.f.name; }
    if (e.k === "id" && bound.has(e.name)) { const b = bound.get(e.name)!; return b.size === 1 ? [...b][0] : b.size ? `${[...b].join("|")}` : "Error"; }
    return "Error";
  }
  /** R-f-6: the failures an action body lets out. */
  private stmtsFails(ss: Stmt[], env0: Env, bound: Map<string, Set<string>>): Fails {
    const out = noFails(); const env = new Env(env0, env0.region);
    const ex = (x: Expr) => addF(out, this.failsOf(x, env, true, bound));
    for (const s of ss) {
      switch (s.k) {
        case "let": ex(s.e); env.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: 0 }); break;
        case "expr": ex(s.e); break;
        case "return": if (s.e) ex(s.e); break;
        case "write": case "optimistic": s.target.path.forEach(p => typeof p !== "string" && ex(p)); ex(s.e); break;
        case "throw": ex(s.e); for (const c of this.classOf(s.e, env, bound).split("|")) out.cls.add(c); break;
        case "sif": ex(s.c); addF(out, this.stmtsFails(s.t, env, bound)); addF(out, this.stmtsFails(s.f, env, bound)); break;
        case "for": { ex(s.e); const lenv = new Env(env, env.region); lenv.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: 0 }); addF(out, this.stmtsFails(s.body, lenv, bound)); break; }
        case "try": {
          const b = this.stmtsFails(s.body, env, bound);
          if (s.handler) {
            const c = this.catches(s.catchClasses, env);
            for (const x of b.cls) if (!caught(c, x)) out.cls.add(x);
            for (const pr of b.props) out.props.push({ ...pr, pre: [...pr.pre, c] });
            const b2 = new Map(bound); if (s.catchName) b2.set(s.catchName, new Set([...b.cls].filter(x => caught(c, x))));
            const h = new Env(env, env.region); if (s.catchName) h.vars.set(s.catchName, { kind: "value", name: s.catchName, region: env.region, line: 0 });
            addF(out, this.stmtsFails(s.handler, h, b2));
          } else addF(out, b);
          if (s.fin) addF(out, this.stmtsFails(s.fin, env, bound));
          break;
        }
        case "action": case "refresh": case "affects": break;                               // a nested action is its own (R-f-6)
      }
    }
    return out;
  }

  /** R-f-5/6 and RG-7b over the static application tree. Every reader's failures are discharged by a catch or a boundary
   *  above it, and every `use` finds a provision above it, through each place its component is applied (and, for an imported
   *  component, through its signature, MO-3); every action catches what its body can fail with. */
  private resolveTree() {
    type Item = { cls: string; line: number; what: string };
    type Req = { name: string; line: number; what: string };
    const readerF = this.readers.map(r => ({ ...r, f: this.failsOf(r.e, r.env, false, new Map()) }));
    const firstMemo = new Map<Sym, boolean>();
    const firstHeld = (e: Expr, env: Env) => !!this.opts.spa && this.firstAbsent(e, env, undefined, firstMemo, new Set());   // CN-3d: what the first load surely waits on
    for (const r of this.readers) if (this.rowsThunk(r.e, r.env)().has("client") || firstHeld(r.e, r.env)) this.uses.push({ region: r.region, name: HOLD, line: r.line, display: show(r.e) });   // SV-7b
    const argR = this.apps.flatMap(a => a.args.filter(x => this.rowsThunk(x.e, x.env)().has("client") || firstHeld(x.e, x.env)).map(x => ({ app: a, field: x.field })));
    const argF = this.apps.flatMap(a => a.args.map(x => ({ app: a, field: x.field, f: this.failsOf(x.e, x.env, false, new Map()) })));
    const actF = this.actions.map(a => ({ ...a, f: this.stmtsFails(a.body, a.env, new Map()) }));
    const ck = (c?: Catch) => c === undefined ? "-" : c === "all" ? "*" : [...c].sort().join("|");
    const key = (c: Step[]) => c.map(x => `${ck(x.f)}~${ck(x.p)}`).join("/");
    const dedupe = <T extends PFEntry | Step[]>(xs: T[]): T[] => { const seen = new Set<string>(); return xs.filter(x => { const k = Array.isArray(x) ? key(x) : key(x.chain) + JSON.stringify(x.term); if (seen.has(k)) return false; seen.add(k); return true; }); };
    const pre = (cs: Catch[]): Step[] => cs.map(f => ({ f }));
    // routes: the steps from a region up to its component's root (or the program's), through children's reads
    const rMemo = new Map<Region, Step[][]>(); const rBusy = new Set<Region>();
    const routes = (R: Region): Step[][] => {
      if (rMemo.has(R)) return rMemo.get(R)!; if (rBusy.has(R)) return []; rBusy.add(R);
      const local: Step[] = []; let out: Step[][] = [];
      for (let r: Region | null = R; r; r = r.parent) {
        if (r.catches || r.provides.size) local.push({ f: r.catches, p: r.provides.size ? r.provides : undefined });
        if (r.kids) { for (const p of PF(r.kids.comp, r.kids.field ?? "children")) if (p.term === null) for (const q of routes(r.kids.site)) out.push([...local, ...p.chain, ...q]); break; }
        if (r.isComponentRoot || !r.parent) { out = [local]; break; }
      }
      out = dedupe(out); rBusy.delete(R); rMemo.set(R, out); return out;
    };
    // PF: where a component's prop field goes once read — up to its root, or out of an action
    const occ: { comp: Region; field: string; pre: Step[]; via: () => PFEntry[] }[] = [];
    for (const r of readerF) for (const pr of r.f.props) occ.push({ comp: pr.comp, field: pr.field, pre: pre(pr.pre), via: () => routes(r.region).map(q => ({ chain: q, term: null })) });
    for (const o of this.outlets) occ.push({ comp: o.comp, field: "children", pre: [], via: () => routes(o.region).map(q => ({ chain: q, term: null })) });   // MO-11p: an outlet places the children
    for (const o of this.forwards) occ.push({ comp: o.comp, field: o.field, pre: [], via: () => routes(o.region).map(q => ({ chain: q, term: null })) });   // MO-11o: what the prop carries is rendered there
    for (const a of argF) for (const pr of a.f.props) occ.push({ comp: pr.comp, field: pr.field, pre: pre(pr.pre), via: () => PF(a.app.comp, a.field).flatMap(p => p.term ? [p] : routes(a.app.site).map(q => ({ chain: [...p.chain, ...q], term: null }))) });
    for (const a of actF) for (const pr of a.f.props) occ.push({ comp: pr.comp, field: pr.field, pre: pre(pr.pre), via: () => [{ chain: [], term: { line: a.line, name: a.name } }] });
    const pfMemo = new Map<string, PFEntry[]>(); const pfBusy = new Set<string>();
    const PF = (G: Region, field: string): PFEntry[] => {
      if (G.sig) {                                                                           // MO-3: an imported component's summary
        const ss = field === "*" ? Object.values(G.sig.props) : [G.sig.props[field] ?? G.sig.props["*"]];   // a spread ("*") goes wherever any field goes
        const out: PFEntry[] = [];
        for (const s of ss) { if (!s) continue; out.push({ chain: [{ f: s.f, p: s.p }], term: null }); if (s.action) out.push({ chain: [{ f: s.action.f }], term: { line: -1, name: s.action.name } }); }
        return out;
      }
      const k = `${G.id}:${field}`; if (pfMemo.has(k)) return pfMemo.get(k)!; if (pfBusy.has(k)) return []; pfBusy.add(k);
      const out: PFEntry[] = [];
      for (const o of occ) if (o.comp === G && (o.field === field || o.field === "*" || field === "*")) for (const v of o.via()) out.push({ chain: [...o.pre, ...v.chain], term: v.term });
      const res = dedupe(out); pfBusy.delete(k); pfMemo.set(k, res); return res;
    };
    // what escapes each component's root (and the program's): failures and provisions
    const escMemo = new Map<Region | null, { fails: Item[]; reqs: Req[] }>(); const escBusy = new Set<Region | null>();
    const compOf = (r: Region) => r.component;
    const esc = (C: Region | null): { fails: Item[]; reqs: Req[] } => {
      if (C?.sig) return { fails: C.sig.own.map(o => ({ cls: o.cls, line: -1, what: o.at ? `${o.what} at ${o.at}` : o.what })), reqs: C.sig.requires.map(n => ({ name: n, line: -1, what: n === HOLD ? "a reader of a client question" : `use ${keyName(n)}` })) };
      if (escMemo.has(C)) return escMemo.get(C)!; if (escBusy.has(C)) return { fails: [], reqs: [] }; escBusy.add(C);
      const fails: Item[] = []; const reqs: Req[] = []; const seen = new Set<string>();
      const pushF = (it: Item) => { const k = `F${it.cls}@${it.line}:${it.what}`; if (!seen.has(k)) { seen.add(k); fails.push(it); } };
      const pushR = (it: Req) => { const k = `R${it.name}@${it.line}:${it.what}`; if (!seen.has(k)) { seen.add(k); reqs.push(it); } };
      for (const r of readerF) if (compOf(r.region) === C) for (const cls of r.f.cls) if (routes(r.region).some(q => escF(q, cls))) pushF({ cls, line: r.line, what: show(r.e) });
      for (const u of this.uses) if (compOf(u.region) === C) if (routes(u.region).some(q => escP(q, u.name))) pushR({ name: u.name, line: u.line, what: u.name === HOLD ? `a reader of ${u.display}` : `use ${u.display}` });
      for (const a of argR) if (compOf(a.app.site) === C) for (const p of PF(a.app.comp, a.field)) if (!p.term && routes(a.app.site).some(q => escP([...p.chain, ...q], HOLD))) { pushR({ name: HOLD, line: a.app.line, what: `<${a.app.tag} ${a.field === "*" ? "{...…}" : `${a.field}={…}`}>, read in ${a.app.tag},` }); break; }   // SV-7b through a prop
      for (const a of this.apps) if (compOf(a.site) === C) {
        const e = esc(a.comp);
        for (const it of e.fails) if (routes(a.site).some(q => escF(q, it.cls))) pushF({ ...it, line: it.line < 0 ? a.line : it.line, what: `${it.what} (in <${a.tag}>)` });
        for (const it of e.reqs) if (routes(a.site).some(q => escP(q, it.name))) pushR({ ...it, line: it.line < 0 ? a.line : it.line, what: `${it.what} (in <${a.tag}>)` });
      }
      for (const a of argF) if (compOf(a.app.site) === C) for (const cls of a.f.cls) for (const p of PF(a.app.comp, a.field)) {
        if (p.term) { if (escF(p.chain, cls)) { this.line = a.app.line; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", `action ${p.term.name} in <${a.app.tag}> reads props.${a.field}, which can fail with ${cls} here (line ${a.app.line}), and does not catch it`); } continue; }
        if (routes(a.app.site).some(q => escF([...p.chain, ...q], cls))) { pushF({ cls, line: a.app.line, what: `<${a.app.tag} ${a.field === "*" ? "{...…}" : `${a.field}={…}`}>` }); break; }
      }
      const res = { fails, reqs }; escBusy.delete(C); escMemo.set(C, res); return res;
    };
    const top = esc(null);
    for (const it of top.fails) { this.line = it.line; this.err("UNHANDLED_FAILURE", "R-f-5", `a reader of ${it.what} can fail with ${it.cls} and no catch or errored boundary above it discharges ${it.cls} — show it where it is read: \`errored fallback(e${it.cls === "Error" || it.cls.includes("#") ? "" : `: ${it.cls}`}) { … } { … }\` around the reader (or \`await … catch (e) => …\` at the await, to make the rejection an answer)`); }
    for (const it of top.reqs) { this.line = it.line; if (it.name === HOLD && this.opts.spa) { this.err("ASYNC_OUTSIDE_LOADING_BOUNDARY", "CN-3d", `${it.what} can have no value yet, and no \`loading\` region above it holds it on some path that renders it: in a client-only build the first load would show nothing until it answers — put it under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`). Later answers are transitions and need no region`); continue; } if (it.name === HOLD) { this.err("CLIENT_QUESTION_UNHELD", "SV-7b", `${it.what} awaits \`client\` JS, and no \`loading\` region above it holds it on any path that renders it: the server never asks a client question, so it could never finish this page — put the reader under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`)`); continue; } this.err("CONTEXT_NOT_FOUND", "RG-7b", `${it.what}: no provision of ${keyName(it.name)} (declared in ${it.name.split("#")[0].split("/").pop()}) above this region on any path that renders it`); }
    for (const a of actF) if (a.f.cls.size) { this.line = a.line; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", `action ${a.name} can fail with ${[...a.f.cls].join(", ")} and does not catch it: a handler cannot (it does not await the action) — \`try { … } catch (e) { … }\` in the body`); }
    // MO-3: the summaries an importing module checks against
    const meet = (a: Catch, b: Catch): Catch => a === "all" ? b : b === "all" ? a : new Set([...a].filter(x => b.has(x)));
    const along = (chain: Step[], which: "f" | "p"): Catch => { const out = new Set<string>(); for (const st of chain) { const c = st[which]; if (c === "all") return "all"; if (c) for (const x of c) out.add(x); } return out; };
    this.compSig = (G: Region): CompSig => {
      const fields = new Set(occ.filter(o => o.comp === G).map(o => o.field));
      for (const key of Object.keys(G.slots ?? {})) fields.add(key);
      const props: CompSig["props"] = {};
      for (const f of fields) {
        const es = PF(G, f); let df: Catch = "all", dp: Catch = "all", da: Catch | null = null; let an = ""; let rendered = false;
        for (const e of es) { if (e.term) { da = da === null ? along(e.chain, "f") : meet(da, along(e.chain, "f")); an = e.term.name; } else { rendered = true; df = meet(df, along(e.chain, "f")); dp = meet(dp, along(e.chain, "p")); } }
        props[f] = { f: df, p: dp, rendered, ...G.slots?.[f], ...(da !== null ? { action: { f: da, name: an } } : {}), ...(this.carriedProps.get(G)?.has(f) ? { renders: true } : {}), ...((() => { const ts = (this.propHeld.get(G) ?? []).flatMap(([p, h, c]) => p.startsWith(`${f}.`) ? [[p.slice(f.length + 1), h, c] as [string, boolean, string[]]] : []); return ts.length ? { takes: ts } : {}; })()) };
      }
      const e = esc(G);
      const file = (this.opts.file ?? "main.rx").split("/").pop();
      const cs = this.compSyms.get(G);
      const st = this.retains.get(G); const stored: Record<string, string[]> = {};
      if (st) for (const [f, ts] of st) stored[f] = [...new Set([...ts].map(t => t.startsWith("d:") ? "module" : t.slice(2)))].sort();   // an exported component's outside is its module
      const values = this.provisions.filter(p => !p.dflt && p.env.region === G).map(p => ({ key: p.key, v: this.value(p.e, p.env) }));
      const provided = (effect: "io" | "action") => values.flatMap(p => V.paths(p.v, effect).map(path => [p.key, ...path]));
      const providedActions = provided("action"), providedIo = provided("io");
      const borrows = this.borrows(G);
      return { own: e.fails.map(i => ({ cls: i.cls, what: i.what, at: `${file}:${i.line}` })), requires: [...new Set(e.reqs.map(r => r.name))], props, shape: cs ? this.shape(cs) : EMPTY_SHAPE, ...(st ? { stored } : {}), ...(this.calls.has(G) ? { calls: this.calls.get(G) } : {}), ...(providedActions.length ? { providedActions } : {}), ...(providedIo.length ? { providedIo } : {}), ...(borrows.length ? { borrows } : {}) };
    };
  }
  compSig: ((G: Region) => CompSig) | null = null;
}

// ---- MO-10k: a declared result's type, read as the closed set of what its value answers ----
/** One step down a declared type: a field, what a call of it answers, an element of it. */
export type TStep = { field: string } | "call" | "elem";
/** The index of the bracket that closes the one at `at`. */
function closesAt(t: string, at: number): number | undefined {
  let depth = 0;
  for (let i = at; i < t.length; i++) { const ch = t[i]; if ("([{<".includes(ch)) depth++; else if (")]}>".includes(ch) && !(ch === ">" && t[i - 1] === "=")) { depth--; if (depth === 0) return i; } }
  return undefined;
}
/** The type text without what does not change what it answers: outer parentheses, `readonly`, the function words. */
function tyClean(t: string): string {
  t = t.trim();
  for (;;) {
    const before = t;
    for (const w of ["readonly ", "handler ", "tracked "]) if (t.startsWith(w)) t = t.slice(w.length).trim();
    if (t.startsWith("(") && t.endsWith(")") && closesAt(t, 0) === t.length - 1) t = t.slice(1, -1).trim();
    if (t === before) return t;
  }
}
/** A union's members; `null` and `undefined` dropped when `present` (a read of a field that is there). */
function tyMembers(t: string, present: boolean): string[] { return splitTop(tyClean(t), "|").map(tyClean).filter(m => !(present && (m === "null" || m === "undefined"))); }
/** A record type's fields, as written: `{ a: T; b?: (x: U) => V }`. */
export function tyFields(t: string): [string, string][] | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; t = ms[0];
  if (!(t.startsWith("{") && t.endsWith("}") && t.length >= 2)) return undefined;
  return splitTop(t.slice(1, -1), ",;").flatMap(f => { const i = f.indexOf(":"); if (i < 0) return []; const k = f.slice(0, i).trim().replace(/^readonly\s+/, "").replace(/\?$/, "").replace(/^["']|["']$/g, ""); return [[k, f.slice(i + 1).trim()] as [string, string]]; });
}
/** The declared type one step down, where the text says it: a field of a record type, the result of a function type, the
 *  element of an array type. Undefined: the declaration does not say (`any`, a named type, a union of several). */
export function tyStep(t: string, s: TStep): string | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; t = ms[0];
  if (s === "call") { if (!t.startsWith("(")) return undefined; const end = closesAt(t, 0); if (end === undefined) return undefined; const rest = t.slice(end + 1).trim(); return rest.startsWith("=>") ? rest.slice(2).trim() : undefined; }
  if (s === "elem") { if (t.endsWith("[]")) return t.slice(0, -2).trim(); for (const w of ["Array<", "ReadonlyArray<"]) if (t.startsWith(w)) return t.endsWith(">") ? t.slice(w.length, -1).trim() : undefined; return undefined; }
  return tyFields(t)?.find(f => f[0] === s.field)?.[1];
}
/** MO-11k. The type graph can be cyclic independently of the value graph.
 * Seed only the exported view descriptions. No value module runs here. */
function emptyViews(): TypeViews { return { render: false, plain: false, slots: [] }; }
function importedViews(sig: ModSig | undefined, name: string): TypeViews {
  const x = sig?.exports.get(name);
  return x?.kind === "type" ? x.views : emptyViews();
}
function typeSignatures(set: ModuleSet) {
  const sigs = new Map<string, ModSig>(set.signatures ?? []);
  const consumers = new Map<string, string[]>();
  const queue = new Set<string>();
  for (const file of set.order) for (const d of set.programs.get(file)!.decls) {
    if (d.k === "typedecl" && d.exported || d.k === "import" && d.typeOnly && d.reexport) queue.add(file);
    if (d.k === "import" && d.resolved) {
      const list = consumers.get(d.resolved) ?? [];
      list.push(file); consumers.set(d.resolved, list);
    }
  }
  for (const file of queue) {
    queue.delete(file);
    const ds = set.programs.get(file)!.decls;
    const record = (name: string, v: TypeViews) => {
      if (!v.render && !v.plain && !v.slots.length) return;
      if (!sigs.has(file)) sigs.set(file, { file, exports: new Map() });
      const sig = sigs.get(file)!;
      const known = importedViews(sig, name);
      if (!mergeViews(known, v)) return;
      sig.exports.set(name, { kind: "type", views: known });
      for (const dep of consumers.get(file) ?? []) queue.add(dep);
    };
    for (const d of ds) {
      if (d.k === "typedecl" && d.exported) record(d.name, typeViews(d.name, ds, { sigs, declarations: set.declarations }));
      if (d.k === "import" && d.typeOnly && d.reexport) {
        for (const n of d.names) record(n.alias, reexportViews({ sigs, declarations: set.declarations }, d, n.name));
      }
    }
  }
  return sigs;
}
function mergeViews(out: TypeViews, incoming: TypeViews): boolean {
  let changed = (!out.render && incoming.render) || (!out.plain && incoming.plain);
  out.render ||= incoming.render; out.plain ||= incoming.plain;
  for (const [name, slot] of incoming.slots) {
    const old = out.slots.find(p => p[0] === name)?.[1];
    if (!old) { out.slots.push([name, { ...slot }]); changed = true; }
    else {
      changed ||= (!old.plain && slot.plain) || (old.optional && !slot.optional);
      old.plain ||= slot.plain; old.optional &&= slot.optional;
    }
  }
  return changed;
}
function reexportViews(opts: Opts, d: Extract<Decl, { k: "import" }>, name: string): TypeViews {
  const js = d.declared ? opts.declarations?.get(d.declared) : undefined;
  return js ? typeViews(name, [], opts, js) : importedViews(d.resolved ? opts.sigs?.get(d.resolved) : undefined, name);
}
function typeViews(ty: string, decls: Decl[], opts: Opts, source?: JsDecl[]): TypeViews {
  const active = new Set<string>();
  const visit = (text: string, js?: JsDecl[], field = false): TypeViews => {
    const out = emptyViews();
    for (const m of tyMembers(text, true)) for (const part of splitTop(m, "&")) {
      const t = tyClean(part);
      if (t === "View" || t === "JSX.Element") { out.plain = true; continue; }
      if (t === "Component" || t.startsWith("Component<") || ["View", "JSX.Element"].includes(tyClean(tyStep(t, "call") ?? ""))) { out.render = true; continue; }
      if (t.startsWith("{") && t.endsWith("}")) {
        if (!field) for (const f of splitTop(t.slice(1, -1), ",;\n")) {
          const i = f.indexOf(":"); if (i < 0) continue;
          const key = f.slice(0, i).trim().replace(/^readonly\s+/, "");
          const name = key.replace(/\?$/, "").replace(/^["']|["']$/g, "");
          const v = visit(f.slice(i + 1), js, true);
          if (v.render) out.slots.push([name, { optional: key.endsWith("?"), plain: v.plain }]);
        }
        continue;
      }
      const head = t.split("<", 1)[0].trim();
      if (!/^[A-Za-z_$][\w$]*$/.test(head)) continue;
      let local = head, source = js;
      if (!js) for (const d of decls) if (d.k === "import" && !d.reexport) {
        const n = d.names.find(n => n.alias === head); if (!n) continue;
        local = n.name;
        if (d.resolved) { mergeViews(out, importedViews(opts.sigs?.get(d.resolved), n.name)); local = ""; }
        if (d.declared) source = opts.declarations?.get(d.declared);
        break;
      }
      if (!local) continue;
      const alias = source?.find(d => d.kind === "type" && d.name === local);
      const d = !source && decls.find(d => d.k === "typedecl" && d.name === local);
      const def = alias?.kind === "type" ? alias.text : d && d.k === "typedecl" ? d.text : undefined;
      if (!def || active.has(def)) continue;
      let body = def.replace(/^(type|interface)\s+/, "").slice(local.length).trimStart();
      if (body.startsWith("<")) {
        const end = closesAt(body, 0); if (end === undefined) continue;
        body = body.slice(end + 1).trimStart();
      }
      active.add(def);
      mergeViews(out, visit(body.replace(/^=/, ""), source, field));
      active.delete(def);
    }
    return out;
  };
  return visit(ty, source);
}

/** MO-10b: preserve void-returning methods when JS results pass through
 *  native factories, fields, tuples or higher-order functions. */
function jsResultEffects(ty: string): V.Value | undefined {
  let out: V.Value = {};
  for (const member of tyMembers(ty, true)) {
    const t = member.replace(/^ref /, "").trim();
    if (t === "VoidFunction") { out.effect = "io"; continue; }
    const result = tyStep(t, "call");
    if (result !== undefined) {
      if (tyClean(result) === "void") out.effect = "io";
      else {
        const nested = jsResultEffects(result);
        if (nested) out = V.join(out, { result: nested });
      }
      continue;
    }
    // A bare arrow above owns its result. Here we can split the
    // callable itself from the methods it carries.
    const parts = splitTop(t, "&");
    if (parts.length > 1) {
      for (const part of parts) out = V.join(out, jsResultEffects(part) ?? {});
      continue;
    }
    const add = (key: string, field: string) => {
      const child = jsResultEffects(field);
      if (child) out = V.join(out, V.field(key, child));
    };
    const item = tyStep(t, "elem");
    if (item !== undefined) add("*", item);
    else if (t.startsWith("[") && t.endsWith("]")) splitTop(t.slice(1, -1), ",").forEach((v, i) => add(String(i), v));
    else for (const [key, field] of tyFields(t) ?? []) add(key, field);
  }
  return V.empty(out) ? undefined : out;
}

/** Whether a declared type is a primitive's — `string`, `number`, `boolean`, `bigint`, `null`, `undefined`, `void`, a
 *  literal, or a union of those: a value of it holds nothing. */
export function tyScalar(t: string): boolean {
  const ms = tyMembers(t, false);
  return ms.length > 0 && ms.every(m => ["string", "number", "boolean", "bigint", "null", "undefined", "void", "never", "true", "false"].includes(m) || /^-*[\d.]*\d[\d.]*$/.test(m) || (m.length >= 2 && ((m.startsWith('"') && m.endsWith('"')) || (m.startsWith("'") && m.endsWith("'"))) && !/["']/.test(m.slice(1, -1))));
}
/** Whether a declared result is a function that takes nothing and answers nothing, `() => void`: what undoes a call. */
export function tyDisposer(t: string): boolean { const c = tyClean(t); const r = tyStep(c, "call"); return c.startsWith("()") && r !== undefined && tyClean(r) === "void"; }
/** Whether a declared type is a function's. */
export function tyFn(t: string): boolean { return tyStep(t, "call") !== undefined; }

/** MO-10f: the field path of a read from a bound name — `q.a`, `q["a"]`, `q[0]` name a field; `q[k]` is any field (undefined). */
export function fieldPath(e: Expr): { root: string; path: (string | undefined)[] } | undefined {
  const path: (string | undefined)[] = []; let x: Expr = e;
  for (;;) { if (x.k === "member") { path.unshift(x.p); x = x.o; } else if (x.k === "index") { path.unshift(litKey(x.i)); x = x.o; } else break; }
  if (!path.length || x.k !== "id") return undefined;
  return { root: x.name, path };
}
/** a key an index names for certain: a string, or a whole number */
export function litKey(i: Expr): string | undefined {
  if (i.k === "lit" && typeof i.v === "string") return i.v;
  if (i.k === "lit" && typeof i.v === "number" && i.v >= 0 && Number.isInteger(i.v)) return String(i.v);
  if (i.k === "tpl" && i.parts.length === 1 && typeof i.parts[0] === "string") return i.parts[0];
  return undefined;
}
/** the declared rows of every held field a path can name: a dynamic segment matches any field there */
function heldMatch(held: [string, boolean, string[]][], path: (string | undefined)[]): [string, boolean, string[]] | undefined {
  if (path.every(p => p !== undefined)) { const p = path.join("."); return held.find(h => h[0] === p); }
  let out: [string, boolean, string[]] | undefined;
  for (const h of held) {
    const segs = h[0].split("."); if (segs.length !== path.length || !segs.every((a, i) => path[i] === undefined || path[i] === a)) continue;
    out ??= [h[0], false, []]; out[1] ||= h[1]; for (const c of h[2]) if (!out[2].includes(c)) out[2].push(c);
  }
  return out;
}
