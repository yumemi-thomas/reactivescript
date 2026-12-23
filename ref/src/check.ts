// The checker: spec/08-constraints.md made executable. Runs over the AST before the interpreter.
// Every diagnostic is an error (CN-1a). Codes keep Solid's names where one exists (CN-1b); `rule`
// is the spec rule enforced. Names resolve lexically (a component body sees its declaration
// site, never its caller — RG-7a); provisions resolve through the static application tree (RG-7b).
import { BUILTINS, SCALAR_BUILTINS, NAMESPACES } from "./prelude.ts";
import * as V from "./value.ts";
import * as P from "./places.ts";
import { CHANGES, fresh, listMethod, madeList, method, turns, usesOf, type Frame, type Lent, type Turns, type Use, type Uses } from "./uses.ts";
import { appliedBy, instantiates, readsContext, factoryFields, componentKeyOf, KEY_ROW, narrows, nothing } from "./ast.ts";
import type { Decl, Expr, Markup, Param, Program, Stmt } from "./ast.ts";
import type { Diagnostic } from "./errors.ts";
import type { ModuleSet } from "./modules.ts";
import { voidCallback, releaseType, leading, closesAt, quotedEnd, splitTop, marked, memberOf, strayWords, fieldRows, needParts, UNLESS, type JsDecl, type Controlled, type Part, type Shape as ForeignShape } from "./parse.ts";
import { misnested, misnestedInside, P_CLOSERS, P_SCOPE, EMPTY_SHAPE, type Shape } from "./content.ts";
import { ModelBuilder, type Model, type RegionKind, type CompKind } from "./model.ts";
import { firstAwait, stmtAwait, inferredAction, overlapsPath, pairOf, plainUses, runFacts, runFindings, scalarType, triggerText, type RunCall, type RunEvent, type RunFacts, type RunOpts, type RunWrite, type Uses as Reads } from "./infer.ts";
import { kept, type Kept } from "./kept.ts";
import { constant, exprsIn, firstRefused, freeNames, freeNamesDecls, freeNamesStmts } from "./names.ts";
import { first } from "./locals.ts";
import { putBack, waits as awaitsIn } from "./transient.ts";
import { asksTogether, heldAnswers, PROMISE_ALL } from "./awaits.ts";
import { TypeScope, type TypeAt } from "./shapes.ts";

/** MO-10i (closed 2026-11-22): what is called on a draft is a method of plain data, by name — an Array's, a Map's, a Set's,
 *  a string's or a number's. `DRAFT_CALLBACKS` are the ones that call a function they are given, now, with parts of the data. */
const DRAFT_METHODS = new Set([
  "push", "pop", "shift", "unshift", "splice", "reverse", "fill", "copyWithin", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat", "join", "flat", "keys", "values", "entries", "with", "toReversed", "toSpliced",
  "set", "get", "has", "add", "delete", "clear",
  "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
  "toFixed", "toPrecision", "toString", "toLocaleString", "valueOf", "hasOwnProperty",
]);
/** (2026-12-18, follow-ups 3) of those, the ones whose callback is given an item first, its index, then the list (MO-10k reads a
 *  list written here item by item for them; `reduce`'s and `sort`'s are given otherwise). The crate's `ITEM_FIRST`. */
/** R-f-6: actions of \`<tag>\` that read \`props.field\` and let its failure out. A boundary above the application guards what
 *  the component shows, not what its actions read: an action can run after the value has failed (one resumed after an
 *  \`await\`), and a source seeded from the prop is made at its first read, which can be that action's. The crate's \`uncaught_prop\`. */
const uncaughtProp = (actions: string[], tag: string, field: string, cls: string, line: number) => {
  const names = actions.length === 1 ? `action ${actions[0]}` : `actions ${actions.slice(0, -1).join(", ")} and ${actions[actions.length - 1]}`;
  const [reads, does] = actions.length === 1 ? ["reads", "does"] : ["read", "do"];
  return `${names} in <${tag}> ${reads} props.${field}, which can fail with ${cls} here (line ${line}), and ${does} not catch it — a boundary above guards what <${tag}> shows, not what an action reads: an action can run after the value has failed, and a source seeded from props.${field} is made at its first read (R-f-6). Read props.${field}, and what is seeded or computed from it, inside each action's \`try\`. A click may read it too, before the action's first \`await\`, where only clicks, keys, typing or a submit start the action and what always shows around them reads the value, as a \`key\` taken from it does`;
};
/** R-f-6 (2026-12-23): the same of a function an action awaits. The crate's `uncaught_call`. */
const uncaughtCall = (actions: string[], tag: string, field: string, cls: string, line: number) => {
  const f = field.slice(0, -2), one = actions.length === 1, names = one ? `action ${actions[0]}` : `actions ${actions.slice(0, -1).join(", ")} and ${actions[actions.length - 1]}`;
  return `${names} in <${tag}> ${one ? "awaits" : "await"} props.${f}(…) and ${one ? "does" : "do"} not catch it, and the function given here can fail with ${cls} (line ${line}): nobody would see the failure (R-f-6). Give an action that catches what it awaits, or put the \`await\` in <${tag}> inside a \`try\``;
};
/** R-io-2 (2026-12-21): an equation of an instantiating fn that calls a command. The crate's \`setup_computes\`. */
const setupComputes = (f: string) => `${f}(…) is io, and this fn declares state: its equations compute, again whenever what they read changes. Call it in an action the fn answers, \`action save(…) { await ${f}(…) }\``;
const ITEM_FIRST = new Set(["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap"]);
/** R-f-6 (2026-12-22): the events of what a person does to an element that is there. Not those a browser fires as it takes a
 *  focused field away (`leaves`), when the value has already failed, nor any other: it may come at any time. The crate's
 *  `CLICKS`. */
const CLICKS = new Set(["click", "dblclick", "auxclick", "contextmenu", "submit", "reset", "input", "beforeinput", "keydown", "keyup", "keypress", "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "paste", "copy", "cut", "drop"]);
const eventOf = (what: string) => what.slice(what.lastIndexOf(" ") + 3).replace(/^:/, "").toLowerCase();
/** R-8 (2026-12-22): a browser fires these as it takes a focused field away: `blur` and `focusout`, and `change` of a text
 *  field, whose typing is not over. A select, a checkbox and a radio change when a person picks. The bubbling ones reach an
 *  element around the field. */
const leaves = (h: { what: string; attrs: { name: string; e: Expr }[] }) => {
  const event = eventOf(h.what);
  if (event !== "change") return event === "blur" || event === "focusout";
  const type = h.attrs.find(a => a.name === "type")?.e;
  return !h.what.startsWith("<select>") && !(h.what.startsWith("<input>") && !h.attrs.some(a => a.name === "...") && type?.k === "lit" && (type.v === "checkbox" || type.v === "radio"));
};
const clicks = (h: { what: string; attrs: { name: string; e: Expr }[] }) => { const event = eventOf(h.what); return CLICKS.has(event) || event === "change" && !leaves(h); };
const isHandler = (attr: string) => /^on[A-Z:]/.test(attr) || attr === "ref";                // SC-4; `ref`: called once with the element (07 §4)
/** G7: a dropped prop (`drops`) names `field`: itself, `*` any prop (a key the checker cannot read), `on*` any handler (props spread on an element) */
const dropMatches = (d: string, field: string) => d === field || d === "*" || (d === "on*" && field !== "ref" && isHandler(field));
/** G7: a dropped prop is a path of steps joined by `.` (`h.click`: the prop h's field click); a step is a name, `*` or `on*`,
 *  and a pattern step may carry exceptions after `!` (`on*!onClick`: any handler but onClick, given after a spread). */
const segMatches = (seg: string, key: string) => { const [pat, ...exc] = seg.split("!"); return dropMatches(pat, key) && !exc.includes(key); };
/** G7: a step once `given` (fields given after a spread, keys a destructuring names) override it: a name they hold is gone,
 *  a pattern excepts the names it would match. A name the path text cannot hold (`.`, `!`, `*`) excepts nothing. */
const segWithout = (seg: string, given: Iterable<string>): string | undefined => {
  const [pat, ...exc] = seg.split("!"), all = [...given];
  if (!pat.includes("*")) return all.includes(pat) ? undefined : seg;
  const more = all.filter(g => !/[.!*]/.test(g) && dropMatches(pat, g) && !exc.includes(g));
  return more.length ? [pat, ...[...exc, ...new Set(more)].sort()].join("!") : seg;
};
/** G7: a key as a step: a key the path text cannot hold is any key. */
const segKey = (k: string) => /[.!*]/.test(k) || !k ? "*" : k;
/** G7: a parameter of a closure the search enters: it shadows what the closure's surroundings name, and answers nothing known. */
const OPAQUE: Expr = { k: "id", name: "" };
/** R-f-6a: the paths under which a value holds a function that can reject, itself apart, the first 32. The crate's `held_rejections`. */
const heldRejections = (v: V.Value, at: string[] = [], out: string[][] = []): string[][] => {
  if (at.length < 8) for (const [k, f] of V.members(v)) {
    if (out.length >= 32) break;
    if (valueRejects(f, [])) out.push([...at, k]);
    heldRejections(f, [...at, k], out);
  }
  return out;
};
/** R-f-6a: `**`, last in a path: what is there, and whatever it holds. */
const ALL = "**";
/** Why a function given to a position that calls it, and goes on, is refused. */
const LOST = "calls it where nothing awaits what it answers";
const steps = (d: string): string[] => d ? d.split(".") : [];
/** What a path leaves once `at` is read from it; `at` may name a step the checker cannot read (`*`). */
const segUnder = (path: string[], at: string[]): string[] | undefined => {
  for (const [i, k] of at.entries()) {
    if (i >= path.length) return undefined;
    if (path[i] === ALL) return [ALL];
    if (!(k.includes("*") || segMatches(path[i], k))) return undefined;
  }
  return path.slice(at.length);
};
const order = (a: string[], b: string[]): number => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return a.length - b.length; };
/** `path`, unless a search has been there: what leaves keys out (`*!a!b`) is covered by what does not, and stands for it once
 *  there are many (a chain of copies and choices leaves out one set of keys for each way through it). The crate's `new_path`. */
const newPath = (been: Set<string>, path: string[]): string[] | undefined => {
  const wide = path.map(s => s.split("!")[0]);
  if (been.has(wide.join("."))) return undefined;
  const p = been.size < 8 ? path : wide, key = p.join(".");
  if (been.has(key)) return undefined;
  been.add(key); return p;
};
/** Paths, sorted, without those another takes in (`options.*` beside `options.**`). */
const widest = (ds: string[]): string[] => {
  const within = (d: string[], by: string[]): boolean => by.length === 0 ? d.length === 0 : by[0] === ALL || (d.length > 0 && (by[0] === d[0] || (by[0] === "*" && d[0] !== ALL)) && within(d.slice(1), by.slice(1)));
  const all = ds.map(steps);
  return ds.filter((_, i) => !all.some((by, j) => j !== i && within(all[i], by))).sort();
};
/** Whether what stands at `at` is among what a path names. */
const segMeets = (path: string[], at: string[]): boolean => { const r = segUnder(path, at); return !!r && (!r.length || r[0] === ALL); };
/** Everything but the paths a position handles; what a function that is handled carries as fields of its own is not followed. */
const segRest = (handled: string[][]): string[][] => {
  if (handled.some(p => !p.length)) return [];
  if (!handled.length) return [[ALL]];
  const names = new Set(handled.map(p => p[0])), out: string[][] = [[]];
  if (!names.has("*")) out.push([segWithout("*", names)!, ALL]);
  for (const n of names) for (const p of segRest(handled.filter(p => p[0] === n || p[0] === "*").map(p => p.slice(1)))) out.push([n, ...p]);
  return out;
};
/** What a search reached instead of a function: the value of a component's prop (comp), or of a parameter (frame, i). */
type Reached = { comp?: Region; frame?: Frame; i: number; field: string; line: number };
/** A path of a prop's or a parameter's value that a position may leave unhandled, and why. but: the function whose own answer it is. */
type Lost = { path: string[]; why: string; but?: Frame };
/** What the function a search has entered was given: a call's arguments, or a list's items. */
type Entered = { frame: Frame; env: Env; e: Expr; args?: Expr[]; turns?: Turns };
/** G7: whether a value summary at `path` (steps as in `segMatches`) is an action that declares `rejects(…)`. */
const valueRejects = (v: V.Value, path: string[]): boolean => {
  if (path[0] === ALL) return heldRejections(v).length > 0 || valueRejects(v, []);
  if (!path.length) return v.effect === "action" && !!v.rejects?.length || !!v.rejecting || !!v.result?.rejected;
  const [seg, ...rest] = path;
  if (!seg.includes("*")) return valueRejects(V.select(v, seg), rest);
  return V.members(v).some(([k, f]) => (k === "*" || segMatches(seg, k)) && valueRejects(f, rest));
};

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
  draft?: string;                      // MO-8l: a JS component's root declared by a generated draft: its package's specifier
  sig?: CompSig;                       // an imported component's root: its signature stands in for its body (MO-3)
  key?: string;                        // E-5a: a component root's identity across modules (`file#name`), for what its props are given
};
// ---------------------------------------------------------------- failures (R-f)
/** What a catch or a boundary discharges: named classes, or every failure. `Error` is the top: only "all" discharges it. */
type Catch = Set<string> | "all";
/** A read of a component's prop: its failures are the argument's, known only at each application (R-f-5). `pre`: catches already applied. */
type PropRef = { excluded?: string[]; comp: Region; field: string; pre: Catch[]; clicked?: true };
type Fails = { cls: Set<string>; props: PropRef[] };
/** \`of\`: the expression they are read from; \`kept\`: what a handler or an action can meet reading them (R-f-6). */
type FailsT = (() => Fails) & { of?: { e: Expr; env: Env }; kept?: () => Fails };
/** Who reads: what the page shows; a handler or an action, now, which runs no closure it only hands on; or an equation one of
 *  those reads. The crate's \`When\`. */
type When = "shown" | "acting" | "clicked" | "kept";   // clicked: R-f-6 (2026-12-22), an action, before its first `await`, that only element handlers start
/** What a seed peeks (seeds.rs \`Root\`): a name that may fail, or a field of the props. */
type Root = { s: Sym; field?: string };
const sameRoot = (a: Root, b: Root) => a.s === b.s && a.field === b.field;
/** One step on the way up from a read: what it discharges — failures (`f`: a boundary or a catch) and provisions (`p`). */
type Step = { f?: Catch; p?: Catch };
/** Where a prop goes once read: up to the component's root (`term` null) or out of an action (an error). */
type PFEntry = { chain: Step[]; term: null | { line: number; name: string; clicked?: true } };
const caught = (c: Catch, cls: string) => c === "all" || (cls !== "Error" && c.has(cls));
const escF = (chain: Step[], cls: string) => !chain.some(s => s.f && caught(s.f, cls));
const escP = (chain: Step[], name: string) => !chain.some(s => s.p && (s.p === "all" || s.p.has(name === FIRST ? HOLD : name)));
/** RG-2e: a draft a component keeps while its props move on: the source, what of the props it starts from (none: what is typed
 *  in it), each read of the props it is used beside with the props that read comes from (none: not known which), and the
 *  component it is in where that is not the one the row is of. */
export type Draft = [name: string, seed: string, uses: [string, ...string[]][], inner?: string];
/** The props' name, and the equations that read them, each with the props it reads. */
type PropReads = Map<string, string[] | undefined>;
/** What `x` reads of the props, by its text, and every name it reads; what it calls is no read of data. */
function givenReads(x: Expr | Stmt, given: PropReads, props: Map<string, string[]>, names: Set<string>): void {
  const p = x.k === "id" ? { root: x.name, path: [] } : fieldPath(x as Expr);
  if (p) { names.add(p.root); if (given.has(p.root)) props.set(show(x as Expr), given.get(p.root) ?? (p.path[0] === undefined ? [] : [p.path[0]])); }
  else if (x.k === "call" && (x.f.k === "id" || fieldPath(x.f))) x.args.forEach(a => givenReads(a, given, props, names));
  else subExprs(x as Expr).forEach(y => givenReads(y, given, props, names));
}
function givenNames(d: Extract<Decl, { k: "component" }>): PropReads {
  const given: PropReads = new Map([[d.props, undefined]]);
  for (const x of d.decls) if (x.k === "eq") {
    const ns = new Set<string>(); readsOutsidePeek(x.e, ns); if (![...ns].some(n => given.has(n))) continue;
    const from = new Map<string, string[]>(); givenReads(x.e, given, from, new Set());
    const fs = [...from.values()]; given.set(x.name, fs.length && fs.every(f => f.length) ? [...new Set(fs.flat())] : []);
  }
  return given;
}
/** What `e` takes of the props once, `peek(props.…)`, as it is evaluated: not in a closure it makes. */
function peeked(e: Expr, given: PropReads, seed: Map<string, string[]>): void {
  if (e.k === "peek") givenReads(e.e, given, seed, new Set());
  else if (e.k !== "fn") subExprs(e).forEach(x => peeked(x, given, seed));
}
/** The last name of a path that says which entity it is about. */
const NAMES_ENTITY = /(^|\.)(id|key|slug|uuid)$|(Id|ID|Slug|Uuid)$/;
const TYPED = /\b(currentTarget|target)\.value\b/;
/** RG-2e: the drafts a component keeps, by its text: a source it writes and no effect does, that either starts from a prop
 *  (`peek`) or holds what an event brought, and that an action or a closure uses beside another read of the props. One that
 *  starts from no prop counts only where what is done names an entity: `send(props.id, draft)`. So does what a call made
 *  with such a prop, `form = createForm({ initial: peek(props.note) })`, that no effect touches. */
function draftsOf(d: Extract<Decl, { k: "component" }>, given: PropReads): Draft[] {
  const runs: { run: (Expr | Stmt)[]; acts: boolean }[] = [], settles = new Set<string>(), written = new Set<string>(), typed = new Set<string>(), handlers = new Map<object, string[]>(), reset = new Set<string>();
  const visit = (x: unknown, effect = false, event: string[] = []): void => {
    if (!x || typeof x !== "object") return;
    const n = x as { k?: string; stmts?: Stmt[]; body: unknown; params?: string[]; target?: { name: string }; e?: Expr; attrs?: { name: string; e: Expr }[] };
    if (n.k === "write") {
      const names = new Set<string>(); if (n.e) givenReads(n.e, given, new Map(), names);
      (effect ? settles : written).add(n.target!.name);
      if (!effect && n.e && (TYPED.test(show(n.e)) || event.some(p => names.has(p)))) typed.add(n.target!.name);
    }
    if (n.k === "effect" && Array.isArray(n.body)) (n.body as Stmt[]).forEach(y => givenReads(y, given, new Map(), reset));
    if (n.k === "el") for (const a of n.attrs!) if (/^on[A-Z]/.test(a.name) && a.e.k === "fn") handlers.set(a.e, a.e.params);
    if (n.k === "action" && Array.isArray(n.body)) runs.push({ run: n.body as Stmt[], acts: true });
    else if (n.k === "fn" && !("decls" in n)) runs.push({ run: n.stmts ?? [n.body as Expr], acts: handlers.has(n) });
    const inside = handlers.get(n) ?? event;
    Object.values(x).forEach(y => visit(y, effect || n.k === "effect", inside));
  };
  visit(d.decls); visit(d.view);
  const used = runs.map(({ run, acts }) => { const props = new Map<string, string[]>(), names = new Set<string>(); run.forEach(y => givenReads(y, given, props, names)); return { props, names, acts }; });
  return d.decls.flatMap((x): Draft[] => {
    const seed = new Map<string, string[]>(), made = x.k === "eq" && x.e.k === "call" ? x.e : undefined;
    if (made && x.k === "eq") { if (!reset.has(x.name)) made.args.forEach(a => peeked(a, given, seed)); if (!seed.size) return []; }
    else {
      if (x.k !== "source" || x.question || !written.has(x.name) || settles.has(x.name)) return [];
      if (x.init.k === "peek") givenReads(x.init.e, given, seed, new Set());
      if (!seed.size && !typed.has(x.name)) return [];
    }
    const uses = new Map<string, string[]>(), any = !made && seed.size > 0;
    for (const r of used) if (r.names.has(x.name) && (seed.size || r.acts)) for (const [path, fields] of r.props) if (!seed.has(path) && (any || NAMES_ENTITY.test(path)) && !uses.has(path)) uses.set(path, fields);
    return uses.size ? [[x.name, [...seed.keys()][0] ?? "", [...uses].map(([p, fs]) => [p, ...fs])]] : [];
  });
}
/** AC-4: what `refresh` takes by the function that asks. */
/** AC-4b: the declared questions something asks, and those it puts out of date. */
type Rows = { asks: Set<string>; updates: Set<string> };
const noRows = (): Rows => ({ asks: new Set(), updates: new Set() });
const addRows = (to: Rows, from: Rows) => { if (to === from) return; for (const k of from.asks) to.asks.add(k); for (const k of from.updates) to.updates.add(k); };
const LOADERS = new Set(["import", "fn", "server"]);
/** AC-4b (2026-12-23): what one run of a component does with what it is given: the props it calls, the declared questions it
 *  puts out of date (each with the command that does), those it asks again (`*`: something not read), and whether it uses what a
 *  command answered. */
export type PropRun = { calls: string[]; updates?: [string, string][]; asks?: string[]; used?: true };
/** What put a question out of date. to: the prop it is given as; here: a closure of this module that is given does it. */
type Old = { by: string; line: number; env?: Env; to?: { tag: string; prop: string }; here?: true };
/** acts: the runs of the actions it calls or hands on, by number. */
type Does = { calls: Set<string>; asks: Set<string>; acts: Set<number>; updates: Map<string, Old>; used: boolean };
/** Each question of the module, with the declared ones it asks. */
type Answers = () => [Sym, Set<string>][];
/** What an action not read here may write: anything it was given where it was made, and what only its module names. */
type Far = { any: boolean; given: Set<Sym> };
const noFar = (): Far => ({ any: false, given: new Set() });
const noDoes = (): Does => ({ calls: new Set(), asks: new Set(), acts: new Set(), updates: new Map(), used: false });
/** `save` of `props.save`. */
const propOf = (e: Expr, env: Env): string | undefined => e.k === "member" && e.o.k === "id" && env.lookup(e.o.name)?.kind === "props" ? e.p : undefined;
/** MO-3: an exported component as an importer sees it — what escapes its root, the provisions it needs from above, and per prop
 *  what it discharges on every path from its reads (`f`, `p`), and what an action reading it catches. */
type RenderProp = { render: true; optional: boolean; plain: boolean };
/** RG-4e: a prop typed `Component` has two entries: `icon`, reading which component it is, and `<icon>`, applying it: what the
 *  given component lets out goes where the prop is applied, which is not everywhere it is read. */
type ComponentPart = { name: string; env: Env } | { comp: Region; field: string };   // one component a value may be: named, or given to a prop
const componentSlot = (field: string) => `<${field}>`;
export type TypeViews = { render: boolean; plain: boolean; slots: [string, Omit<RenderProp, "render">][]; data?: string[]; component?: true };   // data: C-3, O-4b (2026-12-18, follow-ups 3), a value of it holds no function (`TypeScope.data`); 2026-12-19: its fields (`id`, `due?`) or literals (`=a`); component: RG-4e, a value of it is a component; its fields that are one are slots named `<icon>`
export type CompSig = { runs?: PropRun[]; drafts?: Draft[]; changes?: P.Crossing[]; gives?: [string, P.State][]; borrows?: string[][]; calls?: string[][]; drops?: string[]; nowait?: string[][]; pends?: [string, string, ...string[]][]; providedAwaits?: string[][]; forwards?: [string[], string[]][]; providedActions?: string[][]; providedIo?: string[][]; made?: boolean; outlet?: boolean; own: { cls: string; what: string; at?: string }[]; requires: string[]; readers?: Record<string, string>; props: Record<string, { f: Catch; p: Catch; rendered: boolean; syncResult?: boolean; action?: { f: Catch; name: string; clicked?: true }; component?: boolean; render?: boolean; optional?: boolean; plain?: boolean; callback?: boolean; pure?: boolean; renders?: boolean; takes?: [string, boolean, string[]][] }>; shape?: Shape; stored?: Record<string, string[]>; lends?: Record<string, number[]> };   // shape: SV-7d; stored: O-3, a prop the component stores where it outlives it ("module", or a provision's key)
const noFails = (): Fails => ({ cls: new Set(), props: [] });
/** A context key (`file#name`, `@n` for one declared in a block) → its name. */
export const keyName = (k: string) => k.split("#").pop()!.replace(/@\d+$/, "");
const addF = (a: Fails, b: Fails) => { for (const x of b.cls) a.cls.add(x); a.props.push(...b.props); return a; };
const catchOf = (classes?: string[]): Catch => classes ? new Set(classes) : "all";
const classKey = (env: Env, n: string) => env.lookup(n)?.errorKey ?? n;
/** EF-5's cleanup shapes: a `return` of a closure anywhere in the body, a closure as its last expression, or an expression body that is one. */
function returnsClosure(f: Extract<Expr, { k: "fn" }>): boolean {
  const inStmts = (ss: Stmt[]): boolean => ss.some(s => (s.k === "return" && s.e?.k === "fn") || (s.k === "sif" && (inStmts(s.t) || inStmts(s.f))) || (s.k === "for" && inStmts(s.body)) || (s.k === "try" && (inStmts(s.body) || inStmts(s.handler ?? []) || inStmts(s.fin ?? []))));
  if (!f.stmts) return f.body.k === "fn";
  const last = f.stmts[f.stmts.length - 1];
  return inStmts(f.stmts) || (last?.k === "expr" && last.e.k === "fn");
}
/** EF-5: what an apply block's body answers for its cleanup: each `return`, and a closure as its last statement. */
function cleanups(ss: Stmt[]): Expr[] {
  const out: Expr[] = [], go = (ss: Stmt[]): void => { for (const s of ss) {
    if (s.k === "return" && s.e) out.push(s.e);
    else if (s.k === "sif") { go(s.t); go(s.f); }
    else if (s.k === "for") go(s.body);
    else if (s.k === "try") { go(s.body); go(s.handler ?? []); go(s.fin ?? []); }
  } };
  go(ss);
  const last = ss.at(-1);
  if (last?.k === "expr" && last.e.k === "fn") out.push(last.e);
  return out;
}
// The interpreter retains the last evaluated expression on each
// fall-through path. A later expression replaces it. An empty branch
// or a loop with no turns may leave it in place.
function implicitCleanups(ss: Stmt[]): Expr[] {
  const out: Expr[] = [];
  function tails(body: Stmt[]): boolean {
    for (let i = body.length - 1; i >= 0; i--) {
      const s = body[i];
      if (s.k === "expr") { out.push(s.e); return false; }
      if (s.k === "return" || s.k === "throw") return false;
      if (s.k === "sif") {
        const pass = tails(s.t);
        if (!tails(s.f) && !pass) return false;
      }
      if (s.k === "for") tails(s.body);
      if (s.k === "try") {
        if (!tails(s.fin ?? [])) return false;
        const pass = tails(s.body);
        if (!(s.handler && tails(s.handler)) && !pass) return false;
      }
    }
    return true;
  }
  const last = ss.at(-1);
  if (!(last?.k === "expr" && last.e.k === "fn")) tails(ss);
  return out;
}
/** A closure whose body makes another closure (O-3: what calling it returns may hold one). */
function containsFn(f: Extract<Expr, { k: "fn" }>): boolean {
  const any = (v: unknown): boolean => !!v && typeof v === "object" && (Array.isArray(v) ? v.some(any) : ((v as { k?: string }).k === "fn" || Object.values(v as object).some(any)));
  return any(f.body) || any(f.stmts ?? []);
}
/** A short rendering of an expression, for messages. */
export function show(e: Expr): string {
  switch (e.k) {
    case "lit": return JSON.stringify(e.v); case "id": return e.name; case "member": return `${show(e.o)}.${e.p}`;
    case "call": return `${show(e.f)}(…)`; case "await": return `await ${show(e.e)}`; case "latest": return `latest ${show(e.e)}`;
    case "peek": return `peek ${show(e.e)}`; case "throw": return `throw ${show(e.e)}`; case "index": return `${show(e.o)}[…]`;
    case "use": return `use ${e.name}`; case "catch": return `${show(e.e)} catch …`; case "tpl": return "`…`"; case "bin": return `${show(e.l)} ${e.op} ${show(e.r)}`; case "if": return `${show(e.c)} ? … : …`;
    default: return "…";
  }
}
/** MO-12e: what a call gives at a parameter a conditional need names: a value, maybe nothing, or the calling fn's own optional
 *  parameter passed on (its fn and name). */
type Given = "maybe" | "value" | [Sym, string];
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
  callIo?: boolean;                    // MO-8g: a declared JS value — reading it is not io, calling it is (R-io-4)
  answerTy?: string;                   // W-1b: what a declared JS fn answers, as written
  iterOf?: { e: Expr; env: Env };
  openResult?: boolean;
  declaredFn?: boolean;                // (2026-12-15) a JS row's `export fn`: surely a function, there
  borrows?: string[][];
  param?: boolean;                     // a fn's parameter: never a write target (O-4)
  instantiating?: boolean;             // fn with ref params or declarations (E-9)
  params?: Param[];
  arity?: [number, number];            // an action's required and total parameters (AC-1f)
  captures?: Sym[];                    // a value holding a closure: the reactive names it captured (O-3)
  retCaptures?: Sym[];                 // what calling that value can return holding (O-3)
  propOf?: { comp: Region; field: string };   // O-3: not a name but a prop's argument, stored — its captures are the caller's ("*": all of props)
  paramIx?: number;                    // O-4a: a parameter's position in its fn, action or closure
  keepOf?: { keeper: Keeper; at: V.At };   // O-4a: not a name but a parameter (2026-12-19: or a part of one), stored — what its callers pass is kept there
  sigKeeps?: V.At[];                   // O-4a: an imported fn or action: the argument positions its signature says it keeps beyond the call
  awaits?: boolean;                    // AC-1h: an action whose launch holds its caller's writes until its work ends (it awaits, or launches one that does)
  strays?: boolean;                    // AC-1h (2026-12-22): an action that awaits also starts work its promise does not wait for
  joins?: string[];                    // AC-1h (2026-12-22): the sources an action that does not await writes or guesses, in its caller's change
  nowait?: number[];                   // AC-1h: an action's parameters it calls where its writes may be held: an argument there may not be an action that awaits
  sigAccepts?: [number, string[]][];   // R-f-6a: the paths into an imported fn's or action's parameters where a function that rejects may be given
  sigAnswers?: [number, string[]][];   // … and those of them whose answer is its own
  actDecl?: Extract<Decl, { k: "action" }>;   // R-f-6a: an action's declaration, whose parameters its body uses
  sigWrites?: string[];
  sigStores?: [V.At, string[]][];      // IO-2 (2026-12-21): an imported action's, where it stores its arguments (`stores(…)`)
  answersData?: boolean; // (2026-12-21) an imported fn declared, in its own module, to answer data (`ExportSig` fn's `answersData`)
  sigData?: number[];    // C-3, O-4b (2026-12-18, follow-ups 3): an imported fn's or action's parameter positions declared as data (\`data(…)\`); set (even empty) on every import
  state?: P.State;       // AC-1d (2026-12-23): of an import, where it stands in its module's state and what a call writes and reads there (`state(…)`)
  sigInvokes?: V.At[];   // C-3 (2026-12-17): an action's parameter positions it calls before its call ends (its body's, computed by `reachCalls`, or an import's signature, `invokes(…)`)
  row?: string;            // AC-4b: a declared JS function, by its file and name: one, however many modules import it
  page?: string[];         // SF-3: an imported fn: what of its module's page a call of it reaches that `state` does not say
  updates?: string[];      // AC-4b: the rows whose answers a call of it may put out of date
  asks?: string[];         // AC-4b: an imported fn or server fn: the rows a call of it asks, `*` for what its module does not read
  serverBody?: { body: Stmt[]; env: Env };
  sigRelays?: V.Relay[];   // O-4b: an imported fn or action: [r, p, a], it calls its parameter r with its parameter a at position p
  mapsRecords?: boolean;               // an unkeyed equation that maps into fresh records (ST-4b)
  rows?: () => Set<string>;            // inferred rows of its value (R-13)
  comp?: Extract<Decl, { k: "component" }>;
  expr?: Expr; env?: Env;              // an equation's (or a question source's) expression and the scope it reads in — C-3
  compRegion?: Region; compEnv?: Env;   // a component: its root region, and the scope its body names from
  failsT?: FailsT;                // R-f-2: the failures of its value (an equation, a question source) or of a call (a fn)
  fnTail?: Expr; fnEnv?: Env;          // a fn: its result, for what an `await` of a call to it rejects with
  returnsPromise?: boolean;
  waits?: number[];                    // R-io-5b: the arguments a declared JS function takes as a list of promises (`Promise<T>[]`): it waits for them
  rejects?: Set<string>;               // an import: what its promises reject with (R-f-8)
  imported?: string;                   // a source imported from an .rx module: read-only here (MO-2)
  fromModule?: string;                 // MO-11o: an equation or source imported from this .rx module
  ctx?: { key: string; source: boolean; dflt: boolean; state?: P.State; contract: { rows: Set<string>; fails: Set<string> } | null };   // state (R-f-6): of an import, what every provision of it gives that cannot reject
  side?: "server" | "client";          // 12 SF-5: JS that runs on one side only
  ioVia?: string;                      // 12 SF-1: a server fn that is io — the call in its body that makes it so
  serverRejects?: () => Set<string>;   // SF-6b: what a call's promise rejects with — its body's failures, and Error (transit)
  foreign?: ForeignShape;                     // MO-10: a declared JS primitive (a fn) or an instance of one (an equation): what its result is
  borrowed?: string;                  // W-1a: the original value behind a callback parameter
  rowOf?: { e: Expr; env: Env };       // E-5a: a `for` row's binding — the list it is a row of
  viaField?: boolean;                  // RFC 14: bound from a field of an instance (`w = size.width`), which tracks (MO-10b)
  reader?: boolean;                    // MO-10d: bound from a foreign accessor — it may hold, as a question's reader does
  cbs?: ([boolean, string[]] | null)[];   // MO-10g: where a declared JS fn takes callbacks
  keys?: ([boolean, string[]] | null)[];   // MO-10l: a declared JS fn's arguments that identify cached work (`key T`)
  keyed?: ([boolean, string[]] | null)[];  // MO-10l: ...and the work cached under them (`keyed`)
  held?: [string, boolean, string[]][];   // MO-10f: a JS fn's result fields that may hold or fail (field, holds, classes); on a binding of its result too
  needs?: string[];                    // MO-12b: the JS contexts a declared hook reads (keys) — a use at each call
  gives?: string[];                    // MO-12c: the JS contexts a declared factory's component provides to what it renders
  readBinding?: string;                  // original name for the local read assertion in a diagnostic
  generated?: string;                  // MO-8l: a JS fn declared by a generated draft (node_modules/.rx-types): its package's specifier
  rejectsDeclared?: boolean;           // R-f-6 (2026-12-14): a JS fn whose row declares `rejects(…)` itself: dropping its promise is REJECTION_DROPPED, as for an action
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
  records?: string[][];              // W-1a: proven record paths on an imported value
  lists?: ("return" | number)[];        // W-1b: a new outer list and the arguments the caller may lend
  sigMutates?: V.At[];               // W-1a (2026-12-15): an imported .rx fn's parameters its body changes in place (its signature's `mutates`)
  manualHost?: boolean;  // an io host setup with a cleanup result
  noncallable?: boolean; // a declared constant that cannot be a callback
  updater?: number[];                  // MO-10i (2026-11-22): a closure bound to this name that is used only as the callback of a function that hands it a draft: the parameter positions that are drafts
  retNothing?: true;                   // MO-12e: a declared JS fn whose result type admits nothing (`Client | undefined`)
  retTy?: string;                      // MO-10k: a declared JS fn's result type as written (rows and `ref` taken out), and on a binding of its result or of a part of it, that part's: the closed set of what the value answers (`tyStep`)                  // E-10 (RFC 14, bounded): a primitive's declared methods(…), and on an instance it made, its own
  localRenders?: boolean;              // MO-11l (revised 2026-11-21): components `renders` checked where this was bound — it may not travel
  outlet?: boolean;                    // MO-11p: a JS component that renders, where it is written, what nests under its component
  carriedExpr?: { e: Expr; env: Env };   // MO-11o: every equation's expression, looked through for what it carries
  val?: { e: Expr; env: Env };          // MO-10k: the expression a name is bound to — an equation's, a local's
  writes?: { e: Expr; env: Env; path?: (string | null)[]; init?: true }[];     // G7: a source's writes (`h := { click: save }`, `h := o => …`, `h.click := …`; `path`: the field written, null a key the checker cannot read): what it may hold after its first value
  srcs?: { e: Expr; env: Env }[];       // MO-10k: what else a name's value may come from — a closure's parameter: the call's other arguments and its receiver; a loop's variable: what it loops over; an effect's `$n`: its input
  paramOf?: Sym;                        // MO-10k: a parameter of an `.rx` fn or an action of this module: that name, whose calls' arguments it may be
  itemOf?: { e: Expr; env: Env };       // (2026-12-18, follow-ups 3) the first parameter of a list method's callback: the list it is called on (MO-10k)
  ofFn?: Expr;                          // MO-10k: a closure literal's parameter: that closure (the name it is bound to, if any, is fnOwner's)
  callArgs?: { e: Expr; env: Env; ix: number }[];   // MO-10k: on such a name, every argument its calls in this module pass
  retFlows?: { names: Set<string>; env: Env };   // MO-10k: what an `.rx` fn or an action of this module may give back: the names its result mentions, in its scope
  canFail?: boolean;                    // MO-11l: an `.rx` fn of another module whose signature says it can fail (a failure carries what it was thrown with)
  rendersRoot?: boolean;               // MO-11n: renders(root), under a root of the library's own
  carries?: string[];                  // MO-11n: renders(root, ctx…): the JS contexts (keys) it provides inside that root
  renders?: boolean;                   // MO-11l: a declared JS fn that renders the components in its arguments where its result is bound
  nests?: { kids: string; inside: string };   // MO-11i: how a declared factory nests what it is given
  factory?: { args: Expr[]; env: Env; values?: string[]; nests?: { kids: string; inside: string }; exported?: Sym; here?: boolean; root?: boolean; carries?: string[] };   // here: MO-11l, applied where the result is bound   // MO-11f; exported: MO-11j, the component an importer sees: a component a JS factory made — the call's arguments, and the components in them
  origin?: string;
  errorKey?: string;
  exportFixed?: boolean;               // E-5a (2026-12-14): an .rx import whose signature says it never changes (`fixed`)
  exportKey?: string;                  // E-5a: an .rx import's `file#name`, whose changing the whole-program pass knows
  noProps?: string;                    // RG-4b: the props of `component C()`, which declares none — C's name: reading them is UNBOUND
  fnDecl?: Extract<Decl, { k: "fn" }>; declEnv?: Env;   // a fn's declaration and the scope it names from (SF-3: what it reaches)   // a context (RG-7): its identity, whether it carries a source, and its declared rows (null: inferred from its provisions)
};
/** O-4a: what keeps a parameter: a named fn or action of this module, or a closure literal. */
type Keeper = Sym | Expr;
// `seen`: the functions and callback parameters being read; `eqs`: the equations read, what one holds and what calling it
// answers; `asked`: the closures written in place whose answer is being read; `sources`: the sources read, each at its path.
type CaptureWalk = { seen: Set<Sym>; eqs: [Set<Sym>, Set<Sym>]; done: [Set<Sym>, Set<Sym>]; asked: Expr[]; sources: Map<Sym, Set<string>>; cuts: number };
const captureWalk = (): CaptureWalk => ({ seen: new Set(), eqs: [new Set(), new Set()], done: [new Set(), new Set()], asked: [], sources: new Map(), cuts: 0 });
/** An expression looked into for a function (`mayHold`): what an updater answers, and past a declared type or not. */
type HeldLook = { e: Expr; env: Env; updater: boolean; checked: boolean };
/** O-4a: who a call reaches, for what it keeps. */
/** O-4b: what a relay hands its receiver: one of its own parameters, a name of its region, another keeper's parameter, a prop. */
type Src = { param: V.At } | { name: Sym } | { keep: Keeper; at: V.At } | { prop: Region; field: string };
type Callee = { opaque: true } | { keeper: Keeper } | { fixed: V.At[] } | { keeps: V.At[]; escapes: V.At[]; depth: number } | { prop: Region; field: string } | null;
/** One thing an expression may be at a field path: a parameter (at its own path), or an expression followed no further, with
 *  the rest of the path (its value is selected there). */
type Leaf = { e: Expr; env: Env; rest: string[]; param?: [Keeper, V.At] };
type CalledPart = [Expr, Env, string[]];
/** What running a body calls: parameters (its own and those of the callables around it), sources written by the functions it
 *  calls (`V.ANY_WRITE`: any), and the callables of this module it calls. Each by its key. */
type CallsOf = { params: Map<string, [Keeper, V.At]>; writes: Set<string>; calls: Set<Keeper> };
const nothingReached = (): CallsOf => ({ params: new Map(), writes: new Set(), calls: new Set() });
/** A run's transitive writes and the runs to visit for local diagnostics. */
type Settled = { writes: Set<string>; runs: number[] };
/** A callable's body, or an effect's apply block. */
type CalledBody = { owner?: Keeper; run?: number; roots: [(Expr | Stmt)[], Env][] };
/** The list methods that answer one of the list's items, and those that answer a list of them. */
const ITEM_OF = new Set(["find", "findLast", "at", "pop", "shift", "reduce", "reduceRight"]);
const ITEMS_OF = new Set(["filter", "slice", "concat", "reverse", "toReversed", "sort", "toSorted", "splice", "toSpliced", "with", "values", "flat"]);
/** Whether a list method's answer holds the list's items as they are. */
const holdsItems = (m: string): boolean => ITEM_OF.has(m) || ITEMS_OF.has(m) || m === "entries" || m === "valueOf";
/** The arguments a call gives at a position (`V.atPicks`), each with the path its callee goes on with; one after a spread may
 *  be at any position from it, and a spread's items too. */
function argsAt(args: Expr[], at: V.At): [Expr, string[]][] {
  const [from, on, path] = V.atPicks(at), k = args.findIndex(a => a.k === "spread"), spread = k < 0 ? args.length : k;
  return args.flatMap((a, i): [Expr, string[]][] => a.k === "spread" ? (on || from >= i ? [[a.e, ["*", ...path]]] : [])
    : i > spread ? (on || from >= spread ? [[a, path]] : []) : V.atTakes(at, i) ? [[a, path]] : []);
}
/** A value made from an export is not marked as one (`V.Value.any`). */
const notAny = ({ any: _, ...v }: V.Value): V.Value => v;
/** How a declared type is read as data (`shapes.ts`). */
const READABLE = "write that type so that it is read as data (primitives, lists and records of them, a record with a required field no function has), in this module, an `.rx` module or a relative TypeScript file";
/** `by`: the call, and the type written that may hold a function (`unfollowed`). */
const unknownWrite = (n: string, by: [string, string | undefined] | undefined): string => by?.[1] !== undefined
  ? `the apply block calls ${by[0]}(…), where a value of type \`${by[1]}\` may hold a function, for all the checker can read of that type, and the call may write ${n} read by its compute half — ${READABLE}, or call it from the event that changes ${n}`
  : `the apply block calls a function the checker cannot follow (one given from elsewhere, or past an analysis bound), which may write ${n} read by its compute half — call it from the event that changes ${n}, or give it a function written in this module`;
/** A source's own name, from its key. */
const lastName = (key: string): string => key.slice(Math.max(key.lastIndexOf("#"), key.lastIndexOf(".")) + 1);
/** An effect's apply block: its run, the sources its compute half reads, its inputs and where it is written. */
type Apply = { run: number; read: Set<Sym>; inputs: Expr[]; env: Env; line: number };

/** What of an argument is kept (a path in it), and where each. */
type KeptPaths = Map<string, [string[], Set<string>]>;
function keptAdd(m: KeptPaths, path: string[], ts: Iterable<string>): void {
  const key = JSON.stringify(path), had = m.get(key);
  if (had) for (const t of ts) had[1].add(t); else m.set(key, [path, new Set(ts)]);
}
/** In the crate's order. */
const keptSorted = (m: KeptPaths): [string[], Set<string>][] => [...m.values()].sort(([a], [b]) => V.atCmp([0, a], [0, b])).map(([p, ts]) => [p, new Set([...ts].sort())]);

function parameter(params: Param[] | undefined, i: number) {
  const last = params?.at(-1);
  return params?.[i] ?? (last?.rest ? last : undefined);
}
const reactiveKinds = new Set<SymKind>(["source", "eq", "props"]);

/** SC-2d: the list methods that answer items of the list they are called on, many or one; the members any string has. */
const SAME_ITEMS = new Set(["concat", "filter", "reverse", "slice", "sort", "splice", "toReversed", "toSorted", "toSpliced", "with"]);
const ONE_ITEM = new Set(["at", "find", "findLast", "pop", "shift"]);
const VALUE_MEMBERS = new Set(["at", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith", "includes", "indexOf", "lastIndexOf", "length", "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "slice", "split", "startsWith", "substring", "toFixed", "toLocaleLowerCase", "toLocaleString", "toLocaleUpperCase", "toLowerCase", "toPrecision", "toString", "toUpperCase", "trim", "trimEnd", "trimStart", "valueOf"]);

class Env {
  vars = new Map<string, Sym>(); parent: Env | null; region: Region;
  constructor(parent: Env | null, region: Region) { this.parent = parent; this.region = region; }
  lookup(n: string): Sym | undefined { return this.vars.get(n) ?? this.parent?.lookup(n); }
}
type Consumer = Region | Sym;
// Shared only within one inference. Summarizing the result and walking
// immediate calls often visit the same callee and its entire body.
class Inference extends Set<Sym> {
  snapshot = false; // E-4, E-10: resolve lexical inputs at the one-time read
  cache = new Map<Expr, { depth: number; value: V.Value }>();
  cycles = 0;   // summaries cut by a recursive reference (the crate's `Inference::cycles`)
  // C-3 (2026-12-18, follow-ups 2): reading what a source holds (\`heldValue\`): a parameter of \`params\`, the callable a part is
  // written in, is a place (\`args\`), whatever its kind; one of another callable is what it may be given (\`heldParam\`). A fn's
  // summary read on the way is read as anywhere else. The crate's \`Inference::held\`, \`::params\`.
  held = false;
  params?: Sym;
  answers = new Map<Sym, V.Value>();   // what an action answers, read once (the crate's \`Inference::functions\`, which holds it there)
  // Shared with each child inference during source discovery and iteration.
  heldMemo?: HeldGraph;
}
// Tarjan stack and reverse dependencies. Only complete components
// can enter the shared cache. See the crate's check/held.rs.
type HeldNode = {
  s: Sym; parts: HeldPart[]; index: number; low: number; active: boolean; cyclic: boolean;
  users: Set<HeldNode>; value: V.Value; seed?: V.Value;
};
class HeldGraph {
  nodes = new Map<Sym, HeldNode>();
  stack: HeldNode[] = [];
  current?: HeldNode;
}
// Field widening does not bound a chain of returned closures.
function fitsHeld(v: V.Value, budget = { left: V.CALL_LIMIT }, depth = 0): boolean {
  if (depth > INFER_LIMIT || !budget.left--) return false;
  return (v.fields ?? []).every(([, f]) => fitsHeld(f, budget, depth + 1))
    && (!v.result || fitsHeld(v.result, budget, depth + 1));
}
const symNumbers = new WeakMap<Sym, number>();
let nextSymNumber = 0;
const symNumber = (s: Sym): number => { let n = symNumbers.get(s); if (n === undefined) symNumbers.set(s, n = nextSymNumber++); return n; };
type HeldPart = { e: Expr; env: Env; path: string[]; init: boolean };
type PropUse = { steps: string[]; target?: never } | { target: [Consumer, string]; steps?: never };
type Ctx = { apply?: boolean; later?: boolean; scope: "reactive" | "imperative"; inFn?: boolean; carried?: boolean; inAction?: boolean; server?: boolean };   // carried: in the body of a fn or a closure, where a command it calls is its caller's to place (IO-2) — not in an equation of an instantiating fn, which computes as its caller's own do; server: inside a server function's body (12); apply: in an effect's apply block, at any depth; later: in a closure of it that may run after the effect's run

// ---------------------------------------------------------------- free names
/** C-3a: what a value written by an apply block is computed from — the names its expression reads, and the names it
 *  calls. Not what is under `peek(…)` (a reading said to be taken once), nor what a statement-bodied closure reads (it
 *  runs later, as an event of its own). */
export function writeReads(e: Expr, bound: Set<string>, names: Set<string>, callees: Set<string>): void {
  const go = (x: Expr) => writeReads(x, bound, names, callees);
  // Normalize dot and literal bracket reads. A dynamic index still
  // visits both the receiver and the expression computing the index.
  if (e.k === "member" || e.k === "index") {
    const field = fieldPath(e);
    if (field && field.path.every(p => p && /^[A-Za-z_$][\w$]*$/.test(p))) {
      if (!bound.has(field.root)) names.add([field.root, ...field.path].join("."));
      return;
    }
  }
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
    case "call": if (e.f.k === "id" && !bound.has(e.f.name)) callees.add(e.f.name); else if (e.f.k === "member" && e.f.o.k !== "id") go(e.f.o); else go(e.f); e.args.forEach(go); return;
    case "arr": e.items.forEach(go); return;
    case "rec": for (const f of e.fields) go("spread" in f ? f.spread : f.v); return;
    case "fn": if (!e.stmts) writeReads(e.body, new Set([...bound, ...e.params]), names, callees); return;
    case "catch": go(e.e); writeReads(e.alt, e.name ? new Set([...bound, e.name]) : bound, names, callees); return;
  }
}
/** For each statement of a block, whether the name it binds (a \`let\`'s) is free in the statements after it, as
 *  \`freeNamesStmts\` of the rest reads it: one backward pass, each statement's names read once with nothing bound around
 *  it. (2026-12-18, CP-9 cost) each \`let\` read the rest of its block anew: n²/2 statements. The crate's \`bound_used_after\`. */
function boundUsedAfter(ss: Stmt[]): boolean[] {
  const live = new Set<string>(), out = ss.map(() => false);
  for (let i = ss.length - 1; i >= 0; i--) {
    const s = ss[i];
    if (s.k === "let") { out[i] = live.has(s.name); live.delete(s.name); }
    freeNamesStmts([s], new Set(), live);
  }
  return out;
}
/** For each \`let\` of a block, whether the statements after it read its name, a chain of dead copies not counting (\`let b
 *  = a\` with \`b\` never read does not read \`a\`): one backward pass; the state past \`i\` is what a pass from the block's end
 *  reaches there. The crate's \`copies_used\`. */
function copiesUsed(ss: Stmt[]): boolean[] {
  const used = new Set<string>(), out = ss.map(() => false);
  for (let i = ss.length - 1; i >= 0; i--) {
    const next = ss[i];
    if (next.k === "let") { out[i] = used.has(next.name); if (next.e.k === "id" && !used.has(next.name)) continue; used.delete(next.name); }
    freeNamesStmts([next], new Set(), used);
  }
  return out;
}
/** MO-10k: the builtins that answer a primitive, whatever they are given */
/** MO-10k (ruled 2026-11-22): the names an expression's value may come from, **by mention**. One syntactic rule, no values
 *  followed: a value comes from the names written in the expression, except where what is written there cannot be handed
 *  on — an operand of an operator that makes a primitive (arithmetic, a comparison, `!`, `typeof`, a template), a
 *  condition, a key, the argument of a builtin that answers a primitive (`len`, `str`, `sum`, `every`, `indexOf`). A call
 *  is opaque: what it gives may be anything it was given (its callee, its arguments); a closure gives what it returns (its
 *  parameters give nothing by themselves: the call that hands them a value is where they are named). Names bound inside
 *  (`bound`) give nothing; a closure's own locals (`locals`) give what their values do. `use c` is written `use:c`, for
 *  the checks that must know a value came from where they cannot look. */
/** What an expression-bodied arrow calls as its body, `() => save()`, `() => ok && save()`: not what it is given. */
const tailCalls = (e: Extract<Expr, { k: "fn" }>): Expr[] => tailsOf(e).map(c => c.f);
function tailsOf(e: Extract<Expr, { k: "fn" }>): Extract<Expr, { k: "call" }>[] {
  const of = (x: Expr): Extract<Expr, { k: "call" }>[] => {
    if (x.k === "bin") return ["&&", "||", "??"].includes(x.op) ? [...of(x.l), ...of(x.r)] : [];
    if (x.k === "if") return [...of(x.t), ...of(x.f)];
    if (x.k !== "call") return [];
    let r = x.f; while (r.k === "member" || r.k === "index") r = r.o;
    return r.k === "id" && !e.params.includes(r.name) ? [x] : [];
  };
  return of(e.body);
}
// E-9: a calculation uses local equations as intermediates. Publishing
// an accessor, live record or closure still makes an instance.
function calculation(d: Extract<Decl, { k: "fn" }>): boolean {
  const tail = d.tail;
  if (d.row || !d.decls.length || d.params.some(p => p.ref)
      || tail.k === "id" && d.decls.some(x => "name" in x && x.name === tail.name)
      || tail.k === "fn"
      || d.decls.some(x => x.k !== "eq" || x.key || x.deferred || x.perRow)) return false;
  return !/"k":"(pre|use|await|pending|latest|peek|draft|serverfn)"/.test(JSON.stringify(d));
}
/** Where a name is written as a call's whole argument: `f(x)` gives `x → (f, 0)`. Read off the module's tree as data, so it
 *  sees every call, in every view, handler and statement. */
export function argCalls(v: unknown, out: Map<string, [string, number][]>, possible?: Set<Expr>): void {
  if (Array.isArray(v)) { for (const x of v) argCalls(x, out, possible); return; }
  if (!v || typeof v !== "object") return;
  const o = v as { k?: string; f?: { k?: string; name?: string }; args?: { k?: string; name?: string }[] };
  if (o.k === "call" && o.f?.k === "id" && typeof o.f.name === "string" && Array.isArray(o.args)) o.args.forEach((a, i) => { if (a?.k === "id" && typeof a.name === "string") { let xs = out.get(a.name); if (!xs) { xs = []; out.set(a.name, xs); } xs.push([o.f!.name!, i]); } });
  if (possible && o.k === "fn" && "decls" in v) {
    const d = v as Extract<Decl, { k: "fn" }>;
    if (calculation(d)) possible.add(d.tail);
  }
  for (const x of Object.values(v)) argCalls(x, out, possible);
}
/** What a module does with its names: those it uses whole (`c`, `save("a")`, an export), and the fields it takes of any. */
export function mentions(v: unknown, whole: Set<string>, fields: Set<string>): void {
  if (Array.isArray(v)) { for (const x of v) mentions(x, whole, fields); return; }
  if (!v || typeof v !== "object") return;
  const e = v as Expr, lit = e.k === "index" && e.i.k === "lit" ? e.i.v : undefined;
  if ((v as { exported?: boolean }).exported && "name" in v) whole.add(String(v.name));
  if (e.k === "id") whole.add(e.name);
  else if (e.k === "member" || typeof lit === "string" || typeof lit === "number") {
    const o = e as { o: Expr; p?: string }; fields.add(o.p ?? String(lit)); if (o.o.k !== "id") mentions(o.o, whole, fields);
  } else for (const x of Object.values(v)) mentions(x, whole, fields);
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
const { DRAFT_CALLBACKS, collectionMethod } = V;
/** (2026-12-21) list methods whose answer is made of the list's own items, or is a scalar: called on data, they answer data
 *  (`dataExpr`). `concat` and `with` add their arguments, which must be data too. The crate's `DATA_ITEMS`. */
const DATA_ITEMS = new Set(["filter", "slice", "find", "findLast", "at", "toReversed", "toSorted", "reverse", "sort", "concat", "with", "flat", "some", "every", "findIndex", "findLastIndex", "indexOf", "lastIndexOf", "includes", "join"]);
/** (2026-12-21) CSS-1: a \`<style>\` whose text starts with \`{\` (JSX's \`<style>{\`…\`}</style>\`) is not CSS, and the build refused
 *  it where the check said nothing. The crate's \`style_expression\`. */
const styleExpression = (css: string): boolean => css.trimStart().startsWith("{");
const STYLE_EXPRESSION_MSG = "a <style> holds CSS as written: braces and backquotes may stand around it, and nothing in it is computed. For a value that changes, set a custom property on the element, `style={{ \"--tone\": tone }}`, and read it in the rule, `color: var(--tone)` (CSS-1)";
/** EF-5a: whether `v`, or what is in it, undoes something and nothing has it; `taken`: the run it was made in does. */
/** What of `v` undoes something, and where in it. */
const undoes = (v: V.Value): V.Value => { const fields = (v.fields ?? []).filter(([, f]) => looseValue(f, false)).map(([k, f]): [string, V.Value] => [k, undoes(f)]); return { ...(v.disposer && { disposer: true as const }), ...(fields.length && { fields }) }; };
/** What an event's dispatch is steered with: nothing once it is over. */
const EVENT_CONTROLS = ["preventDefault", "stopPropagation", "stopImmediatePropagation"];
/** AC-4b: whether what a run calls out of an argument is a function its caller wrote: no method of data, of an event or of its element. */
const callsGiven = (at: V.At): boolean => {
  if (typeof at === "number") return true;
  const [, path] = at, last = path[path.length - 1];
  return last === undefined || path[0] !== "target" && path[0] !== "currentTarget" && !DATA_METHODS.has(last) && !EVENT_CONTROLS.includes(last);
};
const looseValue = (v: V.Value, taken: boolean): boolean => !!v.disposer && !(taken && v.cleanup) || !!v.fields?.some(([, f]) => looseValue(f, taken));
/** Whether `x` uses the closure `name` only by calling it here: never hands it on, nor calls it from a closure of its own (but
 *  a list method's, which runs now). */
const onlyCalled = (x: Expr | Stmt, name: string): boolean => {
  if (x.k === "id") return x.name !== name;
  if (x.k === "call") {
    const runs = ITER_METHODS.has(methodCallee(x.f)?.p ?? "");
    return (x.f.k === "id" && x.f.name === name || onlyCalled(x.f, name)) && x.args.every(a => a.k === "fn" && runs ? (a.stmts ?? [a.body]).every(y => onlyCalled(y, name)) : onlyCalled(a, name));
  }
  if (x.k === "fn") { const used = new Set<string>(); freeNames(x, new Set(), used); return !used.has(name); }
  return subExprs(x as Expr).every(y => onlyCalled(y, name));
};
// W-1: a record may have a command named push. A Value is a union of
// possibilities; for this proof *all* alternatives must be records.
const RECORD_LIMIT = 128;
const underKey = (key: string, paths: string[][]) => paths.filter(p => p.length < V.DEEPEST).map(p => [key, ...p]);
const recordSelect = (paths: string[][], key: string) => paths.filter(p => p[0] === key || p[0] === "*" && /^[0-9]+$/.test(key)).map(p => p.slice(1));
const byPath = (a: string[], b: string[]) => V.atCmp([0, a], [0, b]);
const commonPaths = (a: string[][], b: string[][]) => a.filter(p => b.some(q => !byPath(p, q)));
function hostRecords(ty: string, value: V.Value, aliases: Aliases): string[][] {
  if (!value.fields || tyMembers(ty, true).length !== 1) return [];
  const fields = tyFields(ty);
  if (!fields) return [];
  const out: string[][] = [];
  for (const [k, v] of value.fields) {
    const t = fields.find(([name]) => name === k)?.[1]; if (!t) continue;
    if (CHANGES.has(k) && v.effect === "io" && !out.some(p => !p.length)) out.push([]);
    if (v.fields?.length && k !== "*" && k !== V.ANSWER) out.push(...underKey(k, hostRecords(jsReturnType(t, aliases), v, aliases)));
  }
  return out.sort(byPath);
}
type FrameSite = { e: Extract<Expr, { k: "call" }>; env: Env; arrows: Expr[]; depth: number };
type Transfer = { fixed: V.At[]; edges: { site: FrameSite; next: Sym; actual: Map<Expr, V.Value> }[] };
type MutationGraph = { nodes: Map<Sym, Transfer>; height: number; rows: Map<string, V.At[]> };
type Mutation = { arg: number; receiver?: Expr; value: V.Value; callback: boolean; item: boolean; method?: string };
function methodReceiver(f: Expr, args: Expr[]) {
  const m = methodCallee(f);
  if (m && ["call", "apply", "bind"].includes(m.p) && args[0]) {
    const inner = methodCallee(m.o);
    if (inner) return { p: inner.p, o: args[0] };
  }
  return m;
}
function receiverPath(path: string[]): [string[], string | undefined] {
  const m = path.at(-1);
  return m && (CHANGES.has(m) || m === "*" || V.keyArg(m) !== undefined) ? [path.slice(0, -1), m] : [path, undefined];
}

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
/** 2026-12-17: the run's `let`s that name the props whole (`let p = props`, `let q = p`): the props hand out their parts as
 *  they are when read, so a part read through one after a wait is read then. */
function propsAliases(stmts: Stmt[], env: Env): Set<string> {
  const out = new Set<string>();
  const walk = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    const n = x as { k?: string; name?: string; e?: Expr };
    if (n.k === "fn") return;
    if (n.k === "let" && n.e?.k === "id" && (out.has(n.e.name) || env.lookup(n.e.name)?.kind === "props")) out.add(n.name!);
    Object.values(x).forEach(walk);
  };
  walk(stmts);
  return out;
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
const rootOf = (e: Expr): Expr => e.k === "member" || e.k === "index" ? rootOf(e.o) : e;
export function subExprs(e: Expr): Expr[] {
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
  escapes: string[]; exported: string[]; aliases: [string, string][]; deferred: { line: number; peek: Expr; p: Ch; o: Ch; default?: string }[] };   // default: MO-11t, DEFAULT_PROP_CHANGES's text
const keptMsg = (p: Extract<Expr, { k: "peek" }>, why: string) => `\`${show(p)}\` is kept where it is read, but ${why} — it would keep its first value: drop peek to read it live, or name the snapshot, \`source saved := ${show(p)}\``;
/** E-5a: why a kept peek's value can change, when this module alone cannot tell that it does not. */
/** MO-11t: `name` as an application's last write gives it — the last attribute of that name, unless a spread after it may
 *  hold it (a record literal's own field; any other spread: "unknown"). `undefined` or `null` gives nothing. Mirrors
 *  check/calls.rs `given_prop`. */
/** MO-11t (2026-12-15): `name` as an ordered list of writes gives it — the last write that may give it decides: an
 *  attribute or a record field of that name (a nullish literal gives nothing: the component reads it as absent), a spread
 *  of a record literal read the same way from its last field (`{...{ onChange: f, ...{ onChange: undefined } }}` gives
 *  nothing), a computed key or any other spread may hold it (unknown). The crate's `given_prop` / `given_spread`. */
function givenProp(attrs: { name: string; e: Expr }[], name: string): Expr | "absent" | "unknown" {
  for (const a of [...attrs].reverse()) {
    const g = a.name === "..." ? givenSpread(a.e, name) : a.name === name ? givenValue(a.e) : undefined;
    if (g !== undefined) return g;
  }
  return "absent";
}
const givenValue = (e: Expr): Expr | "absent" => e.k === "lit" && (e.v === undefined || e.v === null) ? "absent" : e;
/** what a spread gives `name`; undefined: it surely gives nothing of that name */
function givenSpread(e: Expr, name: string): Expr | "absent" | "unknown" | undefined {
  if (e.k === "lit" && (e.v === undefined || e.v === null)) return undefined;   // `{...undefined}` spreads nothing
  if (e.k !== "rec") return "unknown";
  for (const f of [...e.fields].reverse()) {
    if ("spread" in f) { const g = givenSpread(f.spread, name); if (g !== undefined) return g; continue; }
    if (f.computed) return "unknown";
    if (f.key === name) return givenValue(f.v);
  }
  return undefined;
}
function whyOf(p: Extract<Expr, { k: "peek" }>, c: Ch): string { return whyOfText(show(p.e), c); }
function whyOfText(what: string, c: Ch): string {
  const d = [...c.deps];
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
    const d: Diagnostic = x.default !== undefined ? { code: "DEFAULT_PROP_CHANGES", rule: "MO-11t", line: x.line, msg: x.default, file: path }
      : { code: "SNAPSHOT_KEPT", rule: "E-5a", line: x.line, msg: keptMsg(x.peek as Extract<Expr, { k: "peek" }>, `${show((x.peek as Extract<Expr, { k: "peek" }>).e)} changes`), file: path };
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
const HOLD = "$hold", FIRST = "$first";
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
  | { kind: "source"; records?: string[][]; value?: V.Value; question: boolean; rows: string[]; fails: string[] }
  | { kind: "eq"; state?: P.State; records?: string[][]; value?: V.Value; rows: string[]; fails: string[]; io: boolean; fixed?: boolean; page?: string[] }   // fixed: E-5a, its value never changes; page: SF-3b, its name, where it is `fixed` and no constant
  | { kind: "fn"; page?: string[]; asks?: string[]; updates?: string[]; state?: P.State; records?: string[][]; lists?: ("return" | number)[]; tparams?: string; needs?: string[]; borrows?: string[][]; value?: V.Value; params: Param[]; instantiating: boolean; rows: string[]; fails: string[]; rejects: string[]; keeps?: V.At[]; relays?: V.Relay[]; invokes?: V.At[]; data?: number[]; mutates?: V.At[]; accepts?: [number, string[]][]; answers?: [number, string[]][]; answersData?: boolean }   // answersData (2026-12-21): its declared answer is data (`dataExpr`); never printed, so a package's importer reads none
  | { kind: "action"; state?: P.State; mutates?: V.At[]; lists?: ("return" | number)[]; params?: string[]; value?: V.Value; writes?: string[]; stores?: [V.At, string[]][]; keeps?: V.At[]; relays?: V.Relay[]; invokes?: V.At[]; data?: number[]; awaits?: boolean; strays?: boolean; joins?: string[]; nowait?: number[]; rejects?: string[]; accepts?: [number, string[]][]; answers?: [number, string[]][] }   // keeps: O-4a, the argument positions kept beyond the call; relays (O-4b): [r, p, a], it calls parameter r with parameter a at position p
  | { kind: "server"; io: boolean; params: string[]; rejects: string[]; asks?: string[]; updates?: string[] }   // 12 SF-1c
  | { kind: "errclass"; params: string[] }
  | { kind: "comp"; sig: CompSig }
  | { kind: "context"; state?: P.State; value?: V.Value; key: string; source: boolean; dflt: boolean; rows: string[]; fails: string[]; type?: string }
  | { kind: "type"; views: TypeViews };                                                                   // `export type T`: importable, binds no value (MO-6c)   // an exported context: its written type is the contract (RG-7e)
export type ModSig = { file: string; types?: Map<string, TypeViews>; origins?: Map<string, [string, number]>; exports: Map<string, ExportSig>; cut?: boolean };   // cut: CP-9b (2026-12-18), refused at the analysis limit, itself or through an import: its exports claim nothing (never printed)
export type SetupCalls = Map<Expr, "native" | "host">;
/** MO-8l: where a generated draft's decision is written (compiler/src/check.rs `draft_home`). */
const DRAFT_HANDLER_Q = "is it called later, outside any computation? mark its parameter `handler (…) => …`";
const DRAFT_PROP_Q = "is the prop called later, outside any computation? mark it `handler (…) => …`";
/** MO-8l: what a refusal resting on a draft's undecided default adds to its message (check.rs `draft_suffix`). */
const draftSuffix = (g: string, question: string) => ` — this rests on ${g}'s generated draft. ${question}. Review in ${draftHome(g)} (MO-8l)`;
const draftHome = (g: string) => g.startsWith(".") ? `the declaration beside ${g}, its \`//@ generated\` line removed` : `rx-types/${g}.d.rx`;
/** MO-8l: the decision a draft's io leaves open. */
const DRAFT_IO_Q = "Call commands in a handler or action. Declare repeatable reads as `pure fn`, setup as `instantiates` and callbacks called later as `handler`";
/** A diagnostic with no site of its own (check.rs `Span::NONE`). */
const NO_SITE = {};
type Opts = { calculations?: Set<Expr>; setups?: SetupCalls; later?: Set<Expr>; voids?: Set<Expr>; cleanup?: Map<Expr, boolean>; sigs?: Map<string, ModSig>; file?: string; declarations?: Map<string, JsDecl[]>; generated?: Set<string>; draftsAdvice?: string; spa?: boolean; whole?: boolean };   // draftsAdvice: MO-8l, ModuleSet.draftsAdvice   // whole: E-5a, the modules checked are the whole program   // spa: 08 CN-3d, a client-only build

// Collect lowering facts from the final walk only. A full binding pass resolves
// setup factories and calls that answer later, even through aliases.
function checkedProgram(p: Program, opts: Opts): Checker {
  const walk = (known?: Set<Expr>) => {
    const facts = { calculations: known ?? new Set<Expr>(), setups: new Map() as SetupCalls, later: new Set<Expr>(), voids: new Set<Expr>(), cleanup: new Map<Expr, boolean>() };
    const c = new Checker({ ...opts, ...facts });
    try { c.run(p, !known); } catch (e) { if (!(e instanceof RangeError)) throw e; c.tooDeep ??= OPAQUE; }
    return { c, facts };
  };
  let { c, facts } = walk();
  // A setup can itself be returned by a helper. Retry only when at
  // least one candidate turns out to require an owner.
  while (!c.isCut() && facts.calculations.size) {
    const kept = c.checkedCalculations(facts.calculations);
    if (kept.size === facts.calculations.size) break;
    ({ c, facts } = walk(kept));
  }
  for (const e of facts.calculations) opts.calculations?.add(e);
  for (const [e, setup] of facts.setups) opts.setups?.set(e, setup);
  for (const e of facts.later) opts.later?.add(e);
  for (const e of facts.voids) opts.voids?.add(e);
  for (const [e, apply] of facts.cleanup) opts.cleanup?.set(e, apply);
  return c;
}
export function check(p: Program, opts: Opts = {}): Diagnostic[] { return checkedProgram(p, opts).diags; }
export function checkWithSignature(p: Program, opts: Opts = {}): { diags: Diagnostic[]; advice: Diagnostic[]; sig: ModSig; model: Model; peeks: PeekFacts } {
  const c = checkedProgram(p, opts), file = opts.file ?? "main.rx";
  // CP-9b: the reference is a JavaScript model on its host's stack, which the crate's limits do not size (the crate checks on a
  // stack of its own, CP-9c): a recursion that ends that stack is a refusal for depth too, never a crash. It comes only past
  // the limits, where the crate refuses by its count. Each pass is its own attempt: once refused, the next reads little.
  const pass = <T>(f: () => T, otherwise: () => T): T => {
    try { return f(); } catch (e) { if (!(e instanceof RangeError)) throw e; c.tooDeep ??= OPAQUE; return otherwise(); }
  };
  const sig: ModSig = pass(() => c.signature(p), (): ModSig => ({ file, exports: new Map() }));
  const model = c.model.build(file);
  const peeks = pass(() => c.peekFacts(p), () => ({ apps: [], provs: [], exports: [], escapes: [], exported: [], aliases: [], deferred: [] }));
  c.refuseDeep();   // CP-9b: the passes after the run may be the first to reach the limit
  if (c.isCut()) sig.cut = true;
  return { diags: c.diags, advice: c.advice, sig, model, peeks };
}
/** CN-4b / MO-3: check every module of a program, dependencies first, each against its imports' signatures only. */
export function checkModules(set: ModuleSet, spa = false, whole = false, hosts: string[] = []): { diags: Diagnostic[]; advice: Diagnostic[]; sigs: Map<string, ModSig>; models: Map<string, Model>; calculations: Set<Expr>; setups: SetupCalls; later: Set<Expr>; voids: Set<Expr>; cleanup: Map<Expr, boolean> } {   // whole: E-5a, the modules are the whole program
  const calculations = new Set<Expr>(); const setups: SetupCalls = new Map(); const later = new Set<Expr>(); const cleanup = new Map<Expr, boolean>(); const voids = new Set<Expr>();   // voids: EF-7b/7c, arguments where the host discards the callback's answer (callbackPositions)
    // later: 07 §3, the calls that answer later (pendingSources)
  const sigs = typeSignatures(set); const diags: Diagnostic[] = [...set.diags];   // MO-9: a module known by its .d.rx
  const models = new Map<string, Model>();                              // CP-6: each module's resolved model
  const facts: [string, PeekFacts][] = []; const advice: Diagnostic[] = [];   // advice: 99, the advisory rows — about a correct program, never an error
  for (const path of set.order) { const r = checkWithSignature(set.programs.get(path)!, { calculations, setups, later, cleanup, voids, sigs, file: path, declarations: set.declarations, generated: set.generated, ...(set.draftsAdvice !== undefined ? { draftsAdvice: set.draftsAdvice } : {}), spa, whole }); diags.push(...r.diags); advice.push(...r.advice); sigs.set(path, r.sig); models.set(path, r.model); facts.push([path, r.peeks]); }
  if (whole) { diags.push(...resolvePeeks(facts, set, hosts)); diags.push(...hostExports(sigs, hosts, spa)); }
  return { diags, advice, sigs, models, calculations, setups, later, cleanup, voids };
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
      if (k === FIRST && !spa) continue;
      if (k === HOLD || k === FIRST) out.push({ code: spa ? "ASYNC_OUTSIDE_LOADING_BOUNDARY" : "CLIENT_QUESTION_UNHELD", rule: spa ? "CN-3d" : "SV-7b", line: 1, msg: `a reader in <${name}> can have no value yet, and no \`loading\` region inside ${name} holds it — ${why}: put the reader under \`loading fallback { … } { … }\` inside the component`, file: h });
      else out.push({ code: "CONTEXT_NOT_FOUND", rule: "RG-7b", line: 1, msg: `use ${keyName(k)} (in <${name}>): no provision of it inside ${name} — ${why}: provide it inside the component, or take the value as a prop`, file: h });
    }
  }
  return out;
}

const PROMISE_METHODS = new Set(["then", "catch", "finally"]);
/** EF-1b (2026-12-13): the built-in methods of JavaScript's data — a list, a string, a number, a date, a map or a set. A call
 *  of one reads its receiver (`xs.includes(x)`, `s.trim()`); a call of any other method calls a function the value holds
 *  (`state.watch(el)`, `props.onPick(x)`), which reads nothing. */
export const DATA_METHODS = new Set(["at", "concat", "entries", "every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flat", "flatMap", "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf", "map", "reduce", "reduceRight", "slice", "some", "toReversed", "toSorted", "toSpliced", "values", "with", "toString", "toLocaleString", "valueOf",
  "charAt", "charCodeAt", "codePointAt", "endsWith", "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "split", "startsWith", "substring", "toLowerCase", "toUpperCase", "toLocaleLowerCase", "toLocaleUpperCase", "trim", "trimStart", "trimEnd",
  "toFixed", "toPrecision", "toExponential", "get", "has",
  "getTime", "getFullYear", "getMonth", "getDate", "getDay", "getHours", "getMinutes", "getSeconds", "getMilliseconds", "getTimezoneOffset", "getUTCFullYear", "getUTCMonth", "getUTCDate", "getUTCDay", "getUTCHours", "getUTCMinutes", "getUTCSeconds", "toISOString", "toJSON", "toDateString", "toTimeString", "toLocaleDateString", "toLocaleTimeString"]);
/** EF-1b: the built-in methods of a list that call the closure they are given before they return. */
export const ITER_METHODS = new Set(["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some", "toSorted"]);
/** EF-1b: a path every key of which is written (`a.b`, `t[1]`, `o["k"]`): the callee of a call through it is a slot's function. */
export const keyedPath = (e: Expr): boolean => { const f = fieldPath(e); return !!f && f.path.every(p => p !== undefined); };
const plainPath = (e: Expr): boolean => { const f = fieldPath(e); return !!f && f.path.every(p => p !== undefined && /^[A-Za-z_$][\w$]*$/.test(p)); };
/** EF-1b (2026-12-13): what an apply block's own statement reads as it runs, each name or field path with its first site.
 *  Not a read: a closure's body (it reads when it is called) — except a closure handed to a built-in iteration method of a
 *  list (`xs.forEach(x => …)`), which runs now; `peek e`, a reading taken once on purpose; and a function, which is called
 *  or handed on, not depended on: the callee of a call (`props.onPick(x)`, `state.watch(el)`) unless it is a built-in
 *  method of data (DATA_METHODS: `xs.includes(x)` reads `xs`), and a name or field whose value is a function (`isFn`: a
 *  prop declared with a function type, an action, a handler, what a declaration says is callable). */
export type ReadPreds = { isFn: (e: Expr) => boolean; isSource: (root: string) => boolean; isReplaced?: (e: Expr) => boolean };
export function effectReads(e: Expr, bound: Set<string>, out: Map<string, Expr>, P: ReadPreds): void {
  const go = (x: Expr) => effectReads(x, bound, out, P); const isFn = P.isFn;
  const add = (n: string, at: Expr) => { if (!out.has(n)) out.set(n, at); };
  if ((e.k === "member" || e.k === "index") && keyedPath(e) && isFn(e)) return;   // a function's slot (`clock[1]`), handed on
  if ((e.k === "member" || e.k === "index") && plainPath(e)) {
    const f = fieldPath(e)!;
    if (!bound.has(f.root) && !isFn(e)) add([f.root, ...f.path].join("."), e);
    return;
  }
  switch (e.k) {
    case "lit": case "use": case "pre": case "peek": case "draft": case "stylemap": case "serverfn": case "fn": return;
    case "id": if (!bound.has(e.name) && !isFn(e)) add(e.name, e); return;
    case "await": go(e.e); if (e.init) go(e.init); return;
    case "latest": case "pending": case "un": case "spread": case "omit": case "throw": go(e.e); return;
    case "bin": go(e.l); go(e.r); return;
    case "if": go(e.c); go(e.t); go(e.f); return;
    case "tpl": for (const p of e.parts) if (typeof p !== "string") go(p); return;
    case "member": go(e.o); return;
    case "index": go(e.o); go(e.i); return;
    case "call": {
      const f = e.f; let iter = false;
      if (f.k === "member" && DATA_METHODS.has(f.p) && !isFn(f)) { go(f.o); iter = ITER_METHODS.has(f.p); }
      else if ((f.k === "member" || f.k === "index") && !keyedPath(f)) go(f.o);   // what selects the function: `rows()[i].pick(…)`
      else if ((f.k === "member" || f.k === "index") && !bound.has(fieldPath(f)!.root) && P.isSource(fieldPath(f)!.root)) go(f.o);   // a source the program writes may hold another object by now
      else if ((f.k === "member" || f.k === "index") && !bound.has(fieldPath(f)!.root) && P.isReplaced?.(f.o)) go(f.o);   // EF-1b: an object an equation replaces when what it is made from changes
      else if (f.k !== "id" && f.k !== "member" && f.k !== "index") go(f);
      for (const a of e.args) {
        if (iter && a.k === "fn") { const inner = new Set([...bound, ...a.params]); if (a.stmts) stmtsReads(a.stmts, inner, out, P); else effectReads(a.body, inner, out, P); }
        else go(a);
      }
      return;
    }
    case "arr": e.items.forEach(go); return;
    case "rec": for (const f of e.fields) go("spread" in f ? f.spread : f.v); return;
    case "catch": go(e.e); effectReads(e.alt, e.name ? new Set([...bound, e.name]) : bound, out, P); return;
  }
}
/** EF-1b: `effectReads` over a closure's statements that a built-in iteration method runs now. */
function stmtsReads(ss: Stmt[], bound0: Set<string>, out: Map<string, Expr>, P: ReadPreds): void {
  const bound = new Set(bound0); const go = (x: Expr) => effectReads(x, bound, out, P);
  for (const s of ss) switch (s.k) {
    case "let": go(s.e); bound.add(s.name); break;
    case "write": case "optimistic": s.target.path.forEach(p => typeof p !== "string" && go(p)); if (s.e.k === "fn") effectReads(s.e.body, new Set([...bound, ...s.e.params]), out, P); else go(s.e); break;
    case "expr": case "throw": go(s.e); break;
    case "return": if (s.e) go(s.e); break;
    case "sif": go(s.c); stmtsReads(s.t, bound, out, P); stmtsReads(s.f, bound, out, P); break;
    case "for": go(s.e); stmtsReads(s.body, new Set([...bound, s.name]), out, P); break;
    case "try": stmtsReads(s.body, bound, out, P); if (s.handler) stmtsReads(s.handler, s.catchName ? new Set([...bound, s.catchName]) : bound, out, P); if (s.fin) stmtsReads(s.fin, bound, out, P); break;
    case "action": stmtsReads(s.body, bound, out, P); break;
  }
}
/** EF-1b: a declared type that is a function (every member that can be present): `(x: T) => void`, `Function`. */
/** EF-1b: the declared type one key down: a record's field (`tyStep`), or a tuple's element (`[get: () => T, set: (v: T) => void]`). */
export function tyKey(t: string, k: string): string | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; const m = ms[0];
  if (/^\d+$/.test(k) && m.startsWith("[") && m.endsWith("]") && closesAt(m, 0) === m.length - 1) {
    const el = splitTop(m.slice(1, -1), ",")[Number(k)]; if (el === undefined) return undefined;
    const lab = /^\s*[A-Za-z_$][\w$]*\??\s*:(?!:)/.exec(el); return (lab ? el.slice(lab[0].length) : el).trim() || undefined;
  }
  return tyStep(m.startsWith("{") ? m.replace(/\n/g, ";") : m, { field: k });   // a field a line, as a type is often written
}
export const tyCallable = (t: string): boolean => { const ms = tyMembers(t, true); return ms.length > 0 && ms.every(m => m === "Function" || m === "VoidFunction" || tyStep(m, "call") !== undefined); };

const LISTED = "here a list holds it";
/** (2026-12-18, CP-9b) the most inferences open one inside another: past it the program is refused (ANALYSIS_TOO_DEEP).
 *  Real modules stay under a fifth of it (eval/results/callback-followups-2026-12-18). The crate's. */
export const INFER_LIMIT = 256;
class Checker {
  private nodes = new Map<Expr, { id: number; env: Env; line: number }>();
  diags: Diagnostic[] = [];
  advice: Diagnostic[] = [];                                             // 99, the advisory rows: what the checker says about a correct program
  model = new ModelBuilder();                                           // CP-6: the resolved facts, recorded as the walk resolves them
  private opts: Opts;
  private rootEnv: Env | null = null;
  constructor(opts: Opts = {}) { this.opts = opts; }
  private line = 1;
  private seq = 0;
  private fnRegions = new Map<Region, Sym>();
  private fnSites: { region: Region; target?: Sym; needs: () => string[] | undefined; params?: () => Param[] | undefined; args?: { args: Expr[]; env: Env }; display: string; line: number }[] = [];   // args, params: MO-12e
  private uses: { region: Region; name: string; line: number; display: string }[] = [];   // name: the context's key
  // R-f: recorded during the walk, resolved after it (every symbol's thunks exist by then)
  private readers: { region: Region; e: Expr; env: Env; line: number }[] = [];
  // CN-3e: `loading on(…)` regions (the region made, its `on`) and effect inputs, by where they are
  private loadOns: { region: Region; e: Expr; env: Env; line: number }[] = [];
  private effectIns: { region: Region; e: Expr; env: Env; line: number }[] = [];
  private apps: { comp: Region; site: Region; line: number; tag: string; args: { field: string; e: Expr; env: Env }[]; passed: { field: string; e: Expr; env: Env }[] }[] = [];   // passed: every attribute, handlers too (O-3)
  private actions: { name: string; body: Stmt[]; env: Env; line: number; rejects?: Catch }[] = [];   // rejects: G7, what `rejects(…)` hands to the caller
  private applies: Apply[] = [];
  /** C-3: a source's declaring module or factory, including private state. */
  private sourceKeys = new Map<Sym, string>();
  private sourceBindings = new Map<Expr, [string, string]>();
  private tracksReads = false;
  private arrowWrites = new Map<Expr, string[]>();   // C-3: the module sources a closure writes, through the functions it calls (an action's are its symbol's)
  private runs: { no: number; facts: RunFacts; env: Env; action: boolean; inferred: boolean; self?: Sym; fn?: Expr; stmts: Stmt[]; bound: string[]; kept: Kept; line: number }[] = [];
  /** RG-1c, SC-2e: each `{if x { … }}` that narrows a name: the branch's scope, the name and what it names outside. */
  private narrowings: { env: Env; name: string; s: Sym }[] = [];
  private questions: Sym[] = [];   // the equations and the sources with a question
  private eqSyms: Sym[] = [];   // G6: every equation declared here, for pendingSources
  private arrowInvokes = new Map<Expr, V.At[]>();                                         // C-3 (2026-12-17): a statement-bodied arrow's parameter positions it calls before its call ends
  private awaitingArrows = new Set<Expr>();                                                   // AC-1h: statement-bodied arrows whose call holds the caller's writes
  private syncResults = new Map<Region, Set<string>>();
  private pends = new Map<Region, [string, string, ...string[]][]>();   // G6: a component's props a pending equation reads (through its own applications too), each with that equation
  private nowaits = new Map<Region, string[][]>();                                            // AC-1h: a component's input paths it calls where its writes may be held
  private nowaitNeeded: { site: Region; path: string[]; line: number }[] = [];
  private hostGroups: { e: Expr; env: Env }[][] = [];                     // AC-1h: the callbacks one JS host is given together
  private provAwaits = new Map<Region, string[][]>();                       // AC-1h: a component's provided members that are actions that await
  private provForwards = new Map<Region, [string[], string[]][]>();        // AC-1h: a provided member that is what the component was given (a prop, a context it reads)   // AC-1h: every imperative run's writes, reads and calls
  private scalarAliases = new Set<string>();
  private typeAliases = new Map<string, string>();                    // EF-1b: a type declared in this module, by name: its text
  private handlers: { attrs: { name: string; e: Expr }[]; kids: Markup[]; h: Expr; env: Env; region: Region; line: number; what: string }[] = [];   // AC-3a: element handlers, by where they are
  private resolvingContextFailures = new Set<string>();
  private provisions: { key: string; e: Expr; env: Env; dflt?: boolean; line?: number }[] = [];
  private importSyms = new Set<Sym>();                                                     // MO-1d: what imports bound; a nested block may not shadow it
  private later: (() => void)[] = [];
  /** (2026-12-15) consecutive RG-6d read checks in one scope share one inference: they only read, and nothing changes between them; any
   *  other job, or a summary cut by a recursive reference, starts a fresh one (a chain of n equations each read by the next
   *  was n inferences of the whole chain). The crate's `factory_inf`; `laterRun` counts the jobs run. */
  private factoryInf: { env: Env; inf: Inference; at: number } | null = null;
  private laterRun = 0;
  private compSyms = new Map<Region, Sym>();
  private rowsBusy = new Set<string>();
  /** (2026-12-18) what inferences share while nothing they read can change: each top-level value by its expression and
   *  scope, and each named function's summary that no recursive reference cut. The crate's \`Frozen\`. */
  private frozen: { values: Map<Expr, Map<Env, V.Value>>; summaries: Map<Sym, V.Value>; held: Map<Sym, V.Value> } | null = null;
  /** The jobs that check a callee (the crate's \`Later::Callee\`): a run of them shares its inferences. */
  private calleeJobs = new WeakSet<() => void>();
  private laterCallee(job: () => void) { this.calleeJobs.add(job); this.later.push(job); }
  private freezing(on: boolean) { this.frozen = on ? { values: new Map(), summaries: new Map(), held: new Map() } : null; }
  /** A closure's free names and its \`x.currentTarget\` reads, walked once (the crate's \`closure_text\`). */
  private closureTexts = new Map<Expr, { names: Set<string>; reads: [Expr, string][] }>();
  /** CP-9b: how many inferences, and readings of a name's rows or failures, are open one inside another; the first
   *  expression one past \`INFER_LIMIT\` was refused at. */
  private inferDepth = 0;
  tooDeep: Expr | undefined;
  private tooManyCalls = false;
  private tooManyHeld = false;
  private cutCalls(e: Expr) {
    if (!this.tooDeep) { this.tooDeep = e; this.tooManyCalls = true; }
  }
  private deepSaid = false;
  /** CP-9b: an `.rx` module this one imports was refused at the limit (`ModSig.cut`) */
  private importedCut = false;
  private relays = new Map<Keeper, Map<string, [V.At, number, Src]>>();   // O-4b: a relay's calls through its parameters, [r, p, what], by a key (2026-12-18: r at a field path)
  private keeps = new Map<Keeper, Map<string, [V.At, Set<string>]>>();   // O-4a: where each parameter's value is stored ("d:<depth>" or "p:<key>"), by what keeps it
  private callSites: { e: Extract<Expr, { k: "call" }>; f: Expr; args: Expr[]; env: Env; line: number }[] = [];
  private callSeen = new Set<Expr>();
  private lends = new Map<Region, Map<string, Set<number>>>();   // O-4a: a component's function props it calls with a closure over its own names, by argument position
  private lendParams = new Map<Region, Map<string, Map<number, Map<string, { keeper: Keeper; at: V.At }>>>>();   // O-4a: a component's function props it hands a parameter of its own fn or action
  private retains = new Map<Region, Map<string, Set<string>>>();   // O-3: per component, the props it stores where they outlive it — "d:<depth>" (a source), "p:<key>" (a provision above)
  private err(code: string, rule: string, msg: string) { if (this.draftNote) msg += draftSuffix(...this.draftNote); if (!this.diags.some(d => d.code === code && d.line === this.line && d.msg === msg)) this.diags.push({ code, rule, line: this.line, msg, ...(this.opts.file ? { file: this.opts.file } : {}) }); }
  /** A diagnostic about one site of the source (a call): another site on the same line with the same message is another
   *  diagnostic, so an editor can pair each with its own fix. Mirrors compiler/src/check.rs `err_site`. */
  private diagSites = new Map<Diagnostic, object>();
  private errAt(at: object, code: string, rule: string, msg: string) {
    if (this.draftNote) msg += draftSuffix(...this.draftNote);
    if (this.diags.some(d => d.code === code && d.line === this.line && d.msg === msg && this.diagSites.get(d) === at)) return;
    const d: Diagnostic = { code, rule, line: this.line, msg, ...(this.opts.file ? { file: this.opts.file } : {}) };
    this.diags.push(d); this.diagSites.set(d, at);
  }
  /** MO-8l (revised 2026-12-14): a refusal that rests only on what a generated draft leaves undecided — its fns io, a
   *  callback it is given called while rendering, a parameter a value, a component it is given rendered under a root of
   *  its own — is advice (`DRAFT_UNDECIDED`). Mirrors compiler/src/check.rs `draft_advice`. */
  private adviceSites = new Map<Diagnostic, object>();
  /** MO-8l: the roots a generated draft's fn renders what it is given under (MO-11s), only because the draft leaves it undecided */
  private draftRoots = new Map<Region, string>();
  /** MO-8l (revised 2026-12-14 after review): refused by default with the draft named (`draftSuffix`); advice only where the
   *  project chose `drafts: "advice"`. Answers whether it was accepted. Mirrors compiler/src/check.rs `draft_advice`. */
  private draftAdvice(at: object, code: string, rule: string, msg: string, g: string, question: string): boolean {
    const by = this.opts.draftsAdvice;
    if (by === undefined) { this.errAt(at, code, rule, msg + draftSuffix(g, question)); return false; }
    const text = `${code} [${rule}] ${msg} — but only by ${g}'s generated draft, which leaves this undecided (${question}, in ${draftHome(g)}); accepted until decided because ${by} chooses \`drafts: "advice"\` (MO-8l)`;
    if (this.advice.some(d => d.line === this.line && d.msg === text && this.adviceSites.get(d) === at)) return true;
    const d: Diagnostic = { code: "DRAFT_UNDECIDED", rule: "MO-8l", line: this.line, msg: text, ...(this.opts.file ? { file: this.opts.file } : {}) };
    this.advice.push(d); this.adviceSites.set(d, at);
    return true;
  }
  /** MO-8l: a statement-bodied closure a draft is given where nothing said `handler`, refused (by default) as reactive scope
   *  refuses it, the draft named: [draft, what it was given to]. Mirrors check.rs `draft_closures`. */
  private draftClosures = new Map<Expr, [string, string]>();
  /** MO-8l: while set, a refusal rests on this draft's undecided default (check.rs `draft_note`). */
  private draftNote: [string, string] | undefined;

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

  // A resolved call can still require an owner. Propagate that
  // requirement to callers before the final check.
  checkedCalculations(possible: Set<Expr>): Set<Expr> {
    const candidates = new Map<Sym, Expr>(), callers = new Map<Sym, Sym[]>();
    const owns = (x: unknown): boolean => {
      if (!x || typeof x !== "object") return false;
      if ("k" in x && x.k === "call" && (this.opts.setups?.has(x as Expr) || this.opts.later?.has(x as Expr))) return true;
      return Object.values(x).some(owns);
    };
    for (const s of this.valueFns) {
      const d = s.fnDecl, env = s.fnEnv;
      if (!d || !env || !possible.has(d.tail) || owns(d.decls) || owns(d.tail)) continue;
      const tail = d.tail;
      if (V.hasOwned(this.value(tail, env))) continue;
      if (factoryFields(tail)) {
        if (!this.constant(s)) continue;
        const failed = s.failsT?.();
        if (failed?.cls.size || failed?.props.length) continue;
      }
      candidates.set(s, tail);
      for (const x of d.decls) {
        if (x.k !== "eq" || x.e.k !== "call" || x.e.f.k !== "id") continue;
        const f = env.lookup(x.e.f.name);
        if (!f || !f.instantiating && !(f.fnTail && possible.has(f.fnTail))) continue;
        if (!callers.has(f)) callers.set(f, []);
        callers.get(f)!.push(s);
      }
    }
    const work = [...callers.keys()].filter(f => !candidates.has(f));
    while (work.length) for (const f of callers.get(work.pop()!) ?? []) if (candidates.delete(f)) work.push(f);
    return new Set(candidates.values());
  }
  run(p: Program, first: boolean) {
    argCalls(p, this.argCalls, first ? this.opts.calculations : undefined);
    mentions(p, this.usedWhole, this.usedFields);
    this.stands = usesOf(p);
    const root = new Env(null, this.region(null, "program")); this.rootEnv = root;
    if (p.legacyView) { this.line = p.view[0]?.line ?? 1; this.err("TOP_LEVEL_MARKUP", "MO-1c", "markup at a module's top level: a module is declarations; the app's view is a component — `export default component App() { … }`"); }
    this.cutImports(p);
    // C-3, O-4b (2026-12-18, follow-ups 3): the names its declared types may use, read from the start
    this.typeScope = TypeScope.module(p.decls, this.opts);
    this.block(p.decls, p.view, root, { scope: "reactive" });
    if (!this.tooDeep) this.afterWalk(p, root);   // CP-9b: a reading cut at the limit claims nothing: the passes after it are not run
    this.refuseDeep();
  }
  /** CP-9b (2026-12-18): a module refused at the limit exports nothing that can be trusted (its facts stop at the cut), so an
   *  import of it — a re-export too, not a type import — is refused where it is written, and this module is cut in turn:
   *  the editor, which reads each module apart, says so in the importer, not only in the module refused. The crate's. */
  private cutImports(p: Program) {
    for (const d of p.decls) {
      if (d.k !== "import" || !d.resolved || d.typeOnly || !this.opts.sigs?.get(d.resolved)?.cut) continue;
      this.importedCut = true;
      this.line = d.line;
      this.err("ANALYSIS_TOO_DEEP", "CP-9b", `${d.from} was refused at the analysis limit (ANALYSIS_TOO_DEEP there), so what it exports is not known and what this module does with it is not checked — fix ${d.from} first`);
    }
  }
  /** CP-9b: whether this module's signature claims nothing — cut here, or through an import (`cutImports`) */
  isCut(): boolean { return !!this.tooDeep || this.importedCut; }
  /** CP-9b: an inference cut at the limit is not a reading of the program: the program is refused, once — after \`run\`,
   *  and again after the passes that follow it (the signature, the peeks), which may be the first to reach the limit. */
  refuseDeep() {
    if (!this.tooDeep || this.deepSaid) return;
    this.deepSaid = true;
    this.line = this.nodes.get(this.tooDeep)?.line ?? 1;
    this.diags.length = 0; this.advice.length = 0;   // what was said before the cut is withdrawn (the crate's \`Report::cut\`)
    if (this.tooManyHeld) {
      this.err("ANALYSIS_TOO_DEEP", "CP-9b", "cyclic source writes keep growing the callbacks this source may hold — separate the callbacks from the cyclic data");
      return;
    }
    if (this.tooManyCalls) {
      this.err("ANALYSIS_TOO_DEEP", "CP-9b", "this expression expands into too many nested callback calls for the checker to follow — split the computation or call a concrete function directly");
      return;
    }
    this.err("ANALYSIS_TOO_DEEP", "CP-9b", `what this reads goes through more than ${INFER_LIMIT} values, one inside another (calls, names and closures counted together), more than the checker follows — move part of the chain (names or functions, each reading the next) into a module of its own, which is read once, through its exports`);
  }
  /** What \`run\` checks once the walk has bound every name, pass by pass; a pass that reaches the depth limit ends it. */
  private afterWalk(p: Program, root: Env) {
    this.serverImports(p, root);
    this.collectHeld(p, root);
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
        const fails = this.failsOf(expr, inner, "shown", new Map());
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
    this.frameFixpoint();
    this.bindKeys();
    this.laterHeld = new Map();
    this.later.push(() => this.contentCheck(p.view, root, []));
    for (const f of this.later) {
      this.laterRun++;
      // (2026-12-18) checking a callee changes nothing an inference reads: a run of them shares the inferences
      const callee = this.calleeJobs.has(f);
      if (callee !== !!this.frozen) this.freezing(callee);
      f();
    }
    this.freezing(false);
    this.laterHeld = undefined;
    if (this.tooDeep) return;
    this.lostUpdates();
    for (const [line, check] of this.snapshots.splice(0)) { this.line = line; check(); }
    if (this.tooDeep) return;
    // AC-1h distinguishes a call that starts work from a synchronous read
    // of an already pending equation. Only publish read rows after that pass.
    // Named function rows describe evaluation of a call, including calls through fields.
    for (const f of this.valueFns) {
      const fails = [...(f.failsT?.().cls ?? [])];
      f.callRead = { ...(f.rows?.().has("pending") && { pending: true }), ...(fails.length && { fails }) };
    }
    this.resolveFnContexts();
    this.resolveCalls();
    this.freezing(true);   // resolveDrops changes nothing an inference reads: they share their results while it runs
    this.resolveDrops();
    this.freezing(false);
    this.retained();
    this.handed();
    this.resolveTree();
    this.loadingOnOutside();
    this.snapshotGuards();
    this.freezing(true);
    this.releasesDropped();
    this.freezing(false);
    this.guessWhileLoading();
    this.idleRefreshes();
    this.refreshedLoaders();
    this.keptPeekCheck();
    this.controlledCheck();
  }
  /** MO-11t (2026-12-14): a JS component that `controls(open by onOpenChange default defaultOpen)`. Given `open` that can
   *  change, it no longer closes itself: what would close it goes to `onOpenChange`, and with none given nothing does.
   *  Given `defaultOpen`, it reads it once as it mounts: a value that changes later is ignored. A constant is neither, and a
   *  spread may give either, so it is not read. Mirrors compiler/src/check/mutations.rs `controlled_check`. */
  private controlledCheck() {
    for (const { line, tag, k, v, by, d, env } of this.controlledApps.splice(0)) {
      this.line = line;
      if (v) { const c = this.chOf(v, env, "out"); if (!by && (c.yes || c.deps.size)) this.err("CONTROLLED_WITHOUT_CHANGE", "MO-11t", `<${tag} ${k.value}={…}>: ${tag} no longer changes ${k.value} itself once it is given (\`controls(${k.value} by ${k.by})\`), and no ${k.by} is given: what would change it (a click, Escape) goes nowhere — give ${k.by}={…} that writes it back${k.default !== undefined ? `, or ${k.default}={…} instead of ${k.value} for ${tag} to change it itself` : ""}`); }
      if (d && k.default !== undefined) {
        const c = this.chOf(d, env, "out");
        const msg = (why: string) => `<${tag} ${k.default}={…}> reads a value that changes${why}, but ${tag} reads ${k.default} once, as it mounts (\`controls(${k.value} by ${k.by} default ${k.default})\`): a later value is ignored — give it as ${k.value}={…} with ${k.by}={…}, or, if the first value is meant, name it: \`source first := peek(…)\``;
        if (c.yes) this.err("DEFAULT_PROP_CHANGES", "MO-11t", msg(""));
        else if (c.deps.size) {   // a wrapper's prop or a provision (2026-12-14, after review): as a kept peek of one (E-5a)
          const what = show(d);
          if (!this.opts.whole) this.err("DEFAULT_PROP_CHANGES", "MO-11t", msg(` (${whyOfText(what, c)})`));
          else this.deferred.push({ line, peek: d, p: c, o: { yes: false, deps: new Set() }, default: msg(` (${what} changes)`) });
        }
      }
    }
  }

  // ---- R-8: a handler's snapshot of a value that may be absent or failing ----
  /** Every element handler's snapshot reads of an equation that can have no value yet (a first load with no `-> v`) or can
   *  fail, unless handled (`-> v`; a `try` or `catch` for the failure) or covered (the element's `disabled` reads it, or the
   *  element sits in a `loading` / `errored` region whose content reads it). For the failure half, "reads" means the value:
   *  `pending? x` of a failed `x` is false (ruled 2026-11-13). Mirrors compiler/src/check/waits.rs `snapshot_guards`. */
  private snapshotGuards() {
    type N = Expr | Stmt;
    const kidsOf = (n: N): N[] => {
      const out: N[] = [];
      for (const v of Object.values(n as object)) {
        if (Array.isArray(v)) { for (const x of v) if (x && typeof x === "object") { if ("k" in x) out.push(x as N); else if ("v" in x) out.push((x as { v: Expr }).v); else if ("spread" in x) out.push((x as { spread: Expr }).spread); } }
        else if (v && typeof v === "object" && "k" in (v as object)) out.push(v as N);
      }
      return out;
    };
    // the names a handler reads as snapshots, with whether a `try`/`catch` around the read takes its failure
    const reads = (n: N, caught: boolean, locals: Set<string>, out: [string, boolean, string?][]): void => {
      switch (n.k) {
        case "id": out.push([(n as { name: string }).name, caught]); return;
        case "member": if (n.o.k === "id") { out.push([n.o.name, caught, n.p]); return; } break;
        case "pending": case "peek": return;
        case "fn": for (const p of (n as Extract<Expr, { k: "fn" }>).params) locals.add(p); break;
        case "catch": { const c = n as Extract<Expr, { k: "catch" }>; reads(c.e, true, locals, out); reads(c.alt, caught, locals, out); return; }
        case "let": case "for": locals.add((n as { name: string }).name); break;
        case "try": {
          const t = n as Extract<Stmt, { k: "try" }>;
          for (const x of t.body) reads(x, caught || !!t.handler, locals, out);
          if (t.catchName) locals.add(t.catchName);
          for (const x of [...(t.handler ?? []), ...(t.fin ?? [])]) reads(x, caught, locals, out);
          return;
        }
      }
      for (const c of kidsOf(n)) reads(c, caught, locals, out);
    };
    type Site = (typeof this.apps)[number];
    const propAt = (x: Expr, env: Env, site?: Site) => this.propAt(x, env, site);
    const value = (x: Expr, env: Env, site?: Site) => this.known(x, env, site);
    const dependsIn = (e: Expr, env: Env, t: Sym, busy: Set<Sym>, probes: boolean, site?: Site): boolean => {
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "serverfn") return false;
        if (x.k === "pending" && !probes) return false;
        const arg = propAt(x, env, site);
        if (arg) return dependsIn(arg.e, arg.env, t, busy, probes);
        if (x.k === "bin" && ["&&", "||", "??"].includes(x.op)) {
          const a = value(x.l, env, site);
          return go(x.l) || a !== Checker.unknown && Checker.right(x.op, a) && go(x.r);
        }
        if (x.k === "if") {
          const a = value(x.c, env, site);
          return go(x.c) || a !== Checker.unknown && go(a ? x.t : x.f);
        }
        if (x.k === "id") { const u = env.lookup(x.name); if (!u) return false; if (u === t) return true; return !!(u.expr && u.env && !busy.has(u) && (busy.add(u), dependsIn(u.expr, u.env, t, busy, probes, site))); }
        return subExprs(x).some(go);
      };
      return go(e);
    };
    const memo = new Map<Sym, boolean>();
    const absent = (t: Sym, busy: Set<Sym>) => this.symMayBeAbsent(t, busy, memo);
    const inside = (r: Region | null, anc: Region) => { for (let c = r; c; c = c.parent) if (c === anc) return true; return false; };
    const regionReads = (r: Region, t: Sym, kind: (c: Region) => boolean, probes: boolean, site?: Site) => {
      for (let c: Region | null = r; c; c = c.parent) {
        if (kind(c) && this.readers.some(rd => inside(rd.region, c!) && dependsIn(rd.e, rd.env, t, new Set(), probes, site))) return true;
        if (c.isComponentRoot) break;
      }
      return false;
    };
    const done = new Set<Expr>();
    for (const hr of this.handlers) {
      if (done.has(hr.h)) continue;
      done.add(hr.h);
      if (!hr.what.endsWith(" ref") && hr.h.k === "fn") {
        const walk = (x: Expr) => {
          const at = this.nodes.get(x);
          if (x.k === "call" && at) for (const i of this.value(x.f, at.env).delayed ?? []) {
            const a = x.args[i];
            if (a?.k === "id" && this.arrowArgument(a.name, at.env, hr.h) === 0) {
              this.line = at.line;
              this.err("EXPIRED_EVENT_FIELD", "SC-4a", show(x.f) + " may read currentTarget after event dispatch. Pass the value you need from " + a.name + ".currentTarget during dispatch");
            }
          }
          subExprs(x).forEach(walk);
        };
        walk(hr.h);
      }
      const locals = new Set<string>(); const rs: [string, boolean, string?][] = [];
      reads(hr.h, false, locals, rs);
      const seen = new Set<Sym>(), said = new Set<Sym>();
      // R-8 (2026-12-22): a failure takes the element away, and the browser fires this handler as it does: no region covers it
      const leaving = leaves(hr), event = eventOf(hr.what);
      const taken = (read: string) => `when ${read} fails, the element is taken away, and the browser fires ${event} on a focused field it removes, so the handler reads the failed value and throws — read it inside \`try { … } catch (e) { … }\``;
      for (const [n, caught, field] of rs) {
        if (locals.has(n)) continue;
        const s = hr.env.lookup(n);
        if (!s) continue;
        // a prop the handler reads, or one a source it reads was seeded from and nothing beside that source shows
        const given: [Region, string, string][] = caught ? []
          : s.kind === "props" ? field && (leaving || !this.propShown(hr.region, s, field)) ? [[s.region, field, `${n}.${field}`]] : []
          : this.seeded(s) && !said.has(s) && (said.add(s), !this.seedShown(s)) ? (s.failsT?.().props ?? []).map(p => [p.comp, p.field, `${n}, seeded from its prop ${p.field},`]) : [];
        for (const [comp, field, read] of given) {
          for (const site of this.apps) {
            if (site.comp !== comp) continue;
            const arg = site.args.find(a => a.field === field);
            const t = arg?.e.k === "id" ? arg.env.lookup(arg.e.name) : undefined;
            if (!t || !(t.kind === "eq" || t.kind === "source" && t.question) || !t.failsT?.().cls.size) continue;
            if (!leaving && (regionReads(site.site, t, c => !!c.catches, false)
              || regionReads(hr.region, t, c => !!c.catches, false, site)
              || hr.attrs.some(a => a.name === "disabled" && dependsIn(a.e, hr.env, t, new Set(), false, site)))) continue;
            this.line = hr.line;
            this.err("UNGUARDED_SNAPSHOT", "R-8", `${hr.what} reads ${read} in a handler. <${site.tag}> on line ${site.line} passes ${t.name}, which can fail. ${leaving ? `And ${taken(t.name)}` : "Read the value unconditionally inside the surrounding errored region, or catch the failure in the handler."}`);
          }
        }
        if ((s.kind !== "eq" && s.kind !== "source") || seen.has(s)) continue;
        const isAbsent = absent(s, new Set());
        // R-8 (2026-12-14, 2026-12-21): a source seeded once (`source draft := peek(todo.data.title)`) takes its failure as its
        // region is made: where the region shows it, no element of it exists to be clicked (`seedShown`)
        const failing = !caught && !(this.seeded(s) && this.seedShown(s)) && !!s.failsT && s.failsT().cls.size > 0;
        if (!isAbsent && !failing) continue;
        seen.add(s);
        // a `disabled` that reads `s` covers the handler; for a failure it must read the value
        const disabledBy = (probes: boolean) => hr.attrs.some(a => a.name === "disabled" && dependsIn(a.e, hr.env, s, new Set(), probes));
        const needHold = isAbsent && !disabledBy(true) && !regionReads(hr.region, s, c => c.provides.has(HOLD), true);
        let needCatch = failing && (leaving || !disabledBy(false) && !regionReads(hr.region, s, c => !!c.catches, false));
        if (needCatch && leaving) {
          this.line = hr.line;
          this.err("UNGUARDED_SNAPSHOT", "R-8", `${hr.what} reads ${n} as a snapshot, and ${n} can fail: ${taken(n)}`);
          needCatch = false;
        }
        if (!needHold && !needCatch) continue;
        const why = needHold && needCatch ? "can have no value yet (a first load) and can fail" : needHold ? "can have no value yet (a first load)" : "can fail";
        this.line = hr.line;
        this.err("UNGUARDED_SNAPSHOT", "R-8", `${hr.what} reads ${n} as a snapshot, and ${n} ${why}: the click then ${needHold ? "sees no value" : "throws its error"} — move the element inside a \`loading\` / \`errored\` region whose content reads ${n} (with \`disabled={pending? ${n}}\` for a new question)${needCatch ? ", or read it inside \`try { … } catch (e) { … }\`" : ""}`);
      }
    }
  }

  private static readonly unknown = Symbol();
  private static right(op: string, a: unknown) { return op === "&&" ? !!a : op === "||" ? !a : a == null; }
  /** What `x` is, where literals say it: a prop's from `site`, a source's from `seeds`. An unknown condition never proves
   *  that a later operand runs. */
  private known(x: Expr, env: Env, site?: (typeof this.apps)[number], seeds?: Map<Sym, unknown>): unknown {
    const unknown = Checker.unknown, value = (e: Expr) => this.known(e, env, site, seeds);
    if (x.k === "lit") return x.v;
    if (x.k === "id" && seeds) { const s = env.lookup(x.name); return s && seeds.has(s) ? seeds.get(s) : unknown; }
    if (x.k === "member") {
      const arg = this.propAt(x, env, site)?.e;
      if (arg?.k === "lit") return arg.v;
    }
    if (x.k === "un" && x.op === "!") {
      const a = value(x.e);
      return a === unknown ? unknown : !a;
    }
    if (x.k === "bin") {
      const a = value(x.l);
      if (a === unknown) return unknown;
      if (["&&", "||", "??"].includes(x.op)) return Checker.right(x.op, a) ? value(x.r) : a;
      const b = value(x.r);
      if (b === unknown) return unknown;
      if ((x.op === "==" || x.op === "!=") && a == null) return (b == null) === (x.op === "==");   // 02 E-6a
      if (x.op === "==" || x.op === "===") return a === b;
      if (x.op === "!=" || x.op === "!==") return a !== b;
    }
    return unknown;
  }
  /** What `site`, an application of the component `x` is read in, gives the prop `x` reads. */
  private propAt(x: Expr, env: Env, site?: (typeof this.apps)[number]) {
    if (!site || x.k !== "member" || x.o.k !== "id") return;
    const s = env.lookup(x.o.name);
    if (s?.kind === "props" && s.region === site.comp) return site.args.find(a => a.field === x.p);
  }
  private branches = new Map<Region, { c: Expr; env: Env; then: boolean }>();   // the condition of each `{if}`'s branch
  private literalSeeds() { return new Map(this.seeds.flatMap(([s, e]): [Sym, unknown][] => e.k === "lit" && !s.question ? [[s, e.v]] : [])); }
  private sourceWrites = new Map<Sym, Stmt[]>();                         // AC-1p: every write or guess of a source
  /** How a view reads `t`: `plain`, the name through which it reads its last committed value; `live`, as it is now. */
  private viewed(e: Expr, env: Env, t: Sym, live: boolean, busy: Set<Sym>, out: { plain?: string; live?: boolean }): void {
    if (e.k === "fn" || e.k === "serverfn" || e.k === "peek") return;
    if (e.k === "latest" || e.k === "pending") return this.viewed(e.e, env, t, true, busy, out);
    if (e.k === "id") {
      const u = env.lookup(e.name); if (!u) return;
      if (u === t) { if (live) out.live = true; else out.plain ??= e.name; }
      else if (u.kind === "eq" && u.expr && u.env && !awaitsIn(u.expr) && !busy.has(u)) {
        busy.add(u); const of: { plain?: string; live?: boolean } = {};
        this.viewed(u.expr, u.env, t, live, busy, of); busy.delete(u);
        out.live ||= of.live; if (of.plain !== undefined) out.plain ??= e.name;
      }
      return;
    }
    for (const x of subExprs(e)) this.viewed(x, env, t, live, busy, out);
  }
  /** Whether every view that reads `t` reads it as it is now (`latest t`, `pending? t`). */
  private shownLive(t: Sym): boolean {
    const out: { plain?: string; live?: boolean } = {};
    for (const r of this.readers) this.viewed(r.e, r.env, t, false, new Set(), out);
    for (const a of this.apps) for (const g of a.args) this.viewed(g.e, g.env, t, false, new Set(), out);
    return !!out.live && out.plain === undefined;
  }
  /** AC-1p: every write of the source is in an action that puts it back on every path, with an `await` between: a plain
   *  read in a view never shows another value. Answers the sources it is said of. Mirrors compiler/src/check/transient.rs. */
  private neverShown(): Set<Sym> {
    const said = new Set<Sym>(), handed = new Set<Sym | undefined>();   // handed on whole (a `ref` argument, a provision): it may be written there
    const id = (e: Expr, env: Env) => e.k === "id" ? env.lookup(e.name) : undefined;
    for (const [e, at] of this.nodes) if (e.k === "call") for (const a of e.args) handed.add(id(a, at.env));
    for (const p of this.provisions) handed.add(id(p.e, p.env));
    // an answer of a declared function is only an answer; another promise (a router's `navigate`) may commit what is held (AC-1m)
    const plainWait = (e: Expr, env: Env) => { const f = e.k === "call" && e.f.k === "id" ? e.f : undefined, s = f && env.lookup(f.name); return !!f && (!s || s.kind === "import" || s.kind === "server"); };
    const line = this.line;
    for (const [t, init] of this.literalSeeds()) {
      const writes = this.sourceWrites.get(t);
      if (!writes || handed.has(t) || !t.region.isComponentRoot || !writes.every(w => w.k === "write" && !w.target.path.length && w.e.k === "lit")) continue;
      const seen = new Set<Stmt>(); let by: string | undefined, back = true;
      for (const a of this.actions) {
        if (a.name.startsWith("inferred here") || a.env.lookup(t.name) !== t) continue;
        const x = putBack(a.body, t.name, init, seen, e => plainWait(e, a.env)); back &&= x.back; if (x.held) by ??= a.name;
      }
      if (by === undefined || !back || !writes.every(w => seen.has(w))) continue;
      const away = writes.map(w => (w as Extract<Stmt, { k: "write" }>).e as Extract<Expr, { k: "lit" }>).find(e => e.v !== init);
      for (const r of this.readers) {
        const out: { plain?: string } = {}; this.viewed(r.e, r.env, t, false, new Set(), out);
        const read = out.plain; if (read === undefined) continue;
        said.add(t); this.line = r.line;
        this.err("HELD_TRANSIENT_READ", "AC-1p", `this shows ${read}${read === t.name ? "" : `, which reads ${t.name}`}, and it never changes here: ${by === "(inline)" ? "an inline \`action\`" : `action ${by}`} sets ${t.name}, waits, and puts it back before it ends, and what an action writes shows only when it ends (AC-1). Write \`guess ${t.name} := ${away ? show(away) : ""}\` in the action, which shows at once and leaves by itself (AC-3), or read \`latest ${read}\` here (R-12)`);
      }
    }
    this.line = line; return said;
  }
  /** AC-4 (2026-12-23): `refresh f`, a function that asks: each function so named, and where. */
  private loaders: [Sym, number, Env][] = [];
  /** Why no question waits for what `f` answers. A JavaScript function with no declaration may answer later. */
  private asksNothing(f: Sym, env: Env, seen = new Set<Sym>()): string | undefined {
    const now = "answers at once, so no question waits for it";
    if (f.kind === "server" || seen.has(f)) return;
    seen.add(f);
    if (f.kind === "import") return f.io ? "is a command: call it. `refresh` asks a question again" : f.declaredFn ? f.returnsPromise ? undefined : now : f.answerTy || f.value ? "is not a function that answers later" : undefined;
    if (f.instantiating) return "makes an instance, and is no question";
    const v = this.value({ k: "id", name: f.name }, env), got = V.invoke(v, [], "return");
    if (got.effects.pending || got.answer.promise || v.rejects?.length || f.rejects?.size || !f.fnTail && v.any) return;
    const waits = (e: Expr | undefined, at: Env): boolean => {
      if (e?.k === "if") return waits(e.t, at) || waits(e.f, at);
      if (e?.k === "bin") return (e.op === "&&" || e.op === "||" || e.op === "??") && (waits(e.l, at) || waits(e.r, at));
      if (e?.k !== "call" || e.f.k !== "id") return false;
      const g = at.lookup(e.f.name); if (!g) return e.f.name === "fetch";
      return (g.kind === "import" || g.kind === "server" || g.kind === "fn") && !this.asksNothing(g, at, seen);
    };
    return f.fnEnv && waits(f.fnTail, f.fnEnv) ? undefined : now;
  }
  private asksOf(e: Expr, env: Env, f: Sym, seen: Set<Sym>): boolean {
    if (e.k === "call" && e.f.k === "id") {
      const g = env.lookup(e.f.name);
      if (g === f) return true;
      if (g?.kind === "fn" && g.fnTail && g.fnEnv && !seen.has(g)) { seen.add(g); if (this.asksOf(g.fnTail, g.fnEnv, f, seen)) return true; }
    }
    return e.k !== "fn" && e.k !== "serverfn" && subExprs(e).some(x => this.asksOf(x, env, f, seen));
  }
  private refreshedLoaders() {
    for (const [f, line, env] of this.loaders) {
      const why = this.asksNothing(f, env);
      if (why) { this.line = line; this.err("INVALID_REFRESH_TARGET", "AC-4", `${f.name} ${why}`); continue; }
      for (const s of this.questions) if (s.expr && s.env && this.asksOf(s.expr, s.env, f, new Set())) this.changed.add(s);   // E-5a: its answer changes
    }
  }
  /** AC-4: `refresh x` of an equation that asks nothing itself: running it again answers the same. */
  private idleRefreshes() {
    const asks = (e: Expr, env: Env): boolean => e.k !== "fn" && e.k !== "serverfn" && e.k !== "peek" && (e.k === "await" || e.k === "call" && !!this.invocation(e, env, "return").effects.pending || subExprs(e).some(x => asks(x, env)));
    for (const [t, at] of this.refreshed) {
      if (t.kind !== "eq" || !t.eqDecl || t.reader || !t.expr || !t.env || asks(t.expr, t.env)) continue;
      for (const line of at) { this.line = line; this.err("INVALID_REFRESH_TARGET", "AC-4", `${t.name} has no question to re-ask: it awaits nothing itself, so running it again gives the same value. Refresh what it reads: the source or the equation whose own expression awaits`); }
    }
  }
  // ---- AC-3a: a guess a click can make while its value loads a new question ----
  /** A guess composes on the value as it stands. If a click can run `guess x := …` while `x` is loading a new question that
   *  the click itself started (its question reads what the click reads), the guess sits on the previous answer and the new
   *  answer replaces it, so the change disappears while it is out (D-34; Solid's OPTIMISTIC_WRITE_WHILE_LOADING, at run time).
   *  Covered when the element is inside a `loading` region whose content reads `x`, or is disabled on `x` (a form: all its
   *  submit buttons are). Before `x`'s own first answer (2026-12-22, upstream #125) a guess made from what is there, a
   *  function or a path, has nothing to be made from, whatever the click reads. The bodies include what a site gives the
   *  callback prop the handler calls. Mirrors compiler/src/check/waits.rs `guess_while_loading`. */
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
    type Site = (typeof this.apps)[number];
    // `site`: the application of the component the read is in: a read of a prop is one of what that site gives it
    const depends = (e: Expr, env: Env, t: Sym, busy: Set<Sym>, site?: Site, probes = true): boolean => {
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "serverfn" || x.k === "pending" && !probes) return false;
        const arg = this.propAt(x, env, site); if (arg) return depends(arg.e, arg.env, t, busy, undefined, probes);
        if (x.k === "id") { const u = env.lookup(x.name); if (!u) return false; if (u === t) return true; return !!(u.expr && u.env && !busy.has(u) && (busy.add(u), depends(u.expr, u.env, t, busy, site, probes))); }
        return subExprs(x).some(go);
      };
      return go(e);
    };
    /** Its own question waits with no first paint: until the first answer it has no value. */
    const unpainted = (t: Sym) => {
      const go = (x: Expr): boolean => x.k !== "fn" && x.k !== "serverfn" && x.k !== "peek" && (x.k === "await" && !x.init || subExprs(x).some(go));
      return !!t.expr && go(t.expr);
    };
    /** A guess made from the value that is there: `x => …`, or one field of it. */
    const building = (s: Extract<Stmt, { k: "optimistic" }>, env: Env) => s.target.path.length > 0 || s.e.k === "fn" || s.e.k === "id" && env.lookup(s.e.name)?.kind === "fn";
    const awaits = (t: Sym, busy: Set<Sym>): boolean => {
      if (!t.expr || !t.env || busy.has(t)) return !t.expr && !!t.rows?.().has("pending");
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
    const heldBy = (r: Region, t: Sym, site?: Site) => {
      for (let c: Region | null = r; c; c = c.parent) {
        if (c.provides.has(HOLD) && this.readers.some(rd => inside(rd.region, c!) && depends(rd.e, rd.env, t, new Set(), site))) return true;
        if (c.isComponentRoot) break;
      }
      return false;
    };
    /** A read of `t` where the element is, or around it, with no `loading` of its own: nothing there shows before `t` has
     *  a value, the element neither. */
    const shownWith = (r: Region, t: Sym, site?: Site) => {
      for (let c: Region | null = r; c; c = c.parent) {
        if (this.readers.some(rd => rd.region === c && depends(rd.e, rd.env, t, new Set(), site, false))) return true;
        if (c.isComponentRoot) break;
      }
      return false;
    };
    const disabledOn = (attrs: { name: string; e: Expr }[], env: Env, t: Sym, site?: Site) => attrs.some(a => a.name === "disabled" && depends(a.e, env, t, new Set(), site));
    const submitButtons = (ms: Markup[], out: { name: string; e: Expr }[][]) => {
      for (const m of ms) {
        if (m.k === "el") { if (m.tag === "button" && !m.attrs.some(a => a.name === "type" && !(a.e.k === "lit" && a.e.v === "submit"))) out.push(m.attrs); submitButtons(m.children, out); }
        else if (m.k === "mif") { submitButtons(m.t, out); submitButtons(m.f, out); }
        else if (m.k === "mfor" || m.k === "mview" || m.k === "loading" || m.k === "errored" || m.k === "portal") submitButtons(m.body, out);
      }
    };
    /** An element of an `{if}` that is closed at first, and that only a click on what waits for `t` opens. */
    const seeds = this.literalSeeds(), clickedWrites = new Map<Stmt, typeof this.handlers>();
    for (const hr of this.handlers) {
      const st: N[] = [hr.h];
      while (st.length) { const n = st.pop()!; if (n.k === "write" || n.k === "optimistic") clickedWrites.set(n as Stmt, [...clickedWrites.get(n as Stmt) ?? [], hr]); st.push(...kidsOf(n)); }
    }
    const openedAfter = (r: Region, t: Sym) => {
      for (let c: Region | null = r; c && !c.isComponentRoot; c = c.parent) {
        const b = this.branches.get(c), at = b && this.known(b.c, b.env, undefined, seeds);
        if (!b || at === Checker.unknown || !!at === b.then) continue;
        const names = new Set<string>(); freeNames(b.c, new Set(), names);
        const opens = [...names].flatMap(n => { const s = b.env.lookup(n)!; return (this.sourceWrites.get(s) ?? []).filter(w => !(w.k === "write" && !w.target.path.length && w.e.k === "lit" && w.e.v === seeds.get(s))); });
        if (opens.every(w => clickedWrites.get(w)?.every(h => disabledOn(h.attrs, h.env, t) || heldBy(h.region, t) || shownWith(h.region, t)))) return true;
      }
      return false;
    };
    const done = new Set<Expr>();
    for (const hr of this.handlers) {
      if (done.has(hr.h)) continue;
      done.add(hr.h);
      const submits: { name: string; e: Expr }[][] = [];
      if (hr.what === "<form> onSubmit") submitButtons(hr.kids, submits);
      // the bodies the click runs: the handler, the actions it calls by name, and what a site gives a callback prop it
      // calls, with the actions that calls (`site`: that application)
      type Body = { root: N; env: Env; via?: string; site?: Site };
      const bodies: Body[] = [{ root: hr.h, env: hr.env }], work: Body[] = [{ root: hr.h, env: hr.env }];
      const calls = (f: Expr, env: Env, site?: Site, given = "") => {
        if (f.k === "id") {
          const a = env.lookup(f.name);
          if (a?.kind === "action") for (const act of this.actions) if (act.name === f.name && act.line === a.line) bodies.push(...act.body.map(st => ({ root: st as N, env: act.env, via: `\`${f.name}\`${given}`, site })));
        }
        else if (f.k === "member" && f.o.k === "id" && !site) {
          const props = env.lookup(f.o.name); if (props?.kind !== "props") return;
          const prop = `\`${f.o.name}.${f.p}\``;
          for (const a of this.apps) if (a.comp === props.region) for (const p of a.passed) if (p.field === f.p) {
            if (p.e.k === "fn") { const b = { root: p.e as N, env: p.env, via: `what ${prop} is given`, site: a }; bodies.push(b); work.push(b); }
            else calls(p.e, p.env, a, `, given as ${prop}`);
          }
        }
      };
      if (hr.h.k !== "fn") calls(hr.h, hr.env);
      while (work.length) {
        const b = work.pop()!;
        if (b.root.k === "call") calls((b.root as Extract<Expr, { k: "call" }>).f, b.env, b.site);
        work.push(...kidsOf(b.root).map(root => ({ ...b, root })));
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
            const guess = n as Extract<Stmt, { k: "optimistic" }>, tn = guess.target.name, site = b.site;
            const t = b.env.lookup(tn);
            const asks = !!t && asksAbout(t, inputs);
            if (t && !seen.has(t)
              && awaits(t, new Set()) && (asks || building(guess, b.env) && unpainted(t) && ![hr.region, ...site ? [site.site] : []].some((r, i) => shownWith(r, t, i ? undefined : site) || openedAfter(r, t)))
              && !disabledOn(hr.attrs, hr.env, t, site)
              && !(submits.length > 0 && submits.every(at => disabledOn(at, hr.env, t, site)))
              && !heldBy(hr.region, t, site) && !(site && heldBy(site.site, t))) {
              seen.add(t);
              this.line = hr.line;
              this.err("GUESS_WHILE_LOADING", "AC-3a", `${hr.what} ${b.via ? `starts ${b.via}, which can run` : "can run"} \`guess ${tn}\` ${asks ? `while ${tn} is loading a new question (its question reads what the click reads): the guess composes on the previous answer, and the new answer replaces it, so the change disappears while it is out (D-34)` : `before ${tn} has its first answer: the guess is made from the value that is there, and there is none yet, so the click fails or shows nothing`} — put the element inside the \`loading\` region whose content reads ${tn}, ${asks ? `or give it \`disabled={pending? ${tn}}\`, or keep the pending change in a source of its own until it lands` : `or give ${tn} a first paint, \`${tn} = await … -> …\``}`);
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
      if (!t.expr || !t.env || busy.has(t)) return !t.expr && !!t.rows?.().has("absent");
      busy.add(t);
      const env = t.env;
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "peek") return false;
        if (x.k === "await") return !x.init;
        if (x.k === "call" && this.invocation(x, env, "return").effects.pending && !(x.f.k === "id" && this.seededResult(env.lookup(x.f.name)))) return true;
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
  /** MO-1f: a local name an import binds is bound once in its module — by one import binding (a value or a
   *  type-only import, whichever module it comes from) and by no declaration of the same block (a value, a
   *  context, an error class or a type). JavaScript has one binding per name in a module scope: a second one is a
   *  SyntaxError at load (or, for types, two meanings the TypeScript projection refuses). Re-exports bind nothing. */
  private importNamesOnce(decls: Decl[]) {
    const bound = new Map<string, number>();
    for (const d of decls) {
      if (d.k !== "import" || d.reexport) continue;
      for (const n of d.names) {
        const first = bound.get(n.alias);
        if (first === undefined) { bound.set(n.alias, d.line); continue; }
        this.line = d.line;
        this.err("DUPLICATE_DECLARATION", "MO-1f", `${n.alias} is imported twice (line ${first} and here): a name binds one thing in a module — rename one (\`import { ${n.name} as … }\`)`);
      }
    }
    for (const d of decls) {
      if (d.k === "import" || d.k === "effect" || d.k === "provide" || !("name" in d)) continue;
      const first = bound.get(d.name);
      if (first === undefined) continue;
      this.line = d.line;
      this.err("DUPLICATE_DECLARATION", "MO-1f", `${d.name} is imported (line ${first}) and declared here: a name binds one thing in a module — rename the declaration or the import (\`import { … as … }\`)`);
    }
  }

  /** R-io-5b: `Promise.all`, as `export pure fn all<T>(asks: Promise<T>[]): Promise<T[]>` declares it. */
  private bindPromiseAll(env: Env) {
    const aliases = jsAliases([], "<T>"), answerTy = "Promise<T[]>", value = jsCallContract(["Promise<T>[]"], undefined, answerTy, aliases);
    this.bind(env, PROMISE_ALL, { kind: "import", name: PROMISE_ALL, region: env.region, line: 0, returnsPromise: true, waits: [0], answerTy, declaredFn: true, rejects: new Set(["Error"]), ...(value && { value, records: underKey(V.ANSWER, hostRecords(answerTy, value, aliases)) }) });
  }
  private block(decls: Decl[], view: Markup[], env: Env, ctx: Ctx) {
    this.importNamesOnce(decls);
    if (!env.region.parent) this.bindPromiseAll(env);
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
        else for (const { alias, name } of d.names) this.bind(env, alias, { kind: "import", ...(d.from === "./prelude" && ["map", "filter"].includes(name) && { lists: ["return" as const] }), name: alias, region: env.region, line: d.line, io: !d.pure, rejects: new Set(d.fails ?? ["Error"]), side: d.side, undeclared: d.from, ...(!d.pure && !d.side && !d.fails && { readBinding: name }) });   // R-io-4, R-f-8, SF-5
        for (const { alias } of d.names) { const s = env.vars.get(alias); if (s) this.importSyms.add(s); }
        continue;
      }
      if (d.k === "typedecl") { const m = /^type\s+\w+\s*=\s*([\s\S]*)$/.exec(d.text ?? ""); if (m && scalarType(m[1].trim())) this.scalarAliases.add(d.name); const r = /^(?:type\s+\w+\s*=\s*|interface\s+\w+\s*(?=\{))([\s\S]*)$/.exec(d.text ?? ""); if (r && !this.typeAliases.has(d.name)) this.typeAliases.set(d.name, r[1].trim()); continue; }   // EF-1b: a local type's text   // AC-1g: a local alias of a plain value
      if (d.k === "effect" || d.k === "provide") continue;
      if (d.k === "context") {                                                             // RG-7: a declared context — its identity is the declaration, not its spelling
        if (env.vars.has(d.name) && !this.importSyms.has(env.vars.get(d.name)!)) this.err("DUPLICATE_DECLARATION", "E-7", `${d.name} is declared twice in one block`);
        const contract = (d.type && ROW_WORDS.test(d.type)) || d.exported ? this.contractOf(d.type) : null;   // RG-7e: written rows, or exported (its type is then the contract: no row words, no rows)
        if (d.source) this.err("SOURCE_CONTEXT", "O-4", `context ${d.name}: source … is withdrawn (RG-7c, 2026-10-31): what is provided is read beneath it — provide the writes you allow, as actions (\`context ${d.name}: { current: T; set: (v: T) => void }\`)`);
        this.bind(env, d.name, { kind: "context", name: d.name, region: env.region, line: d.line, ctx: { key: `${this.opts.file ?? "main.rx"}#${d.name}${env.region.parent ? `@${this.seq++}` : ""}`, source: d.source, dflt: !!d.dflt, contract } });
        if (d.dflt) this.provisions.push({ key: env.vars.get(d.name)!.ctx!.key, e: d.dflt, env, dflt: true });
        continue;
      }
      if (env.vars.has(d.name) && env.vars.get(d.name)!.kind !== "import" && !this.importSyms.has(env.vars.get(d.name)!)) this.err("DUPLICATE_DECLARATION", "E-7", `${d.name} is declared twice in one block`);   // an imported name: importNamesOnce (MO-1f)
      const shadowed = env.parent?.lookup(d.name);
      if (shadowed && this.importSyms.has(shadowed)) this.err("SHADOWED_IMPORT", "MO-1d", `${d.name} shadows the imported ${d.name}: rename one (\`import { ${d.name} as … }\`)`);
      const sym: Sym = { ...(d.k === "error" && { errorKey: (this.opts.file ?? "main.rx") + "#" + d.name + (env.region.parent ? "@" + env.region.id : "") }), kind: d.k === "fn" ? "fn" : d.k === "component" ? "comp" : d.k === "action" ? "action" : d.k === "server" ? "server" : d.k === "source" ? "source" : d.k === "error" ? "errclass" : "eq", name: d.name, region: env.region, line: d.line };
      if (d.k === "server") sym.params = d.params.map(name => ({ name, ref: false }));
      if (d.k === "source") sym.question = !!d.question;
      if ((d.k === "source" || d.k === "eq") && d.key !== undefined) sym.rowKey = d.key;   // ST-4d: what its rows are keyed by
      if (d.k === "action") { sym.io = true; sym.actDecl = d; sym.arity = [d.optionalFrom ?? d.params.length, d.params.length]; }                 // R-io-2: an action is io; AC-1f: its parameters
      if (d.k === "fn") d.params.forEach((p, i) => { for (const words of p.type ? strayWords(p.type) : []) this.err("CONTRACT_WORD_UNREAD", "MO-10m", `\`${words}\` on fn ${d.name}'s parameter ${i + 1} (\`${p.name}\`) sits where no contract is read: words go right after the parameter's \`:\` or a field's \`:\` of its record (also a record member of an intersection), not in a nested record, a function type's parameter, a type argument or a union member — move it to the parameter or top-level field it describes, name the nested callback in a record field of its own, or drop the word`); });   // MO-10m: a word where the signature is not read is refused
      if (d.k === "fn") { const types = d.params.map(p => p.type), keys = marked(types, "key"), keyed = marked(types, "keyed"); if (keyed && !keys) this.err("KEYED_WITHOUT_KEY", "MO-10l", `\`keyed\` on fn ${d.name}: work cached under a key needs a parameter or field marked \`key\``); if (keys) sym.keys = keys; if (keyed) sym.keyed = keyed; }   // G3: `key`/`keyed` on a native parameter restrict its callers only (MO-10l), so they hold from the start
      if (d.k === "fn") { sym.params = d.params; sym.instantiating = instantiates(d, this.opts.calculations); sym.fnDecl = d; sym.declEnv = env; if (sym.instantiating && factoryFields(d.tail)) sym.value = { owned: true }; }
      if (d.k === "component") { sym.comp = d; sym.compRegion = this.region(env.region, "component", { component: true, name: d.name }); if (d.propsType) sym.compRegion.slots = Object.fromEntries(typeViews(d.propsType, decls, this.opts).slots.map(([name, slot]) => [name, { render: true as const, ...slot }])); this.compSyms.set(sym.compRegion, sym); sym.compRegion.key = `${this.opts.file ?? "main.rx"}#${d.name}${env.region.parent ? `@${sym.compRegion.id}` : ""}`; }   // E-5a
      if (d.k === "eq" || d.k === "source" && d.question) this.questions.push(sym);
      if (d.k === "eq") { sym.eqDecl = d; this.eqSyms.push(sym); }
      if (d.k === "eq") { sym.mapsRecords = !d.key && mapsIntoRecords(d.e); if (d.e.k === "id") { const t = env.lookup(d.e.name); if (t?.io) sym.io = true; } this.foreignPart(sym, d.e, env); if (d.e.k === "call" && d.e.f.k === "id" && env.lookup(d.e.f.name)?.carrier) { const by = env.lookup(d.e.f.name)!; sym.carried = { args: d.e.args, env, ...(by.under ? { under: by.under } : {}) }; } sym.carriedExpr = { e: d.e, env }; sym.val = { e: d.e, env }; }   // MO-11o; MO-10k
      if (d.k === "eq") { const sf = unwrapServer(d.e); if (sf) { sym.kind = "server"; sym.params = sf.params.map(name => ({ name, ref: false })); this.serverExprs.set(sf, sym); } }   // SF-1d: a wrapped server fn is one, its rows the function's
      this.bind(env, d.name, sym);
      if (d.k === "eq" && d.e.k === "fn") this.fnOwner.set(d.e, sym);                      // MO-10k
      if (d.k === "eq" && d.perRow) {                                                     // RG-2d: each row is a region, as a view's `for` row (RG-2a); its element a constant (RG-2b)
        const r = this.region(env.region, "for"); const inner = new Env(env, r);
        inner.vars.set(d.perRow.elem, { kind: "value", name: d.perRow.elem, region: r, line: d.line, rowOf: { e: d.perRow.xs, env } });
        this.rowEnvs.set(d, inner);
      }
    }
    // Resolve written error names only after aliases and forward declarations are in scope.
    const errorKey = (n: string) => classKey(env, n);
    for (const d of decls) {
      if (d.k === "context") {
        const contract = env.vars.get(d.name)?.ctx?.contract;
        if (contract) contract.fails = new Set([...contract.fails].map(errorKey));
      }
      if (d.k === "action" && d.rejects) env.vars.get(d.name)!.rejects = new Set(d.rejects.map(errorKey));
      if (d.k === "import" && d.fails && !d.declared && !d.resolved) {
        const fails = new Set(d.fails.map(errorKey));
        for (const { alias } of d.names) { const s = env.vars.get(alias); if (s) s.rejects = fails; }
      }
    }
    // EF-5a: a transparent wrapper around one io setup can be launched manually. No extra state, refs or computations.
    for (const d of decls) {
      if (d.k !== "fn" || d.row || d.ret && !tyDisposer(d.ret) || d.params.some(p => p.ref) || d.decls.length !== 1) continue;
      const eq = d.decls[0];
      if (eq.k !== "eq" || eq.deferred || eq.key !== undefined || d.tail.k !== "id" || d.tail.name !== eq.name) continue;
      const e = eq.e;
      if (e.k === "call" && e.f.k === "id" && e.f.name !== eq.name && !d.params.some(p => e.f.k === "id" && p.name === e.f.name) && env.lookup(e.f.name)?.manualHost &&
          e.args.every(a => a.k === "lit" || a.k === "id" && d.params.some(p => p.name === a.name)))
        {
          const host = env.lookup(e.f.name)?.value;
          env.vars.get(d.name)!.value = { disposer: true, ...(host?.cleanup && { cleanup: true }) };
        }
    }
    this.serverIo(decls, env);
    this.forwardedProps(decls, env);
    this.outletComponents(decls, env);
    // MO-10k: what a fn or an action of this module may give back, by mention (every name of the block is bound now)
    for (const d of decls) {
      if (d.k !== "fn" && d.k !== "action") continue;
      const names = new Set<string>(); const look: Look = { builtin: (n: string) => !env.lookup(n), prim: x => this.declPrim(x, env) };
      if (d.k === "fn") flowsFn(d.params, d.decls, d.tail, look, names); else flowsReturns(d.body, new Set(d.params), new Map(), look, names);
      env.vars.get(d.name)!.retFlows = { names, env };
    }
    for (const d of decls) if (d.k === "source" && !d.question) { const s = env.vars.get(d.name)!; s.failsT = this.failsThunk(d.init, env); this.seededIn.set(env.region, [...this.seededIn.get(env.region) ?? [], s]); }
    for (const d of decls) if (d.k === "source" && !d.question) { const t = env.vars.get(d.name)!; (t.writes ??= []).push({ e: d.init, env, init: true }); }   // G7: what it holds before any write — a field an updater moves (`g := c => ({ ...c, click: c.other })`)   // R-f-2: a source holds what its initializer gave it — an error, if that failed (found by S-ai2-settings)
    for (const d of decls) if ((d.k === "eq" || (d.k === "source" && d.question))) {
      const e = d.k === "eq" ? d.e : d.init; const sym = env.vars.get(d.name)!; const at = d.k === "eq" && d.perRow ? this.rowEnvs.get(d)! : env;
      const also: [Expr, Env] | undefined = d.k === "eq" && d.perRow ? [d.perRow.xs, env] : undefined;   // RG-2d: the list waits and fails as its rows do, and as the list it maps
      sym.rows = this.rowsThunk(e, at, also, true); sym.expr = e; sym.env = at; sym.failsT = this.failsThunk(e, at, also);
    }
    // 2. C-1 over this block's equations (the static graph, CN-3a): only an equation's own `pre` breaks a cycle
    this.cycles(decls, env);
    // 3. each declaration
    for (const d of decls) { this.line = d.line; this.decl(d, env, ctx);
    }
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
    if (d.side) this.err("IMPORT_ROW_MISMATCH", "SF-5", `\`${d.side}\` says where a JavaScript module runs, and ${d.from} is .rx: it runs on both sides and is in the files every visitor gets. Take \`${d.side}\` out${d.side === "server" ? "; what only the server may have goes in a `server fn`'s body, or in a JavaScript module it imports with `import server`" : ""}`);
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
        case "source": sym = { kind: "source", records: x.records, name: alias, region: env.region, line: d.line, question: x.question, value: x.value, imported: d.from, fromModule: d.from, rows: rowsOf(x.rows), failsT: failsOf(x.fails) }; break;
        case "eq": sym = { kind: "eq", records: x.records, name: alias, region: env.region, line: d.line, io: x.io, value: x.value, fromModule: d.from, rows: rowsOf(x.rows), failsT: failsOf(x.fails), ...(x.fixed ? { exportFixed: true } : {}), ...(x.page && { page: x.page }) }; break;
        case "fn": sym = { kind: "fn", ...(x.page && { page: x.page }), asks: x.asks ?? ["*"], updates: x.updates, records: x.records, name: alias, region: env.region, line: d.line, ...(x.keeps?.length ? { sigKeeps: x.keeps } : {}), ...(x.mutates?.length ? { sigMutates: x.mutates } : {}), ...(x.accepts?.length ? { sigAccepts: x.accepts } : {}), ...(x.answers?.length ? { sigAnswers: x.answers } : {}), ...(x.relays?.length ? { sigRelays: x.relays } : {}), ...(x.invokes?.length ? { sigInvokes: x.invokes } : {}), sigData: x.data ?? [], ...(x.answersData ? { answersData: true } : {}), value: x.value, needs: x.needs, borrows: x.borrows, callRead: { ...(x.rows.includes("pending") && { pending: true }), ...(x.fails.length && { fails: x.fails }) }, params: x.params, instantiating: x.instantiating, lists: x.lists, exportFixed: x.rows.includes("fixed"), rows: rowsOf(x.rows.filter(r => r !== "fixed")), failsT: failsOf(x.fails), canFail: [...x.fails].length > 0, rejects: new Set(x.rejects) };
          // G3/G4: a native signature's words, as its module wrote them; `handler` only where the signature's own summary runs
          // no such callback in a computation (else the module refused it, or the row was edited)
          { const types = x.params.map(p => p.type), keys = marked(types, "key"), keyed = marked(types, "keyed"), cbs = provenHandlers(marked(types, "handler"), x.value ?? {})[0]; if (keys) sym.keys = keys; if (keyed) sym.keyed = keyed; if (cbs) sym.cbs = cbs; }
          break;
        case "action": sym = { kind: "action", sigMutates: x.mutates, lists: x.lists, ...(x.value && { value: x.value }), sigWrites: x.writes, ...(x.stores?.length && { sigStores: x.stores }), name: alias, region: env.region, line: d.line, io: true, ...(x.accepts?.length ? { sigAccepts: x.accepts } : {}), ...(x.answers?.length ? { sigAnswers: x.answers } : {}), ...(x.rejects?.length ? { rejects: new Set(x.rejects) } : {}), ...(x.keeps?.length ? { sigKeeps: x.keeps } : {}), ...(x.relays?.length ? { sigRelays: x.relays } : {}), ...(x.invokes?.length ? { sigInvokes: x.invokes } : {}), sigData: x.data ?? [], ...(x.awaits ? { awaits: true } : {}), ...(x.strays ? { strays: true } : {}), ...(x.joins?.length ? { joins: x.joins } : {}), ...(x.nowait?.length ? { nowait: x.nowait } : {}),
          arity: x.params && [x.params.filter(n => !n.endsWith("?")).length, x.params.length] }; break;
        case "server": { const rj = new Set(x.rejects); sym = { kind: "server", asks: x.asks ?? ["*"], updates: x.updates, name: alias, region: env.region, line: d.line, io: x.io, params: x.params.map(n => ({ name: n, ref: false })), rejects: rj, serverRejects: () => rj }; break; }
        case "errclass": sym = { kind: "errclass", errorKey: sig.origins?.has(name) ? key : name, name: alias, region: env.region, line: d.line }; break;
        case "comp": { const r = this.region(null, "imported", { component: true, name: alias }); r.sig = x.sig; r.key = key; sym = { kind: "comp", name: alias, region: env.region, line: d.line, compRegion: r, ...(x.sig.outlet ? { outlet: true } : {}) };   /* MO-11p */ { const cp = Object.entries(x.sig.props).filter(([, v]) => v.renders).map(([k]) => k); if (cp.length) this.carriedProps.set(r, new Set(cp)); } { const ph = Object.entries(x.sig.props).flatMap(([k, v]) => (v.takes ?? []).map(([p, h, c]) => [`${k}.${p}`, h, c] as [string, boolean, string[]])); if (ph.length) this.propHeld.set(r, ph); } break; }   // E-5a; MO-11o: the props it renders what they carry
        case "context": sym = { kind: "context", value: x.value, name: alias, region: env.region, line: d.line, ctx: { key: x.key, source: x.source, dflt: x.dflt, contract: { rows: new Set(x.rows), fails: new Set(x.fails) }, ...(x.state && { state: x.state }) } }; break;
      }
      sym.origin = origin;
      if ("state" in x && x.state) sym.state = x.state;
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
  /** MO-8: bind a JS import's names from its declaration file. Only a draft’s default io defers to `pure` on the import,
   *  `fails` is refused, and a name it does not declare is not exported. */
  private importDeclared(d: Extract<Decl, { k: "import" }>, env: Env) {
    const decls = this.opts.declarations?.get(d.declared!) ?? []; const file = d.declared!.split("/").pop();
    const generated = /(^|\/)node_modules\/\.rx-types\//.test(d.declared!) || this.opts.generated?.has(d.declared!) ? d.from : undefined;   // MO-8l: a draft, by its place or its `//@ generated` line
    // R-f-1, SV-5a: a declared constructor and all rows that name it have one identity.
    const module = d.declaredKey ?? d.declared!;
    const errorKey = (n: string) => decls.some(x => x.kind === "error" && x.name === n) ? module + "#" + n : n;
    const jsKeys = (names?: string[]) => (names ?? []).map(n0 => {                          // MO-12a: a JS context's key is its declaration file's
      const [n, unless] = needParts(n0);   // MO-12e
      if (!decls.some(y => y.kind === "context" && y.name === n)) this.err("NOT_EXPORTED", "MO-12", `${file} names context ${n} in uses(…) or provides(…) but declares none: add \`export context ${n}\``);
      return `${module}#${n}${unless === undefined ? "" : UNLESS + unless}`;
    });
    if (d.fails) this.err("IMPORT_ROW_MISMATCH", "MO-8", `${d.from}'s rows are declared in ${file}: \`fails\` on the import cannot restate them`);
    const bindComp = (x: Extract<JsDecl, { kind: "comp" }>, alias: string) => {   // MO-11a: a Solid component — its declaration is its summary
        const gives = jsKeys(x.provides);   // MO-12c: provided to everything it renders
        const sig: CompSig = { own: x.fails.map(cls => ({ cls: errorKey(cls), what: `${alias}'s root`, at: file })), requires: jsKeys(x.uses), props: { "*": { f: new Set(), p: new Set(gives), rendered: true } }, shape: x.content };   // MO-11b: an undeclared prop is read too; MO-12b: what it uses itself
        for (const p of x.props) sig.props[p.name] = { f: p.catches === "*" ? "all" : new Set(p.catches?.map(errorKey) ?? []), p: new Set(gives), rendered: true, ...(p.component ? { component: true } : {}), ...(p.render ? { render: true, optional: p.optional } : {}), ...(p.callback ? { callback: true } : {}), ...(p.pure ? { pure: true } : {}) };
        const calls = x.props.filter(p => p.pure).map(p => ["", p.name]);
        if (calls.length) sig.calls = calls;
        const r = this.region(null, "imported", { component: true, name: alias }); r.sig = sig; r.js = true; if (generated) r.draft = generated;   // MO-8l
        if (x.controls?.length) this.controls.set(r, x.controls);   // MO-11t
        for (const p of x.props) if (p.type && (voidCallback(p.type) || tyLoose(p.type))) this.addDrop(r, tyLoose(p.type) ? p.name + ".**" : p.name, d.line);   // R-f-6a: `any` says nothing of what the component does with the answer
        const cp = x.props.filter(p => p.carried).map(p => p.name); if (cp.length) this.carriedProps.set(r, new Set(cp));   // MO-11o
        this.bind(env, alias, { kind: "comp", name: alias, region: env.region, line: d.line, compRegion: r, ...(x.outlet ? { outlet: true } : {}) });
    };
    for (const { name, alias } of d.names) {
      const x = decls.find(y => y.name === name);
      // MO-11q: `export component Dialog.Root(…)`: the import's members, each a component named as it is written (`<Dialog.Root>`)
      const members = decls.filter((y): y is Extract<JsDecl, { kind: "comp" }> => y.kind === "comp" && y.name.startsWith(name + "."));
      for (const m of members) bindComp(m, alias + m.name.slice(name.length));
      if (!x && members.length) { this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: false, rejects: new Set(["Error"]) }); continue; }   // the object itself: a value
      if (!x) { this.err("NOT_EXPORTED", "MO-8", `${file} declares no export ${name} (declare it, or it is not ${d.from}'s)${generated ? (d.from.startsWith(".") ? `; ${file} is a generated draft of ${d.from}'s types (MO-8l), made for what the app imported then: run \`rx-declare ${d.from} --out ${file}\` again to draft what it imports now, or declare it there (its \`//@ generated\` line goes only once each row is decided)` : `; ${file} was drafted from ${d.from}'s types (MO-8l): a build redrafts it for what the app imports, or declare ${d.from} in rx-types/${d.from}.d.rx`) : ""}`); this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: true }); continue; }
      if (x.kind === "type" || x.kind === "from" || x.kind === "context") continue;   // MO-12a: a JS context is named only by its declaration file's rows
      if (x.kind === "value") {
        const aliases = jsAliases(decls, undefined);
        const value = !x.type || tyClean(jsReturnType(x.type, aliases)) === "any" ? V.ANY_JS : jsResultEffects(x.type, aliases);
        const records = value && x.type ? hostRecords(jsReturnType(x.type, aliases), value, aliases) : [];
        this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: false, callIo: true, value, records, noncallable: !!x.type && tyMembers(x.type, false).every(m => tyScalar(m) || m === "Window" && !decls.some(d => d.name === m)), rejects: new Set(["Error"]) }); continue; }   // MO-8g: a value, read as any import, never io; a call of it is a JS call, io (R-io-4: its row says nothing of what a call does)
      if (x.kind === "error") { this.bind(env, alias, { kind: "errclass", errorKey: errorKey(name), name: alias, region: env.region, line: d.line }); continue; }
      if (x.kind === "comp") { bindComp(x, alias); continue; }   // MO-11a
      const installed = d.declared!.split(/(?:^|\/)node_modules\//).at(-1)!;
      const draftIO = this.opts.generated?.has(d.declared!) && (installed === d.declared || installed.startsWith(".rx-types/")) && !x.trusted && !x.cleanup;
      const io = !x.pure && !(d.pure && draftIO);
      if (d.pure && io) this.err("IMPORT_ROW_MISMATCH", "MO-8", `${name} is declared io in ${file} (\`export fn\`, not \`export pure fn\`); \`pure\` on the import cannot lower it`);
      if (d.side && x.side && x.side !== d.side) this.err("IMPORT_ROW_MISMATCH", "SF-5", `${name} is declared \`${x.side}\` in ${file}; \`${d.side}\` on the import cannot restate it`);
      const aliases = jsAliases(decls, x.tparams);
      const ret = x.ret && jsReturnType(x.ret, aliases);
      // a rest parameter takes every argument from there on: its items, the first eight
      const rest = x.params.at(-1)?.startsWith("...") ? tyStep(x.ptypes?.at(-1) ?? "", "elem") : undefined;
      const params = rest === undefined ? x.ptypes ?? [] : [...x.ptypes!.slice(0, -1), ...Array(8).fill(rest) as string[]];
      const result = jsCallContract(params, x.cbs, x.ret, aliases, !x.instantiates);   // a primitive's own answer is read as its row says: what it is given is asked where it is set up
      const value = V.join(x.shape === "setup" ? { setup: "host" as const, ...result } : result ?? {},
        x.cleanup ? { disposer: true, cleanup: true } : {});
      const records = value && ret ? underKey(V.ANSWER, hostRecords(ret, value, aliases)) : [];
      const present = ret ? tyMembers(ret, true) : [];
      const manualHost = !x.pure && !x.uses?.length && !x.refs?.some(Boolean) && present.length === 1 && tyDisposer(present[0]);
      if (x.instantiates) { this.bind(env, alias, { kind: "fn", answerTy: ret, records, ...(value && { value }), name: alias, region: env.region, line: d.line, params: x.params.map((n, i) => ({ name: n, ref: !!x.refs?.[i] })), instantiating: true, manualHost, foreign: x.shape, rows: () => new Set(), failsT: () => ({ cls: new Set(), props: [] }), rejects: new Set(), ...(x.uses ? { needs: jsKeys(x.uses) } : {}), ...(x.provides ? { gives: jsKeys(x.provides) } : {}), ...(x.nests ? { nests: x.nests } : {}), ...(x.held ? { held: x.held.map(([p, held, fails]) => [p, held, fails.map(errorKey)] as [string, boolean, string[]]) } : {}), ...(x.cbs ? { cbs: x.cbs } : {}), ...(x.keys ? { keys: x.keys } : {}), ...(x.keyed ? { keyed: x.keyed } : {}), sigKeeps: x.keeps, ...(x.relays ? { sigRelays: x.relays } : {}), ...(x.renders ? { renders: true } : {}), ...(x.rendersRoot ? { rendersRoot: true } : {}), ...(x.carries ? { carries: jsKeys(x.carries) } : {}), ...(x.carrier ? { carrier: true } : {}), ...(x.under ? { under: x.under } : {}), ...(x.drafts ? { drafts: x.drafts } : {}), ...(x.partDrafts ? { partDrafts: x.partDrafts } : {}), ...(x.forwards ? { forwards: true } : {}), ...(x.methods ? { methods: x.methods } : {}), ...(ret ? { retTy: ret } : {}), ...(x.ret !== undefined && tyAdmitsNothing(x.ret) ? { retNothing: true } : {}), ...(generated ? { generated } : {}) }); continue; }   /* R-g (2026-12-14): retTy is the declared answer through its aliases (\`Router\` is its record), so a method's declared type is read */   // MO-10a: a primitive is an instantiation (RG-6)
      const readBinding = io && draftIO && !(ret && (["void", "never", "undefined"].includes((promisePayload(ret) ?? ret).trim()) || tyDisposer(ret))) ? name : undefined;
      this.bind(env, alias, { kind: "import", answerTy: ret, records, readBinding, ...(value && { value }), name: alias, region: env.region, line: d.line, io, ...(x.ret !== undefined && tyAdmitsNothing(x.ret) ? { retNothing: true } : {}), returnsPromise: x.kind === "fn" && (!!x.rejects || ret !== undefined && promisePayload(ret) !== undefined), waits: params.flatMap((t, i) => { const item = t && tyStep(t, "elem"); return item && promisePayload(item) !== undefined ? [i] : []; }), ...(!x.pure && ret !== undefined && tyDisposer(ret) ? { value: { ...value, disposer: true } } : {}), rejects: new Set(x.rejects?.map(errorKey) ?? ["Error"]), side: x.side ?? d.side, ...(x.kind === "fn" && x.cbs ? { cbs: x.cbs } : {}), ...(x.kind === "fn" && x.keys ? { keys: x.keys } : {}), ...(x.kind === "fn" && x.keyed ? { keyed: x.keyed } : {}), sigKeeps: x.kind === "fn" ? x.keeps : undefined, ...(x.kind === "fn" && x.relays ? { sigRelays: x.relays } : {}), ...(x.kind === "fn" && x.drafts ? { drafts: x.drafts } : {}), ...(x.kind === "fn" && x.draftArgs ? { draftArgs: x.draftArgs } : {}), ...(x.kind === "fn" && x.partDrafts ? { partDrafts: x.partDrafts } : {}), ...(x.kind === "fn" && x.forwards ? { forwards: true } : {}), ...(x.kind === "fn" && x.rejects?.length ? { rejectsDeclared: true } : {}), ...(x.kind === "fn" ? { row: `${d.declared}#${name}`, ...(x.updates && { updates: x.updates.map(n => `${d.declared}#${n}`) }), declaredFn: true, openResult: !ret || /^(any|unknown|object)$/.test(ret.trim()) } : {}), ...(generated ? { generated } : {}) });
    }
  }
  /** CN-3d: `e` can have no value on the first load: it awaits without a first paint, here or in an equation it reads,
   *  counting only what the first load surely asks (a question behind a condition, `c ? null : await f()`, `c && await
   *  f()`, a `catch`'s alternative, waits only if `c` lets it). The crate's `expr_absent` with `first`, step for step. */
  private seededResult(s: Sym | undefined): boolean {
    if (!s || s.kind !== "fn") return false;
    if (!s.fnTail) return !!s.rows?.().has("seeded");
    let e: Expr | undefined = s.fnTail, env = s.fnEnv;
    const seen = new Set<Sym>();
    while (e?.k === "id") {
      const t: Sym | undefined = env?.lookup(e.name);
      if (!t || seen.has(t)) return false;
      seen.add(t); e = t.expr; env = t.env;
    }
    return e?.k === "await" && !!e.init;
  }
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
        case "call": if (this.invocation(x, env, "return").effects.pending && !(x.f.k === "id" && this.seededResult(env.lookup(x.f.name)))) return true; break;
        case "member": case "index": if (this.heldField(x, env)?.[1]) return true; break;   // MO-10f: a field that holds
        case "id": { const t = env.lookup(x.name); if (t && t !== own && (t.kind === "eq" || t.kind === "source") && this.symFirstAbsent(t, memo, busy)) return true; continue; }
      }
      stack.push(...subExprs(x));
    }
    return false;
  }
  private symMayBeAbsent(t: Sym, busy: Set<Sym>, memo = new Map<Sym, boolean>()): boolean {
      if (memo.has(t)) return memo.get(t)!;
      if (!t.expr || !t.env || busy.has(t)) return !t.expr && !!t.rows?.().has("absent");
      busy.add(t);
      const env = t.env;
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "serverfn" || x.k === "peek") return false;
        if (x.k === "await") return !x.init;
        if (x.k === "call" && this.invocation(x, env, "return").effects.pending && !(x.f.k === "id" && this.seededResult(env.lookup(x.f.name)))) return true;
        if ((x.k === "member" || x.k === "index") && this.heldField(x, env)?.[1]) return true;   // MO-10f: a field that holds
        if (x.k === "id") { const u = env.lookup(x.name); return !!u && u !== t && (u.kind === "eq" || u.kind === "source") && this.symMayBeAbsent(u, busy, memo); }
        return subExprs(x).some(go);
      };
      const out = go(t.expr);
      busy.delete(t); memo.set(t, out);
      return out;
    }
  private exportedRows(s: Sym): string[] {
    const rows = new Set(s.rows?.());
    rows.delete("first"); rows.delete("absent");
    if (this.symFirstAbsent(s, new Map(), new Set())) rows.add("first");
    if (this.symMayBeAbsent(s, new Set())) rows.add("absent");
    return [...rows].sort();
  }
  private arrowArgument(name: string, env: Env, arrow: Expr) {
    let s = env.lookup(name);
    for (let i = 0; s && i < 32; i++) {
      if (s.ofFn === arrow) return s.paramIx;
      if (s.val?.e.k !== "id") return;
      s = s.val.env.lookup(s.val.e.name);
    }
  }
  private symFirstAbsent(s: Sym, memo: Map<Sym, boolean>, busy: Set<Sym>): boolean {
    if (memo.has(s)) return memo.get(s)!;
    if (!s.expr || !s.env || busy.has(s)) return !s.expr && !!s.rows?.().has("first");
    busy.add(s); const out = this.firstAbsent(s.expr, s.env, s, memo, busy); busy.delete(s); memo.set(s, out); return out;
  }
  /** MO-10g: closures passed where a declared JS fn takes a callback — their bodies are imperative scope, as a handler's. */
  private callbackFns = new WeakSet<Expr>();
  /** MO-11k: view lambdas in a render-prop position (the only child of a JS component whose `children` gives a View). */
  private viewFns = new WeakSet<Markup>();
  /** MO-10l: the arguments of a call a declaration marks (`key`, `keyed`): each whole argument, or a field of a record one. */
  private markedArgs(env: Env, args: Expr[], marks?: ([boolean, string[]] | null)[]): [string, Expr, Env][] {
    const out: [string, Expr, Env][] = [];
    args.forEach((a, i) => {
      const m = marks?.[i]; if (!m) return;
      if (m[0]) { out.push([`argument ${i + 1}`, a, env]); return; }
      let scope = env;
      const seen = new Set<Sym>();
      while (a.k === "id") {
        const sym = scope.lookup(a.name);
        if (!sym || seen.has(sym) || (sym.kind !== "eq" && sym.kind !== "value")) break;
        seen.add(sym);
        const next = sym.expr && sym.env ? { e: sym.expr, env: sym.env } : sym.val;
        if (!next) break;
        a = next.e; scope = next.env;
      }
      if (a.k === "rec") for (const f of a.fields) if (!("spread" in f) && m[1].includes(f.key)) out.push([f.key, f.v, scope]);
    });
    return out;
  }
  /** MO-10l: what a value reads that can change, by leaf, with how it is written: a source, a prop's field (`p:…:field`,
   *  `*` for all of them), a context, or a name the checker cannot see into (a parameter, a row, a JS result). An equation,
   *  a local, a closure and a local fn are seen through to what they read. */
  private readLeaves(x: unknown, env: Env, bound: Set<string>, seen: Set<Sym>, out: Map<string, string>, ids: Map<object, number>): void {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) { for (const y of x) this.readLeaves(y && typeof y === "object" && !("k" in y) ? ("v" in y ? y.v : "spread" in y ? y.spread : y) : y, env, bound, seen, out, ids); return; }
    if (!("k" in x)) return;
    const id = (o: object) => { let n = ids.get(o); if (n === undefined) ids.set(o, n = ids.size); return n; };
    const e = x as Expr | Stmt;
    if (e.k === "member" && e.o.k === "id" && !bound.has(e.o.name)) {
      const s = env.lookup(e.o.name);
      if (s?.kind === "props" || s?.kind === "source") {
        const base = s.kind === "props" ? `p:${id(s.region)}` : `s:${id(s)}`;
        out.set(`${base}:${e.p}`, `${e.o.name}.${e.p}`); return;
      }
    }
    if (e.k === "id" || e.k === "pre") {
      if (bound.has(e.name)) return;
      const s = env.lookup(e.name); if (!s) return;
      if (s.kind === "props") out.set(`p:${id(s.region)}:*`, e.name);
      else if (s.kind === "source") out.set(`s:${id(s)}:*`, e.name);
      else if (s.kind === "eq" || s.kind === "value") {
        const through = s.paramIx === undefined && !s.rowOf ? (s.expr && s.env ? { e: s.expr, env: s.env } : s.val) : undefined;
        if (through) { if (!seen.has(s)) { seen.add(s); this.readLeaves(through.e, through.env, new Set(), seen, out, ids); } }
        else if (s.kind === "eq" || s.region.depth > 0) out.set(`v:${id(s)}`, e.name);
      } else if (s.kind === "fn" && s.fnTail && s.fnEnv && !seen.has(s)) {
        seen.add(s);
        this.readLeaves(s.fnTail, s.fnEnv, new Set(), seen, out, ids);
        for (const p of s.params ?? []) {
          const param = s.fnEnv.lookup(p.name);
          if (param) out.delete(`v:${id(param)}`);
        }
      }
      return;
    }
    if (e.k === "use") { const key = env.lookup(e.name)?.ctx?.key ?? e.name; out.set(`c:${key}`, `use ${e.name}`); return; }
    let inner = bound;
    if (e.k === "fn") inner = new Set([...bound, ...e.params]);
    else if (e.k === "let") inner = new Set([...bound, e.name]);
    for (const v of Object.values(e)) if (v && typeof v === "object") this.readLeaves(v, env, inner, seen, out, ids);
  }
  /** MO-10l: work a declaration says is cached under a key reads nothing the key does not: else what was cached for one value
   *  of that input is answered for another (KEY_MISSES_INPUT). */
  private keyedInputs(args: Expr[], s: Sym, env: Env) {
    if (!s.keyed) return;
    const keys = this.markedArgs(env, args, s.keys), keyed = this.markedArgs(env, args, s.keyed);
    const ids = new Map<object, number>();
    const held = new Map<string, string>();
    for (const [, k, scope] of keys) this.readLeaves(k, scope, new Set(), new Set(), held, ids);
    const what = keys.length ? keys.map(([n]) => n).join(" or ") : "no argument marked `key`";
    for (const [field, work, scope] of keyed) {
      const reads = new Map<string, string>();
      this.readLeaves(work, scope, new Set(), new Set(), reads, ids);
      // by how each is written, in order: the leaves' own identities are the checker's
      const missing = [...new Set([...reads].filter(([leaf]) => !held.has(leaf) && !((leaf.startsWith("p:") || leaf.startsWith("s:")) && held.has(leaf.slice(0, leaf.lastIndexOf(":")) + ":*"))).map(([, shown]) => shown))].sort();
      for (const shown of missing) this.err("KEY_MISSES_INPUT", "MO-10l", `${s.name}(…): ${field} reads ${shown}, which ${what} does not: what is cached for one ${shown} would be answered for another — read it in the key too`);
    }
  }
  /** AC-1h: the callbacks a JS function is given in one call — at a `handler` position, or a record field declared a
   *  callback — which it may call in one change (D-7). */
  private hostGroup(args: Expr[], cbs: ([boolean, string[]] | null)[], env: Env) {
    const members: { e: Expr; env: Env }[] = [];
    args.forEach((a, i) => {
      const c = cbs[i]; if (!c) return;
      if (c[0]) members.push({ e: a, env });
      else if (a.k === "rec") for (const f of a.fields) if (!("spread" in f) && c[1].includes(f.key)) members.push({ e: f.v, env });
    });
    if (members.length) this.hostGroups.push(members);
  }
  /** R-f-6 / MO-10g (2026-12-14): the callback positions a call hands the host, as the callee's summary says them (\`voids\`,
   *  \`handlers\` on its \`result\`, from \`jsCallContract\`): a declared fn, a method of a declared JS result — through an
   *  alias of its type or of the callback's, an \`.rx\` hook's answer, a signature. A rejecting action given where the host
   *  discards the answer escapes; a closure written where it calls later is a handler's. The crate's \`callback_positions\`. */
  private callbackPositions(f: Expr, args: Expr[], env: Env, ctx: Ctx = { scope: "reactive" }) {
    const callee = this.value(f, env), mc = methodCallee(f), taken = !!ctx.apply && !ctx.later;
    // EF-5a: a closure a list's method or a declared `() => void` is given runs during this call
    if (mc && ITER_METHODS.has(mc.p) && !callee.result?.handlers?.length && !callee.result?.voids?.length) {
      for (const a of args) if (a.k === "fn") this.runsNow.add(a);
      if (mc.p === "forEach" && args[0]) this.releaseDrops.push({ e: args[0], env, taken, line: this.line, how: "answer" });
    }
    const r = callee.result; if (!r) return;
    // Astra P1 (2026-12-14): an index signature's field "*" (\`{ [k: string]: Later }\`, \`Record<string, Cb>\`, an array's element)
    // is every key the type does not name — each field of a record literal, each item of a list. Read as the key "*", it
    // matched none, and the closures and actions given there went unread.
    // 2026-12-14: a nested position (\`{ opts: { cb: Listener } }\`, \`opts.a[*]\`, a tuple's slot) is read through the record
    // and list literals given there, a step at a time; it was read at the first step only. A name is read where it is given
    // whole, never wrapped at its definition.
    const named = new Set([...(r.handlers ?? []), ...(r.voids ?? [])].filter(([, p]) => p.length && p[p.length - 1] !== "*").map(([i, p]) => `${i}:${p.join("\0")}`));
    // A name given on the way (\`{ inner }\`, \`nested(o)\`) or a record spread (\`{ ...base }\`) is followed to the equation it
    // names, for the drop only (\`via\`): its definition is shared, so it is neither wrapped nor made a handler's there.
    type Hit = { e: Expr; env: Env; via: boolean; c: string[] };
    const walk = (e: Expr, env: Env, via: boolean, path: string[], seen: string[], i: number, depth: number, out: Hit[]): void => {
      if (!path.length) { out.push({ e, env, via, c: seen }); return; }
      if (depth > 16) return;
      const [key, ...rest] = path;
      if (e.k === "id") { const s = env.lookup(e.name); if (s?.expr && s.env) walk(s.expr, s.env, true, path, seen, i, depth + 1, out); return; }
      if (e.k === "rec") {
        if (key === "*") {
          for (const fl of e.fields) {
            if ("spread" in fl) walk(fl.spread, env, via, path, seen, i, depth + 1, out);
            else if (!named.has(`${i}:${[...seen, fl.key].join("\0")}`)) walk(fl.v, env, via, rest, [...seen, fl.key], i, depth + 1, out);
          }
          return;
        }
        for (let j = e.fields.length - 1; j >= 0; j--) {
          const fl = e.fields[j];
          if ("spread" in fl) { const n = out.length; walk(fl.spread, env, via, path, seen, i, depth + 1, out); if (out.length > n) return; }
          else if (fl.key === key) { walk(fl.v, env, via, rest, [...seen, key], i, depth + 1, out); return; }
        }
        return;
      }
      if (e.k === "arr") {
        if (key === "*") { for (const [n, v] of e.items.entries()) if (v.k !== "spread") walk(v, env, via, rest, [...seen, e.items.slice(0, n).some(x => x.k === "spread") ? key : String(n)], i, depth + 1, out); return; }   // review P1: concrete index
        const n = /^\d+$/.test(key) ? Number(key) : -1;
        if (n >= 0 && n < e.items.length && !e.items.slice(0, n + 1).some(v => v.k === "spread")) walk(e.items[n], env, via, rest, [...seen, key], i, depth + 1, out);
      }
    };
    const at = (i: number, path: string[]): Hit[] => {
      if (args.slice(0, i + 1).some(a => a.k === "spread")) return [];
      const a = args[i]; if (!a) return [];
      const out: Hit[] = []; walk(a, env, false, path, [], i, 0, out); return out;
    };
    // review P1 (2026-12-14): a handler's only where no callee it may be runs it in its computation; the answer erased only
    // where no callee reads it (answered); a possible drop is still a drop for rejection checking
    // the same position: "*" is every key the type does not name, never a named one ({ loader: Cb; [k: string]: Listener })
    // 2026-12-14: compared at the field each closure is given at (c), not the position's spelling: a callee's "*" covers
    // `loader` when another callee it may be names and reads it ((c ? setter : reader)({ loader: () => n })); a reading "*"
    // covers every key (it may be another callee's), the safe side within one object
    const meets = (p: string[], c: string[]) => p.length === c.length && p.every((x, k) => x === "*" || x === c[k]);
    const ran = (i: number, path: string[]) => (r.runs ?? []).some(([t]) => (t.args ?? []).some(([d, a, p]) => d === 0 && a === i && meets(p.filter(k => !k.startsWith("\0repeat:")), path)));
    const read = (i: number, path: string[]) => (r.answered ?? []).some(([j, p]) => j === i && meets(p, path));
    for (const [i, path] of r.handlers ?? []) for (const { e: v, via, c } of at(i, path)) if (!via && v.k === "fn" && !ran(i, c)) this.callbackFns.add(v);
    for (const [i, path] of r.voids ?? []) for (const { e: v, env: venv, via, c } of at(i, path)) {
      this.hostDrops.push({ e: v, env: venv, line: this.line });
      const now = !c.length && callee.effect !== "action" && ran(i, c) && !this.callbackFns.has(v);
      if (now && v.k === "fn") this.runsNow.add(v);
      if (read(i, c) || via) continue;
      this.opts.voids?.add(v);
      this.releaseDrops.push({ e: v, env: venv, taken: now && taken, line: this.line, how: "answer" });
    }   // EF-7b/7c: the emitter's void positions
  }
  private markCallbacks(args: Expr[], s: Sym | undefined, env: Env) {
    if (s?.generated !== undefined) {
      // MO-8l: a closure a generated draft's fn is given — directly or in a record or list — may be a handler's (called
      // later) or called while it computes: undecided. A statement-bodied one is accepted as a handler's, with advice
      const found: Expr[] = [];
      const closures = (e: Expr) => { if (e.k === "fn") found.push(e); else if (e.k === "rec") { for (const f of e.fields) if (!("spread" in f)) closures(f.v); } else if (e.k === "arr") e.items.forEach(closures); };
      args.forEach(closures);
      for (const c of found) if (c.k === "fn" && c.stmts) {
        if (this.opts.draftsAdvice === undefined) { if (!this.draftClosures.has(c)) this.draftClosures.set(c, [s.generated, `${s.name}(…)`]); }   // refused where reactive scope refuses it
        else if (!this.callbackFns.has(c)) {
          this.callbackFns.add(c);
          this.draftAdvice(c, "REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", `a statement-bodied closure given to ${s.name}(…) in reactive scope (SC-3: a closure created here is a pure function)`, s.generated, DRAFT_HANDLER_Q);
        }
      }
    }
    const cbs = s?.cbs;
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
    let shape: ForeignShape | undefined;
    if (e.k === "call" && e.f.k === "id") { const f = env.lookup(e.f.name); if (f?.kind === "fn" && f.foreign) shape = f.foreign; }
    else if (e.k === "index" || e.k === "member") {
      const t = e.o.k === "id" ? env.lookup(e.o.name) : undefined; const s = t?.foreign;
      // `x["k"]` is `x.k`; `x[k]` may be any part, so it is the most changing of them (a reader, else io, else a value)
      const strongest = (ps: Part[]) => ps.find(p => p === "ref") ?? ps.find(p => p === "fn") ?? ps[0];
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
  /** MO-3: this module's signature. (2026-12-18) The module is checked: inferences share their results (\`frozen\`), but
   *  where a source's writes are read. The crate's. */
  signature(p: Program): ModSig {
    this.freezing(true);
    try { return this.signatureOf(p); } finally { this.freezing(false); }
  }
  /** With what a type this module exports is to its importers (`TypeViews.data`). */
  private withShape({ data: _, ...views }: TypeViews, name: string): TypeViews {
    const data = this.typeScope?.exported(name);
    return { ...views, ...(data && { data }) };
  }
  private signatureOf(p: Program): ModSig {
    const origins = new Map<string, [string, number]>();
    const types = new Map<string, TypeViews>();
    const exports = new Map<string, ExportSig>(); const env = this.rootEnv!;   const reached = new Map<Sym, string | null>();   // SF-3: what each fn reaches of the page
    const again = new Set<string>();   // re-exported: as its module's signature says it
    const arr = (x?: Set<string>) => [...(x ?? [])];
    for (const d of p.decls) {
      if (d.k === "import" && d.reexport) {
        this.line = d.line;
        const sig = d.resolved ? this.opts.sigs?.get(d.resolved) : undefined;
        for (const { name, alias } of d.names) {
          if (d.typeOnly ? types.has(alias) : exports.has(alias) && exports.get(alias)?.kind !== "type") { this.err("DUPLICATE_DECLARATION", "E-7", alias + " is exported twice"); continue; }
          if (d.typeOnly) {
            const views = this.withShape(reexportViews(this.opts, d, name), alias);
            types.set(alias, views);
            if (!exports.has(alias)) exports.set(alias, { kind: "type", views });
            continue;
          }
          const x = sig?.exports.get(name);
          if (!x || x.kind === "type") {
            if (sig) this.err("NOT_EXPORTED", "MO-6", d.from + " does not export value " + name + (x ? " (use export type)" : ""));
            continue;
          }
          origins.set(alias, sig!.origins?.get(name) ?? [d.resolved + "#" + name, 0]);
          const views = sig?.types?.get(name);
          if (views) {
            if (types.has(alias)) this.err("DUPLICATE_DECLARATION", "E-7", alias + " is exported twice");
            types.set(alias, views);
          }
          exports.set(alias, { ...x }); again.add(alias);
        }
        continue;
      }
      if (!(d as { exported?: boolean }).exported || !("name" in d)) continue;
      if (d.k === "typedecl" ? types.has(d.name) : exports.has(d.name) && exports.get(d.name)?.kind !== "type") { this.line = d.line; this.err("DUPLICATE_DECLARATION", "E-7", d.name + " is exported twice"); continue; }
      if (d.k === "typedecl") {
        const views = this.withShape(typeViews(d.name, p.decls, this.opts), d.name);
        types.set(d.name, views);
        if (!exports.has(d.name)) exports.set(d.name, { kind: "type", views });
        continue;
      }
      origins.set(d.name, [(this.opts.file ?? "") + "#" + d.name, d.line]);
      const s = env.vars.get(d.name); if (!s) continue;
      switch (s.kind) {
        case "source": {
          this.freezing(false);   // what is written there is read with names of its own, given values below: no shared results
          // R-f-6 (2026-12-14): an importer calls what any write may leave there (`h.click := c => save`), so each write's
          // value joins the summary at the path it writes; a function written is an updater: what it answers is stored. A key
          // the checker cannot read is any key (`*`): every field.
          let value: V.Value = s.value ?? {};
          const transfers: [Sym, Expr, Env][] = [];
          for (const w of s.writes ?? []) {
            if (!w.path && d.k === "source" && w.e === d.init) {
              // Initial functions are stored as values. Only later writes apply them as updaters.
              value = V.join(value, V.publicValue(this.value(w.e, w.env)));
              continue;
            }
            // the value before is the declared one for a whole write (`h := c => ({ ...c, click: c.other })`); a body's own
            // locals (`let next = save; return next`) are bound over the function's scope, each seeing those before it
            const before = !w.path && d.k === "source" && d.init ? d.init : OPAQUE;
            const { env: we, results } = this.writtenResults(w.e, w.env, before);
            for (const [r, locals] of results) {
              let scope = we, parameter: Sym | undefined;
              for (const [n, x] of locals) {
                const at = scope;
                scope = new Env(at, at.region);
                const local: Sym = { kind: "value", name: n, region: at.region, line: d.line, val: { e: x, env: x === before ? env : at } };
                if (!w.path && x === before) parameter = local;
                scope.vars.set(n, local);
              }
              if (parameter) transfers.push([parameter, r, scope]);
              value = joinWritten(value, (w.path ?? []).map(k => k ?? "*"), V.publicValue(this.value(r, scope)));
            }
          }
          // An earlier event may have changed the field an updater moves. Only grow
          // rejection sets on known fields, so a recursive record cannot grow forever.
          for (let changed = true; changed;) {
            changed = false;
            for (const [param, result, scope] of transfers) {
              param.val = undefined;
              param.value = value;
              const next = movedFailures(value, this.value(result, scope));
              if (next) { value = V.join(value, next); changed = true; }
            }
          }
          // C-3, O-4b (2026-12-18, follow-ups 2): and what it may hold, as far as calling it goes (\`heldValue\`): a value given
          // from elsewhere that its writes name (\`f := () => h\`, \`h\` an exported action's parameter) is opaque there
          const held = this.heldValue(s, new Inference([s]));
          if (!V.empty(held)) value = V.joinAlternatives(value, V.publicValue(held));
          value = V.snapshot(value, false);
          if (s.expr && s.env) value = V.readFrom(value, this.value(s.expr, s.env));
          exports.set(d.name, { kind: "source", ...this.records(s), value, question: !!s.question, rows: this.exportedRows(s), fails: arr(s.failsT?.().cls) });
          this.freezing(true);
          break;
        }
        case "eq": {
          const value = s.val ? this.value(s.val.e, s.val.env) : {};
          // E-5a (2026-12-14): an equation that reads nothing that changes (`export QueryClient = Client`, a JS module's class)
          // never changes: its importers' peek of it keeps nothing
          const c = s.val ? this.chOf(s.val.e, s.val.env, "out") : undefined;
          exports.set(d.name, { kind: "eq", ...this.records(s), rows: this.exportedRows(s), fails: arr(s.failsT?.().cls), io: !!s.io || !!value.effect, ...(c && !c.yes && !c.deps.size ? { fixed: true, ...(!this.constantEq(s) && { page: [d.name] }) } : {}), value });   // page: SF-3b
          break;
        }
        case "fn": {
          const value = V.join(s.value ?? {}, s.fnTail && s.fnEnv ? this.summary(s.fnTail, s.fnEnv, new Inference([s]), [], s.fnDecl) : {});
          // An enclosing stateful factory still needs an owner.
          if (s.instantiating && !s.value?.disposer) delete value.disposer;
          exports.set(d.name, { kind: "fn", ...this.exportedAsked(s), ...this.records(s), ...this.exportedLists(s), tparams: s.fnDecl?.tparams, needs: s.needs, borrows: this.borrows(s), params: s.params ?? [], instantiating: !!s.instantiating, rows: [...arr(s.rows?.()), ...(this.seededResult(s) ? ["seeded"] : []), ...(this.constant(s) ? ["fixed"] : [])], fails: arr(s.failsT?.().cls), rejects: arr(s.fnTail && s.fnEnv ? this.rejects(s.fnTail, s.fnEnv, new Set()) : s.rejects), value: V.shared(value), ...(this.exportedKeeps(s).length ? { keeps: this.exportedKeeps(s) } : {}), ...(this.exportedRelays(s).length ? { relays: this.exportedRelays(s) } : {}), ...(s.sigInvokes?.length ? { invokes: s.sigInvokes } : {}), ...(this.exportedMutates(s).length ? { mutates: this.exportedMutates(s) } : {}), ...this.exportedAccepts(d as Extract<Decl, { k: "fn" }>), ...(() => { const data = V.empty(value) ? [] : this.dataPositions(s); return data.length ? { data } : {}; })(),
            // (2026-12-21) declared to answer data, a fixed type of its own: its importers read calls on the answer as built-ins
            ...(d.k === "fn" && this.declaredData(s) ? { answersData: true } : {}) }); break;
        }
        case "action": { const keeps = this.exportedKeeps(s), answer = this.actionAnswer(s, new Inference()), value = V.join(d.k === "action" ? this.releasedBy(d.body, 0) : {}, answer ?? {});   /* C-3, O-4b (2026-12-18, follow-ups 2): and what it answers */ exports.set(d.name, { kind: "action", ...this.exportedLists(s), ...(this.exportedMutates(s).length && { mutates: this.exportedMutates(s) }), ...(!V.empty(value) && { value: V.shared(value) }), ...(s.sigWrites?.length && { writes: s.sigWrites }), ...(() => { const stores = this.closedStores(this.storesOf(s)); return stores.length ? { stores } : {}; })(), params: d.k === "action" ? d.params.map((n, i) => n + (d.optionalFrom !== undefined && i >= d.optionalFrom ? "?" : "")) : undefined, ...(keeps.length ? { keeps } : {}), ...(this.exportedRelays(s).length ? { relays: this.exportedRelays(s) } : {}), ...(s.sigInvokes?.length ? { invokes: s.sigInvokes } : {}), ...(s.awaits ? { awaits: true } : {}), ...(s.strays ? { strays: true } : {}), ...(s.joins?.length ? { joins: s.joins } : {}), ...(s.nowait?.length ? { nowait: [...s.nowait].sort((a, b) => a - b) } : {}), ...this.exportedAccepts(d as Extract<Decl, { k: "action" }>), ...(s.rejects?.size ? { rejects: [...s.rejects] } : {}), ...(() => { const data = V.empty(value) ? [] : this.dataPositions(s); return data.length ? { data } : {}; })() }); break; }
        case "server": exports.set(d.name, { kind: "server", ...this.exportedAsked(s), io: !!s.io, params: (s.params ?? []).map(p => p.name), rejects: arr(s.serverRejects?.()) }); break;
        case "errclass": exports.set(d.name, { kind: "errclass", params: d.k === "error" ? d.params : [] }); break;
        case "comp": {
          // CP-9b: a module refused for depth ran no tree pass (\`compSig\` is made there): its components promise nothing
          const compSig = this.compSig ?? ((): CompSig => ({ own: [], requires: [], props: {} }));
          exports.set(d.name, { kind: "comp", sig: s.factory?.exported ? { ...compSig(s.factory.exported.compRegion!), made: true } : compSig(s.compRegion!) }); break;   // MO-11j: a made component's summary is its wrapper's, and it is a JS component
        }   // MO-11j: a made component's summary is its wrapper's, and it is a JS component
        case "context": { const c = s.ctx!; exports.set(d.name, { kind: "context", key: c.key, source: c.source, dflt: c.dflt, rows: arr(c.contract?.rows), fails: arr(c.contract?.fails), type: d.k === "context" ? d.type?.replace(ROW_WORDS, "") : undefined, value: d.k === "context" && d.dflt ? this.value(d.dflt, env) : {} }); break; }
      }
    }
    for (const [name, x] of exports) {
      if (again.has(name) || x.kind !== "source" && x.kind !== "eq" && x.kind !== "fn" && x.kind !== "context" && x.kind !== "action") continue;
      const value = V.closeStores(V.exported(V.publicValue(x.value ?? {})), xs => this.closedStores(xs)), s = env.lookup(name);
      // C-3, O-4b (2026-12-18, follow-ups 3): the parameters declared as data say how to read what the value answers: a value
      // with nothing public, as printed, carries no `data`
      if ((x.kind === "fn" || x.kind === "action") && V.empty(value)) delete x.data;
      const said: V.Value = s && this.nameUntyped(s, 0) ? { ...value, any: true } : value;
      if (x.value || !V.empty(said)) x.value = V.canonical(said);
      if (x.kind === "context") { if (s?.ctx) { const state = this.safeIn(s.ctx.key); if (state) x.state = state; } }
      else if (s && x.kind !== "source") {
        const { safe, ...own } = this.stateOfName(s, 0), state = this.publishedState(x.kind === "eq" && safe ? { ...own, safe } : own); if (state) x.state = state;   // what a call of its name rejects with, its own row says
        // SF-3: a constant of the module is not in its state, and is its page's all the same
        if (x.kind === "fn" && !x.instantiating && !state?.sees?.length) { const page = this.reach(s, reached); if (page) x.page = [page.what]; }
      }
    }
    return { file: this.opts.file ?? "", exports, types, origins };
  }

  private cycles(decls: Decl[], env: Env) {
    const eqs = new Map<string, { e: Expr; line: number }>();
    for (const d of decls) { if (d.k === "eq") eqs.set(d.name, { e: d.perRow ? { k: "arr", items: [d.e, d.perRow.xs] } : d.e, line: d.line }); if (d.k === "source" && d.question) eqs.set(d.name, { e: d.init, line: d.line }); }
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

  /** `also`: a second expression whose rows are this value's too (RG-2d: a row list's list). */
  /** \`named\`: a name's rows (the crate's \`sym_rows\`), read through the names it reads, one inside another (CP-9b). */
  private rowsThunk(e: Expr, env: Env, also?: [Expr, Env], named = false): () => Set<string> {
    const busyKeys = this.rowsBusy;
    let cache: Set<string> | null = null; let busy = false;
    return () => {
      if (cache) return cache; if (busy) return new Set(); busy = true;
      if (named && !this.deeper(e)) return new Set();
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
      walk(e); if (also) for (const r of this.rowsThunk(also[0], also[1])()) rows.add(r);
      if (named) this.inferDepth--;
      busy = false; cache = rows; return rows;
    };
  }

  /** SF-5b: a call into `client` JS. */
  private clientCall(e: Expr, env: Env): boolean { const f = e.k === "catch" ? e.e : e; return f.k === "call" && f.f.k === "id" && env.lookup(f.f.name)?.side === "client"; }
  private awaitedCalls = new WeakSet<Expr>();
  private handedOn = new WeakSet<Expr>();                             // R-io-5: the calls a closure answers: whoever calls it gets their promise
  /** (2026-12-21) the calls written in a list given to a function that waits for its promises, in a form not read as such (a
   *  choice in the list, a callback with a block body), and that function's name: what a message says of them */
  private unreadAsks = new Map<Expr, string>();
  /** Each call of a list given to `by` that is not read as one of the promises it waits for. */
  private asksUnread(list: Expr, by: Expr) {
    if (list.k === "call" && list.f.k === "member" && list.f.p === "map") this.unreadAsks.set(list, show(by));
    if (list.k !== "arr") return;
    const work = [...list.items];
    while (work.length) { const x = work.pop()!; if (x.k === "call") this.unreadAsks.set(x.f, show(by)); else if (x.k === "if") work.push(x.t, x.f); }
  }
  private waitedFor = new WeakSet<Expr>();                            // R-io-5b: the `xs.map(…)` whose promises `Promise.all` waits for
  private serverExprs = new WeakMap<Expr, Sym>();
  private decl(d: Decl, env: Env, ctx: Ctx) {
    const reactive: Ctx = { scope: "reactive", inFn: ctx.inFn, carried: ctx.carried };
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
        this.stateful.add(env.region);
        this.seeds.push([env.vars.get(d.name)!, d.init, env]);
        if (d.type) this.declared.set(env.vars.get(d.name)!, d.type);
        this.sink(d.init, env, `written to ${d.name}`);
        if (d.exported) this.sinks.push({ names: [d.name], env, line: this.line, why: "exported, for importers to render elsewhere" });
        if (d.question) { this.comp("question", env, { name: d.name }, () => this.expr(d.init, env, reactive)); this.rowCheck(d.name, d.type, env); return; }
        this.snapshots.push([this.line, () => {
          const reads = new Set<string>(); readsOutsidePeek(d.init, reads);
          const changes = (s: Sym | undefined) => !!s && reactiveKinds.has(s.kind) && !this.constant(s);
          // a closure the seed calls reads what its body reads: `fmt.total()` of a constant record of closures reads `count`
          const hit = [...reads].find(n => changes(env.lookup(n))) ?? this.calledReads(d.init, env).find(([, t]) => changes(t))?.[0] ?? this.readThrough(d.init, env);
          if (hit) this.errAt(d.init, "SNAPSHOT_INITIALIZER", "E-4", `source ${d.name} := … reads ${hit} only once. To keep ${d.name} live, drop \`source\` and use \`=\`. For an independent draft, wrap the initial value in \`peek(…)\` (DV-6)`);
        }]);
        this.comp("seed", env, { name: d.name }, () => { this.model.snap++; this.expr(d.init, env, reactive); });   // E-4: a seed is a snapshot
        return;
      }
      case "eq": {
        const made = env.vars.get(d.name);
        if (d.perRow) {                                                                    // RG-2d: the list is read where x is computed; each row's call is checked in its row
          const xs = d.perRow.xs, outer = env;
          this.comp("memo", outer, { name: d.name }, () => this.expr(xs, outer, reactive)); this.keep(xs, outer);
          const src = xs.k === "id" ? outer.lookup(xs.name) : undefined;
          if (src?.mapsRecords || mapsIntoRecords(xs)) this.err("UNSTABLE_LIST_IDENTITY", "ST-4b", `${d.name} = for … in …: the rows are rebuilt as fresh records on every change — declare a key (\`x key id = …\`)`);
          env = this.rowEnvs.get(d)!;
        }
        if (!d.deferred && !d.key && d.e.k === "call") this.bindings.add(d.e);
        if (this.holdsComponent({ k: "id", name: d.name }, env)) this.componentHere(d.e);    // RG-4e: a name for a component, or for one of several
        const kind = d.deferred ? "deferred" : d.key ? "keyed" : "memo";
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
          if (d.perRow) this.lists.push({ xs: d.perRow.xs, env: env.parent!, line: this.line, factory: f });
          else this.stateful.add(env.region);
          const line = this.line;
          if (f.foreign === undefined || f.value?.runs?.some(r => !V.inert(r[2]))) this.laterCallee(() => { this.line = line; this.checkCallee(call, env, reactive); });
          this.callMarks(call.f, call.args, env); this.keyedInputs(call.args, f, env); this.markCallbacks(call.args, f, env); this.callbackPositions(call.f, call.args, env);   /* EF-7c (2026-12-14): a setup call's void callbacks too */ if (f.foreign !== undefined && !f.renders && !f.carrier && f.foreign !== "comp") this.unplaced(call.args, env, f.generated);   /* MO-11s */ this.snapshotArgs(call, f, env); this.fnSites.push({ region: env.region, target: f, needs: () => f.needs, params: () => f.params, args: { args: call.args, env }, display: f.name, line: this.line });   /* MO-12b: a hook reads its context where it is called */ call.args.forEach((a, i) => { if (f.params![i]?.ref) this.keep(a, env); });   /* E-5a: a ref argument is kept */ this.comp(kind, env, { name: d.name }, () => { this.model.call(f); call.args.forEach((a, i) => { const param = parameter(f.params, i); const value = param && !param.ref; if (value) this.model.snap++; this.expr(a, env, reactive); if (value) this.model.snap--; }); }); this.rowCheck(d.name, d.type, env); return; } }   // E-10: a value parameter's argument is a snapshot
        this.comp(kind, env, { name: d.name }, () => this.expr(d.e, env, reactive)); this.keep(d.e, env); this.rowCheck(d.name, d.type, env); return;
      }
      case "provide": {
        this.sink(d.e, env, `provided as ${d.name}, for the components below to render`);
        this.comp("provide", env, { name: d.name }, () => this.expr(d.e, env, reactive)); this.keep(d.e, env);
        const c = this.ctxOf(d.name, env); if (!c) return;
        env.region.provides.add(c.ctx!.key); this.provisions.push({ key: c.ctx!.key, e: d.e, env, line: this.line });
        const contract = c.ctx!.contract; const line = this.line;
        if (c.ctx!.state) this.kept.push({ name: d.name, e: d.e, env, line, state: c.ctx!.state });
        if (contract) this.later.push(() => {                                              // RG-7e: a provision is checked against the declared rows
          const rows = this.rowsThunk(d.e, env)(); const f = this.failsOf(d.e, env, "shown", new Map());
          this.line = line;
          for (const r of rows) if (!contract.rows.has(r)) this.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", `context ${d.name} is declared without \`${r}\`, but this provision is ${r}`);
          for (const x of f.cls) if (!contract.fails.has("Error") && !contract.fails.has(x)) this.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", `context ${d.name} is declared without fails(${x}), but this provision can fail with ${x}`);
        });
        return;
      }
      case "context": if (d.dflt) { const dflt = d.dflt; this.comp("default", env, { name: d.name }, () => this.expr(dflt, env, reactive)); this.keep(dflt, env); } return;
      case "effect": {
        this.stateful.add(env.region);
        for (const i of d.inputs) this.effectIns.push({ region: env.region, e: i, env, line: d.line });
        this.comp("effect", env, {}, () => {
          for (const i of d.inputs) this.expr(i, env, reactive);                             // EF-1: the compute half is reactive scope
          this.comp("apply", env, {}, () => {
            const inner = new Env(env, env.region);
            d.inputs.forEach((i, n) => inner.vars.set(`$${n}`, { kind: "value", name: `$${n}`, region: env.region, line: this.line, srcs: [{ e: i, env }] }));   // MO-10k: `$n` is the value of the n-th input
            this.stmts(d.body, inner, { scope: "imperative", apply: true });
            // EF-5b: a cleanup written `() => { stop }` answers a record, and the effect discards it
            const line0 = this.line;
            d.body.forEach((st, i) => {
              const f = st.k === "return" ? st.e : st.k === "expr" && i + 1 === d.body.length ? st.e : undefined;
              if (!f) return;
              this.line = st.line ?? this.line;
              this.namedRecord(f, inner, "the effect's cleanup");
            });
            this.line = line0;
          });
          this.runChecks(d.body, false, [], false, {}, env);
        });
        // EF-3a (2026-12-13): an apply block runs to its end in one go; it does not suspend
        { const w = firstAwait(d.body); if (w) { const line0 = this.line; this.line = w.line ?? d.line; this.err("AWAIT_IN_EFFECT", "EF-3a", "an effect's apply block does not suspend: an `await` among its statements is not waited for, and the answers of two runs could land in either order — ask in an equation, `v = await f(x)` (asked again when x changes, a stale answer dropped), or launch an action from the block, `effect (x) { load($0) }` with `action load(x) { let v = await f(x); … }`, where a later run's answer wins"); this.line = line0; } }
        const read = this.ownSourceWrites(d, env);
        this.applies.push({ run: this.runs.length - 1, read, inputs: d.inputs, env, line: d.line });
        this.relayWrites(d, env, read);
        return;
      }
      case "action": {
        const inner = new Env(env, env.region); const me = env.lookup(d.name);
        d.params.forEach((p, j) => inner.vars.set(p, { kind: "value", name: p, region: env.region, line: d.line, paramOf: me, paramIx: j }));   // MO-10k; O-4a
        d.params.forEach((p, j) => { const t = d.ptypes?.[j]; if (t) this.declared.set(inner.vars.get(p)!, t); });
        if (d.exported) this.sinks.push({ names: [d.name], env, line: this.line, why: "what an exported action returns, for importers to render elsewhere" });
        if (me) this.frames.push(me);
        try { this.comp("action", env, { name: d.name }, () => this.stmts(d.body, inner, { scope: "imperative", inAction: true })); }
        finally { if (me) this.frames.pop(); }
        const rejects = d.rejects && (d.rejects.includes("Error") ? "all" as Catch : this.catches(d.rejects, env));
        this.actions.push({ name: d.name, body: d.body, env: inner, line: d.line, ...(rejects && { rejects }) });
        // O-3 (2026-12-12): a local action is a closure over what its body names
        if (me && env.region.depth > 0) { const names = new Set<string>(); freeNamesStmts(d.body, new Set(d.params), names); me.captures = this.namedCaptures(names, env); }
        this.runChecks(d.body, true, d.params, false, { env: inner, self: me, ptypes: (d.ptypes ?? d.params.map(() => undefined)).map(t => t && this.scalarAliases.has(t.trim()) ? "string" : t), answered: n => { const t = inner.lookup(n); return !!t && t.kind === "source" && !!t.question; }, stateful: n => { const t = inner.lookup(n); return !!t && (t.kind === "source" || t.kind === "eq"); } });
        return;
      }
      case "server": {                                                                       // 12 SF-1/SF-3/SF-4: a statement block that runs on the server
        const inner = new Env(env, env.region);
        for (const p of d.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: d.line });
        this.comp("server", env, { name: d.name }, () => this.stmts(d.body, inner, { scope: "imperative", server: true }));
        let cache: Set<string> | null = null;
        env.lookup(d.name)!.serverBody = { body: d.body, env: inner };
        env.lookup(d.name)!.serverRejects = () => cache ??= new Set([...this.stmtsFails(d.body, inner, new Map()).cls, "Error"]);   // SF-6b: every call can also fail in transit
        return;
      }
      case "fn": {
        const r = d.decls.length || readsContext(d.tail) ? this.region(env.region, "fn", { name: d.name }) : env.region;                     // RG-6: an instantiating fn is a region
        const inner = new Env(env, r);
        const me = env.lookup(d.name);
        if (me && r !== env.region) this.fnRegions.set(r, me);
        d.params.forEach((p, j) => this.bind(inner, p.name, { kind: p.ref ? "eq" : "value", name: p.name, region: r, line: d.line, param: true, paramOf: me, paramIx: j }));   // MO-10k; O-4a
        if (d.exported) this.sinks.push({ names: [d.name], env, line: this.line, why: "what an exported fn gives, for importers to render elsewhere" });
        this.returnedArrows(d.tail);
        if (me) this.frames.push(me);
        // an instantiating fn's equations are its caller's: they compute, whoever calls it
        const at: Ctx = { scope: "reactive", inFn: true, carried: !me?.instantiating };
        try { this.comp("fn", env, { name: d.name }, () => { this.block(d.decls, [], inner, at); this.expr(d.tail, inner, at); }); } finally { if (me) this.frames.pop(); }
        // G4: `handler` claims the fn calls that callback only outside any computation, which lets a caller's closure write.
        // The claim holds only where the body's own summary runs no such callback in its computation; else it is refused
        // and callers stay checked as without it.
        { const marks = marked(d.params.map(p => p.type), "handler"); const sym = env.lookup(d.name)!;
          if (marks) { const [proven, refused] = provenHandlers(marks, this.summary(d.tail, inner, new Inference([sym]), [], d)); for (const [at, host] of refused) this.err("HANDLER_NOT_PROVEN", host ? "MO-10m" : "MO-10g", host ? `fn ${d.name} declares \`handler\` on ${at}, but its body hands it to a JavaScript position typed \`any\`, \`unknown\`, a type parameter or another type that shows no callback: the host may call it inside a computation, where a caller's writes would run in tracked scope — hand it from an action, give that position a callback type in the host's \`.d.rx\` (with \`handler\` where the host calls it later), or drop the word` : `fn ${d.name} declares \`handler\` on ${at}, but its body calls it inside a computation: a caller's writes there would run in tracked scope — call it from an action, or drop the word`); if (proven) sym.cbs = proven; else delete sym.cbs; } }
        { const sym = env.lookup(d.name)!; this.valueFns.push(sym); sym.fnTail = d.tail; sym.fnEnv = inner; sym.failsT = this.failsThunk(d.tail, inner); sym.rows = this.rowsThunk(d.tail, inner, undefined, true); }
        // O-3 (2026-12-12): a local fn is a closure over what it names from outside: in its result, and (one that declares
        // state, 2026-12-13) in its own declarations
        if (me && env.region.depth > 0) { const names = new Set<string>(); freeNamesDecls(d.decls, d.tail, new Set(d.params.map(p => p.name)), names); me.captures = this.namedCaptures(names, env); }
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
   *  listeners) are later events and stay legal; its cleanup, and what it calls, are read in `lostUpdates`; writes through a
   *  provision are not visible here. */
  private readSources(e: Expr, scope: Env, via: string, read: Map<Sym, string>, seen: Set<Sym>): void {
    const names = new Set<string>(); readsOutsidePeek(e, names);
    for (const n of names) {
      const s = scope.lookup(n); if (!s || seen.has(s)) continue; seen.add(s);
      const path = via ? `${via} → ${s.name}` : s.name;
      if (s.kind === "source" && !read.has(s)) read.set(s, path);
      // A record selection reads only the selected field. Its summary checks this later.
      if (s.expr && s.env && s.expr.k !== "rec" && s.expr.k !== "arr") this.readSources(s.expr, s.env, path, read, seen);
    }
  }
  /** C-3: qualify declarations at the module, enclosing factory or local
   *  region. Binding changes the factory's prefix, never a captured source. */
  private declarationKey(s: Sym): string {
    const file = this.opts.file ?? "";
    if (s.exportKey) return s.exportKey;
    if (!s.region.parent) return `${file}#${s.name}`;
    const f = this.fnRegions.get(s.region);
    return f?.instantiating ? `${this.declarationKey(f)}.${s.name}` : `${file}#@${s.region.id}.${s.name}`;
  }
  /** The factory prefix each binding of an instance replaces. */
  private bindKeys() {
    for (const s of this.everySym()) {
      if (s.kind !== "eq" || !s.val || s.val.e.k !== "call" || s.val.e.f.k !== "id") continue;
      const maker = s.val.env.lookup(s.val.e.f.name);
      if (maker?.instantiating) this.sourceBindings.set(s.val.e, [this.declarationKey(maker) + ".", this.declarationKey(s) + "."]);
    }
  }
  private indexSources() {
    for (const s of this.everySym()) if (s.kind === "source") this.sourceKeys.set(s, this.declarationKey(s));
    this.tracksReads = true;  // helpers can read fields even without local sources
  }
  private ownSourceWrites(d: Extract<Decl, { k: "effect" }>, env: Env) {
    const read = new Map<Sym, string>(), seen = new Set<Sym>();                            // source → the path that reaches it
    for (const i of d.inputs) this.readSources(i, env, "", read, seen);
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

  /** EF-1b (2026-12-13): whether a name or field path's value is a function, as its declaration says — a prop's field
   *  declared with a function type, or a declared JS value's — or as the checker knows it — an action, a handler, what
   *  a call answers that is callable. A function is called or handed on by an apply, never depended on. */
  /** EF-5b: `() => { stop }` is a closure that answers the record `{ stop }` (braces around names alone are a record): where
   *  what the closure answers is discarded (an effect's cleanup, an element's handler), a function named there is never called. */
  private namedRecord(f: Expr, env: Env, place: string) {
    if (f.k !== "fn" || f.stmts || f.body.k !== "rec") return;
    const names: Expr[] = [];
    for (const fl of f.body.fields) { if ("spread" in fl || fl.computed || fl.v.k !== "id" || fl.v.name !== fl.key) return; names.push(fl.v); }
    const all = names.map(show).join(", ");
    const at = this.arrowEnvs.get(f) ?? env;   // the names as the closure sees them (a body's own locals are in an env of their own)
    const v = names.find(v => this.fnValued(v, at) || this.answeredFn(v, at));
    if (v) { const n = show(v); this.err("NAMED_NOT_CALLED", "EF-5b", `\`() => { ${all} }\` in ${place} answers the record { ${all} } (braces around names alone are a record, not a block), which ${place} discards: \`${n}\` is named and never called — call it, \`() => { ${n}() }\``); }
  }
  // An effect is a may-fact. Every alternative must be a record to rule out
  // array mutation, even in a mixed list (mutations.rs, record_receiver).
  /** A numeric dispatch or a key restricted to non-mutators is safe. Forward the key when it is a parameter. */
  private changingKey(e: Expr, env: Env, depth: number | undefined, go: (x: Expr) => V.Value, fuel = { left: 64 }): string | undefined {
    if (fuel.left-- <= 0) return "*";
    const k = litKey(e);
    if (k !== undefined) return CHANGES.has(k) ? k : undefined;
    if (e.k === "if") {
      const a = this.changingKey(e.t, env, depth, go, fuel), b = this.changingKey(e.f, env, depth, go, fuel);
      return a === b ? a : "*";
    }
    if (e.k === "id") {
      const s = env.lookup(e.name);
      if (s) {
        const t = this.stands.opened(this.stands.typed.get(e) ?? this.declared.get(s));
        if (t !== undefined && tyMembers(t, true).every(m => m === "number" || /^[0-9]+$/.test(m) ||
          m.length >= 2 && (m[0] === "'" || m[0] === '"') && m[0] === m.at(-1) && !m.includes("\\") && !CHANGES.has(m.slice(1, -1)))) return undefined;
        const ps = this.heldParts(s);
        const v = s.val ?? (ps?.length === 1 && ps[0].init ? ps[0] : undefined);
        if (v) return this.changingKey(v.e, v.env, depth, go, fuel);
        if (depth !== undefined && (s.paramOf || s.ofFn)) {
          const a = go(e).args;
          if (a?.length === 1 && a[0][0] === depth && typeof a[0][1] === "number" && !a[0][2].length) return V.KEY + a[0][1];
        }
      }
    }
    return "*";
  }
  private changingReceiver(f: Expr, args: Expr[], env: Env, depth: number | undefined, go: (x: Expr) => V.Value) {
    const m = methodReceiver(f, args);
    if (m) return CHANGES.has(m.p) ? m : undefined;
    if (f.k !== "index") return undefined;
    const p = this.changingKey(f.i, env, depth, go);
    if (p !== undefined) return { o: f.o, p };
  }
  private recordReceiver(e: Expr, env: Env, path: string[]): boolean {
    let ps = this.recordPaths(e, env, { left: RECORD_LIMIT });
    for (const p of path) {
      if (!ps.length) return false;
      ps = recordSelect(ps, p);
    }
    return ps.some(p => !p.length);
  }
  private records(s: Sym) {
    const records = this.nameRecords(s, { left: RECORD_LIMIT });
    return records.length ? { records } : {};
  }
  private nameRecords(s: Sym, fuel: { left: number }): string[][] {
    if (s.records?.length) return s.records;
    const row = s.rowOf ?? s.iterOf;
    if (row) return recordSelect(this.recordPaths(row.e, row.env, fuel), "*");
    if (s.fnTail && s.fnEnv) return underKey(V.ANSWER, this.recordPaths(s.fnTail, s.fnEnv, fuel));
    const ps = this.heldParts(s);
    const v = s.kind === "eq" || s.kind === "value" ? s.val : ps?.length === 1 && ps[0].init ? ps[0] : undefined;
    return v ? this.recordPaths(v.e, v.env, fuel) : [];
  }
  private recordPaths(e: Expr, env: Env, fuel: { left: number }): string[][] {
    if (fuel.left-- <= 0) return [];
    const go = (x: Expr) => this.recordPaths(x, env, fuel);
    switch (e.k) {
      case "rec": {
        const out: string[][] = [[]], seen = new Set<string>();
        for (const f of [...e.fields].reverse()) {
          if ("spread" in f || f.computed || fuel.left <= 0 || out.length >= RECORD_LIMIT) break;
          if (f.key === "*" || f.key === V.ANSWER || seen.has(f.key)) continue;
          seen.add(f.key);
          out.push(...underKey(f.key, go(f.v)).slice(0, RECORD_LIMIT - out.length));
        }
        return out.sort(byPath);
      }
      case "arr": {
        const item = (x: Expr) => x.k === "spread" ? recordSelect(go(x.e), "*") : go(x);
        let paths = e.items.length ? item(e.items[0]) : [];
        for (let i = 1; i < e.items.length && paths.length; i++) paths = commonPaths(paths, item(e.items[i]));
        return underKey("*", paths);
      }
      case "if": return commonPaths(go(e.t), go(e.f));
      case "id": { const s = env.lookup(e.name); return s ? this.nameRecords(s, fuel) : []; }
      case "member": return recordSelect(go(e.o), e.p);
      case "index": return recordSelect(go(e.o), litKey(e.i) ?? "*");
      case "fn": return e.stmts ? [] : underKey(V.ANSWER, this.recordPaths(e.body, this.ownEnv(e.body, env), fuel));
      case "call": {
        const m = method(e.f);
        if (m && ["filter", "slice", "toSorted", "toReversed"].includes(m.p)) return underKey("*", recordSelect(go(m.o), "*"));
        return recordSelect(go(e.f), V.ANSWER);
      }
      default: return [];
    }
  }
  // Only suggest a write to a known local source or the actual updater target.
  private listWriteTarget(e: Expr, env: Env, fuel = 32): string | undefined {
    if (!fuel) return;
    if (e.k === "member") {
      const base = this.listWriteTarget(e.o, env, fuel - 1);
      return base && base + "." + e.p;
    }
    if (e.k !== "id") return;
    const s = env.lookup(e.name);
    if (!s) return;
    if (s.kind === "source" && !s.fromModule) return e.name;
    const origin = this.parameterOrigin(s);
    if (origin?.ix === 0) return this.setters.find(([x]) => x === origin.keeper)?.[3];
    if (s.kind === "value" && !s.rowOf && s.val) return this.listWriteTarget(s.val.e, s.val.env, fuel - 1);
  }
  private listRewrite(o: Expr, env: Env, p: string, args: Expr[]) {
    const target = this.listWriteTarget(o, env);
    if (!target || target.includes("…") || !args.every(e => e.k === "lit" || e.k === "id")) return;
    const a = args.map(x => show(x)).join(", ");
    let v = "current";
    while (args.some(e => e.k === "id" && e.name === v)) v += "_";
    const copy = p === "push" && args.length ? `[...${v}, ${a}]`
      : p === "unshift" && args.length ? `[${a}, ...${v}]`
      : p === "pop" ? `${v}.slice(0, -1)` : p === "shift" ? `${v}.slice(1)`
      : p === "sort" ? `[...${v}].sort(${a})` : p === "reverse" ? `[...${v}].reverse()`
      : p === "splice" ? `${v}.toSpliced(${a})` : undefined;
    if (copy) return "replace the update with `" + target + " := " + v + " => " + copy + "`";
  }
  /** W-1a: `xs.push(x)` and the other in-place changes of a list, on reactive state or (while a computation runs) a JS
   *  module's value — wherever the receiver is that value: the place `reactivePlace` names, or the value summary's `origins`.
   *  The crate's `mutation_check`. */
  private mutationCheck(e: Extract<Expr, { k: "call" }>, env: Env, reactive: boolean) {
    // (2026-12-15) the receiver's shared places come from the value summary (`origins`): an item, a field, a function's or
    // a callback's answer of one is it (`[roles][0]`, `({ s: src }).s`, `pick(src)`), a copy is not
    const receiver = this.changingReceiver(e.f, e.args, env, undefined, x => this.value(x, env));
    const shared = receiver && (this.value(receiver.o, env).origins ?? []).find(([, module]) => !module || reactive);
    const method = receiver && !shared?.[1] && this.recordReceiver(receiver.o, env, []) ? undefined : receiver;
    if (method && !this.draftChain(method.o, env)) {
      const what = this.reactivePlace(method.o, env) ?? shared?.[0];
      if (what !== undefined) {
        const o = show(method.o);
        const fix = this.listRewrite(method.o, env, method.p, e.args) ?? (method.p === "sort" ? `\`[...${o}].sort(…)\` gives a sorted copy` : method.p === "reverse" ? `\`[...${o}].reverse()\` gives a reversed copy` : method.p === "splice" ? `\`${o}.toSpliced(…)\` gives a changed copy` : "return a changed copy from the updater or ask the source owner to write one");
        this.err("MUTATION_IN_PLACE", "W-1a", `${show(e.f)}(…) changes ${what} in place: the value of a source, an equation or a prop is changed by a write (\`:=\`), which tells its readers — a change in place tells none, and changes what every other reader of it holds; ${fix}`);
      }
    }
  }
  /** W-1a (2026-12-15): which of a function's parameters its body may change in place — a fn's or a closure's: an Array's
   *  mutator called on one (a path, an alias, a helper's answer that is one), one handed where a callee's `mutates` says it
   *  is changed, a list of them handed to a built-in's callback that changes its parameter. A parameter is its caller's
   *  value: the call is checked where the caller's value is known (`checkCallee`). A recursion answers what is known so far,
   *  and is not kept. The crate's `frame_mutates`. */
  private frameMutates(frame: Sym | Expr): V.At[] {
    const done = this.frameMut.get(frame);
    if (done) return done;
    if (this.probing) { this.probing.invalid = true; return []; }
    if (!this.frozen && !this.tooDeep && !this.frameBusy.size && this.inferDepth && "kind" in frame) {
      if (this.mutationGraph === undefined) this.mutationGraph = this.prepareGraph(frame);
      const graph = this.mutationGraph;
      if (graph?.nodes.has(frame) && this.inferDepth + graph.height <= INFER_LIMIT) return this.graphRow(graph, frame, new Set());
    }
    if (this.frameBusy.has(frame)) { this.frameHit = true; return []; }
    const outer = this.frameHit; this.frameHit = false; this.frameBusy.add(frame);
    const result = this.frameTransfer(frame);
    this.frameBusy.delete(frame);
    if (!this.frameHit) this.frameMut.set(frame, result);
    this.frameHit ||= outer;
    return result;
  }
  /** Preserve the receiver path. Nested drafts end in ALL even when their field happens to be named sort. */
  private changedPlace(out: V.At[], v: V.Value, depth: number, method?: string) {
    for (const [d, i, steps] of v.args ?? []) {
      if (d !== depth || steps.at(-1)?.startsWith(V.COPY)) continue;
      const path = steps.filter(k => k !== V.SAMPLE && !k.startsWith(V.COPY));
      const at = typeof i === "number" ? V.mkAt(i, path) : "rest" in i && path.length ? V.atOfRest(i.rest, path) : undefined;
      if (at !== undefined) out.push(V.atPart(at, method ? [method] : V.atPath(at).length ? [V.ALL] : []));
    }
  }
  /** Resolve both a recorded receiver and one supplied to a callback. Project the callback's path before
   *  looking for a parameter: `f({tags: xs})` hands on xs only via `tags`. The crate's `changes`. */
  private changes(f: Expr, args: Expr[], env: Env, callee: V.Value, depth: number | undefined, go: (x: Expr) => V.Value): Mutation[] {
    const out: Mutation[] = [];
    const paths = V.mutatesAt(callee, callee.adapters ? args.map(go) : []);
    // Each repeated block here has the same owner, scope, open frames
    // and actual arguments. Paths are unioned and only the first
    // offending origin of each argument is reported.
    for (const [target, stored, mode] of V.period(callee.result?.runs ?? [])) {
      const supplied = V.expand(stored);
      if (V.inert(mode)) continue;
      for (const [d, i, path] of target.args ?? []) {
        if (d || typeof i !== "number") continue;
        if (CHANGES.has(path.at(-1) ?? "")) { paths.push(V.mkAt(i, path)); continue; }
        const cb = args[i]; if (!cb) continue;
        for (const at of V.mutatesAt(V.project(go(cb), path), supplied)) {
          const [part, method] = receiverPath(V.atPicks(at)[2]);
          supplied.forEach((v, j) => {
            if (!V.atTakes(at, j)) return;
            const value = V.project(v, part);
            this.changedPlace(paths, value, 0, V.keyArg(method) !== undefined ? "*" : method);
            if (value.origins) out.push({ arg: i, value: { origins: value.origins }, callback: true, item: false });
          });
        }
      }
    }
    const change = (arg: number, receiver: Expr, path: string[], callback = false, item = false) => {
      const [p, m] = receiverPath(path), k = V.keyArg(m);
      const method = k === undefined ? m : callback ? "*" : args[k] && this.changingKey(args[k], env, depth, go);
      if (k !== undefined && method === undefined) return;
      if (p.at(-1)?.startsWith(V.COPY) || method && this.recordReceiver(receiver, env, p)) return;
      out.push({ arg, receiver, value: V.project(go(receiver), p), callback, item, method });
    };
    for (const at of V.uniqueAt(paths).sort(V.atCmp)) {
      const [i, rest, p] = V.atPicks(at);
      for (let j = i; j < args.length && (rest || j === i); j++) change(j, args[j], p);
    }
    const t = f.k === "id" && env.lookup(f.name) ? undefined : turns(f, args);
    if (t) for (const at of V.mutatesAt(go(t.f), [])) {
      const i = f.k === "id" ? 1 : 0, p = V.atPicks(at)[2];
      const seed = (t.name === "reduce" || t.name === "reduceRight") && V.atTakes(at, 0);
      if (seed && t.seed) change(i, t.seed, p, true);
      if (t.whole !== undefined && V.atTakes(at, t.whole)) change(i, t.list, p, true);
      if (t.items.some(k => V.atTakes(at, k)) || seed && !t.seed) change(i, t.list, ["*", ...p], true, true);
    }
    return out;
  }
  // A direct call consumes the answer and effects of its callee. Its own
  // mutation row contributes separately at the call site. Defer only those
  // rows and keep the full depth of every read (the crate's prepare_graph).
  private probing?: { direct: Map<Expr, Sym>; invalid: boolean; edge: number; peak: number };
  private mutationGraph?: MutationGraph | null;
  private namedMutations(e: Expr, s: Sym) {
    if (this.probing?.direct.get(e) === s) {
      this.probing.edge = Math.max(this.probing.edge, this.inferDepth);
      return [];
    }
    return this.exportedMutates(s);
  }
  private prepareGraph(start: Sym): MutationGraph | null {
    const nodes = new Map<Sym, Transfer>(), pending = [start], direct = new Map<Expr, Sym>();
    const base = this.inferDepth;
    while (pending.length) {
      const s = pending.pop()!;
      if (nodes.has(s)) continue;
      const edges: Transfer["edges"] = [];
      for (const site of this.frameSites.get(s) ?? []) {
        // [f][0] still evaluates the list and index. Only the named
        // function's own mutation row can be deferred through this read.
        const callee = site.e.f;
        const f = callee.k === "index" && callee.i.k === "lit" && callee.i.v === 0
          && callee.o.k === "arr" && callee.o.items.length === 1 ? callee.o.items[0] : callee;
        const next = f.k === "id" && site.env.lookup(f.name);
        if (!next || next.kind !== "fn" || !next.fnTail || next.callIo || this.frameMut.has(next)) continue;
        direct.set(f, next);
        edges.push({ site, next, actual: new Map() });
        pending.push(next);
      }
      // Every node reaches a cycle, so no permanent rows would be published.
      if (!edges.length || base + nodes.size >= INFER_LIMIT) return null;
      nodes.set(s, { fixed: [], edges });
    }
    const probe = { direct, invalid: false, edge: 0, peak: 0 };
    this.probing = probe;
    try {
      let sum = 0, tail = 0;
      for (const [s, node] of nodes) {
        probe.edge = probe.peak = base;
        node.fixed = this.frameTransfer(s);
        for (const { site, actual } of node.edges) {
          // A row can select any actual. Cover all of them, including ones
          // unused when reading the fixed part of this transfer.
          for (const a of site.e.args) {
            actual.set(a, this.frameValue(s, site, a));
          }
        }
        if (probe.invalid || probe.edge <= base || this.tooDeep || node.fixed.some(at => V.keyArg(V.atPath(at).at(-1)) !== undefined)) return null;
        sum += probe.edge - base;
        tail = Math.max(tail, probe.peak - probe.edge);
        if (base + sum + tail > INFER_LIMIT) return null;
      }
      return { nodes, height: sum + tail, rows: new Map() };
    } finally {
      // On failure the ordinary traversal must see the first cut in order.
      this.probing = undefined;
      this.tooDeep = undefined;
      this.tooManyCalls = false;
    }
  }
  private graphRow(graph: MutationGraph, s: Sym, open: Set<Sym>): V.At[] {
    if (open.has(s)) return [];
    const key = symNumber(s) + ":" + [...open].map(symNumber).sort((a, b) => a - b).join(",");
    const hit = graph.rows.get(key);
    if (hit) return hit;
    open.add(s);
    const node = graph.nodes.get(s)!, out = [...node.fixed];
    for (const { site: { e, env, depth }, next, actual } of node.edges) {
      const row = this.graphRow(graph, next, open);
      if (!row.length) continue;
      for (const c of this.changes(e.f, e.args, env, { mutates: row }, depth, x => actual.get(x)!)) {
        this.changedPlace(out, c.value, depth, c.method);
      }
    }
    open.delete(s);
    const result = V.uniqueAt(out).sort(V.atCmp);
    graph.rows.set(key, result);
    return result;
  }
  private frameValue(frame: Sym | Expr, site: FrameSite, x: Expr) {
    const busy = new Inference();
    if (!("k" in frame)) busy.params = frame;
    return this.value(x, site.env, busy, site.arrows);
  }
  private frameTransfer(frame: Sym | Expr): V.At[] {
    const out: V.At[] = [];
    for (const site of this.frameSites.get(frame) ?? []) {
      const { e, env, depth } = site;
      const go = (x: Expr) => this.frameValue(frame, site, x);
      const callee = go(e.f), m = this.changingReceiver(e.f, e.args, env, depth, go);
      if (m && !this.recordReceiver(m.o, env, [])) this.changedPlace(out, go(m.o), depth, m.p);
      for (const c of this.changes(e.f, e.args, env, callee, depth, go)) this.changedPlace(out, c.value, depth, c.method);
    }
    return V.uniqueAt(out).sort(V.atCmp);
  }
  /** The same for every function at once, when the module's equations and functions are bound and before its bodies' deferred
   *  checks: what one changes does not depend on which is asked first. The crate's `frame_fixpoint`. */
  // CP-9b: revisit calls that close a cycle with the complete bodies.
  // Expanding every forward call also reopens all paths into a cycle.
  private checkRecursiveDepth() {
    const state = new Map<Sym, "open" | "checked" | "done">();
    for (const start of this.frameSites.keys()) {
      if (!("kind" in start) || !start.fnTail || state.has(start)) continue;
      const stack = [{ fn: start, i: 0 }];
      state.set(start, "open");
      while (stack.length) {
        const top = stack[stack.length - 1];
        const site = this.frameSites.get(top.fn)?.[top.i++];
        if (!site) { state.set(top.fn, "done"); stack.pop(); continue; }
        const f = site.e.f;
        if (f.k !== "id") continue;
        const next = site.env.lookup(f.name);
        if (!next?.fnTail) continue;
        if (!state.has(next)) {
          state.set(next, "open");
          stack.push({ fn: next, i: 0 });
        } else if (state.get(next) === "open") {
          state.set(next, "checked");
          this.value(f, site.env);
          if (this.tooDeep) return;
        }
      }
    }
  }
  private frameFixpoint() {
    this.frameMut.clear();
    this.checkRecursiveDepth();
    if (this.tooDeep) return;
    this.frameMut = new Map([...this.frameSites.keys()].map(k => [k, []]));
    for (;;) {
      this.freezing(true);
      const next = [...this.frameSites.keys()].map(k => [k, this.frameTransfer(k)] as const);
      this.freezing(false);
      let grew = false;
      for (const [k, positions] of next) {
        const slots = this.frameMut.get(k)!;
        for (const at of positions) if (!slots.some(x => V.atCmp(x, at) === 0)) { slots.push(at); grew = true; }
        slots.sort(V.atCmp);
      }
      if (!grew) break;
    }
  }
  private exportedMutates(s: Sym): V.At[] {
    if (s.fnTail || s.actDecl) return this.frameMutates(s);
    return V.uniqueAt([...(s.sigMutates ?? []), ...(s.draftArgs ?? [])]).sort(V.atCmp);
  }
  private frames: (Sym | Expr)[] = [];
  private frameSites = new Map<Sym | Expr, FrameSite[]>();
  private frameSeen = new Set<Expr>();
  private frameMut = new Map<Sym | Expr, V.At[]>(); private frameBusy = new Set<Sym | Expr>(); private frameHit = false;
  /** Each function the walk is in, outermost first, is handed the call: its parameters are at `depth` once the closures
   *  between it and the call are entered. */
  private frameSite(e: Extract<Expr, { k: "call" }>, env: Env) {
    this.frameMut.clear();
    for (let k = 0; k < this.frames.length; k++) {
      const frame = this.frames[k];
      const own = "k" in frame;   // a closure: its own parameters are the innermost of those it encloses
      const arrows = this.frames.slice(own ? k : k + 1).filter((f): f is Expr => "k" in f).reverse();
      const list = this.frameSites.get(frame) ?? []; this.frameSites.set(frame, list);
      list.push({ e, env, arrows, depth: own ? arrows.length - 1 : arrows.length });
    }
  }
  /** W-1a (2026-12-15): the shared place a name is, for the value summary's `origins`: a JS module's value, or reactive state
   *  as `reactivePlace` names it. A local alias is its value's (the summary follows it). Replaces `jsConstRoot`. Mirrors
   *  check/names.rs `name_origin`. */
  private nameOrigin(s: Sym, e: Expr, env: Env): [string, boolean] | undefined {
    if (s.kind === "import" && s.callIo) return [`the JS module's value ${s.name}, which every reader of it shares,`, true];
    if (s.kind !== "source" && s.kind !== "props" && s.kind !== "eq" && s.kind !== "value") return undefined;
    if (s.kind === "value" && s.val && !s.rowOf && s.borrowed === undefined) return undefined;
    const p = this.reactivePlace(e, env);
    return p === undefined ? undefined : [p, false];
  }
  /** EF-5b: a local bound to what a declared call answers, when that is a function (`let stop = listen(…)`, `listen(…): () => void`). */
  private answeredFn(e: Expr, env: Env): boolean {
    if (e.k !== "id") return false;
    const v = env.lookup(e.name)?.val;
    if (!v || v.e.k !== "call" || v.e.f.k !== "id") return false;
    const c = v.env.lookup(v.e.f.name);
    return !!c && (!!c.value?.disposer || (c.retTy !== undefined && tyCallable(c.retTy)));
  }
  private fnValued(e: Expr, env: Env): boolean {
    const f = e.k === "id" ? { root: e.name, path: [] as (string | undefined)[] } : fieldPath(e); if (!f) return false;
    const s = env.lookup(f.root); if (!s) return false;
    if (s.kind === "fn" || s.kind === "action" || s.kind === "server") return true;
    let t: string | undefined; let path = f.path; let ofProps = false;
    if (s.kind === "props") { ofProps = true; t = this.compSyms.get(s.region)?.comp?.propsType; }
    else if (s.kind === "eq" && s.val && (s.val.e.k === "member" || s.val.e.k === "index") && fieldPath(s.val.e) && s.val.env.lookup(fieldPath(s.val.e)!.root)?.kind === "props") {   // `{ onPick } = props`
      const g = fieldPath(s.val.e)!; ofProps = true; t = this.compSyms.get(s.val.env.lookup(g.root)!.region)?.comp?.propsType; path = [...g.path, ...f.path];
    } else t = this.declTy({ k: "id", name: f.root }, env);
    // SC-4: a component's `on…` prop is a handler position — what it is given is a function
    if (ofProps && path.length === 1 && path[0] !== undefined && /^on[A-Z]/.test(path[0])) return true;
    for (const k of path) { if (t === undefined || k === undefined) { t = undefined; break; } t = this.tyKeyOf(t, k); }
    t = this.namedTy(t);
    if (t !== undefined && tyCallable(t)) return true;
    // a declared type that is not a function's says what the value is (fixed 2026-12-14 after review); a JS module's
    // `export const` with no type says nothing of a call. Mirrors check/names.rs `fn_valued`
    if (t !== undefined && !["any", "unknown", ""].includes(t.trim())) return false;
    if (s.callIo && path.length === 0) return false;
    const v = this.value(e, env);
    return !!(v.effect || v.result || v.adapters || v.runs?.some(r => !V.inert(r[2])) || v.instantiates || v.setup);
  }
  /** E-10, EF-1b: the instance a declared primitive made (its value result), named whole: made once, it never changes. */
  private madeOnce(s: Sym): boolean { return (s.foreign === "value" || s.foreign === "comp" || (typeof s.foreign === "object" && "fields" in s.foreign)) && !s.viaField; }
  /** EF-1b: `tyKey` through this module's named types and an intersection's parts (`Base & { onPick: … }`): the first part that has the key. */
  private tyKeyOf(t: string, k: string): string | undefined {
    const n = this.namedTy(t); if (n === undefined) return undefined;
    const ms = tyMembers(n, true); if (ms.length !== 1) return undefined;
    for (const part of splitTop(ms[0], "&")) { const p = this.namedTy(part); const r = p === undefined ? undefined : tyKey(p, k); if (r !== undefined) return r; }
    return undefined;
  }
  /** EF-1b: a type named by a declaration of this module, as written there (one name at a time, at most eight deep). */
  private namedTy(t: string | undefined): string | undefined {
    if (t === undefined) return undefined;
    for (let i = 0; i < 8; i++) { const n = tyClean(t); const a = /^[A-Za-z_$][\w$]*$/.test(n) ? this.typeAliases.get(n) : undefined; if (a === undefined) return t; t = a; }
    return undefined;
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
    const inputs = new Set<string>();
    for (const i of d.inputs) writeReads(i, new Set(), inputs, new Set());
    const root = (path: string) => path.split(".", 1)[0];
    const roots = new Set([...inputs].map(root));
    const covered = (path: string) => inputs.has(path) || (roots.has(root(path)) &&
      [...inputs].some(i => path.startsWith(i + ".") || i.startsWith(path + ".")));
    const reactive = (s: Sym | undefined) => !!s && (s.kind === "source" || s.kind === "eq" || s.kind === "props") && !this.constant(s);
    const said = new Set<string>();
    const walk = (ss: Stmt[], locals0: Set<string>, derived0: Set<string>) => {
      const locals = new Set(locals0), derived = new Set(derived0);
      /** The reactive values `e` is computed from; none when it is not derived (or what it reads came from io). */
      const from = (e: Expr, target?: Sym): string[] => {
        const names = new Set<string>(), callees = new Set<string>(); writeReads(e, new Set(), names, callees);
        for (const c of callees) { const f = locals.has(c) ? undefined : env.lookup(c); if (f && ((f.kind === "import" && f.io) || f.kind === "action" || f.kind === "server")) return []; }
        const out: string[] = [];
        for (const n of new Set([...names].map(root))) {
          if (/^\$\d+$/.test(n)) { out.push(n); continue; }
          if (locals.has(n)) { if (derived.has(n)) out.push(n); continue; }
          const r = env.lookup(n); if (r !== target && reactive(r)) out.push(n);
        }
        return out;
      };
      /** EF-1b (2026-12-13; advice before): a changing value read by the apply's own statement, which the effect does not
       *  take as an input and does not read under `peek` — once per value and effect. */
      const snapshot = (e: Expr, write = false, target?: Sym) => {
        const reads = new Map<string, Expr>();
        const P: ReadPreds = { isFn: x => this.fnValued(x, env), isSource: n => !locals.has(n) && env.lookup(n)?.kind === "source", isReplaced: o => this.replacedReceiver(o, env, locals) };
        // a functional write's closure runs at the write (W-6), and reads then
        if (write && e.k === "fn") { const inner = new Set(e.params); if (e.stmts) stmtsReads(e.stmts, inner, reads, P); else effectReads(e.body, inner, reads, P); }
        else effectReads(e, new Set(), reads, P);
        for (const [n, at] of reads) {
          if (said.has(n) || locals.has(root(n)) || covered(n) || !reactive(env.lookup(root(n)))) continue;
          if (target && env.lookup(root(n)) === target) continue;                   // its own value, in its own write: never an input (C-3)
          if (!n.includes(".") && this.madeOnce(env.lookup(n)!)) continue;          // E-10: the instance a primitive made, whole
          said.add(n);
          this.errAt(at, "SNAPSHOT_IN_EFFECT", "EF-1b", `the apply block reads ${n}, which is not one of the effect's inputs: the block runs ${d.inputs.length ? "when its inputs change" : "once, when the effect is declared (it has no inputs)"}, and sees ${n} as it is then — it is not run again when ${n} changes. Name it as an input (\`effect (${[...d.inputs.map(show), n].join(", ")}) { … }\`, read as \`$${d.inputs.length}\`) to run when it changes; where a reading taken once is meant, say so: \`peek(${n})\``);
        }
      };
      for (const st of ss) {
        if (st.line !== undefined) this.line = st.line;
        switch (st.k) {
          case "let":
            snapshot(st.e);
            if (from(st.e).length) derived.add(st.name); else derived.delete(st.name);
            locals.add(st.name);
            break;
          case "write": {
            const t = st.target.ctx || locals.has(st.target.name) ? undefined : env.lookup(st.target.name);
            // the state and the effect side by side: a source of an outer block has other writers (each instance of a
            // component registers with it, or reports to it), and no equation written here could stand for it
            const value = () => { for (const p of st.target.path) if (typeof p !== "string") snapshot(p); snapshot(st.e, true, t); };
            if (t && own.has(t)) break;                                                  // C-3 has refused it already
            if (t?.kind !== "source" || t.region !== env.region) { value(); break; }
            const names = [...new Set([...st.target.path.flatMap(p => typeof p === "string" ? [] : from(p, t)), ...from(st.e, t)])];
            if (!names.length) { value(); break; }
            const stale = names.find(n => !/^\$\d+$/.test(n) && !locals.has(n) && !roots.has(n));
            const fix = `write the equation, \`${t.name} = …\` (or \`source ${t.name} = …\`, ST-5, if it is also written by hand; \`pre ${t.name}\` for a value built on its last one), or write ${t.name} from the event that changes what it is computed from; a reading taken once on purpose — a measurement of the page as it is now — says so: \`peek(…)\``;
            this.err("EFFECT_RELAY_TEAR", "C-3a", stale !== undefined
              ? `the apply block writes ${t.name} from ${stale}, which is not one of the effect's inputs: the block runs ${d.inputs.length ? "when its inputs change" : "once, when the effect is declared (it has no inputs)"}, so ${t.name} is computed from ${stale} as it was then and never follows it — ${fix}`
              : `the apply block writes ${t.name} from what the effect fired for (${names.join(", ")}): state derived through an effect is one instant late — the frame in between shows the new value beside the old ${t.name}, and the server, which runs no apply block, never computes it — ${fix}`);
            break;
          }
          case "optimistic": { const t = st.target.ctx || locals.has(st.target.name) ? undefined : env.lookup(st.target.name); for (const p of st.target.path) if (typeof p !== "string") snapshot(p); snapshot(st.e, true, t); break; }
          case "expr": case "throw": snapshot(st.e); break;
          case "return": if (st.e) snapshot(st.e); break;
          case "sif": snapshot(st.c); walk(st.t, locals, derived); walk(st.f, locals, derived); break;
          case "for": { const l = new Set(locals).add(st.name), dv = new Set(derived); snapshot(st.e); if (from(st.e).length) dv.add(st.name); else dv.delete(st.name); walk(st.body, l, dv); break; }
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
  /** EF-1b (2026-12-13): a method's receiver that an equation replaces — named whole (`chart.setData($0)` with
   *  `chart = makeChart(theme)`): when `theme` changes there is a new object, and an apply that called the old one is not
   *  run again for it. Not replaced: a constant, the instance a primitive made (E-10), a context's value (a provider's
   *  object, trusted), what the equation reads only under `peek`. */
  private replacedReceiver(o: Expr, env: Env, locals: Set<string>): boolean {
    if (o.k !== "id" || locals.has(o.name)) return false;
    const s = env.lookup(o.name);
    return !!s && this.replacedEq(s);
  }
  /** EF-1b: an equation whose value is replaced when something it reads (outside `peek`) changes: a source, props, or an
   *  equation that is replaced. Not an instance (bound once, RG-6), not a context's value (trusted), not a constant. */
  private replacedEq(s: Sym, seen = new Set<Sym>()): boolean {
    if (s.kind !== "eq" || !s.carriedExpr || (s.foreign !== undefined && !s.viaField) || seen.has(s)) return false;
    seen.add(s);
    const { e, env } = s.carriedExpr;
    if (e.k === "use") return false;
    const reads = new Set<string>(); readsOutsidePeek(e, reads);
    for (const n of reads) {
      const t = env.lookup(n); if (!t) continue;
      if (t.kind === "source" || t.kind === "props" || (t.kind === "eq" && this.replacedEq(t, seen))) return true;
    }
    return false;
  }
  // A calculation of fixed values is fixed. Check a lifted helper with
  // its parameters bound. The caller checks the actuals (E-4, E-10).
  private constant(s: Sym): boolean {
    if (s.kind === "import") return !s.io;
    if (s.kind === "comp" || s.kind === "errclass") return true;
    if (s.kind !== "eq" && s.kind !== "fn") return false;
    if (s.exportFixed) return true;
    if (s.kind === "fn" ? s.instantiating || s.foreign : s.viaField) return false;
    const memo = this.constEqs.get(s); if (memo !== undefined) return memo === true;
    const helper = s.fnDecl && s.declEnv ? { d: s.fnDecl, e: s.fnDecl.tail, env: s.declEnv } : undefined;
    const body = helper ?? s.carriedExpr;
    if (!body || !this.deeper(body.e)) return false;
    const { e, env } = body;
    this.constEqs.set(s, null); // a cycle proves nothing
    let ok = !/"k":"(await|latest|use|pre)"/.test(JSON.stringify(e));
    if (ok) {
      const reads = new Set<string>();
      if (helper) freeNamesDecls(helper.d.decls, e, new Set(helper.d.params.map(p => p.name)), reads);
      else {
        const rooted = new Set<string>(); rootedReads(e, rooted);
        ok = ![...rooted].some(n => !!env.lookup(n)?.foreign) && this.instanceRead(e, env, false) === undefined
          && this.calledReads(e, env).every(([, t]) => this.constant(t));
        readsOutsidePeek(e, reads);
      }
      ok = [...reads].every(n => { const t = env.lookup(n); return !t || this.constant(t); }) && ok;
    }
    this.inferDepth--;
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
  /** MO-8l: the generated draft an equation's value is a call of (`x = drafted(…)`), whose words are undecided. */
  private draftedValue(s: Sym | undefined): string | undefined {
    if (s?.kind !== "eq" || !s.val) return undefined;
    const e = s.val.e; if (e.k !== "call" || e.f.k !== "id") return undefined;
    return s.val.env.lookup(e.f.name)?.generated;
  }
  private snapshots: [number, () => void][] = [];
  private readThrough(e: Expr, env: Env): string | undefined {
    if (e.k === "peek" || e.k === "lit" || e.k === "fn") return;
    const scope = new Inference();
    scope.snapshot = true;
    let read = false;
    V.dataReads(this.value(e, env, scope), () => { read = true; });
    return read ? `a changing value through \`${show(e)}\`` : undefined;
  }
  private snapshotArgs(call: Extract<Expr, { k: "call" }>, f: Pick<Sym, "params" | "name" | "generated">, env: Env) {
    this.snapshots.push([this.line, () => this.valueArgs(call, f, env)]);
  }
  private valueArgs(call: Extract<Expr, { k: "call" }>, f: Pick<Sym, "params" | "name" | "generated">, env: Env) {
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
      // E-10: an instance a primitive made (its value result) is made once and never changes; so does an equation that
      // reads nothing that changes. Every ground is weighed (fixed 2026-12-14 after review): a read that changes whatever
      // a draft decides is proven; MO-8l: an equation bound to a generated draft's call (`history = pageHistory()`)
      // changes only as far as the draft says nothing (`instantiates`), so it counts only when nothing proven does
      const changing = [...reads].filter(n => { const s = env.lookup(n); return s && reactiveKinds.has(s.kind) && !(exempt(s, n) && undeclared(s, n) === undefined) && !this.constant(s); });
      let hit = changing.find(n => this.draftedValue(env.lookup(n)) === undefined);
      const drafted = changing.find(n => this.draftedValue(env.lookup(n)) !== undefined);
      if (hit) { const s = env.lookup(hit)!; const m = exempt(s, hit) ? undeclared(s, hit) : undefined; if (m !== undefined) hit = `${hit}.${m}(…), a method its declaration does not name (declare it, \`methods(${m})\` on the fn that made ${hit}, for its value to count as made once)`; }
      // E-10: a field read through a `for` row (`counter(r.x)`): the row is a constant (RG-2b), but its fields are written
      // by path or reconciled by key while it lives (ST-4a). The row passed whole reads no field; `peek r.x` is meant
      if (!hit) { const row = [...rooted].find(n => !!env.lookup(n)?.rowOf); if (row) hit = `a field of the row ${row}`; }
      // E-10 (ruled 2026-11-22): a closure the argument calls reads what its body reads
      if (!hit) for (const [n, s] of this.calledReads(a, env)) if (reactiveKinds.has(s.kind) && !this.constant(s)) { hit = `${n}, in a closure it calls`; break; }
      // and a read through anything that may be an instance is a read of what may change
      if (!hit) { const r = this.instanceRead(a, env, false); if (r !== undefined) hit = `${r}, through a value that may be the instance a primitive made: a field of it tracks, and what a method its declaration does not name answers may change (name the instance and call a method declared in \`methods(…)\`, or read it where it is used)`; }
      let draftHit: string | undefined;
      hit ??= this.readThrough(a, env);
      if (!hit && drafted !== undefined) {
        draftHit = this.draftedValue(env.lookup(drafted));
        hit = drafted; const s = env.lookup(hit)!; const m = exempt(s, hit) ? undeclared(s, hit) : undefined; if (m !== undefined) hit = `${hit}.${m}(…), a method its declaration does not name (declare it, \`methods(${m})\` on the fn that made ${hit}, for its value to count as made once)`;
      }
      if (!hit) return;
      const live = p.rest ? "Pass changing inputs as separate `ref` parameters." : `To track it, declare \`ref ${p.name}\`.`;
      const msg = `${f.name}(…) takes ${p.name} once, but this argument reads ${hit}. ${live} Use \`peek(…)\` for an intentional snapshot`;
      // MO-8l: a draft's parameter is a value where the types show no accessor: whether the fn reads it again (`ref`), and
      // which methods leave an instance the same (`methods(…)`), is undecided
      const draft = f.generated ?? draftHit;
      if (draft !== undefined) this.draftAdvice(a, "SNAPSHOT_ARGUMENT", "E-10", msg, draft, "does it read the parameter again later? declare it `ref`; a method that leaves an instance the same goes in `methods(…)`");
      else this.errAt(a, "SNAPSHOT_ARGUMENT", "E-10", msg);
    });
  }

  // ---- E-5a: a peek kept where it is read, of a value that changes ----
  /** Expressions whose value is kept and re-read — an equation, a provision, a context's default, what a view reads, a
   *  component's argument, a `ref` argument — that contain a `peek`. A source's seed and a value argument are snapshots by
   *  rule (E-4, E-10), an effect's compute half runs its apply, and a closure reads when it is called: none is kept. */
  private keptPeeks: { e: Expr; env: Env; line: number }[] = [];
  /** MO-11t: a JS component's controlled props, and their applications, checked once every write is known */
  private controls = new Map<Region, Controlled[]>();
  private controlledApps: { line: number; tag: string; k: Controlled; v?: Expr; by: boolean; d?: Expr; env: Env }[] = [];
  private replaced = new Set<Sym>();                                     // written whole here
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
    if (!this.deeper(s.expr ?? s.fnTail ?? OPAQUE)) return noCh();                        // CP-9b: through the names it reads, one inside another
    const r = this.symChOf(s); this.inferDepth--; this.chMemo.set(s, r); return r;
  }
  private symChOf(s: Sym): Ch {
    const ch = (yes: boolean, dep?: string): Ch => ({ yes, deps: new Set(dep ? [dep] : []) });
    if (s.exportKey) return s.exportFixed ? ch(false) : ch(false, `exp|${s.exportKey}`);   // an .rx import: its module knows (its signature says `fixed` when it never changes)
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
      const allowed = new Set(fw?.slice(6, -1).split("|").map(x => x.trim()).filter(Boolean).map(n => classKey(env, n)));
      for (const c of f.cls) if (!allowed.has("Error") && !allowed.has(c)) { this.line = line; this.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", `${name} is declared \`${m[0].trim()}\` but its value also fails with ${c}`); }
    });
  }
  /** R-f-1: a name in a catch, a boundary or an import's `fails` must be an error class (declared, or a JS class imported). */
  private errClass(n: string, env: Env) {
    if (n === "Error" || n === "Panic") return;                                           // the top class; R-f-10's panics-only
    const s = env.lookup(n);
    if (!s || (s.kind !== "errclass" && s.kind !== "import")) this.err("NOT_AN_ERROR_CLASS", "R-f-1", `${n} is not an error class (declare it: \`error ${n}(…)\`)`);
  }

  // ---- expressions ----
  private preludeName(name: string, ctx: Ctx) {
    return BUILTINS.has(name) || ctx.scope === "imperative" && (name === "log" || /^\$\d+$/.test(name));
  }
  private resolve(name: string, env: Env, ctx: Ctx): Sym | undefined {
    const s = env.lookup(name);
    if (s?.noProps) this.err("UNBOUND", "RG-4b", `${name} is not declared here: component ${s.noProps} declares no props — declare what it takes, \`component ${s.noProps}(props: { … })\`, and pass it where it is applied`);
    if (s) { this.sided(s, ctx); return s; }
    if (this.preludeName(name, ctx)) {
      this.err("UNBOUND", "SCOPE", `${name} is a built-in value. Use the name of a declared source or equation here`);
      return undefined;
    }
    switch (name) {
      case "Promise": this.err("UNBOUND", "SCOPE", "Promise is used in one form, awaited where it is written: `await Promise.all(xs.map(x => ask(x)))`, one ask for each item, or `await Promise.all([ask(a), ask(b)])`. For anything else write a JS helper that answers a promise, and declare it."); break;
      case "JSON": this.err("UNBOUND", "SCOPE", "JSON is not an RX built-in. Use `str(value)` to display data. For parsing, import a helper that validates the input and handles invalid JSON."); break;
      case "Object": this.err("UNBOUND", "SCOPE", "Object is not an RX built-in. Copy a record with `{ ...record }`. For other operations, use `import pure` only for a helper that can safely repeat without changing its inputs."); break;
      case "Date": this.err("UNBOUND", "SCOPE", "Date is not an RX built-in. Read the clock in a JS helper imported without `pure`. Call it from an action or handler and store the result in a source."); break;
      case "parseInt": this.err("UNBOUND", "SCOPE", "parseInt is not an RX built-in. Use `Number(text)` to convert a whole numeric string. For prefix or radix parsing, use `import pure` with a deterministic JS helper."); break;
      default: this.err("UNBOUND", "SCOPE", `${name} is not declared here (a component sees its declaration site, not its caller — RG-7a)`);
    }
    return undefined;
  }
  private readonly onServer = new Set<Sym>();
  private readonly onPage = new Set<Sym>();
  /** SF-5e (2026-12-23), advice: a JS import only server functions use, which does not say so, is in the page's files. */
  private serverImports(p: Program, root: Env) {
    for (const d of p.decls) {
      if (d.k !== "import" || d.typeOnly || d.reexport || d.resolved || d.side || d.from === "./prelude") continue;
      const used = d.names.flatMap(n => { const s = root.lookup(n.alias); return s?.kind === "import" ? [s] : []; });
      if (!used.some(s => this.onServer.has(s)) || used.some(s => this.onPage.has(s) || s.side)) continue;
      const names = d.names.map(n => n.name === n.alias ? n.name : `${n.name} as ${n.alias}`).join(", ");
      this.advice.push({ code: "SERVER_IMPORT", rule: "SF-5e", line: d.line, msg: `only server functions use what this imports from "${d.from}", and nothing says that it is the server's: the module, with any secret in it, is in the files every visitor gets. Write \`import server ${d.pure ? "pure " : ""}{ ${names} } from "${d.from}"\``, ...(this.opts.file ? { file: this.opts.file } : {}) });
    }
  }
  /** 12 SF-3/SF-5: what a name may be on this side. In a server body: nothing reactive (captured by kind, not position), and
   *  no `client` JS; elsewhere: no `server` JS. */
  private sided(s: Sym, ctx: Ctx) {
    (ctx.server ? this.onServer : this.onPage).add(s);
    if (!ctx.server) { if (s.side === "server") this.err("SERVER_ONLY", "SF-5a", `${s.name} is \`server\` JS: it is not in the client bundle — call it in a \`server fn\` body`); return; }
    if (s.side === "client") { this.err("CLIENT_IN_SERVER", "SF-5c", `${s.name} is \`client\` JS and this is a server function's body`); return; }
    const what = this.constantEq(s) ? null : reactiveKinds.has(s.kind) ? (s.kind === "source" ? "a source" : s.kind === "eq" ? "an equation" : "the component's props") : s.kind === "context" ? "a context" : s.kind === "comp" ? "a component" : s.kind === "action" ? "a client action" : null;
    const via = what ? null : s.kind === "fn" ? this.reach(s) : null;
    if (what || via) this.err("SERVER_CAPTURE", "SF-3", `a server function's body names ${s.name}, ${what ?? `a fn that reads ${[...via!.by, via!.what].join(" → ")}`}: it runs in its own request on the server, where that is not the client's — pass what it needs as an argument`);
  }
  private readonly constants = new Map<Sym, string | null>();
  /** SF-3b: an equation whose value is the same in every app and on both sides. */
  private constantEq(s: Sym): boolean {
    return s.kind === "eq" && !firstRefused(s, this.constants, t => {
      const names: Sym[] = [];
      const is = t.kind === "eq" && (t.expr && t.env ? constant(t.expr, n => { const s = t.env!.lookup(n); if (s) names.push(s); return !!s; }) : !!t.exportFixed && !t.page?.length);
      return is ? names : t.name;
    });
  }
  /** SF-3: the reactive state a value fn reads, and the fns it calls on the way there; null if none. */
  private reach(f: Sym, known = new Map<Sym, string | null>()): { by: string[]; what: string } | null {
    const hit = firstRefused(f, known, t => {
      if (t.kind !== "fn") return reactiveKinds.has(t.kind) && !this.constantEq(t) || t.kind === "context" ? t.name : [];
      const d = t.fnDecl;
      if (!d || !t.declEnv) {   // an imported fn: what its module says that a call of it reads
        const p = t.state?.sees?.[0]?.[0];
        return p === undefined ? t.page?.[0] ?? [] : (p.startsWith("use ") ? "use " : "") + (p.includes("#") ? p.slice(p.lastIndexOf("#") + 1) : p.replace(/^use /, ""));
      }
      const names = new Set<string>(), bound = new Set([...d.params.map(p => p.name), ...d.decls.flatMap(x => "name" in x ? [x.name] : [])]);
      for (const x of d.decls) if (x.k === "eq") freeNames(x.e, bound, names); else if (x.k === "source") freeNames(x.init, bound, names);
      freeNames(d.tail, bound, names);
      const u = /"k":"use","name":"([^"]+)"/.exec(JSON.stringify([d.decls, d.tail])); if (u) return `use ${u[1]}`;
      return [...names].flatMap(n => t.declEnv!.lookup(n.replace(/^pre:/, "")) ?? []);
    });
    return hit && { by: hit.path.slice(1).filter(s => s.kind === "fn").map(s => s.name), what: hit.what };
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
  private failedRenders = new Map<Sym, Sym[]>();
  // Independent failed branches need not fit together. Count only
  // names reachable before a settled answer or a current ancestor.
  private failureFits(s: Sym) {
    if (!this.failedRenders.has(s)) return false;
    if (this.taintDepth + this.failedRenders.size <= INFER_LIMIT) return true;
    const pending = [s], seen = new Set<Sym>();
    while (pending.length) {
      const t = pending.pop()!;
      if (this.taintBusy.renders.has(t) || seen.has(t)) continue;
      seen.add(t);
      if (this.taintDepth + seen.size > INFER_LIMIT) return false;
      for (const u of this.failedRenders.get(t) ?? []) pending.push(u);
    }
    return true;
  }
  private taintCut = 0;
  private taintDepth = 0;   // CP-9b: how many names \`tainted\` is deciding, one inside another
  /** MO-10k: a name may be, or hold, a value of kind `k` when it is bound to one (`taintRoot`), or to an expression that
   *  mentions a name that may (`flows`): an equation's or a local's value, the list a row or a loop variable goes through,
   *  the arguments a parameter may be given, what an `.rx` fn or an action of this module returns. A name whose value comes
   *  from where the checker cannot look — a prop, a parameter of a function passed as a value, a source, an import — is not
   *  one: the checks keep such values from getting there (MO-11l's sinks). A least fixpoint: a name being decided adds
   *  nothing, and an answer found short of one is not kept. */
  private tainted(s: Sym, k: Taint): Sym | undefined {
    const memo = this.taintMemo[k]; if (memo.has(s)) return memo.get(s) ?? undefined;
    // Only the outer renders search has this fixed graph. Until a witness
    // ends it, failed names lead only to negatives or still-open ancestors.
    // Repeat the cut only if all possible extra frames fit (CP-9b).
    if (k === "renders" && this.failureFits(s)) {
      this.taintCut++;
      return undefined;
    }
    const busy = this.taintBusy[k]; if (busy.has(s)) { this.taintCut++; return undefined; }
    busy.add(s); const cut = this.taintCut;
    // CP-9b (2026-12-18): a name decided through the names it is made of, one inside another (a chain of 10000 fns overflowed
    // the editor's stack here). Its own count, beside the inferences': a name's taint is decided apart from what it is
    // inferred to be.
    if (this.tooDeep || this.taintDepth >= INFER_LIMIT) { this.tooDeep ??= s.expr ?? s.fnTail ?? s.val?.e ?? OPAQUE; busy.delete(s); this.taintCut++; return undefined; }
    this.taintDepth++;
    const edges: Sym[] = [];
    const r = this.taintedOf(s, k, edges);
    this.taintDepth--;
    busy.delete(s);
    if (r || this.taintCut === cut) memo.set(s, r ?? null);
    else if (k === "renders") this.failedRenders.set(s, edges);
    if (!this.taintDepth) this.failedRenders.clear();
    return r;
  }
  private taintRoot(s: Sym, k: Taint): boolean {
    return k === "renders" ? !!s.localRenders || (s.kind === "eq" && !!s.value && V.hasRenders(s.value)) : s.kind === "eq" && !s.viaField && (s.foreign === "value" || (typeof s.foreign === "object" && "fields" in s.foreign));
  }
  private taintedOf(s: Sym, k: Taint, edges: Sym[]): Sym | undefined {
    if (this.taintRoot(s, k)) return s;
    const from: { e: Expr; env: Env }[] = [];
    if (s.val) from.push(s.val);
    if (s.rowOf) from.push(s.rowOf);
    if (s.srcs) from.push(...s.srcs);
    // a parameter of a named closure, fn or action: every argument its calls pass. Known once the module is walked, which
    // is when MO-11l asks; E-10 and E-5a ask while walking, and take a call given an instance as a read of it
    if (k === "renders") { const owner = s.paramOf ?? (s.ofFn ? this.fnOwner.get(s.ofFn) : undefined); if (owner?.callArgs) from.push(...owner.callArgs); }
    const visit = (n: string, env: Env) => {
      const t = env.lookup(n);
      if (!t) return;
      const root = this.tainted(t, k);
      if (k === "renders" && !this.taintMemo.renders.has(t)) edges.push(t);
      return root;
    };
    for (const x of from) for (const n of this.flowNames(x.e, x.env)) { const r = visit(n, x.env); if (r) return r; }
    if (s.retFlows) for (const n of s.retFlows.names) { const r = visit(n, s.retFlows.env); if (r) return r; }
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
    // CP-9b (2026-12-18, cost): a reading cut at the limit claims nothing (its importers are refused at the import): no
    // forward chain is followed (each exported fn of a chain forwarding to the next followed the rest of it, n²/2 steps)
    if (this.tooDeep) return out;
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
      if (localFn || localAction || closure) { (sy.callArgs ??= []).push(...args.map((a, ix) => ({ e: a, env, ix }))); return false; }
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
    const m = methodCallee(f);
    if (m?.o.k === "id" && m.o.name === "Math" && (m.p === "min" || m.p === "max") && !env.lookup("Math")) return 0;
    const target = f.k === "id" ? env.lookup(f.name) : undefined;
    const params = target?.kind === "fn" ? target.params : undefined;
    return params?.at(-1)?.rest && first >= params.length - 1 ? params.length - 1 : -1;
  }
  /** What every call does for the values the checker confines (MO-10i, MO-10k, MO-11l), whether it is written in an
   *  expression or is the instantiation an equation binds. */
  private callMarks(f: Expr, args: Expr[], env: Env) {
    this.calleeIds.add(f);
    this.borrowArguments(f, args, env);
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
    // (2026-12-18, follow-ups 3) a list method's callback is given an item first (\`heldParam\`)
    { const m = methodCallee(f); if (m && ITEM_FIRST.has(m.p) && args[0]?.k === "fn") this.fnLists.set(args[0], { e: m.o, env }); }
    // (2026-12-21) a reduction's callback, given the accumulator and an item (\`dataExpr\`)
    { const m = methodCallee(f); if (m && (m.p === "reduce" || m.p === "reduceRight") && args[0]?.k === "fn" && args.every(x => x.k !== "spread")) this.fnReduced.set(args[0], { e: m.o, init: args[1], env }); }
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
  private setters: [Expr, Env, number, string][] = []; // W-6, resolved after reachCalls
  private fnStack: number[] = []; private fnSeq = 0;
  private updaters = new Set<Expr>();                                    // MO-10i: a draft path's updater (`d.n := v => v + 1`): applied where it is written, not a closure that runs later
  private draftCbs: number[] = [];                                       // MO-10i: the draft callbacks being walked, innermost last (their fnStack ids)
  private wholeOk = new Set<Expr>();                                     // MO-10f, MO-10i: expressions written where a result with held fields, or one with draft parts, may stand whole
  private calleeIds = new Set<Expr>();                                   // MO-10i: expressions written as what a call calls
  private fnReduced = new Map<Expr, { e: Expr; init?: Expr; env: Env }>();  // (2026-12-21) a closure literal given first to \`reduce\` or \`reduceRight\`: the list and the first value given, if one is
  private fnLists = new Map<Expr, { e: Expr; env: Env }>();             // (2026-12-18, follow-ups 3) a closure literal given first to a list method (\`ITEM_FIRST\`): the list it is called on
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
        const inf = this.factoryInf?.env === env && this.factoryInf.at === this.laterRun - 1 ? this.factoryInf.inf : new Inference();
        const cycles = inf.cycles;
        const v = this.value(e, env, inf);
        this.factoryInf = inf.cycles === cycles ? { env, inf, at: this.laterRun } : null;
        const field = v.owned && V.members(v).find(([, read]) => read.pending || read.fails?.length);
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
  private borrowedArgs = new WeakMap<Expr, (string | undefined)[]>();
  private rowPlace(xs: Expr, env: Env, seen = new Set<Sym>()): string | undefined {
    // A shallow copy owns its container but borrows the original rows.
    const row = (v: Expr) => this.rowPlace(v, env, seen);
    if (xs.k === "id") {
      const s = env.lookup(xs.name);
      if (s?.kind === "value" && s.val && !s.borrowed && !s.rowOf && !s.jsDraft) {
        if (seen.has(s)) return;
        seen.add(s);
        return this.rowPlace(s.val.e, s.val.env, seen);
      }
    }
    if (xs.k === "peek" || xs.k === "latest") return row(xs.e);
    if (xs.k === "if") return row(xs.t) ?? row(xs.f);
    if (xs.k === "bin" && ["??", "&&", "||"].includes(xs.op)) return row(xs.l) ?? row(xs.r);
    if (xs.k === "arr") {
      for (const item of xs.items) {
        const origin = item.k === "spread" ? row(item.e) : this.reactivePlace(item, env, seen);
        if (origin) return origin;
      }
      return;
    }
    if (xs.k === "call") {
      const m = methodCallee(xs.f);
      if (xs.f.k === "id" && xs.f.name === "filter" && !env.lookup("filter") && xs.args[0]) return row(xs.args[0]);
      if (m && ["slice", "filter", "toSorted", "toReversed", "reverse", "sort", "flat", "splice", "concat", "with", "toSpliced"].includes(m.p)) {
        const origin = row(m.o);
        if (origin) return origin;
        const start = m.p === "concat" ? 0 : m.p === "with" ? 1 : m.p === "toSpliced" ? 2 : xs.args.length;
        for (const arg of xs.args.slice(start)) {
          const place = m.p === "concat" ? row(arg) : this.reactivePlace(arg, env, seen);
          if (place) return place;
        }
        return;
      }
    }
    const place = this.reactivePlace(xs, env, seen);
    return place === undefined ? undefined : `a row of ${place.replace(/^(a row of )+/, "")}`;
  }
  // Array callbacks receive the actual row and array. An explicit reduce
  // seed has its own origin and can be a fresh, mutable accumulator.
  private borrowArguments(f: Expr, args: Expr[], env: Env) {
    if (f.k === "fn") this.borrowedArgs.set(f, args.map(a => this.reactivePlace(a, env)));
    const builtin = f.k === "id" && !env.lookup(f.name) && ["map", "filter", "every"].includes(f.name);
    const method = builtin ? { o: args[0], p: f.name } : methodCallee(f);
    const cb = args[builtin ? 1 : 0];
    if (!method?.o || cb?.k !== "fn" || !DRAFT_CALLBACKS.has(method.p)) return;
    const list = this.reactivePlace(method.o, env);
    const row = this.rowPlace(method.o, env);
    if (method.p === "reduce" || method.p === "reduceRight") {
      const seed = args[1] ? this.reactivePlace(args[1], env) : row;
      this.borrowedArgs.set(cb, [seed, row, undefined, list]);
    } else if (method.p === "sort" || method.p === "toSorted") {
      this.borrowedArgs.set(cb, [row, row]);
    } else this.borrowedArgs.set(cb, [row, undefined, list]);
  }
  // A store and its setter are returned together. Selecting the store
  // leaves the setter's draft contract on the original tuple.
  private storeOfDrafts(s: Sym, env: Env): boolean {
    if (s.kind === "fn" || s.kind === "import") return false;
    if (s.partDrafts && Object.keys(s.partDrafts).length) return true;
    const x = s.expr;
    if (x && (x.k === "member" || x.k === "index") && x.o.k === "id") {
      const o = (s.env ?? env).lookup(x.o.name);
      return !!(o && o.kind !== "fn" && o.kind !== "import" && o.partDrafts && Object.keys(o.partDrafts).length);
    }
    return false;
  }
  // Follow expressions that can return the original object. Visit each
  // binding once, even when a chain of conditionals shares both branches.
  /** (2026-12-15, item 3) The item at `i` of a list written out, a local bound to one, or a cut of one: `null` when it has no
   *  such item, undefined when the list is not known item by item. The crate's `exact_item`. */
  private exactItem(xs: Expr, env: Env, i: number, depth = 0): { e: Expr; env: Env } | null | undefined {
    if (depth > 16) return undefined;
    if (xs.k === "arr" && !xs.items.some(x => x.k === "spread")) { const j = i < 0 ? xs.items.length + i : i; const x = j >= 0 ? xs.items[j] : undefined; return x ? { e: x, env } : null; }
    if (xs.k === "id") {
      const s = env.lookup(xs.name);
      if (s?.kind !== "value" || s.borrowed || s.rowOf || s.jsDraft || !s.val) return undefined;
      return this.exactItem(s.val.e, s.val.env, i, depth + 1);
    }
    if (xs.k === "call") {
      const m = methodCallee(xs.f);
      if (!m || m.p !== "slice") return undefined;
      const n = this.exactItems(m.o, env, depth + 1);
      const range = n === undefined ? undefined : V.sliceRange(n, xs.args.map(intLiteral));
      if (!range) return undefined;
      const len = range[1] - range[0], j = i < 0 ? len + i : i;
      return j >= 0 && j < len ? this.exactItem(m.o, env, range[0] + j, depth + 1) : null;
    }
    return undefined;
  }
  private reactivePlace(e: Expr, env: Env, seen = new Set<Sym>()): string | undefined {
    if (e.k === "call") {
      const m = methodCallee(e.f);
      // (2026-12-15, item 3) a list written out, an item by its place: that item alone (`[other, roles].at(-1)`)
      const at = m?.p === "at" && e.args[0] ? intLiteral(e.args[0]) : m?.p === "shift" ? 0 : undefined;
      const item = m && at !== undefined ? this.exactItem(m.o, env, at) : undefined;
      if (item !== undefined) return item === null ? undefined : this.reactivePlace(item.e, item.env, seen);
      if (m && ["at", "find", "findLast", "shift", "pop"].includes(m.p)) return this.rowPlace(m.o, env, seen);
    }
    if (e.k === "index") {
      const i = intLiteral(e.i);   // (`xs[-1]` is no item: a key "-1")
      const item = i !== undefined && i >= 0 ? this.exactItem(e.o, env, i) : undefined;
      if (item !== undefined) return item === null ? undefined : this.reactivePlace(item.e, item.env, seen);
      return this.rowPlace(e.o, env, seen);
    }
    if (e.k === "member") return this.reactivePlace(e.o, env, seen);
    if (e.k === "peek" || e.k === "latest") return this.reactivePlace(e.e, env, seen);
    if (e.k === "if") return this.reactivePlace(e.t, env, seen) ?? this.reactivePlace(e.f, env, seen);
    if (e.k === "bin" && ["??", "&&", "||"].includes(e.op))
      return this.reactivePlace(e.l, env, seen) ?? this.reactivePlace(e.r, env, seen);
    if (e.k === "use") return `the provision ${e.name}`;
    if (e.k !== "id" && e.k !== "pre") return undefined;
    const sy = env.lookup(e.name);
    if (!sy || sy.jsDraft || seen.has(sy)) return undefined;
    if (this.storeOfDrafts(sy, env)) return `the store ${e.name}`;
    // W-1a (2026-12-14): what a JS function's reader answers (`people = useLoaderData(…)`, a `ref` result) is the library's
    // value, which every reader of it shares: borrowed, as an imported equation is
    if (sy.kind === "eq" && sy.foreign === "ref") return `the value ${e.name} reads from its library, which every reader of it shares,`;
    if (sy.foreign !== undefined || sy.retTy !== undefined) return undefined;
    if (sy.kind === "eq" && sy.fromModule) return `the equation ${e.name}`;
    seen.add(sy);
    if (sy.borrowed) return sy.borrowed;
    if (sy.kind === "source") return `the source ${e.name}`;
    if (sy.kind === "props") return `a prop of ${e.name}`;
    if (sy.kind !== "eq" && sy.kind !== "value") return undefined;
    if (sy.rowOf) return this.rowPlace(sy.rowOf.e, sy.rowOf.env, seen);
    const v = sy.val; if (!v) return undefined;
    if (v.e.k === "fn") return undefined;
    if (sy.kind === "value") return this.reactivePlace(v.e, v.env, seen);   // a local that names a path of reactive state is that state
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
  private handsOn(e: Expr) { if (e.k === "call") this.handedOn.add(e); if (e.k === "if") { this.handsOn(e.t); this.handsOn(e.f); } }
  private arrowEnvs = new WeakMap<Expr, Env>();
  private seeds: [Sym, Expr, Env][] = [];
  private valueFns: Sym[] = [];
  private calls = new Map<Region, string[][]>();
  // (2026-12-21) `given`: what the calls that call it give it, where one of the arguments holds a function
  private needed: { site: Region; path: string[]; line: number; given?: V.Value[] }[] = [];
  /** IO-2: the sources (and the path in each) called while something is computed, each function there one given from elsewhere */
  private calledSources = new Map<string, string[]>();
  /** The inputs already followed to where they are given, and how many of `needed` were. */
  private followed = { visited: new Map<V.Value[] | undefined, Set<string>>(), next: 0 };
  private checkCallee(e: Extract<Expr, { k: "call" }>, env: Env, ctx: Ctx) {
    const f = e.f, imperative = ctx.scope === "imperative", inFn = !!ctx.inFn;
    const callee = this.value(f, env);
    const reported = new Set<number>();
    for (const { arg: i, receiver, value, item, callback } of this.changes(f, e.args, env, callee, undefined, x => this.value(x, env))) {
      if (reported.has(i)) continue;
      const a = e.args[i], inline = callback && !!receiver && a.k === "fn";
      const what = (inline || !receiver ? undefined : (item ? this.rowPlace(receiver, env) : undefined) ?? this.reactivePlace(receiver, env))
        ?? value.origins?.find(([, module]) => inline ? module && !imperative : !module || !imperative)?.[0];
      if (callback) {
        if (what !== undefined) {
          this.errAt(a, "MUTATION_IN_PLACE", "W-1a", `${show(f)}(…) hands ${what} to a callback that changes its parameter in place: pass a callback that answers a changed copy, or a copy of the list`);
          reported.add(i);
        }
        continue;
      }
      if (this.draftChain(a, env)) {
        if (f.k !== "id" || !env.lookup(f.name)?.draftArgs?.includes(i))
          this.errAt(e, "DRAFT_ESCAPES", "MO-10i", `${show(f)}(…) receives a copy of this draft through an indirect call. Call the declared helper directly to change the draft`);
        continue;
      }
      if (what !== undefined) reported.add(i);
      const draft = f.k === "id" && env.lookup(f.name)?.draftArgs?.includes(i);
      if (what !== undefined) this.errAt(a, "MUTATION_IN_PLACE", "W-1a", draft ? `${show(f)}(…) changes ${what} in place (argument ${i + 1} is a draft). Pass a fresh copy, or change a store inside its setter`
        : `${show(f)}(…) changes ${what} in place (its body changes argument ${i + 1}: a parameter is its caller's value). Pass a fresh copy, or answer a changed copy from it`);

    }
    const { effects, answer } = this.invocation(e, env, this.awaitedCalls.has(e) ? "await" : "sync");
    const maker = f.k === "id" && env.lookup(f.name);
    if (answer.setup && maker && maker.kind === "fn" && !maker.instantiating) this.snapshotArgs(e, maker, env);
    if (callee.setup) {
      if (callee.setup === "mixed") {
        this.errAt(e, "INSTANTIATION_NOT_BOUND", "E-9", `${show(f)}(…) selects incompatible factory results. Bind each factory in its own branch`);
      } else if (imperative || !this.bindings.has(e) || callee.instantiates) {
        this.errAt(e, "INSTANTIATION_NOT_BOUND", "E-9", `${show(f)}(…) is a setup factory: bind its call directly in an equation (RG-6)`);
      } else {
        this.opts.setups?.set(e, callee.setup);
        if (callee.setup === "native") this.fnSites.push({
          region: env.region, needs: () => this.value(f, env).needs, display: show(f), line: this.line,
        });
        this.snapshotArgs(e, { name: show(f), params: [{ name: "args", rest: true, ref: false }] }, env);
      }
    }
    if (effects.instantiates && !callee.instantiates && !callee.setup)
      this.errAt(e, "INSTANTIATION_NOT_BOUND", "E-9", "a callback declares state: bind the original function directly (RG-6)");
    // R-g (2026-12-14): a callee that answers a promise itself and calls a callback (\`startTransition(fn): Promise<boolean>\`)
    // is blamed only when a callback is what answers one: its own promise is the call's, not a callback's
    // (2026-12-15) the same through Function.prototype: `save.call(null, x)`, `save.bind(null)(x)` answer save's own promise
    const stripOwn = (v: V.Value): V.Value => ({ ...v,
      ...(v.result && { result: (({ promise: _, ...r }) => r)(v.result) }),
      ...(v.adapters && { adapters: v.adapters.map(([t, a, k]): [V.Value, V.Value[], typeof k] => [stripOwn(t), a, k]) }) });
    const hasOwn = (v: V.Value): boolean => !!v.result?.promise || !!v.adapters?.some(([t]) => hasOwn(t));
    const hasRuns = (v: V.Value): boolean => !!v.result?.runs?.some(r => !V.inert(r[2])) || !!v.adapters?.some(([t]) => hasRuns(t));
    const ownPromise = () => { if (e.args.some(a => a.k === "spread")) return false; return !V.invoke(stripOwn(callee), e.args.map(a => this.value(a, env)), this.awaitedCalls.has(e) ? "await" : "sync").effects.promise; };
    // (2026-12-22) what a closure answers is its caller's: where the call answers the promise its callback does, that is who waits
    const handed = () => this.handedOn.has(e) && !this.invocation(e, env, "await").effects.promise;
    if (effects.promise && !this.waitedFor.has(e) && !handed() && (!hasOwn(callee) || (hasRuns(callee) && !ownPromise())))
      this.errAt(e, "ASYNC_CALLBACK", "R-io-5", `this callback returns a promise, and ${show(f)}(…) does not wait for it. If ${show(f)} answers what its callback answers, \`await ${show(f)}(…)\`. A list method (\`map\`, \`filter\`, …) does not: for a fixed few ask each on its own, \`a = await f(x)\`, \`b = await f(y)\` (in an action, \`let a = f(x)\`, \`let b = f(y)\`, then \`await a\`, \`await b\`); for a list, \`await Promise.all(xs.map(x => f(x)))\`. Or pass a synchronous callback`);
    if (!(f.k === "id" && env.lookup(f.name)?.kind === "fn") && callee.instantiates)
      this.errAt(e, "INSTANTIATION_NOT_BOUND", "E-9", `${show(f)}(…) declares state: bind the original function directly (RG-6)`);
    const effect = !imperative && !ctx.carried ? this.recordEffect(effects, env.region) : undefined;
    // (2026-12-21) a prop or a context called with a function: whoever gives the prop may call it (`render={f => f()}`)
    if (!imperative && !ctx.carried && callee.inputs?.length && !e.args.some(a => a.k === "spread")) {
      const given = e.args.map(a => opaqueArgs(V.withoutReads(this.value(a, env)), 0));
      if (given.some(v => V.callables(v) === 2)) this.giveInputs(callee.inputs, given);
    }
    const indirect = effect && !(effect === "io" && f.k === "id" && (env.lookup(f.name)?.io || env.lookup(f.name)?.callIo) && env.lookup(f.name)?.kind !== "eq");
    const named = f.k === "id" ? env.lookup(f.name)?.generated : undefined, draft = named ?? effects.undecided;
    if (indirect && !callee.effect) {
      const kind = effect === "action" ? "an action" : "an io function";
      const code = inFn ? "IO_IN_FN" : effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE";
      // a fn or a closure whose own body calls a command (IO-2): the command is not the caller's to change
      const own = !!callee.result?.runs?.some(([v]) => v.effect);
      const msg = own ? `${show(f)}(…) calls ${kind} and is called in reactive scope (R-io-3): what it does would be done again each time this is computed. Call it in a handler or an action`
        : show(f) + "(…) invokes " + kind + " through a callback. Pass a pure callback or move this call into a handler or action.";
      // MO-8l: a draft's callback parameter is called while it computes only because nothing said `handler`; (2026-12-22) and
      // what a callback calls is io only because the draft of its own module does not say `pure`
      if (draft !== undefined) this.draftAdvice(e, code, inFn ? "R-io-2" : "IO-2", msg, draft, named !== undefined ? DRAFT_HANDLER_Q : DRAFT_IO_Q);
      else this.errAt(e, code, inFn ? "R-io-2" : "IO-2", msg);
    } else if (indirect && draft !== undefined) {
      // MO-8l: a draft's fn (or what it is given, through a parameter nothing marked `handler`): undecided
      if (inFn) this.draftAdvice(e, "IO_IN_FN", "R-io-2", setupComputes(show(f)), draft, DRAFT_IO_Q);
      else this.draftAdvice(e, effect === "action" && callee.effect !== "io" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${show(f)}(…) is io and is called in reactive scope (R-io-3)`, draft, DRAFT_IO_Q);
    } else if (indirect) {
      if (inFn) this.errAt(e, "IO_IN_FN", "R-io-2", setupComputes(show(f)));
      else {
        const action = effect === "action" && callee.effect !== "io";
        this.errAt(e, action ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${show(f)}(…) is io and is called in reactive scope (R-io-3)${f.k === "id" ? env.lookup(f.name)?.origin ?? "" : ""}`);
      }
    } else if (!imperative && !ctx.carried && this.voidMethod(f, env)) {
      if (inFn) this.errAt(e, "IO_IN_FN", "R-io-2", setupComputes(show(f)));
      else this.errAt(e, "IO_IN_REACTIVE", "IO-2", `${show(f)}(…) is io and is called in reactive scope (R-io-3): its declaration says it answers nothing (\`() => void\`), so it is called for what it does — from a handler or an action`);
    }
  }
  private callEffect(f: Expr, env: Env, pick: string[] = [], given?: V.Value[]) {
    const target = V.project(this.value(f, env), pick);
    if (given) this.giveInputs(target.inputs ?? [], given);
    if (target.setup) this.err("INSTANTIATION_NOT_BOUND", "E-9", "a component calls this input reactively. Bind the setup factory before passing the result");
    // (what calling it does whatever it is given is found without)
    if (given && V.invoke(target, [], "sync").effects.effect) return undefined;
    return this.recordEffect(V.invoke(target, given ?? [], "sync").effects, env.region);
  }
  private giveInputs(inputs: [Region, string[]][], given: V.Value[]) {
    for (const [site, path] of inputs) if (path[0] || path.length > 1) this.needed.push({ site, path, line: this.line, given });
  }
  private recordEffect(v: V.Value, at: Region) {
    for (const path of v.sources ?? []) if (path[0] !== V.UNKNOWN) this.needed.push({ site: at, path, line: this.line });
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
    // Track invoked named readers at the setup site, after reachCalls.
    // Resolve their needs lazily, just like a direct call.
    for (const { target, args, region, line } of this.fnSites) {
      if (!args || !target?.sigInvokes) continue;
      for (const at of target.sigInvokes) for (const [x, path] of argsAt(args.args, at)) {
        for (const leaf of this.leaves(x, this.ownEnv(x, args.env), path)) {
          if (leaf.e.k !== "id" || V.splitAll(leaf.rest)[0].length) continue;
          const fn = leaf.env.lookup(leaf.e.name);
          if (fn?.kind === "fn") this.fnSites.push({ region, line, display: fn.name, needs: () => fn.needs });
        }
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const site of this.fnSites) for (const [key, forward] of this.siteNeeds(site)) {
        const caller = this.contextCaller(site.region, key);
        // MO-12e: a need under the caller's own optional parameter stays conditional in its signature
        if (caller && requireAt(caller, forward && forward[0] === caller ? key + UNLESS + forward[1] : key)) changed = true;
      }
    }
    for (const site of this.fnSites) for (const [name] of this.siteNeeds(site)) {
      if (!this.contextCaller(site.region, name)) this.uses.push({ region: site.region, name, line: site.line, display: `${site.display}()` });
    }
  }
  /** MO-12e: the contexts a call site reads: each need of its target, less a conditional one (`uses(ctx unless p)`,
   *  `uses(ctx unless opts.router)`) whose parameter, or field of a parameter, the call gives a value; one the caller passes
   *  its own parameter (or a field of it) to comes back with that path (the caller's need, under the same condition). Each
   *  key is bare. */
  private siteNeeds(site: { needs: () => string[] | undefined; params?: () => Param[] | undefined; args?: { args: Expr[]; env: Env } }): [string, [Sym, string] | undefined][] {
    const params = site.params?.() ?? [];
    return (site.needs() ?? []).flatMap((k): [string, [Sym, string] | undefined][] => {
      const [key, p] = needParts(k);
      if (p === undefined) return [[k, undefined]];
      const [root, ...path] = p.split(".");
      const i = params.findIndex(q => q.name === root && !q.rest);
      let g: Given | undefined;
      if (i >= 0 && site.args) {
        const { args, env } = site.args;
        if (args.slice(0, i + 1).some(a => a.k === "spread")) g = "maybe";   // after a spread, positions are unknown
        else if (args[i]) { const aliases = new Map<string, Given | undefined>(); g = path.length ? this.givenField(args[i], env, path, aliases) ?? "maybe" : this.given(args[i], env, aliases); }
      }
      if (g === "value") return [];
      if (g && g !== "maybe") return [[key, g]];
      return [[key, undefined]];
    });
  }
  private locals: Keeper[] = [];
  private localIds = new WeakMap<Keeper, number>();
  private localKey(k: Keeper): number {
    let id = this.localIds.get(k);
    if (id === undefined) { this.localIds.set(k, id = this.locals.length); this.locals.push(k); }
    return id;
  }
  private symIds = new WeakMap<Sym, number>(); private symCount = 0;
  /** MO-12e: a binding's identity, for a memo keyed by text. */
  private symKey(s: Sym): number { let n = this.symIds.get(s); if (n === undefined) this.symIds.set(s, n = this.symCount++); return n; }
  /** MO-12e: a callable alias keeps the possible absence of its result. */
  private nullableCallee(f: Expr, env: Env, seen = new Map<Sym, boolean>()): boolean {
    if (f.k === "peek") return this.nullableCallee(f.e, env, seen);
    if (f.k === "if") return this.nullableCallee(f.t, env, seen) || this.nullableCallee(f.f, env, seen);
    if (f.k === "bin" && ["??", "||", "&&"].includes(f.op)) return this.nullableCallee(f.l, env, seen) || this.nullableCallee(f.r, env, seen);
    if (f.k !== "id") return false;
    const s = env.lookup(f.name);
    if (!s) return false;
    if (s.retNothing || (s.retTy !== undefined && this.tyNullable(s.retTy, false))) return true;
    if (s.kind !== "eq" || !s.expr || !s.env) return false;
    if (seen.has(s)) return seen.get(s)!;
    seen.set(s, true);
    const nullable = this.nullableCallee(s.expr, s.env, seen);
    seen.set(s, nullable);
    return nullable;
  }
  /** MO-12e: what an argument gives a parameter. `aliases` memoizes equations by binding and field path. */
  private given(a: Expr, env: Env, aliases: Map<string, Given | undefined>): Given {
    // a field the checker can follow: of the calling fn's parameter, of a record literal, of typed props
    if (a.k === "member" || a.k === "index") {
      const field = methodCallee(a);
      if (!field || !field.p || field.p.includes(".")) return "maybe";
      const g = this.givenField(field.o, env, [field.p], aliases);
      if (g !== undefined) return g;
    }
    switch (a.k) {
      case "lit": return a.v === undefined || a.v === null ? "maybe" : "value";
      case "peek": return this.given(a.e, env, aliases);
      case "spread": return "maybe";
      case "member": case "index": case "call":
        if (a.opt) return "maybe";
        if (a.k !== "call" && this.given(a.o, env, aliases) === "maybe") return "maybe";
        // a props field may be left out by the component's caller
        if (a.k === "member" && a.o.k === "id" && env.lookup(a.o.name)?.kind === "props") return "maybe";
        // a declared fn whose result may be nothing (`maybeClient(): Client | undefined`)
        if (a.k === "call" && this.nullableCallee(a.f, env)) return "maybe";
        return "value";
      case "if": return this.given(a.t, env, aliases) === "value" && this.given(a.f, env, aliases) === "value" ? "value" : "maybe";
      case "bin": return a.op === "??" || a.op === "||" ? this.given(a.r, env, aliases) : a.op === "&&" ? "maybe" : "value";
      case "un": return a.op === "void" ? "maybe" : "value";
      case "id": {
        const s = env.lookup(a.name);
        if (s?.kind === "eq" && s.expr && s.env) {
          const memo = `${this.symKey(s)}#`;
          const cached = aliases.get(memo);
          if (cached) return cached;
          aliases.set(memo, "maybe");   // a cycle cannot prove a provider unnecessary
          const value = this.given(s.expr, s.env, aliases);
          aliases.set(memo, value);
          return value;
        }
        if (!s?.param) return s?.retTy !== undefined && this.tyNullable(s.retTy, false) ? "maybe" : "value";   // a declared value whose type may be nothing
        if (!s.paramOf || s.paramIx === undefined) return "maybe";   // a closure's parameter: whatever its caller passes
        const p = s.paramOf.params?.[s.paramIx];
        // a required parameter whose type admits nothing
        return !p ? "maybe" : p.optional ? [s.paramOf, p.name] : p.type !== undefined && this.tyNullable(p.type, false) ? "maybe" : "value";
      }
      default: return "value";
    }
  }
  /** MO-12e: what `a`'s field at `path` gives, where the checker can follow it: a record literal's field (the last one
   *  written; a spread after it may override it, a computed key may be it), the calling fn's parameter's field (forwarded),
   *  a props field the component's type requires and types as never nothing, an equation's right-hand side. `undefined`:
   *  the checker does not follow it (the caller decides). */
  private givenField(a: Expr, env: Env, path: string[], aliases: Map<string, Given | undefined>): Given | undefined {
    if (!path.length) return this.given(a, env, aliases);
    const [k, ...rest] = path;
    switch (a.k) {
      case "lit": return a.v === undefined || a.v === null ? "maybe" : undefined;
      case "peek": return this.givenField(a.e, env, path, aliases);
      case "member": case "index": {
        const field = methodCallee(a);
        if (!field || !field.p || field.p.includes(".")) return "maybe";
        return this.givenField(field.o, env, [field.p, ...path], aliases);
      }
      case "rec": {
        let g: Given = "maybe";   // a field left out is nothing
        for (const f of a.fields) {
          if ("spread" in f) g = this.givenField(f.spread, env, path, aliases) === "value" ? "value" : "maybe";
          else if (f.computed) g = "maybe";
          else if (f.key.replace(/^["']|["']$/g, "") === k) g = rest.length ? this.givenField(f.v, env, rest, aliases) ?? "maybe" : this.given(f.v, env, aliases);
        }
        return g;
      }
      case "bin":
        if (a.op === "&&") return "maybe";
        if (a.op !== "??" && a.op !== "||") return undefined;
        return this.givenField(a.l, env, path, aliases) === "value" && this.givenField(a.r, env, path, aliases) === "value" ? "value" : "maybe";
      case "if": {
        const t = this.givenField(a.t, env, path, aliases), f = this.givenField(a.f, env, path, aliases);
        return t === "value" && f === "value" ? "value" : t === undefined && f === undefined ? undefined : "maybe";
      }
      case "id": {
        const s = env.lookup(a.name);
        if (!s) return undefined;
        if (s.kind === "eq" && s.expr && s.env) {
          const memo = `${this.symKey(s)}#${path.join(".")}`;
          if (aliases.has(memo)) return aliases.get(memo);
          aliases.set(memo, "maybe");
          const value = this.givenField(s.expr, s.env, path, aliases);
          aliases.set(memo, value);
          return value;
        }
        if (s.kind === "props") return this.propsGiven(s, path);
        if (s.param) {
          const p = s.paramOf && s.paramIx !== undefined ? s.paramOf.params?.[s.paramIx] : undefined;
          return p && !p.rest ? [s.paramOf!, `${p.name}.${path.join(".")}`] : "maybe";
        }
        return undefined;
      }
      default: return undefined;
    }
  }
  /** MO-12e: a props field at `path` is given when the component's props type requires every step of it and types it as
   *  never nothing (not `undefined`, `null`, `void`, `any` or `unknown`): the caller of an optional or loosely typed prop
   *  may leave it out. */
  private propsGiven(props: Sym, path: string[]): Given {
    let t = this.compSyms.get(props.region)?.comp?.propsType;
    for (const k of path) {
      const tt = this.namedTy(t);
      const f = tt === undefined ? undefined : tyFieldOpt(tt, k);
      if (!f || f[0] || this.tyNullable(f[1], true)) return "maybe";
      t = f[1];
    }
    return "value";
  }
  /** MO-12e: a type that admits nothing: a member `undefined`, `null` or `void` (and, `loose`, `any` or `unknown`),
   *  through this module's named types. */
  private tyNullable(t: string, loose: boolean, depth = 0): boolean {
    if (depth > 8) return true;
    const r = this.namedTy(t) ?? t;
    return splitTop(tyClean(r), "|").some(m0 => {
      const m = tyClean(m0);
      return m === "undefined" || m === "null" || m === "void" || (loose && (m === "any" || m === "unknown"))
        || (m !== r && /^[A-Za-z_$][\w$]*$/.test(m) && this.typeAliases.has(m) && this.tyNullable(m, loose, depth + 1));
    });
  }
  /** The region whose provision of `key` a reader at `site` sees, within its component: a provision, or a component applied
   *  around it that provides `key` to its children (by its signature, MO-3). */
  private providerOf(site: Region, key: string): Region | undefined {
    for (let r: Region | null = site; r; r = r.parent) {
      if (r.provides.has(key)) return r;
      const child = r.kids?.comp;
      const gives = child?.sig?.props.children?.p;
      if (child && (child.provides.has(key) || (gives instanceof Set && gives.has(key)))) return child;
      if (r.isComponentRoot) return undefined;
    }
  }
  private resolveCalls() {
    for (const a of this.apps) for (const path of a.comp.sig?.calls ?? []) this.needed.push({ site: a.comp, path, line: a.line });
    this.followInputs();
  }
  private followInputs() {
    const { visited } = this.followed;
    while (this.followed.next < this.needed.length) {
      const { site, path: raw, line, given } = this.needed[this.followed.next++];
      // Recursive components can forward ever deeper subtrees. Widen to any action
      // below this input rather than growing an infinite list of requirements.
      const wide = raw.length > 32 || (this.calls.get(site)?.length ?? 0) >= 128;
      const path = wide ? [...raw.slice(0, raw[0] ? 1 : 2), "**"] : raw;
      const id = JSON.stringify([site.id, path]);
      let met = visited.get(given); if (!met) visited.set(given, met = new Set());
      if (met.has(id)) continue;
      met.add(id);
      const [key, ...pick] = path;
      if (key.includes("#") || key === V.ANY_WRITE) {
        this.calledSources.set(JSON.stringify(path), path);
        if (key.includes("#@")) continue;   // a component's own source: nothing outside it is given there
      }
      const check = (v: Expr, env: Env, p: string[], at: number, what: string) => {
        this.line = at;
        const effect = this.callEffect(v, env, p, given);
        if (effect) this.err(effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${what} is called in reactive scope but was given ${effect === "action" ? "an action" : "an io function"} — call it inside a handler instead`);
      };
      if (key) {
        const provider = this.providerOf(site, key);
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
      if (!given) {
        if (paths.some(p => p.length === path.length && p.every((k, i) => k === path[i]))) continue;
        paths.push(path);
      }
      this.calls.set(comp, paths);
      for (const a of this.apps) if (a.comp === comp) {
        if (key) this.needed.push({ site: a.site, path, line: a.line, given });
        else for (const arg of a.passed) if (arg.field === "*" || pick[0] === "*" || arg.field === pick[0]) {
          const p = arg.field === "*" ? pick : pick.slice(1), what = `<${a.tag}> props.${pick.join(".")}`;
          if (comp.draft !== undefined && this.opts.draftsAdvice !== undefined) {   // MO-8l: a draft component's function prop is undecided
            this.line = a.line;
            const effect = this.callEffect(arg.e, arg.env, p, given);
            if (effect) this.draftAdvice(NO_SITE, effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${what} is called in reactive scope but was given ${effect === "action" ? "an action" : "an io function"} — call it inside a handler instead`, comp.draft, DRAFT_PROP_Q);
          } else if (comp.draft !== undefined) {   // refused by default as the cautious reading refuses it, the draft named
            const was = this.draftNote; this.draftNote = [comp.draft, DRAFT_PROP_Q];
            try { check(arg.e, arg.env, p, a.line, what); } finally { this.draftNote = was; }
          } else check(arg.e, arg.env, p, a.line, what);
        }
      }
    }
  }
  // Record only calls made while evaluating this body. A nested closure
  // starts a new summary, even when its body mentions an outer parameter.
  /** C-3: even a scalar result reads its operands. A closure reads its body
   *  when called, and a field keeps its own reads. The crate's `reading`. */
  private reading(e: Expr, env: Env, v: V.Value, busy: Inference, arrows: Expr[]): V.Value {
    if (!this.tracksReads) return v;
    if (e.k === "member" || e.k === "index" || e.k === "call") v = V.readSelection(v);
    if (e.k === "peek") return V.snapshot(v, true);
    const deferred = e.k === "call" && !!v.answers?.length;
    const add = (x: Expr) => {
      const child = this.value(x, env, busy, arrows);
      v = e.k === "call" ? V.readFrom(v, child, deferred) : V.readOperand(v, child);
    };
    switch (e.k) {
      case "index": add(e.i); break;
      case "if": add(e.c); break;
      case "bin": case "un": case "tpl": case "call": case "await": case "pending": case "throw": subExprs(e).forEach(add); break;
    }
    return V.factorReads(v);
  }
  private summary(body: Expr, env: Env, busy: Inference, arrows: Expr[], decl?: Sym["fnDecl"]): V.Value {
    const go = (e: Expr) => this.value(e, env, busy, arrows);
    let result = go(body);
    const walk = (x: Expr, mode: V.Mode) => {
      if (x.k === "fn" || x.k === "serverfn") return;
      if (mode === "return" && (x.k === "await" || x.k === "catch" && x.e.k === "await")) result = V.join(result, { pending: true });
      if (x.k === "call") {
        const { runs } = this.invocation(x, env, mode, go, arrows.length).effects;
        if (runs) result = V.join(result, { runs });
        // IO-2 (2026-12-21): what a source holds calls a parameter given from elsewhere (`cb := () => x => f(x)`)
        if (busy.held && go(x.f).opaque) result = V.join(result, { runs: [[{ sources: [[V.UNKNOWN]] }, [], "sync"]] });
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
    return V.uniqueLists(result);
  }
  /** The names a record certainly has, so a spread of it overwrites them. The crate's `definite_keys`. */
  private definiteKeys(e: Expr, env: Env, depth = 0): string[] {
    if (depth > 16) return [];
    if (e.k === "rec") {
      const out: string[] = [];
      for (const f of e.fields) for (const k of "spread" in f ? this.definiteKeys(f.spread, env, depth + 1) : f.computed ? [] : [f.key]) if (!out.includes(k)) out.push(k);
      return out;
    }
    if (e.k === "id") { const s = env.lookup(e.name); return s && (s.kind === "eq" || s.kind === "value") && s.val ? this.definiteKeys(s.val.e, s.val.env, depth + 1) : []; }
    if (e.k === "if") { const b = this.definiteKeys(e.f, env, depth + 1); return this.definiteKeys(e.t, env, depth + 1).filter(k => b.includes(k)); }
    return [];
  }
  /** How many items a list certainly has. The crate's `exact_items`. */
  private exactItems(e: Expr, env: Env, depth = 0): number | undefined {
    if (depth > 16) return undefined;
    if (e.k === "arr") return e.items.some(x => x.k === "spread") ? undefined : e.items.length;
    if (e.k === "id") { const s = env.lookup(e.name); return s && (s.kind === "eq" || s.kind === "value") && s.val ? this.exactItems(s.val.e, s.val.env, depth + 1) : undefined; }
    if (e.k === "call") {
      const m = methodCallee(e.f);
      if (!m) return undefined;
      const n = this.exactItems(m.o, env, depth + 1);
      if (n === undefined) return undefined;
      switch (m.p) {
        case "map": case "toReversed": case "toSorted": case "with": return n;
        case "slice": { const r = V.sliceRange(n, e.args.map(intLiteral)); return r && r[1] - r[0]; }
        case "concat": { let acc = n; for (const a of e.args) { const k = this.exactItems(a, env, depth + 1); if (k === undefined) return undefined; acc += k; } return acc; }
      }
    }
    return undefined;
  }
  private arrayValue(items: Expr[], go: (e: Expr) => V.Value): V.Value {
    // A direct forward preserves the exact paths, even through another helper.
    // a copy all the same (W-1a, `[...roles]`); an iterator's items are the copy's (2026-12-15: `[...xs.values()]`)
    if (items.length === 1 && items[0].k === "spread") { const v = go(items[0].e), it = v.fields?.find(([k]) => k === V.ITEMS); return it ? V.join(V.copied(v), V.field("*", it[1])) : V.copied(v); }
    let spread = false;
    return items.reduce<V.Value>((v, x, i) => {
      if (x.k === "spread") spread = true;
      const child = x.k === "spread" ? V.select(go(x.e), "*") : go(x);
      // After a spread these are alternatives for one item.
      return spread ? V.joinAlternatives(v, V.field("*", child)) : V.join(v, V.field(String(i), child));
    }, {});
  }
  private invocation(e: Extract<Expr, { k: "call" }>, env: Env, mode: V.Mode, go = (x: Expr) => this.value(x, env), depth = 0): { answer: V.Value; effects: V.Value } {
    const r = this.invocationOf(e, env, mode, go, depth);
    // IO-2 (2026-12-21): a call that is a command, among what the body around it runs: calling that body is one too
    const command = r.effects.effect ?? (this.voidMethod(e.f, env) || e.f.k === "id" && e.f.name === "log" && !env.lookup("log") ? "io" : undefined);
    // (2026-12-21) and so is one that calls what a prop, a context or a source was given, which may be one
    const { inputs, sources } = r.effects;
    if (command || inputs?.length || sources?.length) r.effects = { ...r.effects, runs: V.concatRuns(r.effects.runs, [[{ ...(command && { effect: command }), ...(r.effects.undecided !== undefined && { undecided: r.effects.undecided }), ...(inputs?.length && { inputs }), ...(sources?.length && { sources }) }, [], "sync"]]) };
    // (2026-12-18, follow-ups 3) a type argument written at the call that is not data (\`holder<any>()\`): what its type
    // parameters type is not checked as their declared types say (\`Value.checked\`)
    // (2026-12-19) nor is it where TypeScript may infer one as `any`, from an argument that is or holds one
    const any = e.targs !== undefined ? !this.typeScope?.allData(e.targs) : V.someChecked(r.answer) && e.args.some(a => this.untyped(a, env, 0));
    return any ? { answer: V.unchecked(r.answer), effects: V.unchecked(r.effects) } : r;
  }
  private invocationOf(e: Extract<Expr, { k: "call" }>, env: Env, mode: V.Mode, go = (x: Expr) => this.value(x, env), depth = 0): { answer: V.Value; effects: V.Value } {
    const f = e.f;
    // (2026-12-15, soundness round) an array's built-in applied to another receiver, `xs.m.call(r, …)` or
    // `xs.m.apply(r, […])`: the method called on r, when xs is a list where it stands
    const adapted = this.adaptedMethod(f, e.args);
    if (adapted) {
      const xs = go(adapted.recv), actual = adapted.rest.map(go), ints = adapted.rest.map(intLiteral), len = this.exactItems(adapted.recv, env);
      const result = V.collectionResult(adapted.name, xs, actual, ints, len);
      if (result) return { answer: result, effects: {} };
      return V.collection(adapted.name, xs, actual[0] ?? {}, actual[1], len);
    }
    let callee = go(f), listed: ReturnType<typeof V.takeList>["run"];
    const binding = this.sourceBindings.get(e);
    if (binding) callee = V.bindSources(callee, ...binding);
    const method = f.k === "member" ? f.p : f.k === "index" ? litKey(f.i) : undefined;
    // a method of a list made where it stands (`[["x"]].concat(xs).join(…)`) is the built-in, not what the summary's `*`
    // holds under its name (an item that is a JS value, whose call is io)
    const own = methodCallee(f);
    if (own && (callee.effect || callee.result || callee.adapters) && listMethod(own.p) && madeList(own.o)) callee = {};
    // (2026-12-21) a method of a value declared as data is the built-in: such a value holds no function, so the call is not
    // deferred to what the receiver may hold (nested in fn after fn, those deferred calls grew without end). TypeScript does
    // not check a value of `any` it is given there: the place is kept ("list") and asked where a caller gives it a value; and
    // a function already known to be there is called, not the built-in.
    else if (own && collectionMethod(own.p) && (this.dataExpr(own.o, env, 0) || this.listExpr(own.o, env))) {
      ({ run: listed, rest: callee } = V.takeList(callee));
      // whoever gives a source its value, from another module, is asked there
      if (!callee.effect && !callee.result && !callee.adapters) callee = { ...(callee.inputs && { inputs: callee.inputs }), ...(callee.sources && { sources: callee.sources }) };
    }
    const prelude = f.k === "id" && !env.lookup(f.name) && ["map", "filter", "every"].includes(f.name);
    // (2026-12-21) a value of any type may be a list, whatever else its `map` may be
    const collection = method && (!callee.result && !callee.effect && !callee.adapters || V.repeats(callee)) && collectionMethod(method);
    const start = this.spreadStart(f, e.args, env);
    const packed = start !== undefined && start >= 0;
    const args = prelude || collection || callee.adapters || callee.args || callee.answers || callee.result
      ? (packed ? e.args.slice(0, start) : e.args).map(go) : [];
    const tail = packed ? this.arrayValue(e.args.slice(start), go) : undefined;
    const delayed = new Set<number>();
    if (callee.instantiates && f.k === "id") {
      const cbs = env.lookup(f.name)?.cbs;
      e.args.forEach((a,i) => { if (cbs?.[i]?.[0]) for (const j of go(a).transient ?? []) delayed.add(j); });
    }
    const call = V.invoke(callee, args, mode, key => this.nativeBodies.has(e)
      ? { args: [[0, { context: key }, []]] }
      : this.contextInput(env.region, key, depth), tail);
    if (delayed.size) call.answer = V.join(call.answer, { delayed: [...delayed] });
    const note = () => { if (listed) call.effects = { ...call.effects, runs: V.concatRuns(call.effects.runs, [listed]) }; return call; };
    if (prelude || (collection && (f.k === "member" || f.k === "index"))) {
      if (f.k !== "id") {
        const result = V.collectionResult(method!, go(f.o), args, e.args.map(intLiteral), this.exactItems(f.o, env));
        if (result) { call.answer = V.join(call.answer, result); return note(); }
      }
      const c = f.k === "id" ? V.collection(f.name, args[0] ?? {}, args[1] ?? {}) : V.collection(method!, go(f.o), args[0] ?? {}, args[1], this.exactItems(f.o, env));
      call.answer = V.join(call.answer, c.answer);
      call.effects = V.join(call.effects, c.effects);
    }
    return note();
  }
  /** `xs.m.call(r, …args)`, `xs.m.apply(r, […args])` where `xs` is a list where it stands and `m` a built-in the
   *  value summary models: r, the method's name, and the arguments as written. The crate's `adapted_method`. */
  private adaptedMethod(f: Expr, args: Expr[]): { recv: Expr; name: string; rest: Expr[] } | undefined {
    if (f.k !== "member") return undefined;
    const m = methodCallee(f.o);
    if (!m || !collectionMethod(m.p)) return undefined;
    const recv = args[0];
    if (!recv || recv.k === "spread") return undefined;
    const second = args[1];
    const rest = f.p === "call" ? args.slice(1) : f.p === "apply" && !second ? [] : f.p === "apply" && second.k === "arr" ? second.items : undefined;
    if (!rest || rest.some(x => x.k === "spread")) return undefined;
    return madeList(m.o) ? { recv, name: m.p, rest } : undefined;
  }
  /** Infer the value independently of how its caller selects or stores it. */
  private value(e: Expr, env: Env, busy?: Inference, arrows: Expr[] = []): V.Value {
    if (!busy) {                                                     // a top-level inference (the crate's \`value\`): shared while frozen
      const shared = arrows.length ? undefined : this.frozen?.values.get(e)?.get(env);
      if (shared) return shared;
      const v = this.value(e, env, new Inference(), arrows);
      if (!arrows.length) this.freeze(e, env, v);
      return v;
    }
    const hit = busy.cache.get(e);
    if (hit?.depth === arrows.length) return hit.value;
    // (2026-12-18) a part at the top level, outside every summary being made, is what a fresh inference of it gives: while
    // nothing can change, the inferences share it (a call nested n deep is inferred once, not once per level)
    const top = !busy.held && !busy.snapshot && !arrows.length && !busy.params && busy.size === 0 && !!this.frozen;
    if (top) { const shared = this.frozen!.values.get(e)?.get(env); if (shared) return shared; }
    if (!this.deeper(e)) return {};
    let value = this.reading(e, env, this.inferValue(e, env, busy, arrows), busy, arrows);
    if (!V.callsFit(value)) { this.cutCalls(e); value = {}; }
    this.inferDepth--;
    busy.cache.set(e, { depth: arrows.length, value });
    // no recursive reference cut anything this inference holds: what it holds is what a fresh one gives
    if (top && busy.cycles === 0) this.freeze(e, env, value);
    return value;
  }
  private closureText(e: Expr): { names: Set<string>; reads: [Expr, string][] } {
    const known = this.closureTexts.get(e); if (known) return known;
    const names = new Set<string>(); freeNames(e, new Set(), names);
    const reads: [Expr, string][] = [];
    const scan = (x: Expr) => {
      if (x.k === "member" || x.k === "index") { const p = fieldPath(x); if (p && p.path.length === 1 && p.path[0] === "currentTarget") reads.push([x, p.root]); }
      subExprs(x).forEach(scan);
    };
    scan(e);
    const t = { names, reads }; this.closureTexts.set(e, t); return t;
  }
  private freeze(e: Expr, env: Env, v: V.Value) {
    if (!this.frozen) return;
    let m = this.frozen.values.get(e); if (!m) this.frozen.values.set(e, m = new Map());
    m.set(env, v);
  }
  /** CP-9b: one inference (or a name's rows or failures) deeper, unless that is past \`INFER_LIMIT\`: then the first such
   *  expression is kept (the program is refused for it) and the caller reads nothing further. The caller takes the level
   *  back. The crate's \`deeper\`. */
  private deeper(e: Expr): boolean {
    if (this.tooDeep) return false;                                  // once refused, nothing further is read
    if (this.inferDepth >= INFER_LIMIT) { this.tooDeep = e; return false; }
    if (!this.inferDepth) this.mutationGraph = undefined;
    this.inferDepth++;
    if (this.probing) this.probing.peak = Math.max(this.probing.peak, this.inferDepth);
    return true;
  }
  // ---------------------------------------------------------------- what a source holds (the crate's check/held.rs)
  // C-3, O-4b (2026-12-18, follow-ups 2): what a source may hold, as far as calling it goes — its first value and every value
  // written to it, each at the path written, a function written being an updater (W-6) — and what an effect's \`$n\` holds
  // (its input's). A source was read as holding nothing a call could run: \`f := { k: bump }\` then \`$1.k()\` in an effect that
  // reads what \`bump\` writes was accepted, and so was \`$1(() => n)\` with a keeper there.
  private heldReady = false;
  private dataSources = new Set<Sym>();   // a source of this module declared as data (\`dataType\`): it holds no function
  /** (2026-12-21) of those, one that an exported callable stores its record or list in: another module may give it a value
   *  wider than the type, or an `any` (`keepStore`). The crate's `outside`. */
  private outsideSources = new Set<Sym>();
  /** (2026-12-21) the expressions found to hold no function (`mayHold`), each as a value or as what an updater answers, and
   *  past a declared type or not; and the arguments found to hold one */
  private holdsNone = [new Set<Expr>(), new Set<Expr>(), new Set<Expr>(), new Set<Expr>()];
  private holding = new Set<Expr>();
  /** a named callable of this module: the arguments of each call written here, and whether anything else may call it */
  /** (2026-12-19) the calls of imported actions that keep an argument and write a source (`givenValue`) */
  private heldGiven: { callee: Sym; args: Expr[]; env: Env }[] = [];
  private heldCalls = new Map<Sym, { sites: { args: Expr[]; env: Env }[]; elsewhere: boolean }>();
  /** a closure bound to a name (\`let set = h => …\`, an equation): that name */
  private closureNames = new Map<Expr, Sym>();
  private exportedSyms = new Set<Sym>();   // R-f-6: another module may call these
  private heldCallable(s: Sym): boolean {
    return s.fromModule === undefined && s.imported === undefined && (s.kind === "action" || s.kind === "fn" || (s.kind === "eq" || s.kind === "value") && s.val?.e.k === "fn");
  }
  /** Once the walk has bound every name: each named callable's calls, and the closures bound to names. */
  /** The names this module's declared types may use (\`TypeScope\`): set as the walk starts. */
  private typeScope?: TypeScope;
  /** Whether a declared type is data, so that a value of it holds no function (\`TypeScope.data\`): the module's own types,
   *  its imports (through their signatures, re-exports and declarations) and its type parameters are read. None written, or
   *  a name it cannot read, is not data — for what skips reading a value and for what a parameter given from elsewhere may
   *  be alike (2026-12-18, follow-ups 3). The crate's \`data_type\`. */
  private dataType(t: string | undefined): boolean {
    return !!this.typeScope?.data(t);
  }
  /** (2026-12-18, follow-ups 3) a bare type parameter of this module (\`TypeScope.typeParam\`) */
  private typeParam(t: string | undefined): boolean { return !!this.typeScope?.typeParam(t); }
  private collectHeld(p: Program, root: Env) {
    const named = new Map<Sym, [number, number]>();
    const entry = (s: Sym) => { let c = this.heldCalls.get(s); if (!c) this.heldCalls.set(s, c = { sites: [], elsewhere: false }); return c; };
    for (const [e, { env }] of this.nodes) {
      if (e.k === "id") {
        const s = env.lookup(e.name);
        if (s && this.heldCallable(s)) { const c = named.get(s) ?? [0, 0]; c[0]++; named.set(s, c); }
      } else if (e.k === "call" && e.f.k === "id") {
        const s = this.ownEnv(e.f, env).lookup(e.f.name);
        if (s && this.heldCallable(s)) { const c = named.get(s) ?? [0, 0]; c[1]++; named.set(s, c); entry(s).sites.push({ args: e.args, env }); }
        if (s?.sigKeeps?.length && s.sigWrites?.length) this.heldGiven.push({ callee: s, args: e.args, env });
      }
    }
    for (const [s, [all, called]] of named) entry(s).elsewhere ||= all > called;
    for (const d of p.decls) {
      if (!("exported" in d && d.exported) || !("name" in d) || typeof d.name !== "string") continue;
      const s = root.vars.get(d.name);
      if (s) { entry(s).elsewhere = true; this.exportedSyms.add(s); }
    }
    for (const [f, s] of this.fnOwner) if (this.heldCallable(s) && s.val?.e === f) this.closureNames.set(f, s);
    // the types written at `let`s and equations, read by `untyped` below (2026-12-21: before the sources, not after)
    this.annotated.clear();
    const go = (x: unknown): void => {
      if (!x || typeof x !== "object") return;
      if (Array.isArray(x)) { x.forEach(go); return; }
      const n = x as { k?: string; e?: Expr; type?: string };
      if ((n.k === "let" || n.k === "eq") && n.e && n.type !== undefined) this.annotated.set(n.e, n.type);
      Object.values(x).forEach(go);
    };
    go(p.decls);
    // a source declared as data holds no function: what it holds is not read (todos.rx read its four sources 3,191 times
    // through each other's writes and their callers, 0.28 s where it was 0.01 s)
    // — unless a value written to it is a function where it stands (2026-12-18, follow-ups 3: \`d := () => bump\` against
    // \`source d: string\`, which TypeScript refuses, was not followed: it is read as written)
    // (2026-12-21) every source of this module so declared, a component's too: a component's \`source draft: Draft\`, written by
    // an action given \`f: (d: Draft) => Draft\` (an updater, W-6), was read as holding \`f\`, and \`draft.lines.filter(…)\` was
    // refused (REGION_ESCAPE) once that action was passed as a prop
    const data: Sym[] = [], outside: Sym[] = [];
    for (const [s, t] of this.declared) {
      if (s.kind !== "source" || s.fromModule !== undefined || s.imported !== undefined || !this.dataType(t)) continue;
      const open = { outside: false };
      if ((this.heldParts(s) ?? []).some(part => this.mayHold(part.e, part.env, !part.init, false, open))) continue;
      data.push(s);
      if (open.outside) outside.push(s);
    }
    // (each is read as if no other were declared so)
    for (const s of data) this.dataSources.add(s);
    for (const s of outside) this.outsideSources.add(s);
    this.heldReady = true;
  }
  private annotated = new Map<Expr, string>();   // the type written at a `let` or an equation, by its value
  /** Whether a value may hold a function, followed to where it is written (2026-12-21): a closure or a named callable, or one
   *  in a field or an item; through names, choices, what a fn or a list method answers, the source it is read from and what
   *  each call in this module gives a parameter. For a function written whole (`updater`, W-6), what it answers. A type
   *  declared on the way ends the walk only where a value of it can hide nothing (`scalarRead`): TypeScript does not look at
   *  the extra fields of a value that is not written in place, so `source rows: Row[]` may hold a wider row with a closure,
   *  with no `any` in the program. `checked`: the value has passed a place of a declared type; one whose own type is not known
   *  is then taken as what that type says, unless a function is found in it. `open`: whether a parameter on the way may be
   *  given its value by another module. The crate's `may_hold`. */
  private mayHold(e: Expr, env: Env, updater: boolean, checked: boolean, open: { outside: boolean }): boolean {
    // Each expression is read once, for all the sources: the work is bounded by what is written, however long
    const stack: HeldLook[] = [{ e, env, updater, checked }], met = this.holdsNone.map(() => new Set<Expr>()), here = { outside: false };
    while (stack.length) {
      const at = stack.pop()!, x = at.e, key = Number(at.updater) + 2 * Number(at.checked);
      if (this.holdsNone[key].has(x) || met[key].has(x)) continue;
      met[key].add(x);
      const untyped = x.k !== "fn" && this.untyped(x, at.env, 0);
      // (2026-12-21) a value TypeScript may take as `any` (an `any` parameter, a prop, an untyped call) may be a function
      // whatever the source is declared as: `action set(h: any) { f := () => h }` against `source f: number` stored `bump`,
      // and an effect calling `f()` was accepted
      if (untyped && !at.checked) return true;
      if (this.scalarRead(x, at.env)) continue;
      const from = this.looksInto(at, here);
      if (from) stack.push(...from);
      else if (!untyped || x.k === "id") return true;
    }
    // what an outside parameter gives is asked again for each source
    if (here.outside) open.outside = true;
    else met.forEach((xs, i) => { for (const x of xs) this.holdsNone[i].add(x); });
    return false;
  }
  /** What the value read there is made of (`mayHold`); undefined where it is a function, or cannot be followed. The crate's
   *  `looks_into`. */
  private looksInto(at: HeldLook, open: { outside: boolean }): HeldLook[] | undefined {
    const { e: x, env, updater, checked } = at;
    const item = (a: Expr) => a.k === "spread" ? a.e : a;
    const value = (e: Expr): HeldLook => ({ e, env, updater: false, checked }), arm = (e: Expr): HeldLook => ({ e, env, updater, checked });
    switch (x.k) {
      case "fn": return updater ? this.answersOf(x, env).map(([e, env]) => ({ e, env, updater: false, checked })) : undefined;
      case "spread": case "await": case "peek": case "latest": case "omit": return [value(x.e)];
      case "member": case "index": return [value(x.o)];
      case "if": return [arm(x.t), arm(x.f)];
      case "catch": return [value(x.e), value(x.alt)];
      case "bin": return x.op === "??" || x.op === "||" || x.op === "&&" ? [arm(x.l), arm(x.r)] : [];
      case "arr": return x.items.map(i => value(item(i)));
      case "rec": return x.fields.map(f => value("spread" in f ? f.spread : f.v));
      case "id": { const s = env.lookup(x.name); return s ? this.heldBy(s, at, open) : []; }
      case "call": {
        const answers = (e: Expr): HeldLook => ({ e, env, updater: true, checked });
        const m = methodCallee(x.f), [first, second] = x.args;
        // what a JavaScript object's own function answers is what its declaration says (`table().filter("x")`)
        if (!this.untyped(x, env, 0) && this.declaredJs(x.f, env, 0)) return [];
        if (m) {
          // of a value that holds no function, a method is a built-in: it answers nothing but what it is given
          if (!collectionMethod(m.p)) return [value(m.o), ...x.args.map(a => ({ ...value(item(a)), updater: a.k === "fn" }))];
          const out = this.listExpr(m.o, env) ? [] : [value(m.o)];
          if (holdsItems(m.p)) out.push(value(m.o));
          if (["map", "flatMap", "reduce", "reduceRight"].includes(m.p) && first) out.push(answers(first));
          if (["reduce", "reduceRight"].includes(m.p) && second) out.push(value(second));
          if (["concat", "with", "toSpliced", "splice", "fill"].includes(m.p)) out.push(...x.args.map(a => value(item(a))));
          return out;
        }
        if (x.f.k !== "id") return undefined;
        const s = env.lookup(x.f.name);
        // a prelude function: a list's items, or a scalar
        if (!s) return x.f.name === "map" ? [...(first ? [value(first)] : []), ...(second ? [answers(second)] : [])] : x.f.name === "filter" && first ? [value(first)] : [];
        const known = checked || !this.answersUntyped(s, 0), tails = this.answersOfNamed(s);
        if (tails.length) return tails.map(([e, env]) => ({ e, env, updater: false, checked: known }));
        if (s.val?.e.k === "fn") return [{ e: s.val.e, env: s.val.env, updater: true, checked: known }];
        if (s.actDecl) return [];
        if (s.kind !== "fn" && s.kind !== "action" && s.kind !== "import" && s.kind !== "server") return undefined;
        // an import: what its signature says it answers, as far as calling goes, and what it hands back
        const gives = V.callables(s.value ?? {});
        return gives === 2 ? undefined : gives === 0 && !this.generic(s) ? [] : x.args.map(a => ({ ...value(item(a)), checked: known }));
      }
      default: return [];
    }
  }
  /** Whether `e` is a part of what a declared JavaScript file gives, or of what calling it answers. The crate's
   *  `declared_js`. */
  private declaredJs(e: Expr, env: Env, depth: number): boolean {
    if (e.k === "member" || e.k === "index") return this.declaredJs(e.o, env, depth);
    if (e.k === "call") return this.declaredJs(e.f, env, depth);
    const s = e.k === "id" ? env.lookup(e.name) : undefined;
    if (!s) return false;
    if (s.kind === "import") return !!this.typeScope?.imported(s.name);
    const of = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
    return depth < 16 && (s.kind === "eq" || s.kind === "value") && !s.ofFn && !!of && this.declaredJs(of.e, of.env, depth + 1);
  }
  /** What the name `s` stands for (`mayHold`); undefined where that is a function. The crate's `held_by`. */
  private heldBy(s: Sym, { updater, checked }: HeldLook, open: { outside: boolean }): HeldLook[] | undefined {
    const value = ({ e, env }: { e: Expr; env: Env }): HeldLook => ({ e, env, updater: false, checked });
    const o = this.callableOf(s);
    if (o) {
      const i = this.paramIndex(o, s);
      if (i === undefined) return [];
      const { sites, elsewhere } = this.heldCalls.get(o) ?? { sites: [], elsewhere: false };
      if (elsewhere) open.outside = true;
      const t = this.paramTypes(o)[i], known = checked || t !== undefined && !!this.typeScope?.typed(t);
      return sites.flatMap(({ args, env }): HeldLook[] => {
        // after a spread, positions are unknown
        const spread = args.findIndex(a => a.k === "spread"), a = args[spread >= 0 ? Math.min(spread, i) : i];
        return !a ? [] : [a.k === "spread" ? { e: a.e, env, updater: false, checked: known } : { e: a, env, updater, checked: known }];
      });
    }
    if (s.ofFn) {
      // what an updater is given is what its source holds
      if (this.updated.has(s.ofFn)) return [];
      const red = this.fnReduced.get(s.ofFn);
      if (red) return [red.e, ...(red.init ? [red.init] : [])].map(e => value({ e, env: red.env }));
      return (s.itemOf ? [s.itemOf] : s.srcs ?? []).map(value);
    }
    const of = s.iterOf ?? s.rowOf ?? this.effectInput(s);
    if (of) return [value(of)];
    switch (s.kind) {
      // a named fn written whole is applied (W-6): what it answers
      case "fn": return updater && s.fnTail && s.fnEnv ? [value({ e: s.fnTail, env: s.fnEnv })] : undefined;
      case "action": case "server": return undefined;
      case "import": return (s.io || s.callIo || s.params) && !s.noncallable ? undefined : [];
      case "source": return (this.heldParts(s) ?? []).map(p => ({ e: p.e, env: p.env, updater: !p.init, checked }));
      case "eq": case "value": {
        const v = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
        if (!v) return [];
        const t = this.annotated.get(v.e);
        return [{ ...v, updater, checked: checked || t !== undefined && !!this.typeScope?.typed(t) }];
      }
      default: return [];
    }
  }
  /** Whether what a call gives a parameter of a declared type may hold a function all the same. */
  private argumentHolds(a: Expr, env: Env): boolean {
    if (this.holding.has(a)) return true;
    const out = this.untyped(a, env, 0) || this.mayHold(a, env, false, true, { outside: false });
    if (out) this.holding.add(a);
    return out;
  }
  /** \`$n\`: its input, when the name is one */
  private effectInput(s: Sym): { e: Expr; env: Env } | undefined {
    return s.kind === "value" && s.srcs?.length === 1 && /^\$\d+$/.test(s.name) && !s.iterOf ? s.srcs[0] : undefined;
  }
  /** A source of this module: what it may hold, part by part (its first value, each value written, at the path written). */
  private heldParts(s: Sym): HeldPart[] | undefined {
    if (s.kind !== "source" || s.fromModule !== undefined || s.imported !== undefined) return undefined;
    const out: HeldPart[] = [];
    if (s.question && s.expr && s.env) out.push({ e: s.expr, env: s.env, path: [], init: true });
    for (const w of s.writes ?? []) out.push({ e: w.e, env: w.env, path: (w.path ?? []).map(k => k ?? "*"), init: !!w.init && !w.path?.length });
    return out;
  }
  // After the frame fixpoint, consecutive deferred jobs (including
  // factory reads in different scopes) see the same source writes.
  private laterHeld?: Map<Sym, { value: V.Value; depth: number }>;
  private heldValue(s: Sym, busy: Inference): V.Value {
    if (!this.heldReady || this.dataSources.has(s) || this.tooDeep) return {};
    // A mutation probe may be deferring a row used by this source.
    // Evaluate it only in the ordinary traversal, including its limits.
    if (this.probing) { this.probing.invalid = true; return {}; }
    const later = this.laterHeld?.get(s);
    if (later && this.inferDepth <= later.depth) return later.value;
    const shared = this.frozen?.held.get(s);
    if (shared) return shared;
    const graph = busy.heldMemo ??= new HeldGraph();
    const parent = graph.current;
    const hit = graph.nodes.get(s);
    if (hit) {
      if (hit.active && parent) {
        parent.low = Math.min(parent.low, hit.index);
        hit.cyclic = true;
        hit.users.add(parent);
        busy.cycles++;
      }
      return hit.value;
    }
    const parts = this.heldParts(s);
    if (!parts?.length) return {};
    const index = graph.nodes.size;
    const node: HeldNode = { s, parts, index, low: index, active: true, cyclic: false, users: new Set(), value: {} };
    graph.nodes.set(s, node);
    graph.stack.push(node);
    const transfer = (n: HeldNode) => {
      graph.current = n;
      const inner = new Inference();
      inner.heldMemo = graph;
      return this.heldUncached(n, inner);
    };
    // Read an unfinished source as bottom during discovery. A write
    // can see a value from an earlier instant, so its lexical inference
    // starts fresh even if the containing action is already open.
    const seed = transfer(node);
    node.seed = seed;
    graph.current = parent;
    if (node.low < index && parent) {
      parent.low = Math.min(parent.low, node.low);
      node.users.add(parent);
      busy.cycles++;
      return {};
    }
    const group = graph.stack.splice(graph.stack.lastIndexOf(node));
    if (!node.cyclic) node.value = seed;
    else {
      // All users read the same previous generation. Only changed
      // facts (including widened wildcards) trigger another transfer.
      let work = new Set(group);
      for (let i = 0; work.size && !this.tooDeep; i++) {
        // One wrapping edge can require a full lap per level, plus
        // propagation of the widened frontier (held.rs).
        if (i >= INFER_LIMIT + 2 * (V.DEEPEST + 2) * group.length) {
          this.tooDeep = node.parts[0].e;
          this.tooManyHeld = true;
          break;
        }
        const changed = new Map<HeldNode, V.Value>();
        for (const n of work) {
          const v = i === 0 ? n.seed! : transfer(n);
          if (this.tooDeep) break;
          if (sameValue(n.value, v)) continue;
          const next = V.widenHeld(n.value, v);
          if (!V.callsFit(next)) { this.cutCalls(n.parts[0].e); break; }
          if (!fitsHeld(next)) { this.tooDeep = n.parts[0].e; this.tooManyHeld = true; break; }
          if (!sameValue(n.value, next)) changed.set(n, next);
        }
        work = new Set();
        for (const [n, v] of changed) {
          n.value = v;
          for (const u of n.users) work.add(u);
        }
      }
      graph.current = parent;
    }
    for (const n of group) {
      n.active = false;
      delete n.seed;
      if (this.tooDeep) continue;
      if (node.cyclic && this.laterHeld) this.laterHeld.set(n.s, { value: n.value, depth: this.inferDepth });
      else this.frozen?.held.set(n.s, n.value);
    }
    return node.value;
  }
  private heldUncached(node: HeldNode, busy: Inference): V.Value {
    const { parts } = node;
    let plain: V.Value = {};
    const applied: [V.Value, string[]][] = [];
    for (const part of parts) {
      const v = this.partValue(part, busy);
      // A dynamic write can introduce a key, even before its first
      // concrete occurrence. Keep it at a wildcard of its own.
      if (part.init) { plain = V.join(plain, V.at(part.path, v)); continue; }
      const only = this.updaterSyntax(part.e, part.env);
      if (!only) plain = V.joinAlternatives(plain, V.at(part.path, v));
      if (only || v.result) applied.push([v, part.path]);
    }
    let held = V.callablePart(plain), settled = !applied.length;
    for (let round = 0; round < 8 && !settled; round++) {
      const before = held;
      for (const [f, path] of applied) {
        const prev = V.selectPath(held, path);
        held = V.join(held, V.at(path, V.callablePart(V.invoke(f, [prev], "return").answer)));
        if ((node.cyclic || node.low < node.index) && !fitsHeld(held)) {
          if (!this.tooDeep) { this.tooDeep = parts[0].e; this.tooManyHeld = true; }
          return {};
        }
      }
      held = V.callablePart(V.bounded(held));
      settled = sameValue(held, before);
    }
    if (!settled) held = V.absorbOpaque(held, true, false);
    return V.callablePart(held);
  }
  /** (2026-12-19) What this module gives an imported source through a value TypeScript does not check: an action that keeps its
   *  argument and writes the source, given a function typed `any` at a parameter declared as data, stores it there. The
   *  source's signature does not say so: it takes the declaration at its word. The crate's `given_value`. */
  private givenValue(s: Sym, busy: Inference): V.Value {
    let flat: V.Value = {}, placed: V.Value = {};
    for (const { callee: c, args, env } of s.exportKey ? this.heldGiven : []) {
      if (!c.sigWrites!.some(k => k === s.exportKey || k === V.ANY_WRITE)) continue;
      // (2026-12-21) where its signature says where it is stored, there and nowhere else: a record's handler is not its view
      // function
      const stores = (c.sigStores ?? []).filter(([, to]) => to[0] === s.exportKey);
      if (stores.length) {
        for (const [at, to] of stores) for (const [i, a] of args.entries()) if (V.atTakes(at, i) && this.untyped(a, env, 0)) {
          let v = V.selectPath(this.value(a, env, busy, []), V.splitAll(V.atPicks(at)[2])[0]);
          const [path, tail] = storeEnd(to, 1);
          v = tail === undefined ? V.callablePart(v) : everywhere(V.join(V.callablePart(V.held(v)), V.callablePart(v)));
          if (!v.opaque) placed = V.join(placed, V.at(path.slice(1), v));
        }
        continue;
      }
      for (const [i, a] of args.entries()) if (c.sigKeeps!.some(at => V.atTakes(at, i)) && this.untyped(a, env, 0)) {
        const v = this.value(a, env, busy, []);
        for (const x of [V.held(v), v]) if (!x.opaque) flat = V.join(flat, V.callablePart(x));
      }
    }
    return V.join(everywhere(flat), placed);
  }
  /** IO-2 (2026-12-21): what an instance's source holds of what its factory is given (`fn holder(f) { source g := f; … }`), as
   *  a function of the factory's parameters: each value written there that names no other callable's. The crate's
   *  `seeded_value`. */
  private seededValue(s: Sym, busy: Inference, arrows: Expr[]): V.Value {
    let out: V.Value = {};
    const factory = this.fnRegions.get(s.region);
    if (!factory || busy.held || !factory.instantiating || this.dataSources.has(s)) return out;
    for (const part of this.heldParts(s) ?? []) {
      const owners = new Set<Sym>();
      this.paramOwners(part.e, part.env, new Set(), owners);
      if (owners.size !== 1 || !owners.has(factory)) continue;
      const v = this.value(part.e, part.env, busy, arrows);
      if (!part.init && v.result) out = V.join(out, V.at(part.path, V.callablePart(V.invoke(v, [], "return").answer)));
      if (part.init || !this.updaterSyntax(part.e, part.env)) out = V.join(out, V.at(part.path, V.callablePart(v)));
    }
    return out;
  }
  /** One part's value: its expression's, as a function of the parameters of the callable it is written in (when it names
   *  those of one only: several are each numbered from their own first), given what each call of it in this module passes
   *  there; a parameter of one that may be called from elsewhere (exported, or handed on as a value), declared as possibly a
   *  function, is opaque. Any other parameter is what it may be given (\`heldParam\`). */
  private partValue(part: { e: Expr; env: Env }, busy: Inference): V.Value {
    const owners = new Set<Sym>();
    this.paramOwners(part.e, part.env, new Set(), owners);
    const owner = owners.size === 1 ? [...owners][0] : undefined;
    const own = new Inference(busy);
    own.held = true; own.params = owner; own.heldMemo = busy.heldMemo;
    const raw = this.value(part.e, part.env, own, []);
    busy.cycles += own.cycles;
    if (!owner) return opaqueArgs(raw, 0);
    const types = this.paramTypes(owner);
    const { sites, elsewhere } = this.heldCalls.get(owner) ?? { sites: [], elsewhere: false };
    const actual: V.Value[] = types.map(() => ({}));
    const given = new Inference(busy);
    given.held = true; given.heldMemo = busy.heldMemo;
    for (const { args, env } of sites) {
      for (const [i, a] of args.entries()) {
        if (a.k === "spread") { for (let j = i; j < actual.length; j++) actual[j] = V.absorbOpaque(actual[j], true, false); break; }
        // a parameter declared as data gives no function where TypeScript checks what is passed there (`dataType`, as below):
        // such arguments are not read (todos.rx's `add(f.id, f.title)` read every source through `live`). It does not check
        // one of `any` (2026-12-19: `let c: any = bump; install(c)`), nor at the extra fields of a value wider than a record or a list
        const t = types[i];
        if (i < actual.length && (t !== undefined && this.scalar(t) ? this.untyped(a, env, 0) : !this.dataType(t) || this.argumentHolds(a, env))) actual[i] = V.join(actual[i], this.value(a, env, given, []));
      }
    }
    busy.cycles += given.cycles;
    // (follow-ups 3) one typed by a bare type parameter is checked by TypeScript where it is given on (\`checked\`)
    if (elsewhere) types.forEach((t, i) => { if (!this.dataType(t)) actual[i] = V.absorbOpaque(actual[i], true, this.typeParam(t)); });
    return opaqueArgs(V.invoke({ result: raw }, actual, "return").answer, 0);
  }
  /** (2026-12-21) whether \`e\` is, by the types declared on the way to it, data: a value that holds no function (\`dataType\`),
   *  so that a method called on it is the built-in and never something it holds. A parameter or an arrow's parameter declared
   *  as data; an equation of such a value; a field or an item of one; the item a list method's callback is given from a data
   *  list; what a list method that answers the list's own items gives (\`DATA_ITEMS\`); a call of a fn declared to answer data
   *  (an import's, as its module's signature says); a choice, \`??\`, \`||\` or \`&&\` of data; a list or a record written of
   *  data; a literal or an operator's answer; a source of this module declared as data, once what sources hold is known.
   *  Anything else is not. Bounded: past 32 steps, not data. The crate's \`data_expr\`. */
  private dataExpr(e: Expr, env: Env, depth: number): boolean {
    if (depth > 32) return false;
    const go = (x: Expr, xenv: Env) => this.dataExpr(x, xenv, depth + 1);
    switch (e.k) {
      case "lit": case "tpl": case "un": return true;
      case "bin": return !["??", "||", "&&"].includes(e.op) || go(e.l, env) && go(e.r, env);
      case "if": return go(e.t, env) && go(e.f, env);
      case "member": case "index": return go(e.o, env);
      case "arr": return e.items.every(x => x.k === "spread" ? go(x.e, env) : go(x, env));
      case "rec": return e.fields.every(f => "spread" in f ? go(f.spread, env) : f.computed === undefined && go(f.v, env));
      case "call": {
        const m = methodCallee(e.f);
        if (m) return DATA_ITEMS.has(m.p) && go(m.o, env) && (m.p !== "concat" && m.p !== "with" || e.args.every(a => a.k === "spread" ? go(a.e, env) : go(a, env)));
        if (e.f.k !== "id") return false;
        const s = env.lookup(e.f.name);
        return s?.kind === "fn" && this.declaredData(s);
      }
      case "id": {
        const s = env.lookup(e.name);
        if (!s) return false;
        if (s.paramOf) { const i = this.paramIndex(s.paramOf, s), t = i === undefined ? undefined : this.paramTypes(s.paramOf)[i]; return t !== undefined && this.dataType(t); }
        if (s.ofFn) {
          const f = s.ofFn;
          if (f.k !== "fn") return false;
          const t = s.paramIx === undefined ? undefined : f.ptypes?.[s.paramIx];
          if (t !== undefined) return this.dataType(t);
          const owner = this.closureNames.get(f);
          if (owner) { const ot = s.paramIx === undefined ? undefined : this.paramTypes(owner)[s.paramIx]; return ot !== undefined && this.dataType(ot); }
          // a reduction's callback, of a data list: its item, and its accumulator when the first value is data (none
          // given: the first item). TypeScript fixes the accumulator's type from that value and checks each answer against it.
          const red = this.fnReduced.get(f);
          if (red) return s.paramIx === 0 ? go(red.e, red.env) && (red.init === undefined || go(red.init, red.env)) : s.paramIx === 1 && go(red.e, red.env);
          return s.paramIx === 0 && !!s.itemOf && go(s.itemOf.e, s.itemOf.env);
        }
        // a source of this module declared as data, no function written to it (\`dataSources\`)
        if (s.kind === "source") return this.heldReady && this.dataSources.has(s);
        if (s.kind === "eq" && !s.param && s.fromModule === undefined && s.imported === undefined) {
          const x = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
          if (x) return go(x.e, x.env);
        }
        return false;
      }
      default: return false;
    }
  }
  /** (2026-12-21) whether `e` is, by the types declared on the way to it, a list or a primitive, whatever a list holds
   *  (`rows: Op[]`, an `Op` with a function field; `rows: T[]`, `T extends Row`): a list method called on it is the built-in,
   *  as `dataExpr` says of data. What the list holds is still read. The crate's `list_expr`. */
  private listExpr(e: Expr, env: Env): boolean { const t = this.typeOf(e, env, 0); return !!t && this.typeScope!.listed(t); }
  private typeOf(e: Expr, env: Env, depth: number): TypeAt | undefined {
    const ts = this.typeScope;
    if (depth > 32 || !ts) return undefined;
    const go = (x: Expr, xenv: Env) => this.typeOf(x, xenv, depth + 1);
    const part = (t: TypeAt | undefined, key: string) => t && ts.part(t, key);
    const both = (a: TypeAt | undefined, f: Expr) => { if (!a) return undefined; const b = go(f, env); return b && ts.alike(a, b) ? a : undefined; };
    switch (e.k) {
      case "arr": return ts.written("unknown[]");
      case "bin": return e.op !== "??" && e.op !== "||" ? undefined : e.r.k === "arr" && !e.r.items.length ? go(e.l, env) : both(go(e.l, env), e.r);
      case "if": return both(go(e.t, env), e.f);
      case "member": return part(go(e.o, env), e.p);
      case "index": { const k = litKey(e.i); return part(go(e.o, env), k === undefined || /^\+?\d+$/.test(k) ? "*" : k); }
      case "call": {
        const m = methodCallee(e.f);
        if (m) {
          const t = go(m.o, env);
          if (!t || !ts.listed(t)) return undefined;
          if (["filter", "slice", "toReversed", "toSorted", "reverse", "sort", "concat", "with", "toSpliced", "splice"].includes(m.p)) return t;
          if (["find", "findLast", "at", "pop", "shift"].includes(m.p)) return part(t, "*");
          return m.p === "map" || m.p === "flatMap" ? ts.written("unknown[]") : undefined;
        }
        const s = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
        return s?.kind === "fn" && s.fnDecl?.ret !== undefined ? ts.written(s.fnDecl.ret) : undefined;
      }
      case "id": {
        const s = env.lookup(e.name);
        if (!s) return undefined;
        const of = (t: string | undefined) => t === undefined ? undefined : ts.written(t);
        if (s.paramOf) { const i = this.paramIndex(s.paramOf, s); return of(i === undefined ? undefined : this.paramTypes(s.paramOf)[i]); }
        if (s.ofFn) {
          if (s.ofFn.k !== "fn") return undefined;
          const t = s.paramIx === undefined ? undefined : s.ofFn.ptypes?.[s.paramIx];
          if (t !== undefined) return of(t);
          const red = this.fnReduced.get(s.ofFn);
          if (red) return s.paramIx === 0 && red.init ? go(red.init, red.env) : s.paramIx === 0 || s.paramIx === 1 ? part(go(red.e, red.env), "*") : undefined;
          return s.paramIx === 0 && s.itemOf ? part(go(s.itemOf.e, s.itemOf.env), "*") : undefined;
        }
        const t = this.declared.get(s);
        if (t !== undefined) return of(t);
        if (s.kind === "eq" && !s.param && s.fromModule === undefined && s.imported === undefined) {
          const x = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
          if (x) return of(this.annotated.get(x.e)) ?? go(x.e, x.env);
        }
        return undefined;
      }
      default: return undefined;
    }
  }
  /** (2026-12-21) whether `e` is a call that answers data as TypeScript checks it: the fn is declared to, and neither what it
   *  answers nor anything it is given may be `any`, which TypeScript lets through. The crate's `answers_data`. */
  private answersData(e: Expr, env: Env): boolean {
    const s = e.k === "call" && e.f.k === "id" ? env.lookup(e.f.name) : undefined;
    return s?.kind === "fn" && this.answersScalar(s) && !(e as Extract<Expr, { k: "call" }>).args.some(a => this.untyped(a, env, 0));
  }
  /** Whether the fn `s` is declared to answer a string, a number or a boolean, and does (an import: to answer data, as its
   *  signature says). A record or a list declared as data may be of a wider type, with a closure in a field TypeScript does
   *  not look at (`fn narrow(t: Time): Time => t`, given `wide(t)`): what the fn answers is read. The crate's
   *  `answers_scalar`. */
  private answersScalar(s: Sym): boolean {
    return this.declaredData(s) && (s.fromModule !== undefined || s.imported !== undefined || s.fnDecl?.ret !== undefined && this.scalar(s.fnDecl.ret));
  }
  private scalar(t: string): boolean { return !!this.typeScope && this.typeScope.scalar(this.typeScope.written(t)); }
  /** Whether `e` is declared, on the way to it, as a string, a number or a boolean. */
  private scalarRead(e: Expr, env: Env): boolean { const t = this.typeOf(e, env, 0); return !!t && this.typeScope!.scalar(t); }
  /** Whether the parameter at `i` of a named callable is declared as a string, a number or a boolean. */
  private scalarParam(s: Sym, i: number): boolean { const t = this.paramTypes(s)[i]; return t !== undefined && this.scalar(t); }
  /** Whether the fn `s` is declared to answer data, a fixed type of its own, and what it answers is typed so. */
  private declaredData(s: Sym): boolean {
    if (s.fromModule !== undefined || s.imported !== undefined) return !!s.answersData;
    const d = s.fnDecl;
    return !!d && d.ret !== undefined && d.tparams === undefined && this.dataType(d.ret) && !!s.fnTail && !!s.fnEnv && !this.untyped(s.fnTail, s.fnEnv, 0);
  }
  /** What a parameter may be given, read as part of what a source holds: one of a closure bound to no name, what the call it
   *  is given to passes beside it, and what that holds (MO-10k, by mention); one of another named callable (not the one the
   *  part is written in), anything, as far as calling it goes, unless its declared type is data. */
  private heldParam(p: Sym, busy: Inference): V.Value {
    if (p.ofFn && !this.closureNames.has(p.ofFn)) {
      // (2026-12-18, follow-ups 3) a list method's callback's item, from a list written here (through \`let\`s and choices): each
      // item, as it is (\`r.k\` is each item's \`k\`, not every function the list holds)
      const items = p.itemOf && this.listItems(p.itemOf.e, p.itemOf.env);
      if (items) return items.reduce<V.Value>((out, [x, xenv]) => V.join(out, V.callablePart(this.value(x, xenv, busy, []))), {});
      let flat: V.Value = {};
      for (const x of p.srcs ?? []) {
        const v = this.value(x.e, x.env, busy, []);
        flat = V.join(flat, V.callablePart(V.held(v)));
        flat = V.join(flat, V.callablePart(v));
      }
      return everywhere(flat);
    }
    const owner = p.paramOf ?? (p.ofFn ? this.closureNames.get(p.ofFn) : undefined);
    const i = owner && this.paramIndex(owner, p);
    const ty = owner && i !== undefined ? this.paramTypes(owner)[i] : undefined;
    return this.dataType(ty) ? {} : { opaque: true, ...(this.typeParam(ty) && { checked: true }) };
  }
  /** The named callables (actions, fns, closures bound to a name) whose parameters \`e\` names, through the names of \`let\`s and
   *  equations it reads. */
  private paramOwners(e: Expr, env: Env, seen: Set<Sym>, out: Set<Sym>) {
    const names = new Set<string>(); freeNames(e, new Set(), names);
    for (const n of names) {
      const s = env.lookup(n.startsWith("pre:") ? n.slice(4) : n);
      if (!s || seen.has(s)) continue;
      seen.add(s);
      const o = s.paramOf ?? (s.ofFn ? this.closureNames.get(s.ofFn) : undefined);
      if (o) { out.add(o); continue; }
      if (s.kind === "eq" || s.kind === "value") {
        const x = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
        if (x) this.paramOwners(x.e, x.env, seen, out);
      }
    }
  }
  /** The declared type of each parameter of a named callable (undefined: not declared). */
  /** C-3, O-4b (2026-12-18, follow-ups 3): the positions of a named callable's parameters declared as data (not a rest
   *  parameter), as its value carries them (\`data\`); an import's, as its signature says. The crate's \`data_positions\`. */
  private dataPositions(s: Sym): number[] {
    // an imported one: its signature's `data` row (its parameters' types are its module's names, not this one's)
    if (s.sigData !== undefined) return s.sigData;
    if (s.fromModule !== undefined || s.imported !== undefined) return [];
    const rest = s.params?.findIndex(p => p.rest) ?? -1;
    return this.paramTypes(s).flatMap((t, i) => i !== rest && this.dataType(t) ? [i] : []);
  }
  private paramTypes(s: Sym): (string | undefined)[] {
    if (s.actDecl) { const d = s.actDecl; return d.params.map((_, i) => d.ptypes?.[i] ?? undefined); }
    if (s.params) return s.params.map(p => p.type);
    const f = s.val?.e;
    return f?.k === "fn" ? f.params.map((_, i) => f.ptypes?.[i]) : [];
  }
  /** An action and a statement closure can each call a parameter with an item, a field, a
   *  captured source or a fresh copy. Keep the argument for W-1a, as an expression body does. */
  private statementRuns(frame: Sym | Expr, busy: Inference, result: V.Value) {
    for (const site of this.frameSites.get(frame) ?? []) {
      const { f, args } = site.e;
      if (site.depth || !["id", "member", "index"].includes(f.k)) continue;
      const named = !("k" in frame), waited = this.awaitedCalls.has(site.e);
      const go = (x: Expr) => V.withoutReads(this.value(x, site.env, busy, site.arrows)), target = V.target(go(f));
      if ((named ? !args.length || f.k === "id" && site.env.lookup(f.name)?.kind !== "value" : waited) || !target.args?.some(([d]) => !d)) { this.passedOn(site.e, target, site.env, busy, site.arrows, result); continue; }
      const actual = args.map(go);
      if (named && actual.every(V.empty)) continue;
      V.appendRun(result, [target, V.pack(actual), waited ? "await" : "sync"]);
    }
  }
  /** IO-2 (2026-12-21): what a known callee does with this body's own parameters, given to it: calls one (`each(f, set)`), or
   *  stores one where that is known only from another argument. Whoever calls the body is asked again there. The crate's
   *  `passed_on`. */
  private passedOn(e: Extract<Expr, { k: "call" }>, target: V.Value, env: Env, busy: Inference, arrows: Expr[], result: V.Value) {
    if (!e.args.length || !target.adapters && !target.result?.runs?.length && !this.listsFunctions(e.f, e.args, env)) return;
    const { runs } = this.invocation(e, env, "sync", x => this.value(x, env, busy, arrows), arrows.length).effects;
    for (const [t, a, mode] of V.period(runs ?? [])) {
      if (mode === "opaque" || mode === "list" || !(t.args?.some(([d]) => !d) || t.stores?.length)) continue;
      V.addRun(result, [{ ...(t.args && { args: t.args }), ...(t.answers && { answers: t.answers }), ...(t.stores && { stores: t.stores }) }, a, "may"]);
    }
  }
  /** A list method given a function written there: its items are what the function is called with (`[put].forEach(…)`). */
  private listsFunctions(f: Expr, args: Expr[], env: Env): boolean {
    const m = methodCallee(f);
    return !!m && DRAFT_CALLBACKS.has(m.p) && !this.dataExpr(m.o, env, 0) && args.length > 0;
  }
  /** C-3, O-4b (2026-12-18, follow-ups 2): what an action of this module answers, as far as calling that goes: what each
   *  \`return\` gives (not one in a closure), as a function of its parameters, as a fn's summary is (\`args\` at depth 0). The
   *  crate's \`action_answer\`. */
  private actionAnswer(a: Sym, busy: Inference): V.Value | undefined {
    if (!this.heldReady || a.fromModule !== undefined || a.imported !== undefined || !a.actDecl) return undefined;
    const known = busy.answers.get(a); if (known) return known;
    if (busy.has(a)) { busy.cycles++; return undefined; }
    const shared = this.frozen?.summaries.get(a); if (shared) return shared;
    const returned = returnedExprs(a.actDecl.body);
    if (!returned.length && !this.frameSites.get(a)?.length) return undefined;
    const own = new Inference(busy);
    own.add(a); own.held = true; own.params = a; own.heldMemo = busy.heldMemo;
    let out: V.Value = {};
    for (const e of returned) {
      const at = this.nodes.get(e); if (!at) continue;
      out = V.join(out, V.callablePart(this.value(e, at.env, own, [])));
    }
    // A returned closure keeps its own reads, an immediate answer is a snapshot.
    out = V.snapshot(out, false);
    this.statementRuns(a, own, out);
    out = opaqueArgs({ result: out }, 0).result ?? {};
    busy.cycles += own.cycles;
    if (own.cycles === 0) {
      busy.answers.set(a, out);
      this.frozen?.summaries.set(a, out);
    }
    return out;
  }
  /** The index of \`p\` among the parameters of the named callable \`o\` (an action's, a fn's, a named closure's). */
  private paramIndex(o: Sym, p: Sym): number | undefined {
    const at = (i: number) => i < 0 ? undefined : i;
    if (o.actDecl) return p.paramOf === o ? at(o.actDecl.params.indexOf(p.name)) : undefined;
    if (o.params) return p.paramOf === o ? at(o.params.findIndex(q => q.name === p.name)) : undefined;
    const f = o.val?.e;
    return f?.k === "fn" && p.ofFn === f ? at(f.params.indexOf(p.name)) : undefined;
  }
  /** The items of a list written here (through `let`s and choices), each with its scope; none where any of it is anything else
   *  or an item is a spread (a list's representation is not known there). The crate's `list_items`. */
  private listItems(o: Expr, env0: Env): [Expr, Env][] | undefined {
    const out: [Expr, Env][] = [], seen = new Set<Sym>(), work: [Expr, Env][] = [[o, env0]];
    while (work.length) {
      const [e, env] = work.pop()!;
      if (e.k === "if") work.push([e.f, env], [e.t, env]);
      else if (e.k === "bin" && (e.op === "??" || e.op === "||" || e.op === "&&")) work.push([e.r, env], [e.l, env]);
      else if (e.k === "arr" && !e.items.some(x => x.k === "spread")) out.push(...e.items.map((x): [Expr, Env] => [x, env]));
      else if (e.k === "id") {
        const s = env.lookup(e.name);
        if (!s || s.kind !== "eq" && s.kind !== "value" || s.paramIx !== undefined || seen.has(s)) return undefined;
        seen.add(s);
        const next = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined); if (!next) return undefined;
        work.push([next.e, next.env]);
      } else return undefined;
    }
    return out;
  }
  /** The named callable a parameter is of. */
  private callableOf(s: Sym): Sym | undefined { return s.paramOf ?? (s.ofFn ? this.closureNames.get(s.ofFn) : undefined); }
  /** For a message: the declared type of what `e` reads (through the sources, parameters, `$n` and names it names) that is not
   *  known to be data. The crate's `unread_type`. */
  private unreadType(e: Expr, env0: Env): string | undefined {
    const seen = new Set<Sym>(), work: [Expr, Env][] = [[e, env0]];
    for (let i = 0; i < work.length && seen.size <= 256; i++) {
      const [x, env] = work[i], names = new Set<string>(); freeNames(x, new Set(), names);
      for (const n of names) {
        const s = env.lookup(n.startsWith("pre:") ? n.slice(4) : n); if (!s || seen.has(s)) continue;
        seen.add(s);
        const owner = this.callableOf(s), at = owner && this.paramIndex(owner, s), t = (at !== undefined ? this.paramTypes(owner!)[at] : undefined) ?? this.declared.get(s);
        if (t !== undefined && !this.dataType(t)) return t.trim().split(/\s+/).join(" ");
        const input = this.effectInput(s); if (input) work.push([input.e, input.env]);
        for (const p of this.heldParts(s) ?? []) work.push([p.e, p.env]);
        const of = s.kind === "eq" || s.kind === "value" ? s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined) : undefined;
        if (of) work.push([of.e, of.env]);
      }
    }
    return undefined;
  }
  /** Whether the type TypeScript gives `e` may be, or hold, `any`, which a type parameter inferred from it then is: a value
   *  declared with a type that is not data, or whose type is written nowhere here (a parameter, an import, what one
   *  answers). The crate's `untyped`. */
  private untyped(e: Expr, env: Env, depth: number): boolean {
    if (depth > 16) return true;
    const go = (x: Expr) => this.untyped(x, env, depth + 1);
    switch (e.k) {
      case "lit": case "tpl": case "un": case "pending": case "stylemap": return false;
      case "bin": return (e.op === "&&" || e.op === "||" || e.op === "??") && (go(e.l) || go(e.r));
      case "if": return go(e.t) || go(e.f);
      case "catch": return go(e.e) || go(e.alt);
      case "arr": return e.items.some(go);
      case "rec": return e.fields.some(f => go("spread" in f ? f.spread : f.v));
      case "peek": case "latest": case "spread": case "await": case "omit": return go(e.e);
      case "member": case "index": return go(e.o);
      case "fn": return e.stmts ? true : this.untyped(e.body, this.ownEnv(e.body, env), depth + 1);
      case "call": {
        // (2026-12-21) a list method's answer is made of what its callback answers, and of what is put in the list
        if (e.f.k === "member") return go(e.f.o) || ["map", "flatMap", "reduce", "reduceRight", "concat", "with", "toSpliced"].includes(e.f.p) && e.args.some(go);
        const s = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
        // a prelude function answers a scalar, or (`map`, `filter`) what its arguments say
        if (!s && e.f.k === "id") return !SCALAR_BUILTINS.has(e.f.name) && (e.f.name !== "map" && e.f.name !== "filter" || e.args.some(go));
        return !s || this.answersUntyped(s, depth) || this.generic(s) && e.args.some(go);
      }
      case "id": {
        const s = env.lookup(e.name); if (!s) return !["undefined", "NaN", "Infinity", "Math", "Array"].includes(e.name) && !SCALAR_BUILTINS.has(e.name);
        if (s.paramOf) { const i = this.paramIndex(s.paramOf, s), t = i === undefined ? undefined : this.paramTypes(s.paramOf)[i]; return t === undefined || !this.typeScope?.typed(t); }
        return !["comp", "action", "fn", "import", "source", "eq", "value"].includes(s.kind) || this.nameUntyped(s, depth);
      }
      default: return true;
    }
  }
  /** Whether the value named `s`, or what calling it answers, is so typed. */
  private nameUntyped(s: Sym, depth: number): boolean {
    if (s.kind === "comp") return false;
    if (s.fromModule !== undefined || s.kind === "action" || s.kind === "fn" || s.kind === "import") return this.answersUntyped(s, depth);
    const t = this.declared.get(s); if (t !== undefined) return !this.typeScope?.typed(t);
    // a closure's parameter is what TypeScript gives it there: of the source the closure updates, or of a list's items
    if (s.ofFn) {
      const w = this.updated.get(s.ofFn);
      return w ? this.nameUntyped(w, depth) : !this.fnLists.has(s.ofFn) && !this.fnReduced.has(s.ofFn) || (s.srcs ?? []).some(x => this.untyped(x.e, x.env, depth + 1));
    }
    const first = s.kind === "source" ? s.writes?.find(w => w.init && !w.path?.length) : undefined;
    const of = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : first);
    if (!of) return true;
    const ty = this.annotated.get(of.e);
    return ty === undefined ? this.untyped(of.e, of.env, depth + 1) : !this.typeScope?.typed(ty);
  }
  /** Whether what a call of the function `s` answers is so typed. */
  private answersUntyped(s: Sym, depth: number): boolean {
    if (s.fnDecl) return s.fnDecl.ret !== undefined ? !this.typeScope?.typed(s.fnDecl.ret) : !s.fnEnv || this.untyped(s.fnDecl.tail, s.fnEnv, depth + 1);
    if (s.actDecl) return returnedExprs(s.actDecl.body).some(e => { const at = this.nodes.get(e); return !at || this.untyped(e, at.env, depth + 1); });
    // (2026-12-21) an .rx import declared, in its own module, to answer data, with no type parameter
    if (s.answersData) return false;
    // an import is what its declaration says, or its signature
    const x = this.typeScope?.imported(s.name);
    return x ? !x[0] : !!s.value?.any || s.undeclared !== undefined;
  }
  /** Whether what it answers may depend on the types of its arguments. */
  private generic(s: Sym): boolean {
    return s.fnDecl ? s.fnDecl.tparams !== undefined : !s.actDecl && !s.answersData && (this.typeScope?.imported(s.name)?.[1] ?? true);
  }
  /** C-3: whether a read source may change after its first value: one of this module written here, or an import (its module
   *  may write it). */
  private mayChange(s: Sym): boolean {
    const parts = this.heldParts(s);
    return parts ? parts.some(p => !p.init) : s.kind === "source";
  }
  /** Whether a write is of a function the runtime applies (W-6), as \`writtenResults\` reads it: a closure written there, a name
   *  of one, or a named fn. */
  private updaterSyntax(e: Expr, env: Env): boolean {
    let f = e, scope = env;
    const seen = new Set<Sym>();
    for (;;) {
      if (f.k === "fn") return true;
      if (f.k !== "id") return false;
      const s = scope.lookup(f.name);
      if (!s || seen.has(s)) return false;
      seen.add(s);
      if (s.kind === "fn" && s.fnTail) return true;
      if (s.kind !== "eq" && s.kind !== "value") return false;
      const alias = s.expr && s.env ? { e: s.expr, env: s.env } : s.val;
      if (!alias) return false;
      f = alias.e; scope = alias.env;
    }
  }
  private inferValue(e: Expr, env: Env, busy: Inference, arrows: Expr[]): V.Value {
    const go = (v: Expr) => this.value(v, env, busy, arrows);
    switch (e.k) {
      case "id": {
        const s = env.lookup(e.name);
        if (!s) return {};
        if (busy.has(s)) { busy.cycles++; return {}; }
        if (busy.snapshot) {
          // The row is fixed, but a prop or ref captured by a helper tracks.
          if (s.rowOf) return {};
          if (s.kind === "props" || s.kind === "eq" && s.param) return { reads: [s.name] };
        }
        if (s.kind === "action") {
          // C-3, O-4b (2026-12-18, follow-ups 2): what calling it answers, as far as calling that goes
          const answer = this.actionAnswer(s, busy);
          const own = s.value && V.localized(notAny(s.value), m => m ? `a JS module's value that ${s.name} gives, which every reader of it shares,` : `reactive state that ${s.name} gives`), result = answer && !V.empty(answer) ? V.join(own ?? {}, answer) : own;
          // (2026-12-18, follow-ups 3) the parameters it declares as data bind its answer's places as data
          const data = result && !V.empty(result) ? this.dataPositions(s) : [];
          const mutates = this.exportedMutates(s);
          return { effect: "action", ...(mutates.length && { mutates }), ...(result && { result }), ...(data.length && { data }), ...(s.awaits && { awaits: true as const }), ...(s.sigWrites?.length && { writes: s.sigWrites }), local: [this.localKey(s)], ...(!!s.rejects?.size && { rejects: [...s.rejects] }), ...(this.exportedRelays(s).length && { relays: this.exportedRelays(s) }), ...(s.sigInvokes?.length && { invokes: s.sigInvokes }), ...this.storesValue(s), ...this.keptValue(s, s.region.depth, s.sigKeeps ?? []), ...(s.region.depth > 0 && { owned: true }) };
        }
        if (s.kind === "props") { const o = this.nameOrigin(s, e, env); return { inputs: [[s.region, [""]]], ...(o && { origins: [o] }) }; }
        if (s.ofFn?.k === "fn") {
          const d = arrows.indexOf(s.ofFn);
          if (d >= 0) {
            const i = s.ofFn.params.indexOf(e.name);
            const arg = s.ofFn.rest && i + 1 === s.ofFn.params.length ? { rest: i } : i;
            return { args: [[d, arg, []]] };
          }
        }
        if (!busy.held && busy.params && s.paramOf) {
          if (s.paramOf !== busy.params) return {};
          if (s.paramOf.actDecl && s.paramIx !== undefined) return { args: [[arrows.length, s.paramIx, []]] };
        }
        if (busy.held && (s.paramOf || s.ofFn)) {
          const i = busy.params && this.paramIndex(busy.params, s);
          if (i !== undefined) return { args: [[arrows.length, i, []]] };
          busy.add(s);
          const out = this.heldParam(s, busy);
          busy.delete(s);
          return out;
        }
        if (s.paramOf) {
          const i = s.paramOf.params?.findIndex(p => p.name === e.name) ?? -1;
          if (i >= 0) return { args: [[arrows.length, s.paramOf.params![i].rest ? { rest: i } : i, []]] };
        }
        busy.add(s);
        // C-3, O-4b (2026-12-18): what a source of this module may hold, and an effect's \`$n\` (its input), as far as calling it goes
        const input = s.kind === "source" && s.fromModule === undefined && s.imported === undefined ? undefined : this.effectInput(s);
        const held = s.kind === "source" && s.fromModule === undefined && s.imported === undefined ? this.heldValue(s, busy)
          : input ? V.callablePart(this.value(input.e, input.env, busy, arrows)) : undefined;
        // what an imported `.rx` name gives, as its signature says: the place is its module's, unnamed (the crate's `origin_text`)
        const given = (!s.fnTail && (s.kind === "fn" || s.kind === "context")) || s.fromModule !== undefined;
        let v: V.Value = s.value ? V.localized(notAny(s.value), m => m ? (given ? `a JS module's value that ${s.name} gives, which every reader of it shares,` : `the JS module's value ${s.name}, which every reader of it shares,`)
          : this.nameOrigin(s, e, env)?.[0] ?? (given ? `reactive state that ${s.name} gives` : "")) : {};
        if (held) v = V.join(v, held);
        if (s.kind === "source" && this.heldReady) v = V.join(v, this.seededValue(s, busy, arrows));
        if (s.kind === "source" && s.exportKey) v = V.join(v, this.givenValue(s, busy));
        // IO-2 (2026-12-21): what is called there may be a function given from elsewhere
        if (s.kind === "source" && this.heldReady && (V.given(v) || this.outsideSources.has(s))) v = V.join(v, { sources: [[this.declarationKey(s)]] });
        const row = s.iterOf ?? s.rowOf;
        if (row) v = V.select(this.value(row.e, row.env, busy, arrows), "*");
        if (s.val && (s.kind === "eq" || s.kind === "value")) v = this.value(s.val.e, s.val.env, busy, arrows);
        if (!s.callIo && (s.kind === "fn" || s.kind === "import" || s.kind === "server")) {
          let result = v;
          if (s.fnTail && s.fnEnv) {
            let summary = this.frozen?.summaries.get(s);
            if (!summary) {
              // a fn's own parameters are its summary's places, whatever part is being read
              const held = [busy.held, busy.params] as const;
              busy.held = false; busy.params = undefined;
              summary = this.summary(s.fnTail, s.fnEnv, busy, [], s.fnDecl);
              [busy.held, busy.params] = held;
              if (busy.cycles === 0) this.frozen?.summaries.set(s, summary);   // the crate's \`Frozen::summaries\`
            }
            result = V.join(v, summary);
          }
          for (const [path, pending, fails] of s.held ?? []) result = V.join(result, V.at(path.split("."), {
            ...(pending && { pending: true }), ...(fails.length && { fails }),
          }));
          if (s.kind === "server" || s.side === "client" || s.returnsPromise)
            result = V.join(result, { promise: s.rejects?.size ? [...s.rejects] : ["Error"] });
          if (s.callRead) result = V.join(result, s.callRead);
          if (s.carrier || s.renders) result = V.join(result, { renders: true });
          // W-1a (2026-12-15): what it changes of its arguments: a JS fn's drafts, an .rx fn's parameters (as its body says,
          // or its module's signature)
          const mutates = this.namedMutations(e, s);
          v = {
            ...((s.io || s.callIo && !s.noncallable) && { effect: "io", ...(s.generated !== undefined && { undecided: s.generated }) }),
            ...(!!s.rejects?.size && { rejects: [...s.rejects] }),
            ...((this.relays.has(s) || busy.held && s.captures?.length) && { local: [this.localKey(s)] }),
            ...(this.exportedKeeps(s).length && { escapes: this.exportedKeeps(s) }),
            ...(this.exportedRelays(s).length && { relays: this.exportedRelays(s) }),
            ...(s.sigInvokes?.length && { invokes: s.sigInvokes }),
            ...(s.sigWrites?.length && { writes: s.sigWrites }),
            ...(mutates.length && { mutates }),
            ...(s.instantiating && { instantiates: true }),
            ...(!V.empty(result) && { result }),
          };
          // (2026-12-18, follow-ups 3) the parameters it declares as data bind its result's places as data
          // (an imported one: as its signature's `data` row says)
          if ((s.kind === "fn" || s.fromModule !== undefined || s.imported !== undefined) && !V.empty(result)) { const data = this.dataPositions(s); if (data.length) v.data = data; }
        } else if ((s.io || s.callIo && !s.noncallable) && !v.effect) v = V.join(v, { effect: "io", ...(s.generated !== undefined && { undecided: s.generated }) });
        // R-f-6 (2026-12-15): a JS row that declares `rejects(…)`, as the summary carries it through any shape
        if (s.kind === "import" && s.rejectsDeclared) v = { ...v, rejecting: true };
        // W-1a (2026-12-15): the shared place this name is
        const o = this.nameOrigin(s, e, env);
        if (o) v = V.join(v, { origins: [o] });
        const key = this.sourceKeys.get(s);
        if (key) {
          if (!s.question) v = V.snapshot(v, false);
          else if (s.expr && s.env) v = V.readFrom(v, this.value(s.expr, s.env, busy, arrows));
          v = V.join(v, { reads: [key] });
        }
        busy.delete(s);
        return v;
      }
      case "use": {
        const key = env.lookup(e.name)?.ctx?.key;
        return key ? this.contextInput(env.region, key, arrows.length) : {};
      }
      case "fn": {
        const text = this.closureText(e), names = text.names;
        const owned = [...names].some(n => {
          const s = env.lookup(n.replace(/^pre:/, ""));
          return s && reactiveKinds.has(s.kind) && (s.region.depth > 0 || s.param);
        });
        const inner = this.arrowEnvs.get(e);
        // Match the crate's order. At the CP-9b limit, the first read
        // past the bound determines the reported expression.
        const mutates = this.frameMutates(e);
        let result: V.Value = !e.stmts && inner ? this.summary(e.body, inner, busy, [e, ...arrows]) : {};
        if (e.stmts) this.statementRuns(e, busy, result);
        // R-f-6 (2026-12-16): a statement body answers a rejection where one of its `return`s does
        if (e.stmts) for (const [x] of returnedScoped(e.stmts, [], [])) {
          const at = this.nodes.get(x); if (!at) continue;
          const answer = this.value(x, at.env, busy, [e, ...arrows]);
          if (answer.rejected) result.rejected = true;
          // C-3, O-4b (2026-12-19): what calling what it answers runs, as an action's `return`s say
          if (this.heldReady) result = V.join(result, V.callablePart(answer));
        }
        const transient = new Set<number>();
        for (const [x, root] of text.reads) {
          const at = this.nodes.get(x);
          if (at) { const i = this.arrowArgument(root, at.env, e); if (i !== undefined) transient.add(i); }
        }
        const target = this.nativeBodies.get(e.body);
        return { ...((busy.held || e.stmts || this.relays.has(e)) && { local: [this.localKey(e)] }), ...(transient.size && { transient: [...transient] }), ...(mutates.length && { mutates }), ...(target && { setup: "native" as const, ...(target.needs?.length && { needs: target.needs }) }), ...(e.stmts && { effect: "action" }), ...(this.awaitingArrows.has(e) && { awaits: true as const }), ...(this.valueRelays(e).length && { relays: this.valueRelays(e) }), ...(this.arrowInvokes.get(e)?.length && { invokes: this.arrowInvokes.get(e) }), ...(this.arrowWrites.get(e)?.length && { writes: this.arrowWrites.get(e) }), ...this.storesValue(e), ...this.keptValue(e, env.region.depth, []), ...(owned && { owned: true }), ...(!V.empty(result) && { result }),
          // (2026-12-18, follow-ups 3) its parameters typed as data bind its result's places as data
          ...(!e.stmts && !V.empty(result) && (() => { const data = e.params.flatMap((_, i) => !(e.rest && i + 1 === e.params.length) && this.dataType(e.ptypes?.[i]) ? [i] : []); return data.length ? { data } : {}; })()) };
      }
      case "member": return V.select(go(e.o), e.p);
      case "index": return V.select(go(e.o), litKey(e.i) ?? "*");
      case "call": return this.invocation(e, env, "return", go, arrows.length).answer;
      case "await": return V.awaited(go(e.e));
      // (2026-12-15) the last write of a name wins; a spread copies (W-1a): the record is new, its fields the spread value's
      case "rec": return V.bounded(e.fields.reduce<V.Value>((v, f) => "spread" in f ? V.join(this.definiteKeys(f.spread, env).reduce(V.overwrite, v), V.copied(go(f.spread))) : f.computed ? V.join(v, V.field(f.key, go(f.v))) : V.setField(v, f.key, go(f.v)), {}));
      case "arr": return V.bounded(this.arrayValue(e.items, go));
      case "catch": case "if": case "bin": {
        if (e.k === "bin" && !["&&", "||", "??"].includes(e.op)) return {};
        const [a, b] = e.k === "if" ? [e.t, e.f] : e.k === "catch" ? [e.e, e.alt] : [e.l, e.r];
        const t = go(a), f = go(b);
        if (t.setup !== f.setup && !(a.k === "lit" && a.v == null) && !(b.k === "lit" && b.v == null))
          return { ...V.join(t, f), setup: "mixed" };
        return V.join(t, f);
      }
      case "peek": case "latest": return go(e.e);
      case "omit": {   // a destructuring's rest is a new record (W-1a): the fields it does not name, the same values
        return e.keys.reduce(V.overwrite, V.copied(go(e.e)));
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
    this.laterCallee(() => { this.line = line; this.handlerCalled(e, env, attr); });
  }
  /** SC-4 (2026-11-22): a handler is a function, called when its event happens. An attribute that takes one, given a call
   *  of something that is io — an action, an io import, a setter, a method declared to answer nothing — would make that
   *  call while the view computes, and hand the handler its result: `onClick={save()}` for `onClick={() => { save() }}`.
   *  The arms of a condition are read the same way. */
  private handlerCalled(e: Expr, env: Env, attr: string) {
    if (this.value(e, env).setup) {
      this.errAt(e, "INSTANTIATION_NOT_BOUND", "E-9", `${attr} takes a handler. Bind the setup factory in an equation and pass a handler from its result`);
      return;
    }
    if (e.k === "call") {
      let code: string | undefined;
      const effect = this.callEffect(e.f, env);
      if (effect) code = effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE";
      else if (e.f.k === "id") { const s = env.lookup(e.f.name); code = s?.io ? "IO_IN_REACTIVE" : !s && e.f.name === "log" ? "IO_IN_REACTIVE" : undefined; }
      else if (this.voidMethod(e.f, env)) code = "IO_IN_REACTIVE";
      if (code) this.errAt(e, code, "SC-4", `${attr}={${show(e)}} calls ${show(e.f)}(…) while the view computes, and gives the handler what it answers: a handler is a function, called when its event happens — \`${attr}={() => { ${show(e)} }}\``);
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
    if (!this.nodes.has(e)) this.nodes.set(e, { id: this.nodes.size, env, line: this.line });
    this.recordOperation(e, env);
    // G7: a rejecting action's promise where nothing handles it — an argument, a written value, an array item …
    if (e.k === "await") this.promiseHandled(e.e);
    else if (e.k === "fn" && !e.stmts) this.promiseHandled(e.body);
    else if (e.k === "call" && ctx.scope === "imperative" && !this.handledPromises.has(e)) {
      this.argDrops.push({ e: e.f, env, line: this.line });   // judged in resolveDrops: a later write (`h.click := c => save`) decides what it calls
    }
    if (e.k === "fn") {
      if (this.updaters.has(e)) { this.exprK(e, env, ctx, field); return; }                // a draft path's updater is applied where it is written: part of the callback, not a closure of its own
      const id = ++this.fnSeq; this.fnStack.push(id); const draftCb = this.draftFns.has(e); if (draftCb) this.draftCbs.push(id);
      this.frames.push(e);
      try { this.exprK(e, env, ctx, field); } finally { if (draftCb) this.draftCbs.pop(); this.fnStack.pop(); this.frames.pop(); }
      return;
    }
    this.exprK(e, env, ctx, field);
  }
  /** 02 E-13: a computed key (`[K]: e`) is a JavaScript module's value, read once where the record is made — a name an
   *  import binds, or a path of one. A name of the program's own (a source, an equation, a parameter) could change. */
  private computedKey(k: Expr, env: Env) {
    let root = k; while (root.k === "member") root = root.o;
    if (root.k !== "id") return;
    const s = env.lookup(root.name);
    if (!s) { this.err("UNBOUND", "SCOPE", `${root.name} is not declared here: a computed key \`[${show(k)}]\` names an import`); return; }
    if (s.kind !== "import") this.err("COMPUTED_KEY_NOT_IMPORTED", "E-13", `\`[${show(k)}]: …\` keys a field by ${root.name}, which is ${s.kind === "source" ? "a source" : s.kind === "eq" ? "an equation" : s.kind === "value" ? "a value of this program" : `a ${s.kind}`}: a computed key is read once, where the record is made, so it is a JavaScript module's value — import it (\`import { ${root.name} } from "…"\`, declared \`export const ${root.name}: unique symbol\` in its .d.rx), or write the field by name`);
  }
  private exprK(e: Expr, env: Env, ctx: Ctx, field?: string): void {
    const go = (x: Expr) => this.expr(x, env, ctx);
    switch (e.k) {
      case "lit": return;
      case "id": {
        if (this.preludeName(e.name, ctx) && !env.lookup(e.name)) {
          if (e.name === "Math") this.err("UNBOUND", "SCOPE", "Use a named Math operation (abs, ceil, floor, round, sign, trunc, min, max) or constant (E, PI). For randomness, import a JS function and call it from a handler or action.");
          if (e.name === "Array") this.err("UNBOUND", "SCOPE", "Array is not an RX built-in value. `Array.isArray(x)` tests for a list, and `[]` is an empty one. To make a list of n items, import a JS function that returns it.");
          return;
        }
        { const c = env.lookup(e.name); if (c?.kind === "comp" && c.compRegion?.key) this.escapes.add(c.compRegion.key); }   /* E-5a: a component as a value is applied by JS */ if (this.valueIds.has(e) || this.componentOk.has(e) && env.lookup(e.name)?.kind === "comp") return; this.componentAsValue(e, env); const s = this.resolve(e.name, env, ctx); if (s) this.draftHere(s, e.name); if (s?.updater && !this.updaterOk.has(e)) this.err("DRAFT_ESCAPES", "MO-10i", `${e.name} is a draft callback (it is given to a function that hands its parameter a library's draft, and writes it): it is used only there, \`setStore(${e.name})\` — called by hand, passed elsewhere or stored, it would be given something that is no draft, or keep one`);   /* MO-10i: a named draft callback is given to what hands it a draft, and used for nothing else */ if (s?.drafts?.length && !this.calleeIds.has(e)) this.err("DRAFT_ESCAPES", "MO-10i", `${e.name} hands its callback a library's draft: it is called by this name, with the callback written in the call (\`${e.name}((d) => { … })\`), and not passed, stored or given another name — a function that travels would be given a callback the checker cannot see; share the change as an action`);   /* MO-10i: such a function is called by its own name, where the callback is written */ if (s) this.wholeUse(e, env); if (s) this.model.read(s, ctx.scope === "imperative", false, field); if (s?.kind === "comp" && !(field !== undefined && s.factory && !s.factory.here)) this.err("COMPONENT_AS_VALUE", "RG-4a", `component ${e.name} used as a value: apply it in a view, or give it to a prop typed \`Component\` (RG-4e) or to a JS factory (MO-11f)`);   /* MO-11m: a made component's properties (`Router.paths`) are values */ if (s?.kind === "context") this.err("CONTEXT_AS_VALUE", "RG-7", `context ${e.name} used as a value: read the nearest provision with \`use ${e.name}\``); return; }
      case "pre": { const s = this.resolve(e.name, env, ctx); if (s) this.model.read(s, ctx.scope === "imperative", true); if (s && !reactiveKinds.has(s.kind)) this.err("PRE_OF_NON_REACTIVE", "C-2", `pre of ${e.name}, which is not reactive`); if (e.init) go(e.init); return; }
      case "use": { if (ctx.server) this.err("SERVER_CAPTURE", "SF-3", `a server function's body reads \`use ${e.name}\`: a provision is the client's — pass it as an argument`); const c = this.ctxOf(e.name, env); if (c) this.model.read(c, ctx.scope === "imperative"); if (c && !c.ctx!.dflt) this.uses.push({ region: env.region, name: c.ctx!.key, line: this.line, display: e.name }); return; }
      case "peek": this.model.snap++; go(e.e); this.model.snap--; return;                  // E-5: a snapshot
      case "latest": case "pending": {   // R-9, R-12: probes
        if (e.k === "pending" && e.e.k === "id" && env.lookup(e.e.name)?.kind === "action")
          this.advice.push({ code: "PENDING_ACTION", rule: "R-9", line: this.line, file: this.opts.file,
            msg: `\`pending? ${e.e.name}\` probes the action value itself. Calling it leaves that value unchanged. To show progress, put \`affects status\` in the action and read \`pending? status\` on the source it updates.` });
        const save = this.model.probe; this.model.probe = e.k; go(e.e); this.model.probe = save; return;
      }
      case "un": this.wholeOk.add(e.e); this.componentTest(e.e); go(e.e); return;                                  // `!q`, `typeof q`: no field of it is read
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
        this.awaitedCalls.add(e.e);
        // R-io-5b: `Promise.all`, or a JS function whose declaration takes the promises, waits for them
        if (e.e.k === "call" && e.e.f.k === "id") for (const i of env.lookup(e.e.f.name)?.waits ?? []) { const asks = e.e.args[i] && !e.e.args.slice(0, i).some(a => a.k === "spread") && asksTogether(e.e.args[i]); if (asks && "map" in asks) this.waitedFor.add(asks.map);
          // (2026-12-21) `await Promise.all([f(x), g(y)])`: the `await` is what fails
          else if (asks) for (const x of asks.each) this.promiseHandled(x);
          else if (e.e.args[i] && !e.e.args.slice(0, i).some(a => a.k === "spread")) this.asksUnread(e.e.args[i], e.e.f); }
        go(e.e); if (e.init) go(e.init); return;
      case "serverfn": {                                                                   // SF-1d: as \`server fn\`, wherever it is written
        const inner = new Env(env, env.region);
        for (const p of e.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: this.line });
        this.comp("server", env, {}, () => this.stmts(e.body, inner, { scope: "imperative", server: true }));
        const sym = this.serverExprs.get(e); let cache: Set<string> | null = null;
        if (sym) sym.serverBody = { body: e.body, env: inner };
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
        if (e.op === "==" || e.op === "!=" || e.op === "===" || e.op === "!==") { this.wholeOk.add(e.l); this.wholeOk.add(e.r); if (nothing(e.r)) this.componentTest(e.l); if (nothing(e.l)) this.componentTest(e.r); } else if (e.op === "&&") { this.wholeOk.add(e.l); this.componentTest(e.l); }
        go(e.l); go(e.r); return;
      case "if": if (first(e) !== e) { go(e.t); return; }                                  // 07 §5a: what a local is given later is read where it is given
        this.wholeOk.add(e.c); this.componentTest(e.c); go(e.c); go(e.t); go(e.f); return;
      case "tpl": for (const p of e.parts) if (typeof p !== "string") go(p); return;
      case "member": case "index": {
        if (e.o.k === "id" && NAMESPACES.get(e.o.name)?.has(methodCallee(e)?.p ?? "") && !env.lookup(e.o.name)) return;
        this.componentAsValue(e, env); this.wholeOk.add(e.o); this.heldMember(e, env); this.wholeUse(e, env); this.partUse(e, env);
        if (e.k === "member" && e.o.k === "id") this.expr(e.o, env, ctx, e.p); else go(e.o);
        if (e.k === "index") go(e.i);
        return;
      }
      case "arr": e.items.forEach(go); return;
      case "rec":
        for (const f of e.fields) {
          if ("computed" in f && f.computed) this.computedKey(f.computed, env);
          go("spread" in f ? f.spread : f.v);
        }
        return;
      case "call": {
        if (ctx.scope === "imperative" && this.value(e, env).cleanup) this.opts.cleanup?.set(e, !!ctx.apply && !ctx.later);   // EF-5a: a closure the apply made that runs later owns what it acquires
        this.callMarks(e.f, e.args, env);
        if (this.frames.length && !this.frameSeen.has(e)) { this.frameSeen.add(e); this.frameSite(e, env); }   // W-1a: what a function changes of its parameters
        if (e.args.length && !this.callSeen.has(e)) { this.callSeen.add(e); this.callSites.push({ e, f: e.f, args: e.args, env, line: this.line }); }   // O-4a
        // AC-1i (2026-12-13): a promise is awaited, never given callbacks — a callback on it runs whenever it settles, after
        // a later run's, with no hold and no latest-wins
        if (e.f.k === "member" && PROMISE_METHODS.has(e.f.p) && this.value(e.f.o, env).promise?.length) {
          const how = ctx.scope === "imperative"
            ? "In an action use `try { let answer = await save() } catch { … }`. Put the success writes after the await inside the try."
            : "For a read, use `answer = await load(id) catch => null` if null marks failure. Compute the label in a separate equation.";
          this.errAt(e, "PROMISE_CALLBACK", "AC-1i", `.${e.f.p}(…) can run after a newer request and apply the old answer. ${how}`);
        }
        // W-1a (2026-11-22): the value of a source, an equation or a prop is changed by a write, never in place:
        // `rows.push(x)` changes the array every reader holds and tells none of them
        // R-g (2026-12-14): a method the receiver's declaration gives as a command is that method, not the array's:
        // `router.history.push(path)` navigates, it changes no array
        // W-1a (2026-12-14): a JS module's value (`export const roles`) is shared by every reader whatever language declares it:
        // changed in place while the view computes, it is changed for all of them on every run
        // (2026-12-15) checked once the walk is done: a closure in the receiver (`[src].map(y => y)[0]`) is summarized only
        // once the walk has entered it
        // only a call to an array mutator (`xs.push(…)`, `xs.push.call(…)`) is one: the others are never inferred for it
        { const m = methodCallee(e.f), n = m && ["call", "apply", "bind"].includes(m.p) ? methodCallee(m.o)?.p : undefined;
          if (e.f.k === "index" && litKey(e.f.i) === undefined || m && (CHANGES.has(m.p) || (n !== undefined && CHANGES.has(n)))) { const line = this.line, reactive = ctx.scope === "reactive"; this.laterCallee(() => { this.line = line; this.mutationCheck(e, env, reactive); }); } }
        // MO-10b (2026-11-22): a function part of a declared result that answers nothing (`nextPage: () => void`) is called
        // for what it does: it is io, called from imperative scope
        const line = this.line;
        this.laterCallee(() => { this.line = line; this.checkCallee(e, env, ctx); });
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
          this.releaseDrops.push({ e: p, env, taken: false, line: this.line, how: "answer" });
          this.expr(p, env, { scope: "imperative", server: ctx.server });                       // the callback is imperative scope
          return;
        }
        this.callbackPositions(e.f, e.args, env, ctx);
        if (e.f.k === "id") {
          const s = env.lookup(e.f.name);
          if (ctx.scope === "reactive" && !ctx.carried && (((s?.io || s?.callIo) && s.kind !== "action" && s.kind !== "eq") || (!s && e.f.name === "log"))) {
            const [code, rule, msg] = ctx.inFn ? ["IO_IN_FN", "R-io-2", setupComputes(e.f.name)] : ["IO_IN_REACTIVE", "IO-2", `${e.f.name}(…) is io and is called in reactive scope (R-io-3)`];
            const name = s?.readBinding, local = e.f.name;
            const binding = name === "default" ? local : name === local ? `{ ${name} }` : `{ ${name} as ${local} }`;
            const hint = name ? "Move a command to a handler or action. Only if this is a repeatable read with no side effects, move this binding to `import pure " + binding + " from " + JSON.stringify(s?.generated ?? s?.undeclared) + "`" : undefined;
            if (s?.generated !== undefined) this.draftAdvice(e, code, rule, msg, s.generated, hint ?? DRAFT_IO_Q);
            else this.errAt(e, code, rule, msg + (hint ? ". " + hint : ctx.inFn ? "" :
              (s?.ioVia ? ` — its server body calls ${s.ioVia}` : "") +
              (s?.callIo ? " — it is declared a value (`export const`), which says nothing of what calling it does: if calling it writes nothing, declare it `pure fn` (MO-8g)" : "")));
          }
          if (s?.side === "client" && ctx.scope === "reactive" && !ctx.server && !this.awaitedCalls.has(e)) this.errAt(e, "CLIENT_NOT_AWAITED", "SF-5b", `${e.f.name}(…) is \`client\` JS: in reactive scope it is awaited — a client question, asked once the browser has the page (SV-7b) — never called for its value now`);
          if (s?.kind === "fn" && s.instantiating && s.foreign === undefined && this.returnedCalls.has(e)) {
            this.nativeBodies.set(e, s);
            this.snapshotArgs(e, s, env);
          } else if (s?.kind === "fn" && s.instantiating && !(ctx.scope === "imperative" && s.foreign === undefined && s.value?.disposer)) this.errAt(e, "INSTANTIATION_NOT_BOUND", "E-9", `${e.f.name}(…) creates an instance. Bind it once with \`x = ${e.f.name}(…)\` and read \`x\` (RG-6)`);
          if (s?.kind === "comp") this.errAt(e, "COMPONENT_AS_VALUE", "RG-4a", `component ${e.f.name} called as a function: apply it in a view`);
          if (s) this.keyedInputs(e.args, s, env);
          this.markCallbacks(e.args, s, env);
          if (s?.cbs && (s.kind === "import" || s.foreign !== undefined)) this.hostGroup(e.args, s.cbs, env);
          if (s?.kind === "action" && s.arity) {
            const [min, max] = s.arity;
            if (e.args.length < min || e.args.length > max) {
              const takes = min !== max ? `${min} to ${max} arguments` : max === 0 ? "no arguments" : max === 1 ? "1 argument" : `${max} arguments`;
              this.errAt(e, "ARGUMENT_COUNT", "AC-1f", `${e.f.name} takes ${takes} and is called with ${e.args.length}: pass all required arguments and only the optional arguments it declares`);
            }
          }
          this.model.call(s);
          if (s && (s.kind === "import" || (s.kind === "fn" && s.foreign !== undefined)) && !s.renders && !s.carrier && s.foreign !== "comp") this.unplaced(e.args, env, s.generated);   // MO-11s
        }
        go(e.f); e.args.forEach(go); return;
      }
      case "fn": {
        const later = ctx.later || !this.runsNow.has(e), at = ctx.apply ? { apply: true, later } : {};
        for (const x of e.stmts ? returnedExprs(e.stmts) : [e.body]) this.handsOn(x);
        const inner = new Env(env, env.region); this.arrowEnvs.set(e, inner); const drafts = this.draftFns.get(e); const srcs = this.fnSrcs.get(e) ?? [];
        e.params.forEach((p, j) => inner.vars.set(p, { kind: "value", name: p, region: env.region, line: this.line, srcs: [...srcs], ...(j === 0 && this.fnLists.has(e) && { itemOf: this.fnLists.get(e) }), ofFn: e, paramIx: j, borrowed: this.borrowedArgs.get(e)?.[j], ...(drafts?.includes(j) ? { jsDraft: true, draftFn: this.fnStack[this.fnStack.length - 1] } : {}) }));   // MO-10k: what the parameter may be given; MO-10i
        if (e.stmts) {
          if (ctx.scope === "reactive" && !this.callbackFns.has(e)) {
            const dc = this.draftClosures.get(e);   // MO-8l: refused by default, the draft that leaves it undecided named
            if (dc) { if (!this.draftAdvice(e, "REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", `a statement-bodied closure given to ${dc[1]} in reactive scope (SC-3: a closure created here is a pure function)`, dc[0], DRAFT_HANDLER_Q)) return; }
            else { this.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", "a statement-bodied closure in reactive scope (SC-3: a closure created here is a pure function): a block that answers a value ends each way with `return`, and one that writes belongs in a handler or an action"); return; }
          }
          const why = ctx.server ? null : inferredAction(e.stmts);                          // AC-1b: an arrow that guesses, or writes and awaits, is an action
          this.stmts(e.stmts, inner, { scope: "imperative", server: ctx.server, inAction: !!why, ...at });
          if (why === "optimistic") this.checkGuessWork(e.stmts, inner);
          if (why) this.actions.push({ name: `inferred here (AC-1b: ${triggerText(why)})`, body: e.stmts, env: inner, line: this.line });
          if (!ctx.server) this.runChecks(e.stmts, !!why, e.params, !!why, { fn: e }, inner);
          return;
        }
        // MO-10g applies to expression bodies too. A draft callback only has permission to edit its draft.
        const handler = this.callbackFns.has(e) && !this.draftFns.has(e);
        this.expr(e.body, inner, { scope: handler ? "imperative" : ctx.scope, inFn: handler ? false : ctx.inFn, carried: true, server: ctx.server, ...at });
        if (!ctx.server && (handler || ctx.scope === "imperative")) this.runChecks([], false, e.params, false, { fn: e }, inner);
        return;
      }
      case "stylemap": if (styleExpression(e.css)) this.err("STYLE_EXPRESSION", "CSS-1", STYLE_EXPRESSION_MSG); return;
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

  /** AC-1h (2026-12-13): a source some action holds a write to is written functionally where the value reads it. A held write
   *  is one an action's later `await` holds (AC-1), or any plain write of a run that launches an action that awaits (the
   *  same change, D-7). While it is held, a read sees the committed value (H-10), so `x := x + 1` anywhere drops it. Only
   *  the block that declares a source writes it (W-5), so its writers are all in this module. Whether a callee awaits is
   *  its value's `awaits` (MO-3a): an action of this module by its body, through what it calls; an import, an instance's
   *  field or a callback by its signature. A value read through an action's parameter and written by it (`set(x + 1)` with
   *  `action set(v) { x := v }`) is read and written by the caller. A run whose writes a read-modify-write here overlaps,
   *  and that calls a function it was given (a prop, a parameter), leaves an obligation: what is given there does not
   *  await (`nowait`), checked where it is given, across modules by the signature. */
  /** G6 (AC-1, S-infer-13): the sources a pending equation reads — directly, through equations, or through a component's
   * props fed at its applications in this module — each with the equation that awaits on it. A run that writes one starts
   * work that holds every write of that run until the equation settles. */
  private pendingSources(): Map<Sym, [string[], string][]> {
    // A call that starts work carries that fact on the callable.
    const laterCall = (e: Extract<Expr, { k: "call" }>, env: Env) => !!this.invocation(e, env, "return").effects.pending;
    const awaitsHere = (e: Expr, env: Env): boolean => {
      if (e.k === "fn" || e.k === "serverfn" || e.k === "peek" || e.k === "latest" || e.k === "pending") return false;
      return e.k === "await" || e.k === "call" && laterCall(e, env) || subExprs(e).some(x => awaitsHere(x, env));
    };
    // 07 §3: a call that answers later, outside closures, in an equation, a view read or an effect's input — the lowerings
    // lift each one that is not an equation's own result to a flight of its own, as they do an \`await\` (awaits.ts)
    const mark = (e: Expr, env: Env): void => {
      if (e.k === "fn" || e.k === "serverfn" || e.k === "draft") return;
      if (e.k === "call" && laterCall(e, env)) this.opts.later?.add(e);
      subExprs(e).forEach(x => mark(x, env));
    };
    if (this.opts.later) {
      for (const s of this.eqSyms) if (s.kind === "eq" && s.expr && s.env) mark(s.expr, s.env);
      for (const rd of [...this.readers, ...this.effectIns]) mark(rd.e, rd.env);
      for (const p of this.provisions) if (!p.dflt) mark(p.e, p.env);   // a provision is an equation the block makes
    }
    // 07 §3 (LATER_NOT_LIFTED): where no lowering can lift a call that answers later, its promise would be read as a value.
    // (a) Inside a closure of a view read or an effect's input: the closure runs once per item, with a lifetime of its own;
    // an `await` operand around it is the program's own promise. (b) In a `fn` body, where its answer is used rather than
    // passed on as the fn's own (`load(id) + 1`, `load(id).name`, an argument): its callers lift the fn's answer only.
    const unlifted: [Expr, number, string][] = [];
    // a function value that answers later: a local `fn` whose body awaits, an alias of one (`g = cb`), or an imported
    // or JS function its declaration says is pending
    const laterFn = (x: Expr, env: Env) => !!V.invoke(this.value(x, env), [], "return").effects.pending;
    // a callee whose declaration says what its callbacks answer: a JS function called by name (not RX's own
    // `map`/`filter`/`every`, and not an RX `fn`, local or imported from an `.rx` module, a barrel or an installed RX
    // library — its body calls its parameter as a plain function, and its signature says nothing of what a callback
    // answers), or a method its declaration says answers later itself (`client.run(…)`: the call is lifted whole, and
    // the work it is handed is its own). A collection method (`ids.map(…)`) declares nothing: its answer is an array,
    // not a promise. An equation that only names another function (`g = each`) is that function
    // an RX `fn` callee, through equations that name one and the branches that choose one (`g = on ? each : other`,
    // `g = f ?? each`): what it is handed, it calls as plain functions
    const rxCallee = (f: Expr, at: Env): boolean => {
      const busy = new Set<Sym>(); const work: [Expr, Env][] = [[f, at]];
      for (let w = work.pop(); w; w = work.pop()) {
        const [x, env] = w;
        if (x.k === "if") work.push([x.t, env], [x.f, env]);
        else if (x.k === "bin" && (x.op === "&&" || x.op === "||" || x.op === "??")) work.push([x.l, env], [x.r, env]);
        else if (x.k === "id") {
          const t = env.lookup(x.name); if (!t || busy.has(t)) continue; busy.add(t);
          if (t.kind === "fn" && !t.foreign) return true;
          if (t.kind === "eq" && t.expr && t.env) work.push([t.expr, t.env]);
        }
      }
      return false;
    };
    const declares = (c: Extract<Expr, { k: "call" }>, env: Env): boolean => {
      if (rxCallee(c.f, env)) return false;
      if (c.f.k !== "id") return !!V.invoke(this.value(c.f, env), [], "return").effects.pending;
      return !!env.lookup(c.f.name) || !["map", "filter", "every"].includes(c.f.name);
    };
    // the function values a record or array argument holds (`{ cb: get }`, `[get]`), through nested ones
    const heldFns = (a: Expr, out: Expr[]): Expr[] => {
      if (a.k === "rec") for (const fl of a.fields) heldFns("spread" in fl ? fl.spread : fl.v, out);
      else if (a.k === "arr") for (const y of a.items) heldFns(y, out);
      else if (a.k === "spread") heldFns(a.e, out);
      else out.push(a);
      return out;
    };
    const closureRoots: [Expr, Env, number, string][] = [...this.readers, ...this.effectIns].map(rd => [rd.e, rd.env, rd.line, "a view read or an effect's input"]);
    for (const s of this.eqSyms) if (s.kind === "eq" && s.expr && s.env) closureRoots.push([s.expr, s.env, s.line, `equation ${s.name}`]);
    for (const p of this.provisions) if (!p.dflt) closureRoots.push([p.e, p.env, p.line ?? this.line, "a provision"]);
    for (const s of this.valueFns) if (s.fnTail && s.fnEnv) closureRoots.push([s.fnTail, s.fnEnv, s.line, `fn ${s.name}`]);
    const handOn = "for a callback that answers later on purpose, hand it where a declaration takes one: in an options record (`{ queryFn: … }`), or to a JS function called by name or one that answers later itself";
    // an `await` written in an expression closure (`ids.map(x => await load(x))`, `f = x => await load(x)`): only an equation's
    // result, a view read and a `fn`'s last step are lifted, and an imperative statement suspends; a closure of reactive scope
    // has no flight to wait in, so neither emitter lowers it. Collected through nested expression closures; a statement
    // closure, a server fn or a draft is its own scope.
    const closureAwaits = (x: Expr, inClosure: boolean, out: Extract<Expr, { k: "await" }>[]): Extract<Expr, { k: "await" }>[] => {
      if ((x.k === "fn" && x.stmts) || x.k === "serverfn" || x.k === "draft") return out;
      if (x.k === "fn") return closureAwaits(x.body, true, out);
      if (x.k === "await" && inClosure) { out.push(x); return out; }
      for (const y of subExprs(x)) closureAwaits(y, inClosure, out);
      return out;
    };
    // A direct view read of props.cb() displays the return value. Follow plain
    // prop forwarding, but leave handlers and explicitly awaited calls alone.
    const workProps: [Region, string][] = [];
    const addProp = (e: Expr, env: Env) => {
      if (e.k !== "member" || e.o.k !== "id") return;
      const t = env.lookup(e.o.name);
      if (t?.kind === "props" && !t.region.slots?.[e.p]) workProps.push([t.region, e.p]);
    };
    // These expressions consume their operands synchronously. Stop at call
    // arguments and await operands, which may intentionally take a promise.
    const displayed = (e: Expr, env: Env) => {
      if (e.k === "call") addProp(e.f, env);
      if (e.k === "tpl" || e.k === "bin" || e.k === "un" || e.k === "if")
        for (const child of subExprs(e)) displayed(child, env);
    };
    for (const rd of this.readers) displayed(rd.e, rd.env);
    for (const a of this.apps) for (const { field } of a.args)
      if (a.comp.sig?.props[field]?.syncResult) workProps.push([a.comp, field]);
    while (workProps.length) {
      const [comp, field] = workProps.pop()!;
      const fields = this.syncResults.get(comp) ?? new Set<string>();
      if (fields.has(field)) continue;
      fields.add(field); this.syncResults.set(comp, fields);
      for (const a of this.apps) if (a.comp === comp) for (const arg of a.args) {
        if (arg.field !== field) continue;
        const { e, env } = this.staticPart(arg.e, arg.env, 0);
        addProp(e, env);
        if (laterFn(e, env) || (e.k === "fn" && !e.stmts && e.body.k === "call" && laterCall(e.body, env))) {
          unlifted.push([arg.e, a.line, `${a.tag} reads the result of ${field} directly in its view. This callback returns a promise. Ask in an equation and pass the resolved value to the component.`]);
        }
      }
    }
    const awaitsSeen = new Set<Expr>();
    for (const [root, env, line, what] of closureRoots) {
      // handed: a call's argument whose callee declares its callbacks, or a record or array literal in any call's argument
      const go = (x: Expr, inside: boolean, handed: boolean): void => {
        if (x.k === "await" || (x.k === "fn" && !x.stmts)) {
          for (const a of x.k === "await" ? closureAwaits(x.e, false, []) : closureAwaits(x, false, [])) {
            if (awaitsSeen.has(a)) continue; awaitsSeen.add(a);
            const fix = handed
              ? `the callee takes the closure's answer as it is: hand it the call itself, without the \`await\` (\`() => ${show(a.e)}\`)`
              : `give each item a component of its own that asks it in an equation (\`{for x in xs { <Item x={x} /> }}\` with \`u = ${show(a)}\` in Item), or ask it in an equation and pass the answer in`;
            unlifted.push([a, line, `\`${show(a)}\` inside a closure of ${what}: only an equation's result, a view read or a \`fn\`'s last step is waited for, and a closure there runs once for each call of it, with no flight of its own to wait in — ${fix}`]);
          }
        }
        if (x.k === "await" || x.k === "serverfn" || x.k === "draft") return;
        // a closure handed to a callee that declares its callbacks, or in an options record or array given to any call, is
        // the callee's callback: its declaration says what it answers (`queryFn: () => load(id)`)
        if (x.k === "fn") { if (handed) return; inside = true; }
        else if (inside && x.k === "call" && laterCall(x, env)) { unlifted.push([x, line, `\`${show(x)}\` answers later, inside a closure of ${what}: the closure runs once for each call of it, with no flight of its own to lift, so its promise would be the value — give each item a component of its own that asks it in an equation (\`{for x in xs { <Item x={x} /> }}\` with \`u = ${show(x)}\` in Item); ${handOn}`]); return; }
        else if (x.k === "call") {
          const declared = declares(x, env);
          // an options record or array is the callee's to read only where the callee declares one: an RX `fn` handed
          // `{ cb: x => load(x) }` calls `o.cb(x)` as a plain function
          const rx = rxCallee(x.f, env);
          go(x.f, inside, false);
          for (const a of x.args) {
            // a named function that answers later, handed as a value (`ids.map(cb)`), is the closure `x => cb(x)`
            const g = (rx ? heldFns(a, []) : declared ? [] : [a]).find(g => laterFn(g, env));
            if (g) { unlifted.push([g, line, `\`${show(g)}\` answers later, and is handed to \`${show(x)}\` in ${what}, which calls it as a plain function: each call's promise would be a value, with no flight of its own to lift — give each item a component of its own that asks it in an equation (\`{for x in xs { <Item x={x} /> }}\` with \`u = ${show(g)}(x)\` in Item); ${handOn}`]); continue; }
            go(a, inside, a.k === "rec" || a.k === "arr" ? !rx : a.k === "fn" ? declared : false);
          }
          return;
        }
        else if (handed && (x.k === "rec" || x.k === "arr" || x.k === "spread")) { subExprs(x).forEach(y => go(y, inside, true)); return; }
        subExprs(x).forEach(y => go(y, inside, false));
      };
      go(root, false, false);
    }
    // a closure given as a prop of an RX component (not a handler, whose scope is imperative): the component calls it as a
    // plain function
    for (const a of this.apps) for (const { field, e } of a.args) for (const x of closureAwaits(e, false, [])) {
      if (awaitsSeen.has(x)) continue; awaitsSeen.add(x);
      unlifted.push([x, a.line, `\`${show(x)}\` inside a closure given as ${a.tag}'s prop ${field}: only an equation's result, a view read or a \`fn\`'s last step is waited for, and the component calls the closure as a plain function, with no flight of its own to wait in — ask it in an equation and pass the answer in, or pass what it needs and let ${a.tag} await it in an equation of its own`]);
    }
    for (const s of this.valueFns) {
      if (!s.fnTail || !s.fnEnv) continue; const tenv = s.fnEnv;
      // on: passed on as the fn's answer; tail: where the fn's answer is its last step (an `if` branch, the operand of a
      // `catch`), the one place an `await` of its own lowers (its callers lift the fn's answer)
      const go = (x: Expr, on: boolean, tail: boolean): void => {
        if (x.k === "fn" || x.k === "serverfn" || x.k === "draft") return;
        if (x.k === "await") { if (!tail) unlifted.push([x, s.line, `\`${show(x)}\` in fn ${s.name}'s body is not its answer: a \`fn\` body is not an equation, so nothing lifts an \`await\` the body uses (only one that is the fn's answer, its last step, is waited for, by its callers) — ask it in an equation and pass the answer in (\`u = ${show(x)}\`, then \`${s.name}(u)\`), or make the \`await\` the fn's answer and use it where it is read`]); return; }
        if (!on && x.k === "call" && laterCall(x, tenv)) { unlifted.push([x, s.line, `\`${show(x)}\` answers later, and fn ${s.name} uses its answer in its own body: a \`fn\` body is not an equation, so the call is not lifted and the use would see its promise — ask it in an equation and pass the answer in (\`u = ${show(x)}\`, then \`${s.name}(u)\`), or make the call the fn's answer and use it where it is read`]); return; }
        if (x.k === "if") { go(x.c, false, false); go(x.t, on, tail); go(x.f, on, tail); return; }
        if (x.k === "catch" && x.e.k === "await") { go(x.e, on, tail); go(x.alt, false, false); return; }
        if (x.k === "bin" && (x.op === "&&" || x.op === "||" || x.op === "??")) { go(x.l, false, false); go(x.r, on, false); return; }
        subExprs(x).forEach(y => go(y, false, false));
      };
      go(s.fnTail, true, true);
    }
    { const line0 = this.line; for (const [x, line, msg] of unlifted) { this.line = line; this.errAt(x, "LATER_NOT_LIFTED", "AC-1h", msg); } this.line = line0; }
    // the sources and props fields `e` reads, through the equations it reads; `latest`, `pending?` and `peek` hold nothing
    const reach = (e0: Expr, env0: Env, srcs: [Sym, string[]][], props: [Region, string, string[]][]) => {
      const busy = new Set<Sym>(); const work: [Expr, Env][] = [[e0, env0]];
      while (work.length) {
        const [e1, env] = work.pop()!;
        const go = (x: Expr): void => {
          if (x.k === "fn" || x.k === "serverfn" || x.k === "peek" || x.k === "latest" || x.k === "pending") return;
          if (x.k === "member" && x.o.k === "id") { const t = env.lookup(x.o.name); if (t?.kind === "props") { props.push([t.region, x.p, []]); return; } }
          // a field of a source: only a write overlapping its path asks again (disjoint keys)
          const fp = (x.k === "member" || x.k === "index") ? fieldPath(x) : undefined; const ft = fp && env.lookup(fp.root);
          // a path under a props field (`props.form.a`): the static keys after the field narrow what it reads where it is fed a source path
          if (fp && ft?.kind === "props" && fp.path[0] !== undefined) {
            const path: string[] = []; for (const p of fp.path.slice(1)) { if (p === undefined) break; path.push(p); }
            props.push([ft.region, fp.path[0], path]);
            for (let y: Expr = x; y.k === "member" || y.k === "index"; y = y.o) if (y.k === "index") go(y.i);
            return;
          }
          if (fp && ft?.kind === "source") {
            const path: string[] = []; for (const p of fp.path) { if (p === undefined) break; path.push(p); }
            srcs.push([ft, path]);
            for (let y: Expr = x; y.k === "member" || y.k === "index"; y = y.o) if (y.k === "index") go(y.i);
            return;
          }
          if (x.k === "id") {
            const t = env.lookup(x.name); if (!t) return;
            if (t.kind === "source") srcs.push([t, []]);
            else if (t.kind === "props") props.push([t.region, "*", []]);
            if (!busy.has(t)) { busy.add(t); if (t.expr && t.env) work.push([t.expr, t.env]); else if (t.kind === "fn" && t.fnTail && t.fnEnv) work.push([t.fnTail, t.fnEnv]); }   // a named \`fn\` runs in the reader: what its body reads, the reader reads
            return;
          }
          subExprs(x).forEach(go);
        };
        go(e1);
      }
    };
    // an instance whose field holds: a call whose result's field is pending (an RX \`instantiates\` export's value)
    const fieldPending = (v: V.Value): boolean => (v.fields ?? []).some(([, f]) => !!f.pending || fieldPending(f));
    const out = new Map<Sym, [string[], string][]>(); const add = (t: Sym, path: string[], eq: string) => out.set(t, [...(out.get(t) ?? []), [path, eq]]); const work: [[Region, string, string[]], string, [Region, string, number][]?][] = []; const seen = new Set<string>();
    for (const s of this.eqSyms) {
      if (s.kind !== "eq" || !s.expr || !s.env || !(awaitsHere(s.expr, s.env) || s.held?.some(h => h[1]) || (s.expr.k === "call" && fieldPending(this.value(s.expr, s.env))))) continue;   // an \`await\` of its own, or a JS result with a field that holds (MO-10f: \`q.data\` of a query)
      const srcs: [Sym, string[]][] = [], props: [Region, string, string[]][] = [];
      reach(s.expr, s.env, srcs, props);
      for (const [t, path] of srcs) add(t, path, s.name);
      for (const p of props) work.push([p, s.name]);
    }
    // a view read with an \`await\` of its own (\`{await f(id)}\`, an attribute, an \`if\`/\`for\` head) is an equation the
    // view makes: it is pending the same way (measured on solid-js 2.0.5, S-infer-13 "View reads")
    for (const rd of this.readers.filter(rd => awaitsHere(rd.e, rd.env))) {
      const name = `{await …} (line ${rd.line})`;
      const srcs: [Sym, string[]][] = [], props: [Region, string, string[]][] = [];
      reach(rd.e, rd.env, srcs, props);
      for (const [t, path] of srcs) add(t, path, name);
      for (const p of props) work.push([p, name]);
    }
    // across modules: an imported component's props its signature says a pending equation reads (\`pends\`)
    for (const a of this.apps) for (const [p, eq, ...path] of a.comp.sig?.pends ?? []) work.push([[a.comp, p, path], `${a.tag}'s ${eq}`]);
    const pends = new Map<Region, [string, string, ...string[]][]>();
    const rid = new Map<Region, number>();
    while (work.length) {
      const [[r, field, path], eq, trail = []] = work.pop()!;
      // Widen a growing recursive prop cycle to the whole prop. Equal paths stop at seen.
      const sub = trail.some(([owner, prop, depth]) => owner === r && prop === field && depth < path.length) ? [] : path;
      if (!rid.has(r)) rid.set(r, rid.size);
      const k = `${rid.get(r)}|${field}|${JSON.stringify(sub)}`; if (seen.has(k)) continue; seen.add(k);
      // The worklist already deduplicates by component, prop and path.
      if (!r.sig) pends.set(r, [...(pends.get(r) ?? []), [field, eq, ...sub]]);
      for (const a of this.apps) if (a.comp === r) for (const p of a.passed) {
        if (field !== "*" && p.field !== field) continue;
        // fed a static path to a source, or forwarded a props field: the path read under the field extends it; anything else reads it whole
        if (sub.length && field !== "*") {
          const fp = p.e.k === "id" ? { root: p.e.name, path: [] as (string | undefined)[] } : (p.e.k === "member" || p.e.k === "index") ? fieldPath(p.e) : undefined;
          const ft = fp && fp.path.every(x => x !== undefined) ? p.env.lookup(fp.root) : undefined;
          if (ft?.kind === "source") { add(ft, [...(fp!.path as string[]), ...sub], eq); continue; }
          if (ft?.kind === "props" && fp!.path.length) { work.push([[ft.region, fp!.path[0] as string, [...(fp!.path.slice(1) as string[]), ...sub]], eq, [...trail, [r, field, sub.length]]]); continue; }
        }
        const srcs: [Sym, string[]][] = [], props: [Region, string, string[]][] = [];
        reach(p.e, p.env, srcs, props);
        for (const [t, path] of srcs) add(t, path, eq);
        for (const q of props) work.push([q, eq]);
      }
    }
    for (const ps of pends.values()) ps.sort((a, b) => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
      }
      return a.length - b.length;
    });
    this.pends = pends;
    return out;
  }
  private lostUpdates() {
    const src = (env: Env, n: string): Sym | undefined => { const t = env.lookup(n); return t?.kind === "source" ? t : undefined; };
    const awaitsAt = (f: Expr, env: Env): boolean => !!this.value(f, env).awaits;
    const actionRun = new Map<Sym, (typeof this.runs)[number]>();
    for (const r of this.runs) if (r.self) actionRun.set(r.self, r);
    this.indexSources();
    const effects = this.reachCalls();
    this.freezing(true);
    for (const { run: i, read, inputs, env, line } of this.applies.splice(0)) {
      const extra = new Set<string>();
      for (const e of inputs) V.dataReads(this.value(e, env), key => extra.add(key));
      for (const s of read) extra.delete(this.sourceKeys.get(s)!);
      const parts = [...extra].sort();
      const answers = cleanups(this.runs[i].stmts);
      for (const e of answers) if (this.promisedCleanup(e)) {
        this.line = this.nodes.get(e)?.line ?? line;
        this.errAt(e, "AWAIT_IN_EFFECT", "EF-3a", "An effect needs its cleanup immediately. Returning a promise loses any cleanup it resolves to. Return a synchronous subscription directly, `effect () { return listen(receive) }`. To start work without a cleanup, call the action as a statement.");
      }
      if (!read.size && !parts.length) continue;
      const ordered = [...read].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : a.line - b.line);
      const part = (keys: Set<string>) => parts.find(k => keys.has(k));
      // Its cleanup runs when the inputs change, before the next apply: what it writes of them changes them again.
      const implicit = implicitCleanups(this.runs[i].stmts);
      for (const e of [...answers, ...implicit]) {
        const keys = implicit.includes(e) ? new Set<string>() : this.reachedFrom(e, this.runs[i].env);
        if (implicit.includes(e)) {
          const { fields, ...target } = this.value(e, this.ownEnv(e, this.runs[i].env));
          V.reached(target, false, t => {
            if (t.opaque) keys.add(V.ANY_WRITE);
            for (const w of t.writes ?? []) keys.add(w);
          });
        }
        if (implicit.includes(e)) {
          // Prefer the direct call's diagnostic for an overlapping write.
          if (effects[i].writes.has(V.ANY_WRITE)) continue;
          for (const w of effects[i].writes) keys.delete(w);
        }
        const any = keys.has(V.ANY_WRITE);
        const of = part(keys) ?? (any ? parts[0] : undefined);
        const names = ordered.filter(t => keys.has(this.sourceKeys.get(t)!) || any && this.mayChange(t)).map(t => t.name);
        for (const n of of === undefined ? names : [...names, lastName(of)]) {
          this.line = this.nodes.get(e)?.line ?? this.line;
          this.errAt(e, "EFFECT_WRITES_OWN_SOURCE", "C-3", `the effect's cleanup writes ${n}, which its compute half reads: the cleanup runs each time ${n} changes, so the write undoes the change, or makes another — write ${n} from the event that changes it; to reset it when the region ends, use an effect that does not read it, \`effect () { return () => { … } }\``);
        }
      }
      const keys = effects[i].writes, any = keys.has(V.ANY_WRITE);
      let by: [string, string | undefined] | undefined;
      const reported = new Set<Sym>(), seen = new Set<number>(), stack = [i];
      while (stack.length) {
        const j = stack.pop()!, r = this.runs[j];
        if (seen.has(j)) continue;
        seen.add(j);
        if (any) by ??= this.unfollowed(r.stmts, r.env);
        stack.push(...effects[j].runs);
        for (const w of r.facts.writes) {
          const target = src(r.env, w.name);
          if (!target || !read.has(target) || !keys.has(this.sourceKeys.get(target)!)) continue;
          reported.add(target);
          if (j === i) continue;
          const n = target.name;
          if (!r.self && r.fn) {   // 2026-12-17: a callback the apply makes (`onSettled`, `onFlush`, a closure it calls) is where the write is, not the source it writes
            this.line = this.nodes.get(r.fn)?.line ?? target.line;
            this.errAt(r.fn, "EFFECT_WRITES_OWN_SOURCE", "C-3", `the apply block makes a callback that writes ${n}, which its compute half reads: the callback runs after the apply, and its write runs the effect again — write ${n} from the event that changes it (to keep it in a range, clamp it there, \`${n} := v => v > 10 ? 10 : v\`), or derive what you show as an equation (\`shown = ${n} > 10 ? 10 : ${n}\`)`);
          } else {
            this.line = r.self?.line ?? target.line;
            this.err("EFFECT_WRITES_OWN_SOURCE", "C-3", "the apply block calls " + (r.self?.name ?? "a callback") + ", which writes " + n + " read by its compute half");
          }
        }
      }
      for (const target of ordered) {
        if (reported.has(target)) continue;
        if (keys.has(this.sourceKeys.get(target)!)) {
          this.line = target.line;
          this.err("EFFECT_WRITES_OWN_SOURCE", "C-3", "the apply block calls an action which writes " + target.name + " read by its compute half");
        } else if (any && this.mayChange(target)) {
          this.line = line;
          this.err("EFFECT_WRITES_OWN_SOURCE", "C-3", unknownWrite(target.name, by));
        }
      }
      const hit = part(keys);
      if (hit !== undefined) {
        this.line = line;
        this.err("EFFECT_WRITES_OWN_SOURCE", "C-3", `the apply block calls a function that writes ${lastName(hit)}, a source its compute half reads: the write runs the effect again — write ${lastName(hit)} from the event that changes it, or derive what you show as an equation`);
      } else if (any && parts.length) { this.line = line; this.err("EFFECT_WRITES_OWN_SOURCE", "C-3", unknownWrite(lastName(parts[0]), by)); }
    }
    const callee = (f: Expr, env: Env): Sym | undefined => { if (f.k !== "id") return undefined; const t = env.lookup(f.name); return t?.kind === "action" ? t : undefined; };
    // what calling it holds: an action that awaits, an inline action that does, or a call of either, to a fixpoint
    // (2026-12-18) the inferences share their results between two marks: a mark changes what they read
    this.freezing(true);
    for (let more = true; more;) {
      more = false;
      for (const r of this.runs) {
        if (r.self ? r.self.awaits : r.fn ? this.awaitingArrows.has(r.fn) : true) continue;
        if (!((r.action && r.facts.awaits) || r.facts.inline || r.facts.calls.some(c => awaitsAt(c.f, r.env) || this.invokedAwaits(c, r.env)))) continue;
        if (r.self) r.self.awaits = true; else this.awaitingArrows.add(r.fn!);
        this.freezing(true);
        more = true;
      }
    }
    for (const r of this.runs) { if (r.self) this.runOf.set(r.self, r); if (r.fn) this.runOf.set(r.fn, r); }
    this.states.clear();   // the runs are all known now
    // the marks are settled: the rest of the pass changes nothing an inference reads, and keeps sharing
    // the sources an action's parameter is written to, through the actions it hands it to
    type Pass = { ix: number; t: Sym; path: string[]; line?: number };
    const passes = new Map<Sym, Pass[]>();
    const addPass = (a: Sym, p: Pass) => { const ps = passes.get(a) ?? []; if (ps.some(q => q.ix === p.ix && q.t === p.t && q.line === p.line && JSON.stringify(q.path) === JSON.stringify(p.path))) return false; ps.push(p); passes.set(a, ps); return true; };
    for (const [a, r] of actionRun) for (const p of r.facts.passes) { const t = src(r.env, p.name); if (t) addPass(a, { ix: p.ix, t, path: p.path, line: p.line }); }
    for (let more = true; more;) {
      more = false;
      for (const [a, r] of actionRun) for (const c of r.facts.calls) { const b = callee(c.f, r.env); for (const p of [...((b && passes.get(b)) ?? [])]) for (const ix of c.params[p.ix] ?? []) if (addPass(a, { ...p, ix })) more = true; }
    }
    // the sources a run's value was computed from, through the equations and fns it names
    const plainReads = (from: Reads, env0: Env): { t: Sym; path: string[]; epoch: number }[] => {
      const out: { t: Sym; path: string[]; epoch: number }[] = [];
      for (const d of from) {
        const todo: [string, string[], Env][] = [[d.k, d.path, env0]], seen = new Map<Sym, Set<boolean>>();
        while (todo.length) {
          const [k, path, env] = todo.pop()!, called = k.startsWith("()"), t = env.lookup(called ? k.slice(2) : k);
          if (!t) continue;
          if (!called && t.kind === "source") { out.push({ t, path, epoch: d.epoch }); continue; }
          const how = seen.get(t) ?? new Set<boolean>(); if (how.has(called)) continue; how.add(called); seen.set(t, how);
          const v = t.kind === "eq" ? t.expr && t.env ? { e: t.expr, env: t.env } : t.val : undefined;
          const to = t.kind === "fn" ? called && t.fnTail && t.fnEnv ? { e: t.fnTail, env: t.fnEnv } : undefined
            : !called ? v : v?.e.k === "fn" && !v.e.stmts ? { e: v.e.body, env: v.env } : undefined;   // an equation that holds a closure
          if (to) todo.push(...plainUses(to.e).map((u): [string, string[], Env] => [u.k, u.path, to.env]));
        }
      }
      return out;
    };
    // whether what a call is given may outlast the run: an action, or a function whose caller decides what it is
    const leavesRun = (f: Expr, env: Env): boolean => {
      if (callee(f, env) || awaitsAt(f, env)) return true;
      for (let n = 0; ;) {
        if (f.k === "member" || f.k === "index") { f = f.o; continue; }
        if (f.k === "use") return true;
        const t = f.k === "id" ? env.lookup(f.name) : undefined; if (!t) return false;
        const v = t.kind === "eq" || t.kind === "value" ? t.val ?? (t.expr && t.env ? { e: t.expr, env: t.env } : undefined) : undefined;
        if (!v) return t.kind === "props" || t.kind === "value";
        if (n++ >= 16) return false;
        f = v.e; env = v.env;   // a name for one: `add = props.onAdd`, `cmd = use Cmd`
      }
    };
    this.leavesRun = leavesRun;
    // AC-1e (2026-12-21) through an equation or a `fn`: what it said before the `await` was computed from the source
    for (const r of this.runs) {
      const told = new Set<Sym>();
      for (const b of r.facts.behind) {
        const t = src(r.env, b.name); if (!t) continue;
        const via = b.reads.find(d => plainReads([{ k: d.k, path: d.path, epoch: 0 }, { k: "()" + d.k, path: [], epoch: 0 }], r.env).some(x => x.t === t && overlapsPath(x.path, d.to)))?.k;
        if (via === undefined || told.has(t)) continue;
        told.add(t);
        const n = b.name; this.line = b.line ?? this.line;
        this.err("STALE_WRITE_BACK", "AC-1e", `${n} := … after an \`await\` takes ${via} as it was before that \`await\`, and ${via} is computed from ${n}: whatever changed ${n} in between (another action, a reload) is overwritten — start from ${n} as it stands at the write and name only what you change (\`${n} := v => …\`, W-6); an id read before finds a row`);
      }
    }
    type Rmw = { t: Sym; name: string; path: string[]; line?: number; s: Stmt; via?: string; beside?: boolean };
    const rmws: Rmw[] = [];
    for (const r of this.runs) {
      for (const w of r.facts.rmw) { const t = src(r.env, w.name); if (t) rmws.push({ t, name: w.name, path: w.path, line: w.line, s: w.s }); }
      for (const c of r.facts.calls) {
        const b = callee(c.f, r.env);
        for (const p of (b && passes.get(b)) ?? []) if (c.reads[p.ix]?.some(d => src(r.env, d.k) === p.t && overlapsPath(d.path, p.path)) && !rmws.some(m => m.s === c.s && m.t === p.t))
          rmws.push({ t: p.t, name: p.t.name, path: p.path, line: c.line, s: c.s, via: b!.name });
      }
    }
    // a functional write counts right, and what the same change read plainly beside it does not: a value computed from that
    // read may not leave the change (given to an action, awaited, stored), where a second click's would be the same
    const applies = (env: Env, w: RunWrite): boolean => w.value.k === "fn" || this.fnValued(w.value, env);
    // the writes an action makes before it awaits
    const targets = (c: RunCall, at: Env) => this.leaves(c.f, this.ownEnv(c.f, at), []).flatMap(l => {
      const a = !l.rest.length && l.e.k === "id" && l.env.lookup(l.e.name);
      return a && (a.kind === "action" || a.kind === "fn") ? [a] : [];
    });
    const firstWrites = (a: Sym, seen: Set<Sym>): [Sym, RunWrite, Env][] => {
      const r = actionRun.get(a); if (!r || seen.has(a)) return []; seen.add(a);
      return [...r.facts.writes.flatMap(w => { const t = w.epoch ? undefined : src(r.env, w.name); return t ? [[t, w, r.env] as [Sym, RunWrite, Env]] : []; }),
        ...r.facts.calls.flatMap(c => c.epoch ? [] : targets(c, r.env).flatMap(b => firstWrites(b, seen)))];
    };
    for (const r of this.runs) {
      const left: { s?: Stmt; t: Sym; path: string[]; epoch: number }[] = r.facts.kept.flatMap(k => plainReads(k.from, r.env).map(d => ({ ...d, s: k.s })));
      for (const c of r.facts.calls) if (c.awaited || leavesRun(c.f, r.env)) for (const from of c.from) left.push(...plainReads(from, r.env));
      if (!left.length) continue;
      const stale = (t: Sym, w: RunWrite, s: Stmt | null, epoch: number) => left.some(d => d.s !== s && d.t === t && d.epoch === epoch && overlapsPath(d.path, w.path));
      for (const w of r.facts.writes) { const t = src(r.env, w.name); if (t && applies(r.env, w) && stale(t, w, w.s, w.epoch) && !rmws.some(m => m.s === w.s)) rmws.push({ t, name: w.name, path: w.path, line: w.line, s: w.s, beside: true }); }
      for (const c of r.facts.calls) {
        const b = callee(c.f, r.env); if (!b) continue;
        for (const [t, w, at] of firstWrites(b, new Set())) if (applies(at, w) && stale(t, w, null, c.epoch) && !rmws.some(m => m.s === c.s && m.t === t)) rmws.push({ t, name: t.name, path: w.path, line: c.line, s: c.s, via: b.name, beside: true });
      }
    }
    // an action that does not await, called in a change that is held, writes in that change: its writes (and those of the
    // actions it calls) are held with it
    const allWrites = (a: Sym, seen = new Set<Sym>()): [Sym, RunWrite][] => {
      const r = actionRun.get(a); if (!r || seen.has(a)) return []; seen.add(a);
      return [...r.facts.writes.flatMap(w => { const t = src(r.env, w.name); return t ? [[t, w] as [Sym, RunWrite]] : []; }), ...r.facts.calls.flatMap(c => { const b = callee(c.f, r.env); return b && !b.awaits ? allWrites(b, seen) : []; })];
    };
    const held = new Map<Sym, RunWrite[]>();
    // the writes a function given as a value makes when it is called: an arrow's run, an action's (with those it calls)
    const runOf = (e: Expr, env: Env) => e.k === "fn" ? this.runs.find(x => x.fn === e) : e.k === "id" && env.lookup(e.name)?.kind === "action" ? actionRun.get(env.lookup(e.name)!) : undefined;
    const givenWrites = (e: Expr, env: Env): [Sym, RunWrite][] => {
      if (e.k === "id") { const t = env.lookup(e.name); return t?.kind === "action" && !t.awaits ? allWrites(t) : []; }
      if (e.k === "fn" && !e.stmts) return tailCalls(e).flatMap(f => f.k === "id" ? givenWrites(f, env) : []);
      const r = runOf(e, env); if (!r) return [];
      return [...r.facts.writes.flatMap(w => { const t = src(r.env, w.name); return t ? [[t, w] as [Sym, RunWrite]] : []; }), ...r.facts.calls.flatMap(c => { const b = callee(c.f, r.env); return b && !b.awaits ? allWrites(b) : []; })];
    };
    // callbacks a JS host is given together may run in one change: one that launches an action that awaits holds the
    // writes of the others (AC-1h, host callbacks)
    for (const g of this.hostGroups) {
      const launching = g.filter(m => this.value(m.e, m.env).awaits || (m.e.k === "fn" && this.awaitingArrows.has(m.e)));
      if (!launching.length) continue;
      for (const m of g) if (launching.length > 1 || !launching.includes(m)) for (const [t, w] of givenWrites(m.e, m.env)) held.set(t, [...(held.get(t) ?? []), w]);
    }
    // G6: a run that writes a source a pending equation reads holds all its writes until the equation settles
    const pend = this.pendingSources();
    const heldBy = new Map<Stmt, [string, string, number]>(), joined = new Set<RunFacts>(), tail = new Set<Stmt>(), firm = new Set<Stmt>([...held.values()].flat().map(w => w.s));   // `tail`: held only when two runs overlap
    type Run = (typeof this.runs)[number];
    const bodies = new Map(this.runs.map(r => [r.stmts, r] as const));
    /** A run and those of the inline actions in it, which are its caller's change too. */
    const withInline = (r: Run): Run[] => [r, ...r.facts.events.flatMap(e => { const x = e.inline && bodies.get(e.inline.body); return x ? withInline(x) : []; })];
    // what a run computes from the value it replaces, for whoever holds it (`counts`)
    for (const r of this.runs) this.ownCounts.set(r.facts, rmws.filter(w => !w.beside && (r.facts.writes.some(x => x.s === w.s) || r.facts.calls.some(c => c.s === w.s))).map(w => [this.placeKey(w.t), ...w.path]));
    this.states.clear();
    // the sources a call of `a` writes or guesses in its caller's change: what two overlapping callers share. A write of an
    // `onFlush` is none (it lands at once), nor is `affects`
    const touches = (a: Sym, seen = new Set<Sym>()): string[] => {
      const r = actionRun.get(a); if (seen.has(a)) return []; seen.add(a);
      return !r ? a.joins ?? [] : withInline(r).flatMap(x => [...x.facts.guessed.map(w => w.name), ...x.facts.writes.flatMap(w => src(x.env, w.name) ? [w.name] : []), ...x.facts.calls.flatMap(c => { const b = callee(c.f, x.env); return b ? touches(b, seen) : []; })]);
    };
    const holding: Parameters<typeof this.cross>[0] = [];
    /** `r` calls `c` in a change that ends later: what the call writes at once waits, or with `late` what it writes after its `await`. */
    const holds = (r: Run, c: RunCall, late: boolean) => {
      const b = callee(c.f, r.env); if (b && actionRun.has(b) && (late || b.awaits)) return;   // it is read as a run of its own
      const s = this.stateOf(c.f, this.ownEnv(c.f, r.env)), who = `${r.self ? `${r.self.name}(…) calls` : "a handler calls"} ${show(c.f)}(…)`, line = c.line ?? this.line;
      for (const p of (late ? s.late : s.moves) ?? []) this.holders.push({ p, who, line });
      const asks = P.asked(s); if (asks.length) holding.push({ c: P.crossing("holds", [[], late ? [] : asks], [[], late ? asks : []], [who, ""]), site: r.env.region, line });
    };
    // (2026-12-22) an action that awaits, called in a larger change. `await save()` is over when the run goes on, unless
    // `save` starts work it does not wait for (`strays`); what it wrote is then the caller's as if written in its place
    const waits = (c: RunCall, env: Env) => awaitsAt(c.f, env) || this.invokedAwaits(c, env);
    const pendingOf = (r: Run): [string, string, number] | undefined => {
      for (const w of r.facts.writes) { const t = src(r.env, w.name); const hit = t && pend.get(t)?.find(([p]) => overlapsPath(p, w.path)); if (hit) return [w.name, hit[1], w.line ?? this.line]; }
    };
    const stray = new Map<RunFacts, boolean>();
    const strays = (r: Run): boolean => {
      const had = stray.get(r.facts); if (had !== undefined) return had;
      stray.set(r.facts, true);   // one that calls itself
      const v = r.facts.inline || !!pendingOf(r) || r.facts.calls.some(c => waits(c, r.env) && !over(c, r.env));
      stray.set(r.facts, v); return v;
    };
    const over = (c: RunCall, env: Env): boolean => {
      const b = c.awaited && callee(c.f, env); if (!b) return false;
      const r = actionRun.get(b); return r ? !strays(r) : !b.strays;
    };
    // what a run writes or guesses before its last `await`, which two runs that overlap share
    const shares = (r: Run): string[] => {
      return [...r.facts.held.map(w => w.name), ...r.facts.guessed.filter(w => w.epoch < r.facts.epochs).map(w => w.name), ...r.facts.events.flatMap(e => {
        const b = e.c && callee(e.c.f, r.env); if (!b) return [];
        return (b.awaits ? e.c!.awaited : e.c!.epoch < r.facts.epochs) ? touches(b) : [];   // what an awaited one it writes last too: where one answer resumes two runs, the first has not ended yet
      })];
    };
    for (const [a, r] of actionRun) { const all = touches(a); if (all.length) a.joins = [...new Set(all)].sort(); if (a.awaits && strays(r)) a.strays = true; }
    /** What goes on in the run beside or after the awaiting call at `i`, or was shared by then: so the call's last writes wait
     *  too. A run that waits for the call ends after it, if only by a moment: enough where one answer resumes two runs.
     *  `firm`: for more work of this run; else for another run that overlaps it. */
    type Larger = { firm: boolean; by: string; line?: number };
    const within = new Map<RunFacts, Larger>();
    const larger = (r: Run, i: number): Larger | undefined => {
      const { events, together, guessed, repeated } = r.facts, { c, inline, at, later } = events[i], epoch = c?.epoch ?? at!, up = within.get(r.facts);
      const so = (firm: boolean): Larger => ({ firm, by: r.self ? `${r.self.name}(…)` : "a handler", line: c?.line ?? (inline as { line?: number }).line });
      const beside = (j: number) => together.some(([a, b]) => a === i && b === j || a === j && b === i);
      const by = (e: number, j: number) => e < epoch || e === epoch && beside(j);
      if (up?.firm || later || pendingOf(r) || !c?.awaited && repeated.has(i)) return so(true);
      if (events.some((y, j) => j !== i && (y.inline ? y.at! > epoch || by(y.at!, j) : !!y.c && waits(y.c, r.env) && (beside(j) || y.c.epoch > epoch || y.c.epoch < epoch && !over(y.c, r.env))))) return so(true);
      if (c?.awaited || up || guessed.some(w => w.epoch <= epoch)) return so(false);
      return events.some((y, j) => {
        if (j === i) return false;
        if (y.w) return !!src(r.env, y.w.name) && by(y.w.epoch, j);
        const b = y.c && callee(y.c.f, r.env); if (!b) return false;
        return touches(b).length > 0 && (b.awaits ? y.c!.epoch < epoch : by(y.c!.epoch, j));
      }) ? so(false) : undefined;
    };
    for (let more = true; more;) {
      more = false;
      for (const r of this.runs) for (const [i, e] of r.facts.events.entries()) {
        const b = e.c && callee(e.c.f, r.env), x = e.inline ? bodies.get(e.inline.body) : b?.awaits ? actionRun.get(b) : undefined; if (!x) continue;
        const had = within.get(x.facts); if (had?.firm) continue;
        const now = larger(r, i); if (now && (!had || now.firm)) { within.set(x.facts, now); more = true; }
      }
    }
    const withinBy = new Map<Stmt, [string, Larger]>();
    for (const r of this.runs) {
      const pendingW = pendingOf(r), up = within.get(r.facts);
      const starts = r.facts.inline || r.facts.calls.some(c => waits(c, r.env) && !over(c, r.env)), launches = starts || !!up?.firm;
      // (2026-12-22) an action that guesses or writes before its last `await`: two runs that overlap share that source, so
      // they are one change, and what the first writes after its work waits for the second's
      const early = (epoch: number) => epoch < r.facts.epochs;
      if (r.action && !launches && !pendingW && shares(r).length) joined.add(r.facts);
      else if (up && !starts && !pendingW) for (const w of r.facts.writes) if (!early(w.epoch)) withinBy.set(w.s, [r.self ? `${r.self.name}(…)` : "This `action { … }`", up]);
      const joins = joined.has(r.facts) || !!up && !launches;
      for (const w of launches || pendingW || joins ? r.facts.writes : r.action ? r.facts.held : []) { const t = src(r.env, w.name); if (t) { if (!launches && pendingW) heldBy.set(w.s, pendingW); (joins && !early(w.epoch) ? tail : firm).add(w.s); held.set(t, [...(held.get(t) ?? []), w]); } }
      for (const c of r.facts.calls) if (launches || joins || (r.action && early(c.epoch))) {
        const b = callee(c.f, r.env);
        if (joins && !early(c.epoch)) tail.add(c.s);
        holds(r, c, false);
        if (b && !b.awaits) for (const [t, w] of allWrites(b)) { (joins && !early(c.epoch) ? tail : firm).add(w.s); held.set(t, [...(held.get(t) ?? []), w]); }
      }
      for (const [i, e] of r.facts.events.entries()) {
        const b = e.c && callee(e.c.f, r.env); if (!e.c || b && actionRun.has(b)) continue;
        const s = this.stateOf(e.c.f, this.ownEnv(e.c.f, r.env)); if ((s.late || P.asked(s).length) && larger(r, i)) holds(r, e.c, true);
      }
    }
    for (const s of firm) tail.delete(s);
    const line0 = this.line;
    for (const [t, ws] of held) for (const w of ws) this.heldAt.push([this.placeKey(t), ...w.path]);
    this.cross(holding, true);
    this.heldAt = P.places([...this.heldAt, ...this.holders.map(h => h.p)]);
    this.countedElsewhere(rmws.map(w => [this.placeKey(w.t), ...w.path]), f => { const b = callee(f.f, f.env); return !!b && actionRun.has(b); });
    const work: Parameters<typeof this.cross>[0] = [];
    // AC-1d. Only a callee's synchronous prefix can write before
    // the caller continues. Resolve aliases at the original call site.
    for (const { facts, env } of this.runs) {
      if (!facts.afterCalls.length && !facts.calls.some(c => c.before || c.prior.length)) continue;
      const told = new Set<string>(), tell = (s: Stmt, t: Sym) => { told.add(`${this.idOf(s)} ${this.placeKey(t)}`); };
      const calls = facts.calls.map(c => targets(c, env));
      const writes = calls.map(as => as.flatMap(a => firstWrites(a, new Set())));
      const writer = (prior: number[], t: Sym, path: string[]) => prior.find(i => writes[i].some(([s,w]) => s === t && overlapsPath(w.path, path)));
      for (const { name, path, latest, s, prior } of facts.afterCalls) {
        const t = src(env, name), i = t && writer(prior, t, path);
        if (i === undefined) continue;
        const by = show(facts.calls[i].f);
        tell(s, t!);
        this.line = s.line ?? line0;
        this.errAt(s, "STALE_OWN_READ", "AC-1d", `${latest ? "latest " : ""}${name} misses the write made by ${by}(…) in this change. Compute the replacement once and pass it to ${by}, then use that same local here.`);
      }
      for (const [i, call] of facts.calls.entries()) {
        const todo = calls[i], visited = new Set<Sym>(), said = new Set<Sym>();
        const read = (t: Sym, path: string[], latest: boolean) => {
          const name = t.name, direct = src(env, name) === t && call.before?.get(name)?.some(w => overlapsPath(w, path));
          if ((!direct && writer(call.prior, t, path) === undefined) || said.has(t)) return;
          said.add(t); tell(call.s, t);
          this.line = call.line ?? line0;
          this.errAt(call.s, "STALE_OWN_READ", "AC-1d", `${show(call.f)}(…) reads ${latest ? "latest " : ""}${name} after this change wrote ${name}. Pass the replacement as an argument or read before the write.`);
        };
        while (todo.length) {
          const a = todo.pop()!;
          if (visited.has(a)) continue;
          visited.add(a);
          const r = actionRun.get(a);
          if (r) {
            for (const { name, path, latest } of r.facts.reads) { const t = src(r.env, name); if (t) read(t, path, latest); }
            for (const c of r.facts.calls) todo.push(...targets(c, r.env));
          } else if (a.fnTail && a.fnEnv) {
            for (const { t, path } of plainReads(plainUses(a.fnTail), a.fnEnv)) read(t, path, false);
            const at = a.fnEnv;
            const latestReads = (x: Expr) => {
              if (x.k === "latest") for (const { t, path } of plainReads(plainUses(x.e), at)) read(t, path, true);
              else if (!["fn", "serverfn", "draft", "pending", "pre", "peek"].includes(x.k)) subExprs(x).forEach(latestReads);
            };
            latestReads(a.fnTail);
          }
        }
      }
      // (2026-12-23) the same through an equation, and where a module, a hook, a record or a context stands between
      const states = facts.calls.map(c => this.stateOf(c.f, this.ownEnv(c.f, env)));
      type Wrote = { p: P.Place; by?: string };
      const wrote = (prior: number[], before?: Map<string, string[][]>): Wrote[] => [
        ...[...before ?? []].flatMap(([n, ps]) => { const t = src(env, n); return t ? ps.map(p => ({ p: [this.placeKey(t), ...p] })) : []; }),
        ...prior.flatMap(i => (states[i].moves ?? []).map(p => ({ p, by: show(facts.calls[i].f) })))];
      const stale = (s: Stmt, ws: Wrote[], read: P.Place[], say: (r: P.Place, n: string, by?: string) => string) => {
        for (const r of read) {
          const w = ws.find(w => P.meets(w.p, r)), id = `${this.idOf(s)} ${r[0]}`; if (!w || told.has(id)) continue;
          told.add(id); this.line = s.line ?? line0;
          this.errAt(s, "STALE_OWN_READ", "AC-1d", say(r, P.placeName(w.p), w.by));
        }
      };
      const crossing = (s: Stmt, line: number | undefined, prior: number[], before: Map<string, string[][]> | undefined, then: [P.Place[], P.Place[]], name: string) => {
        if (!then[0].length && !then[1].length) return;
        const all: [P.Place[], P.Place[], string][] = [[wrote([], before).map(w => w.p), [], "a write"], ...prior.map((i): [P.Place[], P.Place[], string] => [states[i].moves ?? [], P.asked(states[i]), show(facts.calls[i].f) + "(…)"])];
        for (const [at, asks, by] of all) {
          const c = P.crossing("stale", [at, asks], then, [by, name]);
          if (!P.idle(c.first) && !P.met(c) && (P.open(c.first) || P.open(c.then))) work.push({ c, site: env.region, line: line ?? line0, s });   // one that meets here is said here
        }
      };
      for (const x of facts.afterCalls) {
        const { name, path, s, prior, before } = x;
        const own = src(env, name), read = this.placesRead(x, env); if (!read.length) continue;
        crossing(s, s.line, prior, before, [read, []], [name.replace(P.USE, ""), ...path].join("."));
        const shown = [name.replace(P.USE, ""), ...path.slice(0, path.indexOf("*") < 0 ? undefined : path.indexOf("*"))].join(".");
        stale(s, wrote(prior, own ? undefined : before), read, (r, n, by) => `.${shown}`.endsWith(`.${P.placeName(r)}`)
          ? `${shown} is read after this change wrote it${by ? ` (${by}(…))` : ""}: the read sees the value from before the change. Read it before the write (\`let v = ${shown}\`), or use the value you wrote.`
          : `${shown} is computed from ${n}, which this change wrote${by ? ` (${by}(…))` : ""}: it keeps its old value until the change ends. Read it before the write (\`let v = ${shown}\`), or compute it from the value you wrote.`);
      }
      for (const [i, c] of facts.calls.entries()) crossing(c.s, c.line, c.prior, c.before, [states[i].sees ?? [], P.asked(states[i])], show(c.f) + "(…)");
      for (const [i, c] of facts.calls.entries()) stale(c.s, wrote(c.prior, c.before), states[i].sees ?? [], (_, n, by) =>
        `${show(c.f)}(…) reads ${n} after this change wrote it${by ? ` (${by}(…))` : ""}: it sees the value from before the change. Pass it the new value as an argument, make the two one action that computes both, or call it before the write.`);
    }
    // AC-1h (2026-12-23): `set(n + 1)`, where a module, a hook, a record, a context or a prop stands between
    for (const { facts, env } of this.runs) for (const c of facts.calls) {
      const mine = callee(c.f, env), here = !!mine && actionRun.has(mine); if (!c.reads.some(ds => ds.length)) continue;   // here: what it reads by the source's own name is said below
      const f = this.stateOf(c.f, this.ownEnv(c.f, env)), from = (f.from ?? []).filter(P.given); if (!f.puts && !from.length) continue;
      for (const [ix, all] of c.reads.entries()) {
        const ds = here ? all.filter(d => !src(env, d.k)) : all; if (!ds.length) continue;
        const x = P.crossing("lost", [this.heldPuts(f, ix), from], this.valueOf(ds, env), [show(c.f) + "(…)", ds.map(d => [d.k, ...d.path].join("."))[0]], ix);
        if (!P.idle(x.first) && !P.idle(x.then)) work.push({ c: x, site: env.region, line: c.line ?? line0, s: c.s });
      }
    }
    // … and `add(n); bump()`, where bump counts n right and what add was given is not: two items given one id
    for (const { facts, env } of this.runs) for (const pair of facts.together) for (const [i, j] of [pair, [pair[1], pair[0]]]) {
      const a = facts.events[i], b = facts.events[j], s = a.c?.s ?? a.w?.s, by = b.c?.s ?? b.w?.s; if (!s || !by || s === by) continue;
      const f = a.c && this.stateOf(a.c.f, this.ownEnv(a.c.f, env)), own = a.w && src(env, a.w.name);
      const at = f ? this.heldPuts(f) : own && applies(env, a.w!) ? [[this.placeKey(own), ...a.w!.path]].filter(p => this.heldPlace(p)) : [];
      const first: [P.Place[], P.Place[]] = [at.filter(p => !rmws.some(m => m.beside && m.s === s && this.placeKey(m.t) === p[0])), f ? P.asked(f) : []]; if (!first[0].length && !first[1].length) continue;
      const g = b.c && this.stateOf(b.c.f, this.ownEnv(b.c.f, env)), epoch = (b.c ?? b.w)!.epoch, given = b.c ? b.c.awaited || this.takes(b.c.f, env, g!) ? b.c.from.flat() : [] : b.from ?? [];
      const [reads, asks] = this.valueOf(given.filter(d => d.epoch === epoch && d.epoch === (a.c ?? a.w)!.epoch), env);   // one read before an earlier `await`, round a loop, was not read in this change
      const c = P.crossing("beside", first, [[...reads, ...g?.hands ?? []], [...asks, ...g ? P.asked(g) : []]], [a.c ? show(a.c.f) + "(…)" : `${a.w!.name} := …`, b.c ? show(b.c.f) + "(…)" : `${b.w!.name} := …`]);
      if (!P.idle(c.first) && !P.idle(c.then)) work.push({ c, site: env.region, line: s.line ?? line0, s });
    }
    this.cross(work);
    this.line = line0;
    // AC-1h, two sources: `m := n + 1; n := 2` in a change that is held. The run computes what it stores in `m` from a plain
    // read of `n`, and moves `n` in the same change: until that change lands the read sees the committed `n`, so a second run
    // computes `m` from the value the first one already moved on from.
    for (const r of this.runs) {
      const launches = within.has(r.facts) || r.facts.inline || r.facts.calls.some(c => waits(c, r.env) && !over(c, r.env));
      for (const pair of r.facts.together) for (const [i, j] of [pair, [pair[1], pair[0]]]) {
        const m = r.facts.events[i], n = r.facts.events[j];
        if (!m.w || n.inline || !src(r.env, m.w.name) || m.w.s === (n.w?.s ?? n.c!.s)) continue;
        const b = n.c && callee(n.c.f, r.env);
        const moved: [Sym, RunWrite][] = n.w ? [[src(r.env, n.w.name)!, n.w]] : b ? firstWrites(b, new Set()).map(([t, w]) => [t, w]) : [];
        for (const [t, w] of moved) {
          if (!t || rmws.some(x => x.s === m.w!.s && x.t === t)) continue;
          if (rmws.some(x => x.beside && x.t === t && (x.s === w.s || x.s === n.c?.s) && held.get(t)?.some(h => overlapsPath(h.path, x.path)))) continue;   // said below, at the functional write
          // held together: on one path, with a later \`await\` of it, a launch or a pending equation holding them both
          if (!(launches || r.facts.waited.has(pairOf(...pair)) || heldBy.has(m.w.s) || joined.has(r.facts) && m.w.epoch > 0)) continue;
          if (!plainReads(m.from!, r.env).some(d => d.t === t && d.epoch === m.w!.epoch && overlapsPath(d.path, w.path))) continue;
          if (j < i && n.w && m.w.value.k !== "fn" && plainUses(m.w.value).some(u => u.k === n.w!.name && overlapsPath(u.path, w.path))) continue;   // STALE_OWN_READ (AC-1d) says it
          this.line = m.w.line ?? this.line;
          this.errAt(m.w.s, "LOST_UPDATE", "AC-1h", `${m.w.name} := … is computed from ${t.name} as this run reads it, and ${b ? `${b.name}(…)` : "the same run"} writes ${t.name} (line ${w.line ?? n.c?.line}), which is held with the rest of the change until its work ends (AC-1): a second run in between (a second click) reads the committed ${t.name}, not the value this one moved it to, and stores the same ${m.w.name} again — read it as \`latest ${t.name}\` (R-12), the value the held write moves it toward`);
        }
      }
    }
    // where a component gives a function on from its props: what this module's applications give there
    const given = (f: Expr, env: Env): { e: Expr; env: Env }[] => (this.value(f, env).inputs ?? []).flatMap(([region, [key, field, ...rest]]) =>
      key || !field || rest.length || !region.component ? [] : this.apps.filter(a => a.comp === region.component).flatMap(a => a.passed.filter(x => x.field === field)));
    // AC-1c: calling it may launch work that awaits, through what the applications give a prop
    const mayAwait = (e: Expr, env: Env, seen = new Set<object>()): boolean => {
      if (awaitsAt(e, env) || (e.k === "fn" && this.awaitingArrows.has(e))) return true;
      if (e.k === "fn" && !e.stmts) return tailCalls(e).some(f => { if (seen.has(f)) return false; seen.add(f); return mayAwait(f, env, seen); });
      const r = runOf(e, env); if (r) { if (seen.has(r.facts)) return false; seen.add(r.facts); return r.facts.calls.some(c => mayAwait(c.f, r.env, seen)); }
      return given(e, env).some(x => { if (seen.has(x.e)) return false; seen.add(x.e); return mayAwait(x.e, x.env, seen); });
    };
    const propWrites = (e: Expr, env: Env, seen = new Set<object>()): [Sym, RunWrite][] => given(e, env).flatMap(x => { if (seen.has(x.e)) return []; seen.add(x.e); return [...givenWrites(x.e, x.env), ...propWrites(x.e, x.env, seen)]; });
    this.earlyWrites((c, env) => !c.awaited && (awaitsAt(c.f, env) || this.invokedAwaits(c, env)) ? "calls" : !c.awaited && mayAwait(c.f, env) ? "given" : undefined, callee, allWrites, propWrites, pend, src);
    this.startedTogether(runOf, callee, allWrites, src);
    // E-3. A record equation or provision can join otherwise separate writes.
    const plain = new Set<Sym>();
    for (const { facts, env } of this.runs) for (const w of facts.writes) {
      const t = src(env, w.name); if (t && !held.has(t)) plain.add(t);
    }
    if (plain.size && held.size) {
      const coupled = (name: string, e: Expr, env: Env, line: number, provider: boolean) => {
        if (!["rec", "arr", "tpl", "bin"].includes(e.k) || peeksIn(e).length) return;
        const inputs: [Sym, string[]][] = [];
        for (const { k, path } of plainUses(e)) {
          const t = env.lookup(k);
          if (t?.kind === "source") inputs.push([t, path]);
          if (t?.kind === "props" && path.length) {
            for (const app of this.apps) if (app.comp === t.region) for (const arg of app.passed) if (arg.field === path[0] && !peeksIn(arg.e).length) {
              for (const r of plainReads(plainUses(arg.e), arg.env)) inputs.push([r.t, r.path]);
            }
          }
        }
        const a = inputs.find(([t,p]) => held.get(t)?.some(w => overlapsPath(p,w.path)))?.[0].name;
        const b = inputs.find(([t]) => plain.has(t))?.[0].name;
        if (!a || !b) return;
        const fix = provider ? "Provide them in separate contexts" : "Remove an unused equation or compute the fields separately";
        this.advice.push({ code: "COUPLED_WRITES", rule: "E-3", line, msg: `\`${name}\` reads both ${a} and ${b}. While a write to ${a} waits, an independent write to ${b} can wait too, even if nobody reads \`${name}\`. ${fix} if ${b} should show immediately.`, ...(this.opts.file ? { file: this.opts.file } : {}) });
      };
      for (const s of this.eqSyms) if (s.expr && s.env && !this.fnRegions.has(s.region)) coupled(s.name, s.expr, s.env, s.line, false);
      for (const p of this.provisions) if (!p.dflt) coupled("provide " + keyName(p.key), p.e, p.env, p.line ?? line0, true);
    }
    this.listIdentity();
    this.recordKeys();
    this.keptIdentity();
    this.refreshTooEarly();
    this.staleAfterUpdate();
    this.propsAfterAwait();
    this.draftIdentity();
    for (const w of rmws) {
      // beside a functional write, what waits only for an overlapping run counts in that run: another one hands on what was shown
      const by = held.get(w.t)?.find(h => overlapsPath(h.path, w.path) && (!w.beside || !tail.has(h.s) || tail.has(w.s)));
      if (!by) {
        const at = [this.placeKey(w.t), ...w.path], h = !w.beside && !w.via && this.holders.find(h => this.forms(h.p).some(q => P.meets(q, at))); if (!h) continue;
        this.line = w.line ?? this.line;
        this.errAt(w.s, "LOST_UPDATE", "AC-1h", `${h.who} on line ${h.line}, inside a change that ends later, and that writes ${w.name}: the write waits until the change ends (AC-1). Another update can read the old value and overwrite it. Use \`${w.name} := v => …\` and compute the next value from v (W-6).`);
        continue;
      }
      this.line = w.line ?? this.line;
      this.errAt(w.s, "LOST_UPDATE", "AC-1h", w.beside
        ? `${w.via ? `${w.via}(…) writes ${w.name} := … as a function of ${w.name}` : `${w.name} := … is a function of ${w.name}`} as it stands at the write, but a value this run hands on was computed from a plain read of ${w.name}, and ${heldBy.has(by.s) ? `the run's writes are held until ${heldBy.get(by.s)![1]} settles` : `an action holds a write to ${w.name} until its work ends (line ${by.line})`}: while it is held, that read sees the committed value, so a second click computes the same one again (two items given one id) — read it as \`latest ${w.name}\` (R-12), the value the held write moves it toward, or read it inside the function`
        : w.via
        ? `${w.via}(…) is given a value computed from ${w.name} as this run reads it, and writes it to ${w.name}; but an action holds a write to ${w.name} until its work ends (line ${by.line}): while it is held, the read sees the committed value, so this write drops the held one — a lost update when the two overlap (a second click, another action). Hand ${w.via} the change, not the new value: a function it applies with \`${w.name} := f\` (W-6)`
        : heldBy.has(by.s) ? (([ws, eq, sl]) => `A second click can overwrite the first change to ${w.name}. Writing ${ws} on line ${sl} starts ${eq.includes("{await …}") ? "the view read" : "the pending equation"} ${eq}, so ${w.name} can still show its old value. Use \`${w.name} := v => …\` and compute the next value from v (W-6).`)(heldBy.get(by.s)!)
        : withinBy.has(by.s) ? (([a, l]) => `${a} runs inside a larger change: ${l.by} starts it on line ${l.line}, and that change ends later than this. So the write to ${w.name} on line ${by.line} can wait, and the next run reads the old value and overwrites it. Use \`${w.name} := v => …\` and compute the next value from v (W-6).`)(withinBy.get(by.s)!)
        : tail.has(by.s) ? `Two runs of an action that overlap land together when it guesses or writes before its \`await\` (AC-1), so the write to ${w.name} on line ${by.line} can wait for another run, and the next one reads the old value and overwrites it. Use \`${w.name} := v => …\` and compute the next value from v (W-6).`
        : `An action holds a write to ${w.name} on line ${by.line}. Another update can read the old value and overwrite that change. Use \`${w.name} := v => …\` and compute the next value from v (W-6).`);
    }
    // obligations: a run some read-modify-write overlaps calls what it was given; what is given there may not await
    const nowaitAt = new Map<Sym, Set<number>>();
    let seen = new Set<object>();
    let capture: { awaits: boolean; needs: [Region, string[]][] } | null = null;   // a provision's members, for its component's signature
    const oblige = (e: Expr, env: Env, line: number | undefined, what: string, why: string, rest: string[] = []): void => {
      if (rest.length && e.k === "rec") { const f = recField(e.fields, rest[0]); if (f) return oblige(f, env, line, what, why, rest.slice(1)); }
      if (!rest.length && e.k === "id") {                                                   // an action of this module: by what it calls
        const t = env.lookup(e.name), r = t?.kind === "action" ? actionRun.get(t) : undefined;
        if (r && !seen.has(r.facts)) { seen.add(r.facts); for (const c of r.facts.calls) if (!awaitsAt(c.f, r.env)) oblige(c.f, r.env, line, what, why); }
      }
      if (!rest.length && e.k === "fn" && e.stmts) {
        if (seen.has(e)) return; seen.add(e);
        const r = this.runs.find(x => x.fn === e);
        for (const c of r?.facts.calls ?? []) if (!awaitsAt(c.f, r!.env)) oblige(c.f, r!.env, line, what, why);
      }
      if (!rest.length && e.k === "id") {
        const t = env.lookup(e.name);
        if (t?.paramOf?.kind === "action" && t.paramIx !== undefined && actionRun.get(t.paramOf)) {
          const ixs = nowaitAt.get(t.paramOf) ?? new Set(); nowaitAt.set(t.paramOf, ixs);
          if (!ixs.has(t.paramIx)) { ixs.add(t.paramIx); t.paramOf.nowait = [...ixs].sort((a, b) => a - b); paramSites(t.paramOf); }
          return;
        }
      }
      // a closure awaits where what it calls does: `k => save(k)`
      const tails = !rest.length && e.k === "fn" && !e.stmts && !seen.has(e) ? tailsOf(e) : [], inner = e.k === "fn" ? this.ownEnv(e.body, env) : env; if (tails.length) seen.add(e);
      for (const c of tails) if (!awaitsAt(c.f, inner)) oblige(c.f, inner, line, what, why);
      const said = V.project(this.value(e, env), rest), v = said.awaits || !tails.some(c => awaitsAt(c.f, inner)) && !(e.k === "fn" && this.awaitingArrows.has(e)) ? said : { ...said, awaits: true };
      if (capture) { if (v.awaits) capture.awaits = true; else capture.needs.push(...(v.inputs ?? [])); return; }
      if (v.awaits) { this.line = line ?? this.line; this.err("LOST_UPDATE", "AC-1h", `${what} is given an action that awaits, but ${why}: launching it holds those writes until its work ends (AC-1), and while they are held a read sees the committed value — the read-modify-write drops them (a lost update). Give an action that does not await here, or write functionally there (\`x := v => …\`, W-6), reading it with \`latest x\` where the run needs its value`); return; }
      for (const [region, path] of v.inputs ?? []) this.nowaitNeeded.push({ site: region, path, line: line ?? this.line });
    };
    const paramSites = (a: Sym) => {
      const todo: [Expr, Env, number | undefined, number][] = [];
      for (const r of this.runs) for (const c of r.facts.calls) if (callee(c.f, r.env) === a) for (const ix of a.nowait ?? []) if (c.args[ix]) todo.push([c.args[ix], r.env, c.line, ix]);
      const at = actionRun.get(a)?.facts.writes[0]?.line;
      for (const [e, env, line, ix] of todo) oblige(e, env, line, `${a.name}(…)'s argument ${ix + 1}`, `${a.name} calls it in a run whose writes a read-modify-write overlaps (line ${at ?? "?"})`);
    };
    const rmwOver = (r: (typeof this.runs)[number]) => r.facts.writes.find(w => { const t = src(r.env, w.name); return !!t && rmws.some(m => m.t === t && overlapsPath(m.path, w.path)); });
    for (const r of this.runs) {
      const w = rmwOver(r); if (!w) continue;
      for (const c of r.facts.calls) if (!awaitsAt(c.f, r.env)) oblige(c.f, r.env, c.line, show(c.f), `this run writes ${w.name} (line ${w.line}), which a read-modify-write also writes`);
    }
    // an imported action's obligations, at this module's calls
    for (const r of this.runs) for (const c of r.facts.calls) { const b = callee(c.f, r.env); if (b?.nowait && !actionRun.has(b)) for (const ix of b.nowait) if (c.args[ix])
      oblige(c.args[ix], r.env, c.line, `${b.name}(…)'s argument ${ix + 1}`, `${b.name} calls it in a run whose writes may be held (its signature: \`nowait\`)`); }
    // a component's obligations, where it is applied
    for (const a of this.apps) for (const path of a.comp.sig?.nowait ?? []) this.nowaitNeeded.push({ site: a.comp, path, line: a.line });
    const visited = new Set<string>();
    for (let i = 0; i < this.nowaitNeeded.length; i++) {
      const { site, path, line } = this.nowaitNeeded[i];
      const id = JSON.stringify([site.id, path]);
      if (visited.has(id)) continue;
      visited.add(id);
      const [key, ...pick] = path;
      const comp = site.component;
      if (key) {                                                                             // a context's member: the provision above the reader
        const what = [key.split("#").pop(), ...pick].join("."), why = "a reader calls it in a run whose writes a read-modify-write overlaps";
        const provider = this.providerOf(site, key);
        if (provider) {
          if (provider.sig?.providedAwaits?.some(p => matchesActionPath(p, path))) { this.line = line; this.err("LOST_UPDATE", "AC-1h", `${what} is provided an action that awaits by the component around it, but ${why}: launching it holds those writes until its work ends (AC-1), and while they are held a read sees the committed value — the read-modify-write drops them (a lost update). Provide an action that does not await here, or write functionally there (\`x := v => …\`, W-6)`); }
          for (const p of this.provisions) if (p.key === key && p.env.region === provider) oblige(p.e, p.env, line, what, why, pick);
          for (const [from, to] of provider.sig?.forwards ?? []) {                         // what it provides there is what it was given
            if (from.length > path.length || !from.every((k, j) => k === path[j] || k === "*" || path[j] === "*")) continue;
            const target = [...to, ...path.slice(from.length)];
            if (!to[0]) this.nowaitNeeded.push({ site: provider, path: target, line });
            else for (const a of this.apps) if (a.comp === provider) this.nowaitNeeded.push({ site: a.site, path: target, line: a.line });
          }
          continue;
        }
        // no provision above it in its component: the context's default, and the component's applications, which find the
        // provision above each of them (across modules by its signature, MO-3)
        for (const p of this.provisions) if (p.key === key && p.dflt) oblige(p.e, p.env, line, what, why, pick);
        for (const s of this.rootEnv!.vars.values()) if (s.ctx?.key === key && V.project(s.value ?? {}, pick).awaits) { this.line = line; this.err("LOST_UPDATE", "AC-1h", `${what} defaults to an action that awaits, but ${why}: launching it holds those writes until its work ends (AC-1) — the read-modify-write drops them (a lost update). Write functionally there (\`x := v => …\`, W-6)`); }
        if (!comp) continue;
        const paths = this.nowaits.get(comp) ?? [];
        if (!paths.some(p => p.length === path.length && p.every((k, j) => k === path[j]))) paths.push(path);
        this.nowaits.set(comp, paths);
        for (const a of this.apps) if (a.comp === comp) this.nowaitNeeded.push({ site: a.site, path, line: a.line });
        continue;
      }
      if (!comp) continue;
      const paths = this.nowaits.get(comp) ?? [];
      if (!paths.some(p => p.length === path.length && p.every((k, j) => k === path[j]))) paths.push(path);
      this.nowaits.set(comp, paths);
      for (const a of this.apps) if (a.comp === comp) for (const arg of a.passed) if (arg.field === "*" || pick[0] === "*" || arg.field === pick[0])
        oblige(arg.e, arg.env, a.line, `<${a.tag}> props.${pick.join(".")}`, `${a.tag} calls it in a run whose writes a read-modify-write overlaps`, arg.field === "*" ? pick : pick.slice(1));
    }
    // a component's provisions, for its signature (MO-3): the members that await, and those that are what it was given
    const members = (v: V.Value, depth = 0): string[][] => [[], ...(depth < 8 ? V.members(v).flatMap(([k, f]) => members(f, depth + 1).map(p => [k, ...p])) : [])];
    for (const p of this.provisions) {
      const G = p.env.region; if (p.dflt || !this.compSyms.has(G)) continue;
      for (const at of members(this.value(p.e, p.env))) {
        capture = { awaits: false, needs: [] }; seen = new Set();
        oblige(p.e, p.env, undefined, "", "", at);
        const { awaits, needs } = capture; capture = null;
        if (awaits) { const xs = this.provAwaits.get(G) ?? []; xs.push([p.key, ...at]); this.provAwaits.set(G, xs); continue; }
        for (const [region, to] of needs) if (region.component === G || to[0]) {
          const xs = this.provForwards.get(G) ?? [];
          if (!xs.some(([f, t]) => JSON.stringify([f, t]) === JSON.stringify([[p.key, ...at], to]))) xs.push([[p.key, ...at], to]);
          this.provForwards.set(G, xs);
        }
      }
    }
    this.freezing(false);
    this.line = line0;
  }

  /** RG-2e: whether a component has a prop of its own named `key`: its declared type says so, or its body reads it. */
  private namesKey(s: Sym | undefined): boolean {
    if (s?.kind !== "comp") return false;
    if (s.compRegion?.sig?.props.key) return true;
    const d = s.comp; if (!d) return false;
    if (d.propsType && tyFields(d.propsType)?.some(([k]) => k === "key")) return true;
    const reads = (v: unknown): boolean => !!v && typeof v === "object" && ((v as Expr).k === "member" && (v as { p: string }).p === "key" && (v as { o: Expr }).o.k === "id" && (v as { o: { name: string } }).o.name === d.props || Object.values(v).some(reads));
    return reads(d.decls) || reads(d.view);
  }
  /** 2026-12-16, advice: a plain write an action holds while its work runs. A declared `action` says its body is one change
   *  (AC-1), and a write before an `await` in it lands only when the body ends — often not what a `busy := true`, an
   *  `error := ""` or an `open := false` was for. Never an error: a write that must land with the rest is what an action is
   *  for. An inferred action's own writes are HELD_WRITE (AC-1c); one a pending equation awaits on (`id := 2`, then its
   *  prefetch) starts the work, and one the run guesses too shows at once: both are left alone. */
  private earlyWrites(waits: (c: RunCall, env: Env) => "calls" | "given" | undefined, callee: (f: Expr, env: Env) => Sym | undefined, allWrites: (a: Sym) => [Sym, RunWrite][], propWrites: (f: Expr, env: Env) => [Sym, RunWrite][], pend: Map<Sym, [string[], string][]>, src: (env: Env, n: string) => Sym | undefined) {
    const never = this.neverShown();
    for (const r of this.runs) {
      const told = new Set(r.facts.guessed.map(g => src(r.env, g.name))), events = r.facts.events;
      const launch = new Map<number, string>();                                        // what starts work that awaits, in the same change
      const launcher = (x: RunEvent): string | undefined => {
        if (x.inline) return "an inline `action` that awaits";
        const how = x.c && waits(x.c, r.env);
        return how && (how === "calls" ? `${show(x.c!.f)}(…), an action that awaits` : `${show(x.c!.f)}(…), which starts an action that awaits where this component is used`);
      };
      if (!r.inferred) for (const [a, b] of r.facts.together) { const la = launcher(events[a]), lb = launcher(events[b]); if (lb && !launch.has(a)) launch.set(a, lb); if (la && !launch.has(b)) launch.set(b, la); }
      events.forEach((ev, ix) => {
        if (ev.inline) return;
        const waited = ev.held && r.action && !r.inferred, by = launch.get(ix); if (!waited && !by) return;
        if (!waited && (ev.w?.epoch ?? ev.c!.epoch) > 0) return;
        const b = ev.c && callee(ev.c.f, r.env);
        const prop = ev.c && !b ? propWrites(ev.c.f, r.env) : [];                      // what the parent writes when this component tells it
        for (const [t, w] of ev.w ? [[src(r.env, ev.w.name), ev.w] as const] : b && !b.awaits ? allWrites(b) : prop) {
          if (!t || told.has(t) || never.has(t) || this.shownLive(t) || pend.get(t)?.some(([p]) => overlapsPath(p, w.path))) continue;
          told.add(t);
          const n = t.name, f = ev.c && show(ev.c.f), what = b ? `${b.name}(…) writes ${n}` : f ? `${f}(…) writes ${n} where this component is used, and` : `${n} := …`;
          this.advice.push({ code: "WRITE_BEFORE_AWAIT", rule: "AC-1c", line: (ev.w ?? ev.c!).line ?? this.line,
            msg: `${what} ${waited ? "comes before an `await` in this action, so it shows" : `is in one change with ${by}, so it shows`} only when that work ends (AC-1), however long it takes. ${f && !b
              ? `To show it now and keep it, \`onFlush(() => { ${f}(…) })\` (EF-8); if it is meant to land with the result, call it after the last \`await\`.`
              : `To show it now and keep it, \`onFlush(() => { ${n} := … })\` (EF-8); to show it now while the work runs, add \`guess ${n} := …\` beside it (AC-3), and this write is what stays; if it is meant to land with the result, write it after the last \`await\`, beside what it waits for.`}`,
            ...(this.opts.file ? { file: this.opts.file } : {}) });
        }
      });
    }
  }
  /** AC-1n (2026-12-21), advice: one run that starts two actions that await, or one of them again on each turn of a loop. They
   *  are one change (W-3, AC-1), so the answer of the first shows when the last has ended; one that shows nothing itself holds
   *  the others. Exact: only calls one path makes with no `await` between them, whose answers are dropped. Two that may write or
   *  guess one value before their `await` are one change however they are started (H-2), so the fix would not help them:
   *  `WRITE_BEFORE_AWAIT` says what to do about such a write. A key of a record is a value of its own: `rows[i].saving` with
   *  another `i` is another one. The crate's `started_together`. */
  private startedTogether(runOf: (e: Expr, env: Env) => Checker["runs"][number] | undefined, callee: (f: Expr, env: Env) => Sym | undefined, allWrites: (a: Sym) => [Sym, RunWrite][], src: (env: Env, n: string) => Sym | undefined) {
    type Early = { s: Sym; w: RunWrite };
    // the action that awaits which a call starts: whether what it does after an `await` shows (a plain write, or a call that
    // lets the caller write), and what it writes or guesses before that
    const launched = (f: Expr, env: Env): { shows: boolean; early: Early[] } | undefined => {
      const r = runOf(f, env);
      if (!r?.action || !r.facts.awaits) return undefined;
      const { env: renv, facts } = r;
      const writes = facts.writes.some(w => w.epoch > 0 && src(renv, w.name));
      const tells = () => facts.calls.some(c => {
        if (!c.epoch || c.awaited) return false;
        const b = callee(c.f, renv); if (b) return !b.awaits && allWrites(b).length > 0;
        // a callback it was given: a prop, a context's member, a parameter
        return c.f.k === "id" && renv.lookup(c.f.name)?.paramIx !== undefined || !!this.value(c.f, renv).inputs?.length;
      });
      return { shows: writes || tells(), early: [...facts.held, ...facts.guessed].flatMap(w => { const s = src(renv, w.name); return s ? [{ s, w }] : []; }) };
    };
    type Launch = { f: Expr; args: Expr[]; line?: number; again: boolean; shows: boolean; early: Early[]; turns: number[]; arms: Stmt[][] };
    const told = new Set<Expr>();
    for (const r of this.runs) {
      const { events, repeated, together } = r.facts;
      const starts = events.map(({ c }, ix): Launch[] => {
        if (!c?.alone || c.awaited) return [];
        const l = launched(c.f, r.env); if (l) return [{ f: c.f, args: c.args, line: c.line, again: repeated.has(ix), ...l, turns: c.turns, arms: c.arms }];
        const g = c.args[0]; if (c.f.k !== "member" || c.f.p !== "forEach" || !g) return [];   // `ids.forEach(id => { ask(id) })` starts one for each item
        const each = (f: Expr, env: Env, line: number | undefined, args: Expr[], turns: number[]): Launch[] => { const l = launched(f, env); return l ? [{ f, args, line, again: true, ...l, turns, arms: c.arms }] : []; };
        if (g.k !== "fn") return each(g, r.env, c.line, [], [0, 1]);          // the callback itself: given the item and its index
        if (!g.stmts) {
          if (g.body.k !== "call") return [];
          const { args } = g.body, turns = args.flatMap((a, i) => { const ns = new Set<string>(); freeNames(a, new Set(), ns); return g.params.some(p => ns.has(p)) ? [i] : []; });
          return tailCalls(g).flatMap(f => each(f, r.env, c.line, args, turns));
        }
        const inner = runOf(g, r.env);
        return inner ? inner.facts.calls.filter(x => x.alone && !x.awaited && !x.epoch && !x.arms.length).flatMap(x => each(x.f, inner.env, x.line, x.args, x.params.flatMap((p, i) => p.length ? [i] : []))) : [];
      });
      // one path makes both: one stands in every `if` the other does. Two under tests of their own may exclude each other.
      const within = (a: Stmt[][], b: Stmt[][]) => b.every((x, i) => a[i] === x);
      // Two keys no turn or call gives twice, as far as is told here: two names, or two constants an action is given for them.
      const given = (l: Launch, w: RunWrite, i: number) => { const [of, is] = w.keys[i], a = is && of.length ? l.args[of[0]] : undefined; return a?.k === "lit" ? a : undefined; };
      const two = (a: Launch, x: Early, b: Launch, y: Early) => x.s !== y.s || x.w.path.slice(0, y.w.path.length).some((k, i) => {
        const h = y.w.path[i]; if (k !== "*" || h !== "*") return k !== h && k !== "*" && h !== "*";
        const m = given(a, x.w, i), n = given(b, y.w, i); return !!m && !!n && JSON.stringify(m.v) !== JSON.stringify(n.v);
      });
      const apart = (a: Launch, b: Launch) => (a.shows || b.shows) && (within(a.arms, b.arms) || within(b.arms, a.arms)) && a.early.every(x => b.early.every(y => two(a, x, b, y)));
      const turned = (l: Launch) => l.again && l.shows && l.early.every(({ w }) => w.keys.some(([of]) => of.some(p => l.turns.includes(p))));
      const met = new Set<Launch>();
      for (const xs of starts) for (const x of xs) if (turned(x) || xs.some(y => y !== x && apart(x, y))) met.add(x);
      for (const [a, b] of together) for (const x of starts[a]) for (const y of starts[b]) if (apart(x, y)) { met.add(x); met.add(y); }
      const held = starts.flat().filter(x => met.has(x)); if (!held.length || held.every(l => told.has(l.f))) continue;
      held.forEach(l => told.add(l.f));
      const [one, ...rest] = held, name = show(one.f), lines = rest.map(l => String(l.line)).filter((l, i, all) => l !== all[i - 1]), last = lines.pop();
      const others = rest.length === 1 ? `${show(rest[0].f)}(…) on line ${last}` : lines.length ? `the actions on lines ${lines.join(", ")} and ${last}` : `the actions on line ${last}`;
      const [what, both, read] = rest.length
        ? [`${name}(…) starts in one run with ${others}, so they are one change: what each does after its \`await\` shows only when the last one has ended (AC-1).`, `\`await Promise.all([${held.map(l => `${show(l.f)}(…)`).join(", ")}])\``, "write one equation for each read (`x = await …`)"]
        : [`${name}(…) starts again on each turn, all in one run, so the calls are one change: what each does after its \`await\` shows only when the last one has ended (AC-1).`, "`await Promise.all(…)` over the calls", "give each item a component with its own equation (`x = await …`)"];
      // a constant and a local are what they were when the callback runs
      const later = held.some(l => l.args.some(a => a.k !== "lit" && !(a.k === "id" && !r.env.lookup(a.name))));
      const bind = later ? `, with what it is given bound before: \`let v = …; onFlush(() => { ${name}(v) })\`` : `: \`onFlush(() => { ${name}(…) })\``;
      this.advice.push({ code: "STARTED_TOGETHER", rule: "AC-1n", line: one.line ?? this.line,
        msg: `${what} To show each as it ends, start each in an instant of its own${bind} (EF-8). If they belong together, say so: ${both}, or one action. If it only loads something, ${read} instead.`,
        ...(this.opts.file ? { file: this.opts.file } : {}) });
    }
  }
  private declared = new Map<Sym, string>();                                              // the type a source or an action's parameter is declared with
  private updated = new Map<Expr, Sym>();                                                 // W-6: a function written to a whole source, and that source
  private writtenAt: { t: Sym; e: Expr; env: Env }[] = [];                                // each write of a whole source
  /** SC-2d: what is at `path` under `e`: a record or a list, a primitive, or undefined where nothing here says. */
  private sortOf(e: Expr, env: Env, path: TStep[] = [], depth = 0): "object" | "scalar" | undefined {
    if (depth > 16) return undefined;
    const at = (x: Expr, p: TStep[], n = env) => this.sortOf(x, n, p, depth + 1);
    const ofType = (t0: string | undefined): "object" | "scalar" | undefined => {
      const there = (x: string | undefined) => { const n = this.namedTy(x), ms = n === undefined ? [] : tyMembers(n, true); return ms.length === 1 ? this.namedTy(ms[0]) : n; };   // `User | null`: a User, where there is one
      let t = there(t0);
      for (const s of path) t = t === undefined ? undefined : there(tyStep(t, s));
      return t === undefined ? undefined : tyScalar(t) ? "scalar" : tyFields(t) || tyStep(t, "elem") !== undefined ? "object" : undefined;
    };
    const first = (xs: Iterable<() => "object" | "scalar" | undefined>) => { for (const x of xs) { const r = x(); if (r) return r; } return undefined; };
    const ofSource = (s: Sym) => this.declared.has(s) ? ofType(this.declared.get(s)) : first((s.writes ?? []).filter(w => !w.path && w.e.k !== "fn").map(w => () => at(w.e, path, w.env)));
    switch (e.k) {
      case "lit": return path.length || e.v === null || e.v === undefined ? undefined : "scalar";
      case "tpl": case "un": case "pending": return path.length ? undefined : "scalar";
      case "bin": return ["??", "||", "&&"].includes(e.op) ? (e.op === "&&" ? undefined : at(e.l, path)) ?? at(e.r, path) : path.length ? undefined : "scalar";
      case "if": return at(e.t, path) ?? at(e.f, path);
      case "peek": case "latest": case "catch": return at(e.e, path);
      case "await": { const t = e.e.k === "call" && e.e.f.k === "id" ? env.lookup(e.e.f.name)?.answerTy : undefined; return ofType(t && (promisePayload(t) ?? t)); }
      case "arr": return !path.length ? "object" : path[0] === "elem" ? first(e.items.map(x => () => x.k === "spread" ? at(x.e, path) : at(x, path.slice(1)))) : undefined;
      case "rec": { if (!path.length) return "object"; const s = path[0], f = typeof s === "object" ? this.fieldOf(e, s.field) : undefined; return f && at(f, path.slice(1)); }
      case "member": return e.p === "length" && !path.length ? "scalar" : at(e.o, [{ field: e.p }, ...path]);
      case "index": { const k = litKey(e.i); return at(e.o, [(e.i.k === "lit" && typeof e.i.v === "number") || k === undefined ? "elem" : { field: k }, ...path]); }
      case "call": {
        if (e.f.k === "member") return SAME_ITEMS.has(e.f.p) ? at(e.f.o, path) : ONE_ITEM.has(e.f.p) ? at(e.f.o, ["elem", ...path]) : undefined;
        return e.f.k === "id" ? ofType(env.lookup(e.f.name)?.answerTy) : undefined;
      }
      case "id": {
        const s = env.lookup(e.name); if (!s) return undefined;
        if (s.kind === "source") return ofSource(s);
        if (s.kind === "props") return ofType(this.compSyms.get(s.region)?.comp?.propsType);
        const t = this.declared.get(s) ?? s.retTy; if (t !== undefined) return ofType(t);
        const row = s.rowOf ?? s.iterOf; if (row) return at(row.e, ["elem", ...path], row.env);
        const v = s.val ?? (s.kind === "eq" && s.expr && s.env ? { e: s.expr, env: s.env } : undefined); if (v) return at(v.e, path, v.env);
        const w = s.ofFn && this.updated.get(s.ofFn); if (w) return s.paramIx ? undefined : ofSource(w);
        if (s.ofFn) return s.paramIx ? undefined : first((s.srcs ?? []).map(x => () => at(x.e, ["elem", ...path], x.env)));
        return first((s.paramOf?.callArgs ?? []).filter(a => a.ix === s.paramIx).map(a => () => at(a.e, path, a.env)));
      }
      default: return undefined;
    }
  }
  /** SC-2d: the name a record was read from: `row`, `row.owner`, `rows[0]`, `rows.find(…)`. */
  private recordRoot(e: Expr, env: Env): Sym | undefined {
    for (;;) {
      if (e.k === "member" || e.k === "index") e = e.o;
      else if (e.k === "peek" || e.k === "latest" || e.k === "catch") e = e.e;
      else if (e.k === "call" && e.f.k === "member" && (SAME_ITEMS.has(e.f.p) || ONE_ITEM.has(e.f.p))) e = e.f.o;
      else return e.k === "id" ? env.lookup(e.name) : undefined;
    }
  }
  /** SC-2d: the names a name's record comes through in its run, itself first: the local it was taken from, the list a
   *  loop or a callback goes through. */
  private recordVia(s: Sym | undefined, out = new Set<Sym>()): Set<Sym> {
    if (!s || out.has(s)) return out;
    out.add(s);
    if (s.kind === "source" || s.kind === "eq") return out;
    this.recordVia(s.ofFn && this.updated.get(s.ofFn), out);
    for (const x of [s.val, s.iterOf, s.rowOf, ...(s.srcs ?? [])]) if (x) this.recordVia(this.recordRoot(x.e, x.env), out);
    return out;
  }
  // ST-4b. Wait for all whole writes and local component applications.
  private stateful = new Set<Region>();
  private lists: { xs: Expr; env: Env; line: number; region?: Region; factory?: Sym }[] = [];
  private listIdentity() {
    if (!this.lists.length) return;
    const work = [...this.stateful], owners = new Set<Region>();
    while (work.length) {
      const r = work.pop()!;
      if (owners.has(r)) continue;
      owners.add(r);
      if (r.isComponentRoot) work.push(...r.appSites);
      else if (r.parent && !this.fnRegions.has(r)) work.push(r.parent);
    }
    for (const { xs, env, line, region, factory } of this.lists) {
      const r = region ?? factory?.fnEnv?.region;
      if (!r || (factory && this.fnRegions.get(r) !== factory) || !owners.has(r)) continue;
      const s = this.unkeyedRecords(xs, env);
      if (!s) continue;
      const decl = (s.kind === "eq" ? "" : "source ") + s.name + " key id " + (s.kind === "eq" || s.question ? "=" : ":=") + " …";
      this.line = line;
      this.err("UNSTABLE_LIST_IDENTITY", "ST-4b", `for … in ${s.name}: replacing records can reset this row's local state. Declare \`${decl}\`, using a unique, stable field of each record in place of \`id\``);
    }
  }
  private unkeyedRecords(xs: Expr, env: Env): Sym | undefined {
    const selects = (e: Expr, name: string): boolean => {
      if (e.k === "id") return e.name === name;
      if (e.k === "fn" && !e.stmts) return !!e.params[0] && selects(e.body, e.params[0]);
      if (e.k !== "call") return false;
      if (e.f.k === "member" && ["filter", "slice", "toSorted", "toReversed"].includes(e.f.p)) return selects(e.f.o, name);
      return e.f.k === "id" && e.f.name === "filter" && !!e.args[0] && selects(e.args[0], name);
    };
    const seen = new Set<Sym>(), path: TStep[] = ["elem"], original = xs;
    for (;;) {
      if (xs.k === "member") { path.unshift({ field: xs.p }); xs = xs.o; continue; }
      if (xs.k === "call" && xs.f.k === "member" && SAME_ITEMS.has(xs.f.p)) { xs = xs.f.o; continue; }
      if (xs.k === "call" && xs.f.k === "id" && xs.f.name === "filter" && xs.args.length) { xs = xs.args[0]; continue; }
      if (xs.k !== "id") return;
      const s = env.lookup(xs.name);
      if (!s || seen.has(s) || s.rowKey !== undefined) return;
      if (s.mapsRecords) return xs === original ? undefined : s;
      seen.add(s);
      const records = this.sortOf(xs, env, path) === "object";
      if (s.kind === "source" && this.writtenAt.some(({ t, e }) => t === s && !selects(e, s.name))) {
        const rebuilt = this.writtenAt.some(({ t, e, env }) => {
          if (t !== s) return false;
          const body = e.k === "fn" ? e.body : e;
          return mapsIntoRecords(body) || body.k === "arr" && this.sortOf(body, env, path) === "object";
        });
        return records || rebuilt ? s : undefined;
      }
      if (!s.expr || !s.env) return;
      xs = s.expr; env = s.env;
      if (["arr", "await", "catch", "if"].includes(xs.k)) {
        const objects = records || this.sortOf(xs, env, path) === "object";
        return objects && (s.question || !this.constant(s)) ? s : undefined;
      }
      if (mapsIntoRecords(xs)) return s;
    }
  }
  /** SC-2d (2026-12-16), advice: a record an action keeps is a copy, never the object a source holds, so comparing the two
   *  with `==`, `!=`, `indexOf`, `lastIndexOf` or `includes` answers the same whichever record it is. Told where one side is
   *  a kept name (or a source a kept record was written to), the other is not read from that same name, and what is
   *  compared is known to be a record: ids, strings and `row == null` are compared as before. */
  private keys: { e: Expr; tag: string; env: Env; line?: number }[] = [];                  // RG-2e: each component's `key`
  /** RG-2e: a component's `key` is compared, so it is no record and no list. What a source holds is one object to the
   *  compiled page however often the program replaces it, so a record there says nothing about which one it is. One whose
   *  type nothing here says is refused when it is read (`componentKey`). */
  private recordKeys() {
    for (const { e, tag, env, line } of this.keys) if (this.sortOf(e, env) === "object") {
      this.line = line ?? this.line;
      const of = show(e), path = /^[\w.[\]]+$/.test(of);
      this.err("KEY_NOT_SCALAR", "RG-2e", `<${tag} key={${of}}>: a component's \`key\` is compared, and ${of} is a ${e.k === "arr" ? "list" : "record"}: one put in its place is the same object to the page, which would keep the component it had — give it what tells one from another, a string or a number: ${path ? `\`key={${of}.id}\`` : "`key={user.id}`, or a string of several, `key={`${a}-${b}`}`"}`);
    }
  }
  // ---- EF-5a: what undoes a registration is kept by the program, or taken by the effect's run it was made in
  // (compile/cleanup.ts). What is refused is a position that certainly drops one nothing took.
  /** A value the program drops (a statement, or a local no one names again: its name), one written to a place, or a function
   *  whose answer its caller drops; `taken`: an effect's run is there to take what it acquires. */
  private releaseDrops: { e: Expr; env: Env; taken: boolean; line: number; how: "answer" | { local?: string } | { to: string } }[] = [];
  /** Closures that run where they are written: given to what calls them during the call, or a local only called. */
  private runsNow = new Set<Expr>();
  /** \`usedLater\`: for a \`let\`, whether the rest of its block reads its name, dead copies not counting (\`copiesUsed\`). */
  private releaseStmt(s: Stmt, rest: Stmt[], env: Env, ctx: Ctx, usedLater: boolean): void {
    const taken = !!ctx.apply && !ctx.later, drop = (e: Expr, how: { local?: string } | { to: string }) => { this.releaseDrops.push({ e, env, taken, line: this.line, how }); };
    if (s.k === "expr") drop(s.e, {});
    else if (s.k === "write" || s.k === "optimistic") drop(s.e, { to: s.target.path.reduce<string>((t, p) => typeof p === "string" ? `${t}.${p}` : `${t}[${show(p)}]`, s.target.name) });
    else if (s.k === "let") {
      if (ctx.apply && s.e.k === "fn" && rest.every(x => onlyCalled(x, s.name))) this.runsNow.add(s.e);
      // A chain of dead copies is still a dropped handle (\`copiesUsed\`).
      if (!usedLater && s.e.k !== "id") drop(s.e, { local: s.name });
    }
  }
  /** The parts of `e` that may be its answer and leave something nothing undoes. An action answers what its body returns. */
  private looseIn(e: Expr, env: Env, taken: boolean, depth: number, out: Expr[]): Expr[] {
    if (depth > 6) return out;
    const part = (x: Expr, taken: boolean) => this.looseIn(x, env, taken, depth, out);
    if (e.k === "if") { part(e.t, taken); part(e.f, taken); }
    else if (e.k === "bin" && ["&&", "||", "??"].includes(e.op)) { part(e.l, taken); part(e.r, taken); }
    else if (e.k === "await") part(e.e, false);
    else if (e.k === "catch") { part(e.e, taken); part(e.alt, taken); }
    else if (e.k === "call") {
      const action = this.value(e.f, env).effect === "action", p = methodCallee(e.f)?.p;
      // an action's body is its own: nothing around the call has what it acquired
      if (looseValue(this.value(e, env), taken && !action) || (p === "map" || p === "flatMap") && e.args[0] && this.answersLoose(e.args[0], env, taken, depth + 1)
        || action && this.answersLoose(e.f, env, false, depth + 1)) out.push(e);
    } else if (e.k !== "lit" && e.k !== "fn" && looseValue(this.value(e, env), taken)) out.push(e);
    return out;
  }
  /** Whether calling `f`, a closure, an action of this module or another function value, answers something to undo. */
  private answersLoose(f: Expr, env: Env, taken: boolean, depth: number): boolean {
    const action = f.k === "id" ? env.lookup(f.name)?.actDecl : undefined;
    if (action) return this.returned(action.body, false, depth).length > 0;
    if (f.k === "fn") return this.returned(f.stmts ?? f.body, taken, depth).length > 0;
    const r = this.value(f, env).result; return !!r && looseValue(r, false);
  }
  /** What a body answers that undoes something: an exported action's, for its signature. */
  private releasedBy(body: Stmt[], depth: number): V.Value {
    return this.returned(body, false, depth).reduce<V.Value>((out, e) => V.join(out, this.releaseIn(e, this.nodes.get(e)!.env, depth)), {});
  }
  /** What `e`, found by `looseIn`, undoes: the value's own, or what the action it calls answers. */
  private releaseIn(e: Expr, env: Env, depth: number): V.Value {
    const action = e.k === "call" && e.f.k === "id" ? env.lookup(e.f.name)?.actDecl : undefined;
    return action ? this.releasedBy(action.body, depth + 1) : undoes(this.value(e, env));
  }
  /** What a body answers of it: its expression, or each of its `return`s. */
  private returned(body: Expr | Stmt[], taken: boolean, depth: number): Expr[] {
    const out: Expr[] = [], one = (e: Expr) => { const at = this.nodes.get(e); if (at) this.looseIn(e, at.env, taken, depth, out); };
    if (!Array.isArray(body)) { one(body); return out; }
    const go = (ss: Stmt[]): void => { for (const s of ss) {
      if (s.k === "return" && s.e) one(s.e);
      else if (s.k === "sif") { go(s.t); go(s.f); }
      else if (s.k === "for") go(s.body);
      else if (s.k === "try") { go(s.body); go(s.handler ?? []); go(s.fin ?? []); }
      else if (s.k === "action") go(s.body);
    } };
    go(body); return out;
  }
  // EF-3a. Declared actions return promises, including actions with no await.
  // Synchronous block arrows also have action effects, so check the binding.
  private promisedCleanup(e: Expr): boolean {
    const todo = [e], seen = new Set<Sym>();
    while (todo.length) {
      const x = todo.pop()!, env = this.nodes.get(x)?.env;
      if (!env) continue;
      if (x.k === "id") {
        const s = env.lookup(x.name);
        if (s?.kind === "value" && s.val && !seen.has(s)) { seen.add(s); todo.push(s.val.e); }
      } else if (x.k === "if") todo.push(x.t, x.f);
      else if (x.k === "arr") for (const i of x.items) todo.push(i);
      else if (x.k === "rec") for (const f of x.fields) todo.push("spread" in f ? f.spread : f.v);
      else if (x.k === "bin" && ["&&", "||", "??"].includes(x.op)) {
        if (x.op !== "&&") todo.push(x.l);
        todo.push(x.r);
      } else if (x.k === "call" && (this.value(x, env).promise?.length || this.value(x.f, env).local?.some(i => {
        const k = this.locals[i]; return "kind" in k && k.kind === "action";
      }))) return true;
    }
    return false;
  }

  /** Once every statement is read. */
  private releasesDropped(): void {
    const line0 = this.line, done = new Set<Expr>();
    for (const { e, env, taken, line, how } of [...this.releaseDrops, ...this.handlers.map(h => ({ e: h.h, env: h.env, taken: false, line: h.line, how: "answer" as const }))]) {
      if (done.has(e)) continue;
      done.add(e); this.line = line;
      let found: Expr[], why = "the closure answers it to a caller that drops it";
      if (how === "answer") {
        found = e.k === "fn" ? this.returned(e.stmts ?? e.body, taken, 0) : [];
        if (e.k !== "fn" && this.answersLoose(e, env, false, 0)) this.errAt(e, "DISPOSER_DROPPED", "EF-5a", `${show(e)} answers the function that undoes it (its declaration: \`() => void\`), and what it answers is dropped where it is given: call it in an effect, from a closure written there, \`() => ${show(e)}(…)\`, or keep what it answers and call it when the region ends`);
      } else if ("to" in how) {
        // what is in a record or a list is kept
        for (const x of this.looseIn(e, env, false, 0, [])) if (this.releaseIn(x, env, 0).disposer) {
          const what = show(x), [first, name] = x.k === "id" ? ["", what] : [`let release = ${what}; `, "release"];
          this.errAt(x, "RELEASE_AS_UPDATER", "W-6", `\`${how.to} := …\` is given a function, and a write applies a function to the value there now: ${what} would be undone at once, and ${how.to} would keep what that answers, nothing — write a function that answers the release, \`${first}${how.to} := () => ${name}\``);
        }
        continue;
      } else {
        found = this.looseIn(e, env, taken, 0, []).filter(x => x.k === "call");
        why = how.local === undefined ? "the call is a statement, and what it answers is dropped" : `\`${how.local}\` is never used after it is bound`;
      }
      for (const x of found) {
        this.line = this.nodes.get(x)?.line ?? this.line;
        const n = x.k === "call" ? `${show(x.f)}(…)` : show(x);
        this.errAt(x, "DISPOSER_DROPPED", "EF-5a", `${n} answers the function that undoes it (its declaration: \`() => void\`), and ${why}: what it set up — a listener, a subscription, a timer — then outlives the component — keep it and call it when the region ends: in \`effect () { let stop = ${n}; return () => { stop() } }\`, or from the handler that ends it`);
      }
    }
    this.line = line0;
  }
  /** SC-2e: data a component was given, read by a run after it waited: the props may describe another entity by then, or
   *  nothing. An action called after the wait is read as part of it. */
  private propsAfterAwait() {
    const said = new Set<Expr>(), late = new Set<(typeof this.runs)[number]>();
    const of = new Map(this.runs.filter(r => r.self?.kind === "action").map(r => [r.self!, r]));
    const handed: { f: Expr; taken: Map<string, boolean>; env: Env; aliases: Set<string> }[] = [];
    const given = (root: string, env: Env, aliases: Set<string>) => { const s = env.lookup(root); return aliases.has(root) || !!s && (this.ofProps(s) || this.narrowedHere(env, root, s)); };
    for (const later of [false, true]) for (const r of later ? late : this.runs) {
      const k = kept(r.stmts, r.bound, n => !!r.env.lookup(n), later), aliases = propsAliases(r.stmts, r.env);   // 2026-12-17: `let p = props` names the props, which a run keeps live
      if (!later) for (const h of k.handed) handed.push({ ...h, env: r.env, aliases });
      for (const { e, bound: bound0 } of k.late) {
        const bound = new Set([...bound0].filter(n => !aliases.has(n)));
        const reads = new Map<string, Expr>(), calls = (x: Expr) => {
          const callee = x.k === "call" && x.f.k === "id" && !bound.has(x.f.name) ? of.get(r.env.lookup(x.f.name)!) : undefined;
          if (callee) late.add(callee);
          if (x.k !== "fn") subExprs(x).forEach(y => calls(y as Expr));
        };
        calls(e);
        this.expired(e, r.stmts, later, said);
        effectReads(e, bound, reads, { isFn: x => this.fnValued(x, r.env), isSource: () => false });
        for (const [path, at] of reads) {
          const root = path.split(".")[0], s = r.env.lookup(root);
          if (said.has(at) || !given(root, r.env, aliases)) continue;
          said.add(at); this.line = this.nodes.get(at)?.line ?? this.line;
          const what = s && this.narrowedHere(r.env, root, s) ? `, which \`{if ${root} { … }}\` narrows here: ${root} may hold another entity by then (the branch stays open while it does), or be gone` : ": the component may have been given another entity by then, or be gone";
          this.errAt(at, "PROP_AFTER_AWAIT", "SC-2e", `${later ? "this runs after a caller's `await` and" : "after an `await`, this"} reads ${path}${what}, and the work would go on with the wrong one. Take it before the \`await\`${later ? " and pass it" : ""}, \`let ${path.split(".").at(-1)}${path.includes(".") ? "" : "0"} = ${path}\`; if what it is at that moment is what you mean, say so: \`peek(${path})\``);
        }
      }
    }
    // a closure the run hands on, run later, that sends what the run took beside what the props say then
    for (const { f, taken, env, aliases } of handed) {
      if (f.k !== "fn" || this.runsNow.has(f)) continue;
      const free = new Set<string>(); freeNames(f, new Set(), free);
      const took = [...free].find(n => taken.get(n) || /^\$\d+$/.test(n) && !!env.lookup(n));
      if (took === undefined) continue;
      const bound = new Set([...[...taken.keys()].filter(n => !aliases.has(n)), ...f.params]), exprs: Expr[] = [];
      if (!f.stmts) exprs.push(f.body);
      else {
        const walk = (ss: Stmt[]): void => { for (const x of ss) switch (x.k) {
          case "let": bound.add(x.name); exprs.push(x.e); break;
          case "expr": case "throw": exprs.push(x.e); break;
          case "return": if (x.e) exprs.push(x.e); break;
          case "write": case "optimistic": x.target.path.forEach(p => { if (typeof p !== "string") exprs.push(p); }); exprs.push(x.e); break;
          case "sif": exprs.push(x.c); walk(x.t); walk(x.f); break;
          case "for": exprs.push(x.e); bound.add(x.name); walk(x.body); break;
          case "try": walk(x.body); if (x.handler) walk(x.handler); if (x.fin) walk(x.fin); break;
          case "action": walk(x.body); break;
        } };
        walk(f.stmts);
      }
      for (const e of exprs) {
        const reads = new Map<string, Expr>();
        effectReads(e, bound, reads, { isFn: x => this.fnValued(x, env), isSource: () => false });
        for (const [path, at] of reads) {
          if (said.has(at) || !given(path.split(".")[0], env, aliases)) continue;
          said.add(at); this.line = this.nodes.get(at)?.line ?? this.line;
          const name = path.includes(".") ? path.split(".").at(-1) : path + "0";
          this.errAt(at, "PROP_AFTER_AWAIT", "SC-2e", `this closure runs later, after the run that made it, and reads ${path} beside ${took}, which the run took as it made the closure: by then ${path} may be another entity's, or gone, and ${took} would be sent as that one's. Take it with ${took}, \`let ${name} = ${path}\` before the closure, and use ${name} in it; if what it is when the closure runs is what you mean, say so: \`peek(${path})\``);
        }
      }
    }
  }
  /** RG-1c, SC-2e: whether `name`, read in `env`, is the value a `{if name { … }}` around it narrows. */
  private narrowedHere(env: Env, name: string, s: Sym): boolean {
    for (let at: Env | null = env; at; at = at.parent) {
      if (this.narrowings.some(n => n.env === at && n.name === name && n.s === s)) return true;
      if (at.vars.has(name)) return false;
    }
    return false;
  }
  /** SC-4a: what steers an event's dispatch, called on a parameter in an expression that runs after a wait. */
  private expired(e: Expr, run: Stmt[], later: boolean, said: Set<Expr>) {
    const inner = new Set<unknown>();                                                      // the parameter of a closure the run makes is another event's
    const fns = (x: unknown): void => { if (!x || typeof x !== "object") return; if ((x as { k?: string }).k === "fn") inner.add(x); Object.values(x).forEach(fns); };
    fns(run);
    const go = (x: Expr): void => {
      const m = x.k === "call" ? methodCallee(x.f) : undefined, at = this.nodes.get(x);
      if (m && at && EVENT_CONTROLS.includes(m.p) && !said.has(x)) {
        const root = m.o.k === "id" ? m.o.name : fieldPath(m.o)?.root;
        for (let s = root === undefined ? undefined : at.env.lookup(root), i = 0; s && i < 32; i++) {
          if (s.paramIx !== undefined) {
            if (!(s.ofFn && inner.has(s.ofFn))) {
              said.add(x); this.line = at.line;
              const [why, when] = later ? ["this runs after a caller's `await`", "before that `await`"] : ["after an `await`", "before the `await`"];
              this.errAt(x, "EXPIRED_EVENT_FIELD", "SC-4a", `${why}, ${show(m.o)}.${m.p}() does nothing: by then the browser has sent the event on and done its own part, a form submitted, a link followed. Call it ${when}; if the answer decides, prevent it first and do that part yourself afterwards`);
            }
            break;
          }
          s = s.val?.e.k === "id" ? s.val.env.lookup(s.val.e.name) : undefined;
        }
      }
      subExprs(x).forEach(go);
    };
    go(e);
  }
  private ofProps(s: Sym, seen = new Set<Sym>()): boolean {
    if (s.kind === "props") return true;
    if (s.kind !== "eq" || !s.carriedExpr || s.foreign !== undefined && !s.viaField || seen.has(s)) return false;
    seen.add(s);
    const { e, env } = s.carriedExpr, reads = new Set<string>();
    if (e.k === "use") return false;
    readsOutsidePeek(e, reads);
    return [...reads].some(n => { const t = env.lookup(n); return !!t && this.ofProps(t, seen); });
  }
  private keptIdentity() {
    const sites = new Set<Expr>(), params = new Map<Sym | Expr, Set<string>>();
    for (const r of this.runs) {
      const k = r.kept, me = r.self ?? r.fn;
      for (const s of k.sites) if (s.k === "let" || s.k === "for") sites.add(s.e);
      if (me && k.params.size) params.set(me, new Set([...(params.get(me) ?? []), ...k.params]));
      for (const [f, ns] of k.fns) params.set(f, new Set([...(params.get(f) ?? []), ...ns]));
    }
    if (!sites.size && !params.size) return;
    /** Whether a kept name's value came from a source, a prop or a caller: an answer, or a record made here, is no copy. */
    const held = (e: Expr, env: Env, depth = 0): boolean => {
      if (depth > 16) return false;
      const root = e.k === "if" || e.k === "bin" ? undefined : this.recordRoot(e, env);
      if (!root) return e.k === "if" ? held(e.t, env, depth + 1) || held(e.f, env, depth + 1) : e.k === "bin" ? held(e.l, env, depth + 1) || held(e.r, env, depth + 1) : false;
      if (root.kind !== "value") return root.kind === "source" || root.kind === "eq" || root.kind === "props";
      const from = root.val ?? root.iterOf ?? root.rowOf; return from ? held(from.e, from.env, depth + 1) : !!(root.paramOf || root.ofFn);
    };
    const isKept = (s: Sym): boolean => s.kind !== "value" ? false
      : s.val ?? s.iterOf ? sites.has((s.val ?? s.iterOf)!.e) && held((s.val ?? s.iterOf)!.e, (s.val ?? s.iterOf)!.env)
      : !!params.get((s.paramOf ?? s.ofFn)!)?.has(s.name);
    const fielded = new Set<Sym>();                                                        // a field of it is read somewhere: a record
    for (const [e, n] of this.nodes) if (e.k === "member" && e.o.k === "id" && !VALUE_MEMBERS.has(e.p)) { const s = n.env.lookup(e.o.name); if (s) fielded.add(s); }
    const sort = (e: Expr, env: Env) => this.sortOf(e, env) ?? (e.k === "id" && fielded.has(env.lookup(e.name)!) ? "object" : undefined);
    // the sources a kept record is written to, whole or in a list: what they hold is that copy
    const stored = new Map<Sym, Sym>();
    const gives = (e: Expr, env: Env): Expr[] => {
      if (e.k === "arr") return e.items.flatMap(x => gives(x, env));
      if (e.k === "if") return [...gives(e.t, env), ...gives(e.f, env)];
      if (e.k === "fn") return e.stmts ? [] : gives(e.body, env);
      if (e.k === "call" && e.f.k === "member" && e.f.p === "concat") return e.args.flatMap(a => gives(a, env));
      return e.k === "id" ? [e] : [];
    };
    for (const w of this.writtenAt) for (const g of gives(w.e, w.env)) {
      const at = this.nodes.get(g)?.env ?? w.env, s = at.lookup((g as { name: string }).name);
      if (s && !stored.has(w.t) && isKept(s) && sort(g, at) === "object") stored.set(w.t, s);
    }
    const line0 = this.line;
    for (const [e, n] of this.nodes) {
      const m = e.k === "call" && e.f.k === "member" && ["includes", "indexOf", "lastIndexOf"].includes(e.f.p) && e.args.length ? { o: e.f.o, p: e.f.p, x: e.args[0] } : undefined;
      if (!m && !(e.k === "bin" && (e.op === "==" || e.op === "!="))) continue;
      const [a, b] = m ? [m.o, m.x] : [(e as { l: Expr }).l, (e as { r: Expr }).r], env = n.env;
      const sa = m ? this.sortOf(a, env, ["elem"]) : sort(a, env), sb = sort(b, env);
      if (sa === "scalar" || sb === "scalar" || (sa ?? sb) !== "object" || [a, b].some(x => x.k === "lit") || (m && this.sortOf(a, env) === "scalar")) continue;
      const ra = this.recordRoot(a, env), rb = this.recordRoot(b, env); if (!ra || !rb) continue;
      const va = this.recordVia(ra), vb = this.recordVia(rb);
      if ([...va].some(s => s.kind === "value" && vb.has(s))) continue;
      const own = [rb, ra].find(isKept), into = own ? undefined : [rb, ra].find(s => stored.has(s));
      if (!own && (!into || (into === ra ? vb : va).has(into))) continue;
      const by = own ?? stored.get(into!)!, text = m ? `${show(a)}.${m.p}(${show(b)})` : show(e);
      const instead = m ? `\`${show(a)}.${m.p === "includes" ? "some" : m.p === "indexOf" ? "findIndex" : "findLastIndex"}(x => x.id == ${show(b)}.id)\`` : `\`${show(a)}.id ${(e as { op: string }).op} ${show(b)}.id\``;
      const [was, code] = [m ? m.p === "includes" ? "is `false`" : "is `-1`" : (e as { op: string }).op === "==" ? "is `false`" : "is `true`", "KEPT_IDENTITY"];
      this.line = n.line;
      this.advice.push({ code, rule: "SC-2d", line: n.line,
        msg: `\`${text}\` compares records by identity, and ${into ? `${into.name} holds the copy an action wrote there (${by.name})` : `${by.name} is a copy`}: ${by.name} is read after an \`await\`, or by a closure that runs later, so the action keeps the record as it was when it took it, and a copy is never the object a source holds. The comparison ${was} for every record. Compare what names the record instead: ${instead}, or the field that is its key.`,
        ...(this.opts.file ? { file: this.opts.file } : {}) });
    }
    this.line = line0;
  }
  /** AC-1h: a call that runs a function it is given, now (its value says so, MO-3a), launches what that function
   *  launches: `runNow(save)` holds the writes of the run that calls it when `save` awaits. */
  private invokedAwaits(c: RunCall, env: Env): boolean {
    const f = this.value(c.f, env);
    if (!f.result && !f.adapters) return false;
    return !!V.invoke(f, c.args.map(a => this.value(a, env)), "sync").effects.awaits;
  }
  /** AC-1c, AC-1d, AC-1e over one imperative run (ref/src/infer.ts); its AC-1h facts are kept for `lostUpdates`. */
  private runChecks(stmts: Stmt[], action: boolean, bound: string[], inferred = false, o: RunOpts & { env?: Env; self?: Sym; fn?: Expr } = {}, env0?: Env) {
    const { env: envOpt, self, fn, ...opts } = o; const env = envOpt ?? env0; const facts = runFacts();
    const keeps = env && kept(stmts, bound, n => !!env.lookup(n));
    if (env) this.runs.push({ no: this.runs.length, facts, env, action, inferred, self, fn, stmts, bound, kept: keeps!, line: this.line });
    // Keep the expression in its original scope. Only the run analysis needs a statement site.
    const body: Stmt[] = fn?.k === "fn" && !fn.stmts ? [{ k: "expr", e: fn.body, line: this.line }] : stmts;
    const found = runFindings(body, action, bound, inferred, { ...opts, facts, source: n => env?.lookup(n)?.kind === "source", sure: n => { const t = env?.lookup(n); return t?.kind === "action" && !t.rejects?.size; } });
    if (keeps?.deep || found.some(f => f.code === "ANALYSIS_TOO_DEEP")) this.err("ANALYSIS_TOO_DEEP", "CP-9b", "this body is too deeply nested for the checker to follow what its locals hold: loops in loops are read again on each turn of the outer one — move the inner loops into an action of their own");
    for (const f of found) {
      if (f.code === "STALE_CAPTURE") { this.err("STALE_CAPTURE", "AC-1g", `${f.name} := … after an \`await\` writes ${f.via}, which is not the server's: ${f.name} is the server's answer, and after the \`await\` it takes only what the server answered, plain arguments (an id, a title, an index) and its own value at the write (\`${f.name} := rs => …\`, finding rows there by id). A row passed in, or read from a source before the \`await\` or after it, is what the screen showed, and may be stale by now (a rename accepted, a reload, an earlier write declined, a write another action holds) — when the answer alone doesn't say where a row is now, re-ask the answers it left and joined (\`refresh\`)`); continue; }
      if (f.code === "HELD_WRITE") this.err("HELD_WRITE", "AC-1c", `${f.name} := … comes before an \`await\` in a body that is an action because it writes and awaits (AC-1b), so it is held until the body ends (AC-1): for state that shows while the work runs, \`guess ${f.name} := …\` (a source with a question, ST-5c); for a reset that lands now, \`onFlush(() => { ${f.name} := … })\` (EF-8); to hold it on purpose, declare the action (\`action name() { … }\`); or write it after the \`await\``);
      // AC-1e through a closure that runs at the write: it is functional already, or a list method's callback
      else if (f.code === "STALE_WRITE_BACK" && f.via !== undefined) this.err("STALE_WRITE_BACK", "AC-1e", `${f.name} := … after an \`await\` puts back ${f.via ? `\`${f.via}\`` : `a value of ${f.name}`}, read from ${f.name} before that \`await\`: whatever changed there in between (another action, a reload) is overwritten — start from the value as it stands at the write and name only what you change (\`${f.name} := xs => xs.map(x => x.id === id ? { ...x, done: true } : x)\`, W-6); an id read before finds the row. To put an old value back only where nothing changed, name the value it replaces: \`${f.name} := v => v === "" ? old : v\``);
      else if (f.code === "STALE_WRITE_BACK") this.err("STALE_WRITE_BACK", "AC-1e", `${f.name} := … after an \`await\` is computed from ${f.name} as it was read before that \`await\`: whatever changed ${f.name} in between (another action, a reload) is overwritten — write functionally (\`${f.name} := v => …\`, W-6), which applies to ${f.name} as it stands at the write, or guess it (\`guess\`, AC-3) and let the answer replace the guess`);
      else if (f.code !== "STALE_OWN_READ") continue;
      else if (f.via === "latest") this.err("STALE_OWN_READ", "AC-1d", `latest ${f.name} misses this change's earlier write to ${f.name}. It includes writes held by other changes (R-12). Keep the new value in a local and read it directly (\`let v = …; ${f.name} := v\`).`);
      else this.err("STALE_OWN_READ", "AC-1d", `${f.name} is read after this change wrote it: the read sees the committed value, not the write (W-4) — keep the value you wrote in a local (\`let v = …; ${f.name} := v\`) and read that, or write functionally (\`${f.name} := v => …\`, W-6)`);
    }
  }

  // Inferred handlers only. A named action can share its caller's hold.
  // Do not speculate about control flow or a call that could start work.
  private checkGuessWork(body: Stmt[], env: Env) {
    let first: Extract<Stmt, { k: "optimistic" }> | undefined;
    for (const s of body) {
      if (s.k === "optimistic") { first ??= s; continue; }
      if (s.k === "let" && this.simpleRead(s.e)) continue;
      if (s.k === "expr" && s.e.k === "call" && s.e.f.k === "id" && !env.lookup(s.e.f.name) &&
          (s.e.f.name === "onFlush" || s.e.f.name === "onSettled") && s.e.args.length === 1 && s.e.args[0].k === "fn") continue;
      return;
    }
    if (first) this.advice.push({ code: "GUESS_WITHOUT_WORK", rule: "AC-1b", line: first.line ?? this.line,
      msg: `This handler guesses \`${first.target.name}\` without an await, refresh or separate action call. The guess ends with its hold. Start the work it anticipates, or use a plain write for a lasting change to a source.`,
      ...(this.opts.file ? { file: this.opts.file } : {}) });
  }
  /** AC-7 (2026-12-22), advice: a `try` that waits for nothing and drops the promise of a JS call: what follows runs before
   *  the work is done, and its `catch` never sees a refusal. Silent where another statement calls something: the `catch` may be
   *  for that. A call declared `rejects(…)` is `REJECTION_DROPPED`. The crate's `catch_without_await`. */
  private catchWithoutAwait(body: Stmt[], env: Env) {
    if (firstAwait(body)) return;
    const calls = (e: Expr): boolean => e.k === "call" || e.k !== "fn" && subExprs(e).some(calls);
    let first: { f: string; line?: number } | undefined;
    for (const s of body) {
      if (s.k === "expr" && s.to === undefined && s.e.k === "call" && s.e.f.k === "id") {
        const t = env.lookup(s.e.f.name);
        if (t?.kind !== "import" || !t.io || !t.returnsPromise || t.rejectsDeclared) return;
        first ??= { f: t.name, line: s.line };
      } else if (s.k !== "write" && s.k !== "optimistic" && s.k !== "let" || calls(s.e)) return;
    }
    if (first) this.advice.push({ code: "CATCH_WITHOUT_AWAIT", rule: "AC-7", line: first.line ?? this.line,
      msg: `\`${first.f}(…)\` answers a promise, and nothing in this \`try\` waits for it: what follows runs before the work is done, and a refusal never reaches the \`catch\`. Write \`await ${first.f}(…)\`, or move the call out of the \`try\` if nothing depends on it.`,
      ...(this.opts.file ? { file: this.opts.file } : {}) });
  }
  /** AC-4 (2026-12-23), advice: a run asks a question again before the work it follows is done: `save(x); refresh list`,
   *  where nobody waits for `save`, and `refresh list; await save(x)`. What comes back is the old answer. Silent where the
   *  run asks again later. The crate's `refresh_too_early`. */
  private refreshTooEarly() {
    type Step = { k: "drop" | "wait" | "ask"; name: string; line?: number; at: Stmt[][] };
    /** What a call is named, if what it does takes time and changes something. */
    const work = (e: Expr, env: Env, drop: boolean): string | undefined => {
      if (e.k !== "call") return;
      const t = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
      if (t?.kind === "import" ? t.io && t.returnsPromise && !(drop && t.rejectsDeclared) : t?.kind === "server" ? t.io : (e.f.k === "id" || fieldPath(e.f)) && this.value(e.f, env).awaits) return show(e.f);
    };
    for (const r of this.runs) {
      const steps: Step[] = [];
      const go = (ss: Stmt[], up: Stmt[][]): void => {
        const at = [...up, ss];
        for (const s of ss) {
          const e = s.k === "expr" || s.k === "let" || s.k === "write" || s.k === "optimistic" || s.k === "return" ? s.e : undefined;
          if (s.k === "refresh") steps.push({ k: "ask", name: s.name, line: s.line, at });
          else if (stmtAwait(s)) { const x = e?.k === "catch" ? e.e : e; steps.push({ k: "wait", name: x?.k === "await" ? work(x.e, r.env, false) ?? "" : "", at }); }
          else if (e && (s.k === "expr" || s.k === "let")) { const name = work(e, r.env, true); if (name) steps.push({ k: "drop", name, at }); }
          if (s.k === "sif") { go(s.t, at); go(s.f, at); }
          else if (s.k === "for") go(s.body, at);
          else if (s.k === "try") { go(s.body, at); if (s.handler) go(s.handler, at); if (s.fin) go(s.fin, at); }
        }
      };
      go(r.stmts, []);
      steps.forEach((q, i) => {
        if (q.k !== "ask" || steps.some((x, j) => j > i && x.k === "ask" && (x.name === q.name || ["import", "fn", "server"].includes(r.env.lookup(x.name)?.kind ?? "")))) return;   // AC-4a: a function asks for all that calls it
        const before = steps.slice(0, i), last = before.map(x => x.k).lastIndexOf("wait");
        const started = before.slice(last + 1).find(x => x.k === "drop" && q.at.includes(x.at.at(-1)!));
        const next = before.some(x => x.k !== "ask") ? undefined : steps.slice(i + 1).find(x => x.k !== "ask");
        const msg = started ? `\`refresh ${q.name}\` asks again before \`${started.name}(…)\` is done: nothing here waits for it, so the answer that comes back is the old one. Write \`await ${started.name}(…)\` before the \`refresh\``
          : next?.k === "wait" && next.name && next.at.includes(q.at.at(-1)!) ? `\`refresh ${q.name}\` asks again before \`${next.name}(…)\` has changed anything, and nothing asks after it: the page keeps the old answer. Write the \`refresh\` after the \`await\``
          : undefined;
        if (msg) this.advice.push({ code: "REFRESH_TOO_EARLY", rule: "AC-4", line: q.line ?? this.line, msg, ...(this.opts.file ? { file: this.opts.file } : {}) });
      });
    }
  }
  /** AC-4b: the declared JS functions a run of `n` calls, through the functions of this module and what the signatures of
   *  others say: the questions (`*`: something not read here), and what those commands may put out of date. */
  private rowsIn(n: unknown, env: Env): Rows {
    const out = noRows(), calls = new Set<Sym>();
    this.callsIn(n, env, out, calls);
    for (const g of calls) addRows(out, this.askedRows(g));
    return out;
  }
  /** What `n` asks by itself, and the functions it calls. */
  private callsIn(n: unknown, env: Env, out: Rows, calls: Set<Sym>): void {
    if (Array.isArray(n)) { for (const x of n) this.callsIn(x, env, out, calls); return; }
    if (!n || typeof n !== "object") return;
    const e = n as Expr;
    if (e.k === "call") {
      const r = rootOf(e.f), g = r.k === "id" ? env.lookup(r.name) : undefined;
      if (e.f.k !== "id") { if (r.k === "use" || g?.kind === "props" || g?.kind === "import") out.asks.add("*"); }
      else if (g && g.kind !== "errclass") calls.add(g);
    }
    for (const v of Object.values(n)) this.callsIn(v, env, out, calls);
  }
  private readonly rowsOf = new Map<Sym, Rows>();
  /** The rows of a function and of all it calls, found once for each: functions that call one another have the same. No
   *  recursion from one to the next, since a chain of them may be longer than the stack (CP-9b). */
  private askedRows(g: Sym): Rows {
    type At = { g: Sym; own: Rows; calls: Sym[]; next: number; index: number; low: number };
    const met = new Map<Sym, At>(), path: At[] = [], open: At[] = [];
    const enter = (g: Sym) => {
      const own = noRows(), calls = new Set<Sym>();
      if (g.row && !g.io) own.asks.add(g.row);
      for (const k of g.asks ?? []) own.asks.add(k);
      for (const k of g.updates ?? []) own.updates.add(k);
      if (g.row || g.asks) { /* its row says it all */ }
      else if (g.fnTail && g.fnEnv) this.callsIn(g.fnTail, g.fnEnv, own, calls);
      else if (g.serverBody) this.callsIn(g.serverBody.body, g.serverBody.env, own, calls);
      else own.asks.add("*");
      const at = { g, own, calls: [...calls], next: 0, index: met.size, low: met.size };
      met.set(g, at); path.push(at); open.push(at);
    };
    if (!this.rowsOf.has(g)) enter(g);
    while (path.length) {
      const at = path.at(-1)!;
      if (at.next < at.calls.length) {
        const c = at.calls[at.next++], known = this.rowsOf.get(c), on = met.get(c);
        if (known) addRows(at.own, known); else if (on) at.low = Math.min(at.low, on.index); else enter(c);
        continue;
      }
      path.pop();
      const by = path.at(-1);
      if (at.low < at.index) { by!.low = Math.min(by!.low, at.low); continue; }
      const group = open.splice(open.lastIndexOf(at));
      for (const x of group) { addRows(at.own, x.own); this.rowsOf.set(x.g, at.own); }
      if (by) addRows(by.own, at.own);
    }
    return this.rowsOf.get(g)!;
  }
  private exportedAsked(s: Sym) {
    const { asks, updates } = this.askedRows(s);
    return { ...([...asks].some(k => k !== "*") && { asks: [...asks].sort() }), ...(updates.size && { updates: [...updates].sort() }) };
  }
  /** What to refresh here for the declared function `row`: itself, or a function of the module's scope that asks it. */
  private asker(row: string, env: Env): string | undefined {
    const found: string[] = [];
    for (let at: Env | null = env; at; at = at.parent) for (const [n, s] of at.vars) if (["import", "fn", "server"].includes(s.kind) && !s.instantiating && env.lookup(n) === s) {
      if (s.row === row) return n;
      if (!s.row && this.askedRows(s).asks.has(row)) found.push(n);
    }
    return found.sort()[0];
  }
  /** AC-4b: what a run calls of the props of its component, what it puts out of date and what it asks again. */
  private doesOf(r: Pick<(typeof this.runs)[number], "fn" | "stmts" | "env" | "bound" | "line">, answers: Answers): Does {
    const out = noDoes(), asked: Sym[] = [], wrote = new Set<Sym>(), old = new Map<string, string>(), far = noFar();
    const walk = (n: unknown, f: (n: Expr | Stmt) => void): void => {
      if (Array.isArray(n)) { for (const x of n) walk(x, f); return; }
      if (!n || typeof n !== "object") return;
      if ("k" in n) f(n as Expr | Stmt);
      for (const v of Object.values(n)) walk(v, f);
    };
    let line = Infinity, at = r.line;
    const answered = (e: Expr | undefined) => {
      while (e?.k === "catch" || e?.k === "await") e = e.e;
      if (e?.k !== "call") return;
      const t = e.f.k === "id" ? r.env.lookup(e.f.name) : undefined;
      if (t ? LOADERS.has(t.kind) && this.askedRows(t).updates.size : propOf(e.f, r.env) !== undefined) out.used = true;
    };
    walk(r.fn?.k === "fn" && !r.fn.stmts ? r.fn.body : r.stmts, n => {
      if ("line" in n && typeof n.line === "number") at = n.line;
      switch (n.k) {
        case "refresh": { const t = r.env.lookup(n.name); if (t) asked.push(t); else out.asks.add("*"); break; }
        case "write": case "optimistic": if (n.target.ctx) out.asks.add("*"); else if (n.k === "write") { const t = r.env.lookup(n.target.name); if (t) wrote.add(t); } answered(n.e); break;
        case "let": case "return": answered(n.e); break;
        case "id": if (r.env.lookup(n.name)?.kind === "action") this.outside(n, r.env, out, far); break;
        case "call": {
          const x = rootOf(n.f), s = x.k === "id" ? r.env.lookup(x.name) : undefined, prop = propOf(n.f, r.env);
          if (prop !== undefined) out.calls.add(prop);
          else if (n.f.k === "id") { if (s) { if (!LOADERS.has(s.kind) && s.kind !== "action") this.outside(n.f, r.env, out, far); } else if (r.bound.includes(n.f.name)) out.asks.add("*"); }
          else if (x.k === "use" || s?.kind === "props" || s?.kind === "import" || s && this.value(n.f, r.env).effect === "action") this.outside(n.f, r.env, out, far);
          const rows = n.f.k === "id" && s && LOADERS.has(s.kind) ? this.askedRows(s).updates : undefined;
          if (rows?.size) { line = Math.min(line, at); for (const f of [...rows].sort()) if (!old.has(f)) old.set(f, s!.name); }
        }
      }
    });
    for (const [row, by] of old) out.updates.set(row, { by, line, env: r.env });
    for (const t of asked) for (const k of LOADERS.has(t.kind) ? this.askedRows(t).asks : t.expr && t.env ? this.rowsIn(t.expr, t.env).asks : ["*"]) out.asks.add(k);
    this.movedAsk(out, answers, wrote, far);
    return out;
  }
  /** What calling `e` asks again, an action of this module, of another, of a hook or of a record. */
  private outside(e: Expr, env: Env, out: Does, far: Far): void {
    const r = rootOf(e), s = r.k === "id" ? env.lookup(r.name) : undefined, again = this.stateOf(e, this.ownEnv(e, env)).again;
    if (!again) { out.asks.add("*"); return; }
    for (const [k, i] of again) if (k === P.RUN) out.acts.add(+i); else out.asks.add(k);
    if (s?.kind === "action" && this.runOf.has(s)) return;   // its writes are read in its run
    far.any = true;
    if (s && s.kind !== "action" && s.expr) { const names = new Set<string>(); freeNames(s.expr, new Set(), names); for (const n of names) { const t = s.env?.lookup(n); if (t) far.given.add(t); } }
  }
  /** What a write asks again: the questions that read it, where each answer here of the same question does. */
  private movedAsk(out: Does, answers: Answers, wrote: Set<Sym>, far: Far): void {
    if (!wrote.size && !far.any || out.asks.has("*")) return;
    const moved = (q: Sym) => {
      const reads = new Set<string>(); freeNames(q.expr!, new Set(), reads);
      return wrote.has(q) || [...reads].some(n => {
        const s = q.env!.lookup(n); if (!s || LOADERS.has(s.kind)) return false;
        return wrote.has(s) || wrote.size > 0 && s.kind === "eq" || far.any && (s.kind !== "source" || !!s.exportKey || far.given.has(s));
      });
    };
    const still = new Set<string>(), now = new Set<string>();
    for (const [q, asks] of answers()) for (const k of asks) (moved(q) ? now : still).add(k);
    for (const k of now) if (k !== "*" && !still.has(k)) out.asks.add(k);
  }
  /** AC-4b (2026-12-23), advice: a run calls a command whose row says `updates(f)`, and nothing in it asks again what called
   *  `f`: by `refresh`, by a write of the answer or of what the question reads, or by a call that may. What a component's run
   *  calls of its props is known where the component is applied: a command given to it, and a callback that may ask. What is
   *  still open is said in its signature (`runs`). The crate's `stale_after_update`. */
  private staleAfterUpdate() {
    type Run = (typeof this.runs)[number];
    let rows: [Sym, Set<string>][] | undefined;
    const answers: Answers = () => rows ??= this.questions.filter(q => q.expr && q.env).map(q => [q, this.rowsIn(q.expr!, q.env!).asks]);
    const live = (row: string) => answers().some(([, asks]) => asks.has(row));
    const known = new Map<Run, Does>(), own = (r: Run) => { let d = known.get(r); if (!d) { known.set(r, d = this.doesOf(r, answers)); if ((r.self?.sigInvokes ?? (r.fn && this.arrowInvokes.get(r.fn)) ?? []).some(callsGiven)) d.asks.add("*"); } return d; };
    // what the actions a run calls ask is asked by it too; what they put out of date is said of their own runs
    const followed = (d: Does): Does => {
      if (!d.acts.size) return d;
      const out: Does = { ...d, asks: new Set(d.asks), acts: new Set() }, met = [...d.acts];
      for (const a of met) {   // grows as it goes
        const x = own(this.runs[a]); if (x.calls.size || met.length > 64) { out.asks.add("*"); break; }
        for (const k of x.asks) out.asks.add(k);
        for (const b of x.acts) if (!met.includes(b)) met.push(b);
      }
      return out;
    };
    const does = (r: Run) => followed(own(r));
    // the closures a component is given and calls: what asks after them may be its own
    const given = new Set<Run>();
    const give = (e: Expr, env: Env, line: number, to: { tag: string; prop: string } | undefined, out: Does): void => {
      while (e.k === "peek") e = e.e;
      const s = e.k === "id" ? env.lookup(e.name) : undefined, prop = propOf(e, env);
      if (e.k === "lit" && e.v == null) return;
      if (prop !== undefined) out.calls.add(prop);
      else if (e.k === "fn") {
        const r = this.runOf.get(e); if (r) given.add(r);
        const d = r ? does(r) : followed(this.doesOf({ fn: e, stmts: e.stmts ?? [], env: this.ownEnv(e.stmts ? e : e.body, env), bound: e.params, line }, answers));
        for (const k of d.asks) out.asks.add(k);
        for (const k of d.calls) out.calls.add(k);
        for (const [k, o] of d.updates) if (!out.updates.has(k)) out.updates.set(k, { ...o, here: true });
        out.used ||= d.used;
      }
      else if (s && LOADERS.has(s.kind)) for (const k of [...this.askedRows(s).updates].sort()) { if (!out.updates.has(k)) out.updates.set(k, { by: s.name, line, env, ...(to && { to }) }); }
      else {   // an action: what it puts out of date is said of its own run
        const d = noDoes(), far = noFar(); this.outside(e, env, d, far); this.movedAsk(d, answers, new Set(), far);
        for (const k of followed(d).asks) out.asks.add(k);
      }
    };
    type Item = { d: Does; comp?: Region | null; own?: Run; up?: { tag: string; props: string[]; line: number } };
    const work: Item[] = this.runs.map(r => ({ d: does(r), comp: r.env.region.component, own: r }));
    for (const { d } of work) this.runAsks.push(d.calls.size || d.asks.has("*") ? undefined : [...d.asks].map(k => [k]));
    const handled = (e: Expr, env: Env, line: number) => { if (e.k === "fn") return; const d = noDoes(); give(e, env, line, undefined, d); work.push({ d, comp: env.region.component }); };
    for (const h of this.handlers) handled(h.h, h.env, h.line);
    for (const a of this.apps) if (a.comp.js || a.comp.sig?.made) for (const x of a.passed) if (x.field !== "ref" && isHandler(x.field)) handled(x.e, x.env, a.line);
    for (const comp of new Set(this.apps.map(a => a.comp))) for (const r of comp.sig?.runs ?? [])
      work.push({ comp, d: { calls: new Set(r.calls), asks: new Set(r.asks), acts: new Set(), used: !!r.used, updates: new Map((r.updates ?? []).map(([k, by]) => [k, { by, line: 0 }])) } });
    const done = new Set<string>(), open: Item[] = [], out: Item[] = [];
    for (let i = 0; i < work.length; i++) {
      const it = work[i], { d, comp, own, up } = it;
      if (!d.calls.size) { out.push(it); continue; }
      const key = JSON.stringify([comp?.id, own?.no, up?.line, up?.tag, [...d.calls].sort(), [...d.asks].sort(), d.used, [...d.updates].map(([k, o]) => [k, o.by, o.line])]);
      if (!comp || done.has(key)) continue;
      done.add(key); open.push(it);
      for (const a of this.apps) if (a.comp === comp) {
        const x: Does = { calls: new Set(), asks: new Set(d.asks), acts: new Set(), used: d.used, updates: new Map(d.updates) };
        const props = [...d.calls].sort();
        for (const p of props) for (const y of [...a.passed].reverse()) {
          // `<Save {...props} />` gives it the prop of that name
          if (y.field === "*") { if (y.e.k === "id" && y.env.lookup(y.e.name)?.kind === "props") x.calls.add(p); else x.asks.add("*"); } else if (y.field === p) give(y.e, y.env, a.line, { tag: a.tag, prop: p }, x); else continue;
          break;
        }
        work.push({ d: x, comp: a.site.component, own, up: { tag: a.tag, props, line: a.line } });
      }
    }
    for (const { d, comp, own } of open) if (!comp!.sig && !(own && given.has(own))) {
      const updates = [...d.updates].map(([k, o]): [string, string] => [k, o.by]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0), all = d.asks.has("*");
      this.openRuns.set(comp!, [...this.openRuns.get(comp!) ?? [], { calls: [...d.calls].sort(), ...(!all && updates.length && { updates }), ...(d.asks.size && { asks: all ? ["*"] : [...d.asks].sort() }), ...(!all && d.used && !updates.some(([k]) => live(k)) && { used: true as const }) }]);
    }
    const said = new Set<string>();
    for (const { d, own, up } of out) {
      if (d.asks.has("*") || own && given.has(own)) continue;
      const old = new Map<string, [Old, string[]]>();
      for (const [row, o] of d.updates) if (!d.asks.has(row) && (live(row) || !d.used)) {
        const n = this.asker(row, o.env ?? this.rootEnv!) ?? row.slice(row.lastIndexOf("#") + 1), key = JSON.stringify([o.by, o.line, o.to]);
        if (!old.has(key)) old.set(key, [o, []]);
        const ns = old.get(key)![1]; if (!ns.includes(n)) ns.push(n);
      }
      for (const [o, fs] of old.values()) {
        const names = fs.map(f => `\`${f}\``).join(" and "), asks = fs.map(f => `refresh ${f}`).join("; "), changes = `may change what ${names} answer${fs.length > 1 ? "" : "s"}, as \`updates\` says`, stay = "the answers on the page stay as they were";
        const inside = up && !o.to && !o.here;
        const line = inside ? up.line : o.line;
        const msg = o.to ? `\`<${o.to.tag}>\` calls \`${o.by}\`, given as \`${o.to.prop}\`: it ${changes}, and nothing asks again: ${stay}. Give \`${o.to.prop}\` a function that calls \`${o.by}(…)\`, waits for it, and then says \`${asks}\``
          : inside ? `\`<${up.tag}>\` calls \`${o.by}(…)\`, which ${changes}, and neither it nor what it is given here asks again: ${stay}. Write \`${asks}\` in what ${up.props.map(p => `\`${p}\``).join(" or ")} is given`
          : `\`${o.by}(…)\` ${changes}, and nothing here asks again: ${stay}. Write \`${asks}\` once \`${o.by}(…)\` is done`;
        if (said.has(`${line} ${msg}`)) continue;
        said.add(`${line} ${msg}`);
        this.advice.push({ code: "STALE_AFTER_UPDATE", rule: "AC-4b", line, msg, ...(this.opts.file ? { file: this.opts.file } : {}) });
      }
    }
  }
  private openRuns = new Map<Region, PropRun[]>();
  private runAsks: (P.Place[] | undefined)[] = [];   // what each run asks again, none where it may ask any
  private refreshed = new Map<Sym, number[]>();
  /** AC-3, AC-4 (2026-12-22), advice: an action guesses a server's answer, waits, and nothing asks for the answer again: the
   *  guess leaves with the action, and the page goes back to the old answer though the server took the change. Only where all
   *  that can ask again is here to be read: the action is started by clicks alone, calls JavaScript and nothing that could
   *  refresh, and moves nothing the question reads. The crate's `guess_without_refresh`. */
  private guessWithoutRefresh(clicked: (a: { name: string; body: Stmt[]; env: Env; line: number }) => Region[]) {
    const walk = (n: unknown, f: (n: Expr | Stmt) => void): void => {
      if (Array.isArray(n)) { for (const x of n) walk(x, f); return; }
      if (!n || typeof n !== "object") return;
      if ("k" in n) f(n as Expr | Stmt);
      for (const v of Object.values(n)) walk(v, f);
    };
    const root = (e: Expr): Expr => e.k === "member" || e.k === "index" ? root(e.o) : e;
    // a handler that does more than start one action may ask again after it
    const more = new Set<Sym>();
    for (const h of this.handlers) {
      if (h.h.k !== "fn") continue;
      const starts = new Set<Sym>(); let asks = false;
      walk(h.h, n => {
        if (n.k === "refresh") asks = true;
        if (n.k === "id") { const s = h.env.lookup(n.name); if (s?.kind === "action") starts.add(s); }
        if (n.k === "call") { const r = root(n.f), s = r.k === "id" ? h.env.lookup(r.name) : undefined; if (n.f.k === "member" ? s?.kind === "props" || r.k === "use" : s?.kind !== "action") asks = true; }
      });
      if (asks || starts.size > 1) for (const s of starts) more.add(s);
    }
    for (const a of this.actions) {
      const self = a.env.lookup(a.name);
      if (!firstAwait(a.body) || !clicked(a).length || self?.kind === "action" && self.line === a.line && more.has(self)) continue;
      let asks = false; const wrote = new Set<string>(), guesses = new Map<string, number | undefined>();
      walk(a.body, n => {
        switch (n.k) {
          case "refresh": asks = true; break;
          case "write": case "optimistic":
            if (n.target.ctx) asks = true;
            else if (n.k === "write") wrote.add(n.target.name);
            else if (!guesses.has(n.target.name)) guesses.set(n.target.name, n.line);
            break;
          case "id": if (a.env.lookup(n.name)?.kind === "action") asks = true; break;
          case "call": {
            const r = root(n.f), s = r.k === "id" ? a.env.lookup(r.name) : undefined;
            if (n.f.k === "id" ? !(s && ["import", "fn", "server"].includes(s.kind)) && n.f.name !== "onFlush" && n.f.name !== "onSettled" : s?.kind === "props" || r.k === "use") asks = true;
          }
        }
      });
      if (asks) continue;
      for (const [name, line] of guesses) {
        const t = a.env.lookup(name);
        if (!t || !(t.kind === "eq" || t.kind === "source" && t.question) || !t.expr || !t.env || wrote.has(name) || wrote.size && this.refreshed.has(t)) continue;
        const e = t.expr.k === "catch" ? t.expr.e : t.expr;
        if (e.k !== "await" || e.stream || !this.pureQuestion(e.e, t.env)) continue;   // a stream answers again by itself
        const reads = new Set<string>(); freeNames(e.e, new Set(), reads);
        if ([...reads].some(n => wrote.has(n) || wrote.size && t.env!.lookup(n)?.kind === "eq")) continue;
        this.advice.push({ code: "GUESS_WITHOUT_REFRESH", rule: "AC-3", line: line ?? a.line,
          msg: `The guess for \`${name}\` leaves when this action ends, and nothing asks for \`${name}\` again: the page goes back to the old answer, even if the server took the change. Write \`refresh ${name}\` after the \`try\`, so it runs accepted or refused.`,
          ...(this.opts.file ? { file: this.opts.file } : {}) });
      }
    }
  }
  // Advisory only. Never suggest moving a nested call, a command,
  // a suspension or a statement-bodied closure across an await.
  private simpleRead(e: Expr): boolean {
    switch (e.k) {
      case "lit": case "id": case "use": return true;
      case "fn": return !e.stmts && this.simpleRead(e.body);
      case "member": case "index": case "tpl": case "arr": case "rec":
      case "if": case "bin": case "un": case "spread": case "peek":
        return subExprs(e).every(x => this.simpleRead(x));
      default: return false;
    }
  }
  private pureQuestion(q: Expr, env: Env): boolean {
    if (q.k !== "call" || q.f.k !== "id" || !q.args.every(a => this.simpleRead(a))) return false;
    let s = env.lookup(q.f.name);
    const seen = new Set<Sym>();
    while (s && !seen.has(s)) {
      if (s.kind === "import") return !s.io;
      if (!s.val || s.val.e.k !== "id") return false;
      seen.add(s);
      s = s.val.env.lookup(s.val.e.name);
    }
    return false;
  }
  // ---- imperative scope (SC-2) ----
  /** AC-1: the awaits a run suspends at — a statement's whole expression (`await e`, `let v = await e`), with its catch. */
  private stmtAwaits = new WeakSet<Expr>();
  /** G7: calls whose promise their position handles or hands on — awaited, returned, a statement (checked there), a bound local. */
  private handledPromises = new WeakSet<Expr>();
  /** G7: the calls whose promise `e` answers, as its position handles them (`await`, `return`, a statement, a local). */
  private promiseHandled(e: Expr): void {
    if (e.k === "call") this.handledPromises.add(e);
    else if (e.k === "if") { this.promiseHandled(e.t); this.promiseHandled(e.f); }
    // a promise is truthy and never nullish: `p && x` answers x and drops p; `p || x` and `p ?? x` answer p
    else if (e.k === "bin" && e.op === "&&") this.promiseHandled(e.r);
    else if (e.k === "bin" && (e.op === "||" || e.op === "??")) { this.promiseHandled(e.l); this.promiseHandled(e.r); }
  }
  private stmts(ss: Stmt[], env0: Env, ctx: Ctx) {
    const env = new Env(env0, env0.region);
    const guessed = new Set<string>();
    let asked: { first: string; bound: Set<string> } | undefined;        // 99, advice (ASYNC_WATERFALL): the last question this run awaited, and the locals bound since
    const line0 = this.line;                                             // a statement's diagnostics are placed on its own line; what follows the block, where it was
    // whether each `let`'s name is read after it, plainly (flowWhy) and with dead copies not counting (releaseStmt): each
    // read once for the block (the crate's `bound_used_after`, `copies_used`)
    let usedAfter: boolean[] | undefined, copies: boolean[] | undefined;
    for (const [at, s] of ss.entries()) {
      if (s.line !== undefined) this.line = s.line;
      if (s.k === "let" || s.k === "expr") {
        const t = s.e.k === "catch" ? s.e.e : s.e;
        if (t.k === "await") {
          const q = t.e;
          const question = this.pureQuestion(q, env) && (s.e.k !== "catch" || this.simpleRead(s.e.alt));
          if (asked && question) {
            const names = new Set<string>(); freeNames(q, new Set(), names);
            if (![...names].some(n => asked!.bound.has(n.replace(/^pre:/, "")))) this.advice.push({ code: "ASYNC_WATERFALL", rule: "R-pending", line: this.line, msg: `\`await ${show(q)}\` reads nothing that \`await ${asked.first}\` answered: asked one after the other, the second waits for the first for nothing — ask both first and await them together (\`let [a, b] = await Promise.all([f(…), g(…)])\`), or make each an equation (\`a = await f(…)\`), which Solid asks side by side`, ...(this.opts.file ? { file: this.opts.file } : {}) });
          }
          asked = question ? { first: show(q), bound: new Set() } : undefined;
        } else if (s.k !== "let" || !this.simpleRead(s.e)) asked = undefined;
      } else asked = undefined;
      if (asked && s.k === "let") asked.bound.add(s.name);
      if (s.k === "optimistic" && ctx.inAction) {
        const prev = ss[at - 1];
        const name = s.target.name;
        // An ignored answer cannot supply this guess. A later guess may
        // intentionally update a first one, or depend on the server reply.
        if (!guessed.has(name) && prev?.k === "expr" && prev.e.k === "await" && prev.e.e.k === "call" &&
            this.simpleRead(s.e) && s.target.path.every(p => typeof p === "string" || this.simpleRead(p))) {
          this.advice.push({ code: "GUESS_AFTER_AWAIT", rule: "AC-3", line: this.line,
            msg: `The guess for \`${name}\` only appears after \`await ${show(prev.e.e)}\` finishes. To show it while the request runs, move the guess before the await.`,
            ...(this.opts.file ? { file: this.opts.file } : {}) });
        }
        guessed.add(name);
      }
      this.releaseStmt(s, ss.slice(at + 1), env, ctx, s.k === "let" && (copies ??= copiesUsed(ss))[at]);
      // G7: a local holding a rejecting promise must handle it on every path before another suspension or exit.
      if (s.k === "let" || s.k === "expr" || (s.k === "return" && s.e)) {
        const flowWhy = (name: string) => {
          if (!(usedAfter ??= boundUsedAfter(ss))[at]) return "is never used after it is bound";
          const left = (held: boolean) => promiseFlow(ss.slice(at + 1), name, { held, caught: false, threw: false }).includes(true);
          return left(false) && !(heldAnswers(ss.slice(at)).has(s.e!) && !left(true)) ? "is not handled on every path before another await or exit" : undefined;
        };
        // judged in resolveDrops, once every write is known (a later `h.click := c => save`)
        if (s.k === "let") { const why = flowWhy(s.name); if (why) this.letDrops.push({ e: s.e, env, line: this.line, name: s.name, why }); }
        this.promiseHandled(s.e!);
      }
      if (s.k === "let" || s.k === "expr") { const t = s.e.k === "catch" ? s.e.e : s.e; if (t.k === "await") this.stmtAwaits.add(t); }
      switch (s.k) {
        case "let": {
          const updater = this.updaterPositions(s.name, s.e, env);                           // MO-10i: a named draft callback
          this.expr(s.e, env, ctx);
          const sym: Sym = { kind: "value", name: s.name, region: env.region, line: this.line, captures: this.stored(s.e, env), retCaptures: this.stored(s.e, env, true), val: { e: s.e, env }, ...(updater ? { updater } : {}) };   // MO-10k
          if (s.e.k === "fn") this.fnOwner.set(s.e, sym);
          env.vars.set(s.name, sym);
          break;
        }
        case "expr": {
          if (ctx.scope === "imperative") this.commands.add(s.e);
          // EF-5b (2026-12-14): a statement that is only a function's name or field path does nothing (`return () => { stop }`)
          if (s.to === undefined && (s.e.k === "id" || ((s.e.k === "member" || s.e.k === "index") && fieldPath(s.e))) && (this.fnValued(s.e, env) || this.answeredFn(s.e, env))) this.err("NAMED_NOT_CALLED", "EF-5b", `\`${show(s.e)}\` names a function and does not call it: the statement does nothing — call it, \`${show(s.e)}()\``);
          this.callDrops.push({ e: s.e, env, line: this.line });   // G7: a rejecting action called and not awaited
          this.expr(s.e, env, ctx); break;
        }
        case "throw": this.sink(s.e, env, "thrown, to whichever boundary catches it"); this.expr(s.e, env, ctx); break;
        case "return": if (s.e) this.expr(s.e, env, ctx); break;
        case "for": {                                                                        // 07 §5: a loop over what `e` holds now; its variable is a constant of each turn
          this.expr(s.e, env, ctx);
          const lenv = new Env(env, env.region); const d = this.draftPlace(s.e, env);       // MO-10i: a turn of a loop over a path of a draft is a place of that draft
          lenv.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: this.line, iterOf: { e: s.e, env }, srcs: [{ e: s.e, env }], borrowed: this.rowPlace(s.e, env), ...(d ? { jsDraft: true, draftFn: d.draftFn } : {}) });   // MO-10k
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
          if (s.e.k === "fn" && s.e.params.length && (s.target.ctx || s.k === "optimistic" || env.lookup(s.target.name)?.kind === "source"))
            this.borrowedArgs.set(s.e, [`the value the write is given (${s.e.params[0]})`]);   // W-1a: a functional write's function is given the slot's value: it answers the next one, and does not change the one it is given
          if (!s.target.ctx) {   // G7: what a source record (or a field of it) holds after a write, for the drops that follow it (`reachStep`)
            const t = env.lookup(s.target.name);
            if (t?.kind === "source" && !s.target.path.length) { this.writtenAt.push({ t, e: s.e, env }); if (s.e.k === "fn") this.updated.set(s.e, t); }   // SC-2d
            if (t?.kind === "source") (t.writes ??= []).push({ e: s.e, env, ...(s.target.path.length ? { path: s.target.path.map(k => typeof k === "string" ? k : this.keyOf(k, env, []) ?? null) } : {}) });
          }
          this.callDrops.push({ e: s.e, env, line: this.line, write: s.target.name });   // a value written as a function is an updater, applied to the value (W-1a, W-6): its promise is dropped; a function written answers what is stored, a promise unhandled there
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
            this.model.write(target, s.k, s.target.path.length > 0); if (target) { this.changed.add(target); const at = this.sourceWrites.get(target) ?? []; at.push(s); this.sourceWrites.set(target, at); if (!s.target.path.length) this.replaced.add(target); }   // E-5a
            const guessable = s.k === "optimistic" && target?.kind === "eq" && !!target.eqDecl && !target.param && !target.imported;   // AC-3: a guess may sit over an equation (Solid's createOptimistic(fn)); it is not a write of the truth
            if (guessable && target!.eqDecl!.deferred) this.err("GUESS_ON_DEFERRED", "AC-3", `${s.target.name} is deferred: its value is a lagging copy (V-16), so nothing would confirm a guess on it — guess the equation it lags`);
            else if (guessable && target!.eqDecl!.perRow) this.err("WRITE_TO_NON_SOURCE", "RG-2d", `${s.target.name} is a row list: its rows are instances (RG-6d), which a guess would replace — guess a source its rows read, or call a row's action`);
            else if (guessable) {}
            else if (target?.rowOf) {
              const { e, env: outer } = target.rowOf;
              const key = e.k === "id" ? outer.lookup(e.name)?.rowKey : undefined;
              const hint = e.k !== "id" ? "call an action that updates the list's source"
                : key === undefined ? `call an action that updates the source behind \`${e.name}\``
                : `pass \`${s.target.name}.${key}\` to an action that updates \`${e.name}\` by key`;
              this.err("WRITE_TO_NON_SOURCE", "W-1", `${s.target.name} is a read-only row — ${hint}`);
            }
            else if (target && target.kind !== "source") this.err("WRITE_TO_NON_SOURCE", "W-1", `${s.target.name} is ${target.kind === "eq" ? "an equation" : target.kind === "props" ? "props" : `a ${target.kind}`}: only sources are written${target.jsDraft ? " — a library's draft is written along its paths (`" + s.target.name + ".field := …`), or the callback returns the new value (MO-10i)" : target.kind === "value" && s.target.path.length ? " — a field of a callback's parameter is written only when the library declares it a draft, `(draft state: T) => void` (MO-10i)" : target.kind === "props" || target.kind === "value" || target.param ? " — a source is written only in the region that declares it: have its owner pass an action that writes it (O-4)" : ""}`);
            else if (target?.imported) this.err("WRITE_TO_NON_SOURCE", "MO-2", `${s.target.name} is a source of ${target.imported}${target.origin ?? ""}: a module boundary is a value boundary — write it through an action ${target.imported} exports`);
          }
          if (s.k === "optimistic") {
            if (!ctx.inAction) this.err("GUESS_OUTSIDE_HOLD", "AC-3", "a guess outside an action: it needs a hold to live in — an apply block is never an action (its return is the cleanup, EF-5): declare one, `action save(v) { guess … }`, and call it from the block");
          }
          s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx));
          const place = (s.k === "optimistic" ? "guess " : s.target.ctx ? "use " : "") + s.target.name + s.target.path.map(p => typeof p === "string" ? "." + p : "[" + show(p) + "]").join("");
          this.setters.push([s.e, env, this.line, place]);
          this.expr(s.e, env, ctx);
          { const line = this.line; this.later.push(() => { this.line = line; this.escape(s, target, env); }); }   // O-3: after every fn's result is known
          break;
        }
        case "refresh": case "affects": case "action": if (ctx.server) { this.err("SERVER_CAPTURE", "SF-3", `\`${s.k}${s.k === "action" ? " { … }" : ` ${(s as { name: string }).name}`}\` in a server function's body: it is the client's (do it in the action that awaited the call)`); break; }
          if (s.k === "action") { this.comp("action", env, { name: "(inline)" }, () => this.stmts(s.body, env, { scope: "imperative", inAction: true })); this.actions.push({ name: "(inline)", body: s.body, env, line: this.line }); this.runChecks(s.body, true, [], false, {}, env); break; }
          if (s.k === "affects") { const t = this.resolve(s.name, env, ctx); this.model.write(t, "affects"); if (t) this.changed.add(t); if (t && !reactiveKinds.has(t.kind)) this.err("INVALID_AFFECTS_TARGET", "AC-5", `${s.name} is not reactive`); break; }
          const loader = env.lookup(s.name); if (loader && LOADERS.has(loader.kind)) { this.resolve(s.name, env, ctx); this.loaders.push([loader, this.line, env]); break; }
          { const t = this.resolve(s.name, env, ctx); this.model.write(t, "refresh"); if (t) { this.changed.add(t); const at = this.refreshed.get(t) ?? []; at.push(this.line); this.refreshed.set(t, at); } if (t && !(t.kind === "eq" || (t.kind === "source" && t.question))) this.err("INVALID_REFRESH_TARGET", "AC-4", `${s.name} has no question to re-ask`); break; }
        case "sif": this.wholeOk.add(s.c); this.componentTest(s.c); this.expr(s.c, env, ctx); this.stmts(s.t, env, ctx); this.stmts(s.f, env, ctx); break;   // MO-10f: a condition reads no field
        case "try": {
          if (s.handler) this.catchWithoutAwait(s.body, env);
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
  /** O-3: what a named closure (a local action, a local fn) holds: the reactive names it mentions and what they hold. */
  private namedCaptures(names: Set<string>, env: Env): Sym[] {
    const out: Sym[] = [];
    for (const n of names) { const s = env.lookup(n.startsWith("pre:") ? n.slice(4) : n); if (!s) continue; if (reactiveKinds.has(s.kind)) out.push(s); if (s.captures) out.push(...s.captures); }
    return out;
  }
  // Repeated relay inference must see one stable lifetime per factory and scope.
  private instanceMarks = new Map<Env, Map<Sym, Sym>>();
  /** RG-2d: a row list's row environment (its element bound), by its equation. */
  private rowEnvs = new Map<Decl, Env>();
  private instanceMark(env: Env, factory: Sym): Sym {
    let marks = this.instanceMarks.get(env);
    if (!marks) this.instanceMarks.set(env, marks = new Map());
    let mark = marks.get(factory);
    if (!mark) {
      mark = { kind: "eq", name: factory.fnDecl?.row ? `a row of ${factory.name.replace(/·row$/, "")}` : `an instance of ${factory.name}`, region: env.region, line: this.line };   // RG-2d: a row list's row
      marks.set(factory, mark);
    }
    return mark;
  }
  // One ordered capture list. Consumers find the first leaking binding
  // or union keeper paths and prop fields. Only an ordinary lexical tail
  // can repeat without contributing another first occurrence.
  private stored(e: Expr, env: Env, result = false, state: CaptureWalk = captureWalk()): Sym[] {
    const { seen, done } = state;
    const out: Sym[] = [];
    // `res`: the value is called, and only what the call returns is stored — a closure stores nothing then unless its body makes one
    const walk = (x: Expr, res: boolean): void => {
      // (2026-12-21) a source of this module holds what was written to it; a part of one, what was written there
      if (!res && (x.k === "id" || x.k === "member" || x.k === "index")) {
        const fp = x.k === "id" ? { root: x.name, path: [] } : fieldPath(x), s = fp && env.lookup(fp.root);
        if (fp && s?.kind === "source") { out.push(...this.sourcePart(x, s, fp.path.map(k => k ?? "*"), env, state)); return; }
      }
      if (x.k === "fn") {
        // (2026-12-21) called, not stored: what its answer holds (`rows.map(r => remover(r.id))`, `rows.map(r => run)`)
        if (res) { const held = this.storedAnswer(x, env, state); if (held) { out.push(...held); return; } }
        const names = new Set<string>(); freeNames(x, new Set(), names);
        for (const n of names) { const s = env.lookup(n.startsWith("pre:") ? n.slice(4) : n); if (s && reactiveKinds.has(s.kind)) out.push(s); if (s?.captures) out.push(...s.captures); const m = s && this.keepMark(s); if (m) out.push(m); }
        return;
      }
      if (x.k === "id") {
        const s = env.lookup(x.name); if (!s) return;
        { const at = res ? [V.ANSWER] : []; out.push(...this.storedItem(s, at, state)); const m = this.keepMark(s, at); if (m) out.push(m); }
        // (2026-12-21) calling a fn of this module answers what its tail holds, not every name it reads
        const tail = res ? this.answered(s) : undefined;
        if (tail) {
          if (done[0].has(s)) return;
          if (seen.has(s)) { state.cuts++; return; }
          const mark = state.cuts;
          seen.add(s);
          out.push(...this.stored(tail.e, tail.env, false, state));
          seen.delete(s);
          if (mark === state.cuts) done[0].add(s);
          return;
        }
        const caps = res ? s.retCaptures ?? s.captures : s.captures; if (caps) out.push(...caps);
        if (s.kind === "props") out.push({ kind: "props", name: s.name, region: s.region, line: s.line, propOf: { comp: s.region, field: "*" } });
        if (s.kind === "eq" && s.expr && s.env && !state.eqs[Number(res)].has(s)) { state.eqs[Number(res)].add(s); out.push(...this.stored(s.expr, s.env, res, state)); }
        return;
      }
      // a parameter's part: at its field path (2026-12-19), and what calling it answers where that is stored
      if (x.k === "member" || x.k === "index") {
        const fp = fieldPath(x), s = fp && env.lookup(fp.root);
        if (s && this.parameterOrigin(s)) {
          const path = [...fp.path.map(k => k ?? "*"), ...(res ? [V.ANSWER] : [])];
          out.push(this.keepMark(s, path)!, ...(s.captures ?? []), ...this.storedItem(s, path, state));
          return;
        }
      }
      // O-3: a selected field of an imported instance carries only that field's lifetime.
      if (!res && (x.k === "member" || x.k === "index")) {
        const fp = fieldPath(x);
        const root = fp && env.lookup(fp.root);
        const init = root?.val;
        if (init?.e.k === "call" && init.e.f.k === "id") {
          const fn = init.env.lookup(init.e.f.name);
          if (fn?.instantiating && fn.value && V.hasOwned(fn.value)) {
            // No keeper is published during this capture walk.
            if (V.hasOwned(this.value(x, env))) out.push(root!);
            return;
          }
        }
      }
      if (x.k === "member" && x.o.k === "id") { const s = env.lookup(x.o.name); if (s?.kind === "props") { out.push({ kind: "props", name: `${s.name}.${x.p}`, region: s.region, line: s.line, propOf: { comp: s.region, field: x.p } }); return; } }
      // a choice is one of its arms: what it asks is not kept
      if (x.k === "if") { walk(x.t, res); walk(x.f, res); return; }
      // a number, a string or a boolean holds nothing (`total + read()`)
      if (x.k === "un" || x.k === "tpl" || x.k === "bin" && x.op !== "&&" && x.op !== "||" && x.op !== "??") return;
      if (x.k === "call") {
        if (this.answersData(x, env)) return;   // (2026-12-21) a call that TypeScript checks to answer data stores no closure
        const f = x.f.k === "id" ? env.lookup(x.f.name) : undefined;
        if (x.f.k === "id" && !f && BUILTINS.has(x.f.name)) { x.args.forEach(a => walk(a, res || a.k === "fn")); return; }   // a prelude function applies the closures it is given
        if (!res && f?.instantiating && f.value && V.hasOwned(f.value)) out.push(this.instanceMark(env, f));
        if (f && (f.instantiating || seen.has(f))) state.cuts++;
        if (f?.kind === "fn" && f.fnTail && f.fnEnv && !seen.has(f)) {
          // A direct return transfers the actual value to this use only.
          if (f.fnTail.k === "id") {
            const param = f.fnEnv.lookup(f.fnTail.name);
            const i = param?.paramIx;
            if (param?.paramOf === f && i !== undefined && f.params?.[i] && !f.params[i].rest && !f.params[i].ref &&
                x.args[i] && !x.args.slice(0, i + 1).some(a => a.k === "spread")) {
              walk(x.args[i], res);
              return;
            }
          }
          // Keep actuals outside the guard. Never share across instance
          // remapping or publish a tail that observed a recursive cut.
          // Equations stay seen, so their expansion never needs replay.
          const tails = done[Number(res)];
          if (f.instantiating || !tails.has(f)) {
            if (f.instantiating) done.forEach(set => set.clear());
            const mark = state.cuts;
            seen.add(f);
            for (const c of this.stored(f.fnTail, f.fnEnv, res, state)) {
              let r: Region | null = c.region; while (r && r !== f.fnEnv.region) r = r.parent;
              if (f.instantiating && r && this.unmarked(c)) out.push(this.instanceMark(env, f));
              else out.push(c);
            }
            seen.delete(f);
            if (f.instantiating) done.forEach(set => set.clear());
            else if (mark === state.cuts) tails.add(f);
          }
        }
        // An argument used exclusively as a callee contributes only what
        // it returns. A bare use, including a capture, invalidates the proof.
        const ops = f?.kind === "fn" && !f.instantiating ? this.borrows(f) : [];
        const m = methodCallee(x.f), method = m?.p;
        // the items themselves, whatever holds them: `[run].toSorted(…)`, `boxes.find(…)`
        if (m && holdsItems(m.p)) walk(m.o, res);
        // a list written here, or one declared as data (2026-12-21, `dataExpr`): the method is the built-in, which calls its
        // callback now and keeps nothing of it. Only a mapping's or a reduction's answer holds what the callback answers:
        // `rows.find(r => r.id == chosen)` holds a row, and nothing of `chosen`.
        const array = !!m && DRAFT_CALLBACKS.has(m.p) && (madeList(m.o) || (this.dataExpr(m.o, env, 0) || this.listExpr(m.o, env)) && this.noFunction(this.value(x.f, env)));
        // a function named there may answer the item it is given (`[run].map(same)`)
        if (array && !res && ["map", "flatMap", "reduce", "reduceRight"].includes(method!) && x.args[0]?.k !== "fn") walk(m!.o, false);
        // a fn of this module: its tail, read above
        if (!f || !this.answered(f)) walk(x.f, true);
        x.args.forEach((a, i) => {
          const uses = ops.filter(p => p[0] === parameter(f?.params, i)?.name);
          if (array && i === 0 && !["map", "flatMap", "reduce", "reduceRight"].includes(method!)) return;
          const immediate = (array && i === 0) || (uses.length > 0 && uses.every(p => p[1] === "()"));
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
  /** What a source read by `e` holds at `path`, of the names a value stores. The crate's `source_part`. */
  private sourcePart(e: Expr, s: Sym, path: string[], env: Env, state: CaptureWalk): Sym[] {
    return [...this.storedSource(e, s, path, env, state), ...s.value?.owned ? [s] : [], ...s.captures ?? []];
  }
  /** (2026-12-21) What a read of a source of this module, at a field path, may hold of what was written to it there
   *  (`kept := () => chosen`, then `props.onDone(kept)`): each value written, or what an updater answers. The crate's
   *  `stored_source`. */
  private storedSource(e: Expr, s: Sym, path: string[], env: Env, state: CaptureWalk): Sym[] {
    const key = JSON.stringify(path), met = state.sources.get(s) ?? new Set();
    if (this.scalarRead(e, env) || met.has(key)) return [];
    state.sources.set(s, met.add(key));
    const out: Sym[] = [];
    for (const { e: x, env: xenv, path: at, init } of this.dataSources.has(s) ? [] : this.heldParts(s) ?? []) {
      const updater = !init && this.updaterSyntax(x, xenv), n = Math.min(at.length, path.length);
      if (!at.slice(0, n).every((a, i) => a === path[i] || a === "*" || path[i] === "*")) continue;
      const rest = path.slice(n);
      // a function written whole is applied, a value is stored
      if (updater && x.k !== "fn") out.push(...this.storedAt(x, xenv, rest, state));
      if (updater && !rest.length) out.push(...this.stored(x, xenv, true, state));
      else out.push(...this.storedAt(x, xenv, updater ? [V.ANSWER, ...rest] : rest, state));
    }
    return out;
  }
  /** a function a value of `any` holds under a list method's name is not the built-in */
  private noFunction(v: V.Value): boolean { return !v.effect && !v.result && !v.adapters; }
  /** What a call of the fn `s` of this module answers, where it makes no state of its own. */
  private answered(s: Sym): { e: Expr; env: Env } | undefined { return s.kind === "fn" && !s.instantiating && s.fnTail && s.fnEnv ? { e: s.fnTail, env: s.fnEnv } : undefined; }
  /** (2026-12-21) What a list method gives a parameter of the callback written for it, stored at a field path: an item of the
   *  list, the list, or a reduction's first value (`[run].map(f => f)` answers `run`). The crate's `stored_item`. */
  private storedItem(s: Sym, path: string[], state: CaptureWalk): Sym[] {
    const f = s.ofFn, ix = s.paramIx;
    if (!f || ix === undefined || !state.asked.includes(f)) return [];
    const red = this.fnReduced.get(f), list = this.fnLists.get(f);
    const of = red ? ix === 0 && red.init ? { e: red.init, env: red.env, item: false } : ix === 0 || ix === 1 || ix === 3 ? { e: red.e, env: red.env, item: ix < 3 } : undefined
      : list && (ix === 0 || ix === 2) ? { ...list, item: ix === 0 } : undefined;
    if (!of) return [];
    if (state.seen.has(s)) { state.cuts++; return []; }
    state.seen.add(s);
    const out = this.storedAt(of.e, of.env, of.item ? ["*", ...path] : path, state);
    state.seen.delete(s);
    return out;
  }
  /** (2026-12-21) What calling a closure written here answers, stored: its expression; for statements, what each `return`
   *  gives and every name they mention but call, which a `let` may hold. Undefined: statements that write a closure of their
   *  own are taken as storing it. The crate's `stored_answer`. */
  private storedAnswer(f: Extract<Expr, { k: "fn" }>, env: Env, state: CaptureWalk): Sym[] | undefined {
    const read = (xs: Expr[]) => { state.asked.push(f); const out = xs.flatMap(x => this.stored(x, this.ownEnv(x, env), false, state)); state.asked.pop(); return out; };
    if (!f.stmts) return read([f.body]);
    if (containsFn(f)) return undefined;
    const called = new Set<unknown>(), names: Expr[] = [];
    const visit = (n: unknown): void => {
      if (Array.isArray(n)) { n.forEach(visit); return; }
      if (!n || typeof n !== "object") return;
      const x = n as Expr;
      if (x.k === "call" && x.f.k === "id") called.add(x.f);
      if (x.k === "id" && !called.has(x)) names.push(x);
      for (const v of Object.values(n)) visit(v);
    };
    visit(f.stmts);
    return read([...returnedExprs(f.stmts), ...names]);
  }
  /** O-4a: a stored parameter stands for whatever its callers pass; the mark records where it is kept. */
  private keepMark(s: Sym, path: string[] = []): Sym | undefined {
    if (s.paramIx === undefined) return;
    const keeper = s.paramOf ?? s.ofFn;
    return keeper && this.keepAt(keeper, this.atOf({ keeper, ix: s.paramIx }, path), s);
  }
  private keepAt(keeper: Keeper, at: V.At, s?: Sym): Sym {
    return { kind: "value", name: s?.name ?? "", region: s?.region ?? this.rootEnv!.region, line: s?.line ?? 0, keepOf: { keeper, at } };
  }
  /** O-4a: an exported fn's or action's kept argument positions — its own, or an import's it re-exports. */
  /** O-4b: an exported fn's or action's relays ([r, p, a]) — its own, or an import's it re-exports. A relay of a module-level
   *  name hands on nothing that ends sooner than the module, so only its parameters are recorded. */
  private exportedRelays(s: Sym): V.Relay[] {
    if (s.sigRelays?.length) return s.sigRelays;
    return this.valueRelays(s);
  }
  private valueRelays(s: Keeper): V.Relay[] {
    const out: V.Relay[] = [];
    for (const [r, p, src] of this.relays.get(s)?.values() ?? []) if ("param" in src) { const x = V.mkRelay(r, p, src.param); if (!out.some(y => V.relayCmp(x, y) === 0)) out.push(x); }
    return out.sort(V.relayCmp);
  }
  private exportedKeeps(s: Sym): V.At[] {
    return s.sigKeeps?.length ? s.sigKeeps : this.keptAts(s).map(([at]) => at);
  }
  /** Where each parameter (or part of one) of `k` is kept, in the crate's order. */
  private keptAts(k: Keeper): [V.At, Set<string>][] {
    return [...this.keeps.get(k)?.values() ?? []].sort(([a], [b]) => V.atCmp(a, b));
  }
  /** O-3: a name that ends with its region — not a prop's or a parameter's stand-in, whose lifetime is the caller's. */
  private unmarked(c: Sym) { return !c.propOf && !c.keepOf; }
  private keepParam({ keeper, at }: { keeper: Keeper; at: V.At }, t: string): boolean {
    let m = this.keeps.get(keeper); if (!m) this.keeps.set(keeper, m = new Map());
    const key = JSON.stringify(at);
    let kept = m.get(key); if (!kept) m.set(key, kept = [at, new Set()]);
    if (kept[1].has(t)) return false; kept[1].add(t); return true;
  }
  private escape(s: Extract<Stmt, { k: "write" | "optimistic" }>, target: Sym | undefined, env: Env) {
    if (target?.kind === "source" && !target.imported && s.target.path.length && target.value?.owned)
      this.err("WRITE_TO_NON_SOURCE", "RG-6d", `${target.name} holds a read-only instance: call its action to change a field`);
    const value = s.e.k === "fn" && !s.e.stmts ? s.e.body : s.e;                          // W-6: `x := f` applies f; f's result is what is stored
    const captured = this.stored(value, env);
    let tDepth: number; let prov: string | null = null;
    if (target) tDepth = target.region.depth;
    else {                                                                                   // `use p := …`: the provision is in this component, or above it
      let r: Region | null = env.region; let found: Region | null = null;
      const key = env.lookup(s.target.name)?.ctx?.key ?? s.target.name;
      while (r) { if (r.provides.has(key)) { found = r; break; } if (r.isComponentRoot) break; r = r.parent; }
      tDepth = found ? found.depth : env.region.component ? env.region.component.depth - 1 : 0;
      if (!found) prov = key;
    }
    // A source read copies its contents. Look up only the selected
    // callable identities, never all siblings or the source's lifetime.
    if (env.region.depth > tDepth) {
      const locals = new Set<number>();
      const visit = (v: V.Value) => {
        for (const id of v.local ?? []) locals.add(id);
        for (const [, child] of v.fields ?? []) visit(child);
      };
      visit(this.value(value, this.ownEnv(value, env)));
      for (const id of locals) {
        const k = this.locals[id];
        if ("kind" in k) captured.push(...(k.captures ?? []));
        else captured.push(...this.stored(k, this.ownEnv(k, env)));
      }
    }
    const leak = captured.find(c => this.unmarked(c) && c.region.depth > tDepth);
    if (leak) this.err("REGION_ESCAPE", "O-3", `a closure capturing ${leak.name} (declared in a region that ends sooner) is stored into ${s.target.ctx ? "use " : ""}${s.target.name}, which outlives it`);
    for (const c of captured) {
      if (c.propOf && tDepth < c.propOf.comp.depth) this.retain(c.propOf.comp, c.propOf.field, prov !== null ? `p:${prov}` : `d:${tDepth}`);   // checked where the component is applied
      if (c.keepOf) this.keepParam(c.keepOf, prov !== null ? `p:${prov}` : `d:${tDepth}`);   // O-4a: checked where the fn, action or closure is called
    }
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
      const m = this.retains.get(C);
      if (!m) return [];
      // A spread can supply any stored field. The map's values are sets.
      if (field === "*") return [...m.values()].flatMap(targets => [...targets]);
      return [...(m.get(field) ?? []), ...(m.get("*") ?? [])];
    };
    for (let changed = true; changed;) {
      changed = false;
      // (2026-12-18, follow-ups 3) a round's inferences share their results (\`frozen\`): a fact the round adds may leave one
      // stale until the next round, and a round that adds one is followed by another, afresh; the last round adds none, so
      // what it read was the final state (every fact here only grows, and its errors with it). The crate's \`retained\`.
      this.freezing(true);
      for (const a of this.apps) for (const x of a.passed) {
        const ts = targets(a.comp, x.field); if (!ts.length) continue;
        const cap = this.stored(x.e, x.env);
        for (const t of ts) {
          const limit = t.startsWith("d:") ? +t.slice(2) : this.provAnchor(a.site, t.slice(2));
          const leak = cap.find(c => this.unmarked(c) && c.region.depth > limit);
          if (leak) { this.line = a.line; this.err("REGION_ESCAPE", "O-3", `<${a.tag} ${x.field === "*" ? "{...…}" : `${x.field}={…}`}>: the closure passed captures ${leak.name} (declared in a region that ends sooner), and ${a.tag} stores ${x.field === "*" ? "a field of it" : x.field} (itself, or through a component it passes it to) where it outlives it`); }
          for (const c of cap) {
            if (c.propOf && limit < c.propOf.comp.depth && this.retain(c.propOf.comp, c.propOf.field, t)) changed = true;
            if (c.keepOf && this.keepParam(c.keepOf, t)) changed = true;
          }
        }
      }
      if (this.keptCalls()) changed = true;
      if (this.lentProps()) changed = true;
      this.freezing(false);
    }
  }
  /** O-4a: who is called — what keeps its parameters, or the positions an import's signature says it keeps, or a prop. */
  private callee(f: Expr, env: Env): Callee {
    const c = this.calleeNamed(f, env);
    if (c || f.k === "fn") return c;
    return this.madeCallee(this.value(f, env), this.madeDepth(f, env));
  }
  /** O-4a: a function value made where \`depth\` says (\`madeDepth\`), as a callee. */
  private madeCallee(v: V.Value, depth: number): Callee {
    if (v.opaque) return { opaque: true };
    if (!v.keeps?.length && !v.escapes?.length) return null;
    const local = v.local?.map(id => this.locals[id]).map(k => "kind" in k ? k.region.depth : 0);
    return { keeps: v.keeps ?? [], escapes: v.escapes ?? [], depth: Math.max(depth, local?.length ? Math.min(...local) : 0) };
  }
  /** O-4b (2026-12-17): where what is called, one thing a relay's receiver may be (`leaves`), keeps its argument at position
   *  `p`: it, or past what is written here, each part of its value at the rest of the path, with its own lifetime
   *  (`V.eachHeld`), by what of the argument is kept (`keptPaths`). */
  private receiverKept(l: Leaf, p: number): KeptPaths {
    const path = V.splitAll(l.rest)[0], v = V.selectPath(this.value(l.e, l.env), path), depth = this.madeDepth(l.e, l.env);
    const { fields: _, ...own } = v;
    const kept = this.keptPaths(path.length ? this.madeCallee(own, depth) : this.callee(l.e, l.env), p, false);
    V.eachHeld(v, part => { for (const [at, ts] of this.keptPaths(this.madeCallee(part, depth), p, false).values()) keptAdd(kept, at, ts); });
    return kept;
  }
  /** O-4b: a relay found at a call: its receiver, one thing at a time, is called at position `p` with what `actual` holds. A
   *  parameter makes its owner a relay, a prop is lent it, and what keeps it there is answered, to be checked. */
  private relayTo(l: Leaf, p: number, actual: Sym[], changed: () => void): KeptPaths {
    if (l.param) {
      const [owner, r] = l.param;
      for (const c of actual) if (this.relay(owner, r, p, this.srcOf(c, owner))) changed();
      return new Map();
    }
    const target = this.callee(l.e, l.env);
    if (target && "prop" in target) for (const field of [target.field, `${target.field}()`]) if (this.lend(target.prop, field, p, actual)) changed();
    return this.receiverKept(l, p);
  }
  /** A call through a parameter records a relay fact on the parameter's owner: what it hands its receiver, by position. */
  private relay(owner: Keeper, r: V.At, p: number, src: Src): boolean {
    let m = this.relays.get(owner); if (!m) this.relays.set(owner, m = new Map());
    const key = `${JSON.stringify(r)}:${p}:${this.srcKey(src)}`;
    if (m.has(key)) return false; m.set(key, [r, p, src]); return true;
  }
  /** O-4a: a component that calls its prop `field` with `cap` at position `i` lends it there when `cap` names something of its
   *  own; a kept parameter in `cap` is lent on to that parameter's owner. Under `onUse()` (2026-12-19), what calling the
   *  closure answers: a function passed that keeps only that (`total := read()`) keeps no closure of it. */
  private lend(comp: Region, field: string, i: number, cap: Sym[]): boolean {
    let changed = false;
    if (cap.some(c => { if (!this.unmarked(c)) return false; let r: Region | null = c.region; while (r && r !== comp) r = r.parent; return !!r; })) {
      let m = this.lends.get(comp); if (!m) this.lends.set(comp, m = new Map());
      let ps = m.get(field); if (!ps) m.set(field, ps = new Set());
      if (!ps.has(i)) { ps.add(i); changed = true; }
    }
    for (const { keepOf } of cap) if (keepOf) {
      let m = this.lendParams.get(comp); if (!m) this.lendParams.set(comp, m = new Map());
      let byIx = m.get(field); if (!byIx) m.set(field, byIx = new Map());
      let ks = byIx.get(i); if (!ks) byIx.set(i, ks = new Map());
      const key = this.paramKey([keepOf.keeper, keepOf.at]);
      if (!ks.has(key)) { ks.set(key, keepOf); changed = true; }
    }
    return changed;
  }
  private calleeNamed(f: Expr, env: Env, seen = new Set<Sym>()): Callee {
    if (f.k === "fn") return { keeper: f };
    if (f.k === "id") {
      const s = env.lookup(f.name); if (!s) return null;
      if (s.sigKeeps?.length) return { fixed: s.sigKeeps };
      if ((s.kind === "fn" || s.kind === "action") && !s.imported && !s.fromModule) return { keeper: s };
      if (s.val?.e.k === "fn") return { keeper: s.val.e };
      // a name bound to a prop's field (`component C({ onSave })`, `f = props.onSave`): that prop. 2026-12-18: each name
      // once (it was 8 steps: \`a9 = a8\`, …, \`a1 = props.onSave\` was no prop)
      if (s.kind === "eq" && !seen.has(s) && s.expr && s.env && (s.expr.k === "member" || s.expr.k === "id")) {
        seen.add(s);
        const c = this.calleeNamed(s.expr, s.env, seen);
        return c && "prop" in c ? c : null;
      }
      return null;
    }
    if (f.k === "member" && f.o.k === "id") { const s = env.lookup(f.o.name); if (s?.kind === "props") return { prop: s.region, field: f.p }; }
    return null;
  }
  /** O-4a: where a callee keeps the argument at position `i` ("d:<depth>" or "p:<key>"), and what of it (a field path,
   *  2026-12-19); a spread stands for every later one. */
  private keptPaths(callee: Callee, i: number, spread: boolean): KeptPaths {
    const out: KeptPaths = new Map();
    const add = (at: V.At, ts: Iterable<string>) => {
      const [from, on, path] = V.atPicks(at);
      if (i === from || on && i > from || spread && (on || from > i)) keptAdd(out, path, ts);
    };
    if (callee && "opaque" in callee) add([0, [V.REST]], ["d:0"]);
    else if (callee && "keeper" in callee) for (const [at, ts] of this.keptAts(callee.keeper)) add(at, ts);
    else if (callee && "fixed" in callee) for (const at of callee.fixed) add(at, ["d:0"]);
    else if (callee && "keeps" in callee) {
      for (const at of callee.keeps) add(at, [`d:${callee.depth}`]);
      for (const at of callee.escapes) add(at, ["d:0"]);
    }
    return out;
  }
  /** O-4a: a function value's kept positions: within what made it (a target no shallower than `depth`, where its parameters
   *  are bound), or beyond it. An import's signature positions are its module's: within its maker. */
  private keptValue(k: Keeper, depth: number, fixed: V.At[]): { keeps?: V.At[]; escapes?: V.At[] } {
    const keeps = [...fixed], escapes: V.At[] = [];
    for (const [at, ts] of this.keptAts(k)) {
      if ([...ts].some(t => !t.startsWith("d:") || +t.slice(2) < depth)) escapes.push(at);
      else if (ts.size && !keeps.some(x => V.atCmp(x, at) === 0)) keeps.push(at);
    }
    return { ...(keeps.length && { keeps }), ...(escapes.length && { escapes }) };
  }
  // ---- IO-2 (2026-12-21): a function handed to an action that stores it in a source, called where that source's function is
  // called while something is computed. Inside one module what a source holds says so (`heldValue`). What another module hands
  // over does not reach it there: an action says where it stores each part of its arguments (`stores`), reading a source that
  // may hold a function given from elsewhere says which one it is (`Value.sources`), and the two meet where both are known: at
  // the call that hands the function over, or, in the signature of a module that itself calls its source while computing, as
  // what the action calls then (`CALLED`). The crate's `handed.rs`.
  private stores = new Map<Keeper, Map<string, [V.At, string[]]>>();
  private storesValue(k: Keeper): { stores?: [V.At, string[]][] } { const stores = this.storesOf(k); return stores.length ? { stores } : {}; }
  /** Where a callable stores its arguments: an import's as its signature says, one of this module as its writes say. */
  private storesOf(k: Keeper): [V.At, string[]][] {
    return [...("kind" in k ? k.sigStores ?? [] : []), ...[...this.stores.get(k)?.values() ?? []].sort(storeCmp)];
  }
  private keepStore(k: Keeper, at: V.At, to: string[]): boolean {
    // a parameter declared as data gives no function where its type can hide none; a record or a list may be a wider value,
    // or an `any`: what calls in this module give is read where the source is (`mayHold`), what another module gives is asked
    // there
    if ("kind" in k && this.dataPositions(k).includes(V.atIx(at)) && this.scalarParam(k, V.atIx(at))) return false;
    let m = this.stores.get(k); if (!m) this.stores.set(k, m = new Map());
    const key = JSON.stringify([at, to]);
    if (m.has(key)) return false;
    m.set(key, [at, to]);
    if (this.frozen) this.freezing(true);   // what was inferred may read it
    return true;
  }
  /** The paths at which a source is called while something is computed (`*`: one of many sources, whichever). */
  private sourcesCalled(key: string): string[][] {
    return [...this.calledSources.values()].sort(pathCmp).flatMap(p => p[0] === key ? [p] : p[0] === V.ANY_WRITE ? [[key, V.ALL]] : []);
  }
  /** The parts of an expression whose value is stored, each with its path: through a record, a list, a choice, and what an
   *  updater answers. */
  private storedParts(e: Expr, env: Env, updater: boolean): [Expr, Env, string[], Stands][] {
    const out: [Expr, Env, string[], Stands][] = [], work: [Expr, Env, string[], boolean][] = [[e, env, [], updater]];
    while (work.length) {
      const [x, env, path, updater] = work.pop()!;
      switch (x.k) {
        case "fn":
          if (updater && !x.stmts) work.push([x.body, this.ownEnv(x.body, env), path, false]);
          else out.push([x, env, path, updater ? "below" : "called"]);
          break;
        case "id": case "member": out.push([x, env, path, "whole"]); break;
        case "peek": out.push([x.e, env, path, "whole"]); break;
        case "if": work.push([x.t, env, path, updater], [x.f, env, path, updater]); break;
        case "arr": for (const i of x.items) work.push(i.k === "spread" ? [i.e, env, path, false] : [i, env, [...path, "*"], false]); break;
        case "rec": for (const f of x.fields) work.push("spread" in f ? [f.spread, env, path, false] : [f.v, env, [...path, f.computed ? "*" : f.key], false]); break;
        case "lit": case "tpl": break;
        case "bin": if (x.op === "??" || x.op === "||" || x.op === "&&") { work.push([x.l, env, path, updater], [x.r, env, path, updater]); break; }
        // falls through
        default: out.push([x, env, path, "below"]);
      }
    }
    return out;
  }
  /** Whose parameters an expression names, through the names bound to one: an action or a fn, or a closure written here. */
  private parameterOwners(x: Expr, env: Env): Set<Sym | Expr> {
    const work: [Expr, Env][] = [[x, env]], seen = new Set<Sym>(), out = new Set<Sym | Expr>();
    while (work.length) {
      const [x, env] = work.pop()!, names = new Set<string>();
      freeNames(x, new Set(), names);
      for (const n of names) {
        const s = env.lookup(n.startsWith("pre:") ? n.slice(4) : n);
        if (!s || seen.has(s)) continue;
        seen.add(s);
        if (s.paramIx !== undefined) { const o = s.paramOf ?? s.ofFn; if (o) out.add(o); continue; }
        if (s.kind !== "eq" && s.kind !== "value") continue;
        if (s.val) work.push([s.val.e, s.val.env]);
        else if (s.expr && s.env) work.push([s.expr, s.env]);
      }
    }
    return out;
  }
  /** The parameters an expression stands for: whose each is, and the part of it, where in the expression's value it stands, and
   *  how. */
  private standsFor(x: Expr, env: Env, stands: Stands): { keeper: Keeper; at: V.At; on: string[]; stands: Stands }[] {
    const owners = this.parameterOwners(x, env);
    if (!owners.size) return [];
    if (stands !== "below") return this.stored(x, env).flatMap(({ keepOf: k }) => k ? [{ keeper: k.keeper, at: stands === "whole" ? k.at : V.atPart(k.at, [V.ALL]), on: [], stands }] : []);
    // what a call answers holds what its value says it does (`once(f)`, `compose(f, g)`)
    return [...owners].flatMap(o => {
      const busy = new Inference();
      busy.held = true;
      if ("kind" in o) busy.params = o;
      const found: [V.At, string[], boolean][] = [];
      V.holdsParameters(this.value(x, env, busy, "kind" in o ? [] : [o]), 0, [], found);
      return found.map(([at, on, called]) => ({ keeper: o as Keeper, at, on, stands: called ? "called" as const : "whole" as const }));
    });
  }
  /** Each write of a source of this module: the parameters it stores, and where. */
  private storeWrites() {
    for (const s of this.everySym()) {
      if (this.dataSources.has(s) && !this.outsideSources.has(s)) continue;
      for (const { e, env, path: at, init } of this.heldParts(s) ?? []) {
        const to = [this.declarationKey(s), ...at];
        for (const [x, xenv, path, stands] of this.storedParts(e, env, !init))
          // (an updater's own parameter is what the source held)
          for (const { keeper, at, on, stands: how } of this.standsFor(x, xenv, stands)) if (keeper !== e) this.keepStore(keeper, at, storePlaced(to, [...path, ...on], how));
      }
    }
  }
  /** As a signature says it: what this module calls while computing is called then, whoever hands it over; what is stored in
   *  a component's own source is that component's. */
  private closedStores(stores: [V.At, string[]][]): [V.At, string[]][] {
    const out = new Map<string, [V.At, string[]]>(), add = (at: V.At, to: string[]) => out.set(JSON.stringify([at, to]), [at, to]);
    for (const [at, to] of stores) {
      if (to[0] === V.CALLED) { add(at, to); continue; }
      const [path, tail] = storeEnd(to), rest = path.slice(1), called = (p: string[]) => [V.CALLED, storeName([to[0], ...p])];
      for (const whole of this.sourcesCalled(to[0])) {
        const [read, any] = V.splitAll(whole.slice(1));
        if (tail !== undefined) { if (storeMeets(rest, tail === V.ALL, read) || any) add(at, called(read)); }
        else if (read.length >= rest.length && storeMeets(rest, true, read.slice(0, rest.length))) add(V.atPart(at, [...read.slice(rest.length), ...(any ? [V.ALL] : [])]), called(read));
        else if (any && storeMeets(rest, true, read)) add(V.atPart(at, [V.ALL]), called(read));
      }
      if (!to[0].includes("#@")) add(at, to);
    }
    return [...out.values()].sort(storeCmp);
  }
  private calleeStores(f: Expr, env: Env, seen = new Set<Expr>()): [V.At, string[]][] {
    if (seen.has(f)) return [];
    seen.add(f);
    if (f.k === "fn") return this.storesOf(f);
    if (f.k === "id") { const s = env.lookup(f.name); if (s && (s.kind === "action" || s.kind === "fn")) return this.storesOf(s); }
    // a prop of a component of this module: what each application gives it
    const fp = fieldPath(f), s = fp && env.lookup(fp.root);
    if (s?.kind === "props") {
      const [field, ...more] = fp!.path;
      if (field === undefined || more.length) return [];
      return this.apps.filter(a => a.comp === s.region).flatMap(a => a.passed).filter(p => p.field === field).flatMap(p => this.calleeStores(p.e, p.env, seen));
    }
    const v = this.value(f, env);
    // (2026-12-21) a context's: what each provision of it in this module gives
    return [...v.stores ?? [], ...(v.inputs ?? []).flatMap(([, [key, ...rest]]) => key === "" ? [] : this.provisions.filter(p => p.key === key)
      .flatMap(p => rest.length ? V.selectPath(this.value(p.e, p.env), rest).stores ?? [] : this.calleeStores(p.e, p.env, seen)))];
  }
  /** Every function handed to what stores it, through each caller that passes on its own parameter or prop; then each that
   *  calls a command and is called while something is computed. */
  private handed() {
    this.storeWrites();
    if (!this.stores.size && ![...this.everySym()].some(s => s.sigStores?.length || s.value && V.hasStores(s.value))) return;
    this.freezing(true);
    const handed: Handed[] = [], seen = new Set<string>();
    for (let changed = true; changed;) {
      changed = false;
      for (const { f, args, env, line } of this.callSites) {
        const given: [Expr, string[], string[]][] = [];
        // a list method gives its callback each item
        const m = methodCallee(f);
        if (m && DRAFT_CALLBACKS.has(m.p) && args.length) for (const [at, to] of this.calleeStores(args[0], env)) {
          const [from, , part] = V.atPicks(at);
          if (from === 0) given.push([m.o, ["*", ...part], to]);
        }
        const at = args.findIndex(a => a.k === "spread"), spread = at < 0 ? args.length : at;
        for (const [at, to] of this.calleeStores(f, env)) {
          const [from, on, part] = V.atPicks(at);
          for (const [i, a] of args.entries()) {
            if (a.k === "spread") given.push([a.e, ["*", ...part], to]);
            else if (i > spread || i === from || on && i > from) given.push([a, part, to]);
          }
        }
        for (const [e, part, to] of given) {
          const key = JSON.stringify([this.idOf(e), part, to]);
          if (seen.has(key)) continue;
          seen.add(key);
          const [want, all] = V.splitAll(part);
          for (const [x, xenv, path, stands] of this.storedParts(e, env, false)) {
            if (!storeAlong(path, want)) continue;
            for (const { keeper, at, on, stands: how } of this.standsFor(x, xenv, stands)) {
              const whole = [...path, ...on], rest = want.slice(whole.length);
              if (!storeAlong(whole, want) || rest.length && how === "called") continue;
              if (this.keepStore(keeper, how === "whole" ? V.atPart(at, [...rest, ...(all ? [V.ALL] : [])]) : at, storePlaced(to, whole.slice(want.length), how))) changed = true;
            }
          }
          handed.push({ e, env, part, to, by: f, line });
        }
      }
    }
    this.freezing(false);
    this.handedProps(handed);
    const reported = new Set<Expr>(), told = new Set<Expr>();
    for (const h of handed) {
      const [part, all] = V.splitAll(h.part), found: [string[], "action" | "io"][] = [];
      storeEffects(V.selectPath(this.value(h.e, h.env), part), [], found);
      const [path, tail] = storeEnd(h.to);
      let met: ["action" | "io", string] | undefined;
      for (const [q, effect] of found) {
        if (h.to[0] === V.CALLED) { if (all || !q.length) met = [effect, h.to[1]]; }
        else {
          const whole = [...path.slice(1), ...(tail === undefined ? q : [])];
          const read = this.sourcesCalled(h.to[0]).find(r => storeMeets(whole, tail === V.ALL, r.slice(1)) && !this.knownHeld(h.to[0], r.slice(1)));
          if (read) met = [effect, storeName(read)];
        }
        if (met) break;
      }
      if (met) told.add(h.by);
      if (!met || reported.has(h.e)) continue;
      reported.add(h.e);
      const [effect, name] = met;
      this.line = h.line;
      this.errAt(h.e, effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${show(h.by)}(…) stores this function, which ${effect === "action" ? "is an action" : "calls a command"}, and it is called while something is computed (${name}): what it does would be done again each time. Give it a function that only computes, or call ${name} in a handler or an action`);
    }
    // a function that gives another what it is to store: `give(put)`, `give(set) { set(x => fetchRate(x)) }`
    this.freezing(true);
    for (const { e, f, args, env, line } of this.callSites) {
      if (told.has(f)) continue;
      const v = this.value(f, env);
      if (!v.adapters && !v.result?.runs?.length && !this.listsFunctions(f, args, env)) continue;
      let met: ["action" | "io", string] | undefined;
      for (const [kind, to] of this.invocation(e, env, "sync").effects.stores ?? []) {
        const effect = V.atIx(kind) === 1 ? "action" : "io", [path, tail] = storeEnd(to);
        const read = to[0] === V.CALLED ? undefined : this.sourcesCalled(to[0]).find(r => storeMeets(path.slice(1), tail === V.ALL, r.slice(1)) && !this.knownHeld(to[0], r.slice(1)));
        if (to[0] === V.CALLED) met = [effect, to[1]]; else if (read) met = [effect, storeName(read)];
        if (met) break;
      }
      if (!met) continue;
      const [effect, name] = met;
      this.line = line;
      this.errAt(e, effect === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${show(f)}(…) has ${effect === "action" ? "an action" : "a function that calls a command"} stored, and it is called while something is computed (${name}): what it does would be done again each time. Store a function that only computes, or call ${name} in a handler or an action`);
    }
    this.freezing(false);
  }
  /** A component's prop handed to what calls it while computing: the component calls it then, as if in its view. */
  private handedProps(handed: Handed[]) {
    for (;;) {
      const before = this.calledSources.size;
      for (const h of handed) {
        const [want] = V.splitAll(h.part);
        for (const [x, xenv, path, stands] of this.storedParts(h.e, h.env, false)) {
          if (!storeAlong(path, want)) continue;
          const fp = stands === "whole" ? fieldPath(x) : undefined, s = fp && xenv.lookup(fp.root);
          const props: [Region, string[]][] = s?.kind === "props" ? [[s.region, [...fp!.path.map(k => k ?? "*"), ...want.slice(path.length)]]]
            : this.stored(x, xenv).flatMap(({ propOf: p }) => p ? [[p.comp, [p.field, V.ALL]] as [Region, string[]]] : []);
          if (!props.length) continue;
          for (const [at, to] of this.closedStores([[0, storePlaced(h.to, path.slice(want.length), stands)]])) {
            if (to[0] !== V.CALLED) continue;
            for (const [comp, p] of props) this.needed.push({ site: comp, path: ["", ...(V.splitAll(p)[1] ? p : [...p, ...V.atPath(at)])], line: h.line });
          }
        }
      }
      this.followInputs();
      if (this.calledSources.size === before) return;
    }
  }
  /** Whether what a source of this module holds there is already known to call a command: the call itself is refused. */
  private knownHeld(key: string, path: string[]): boolean {
    const s = [...this.everySym()].find(s => s.kind === "source" && s.fromModule === undefined && s.imported === undefined && this.declarationKey(s) === key);
    return !!s && !!V.invoke(V.selectPath(this.heldValue(s, new Inference()), V.splitAll(path)[0]), [], "sync").effects.effect;
  }
  /** O-4a: how long what made a function value lives, as a depth at the call: an instance bound here (`reg = make()` with
   *  `make` instantiating) lives as long as that binding's region; a prop's, outside the component; anything else, as far as
   *  the checker can tell, as long as the module. */
  private madeDepth(f: Expr, env: Env): number {
    const fp = fieldPath(f); if (!fp) return 0;
    const s = env.lookup(fp.root); if (!s) return 0;
    if (s.kind === "props") return s.region.depth - 1;
    if (s.paramIx !== undefined || s.param) return 0;
    const bound = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
    if (bound?.e.k === "call" && this.value(bound.e.f, bound.env).instantiates) return s.region.depth;
    return 0;
  }
  /** O-4a: a parameter's owner and position, if the name is one. */
  private parameterOrigin(s: Sym | undefined): { keeper: Keeper; ix: number } | undefined {
    const keeper = s?.paramOf ?? s?.ofFn;
    return keeper && s?.paramIx !== undefined ? { keeper, ix: s.paramIx } : undefined;
  }
  /** O-4b: a stored name as a relay records it — relative to `owner`, whose parameters it may stand for. */
  private srcOf(c: Sym, owner: Keeper | undefined): Src {
    if (c.keepOf) return c.keepOf.keeper === owner ? { param: c.keepOf.at } : { keep: c.keepOf.keeper, at: c.keepOf.at };
    if (c.propOf) return { prop: c.propOf.comp, field: c.propOf.field };
    return { name: c };
  }
  private objIds = new Map<object, number>();
  /** An object's number, for a key. */
  private idOf(o: object): number { let n = this.objIds.get(o); if (n === undefined) this.objIds.set(o, n = this.objIds.size); return n; }
  private srcKey(src: Src): string {
    return "param" in src ? `a${JSON.stringify(src.param)}` : "name" in src ? `n${this.idOf(src.name)}` : "keep" in src ? `k${this.idOf(src.keep)}.${JSON.stringify(src.at)}` : `p${this.idOf(src.prop)}.${src.field}`;
  }
  /** O-4b: the name a recorded relay source stands for, where a call is checked (a mark for a parameter or a prop). */
  private srcSym(src: Src): Sym {
    if ("name" in src) return src.name;
    if ("keep" in src) return this.keepAt(src.keep, src.at);
    if ("prop" in src) return { kind: "props", name: src.field, region: src.prop, line: 0, propOf: { comp: src.prop, field: src.field } } as Sym;
    throw Error("a relay's own parameter is bound at its call");
  }
  private relayAlias(f: Expr, env: Env): [Expr, Env] {
    const seen = new Set<Sym>();
    while (f.k === "id") {
      const s = env.lookup(f.name);
      if (!s || (s.kind !== "eq" && s.kind !== "value") || s.paramIx !== undefined || seen.has(s)) break;
      const next = s.expr && s.env ? { e: s.expr, env: s.env } : s.val;
      if (next?.e.k !== "id") break;
      seen.add(s);
      f = next.e; env = next.env;
    }
    return [f, env];
  }
  /** C-3 (2026-12-18): a function that a call answers, written here or named (through aliases, each name once): the callee the
   *  calls start from, and each call's arguments with their scope, the first call first (\`curry(bump)()\` is \`curry\` with
   *  \`[[bump], []]\`; \`let d = defer(bump); d()\`'s \`d\` is \`defer\` with \`[[bump]]\`). The crate's \`call_chain\`. */
  private callChain(f: Expr, env: Env): { g: Expr; env: Env; chain: [Expr[], Env][] } | undefined {
    const chain: [Expr[], Env][] = [];
    for (const seen = new Set<Sym>(); ;) {
      if (f.k === "call") { chain.push([f.args, env]); f = f.f; continue; }
      if (f.k !== "id") break;
      const s = env.lookup(f.name);
      if (!s || s.paramIx !== undefined || (s.kind !== "eq" && s.kind !== "value") || seen.has(s)) break;
      seen.add(s);
      const next = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
      if (!next || (next.e.k !== "call" && next.e.k !== "id")) break;
      f = next.e; env = next.env;
    }
    if (!chain.length) return undefined;
    return { g: f, env, chain: chain.reverse() };
  }
  /** A closure written here, or the one a name is bound to (through aliases; 2026-12-18: each name once, it was 16 steps). */
  private closureOf(f: Expr, env: Env): { e: Extract<Expr, { k: "fn" }>; env: Env } | undefined {
    for (const seen = new Set<Sym>(); ;) {
      if (f.k === "fn") return { e: f, env };
      if (f.k !== "id") return undefined;
      const s = env.lookup(f.name); if (!s || s.paramIx !== undefined || seen.has(s)) return undefined;
      seen.add(s);
      const next = s.val ?? ((s.kind === "eq" || s.kind === "value") && s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
      if (!next) return undefined;
      f = next.e; env = next.env;
    }
  }
  // ---- C-3, O-4b: what a function calls before its call ends, and so what an effect's apply block runs (the crate's
  // check/called.rs). One walk (2026-12-19; it replaced `invokes` beside `passes` and `hands`, and the launch that followed
  // each): a body's calls are followed to the parameters, closures, actions and values that each callee and each argument
  // may be. One rule decides where nothing is known: a function given to a callee that is not known here (a parameter, a
  // part of one, what calling one answers) is run there and then, with what calling it answers, by the body that gives it.
  /** What `x` may be at a field path: through choices, the names of `let`s and equations, `for … of`, records and lists
   *  written here, and what a call answers — an argument it was given (`through`), or what its callee's body answers. A
   *  record or list called whole is each thing it holds. */
  private leaves(x: Expr, env0: Env, path0: string[]): Leaf[] {
    const out: Leaf[] = [], met = new Set<string>();
    // the callables whose answers are read: a parameter of one is what its call gives (`through`), not a leaf
    const work: [Expr, Env, string[], Keeper[]][] = [[x, env0, path0, []]];
    while (work.length) {
      const [e, env, p, inside] = work.pop()!;
      const path = V.within(p, 2 * V.DEEPEST), first = path[0];
      const key = `${this.idOf(e)} ${inside.map(k => this.idOf(k)).join()} ${path.join("\u0001")}`;
      if (met.has(key)) continue;
      met.add(key);
      const whole = !path.length || first === V.ALL, answers = first === V.ANSWER || first === V.ALL;
      const push = (e: Expr, env: Env, path: string[]) => { work.push([e, env, path, inside]); };
      const leaf = () => { out.push({ e, env, rest: path }); };
      // past the answer read first; everything below stays everything
      const answer = (k: Keeper, rs: [Expr, Env][]) => { for (const [r, renv] of rs) work.push([r, renv, first === V.ALL ? path : path.slice(1), inside.includes(k) ? inside : [...inside, k]]); };
      switch (e.k) {
        case "spread": case "await": push(e.e, env, path); break;
        case "if": push(e.t, env, path); push(e.f, env, path); break;
        case "bin": if (e.op === "??" || e.op === "||" || e.op === "&&") { push(e.l, env, path); push(e.r, env, path); } else leaf(); break;
        case "rec":
          if (first === V.ANSWER) break;
          for (const f of e.fields) {
            if ("spread" in f) push(f.spread, env, path);
            else if (whole) push(f.v, env, path);
            else if (f.computed || first === "*" || f.key === first) push(f.v, env, path.slice(1));
          }
          break;
        // an item: at its index, or after a spread any of them; a name is the list's own method, not an item's
        case "arr": {
          if (first === V.ANSWER || !whole && first !== "*" && !/^\+?[0-9]+$/.test(first)) break;
          let spread = false;
          e.items.forEach((y, i) => {
            spread ||= y.k === "spread";
            if (spread || whole || first === "*" || Number(first) === i) push(y, env, whole || y.k === "spread" ? path : path.slice(1));
          });
          break;
        }
        case "fn": if (answers) answer(e, this.answersOf(e, env)); leaf(); break;
        case "id": {
          const s = env.lookup(e.name); if (!s) { leaf(); break; }
          const o = this.parameterOrigin(s);
          if (o) { if (!inside.includes(o.keeper)) out.push({ e, env, rest: path, param: [o.keeper, this.atOf(o, path)] }); break; }
          if (s.iterOf) { push(s.iterOf.e, s.iterOf.env, ["*", ...path]); break; }
          const next = s.kind === "eq" || s.kind === "value" ? s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined) : undefined;
          if (next) { push(next.e, next.env, path); break; }
          if (answers) answer(s, this.answersOfNamed(s));
          leaf(); break;
        }
        // a prop's field is the component's caller's
        case "member": if (e.o.k === "id" && env.lookup(e.o.name)?.kind === "props") leaf(); else push(e.o, env, [e.p, ...path]); break;
        case "index": push(e.o, env, [litKey(e.i) ?? "*", ...path]); break;
        case "call": {
          for (const [y, yenv, at, runs] of this.through(e, env, path)) if (!runs) push(y, yenv, at);
          const m = methodCallee(e.f);
          if (m && ITEM_OF.has(m.p)) push(m.o, env, ["*", ...path]);
          if (m && ITEMS_OF.has(m.p)) push(m.o, env, path);
          // A bound call already has the keys of this instance.
          if (!this.sourceBindings.has(e)) push(e.f, env, [V.ANSWER, ...path]);
          leaf(); break;
        }
        default: leaf();
      }
    }
    return out;
  }
  /** A parameter, at a field path read from it. */
  private atOf(o: { keeper: Keeper; ix: number }, path: string[]): V.At {
    const rest = "kind" in o.keeper ? o.keeper.params?.[o.ix]?.rest : o.keeper.k === "fn" && o.keeper.rest && o.ix + 1 === o.keeper.params.length;
    const at = rest ? V.atOfRest(o.ix, path) : V.mkAt(o.ix, path);
    return V.atBounded(V.atIx(at), V.atPath(at));
  }
  /** C-3, O-4b: the parameters `x` is, or is a part of, or is what calling one answers: each at its path. */
  private parameterParts(x: Expr, env: Env): [Keeper, V.At][] {
    const out = new Map<string, [Keeper, V.At]>();
    for (const l of this.leaves(x, env, [])) if (l.param) out.set(this.paramKey(l.param), l.param);
    return [...out.values()];
  }
  private paramKey([k, at]: [Keeper, V.At]): string { return `${this.idOf(k)}:${JSON.stringify(at)}`; }
  /** What a closure written here answers: its expression, or each `return`. */
  private answersOf(f: Extract<Expr, { k: "fn" }>, env: Env): [Expr, Env][] {
    return f.stmts ? this.returnedAt(f.stmts) : [[f.body, this.ownEnv(f.body, env)]];
  }
  /** What a fn or an action of this module answers. */
  private answersOfNamed(s: Sym): [Expr, Env][] {
    return s.actDecl ? this.returnedAt(s.actDecl.body) : s.kind === "fn" && s.fnTail && s.fnEnv ? [[s.fnTail, s.fnEnv]] : [];
  }
  private returnedAt(ss: Stmt[]): [Expr, Env][] {
    return returnedExprs(ss).flatMap((e): [Expr, Env][] => { const at = this.nodes.get(e); return at ? [[e, at.env]] : []; });
  }
  /** The arguments of the call `y` (or of the calls before it: `curry(bump)()`) that its answer is, at a field path, and
   *  (`true`) those that calling it there runs. Its first callee's value says it: a place (`V.Value.args`) is a parameter,
   *  one level out for each call. */
  private through(y: Expr, env: Env, path: string[]): [Expr, Env, string[], boolean][] {
    const c = this.callChain(y, env); if (!c) return [];
    let v: V.Value | undefined = this.value(c.g, c.env);
    for (let i = 0; i < c.chain.length; i++) { v = v.result; if (!v) return []; }
    const [p, deep] = V.splitAll(path), answers = p.filter(k => k === V.ANSWER).length, out: [Expr, Env, string[], boolean][] = [];
    V.reached(V.selectPath(v, p), deep, (t, m) => {
      const place = ([d, arg, q]: NonNullable<V.Value["args"]>[number], and: string[]) => {
        const up = d - answers - m.level, site = up < 0 ? undefined : c.chain[c.chain.length - 1 - up];
        if (!site || typeof arg === "object" && "context" in arg) return;
        const to = [...q, ...and, ...(m.all ? [V.ALL] : [])], at = typeof arg === "number" ? V.mkAt(arg, to) : V.atOfRest(arg.rest, to);
        for (const [x, p] of argsAt(site[0], V.atBounded(V.atIx(at), V.atPath(at)))) out.push([x, this.ownEnv(x, site[1]), p, m.runs]);
      };
      for (const a of t.args ?? []) place(a, []);
      for (const [target, , q] of t.answers ?? []) for (const a of target.args ?? []) place(a, [V.ANSWER, ...q.filter(k => k !== V.SNAPSHOT)]);
    });
    return out;
  }
  /** Each part is called: the parameters, callables and writes it reaches. */
  private callParts(work: CalledPart[], out: CallsOf): void {
    const met = new Set<string>();
    while (work.length) {
      const [x, env, path0] = work.pop()!;
      const key = `${this.idOf(x)} ${path0.join("\u0001")}`;
      if (met.has(key)) continue;
      met.add(key);
      for (const l of this.leaves(x, env, path0)) {
        if (l.param) { out.params.set(this.paramKey(l.param), l.param); continue; }
        const [path, deep] = V.splitAll(l.rest);
        const s = l.e.k === "id" ? l.env.lookup(l.e.name) : undefined;
        const own: Keeper | undefined = path.length ? undefined : l.e.k === "fn" ? l.e : s && (s.kind === "action" || s.kind === "fn") ? s : undefined;
        if (own) out.calls.add(own);
        // A different write can put a container where a function
        // stands. Calling that function doesn't call its siblings or
        // descendants. Keep whole, dynamic and opaque calls conservative.
        let target = V.selectPath(this.value(l.e, l.env), path);
        if (path.length && !deep && !target.opaque && !path.includes("*") && target.fields) {
          target = { ...target };
          delete target.fields;
        }
        V.reached(target, deep, t => {
          if (t.opaque) out.writes.add(V.ANY_WRITE);
          for (const w of t.writes ?? []) out.writes.add(w);
          for (const id of t.local ?? []) out.calls.add(this.locals[id]);
        });
        if (l.e.k === "call") for (const [y, yenv, p, runs] of this.through(l.e, l.env, l.rest)) if (runs) work.push([y, yenv, p]);
      }
    }
  }
  /** A call in a body: its callee, and the arguments that callee calls — all of them, where it is not known. */
  private callAt(f: Expr, args: Expr[], at: Env, out: CallsOf): void {
    const own = (x: Expr) => this.ownEnv(x, at);
    const invoked = (f: Expr): V.At[] => this.parameterParts(f, own(f)).length ? [V.everyAt()] : this.value(f, own(f)).invokes ?? [];
    const given = (ats: V.At[]) => ats.flatMap(at => argsAt(args, at)).map(([x, p]): CalledPart => [x, own(x), p]);
    const work = given(invoked(f));
    work.push([f, own(f), []]);
    if (f.k === "id" && (f.name === "onFlush" || f.name === "onSettled") && !own(f).lookup(f.name)) work.push(...given([0]));
    // a list method calls its callback with the list's items (and the list, and what the callback answered before)
    const m = methodCallee(f), cb = args[0];
    if (m && cb && DRAFT_CALLBACKS.has(m.p)) {
      work.push([cb, own(cb), []]);
      const first = ITEM_FIRST.has(m.p), reduce = m.p.startsWith("reduce"), add = (x: Expr, p: string[]) => { work.push([x, own(x), p]); };
      for (const at of invoked(cb)) {
        const [from, on, list] = V.atPicks(at), item = ["*", ...list];
        for (let i = from; i < (on ? 4 : from + 1); i++) {
          if (i === 0 && first || i === 1 && reduce || i < 2 && !first && !reduce) add(m.o, item);
          else if (i === 2 && first || i === 3 && reduce) add(m.o, list);
          // what it answered before may hold any item
          else if (i === 0 && reduce) { add(m.o, ["*", V.ALL]); if (args[1]) add(args[1], list); add(cb, [V.ANSWER, ...list]); }
        }
      }
    }
    this.callParts(work, out);
  }
  private reachedBy(roots: [(Expr | Stmt)[], Env][]): CallsOf {
    const out = nothingReached();
    for (const [body, at] of roots) {
      const go = (n: Expr | Stmt): void => {
        if (n.k === "fn" || n.k === "serverfn") return;
        if (n.k === "call") this.callAt(n.f, n.args, this.ownEnv(n, at), out);
        subExprs(n as Expr).forEach(go);
      };
      body.forEach(go);
    }
    return out;
  }
  /** For a message: the first call of a run's body that may call a function the checker cannot follow, and the type that
   *  says so, where one is written. */
  private unfollowed(body: Stmt[], env: Env): [string, string | undefined] | undefined {
    let found: [string, string | undefined] | undefined;
    const go = (n: Expr | Stmt): void => {
      if (found) return;
      if (n.k === "call") {
        const at = this.ownEnv(n, env), out = nothingReached();
        this.callAt(n.f, n.args, at, out);
        if (out.writes.has(V.ANY_WRITE)) {
          let ty: string | undefined;
          for (const x of [n.f, ...n.args]) if ((ty = this.unreadType(x, this.ownEnv(x, at))) !== undefined) break;
          found = [show(n.f), ty];
          return;
        }
      }
      subExprs(n as Expr).forEach(go);
    };
    body.forEach(go);
    return found;
  }
  private reachedFrom(e: Expr, env: Env): Set<string> {
    const out = nothingReached();
    this.callParts([[e, this.ownEnv(e, env), []]], out);
    return out.writes;
  }
  /** C-3: publish calls and writes together. Each call reads the keys of
   *  its actual receiver, including a binding inside another factory. */
  private reachCalls(): Settled[] {
    const bodies: CalledBody[] = [], index = new Map<Keeper, number>();
    // a callable met twice (none is expected) is the union of its bodies
    const add = (owner: Keeper | undefined, run: number | undefined, roots: CalledBody["roots"]) => {
      const i = owner && index.get(owner);
      if (i !== undefined) { bodies[i].roots.push(...roots); return; }
      if (owner) index.set(owner, bodies.length);
      bodies.push({ owner, run, roots });
    };
    for (const s of this.valueFns) if (s.fnTail && s.fnEnv && s.fnDecl) add(s, undefined, [[s.fnDecl.decls as unknown as Expr[], s.fnEnv], [[s.fnTail], s.fnEnv]]);   // declarations walk like statements (`subExprs` is shape-generic)
    const applied = new Set(this.applies.map(a => a.run));
    for (const [i, r] of this.runs.entries()) { const owner = r.self ?? r.fn; if (owner || applied.has(i)) add(owner, i, [[r.stmts, r.env]]); }
    for (const [e, { env }] of this.nodes) if (e.k === "fn" && !e.stmts) add(e, undefined, [[[e.body], env]]);
    const order = this.calleesFirst(bodies, index), arity = new Map<Keeper, number>();
    for (const s of this.everySym(bodies)) { const o = this.parameterOrigin(s); if (o) arity.set(o.keeper, Math.max(arity.get(o.keeper) ?? 0, o.ix + 1)); }
    const bound = bodies.length + (1 + [...arity.values()].reduce((a, b) => a + b, 0)) * (V.DEEPEST + 2);
    const direct = this.runs.map(r => new Set(r.facts.writes.flatMap(w => {
      const s = r.env.lookup(w.name), key = s && this.sourceKeys.get(s);
      return key === undefined ? [] : [key];
    })));
    const reached = bodies.map(nothingReached);
    for (let round = 0; round <= bound; round++) {
      let changed = false;
      // a round's inferences share their results: the last round changes nothing
      this.freezing(true);
      for (const i of order) {
        const r = this.reachedBy(bodies[i].roots), owner = bodies[i].owner;
        // the parameters of the callables around it that a callable it calls calls
        for (const k of r.calls) {
          const j = index.get(k); if (j === undefined) continue;
          for (const [key, p] of reached[j].params) if (p[0] !== k) r.params.set(key, p);
        }
        const j = bodies[i].run;
        if (j !== undefined) for (const key of direct[j]) r.writes.add(key);
        if (round === bound) r.writes.add(V.ANY_WRITE);
        if (r.writes.size !== reached[i].writes.size || [...r.writes].some(k => !reached[i].writes.has(k))) changed = true;
        const before = reached[i].params;
        if (r.params.size !== before.size || [...r.params.keys()].some(k => !before.has(k))) changed = true;
        if (owner) {
          let ats: V.At[] = [];
          for (const [k, at] of [...r.params.values()].sort((a, b) => V.atCmp(a[1], b[1]))) if (k === owner) V.atJoin(ats, at);
          if (round === bound) ats = Array.from({ length: arity.get(owner) ?? 0 }, (_, i): V.At => [i, [V.ALL]]);
          const writes = [...r.writes].sort();
          if ("kind" in owner) { owner.sigInvokes = ats; owner.sigWrites = writes; }
          else { this.arrowInvokes.set(owner, ats); this.arrowWrites.set(owner, writes); }
        }
        reached[i] = r;
      }
      this.freezing(false);
      if (!changed) break;
    }
    // W-6 uses the same selected callees as C-3.
    for (const [e, env, line, place] of this.setters) {
      const v = this.value(e, env);
      if (!v.effect && !v.local?.length && !v.writes?.length && !v.mutates?.length && e.k !== "fn") continue;
      if (e.k !== "fn" && V.mutatesAt(v, []).some(a => V.atTakes(a, 0))) {
        this.line = line;
        this.errAt(e, "MUTATION_IN_PLACE", "W-1a", `${show(e)} mutates its borrowed argument. Return a changed copy for \`${place}\` instead.`);
      }
      const todo = (v.local ?? []).map(id => this.locals[id]), seen = new Set<Keeper>();
      if (e.k === "fn") todo.push(e);
      let action = !todo.length && v.effect === "action", write = !!v.writes?.some(w => w !== V.ANY_WRITE);
      while (todo.length) {
        const k = todo.pop()!;
        if (seen.has(k)) continue;
        seen.add(k);
        if ("kind" in k && k.kind === "action") { action = true; break; }
        const i = index.get(k);
        if (i === undefined) continue;
        const j = bodies[i].run;
        if (j !== undefined) {
          const r = this.runs[j];
          write ||= !!r.facts.writes.length || !!r.facts.guessed.length || r.facts.inline;
          action ||= r.facts.calls.some(c => this.value(c.f, this.ownEnv(c.f, r.env)).effect === "action");
        }
        todo.push(...reached[i].calls);
      }
      if (action || write) {
        this.line = line;
        this.errAt(e, action ? "ACTION_IN_SETTER" : "WRITE_IN_SETTER", "W-6", `The updater for \`${place}\` ${action ? "starts an action" : "writes or guesses state"}. Return only the replacement. Move the other work into the surrounding handler or action.`);
      }
    }
    const out = this.runs.map((): Settled => ({ writes: new Set(), runs: [] }));
    for (const [i, { run }] of bodies.entries()) {
      if (run === undefined) continue;
      out[run].writes = reached[i].writes;
      if (!applied.size) continue;
      const seen = new Set<number>(), stack = [i];
      while (stack.length) {
        const n = stack.pop()!;
        if (seen.has(n)) continue;
        seen.add(n);
        for (const k of reached[n].calls) {
          const b = index.get(k); if (b === undefined) continue;
          const j = bodies[b].run;
          if (j === undefined) stack.push(b); else out[run].runs.push(j);
        }
      }
    }
    return out;
  }
  /** Every name this module binds. */
  private *everySym(bodies: CalledBody[] = []): Generator<Sym> {
    const envs = new Set<Env>(), add = (env: Env | null) => { for (let x = env; x && !envs.has(x); x = x.parent) envs.add(x); };
    for (const { env } of this.nodes.values()) add(env);
    for (const b of bodies) for (const [, env] of b.roots) add(env);
    for (const x of envs) yield* x.vars.values();
  }
  /** The bodies, each after those of the callables it names (through aliases), depth first. */
  private calleesFirst(bodies: CalledBody[], index: Map<Keeper, number>): number[] {
    const deps = bodies.map(({ roots }) => {
      const out = new Set<number>();
      for (const [body, at] of roots) {
        const go = (n: Expr | Stmt): void => {
          let k: Keeper | undefined;
          if (n.k === "fn") k = n;
          else if (n.k === "id") { const env = this.ownEnv(n, at), s = env.lookup(n.name); k = s && (index.has(s) ? s : this.closureOf(n, env)?.e); }
          const j = k && index.get(k);
          if (j !== undefined) out.add(j);
          subExprs(n as Expr).forEach(go);
        };
        body.forEach(go);
      }
      return [...out];
    });
    const order: number[] = [], entered = new Set<number>();
    for (let start = 0; start < bodies.length; start++) {
      if (entered.has(start)) continue;
      entered.add(start);
      const stack: [number, number][] = [[start, 0]];
      while (stack.length) {
        const top = stack[stack.length - 1], w = deps[top[0]][top[1]];
        if (w === undefined) { order.push(top[0]); stack.pop(); continue; }
        top[1]++;
        if (!entered.has(w)) { entered.add(w); stack.push([w, 0]); }
      }
    }
    return order;
  }
  /** O-4b: what a callee relays: a fn, action or closure of this module (what its body hands its parameters), or an import's
   *  signature (`relays(...)`). */
  private relayFacts(f: Expr, env: Env): [V.At, number, Src][] {
    [f, env] = this.relayAlias(f, env);
    if (f.k === "id") { const s = env.lookup(f.name); if (s?.sigRelays?.length) return s.sigRelays.map(r => [V.relayAt(r), r[1], { param: r[2] }]); }
    const c = this.calleeNamed(f, env);
    if (c && "keeper" in c) return [...(this.relays.get(c.keeper)?.values() ?? [])];
    const v = this.value(f, env);
    const facts: [V.At, number, Src][] = (v.relays ?? []).map(r => [V.relayAt(r), r[1], { param: r[2] }]);
    for (const id of v.local ?? []) for (const fact of this.relays.get(this.locals[id])?.values() ?? [])
      if (!("param" in fact[2])) facts.push(fact);
    return facts;
  }
  private limit(site: Region, t: string): number { return t.startsWith("d:") ? +t.slice(2) : this.provAnchor(site, t.slice(2)); }
  /** (2026-12-19) `stored` of what `e` holds at a field path (`o.k`, what calling it answers): where a callee keeps only that. */
  private storedAt(e: Expr, env: Env, path: string[], state = captureWalk()): Sym[] {
    if (!path.length || V.splitAll(path)[1]) return this.stored(e, env, false, state);
    return this.leaves(e, env, path).flatMap(l => {
      if (l.param) return [this.keepAt(...l.param)];
      // the part of a source it names, further on the same path (`b[0][1]`, where `b := [a]`)
      const fp = !l.rest.length || l.rest.includes(V.ANSWER) ? null : l.e.k === "id" ? { root: l.e.name, path: [] } : fieldPath(l.e), s = fp && l.env.lookup(fp.root);
      if (fp && s?.kind === "source") return this.sourcePart(l.e, s, [...fp.path.map(k => k ?? "*"), ...l.rest], l.env, state);
      return this.stored(l.e, l.env, l.rest.includes(V.ANSWER), state);
    });
  }
  private keptSaid = new Set<string>();
  /** O-4a at a call: a closure passed to a parameter its callee keeps must not capture a name that ends before where it is
   *  kept. A parameter or prop passed on is kept by the caller too. */
  private keptCalls(): boolean {
    let changed = false;
    const change = () => { changed = true; };
    const expand = (args: Expr[]): Expr[] => args.flatMap(a => a.k === "spread" && a.e.k === "arr" ? expand(a.e.items) : [a]);
    for (const { f, args: raw, env } of this.callSites) {
      const args = expand(raw);
      for (const [keeper, at] of this.parameterParts(f, env)) {
        let unknown = false;
        for (const [j, a] of args.entries()) {
          unknown ||= a.k === "spread";
          for (const c of this.stored(a, env)) {
            if (unknown && c.keepOf && this.keepParam(c.keepOf, "d:0")) change();
            if (this.relay(keeper, at, j, this.srcOf(c, keeper))) change();
          }
        }
      }
    }
    for (const { f, args: raw, env, line } of this.callSites) {
      const args = expand(raw), callee = this.callee(f, env);
      if (callee && "prop" in callee) {
        args.forEach((a, i) => {
          if (a.k === "spread") return;
          if (this.lend(callee.prop, callee.field, i, this.stored(a, env))) change();
          if (this.lend(callee.prop, `${callee.field}()`, i, this.stored(a, env, true))) change();
        });
        continue;
      }
      const storedArgs = (at: V.At) => argsAt(args, at).flatMap(([x, path]) => this.storedAt(x, env, path));
      const facts = this.relayFacts(f, env);
      let budget = 1024, widened = false;
      close: for (;;) {
        const n = facts.length;
        for (const [r, slot, to] of facts.slice(0, n)) {
          if (!("param" in to)) continue;
          // the receiver is what the argument holds at the path called: each thing's relays
          for (const [receiver, path] of argsAt(args, r)) for (const l of this.leaves(receiver, env, path)) {
            if (l.param) continue;
            const inner = l.rest.length ? (V.selectPath(this.value(l.e, l.env), V.splitAll(l.rest)[0]).relays ?? []).map((x): [V.At, number, Src] => [V.relayAt(x), x[1], { param: x[2] }]) : this.relayFacts(l.e, l.env);
            for (const [input, position, source] of inner) {
              if (!V.atTakes(input, slot)) continue;
              for (const [owner, p, src] of facts.slice(0, n)) {
                if (!budget--) { widened = true; break close; }
                if ("param" in source && (V.atCmp(owner, r) !== 0 || !V.atTakes(source.param, p))) continue;
                const actual: Src = !("param" in source) ? source : "param" in src ? { param: V.atPart(src.param, V.atPicks(source.param)[2]) } : src;
                const edge = V.atPart(to.param, V.atPicks(input)[2]);
                if (!facts.some(([k, j, a]) => V.atCmp(k, edge) === 0 && j === position && this.srcKey(a) === this.srcKey(actual))) facts.push([edge, position, actual]);
              }
            }
          }
        }
        if (facts.length === n) break;
      }
      // O-4b (2026-12-17): a list method calls its callback with each item (and the list) now. A callback that keeps an
      // argument keeps the items; one that calls its item with something hands that to each item.
      const listed: [Set<string>, Sym[], string | undefined][] = [], method = methodCallee(f);
      if (method && DRAFT_CALLBACKS.has(method.p) && args.length && args[0].k !== "spread") {
        const cb = args[0], o = method.o, target = this.callee(cb, env);
        // of an item, or of the list
        for (let i = 0; i < 4; i++) for (const [path, ts] of keptSorted(this.keptPaths(target, i, false))) listed.push([ts, [...this.storedAt(o, env, path), ...(path.length ? this.storedAt(o, env, ["*", ...path]) : [])], undefined]);
        for (const [, p, src] of this.relayFacts(cb, env)) {
          const actual: Sym[] = "param" in src ? this.stored(o, env) : [this.srcSym(src)];
          for (const l of this.leaves(o, env, ["*"])) for (const [, ts] of keptSorted(this.relayTo(l, p, actual, change))) listed.push([ts, actual, show(l.e)]);
        }
      }
      if (!callee && !facts.length && !listed.length) continue;
      const check = (ts: Set<string>, cap: Sym[], receiver?: string) => {
        for (const t of ts) {
          const limit = this.limit(env.region, t);
          const leak = cap.find(c => this.unmarked(c) && c.region.depth > limit);
          // one message per call and name kept, whatever the ways
          const key = `${line} ${leak?.name} ${show(f)}`;
          if (leak && !this.keptSaid.has(key)) {
            this.keptSaid.add(key);
            this.line = line;
            const typed = callee && "opaque" in callee ? this.unreadType(f, env) : undefined;
            this.err("REGION_ESCAPE", receiver === undefined ? "O-4a" : "O-4b", receiver === undefined
              ? `${show(f)}(…): the closure passed captures ${leak.name} (declared in a region that ends sooner), and ${show(f)} keeps that argument (stores it, or passes it to what does) where it outlives it${typed === undefined ? "" : ` — a value of type \`${typed}\` may hold a function, for all the checker can read of that type: ${READABLE}`}`
              : `${show(f)}(…): ${show(f)} calls ${receiver} with a closure that captures ${leak.name} (declared in a region that ends sooner), and ${receiver} keeps that argument (stores it, or passes it to what does) where it outlives it`);
          }
          for (const c of cap) {
            if (c.propOf && limit < c.propOf.comp.depth && this.retain(c.propOf.comp, c.propOf.field, t)) change();
            if (c.keepOf && this.keepParam(c.keepOf, t)) change();
          }
        }
      };
      const at = args.findIndex(a => a.k === "spread"), spread = at < 0 ? args.length : at;
      args.forEach((a, i) => {
        const kept = this.keptPaths(callee, Math.min(i, spread), i >= spread);
        if (widened || spread < args.length && facts.some(([r, , s]) => "param" in s && (V.atIx(r) >= spread || V.atIx(s.param) >= spread) && (V.atTakes(s.param, i) || V.atIx(s.param) >= spread && i >= spread))) keptAdd(kept, [], ["d:0"]);
        for (const [path, ts] of keptSorted(kept)) check(ts, this.storedAt(a, env, path));
      });
      // O-4b through a relay: the receiver passed at r is called with what the relay hands it at p.
      for (const [r, p, src] of facts) {
        const actual: Sym[] = "param" in src ? storedArgs(src.param) : [this.srcSym(src)];
        for (const [receiver, path] of argsAt(args, r)) for (const l of this.leaves(receiver, env, path))
          for (const [path, ts] of keptSorted(this.relayTo(l, p, actual, change))) check(ts, "param" in src && path.length ? storedArgs(V.atPart(src.param, path)) : actual, show(receiver));
      }
      for (const [ts, cap, receiver] of listed) check(ts, cap, receiver);
    }
    return changed;
  }
  /** O-4a at an application: a component that calls a function prop with a closure over its own names lends that closure;
   *  the function passed must not keep it where it outlives the component's place. */
  private lentProps(): boolean {
    let changed = false;
    for (const a of this.apps) {
      const lent = new Map<string, Set<number>>();
      for (const [f, ps] of this.lends.get(a.comp) ?? []) lent.set(f, new Set(ps));
      for (const [f, ps] of Object.entries(a.comp.sig?.lends ?? {})) { let s = lent.get(f); if (!s) lent.set(f, s = new Set()); for (const p of ps) s.add(p); }
      const params = this.lendParams.get(a.comp);
      if (!lent.size && !params?.size) continue;
      const siteDepth = a.site.depth, compDepth = a.comp.depth;
      for (const x of a.passed) for (const answers of [false, true]) {
        const key = answers ? `${x.field}()` : x.field;
        const positions = new Set<number>([...(lent.get(key) ?? []), ...(params?.get(key)?.keys() ?? [])]);
        for (const i of [...positions].sort((p, q) => p - q)) {
          const callee = this.callee(x.e, x.env);
          if (callee && "prop" in callee) {
            if (lent.get(key)?.has(i)) {
              let m = this.lends.get(callee.prop); if (!m) this.lends.set(callee.prop, m = new Map());
              const to = answers ? `${callee.field}()` : callee.field;
              let ps = m.get(to); if (!ps) m.set(to, ps = new Set());
              if (!ps.has(i)) { ps.add(i); changed = true; }
            }
            continue;
          }
          const kept = [...this.keptPaths(callee, i, false).values()].filter(([path]) => (!V.splitAll(path)[1] && path.includes(V.ANSWER)) === answers);
          if (!kept.some(([, ts]) => [...ts].some(t => this.limit(a.site, t) < siteDepth))) continue;
          if (lent.get(key)?.has(i)) { this.line = a.line; this.err("REGION_ESCAPE", "O-4a", `<${a.tag} ${x.field}={…}>: ${a.tag} calls ${x.field} with a closure over its own names, and the function passed keeps that argument (stores it, or passes it to what does) where it outlives ${a.tag}`); }
          for (const k of params?.get(key)?.get(i)?.values() ?? []) if (this.keepParam(k, `d:${compDepth - 1}`)) changed = true;
        }
      }
    }
    return changed;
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
  private drafts = new Map<Region, Draft[]>();
  private editors: { s: Sym; attrs: Extract<Markup, { k: "el" }>["attrs"]; env: Env; line: number }[] = [];   // unkeyed applications of a component of rx
  /** RG-2e: an editor that keeps a draft seeded from its props while they move on to another entity, and uses the draft
   *  beside what they say now. Advice: the program may mean to keep it. Three facts of the text: the component writes a
   *  `source x := peek(props.…)`; an action or a closure of its reads x and another field of the props; what that field is
   *  given here can be replaced. */
  /** RG-2e (2026-12-17): whether a row around `env` over a list of one identity of what `e` reads, `for k in [cur.id]` around
   *  `note={cur}`, ends the application whenever that changes: as `key={cur.id}` does. */
  private rowKeyed(e: Expr, env: Env): boolean {
    const names = new Set<string>(); readsOutsidePeek(e, names);
    const keys: Sym[] = [];
    for (let at: Env | null = env; at; at = at.parent) for (const s of at.vars.values()) {
      const list = s.rowOf?.e;
      if (list?.k !== "arr" || list.items.length !== 1) continue;
      const item = list.items[0], root = item.k === "id" ? (this.sortOf(item, s.rowOf!.env) === "scalar" ? item.name : undefined) : fieldPath(item)?.root, t = root === undefined ? undefined : s.rowOf!.env.lookup(root);   // a record source is one object however often it is replaced (ST-1): a row over it is not renewed
      if (t) keys.push(t);
    }
    return names.size > 0 && [...names].every(n => { const s = env.lookup(n); return !!s && keys.includes(s); });
  }
  private draftIdentity() {
    const given = new Map<Region, PropReads>(), at = new Map<Region, Draft[]>();
    for (const [r, s] of this.compSyms) if (s.comp && s.compRegion === r) { given.set(r, givenNames(s.comp)); at.set(r, draftsOf(s.comp, given.get(r)!)); }
    const of = (r: Region) => at.get(r) ?? r.sig?.drafts ?? [];
    /** The attributes of an application that give one of `fields` (any, where it is not known which), but for what a row around it renews. */
    const giving = ({ attrs, env }: (typeof this.editors)[number], fields: string[]) => attrs.filter(a => (!fields.length || fields.includes(a.name)) && !this.rowKeyed(a.e, env));
    // a component that hands on its own prop has the draft of the one it hands it to
    for (let more = true; more; ) {
      more = false;
      for (const ed of this.editors) {
        const owner = ed.env.region.component, mine = owner && at.get(owner); if (!mine) continue;
        for (const [name, seed, uses, inner = ed.s.name] of [...of(ed.s.compRegion!)]) for (const [, ...fields] of uses) for (const a of giving(ed, fields)) {
          const reads = new Map<string, string[]>(); givenReads(a.e, given.get(owner)!, reads, new Set());
          for (const [path, fs] of reads) {
            const root = path.split(/[.[?]/, 1)[0], k = ed.env.lookup(root)?.kind; if (k !== "props" && k !== "eq") continue;
            let row = mine.find(d => d[0] === name && d[3] === inner); if (!row) mine.push(row = [name, seed, [], inner]);
            if (!row[2].some(u => u[0] === path)) { row[2].push([path, ...fs]); more = true; }
          }
        }
      }
    }
    this.drafts = at;
    for (const ed of this.editors) {
      const tag = ed.s.name;
      for (const [name, seed, uses, inner] of of(ed.s.compRegion!)) {
        const other = uses.find(([, ...fields]) => giving(ed, fields).some(a => this.replaceable(a.e, ed.env)));
        if (!other) continue;
        const who = inner ? `the <${inner}> in <${tag}>` : `<${tag}>`;
        this.advice.push({ line: ed.line, code: "DRAFT_IDENTITY", rule: "RG-2e", file: this.opts.file,
          msg: `${who} ${seed ? `takes ${name} from ${seed} once` : `keeps in ${name} what is typed`}, and ${inner ? `<${tag}> gives it` : "uses it beside"} ${other[0]}, which can change to another entity's here: what was typed for one is then sent as the other's. Give the editor a key, \`<${tag} key={…id} … />\`, so that it starts over, or write ${name} in an \`effect changes (…)\` to keep it on purpose` });
      }
    }
  }
  /** Whether what `e` answers can be another value later: it reads a source that is written whole. A row is its own, but for
   *  one over the source itself, `for x in [source]`: a record source is one object however often it is replaced (ST-1). */
  private replaceable(e: Expr, env: Env, seen = new Set<Sym>()): boolean {
    const names = new Set<string>(); readsOutsidePeek(e, names);
    return [...names].some(n => {
      const s = env.lookup(n);
      if (!s || seen.has(s)) return false;
      seen.add(s);
      if (s.rowOf) {
        const { e, env } = s.rowOf, same = (x: Expr) => { const t = x.k === "id" ? env.lookup(x.name) : undefined; return t?.kind === "source" && this.replaced.has(t) && this.sortOf(x, env) === "object"; };
        return e.k === "arr" && e.items.some(same);
      }
      const from = s.carriedExpr ?? (s.kind === "source" && s.question && s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
      return s.kind === "source" && this.replaced.has(s) || !!from && from.e.k !== "use" && this.replaceable(from.e, from.env, seen);
    });
  }
  private markup(ms: Markup[], env: Env, viewRoot = false) {
    let styles = 0;
    for (const m of ms) {
      if (m.line) this.line = m.line;
      switch (m.k) {
        case "text": break;
        case "style":                                                                         // 07 §6b CSS-1
          if (styleExpression(m.css)) this.err("STYLE_EXPRESSION", "CSS-1", STYLE_EXPRESSION_MSG);
          if (!viewRoot) this.err("STYLE_PLACEMENT", "CSS-1", "a <style> is written at the top level of a component's view (or the program's): it scopes that whole view, branches and loops included — move it there");
          else if (++styles > 1) this.err("STYLE_PLACEMENT", "CSS-1", "a second <style> in one view: a view has one stylesheet");
          break;
        case "read": this.comp("reader", env, { at: "{…}" }, () => this.expr(m.e, env, { scope: "reactive" })); this.keep(m.e, env); this.readers.push({ region: env.region, e: m.e, env, line: this.line }); break;
        case "el": {
          const by = appliedBy(m); if (by) { this.appliedTag(m, by, env); break; }
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag);
            if (s?.kind === "comp" && s.compRegion && !env.vars.has(KEY_ROW)) this.editors.push({ s, attrs: m.attrs, env, line: this.line });
            if (!s || s.kind !== "comp") { this.err("UNKNOWN_COMPONENT", "RG-4a", s?.kind === "import" ? unknownJsComponent(m.tag, s.undeclared) : `<${m.tag}> is not a component declared here`); }
            for (const a of m.attrs) this.sink(a.e, env, `passed to <${m.tag}> as ${a.name}`, s?.compRegion && [s.compRegion, a.name]);
            // MO-11o (revised 2026-11-21): a value another .rx module made carries what that module checked; its signature
            // does not say. A prop of this component, given on to a prop that renders what it carries, is one this
            // component renders in turn (2026-11-22): its components are named and checked where this component is applied
            const cp = s?.compRegion ? this.carriedProps.get(s.compRegion) : undefined;
            const forwards: { attr: string; comp: Region; field: string }[] = [];
            const rendered = cp ? this.renderInputs(m.attrs, cp, env) : [];
            for (const a of rendered) {
              const p = a.spread && a.e.k === "id" ? a.env.lookup(a.e.name) : undefined;
              const pf = p?.kind === "props" ? { comp: p.region, field: a.name } : this.propField(a.e, a.env);
              if (pf && this.carriedProps.get(pf.comp)?.has(pf.field)) { forwards.push({ attr: a.name, ...pf }); continue; }
              const opaque: [string, string][] = []; this.carriedNames(a.e, a.env, new Set(), [], opaque);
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
            // RG-4e: a component given to a prop that applies it, rendered where that prop is
            const given: { field: string; parts: ComponentPart[] }[] = [];
            for (const a of m.attrs) {
              if (!s?.compRegion || values.has(a)) continue;
              const js = !!s.compRegion.js && !!s.compRegion.sig?.props[a.name]?.component, rx = this.takesComponent(s.compRegion, a.name);
              if (!js && !rx) continue;
              const parts: ComponentPart[] = [];
              if (this.componentParts(a.e, env, parts)) { this.componentHere(a.e); given.push({ field: a.name, parts }); }
              else if (rx) this.err("UNKNOWN_COMPONENT", "RG-4e", `<${m.tag}> applies its ${a.name}, and \`${show(a.e)}\` names no component this module can check: give it a component by its name, one side of a condition each (\`flag ? A : B\`), or a prop typed \`Component\``);
            }
            const args = m.attrs.filter(a => !values.has(a));
            // RG-4d: a native ref can be a handler. Reactive invocations still
            // reach the caller through the component's calls contract.
            const native = s?.compRegion && !s.factory && !s.compRegion.js && !s.compRegion.sig?.made;
            // A direct statement closure is an explicit action. Native components
            // publish every reactive call through their props, including forwards.
            // MO-8l: a generated draft's component: a function prop nothing marked `handler` is undecided, not called
            // while it renders — accepted as a handler's, with advice where the reading would refuse
            const draft = s?.compRegion?.draft;
            // MO-11t: a controlled prop and its default, checked once every write is known (`controlledCheck`)
            const ctl = s?.compRegion ? this.controls.get(s.compRegion) : undefined;
            // each prop as the last write gives it (2026-12-14, after review): mirrors check/calls.rs `given_prop`
            if (ctl) for (const k of ctl) {
              const v = givenProp(m.attrs, k.value), dd = k.default === undefined ? undefined : givenProp(m.attrs, k.default);
              const ve = typeof v === "object" ? v : undefined, de = typeof dd === "object" ? dd : undefined;
              if (!ve && !de) continue;
              this.controlledApps.push({ line: this.line, tag: m.tag, k, ...(ve ? { v: ve } : {}), by: givenProp(m.attrs, k.by) !== "absent", ...(de ? { d: de } : {}), env });
            }
            // MO-8l: accepted as a handler's only where the project chose `drafts: "advice"`; refused by default as the
            // cautious reading refuses it (the closure's own check, the draft named)
            const advise = this.opts.draftsAdvice !== undefined;
            const draftPure = (name: string) => draft !== undefined && !!s?.compRegion?.sig?.props[name]?.pure;
            const undecided = (name: string) => advise && draftPure(name);
            for (const a of m.attrs) if (draftPure(a.name) && a.e.k === "fn" && a.e.stmts) {
              if (advise) this.draftAdvice(a.e, "REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", `a statement-bodied closure given to <${m.tag}> ${a.name} in reactive scope (SC-3: a closure created here is a pure function)`, draft!, DRAFT_PROP_Q);
              else if (!this.draftClosures.has(a.e)) this.draftClosures.set(a.e, [draft!, `<${m.tag}> ${a.name}`]);
            }
            const handles = ({ name, e }: { name: string; e: Expr }) => {
              const d = s?.compRegion?.sig?.props[name];
              return !!d?.callback || undecided(name) || (native && name !== "..." && e.k === "fn" && !!e.stmts) ||
                ((native || name !== "ref") && !d?.pure && isHandler(name));
            };
            if (s?.compRegion && !native) { const hs = args.filter(handles).map(a => ({ e: a.e, env })); if (hs.length) this.hostGroups.push(hs); }   // AC-1h: a JS component's handlers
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
              for (const g of given) if (g.parts.length) this.rendersParts(g.parts, carriedAt(componentSlot(g.field)), m.line);
              if (cp && !s.compRegion!.js) for (const a of rendered) {
                const names: string[] = []; const seen = new Set<Sym>(); this.carriedNames(a.e, a.env, seen, names);
                const tree = this.carriedTree(seen, names, m.line); if (tree.length) this.markup(tree, new Env(env, carriedAt(a.name)));
              }
              if (s.outlet && !this.treeEls.has(m)) { const p = this.propsOf(env); if (p) this.outlets.push({ region: env.region, comp: p.region, applied: s.compRegion }); }   // MO-11p: what nests under this component renders here, as if it read props.children
              if (s.factory && !this.expanding.markup.has(s)) { this.expanding.markup.add(s); this.markup(this.factoryTree(s, m.line), new Env(s.factory.env, kids)); this.expanding.markup.delete(s); }   // MO-11f: named where the factory was called
            } else this.markup(m.children, env);
            break;
          }
          if (this.holdsComponent({ k: "id", name: m.tag }, env)) this.err("UNKNOWN_COMPONENT", "RG-4e", `<${m.tag}> is the HTML element, and ${m.tag} here is a component: name it with a capital (\`{ ${m.tag}: ${m.tag[0].toUpperCase()}${m.tag.slice(1)} }\`) to apply it`);
          for (const [ai, a] of m.attrs.entries()) {
            this.elementDrops(m, ai, env);
            if (isHandler(a.name) && a.name !== "ref") this.deferHandler(a.e, env, a.name); this.comp(isHandler(a.name) ? "handler" : "reader", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: isHandler(a.name) ? "imperative" : "reactive" })); if (!isHandler(a.name)) this.keep(a.e, env); if (!isHandler(a.name)) this.readers.push({ region: env.region, e: a.e, env, line: this.line }); else this.handlers.push({ attrs: m.attrs, kids: m.children, h: a.e, env, region: env.region, line: this.line, what: `<${m.tag}> ${a.name}` }); }
          this.markup(m.children, env);
          break;
        }
        case "mif": {
          this.wholeOk.add(m.c);                                                             // MO-10f: a condition reads no field
          this.componentTest(m.c);
          this.comp("reader", env, { at: "if" }, () => this.expr(m.c, env, { scope: "reactive" })); this.keep(m.c, env); this.readers.push({ region: env.region, e: m.c, env, line: this.line });
          const then = new Env(env, this.region(env.region, "then"));
          this.branches.set(then.region, { c: m.c, env, then: true });
          // RG-1c: a bare name, or one tested against nothing, is narrowed in its branch
          const t = narrows(m.c), s = t && env.lookup(t.name), narrowed = t && s && (s.kind === "source" || s.kind === "eq") ? { ...t, s } : undefined;
          if (narrowed?.then) this.narrowings.push({ env: then, name: narrowed.name, s: narrowed.s });
          this.block(m.tDecls, m.t, then, { scope: "reactive" });
          const other = new Env(env, this.region(env.region, "else"));
          this.branches.set(other.region, { c: m.c, env, then: false });
          if (narrowed && !narrowed.then) this.narrowings.push({ env: other, name: narrowed.name, s: narrowed.s });
          this.block(m.fDecls, m.f, other, { scope: "reactive" });
          break;
        }
        case "mview": {                                                                     // MO-11k: a render prop's body, owned where the component calls it
          if (!this.viewFns.has(m)) { this.err("VIEW_FN_MISPLACED", "MO-11k", "a `view (…) { … }` is a render prop: it is the only child of a component whose declaration types `children` as a function giving a View"); break; }
          const r = this.region(env.region, "for"); const inner = new Env(env, r);
          for (const p of m.params) inner.vars.set(p, { kind: "value", name: p, region: r, line: this.line, borrowed: `the render prop argument ${p}` });   // what the component passes: a value per call
          this.block(m.decls, m.body, inner, { scope: "reactive" });
          break;
        }
        case "mfor": {
          this.comp("reader", env, { at: "for" }, () => this.expr(m.xs, env, { scope: "reactive" })); this.keep(m.xs, env); this.readers.push({ region: env.region, e: m.xs, env, line: this.line });
          const src = m.xs.k === "id" ? env.lookup(m.xs.name) : undefined;
          if ((src?.mapsRecords) || mapsIntoRecords(m.xs)) this.err("UNSTABLE_LIST_IDENTITY", "ST-4b", `for ${m.name} in …: the rows are rebuilt as fresh records on every change — declare a key (\`x key id = …\`)`);
          const key = componentKeyOf(m);
          if (key) { const { tag } = key; this.keys.push({ ...key, env, line: this.line }); if (this.namesKey(env.lookup(tag))) this.err("KEY_IS_IDENTITY", "RG-2e", `<${tag}> has a prop named \`key\`, and \`key={…}\` on a component is the identity it lives by, not a prop: it would not be given one — rename the prop, or pass it in a spread, \`{...{ key: … }}\``); }
          const r = this.region(env.region, "for"); const inner = new Env(env, r);
          this.lists.push({ xs: m.xs, env, line: this.line, region: r });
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
  /** RG-4e: whether a component's prop is typed `Component`: by its declaration, an imported one's by its signature. */
  private takesComponent(comp: Region, field: string): boolean { return !!(comp.sig?.props ?? comp.slots)?.[componentSlot(field)]; }
  /** RG-4e: the components a value may be: one named, a prop typed `Component`, an equation of these, either side of a
   *  condition, or nothing. False: it may be something this module cannot name. */
  private componentParts(e: Expr, env: Env, out: ComponentPart[], seen = new Set<Sym>()): boolean {
    if (nothing(e)) return true;
    if (e.k === "if") return first(e) === e && [e.t, e.f].map(x => this.componentParts(x, env, out, seen)).every(Boolean);
    const pf = this.propField(e, env);
    if (pf) { if (!this.takesComponent(pf.comp, pf.field)) return false; out.push(pf); return true; }
    const s = e.k === "id" ? env.lookup(e.name) : undefined;
    if (!s || e.k !== "id") return false;
    if (s.kind === "comp") { if (!/^[A-Z]/.test(e.name)) return false; out.push({ name: e.name, env }); return true; }
    if (s.kind !== "eq" || !s.eqDecl || s.eqDecl.exported || s.eqDecl.perRow || !s.carriedExpr || seen.has(s)) return false;
    seen.add(s);
    return this.componentParts(s.carriedExpr.e, s.carriedExpr.env, out, seen);
  }
  /** …and whether a name or a prop is one: it is applied, given on, named or tested, and nothing else. */
  private holdsComponent(e: Expr, env: Env): boolean {
    if (e.k !== "id" && e.k !== "member" || e.k === "id" && env.lookup(e.name)?.kind !== "eq") return false;
    const out: { }[] = []; return this.componentParts(e, env, out as never) && out.length > 0;
  }
  private componentOk = new Set<Expr>();
  /** Each component a value picks from, where a component is allowed. */
  private componentHere(e: Expr) {
    if (e.k === "if") { this.componentHere(e.t); this.componentHere(e.f); return; }
    this.componentOk.add(e);
  }
  /** A test of whether a component was given: `Icon`, `!Icon`, `Icon != null`, and these joined. */
  private componentTest(e: Expr) {
    if (e.k === "un") this.componentTest(e.e);
    else if (e.k === "bin" && (e.op === "&&" || e.op === "||")) { this.componentTest(e.l); this.componentTest(e.r); }
    else if (e.k === "id" || e.k === "member") this.componentOk.add(e);
  }
  private componentAsValue(e: Expr, env: Env) {
    if (this.componentOk.has(e) || !this.holdsComponent(e, env)) return;
    const n = show(e), tag = e.k === "id" && !/^[A-Z]/.test(n) ? n[0].toUpperCase() + n.slice(1) : n;
    this.errAt(e, "COMPONENT_AS_VALUE", "RG-4e", `${n} is a component, not a value: apply it, \`<${tag} />\`${tag === n ? "" : ` (named with a capital)`}, give it to a prop typed \`Component\`, or test whether it was given, \`if ${n} { … }\``);
  }
  /** What components a value may be are rendered in `at`: each named one applied there, each prop of this component given on. */
  private rendersParts(parts: ComponentPart[], at: Region, line?: number) {
    for (const p of parts) if ("comp" in p) this.forwards.push({ comp: p.comp, field: componentSlot(p.field), region: at }); else this.markup(this.applied([p.name], line), new Env(p.env, at));
  }
  /** RG-4e: `<props.icon …>`, `<Icon …>`: the component is known where this one is applied, so what is given to it is read
   *  here, as a JS component's is, and a closure is a handler's by its name only. */
  private appliedTag(m: Extract<Markup, { k: "el" }>, by: Expr, env: Env) {
    const parts: ComponentPart[] = [];
    if (this.componentParts(by, env, parts) && parts.length) this.componentHere(by);
    else {
      const eq = by.k === "id" ? env.lookup(by.name)?.carriedExpr : undefined;
      const pf = eq ? this.propField(eq.e, eq.env) : this.propField(by, env);
      this.err("UNKNOWN_COMPONENT", "RG-4e", pf && !this.takesComponent(pf.comp, pf.field) ? `<${m.tag}> applies ${eq ? show(eq.e) : show(by)}, which the component's props do not declare as a component: write \`${pf.field}: Component\` in their type` : `<${m.tag}> is not a component: a value applied by its tag is a prop typed \`Component\`, or an equation that picks one of the components named in it`);
    }
    const handles = m.attrs.filter(a => isHandler(a.name)).map(a => ({ e: a.e, env })); if (handles.length) this.hostGroups.push(handles);
    for (const [i, a] of m.attrs.entries()) {
      if (i) this.sink(a.e, env, `passed to <${m.tag}> as ${a.name}`);
      if (isHandler(a.name)) this.deferHandler(a.e, env, a.name);
      this.elementDrops(m, i, env);
      this.comp(isHandler(a.name) ? "handler" : "reader", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: isHandler(a.name) ? "imperative" : "reactive" }));
      if (!isHandler(a.name)) { this.keep(a.e, env); this.readers.push({ region: env.region, e: a.e, env, line: this.line }); }
    }
    this.rendersParts(parts, env.region, m.line);
    this.markup(m.children, env);
  }
  /** G7: what an attribute gives an element, or a component only its application knows, to call: what it answers is dropped. */
  private elementDrops(m: Extract<Markup, { k: "el" }>, ai: number, env: Env) {
    const a = m.attrs[ai];
    if (a.name === "...") {   // G7: a spread on an element hands it handlers: each is called and what it answers dropped
      this.viewDrops.push({ line: this.line, env, found: () => this.droppedSpread(a.e, env, "on*", new Set(m.attrs.slice(ai + 1).map(x => x.name))), msg: dropped => `<${m.tag}> {...…} gives a handler the promise of action ${dropped}, which rejects (\`rejects(…)\`), and the element drops it: nothing handles the failure — call it from an action that awaits it in \`try { … } catch (e) { … }\`, or hand the failure on with \`rejects(…)\` there` });
    }
    if (isHandler(a.name) && a.name !== "ref") {   // G7: the element calls its handler and drops what it answers
      this.viewDrops.push({ line: this.line, e: a.e, env, found: () => this.droppedAction(a.e, env, true), msg: dropped => `<${m.tag}> ${a.name} drops the promise of action ${dropped}, which rejects (\`rejects(…)\`): nothing handles the failure — call it from an action that awaits it in \`try { … } catch (e) { … }\`, or hand the failure on with \`rejects(…)\` there` });
      this.namedRecord(a.e, env, `<${m.tag}> ${a.name}`);
    }
  }
  private componentValues(m: Extract<Markup, { k: "el" }>, env: Env): Map<unknown, Markup> {
    const out = new Map<unknown, Markup>();
    const sig = env.lookup(m.tag)?.compRegion?.sig;
    for (const a of m.attrs) if (sig?.props[a.name]?.component && a.e.k === "id" && /^[A-Z]/.test(a.e.name) && env.lookup(a.e.name)?.kind === "comp") { out.set(a, this.applied([a.e.name], m.line)[0]); const k = env.lookup(a.e.name)!.compRegion?.key; if (k) this.escapes.add(k); }   // E-5a: a JS component applies it
    const cp = env.lookup(m.tag)?.compRegion ? this.carriedProps.get(env.lookup(m.tag)!.compRegion!) : undefined;   // MO-11o: what a prop renders
    if (cp && env.lookup(m.tag)!.compRegion!.js) { const names: string[] = []; const seen = new Set<Sym>(); for (const a of this.renderInputs(m.attrs, cp, env)) this.carriedNames(a.e, a.env, seen, names); for (const el of this.carriedTree(seen, names, m.line)) out.set({ carried: el }, el); }
    return out;
  }
  /** MO-11o, MO-11p: the carried components as applied: each value carried `under(parent in inside)` is its `inside`
   *  component, applied among the children of its parent's (where that one's `outlet` renders them, `<Outlet />`); the
   *  rest, and any whose parent is not carried here, side by side. */
  private sides(e: Expr): Expr[] { return e.k === "if" && first(e) === e ? [...this.sides(e.t), ...this.sides(e.f)] : [e]; }
  private carriedTree(seen: Set<Sym>, names: string[], line?: number): Markup[] {
    const field = (s: Sym, key: string): Expr | undefined => { for (const a of s.carried!.args) if (a.k === "rec") for (const x of a.fields) if (!("spread" in x) && x.key === key) return x.v; return undefined; };
    const tags = new Map<Sym, (string | undefined)[]>();
    const host = (s: Sym, inside: string) => {   // a carried value's component, at its `inside` field: either of `c ? A : B`, and undefined for a side that is none
      const v = field(s, inside); if (!v || tags.has(s)) return;
      const at = this.sides(v).map(x => x.k === "id" && /^[A-Z]/.test(x.name) && s.carried!.env.lookup(x.name)?.kind === "comp" ? x.name : undefined);
      if (at.some(t => t !== undefined)) tags.set(s, at);
    };
    const parentOf = (s: Sym): Sym | undefined => {
      if (!s.carried?.under) return undefined;
      let v = field(s, s.carried.under.parent); if (v?.k === "fn" && !v.stmts?.length) v = v.body;   // `getParentRoute: () => rootRoute`
      const p = v?.k === "id" ? s.carried.env.lookup(v.name) : undefined;
      return p?.carried && seen.has(p) ? p : undefined;
    };
    for (const s of seen) if (s.carried?.under) { host(s, s.carried.under.inside); const p = parentOf(s); if (p) host(p, s.carried.under.inside); }   // a parent with no `under` of its own (the root) is found by its child's field
    const top: Sym[] = []; const kids = new Map<Sym, Sym[]>();
    for (const s of tags.keys()) {
      const p = parentOf(s); const up = new Set<Sym>();   // a parent chain that comes back to s is a cycle: s stays side by side
      for (let q = p; q && tags.has(q) && !up.has(q); q = parentOf(q)) up.add(q);
      if (p && tags.has(p) && !up.has(s)) kids.set(p, [...(kids.get(p) ?? []), s]); else top.push(s);
    }
    const build = (s: Sym): Markup[] => tags.get(s)!.flatMap(t => {
      const inner = (kids.get(s) ?? []).flatMap(build); if (t === undefined) return inner;
      const el = this.applied([t], line)[0] as Extract<Markup, { k: "el" }>; el.children = inner; return [el];
    });
    const out = top.flatMap(build); const placed = new Set([...tags.values()].flat());
    for (const n of [...new Set(names)]) if (!placed.has(n)) out.push(...this.applied([n], line));
    return out;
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
  /** MO-11p: a component whose view applies an outlet (`<Outlet />`, or a component that does) is an outlet itself: what
   *  nests under the component that applies it renders where it is applied. Without this, a wrapper of the router's
   *  `<Outlet />` (an app's own, or a package's native re-export) placed the routes nested under its caller nowhere, and
   *  their failures, contexts and first loads went unchecked. */
  private outletComponents(decls: Decl[], env: Env) {
    const tags = (ms: Markup[], out: string[]) => {
      for (const m of ms) switch (m.k) {
        case "el": out.push(m.tag); tags(m.children, out); break;
        case "mif": tags(m.t, out); tags(m.f, out); break;
        case "mfor": case "mview": case "portal": tags(m.body, out); break;
        case "loading": case "errored": tags(m.fallback, out); tags(m.body, out); break;
        default: break;
      }
    };
    const comps = decls.flatMap(d => { if (d.k !== "component") return []; const s = env.lookup(d.name); if (!s) return []; const out: string[] = []; tags(d.view, out); return [{ s, out }]; });
    for (let changed = true; changed;) {
      changed = false;
      for (const { s, out } of comps) {
        if (s.outlet) continue;
        if (out.some(t => { const x = env.lookup(t); return x?.kind === "comp" && x.outlet; })) {
          s.outlet = true; if (s.compRegion) this.outletRegions.add(s.compRegion); changed = true;
        }
      }
    }
  }
  private outletRegions = new Set<Region>();
  // MO-11o: resolve a renders field at each application, including record spreads.
  // Scan backwards. Only a definite field can hide an earlier value.
  private renderInputs(attrs: { name: string; e: Expr }[], cp: Set<string>, env: Env, locals?: Decl[]) {
    const out: { name: string; e: Expr; env: Env; spread: boolean }[] = [];
    for (const name of [...cp].sort()) {
      const seen = new Map<Expr, boolean>();
      const spread = (e: Expr, scope: Env): boolean => {
        if (e.k === "rec") {
          for (let i = e.fields.length - 1; i >= 0; --i) {
            const f = e.fields[i];
            if ("spread" in f) { if (spread(f.spread, scope)) return true; }
            else if (f.computed || f.key === name) {
              out.push({ name, e: f.v, env: scope, spread: false });
              if (!f.computed) return true;
            }
          }
          return false;
        }
        if (e.k === "if") {
          const t = spread(e.t, scope), f = spread(e.f, scope);
          return t && f;
        }
        if (e.k === "omit") return !e.keys.includes(name) && spread(e.e, scope);
        if (e.k === "id") {
          // Before view checking, component declarations have no environment yet.
          const local = locals?.find(d => d.k === "eq" && d.name === e.name);
          const s = locals ? undefined : scope.lookup(e.name);
          const v = local?.k === "eq" ? { e: local.e, env: scope } : s?.kind === "eq" ? s.val : undefined;
          if (v) {
            if (seen.has(v.e)) return seen.get(v.e)!;
            seen.set(v.e, false);
            const definite = spread(v.e, v.env);
            seen.set(v.e, definite);
            return definite;
          }
        }
        out.push({ name, e, env: scope, spread: true });
        return false;
      };
      for (let i = attrs.length - 1; i >= 0; --i) {
        const a = attrs[i];
        if (a.name === name) { out.push({ name, e: a.e, env, spread: false }); break; }
        if (a.name === "..." && spread(a.e, env)) break;
      }
    }
    return out;
  }
  private forwardedProps(decls: Decl[], env: Env) {
    const comps = decls.flatMap(d => d.k === "component" ? [d] : []);
    // MO-10f: each component's prop interfaces, before any view is walked
    for (const d of comps) {
      const R = env.lookup(d.name)?.compRegion; if (!R || d.propsType === undefined) continue;
      const held = (fieldRows(d.propsType).held ?? []).filter(h => h[0].includes("."));
      for (const h of held) h[2] = h[2].map(n => classKey(env, n));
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
          const fields: string[] = [];
          for (const a of this.renderInputs(m.attrs, cp, env, d.decls)) {
            if (a.spread && a.e.k === "id" && a.e.name === d.props) fields.push(a.name);
            else if (a.e.k === "member" && a.e.o.k === "id" && a.e.o.name === d.props) fields.push(a.e.p);
          }
          for (const field of fields) {
            let fs = this.carriedProps.get(R); if (!fs) { fs = new Set(); this.carriedProps.set(R, fs); }
            if (fs.has(field)) continue;
            fs.add(field);
            this.forwardedDecl.set(`${R.id}:${field}`, { comp: R, field, name: d.name, line: d.line });
            grew = true;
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
      else if (e.k === "if" && first(e) === e) { walk(e.t); walk(e.f); }   // either side may be what is given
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
  private applied(tags: string[], line?: number): Markup[] { return tags.map(tag => { const m = { k: "el", tag, attrs: [], children: [], line } as Markup; this.treeEls.add(m); return m; }); }
  /** A component a value tree applies (a route's, MO-11f/MO-11o): its children are the tree's, not its caller's (MO-11p). */
  private treeEls = new WeakSet<Markup>();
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
      else if (e.k === "if" && first(e) === e) { walk(e.t); walk(e.f); }   // either side may be what is given
      else if (e.k === "call" && e.f.k === "id") { const g = f.env.lookup(e.f.name); if (g && (g.kind === "import" || (g.kind === "fn" && g.foreign !== undefined)) && !!g.forwards) e.args.forEach(walk); }   // MO-11g: a JS call inside the arguments (`defineRoute({ … })`) hands what it is given on to the factory
    };
    f.args.forEach(walk);
    return f.values = out;
  }

  /** MO-11s: components given to a JS fn that says nothing of where it renders them (no factory, `renders` or
   *  `renders(later)` row, or no declaration at all) — as values in its arguments, their record and array literals and the
   *  JS calls among them — are checked as the most cautious placement allows: applied under a root of their own, at any
   *  time, so nothing above the call (errored, loading, provide) is credited to them. */
  private unplaced(args: Expr[], env: Env, draft?: string) {
    const out: string[] = [];
    const walk = (e: Expr) => {
      if (e.k === "id" && /^[A-Z]/.test(e.name) && env.lookup(e.name)?.kind === "comp" && !this.valueIds.has(e)) { this.valueIds.add(e); out.push(e.name); }
      else if (e.k === "rec") { for (const x of e.fields) if (!("spread" in x)) walk(x.v); }
      else if (e.k === "arr") { for (const x of e.items) if (x.k !== "spread") walk(x); }
      else if (e.k === "if" && first(e) === e) { walk(e.t); walk(e.f); }   // either side may be what is given
      else if (e.k === "call" && e.f.k === "id") { const g = env.lookup(e.f.name); if (g && (g.kind === "import" || (g.kind === "fn" && g.foreign !== undefined))) e.args.forEach(walk); }
    };
    args.forEach(walk);
    if (!out.length) return;
    const r = this.rootOf([]); if (draft !== undefined) this.draftRoots.set(r, draft);   // MO-8l: where it renders them is undecided, not a fact
    this.markup(this.applied(out, this.line), new Env(env, r));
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
      if (e.k === "if" && first(e) === e) return [...walk(e.t), ...walk(e.f)];
      if (e.k !== "rec") return [];
      const kv = (name: string) => e.fields.find(x => !("spread" in x) && x.key === name) as { key: string; v: Expr } | undefined;
      const host = n ? kv(n.inside) : undefined; const kids = n ? kv(n.kids) : undefined;
      const hosts = host ? this.sides(host.v) : [];
      if (!hosts.some(isValue)) return e.fields.flatMap(x => "spread" in x ? [] : walk(x.v));
      // `component: c ? A : B`: the children are given to whichever it is, and to nothing where a side is no component
      const els = hosts.flatMap(h => {
        const kidEls = kids ? walk(kids.v) : [];
        if (!isValue(h)) return [...walk(h), ...kidEls];
        const el = this.applied([h.name], line)[0] as Extract<Markup, { k: "el" }>; el.children = kidEls; return [el];
      });
      return [...els, ...e.fields.flatMap(x => "spread" in x || x === host || x === kids ? [] : walk(x.v))];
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
          if (appliedBy(m)) break;                                                           // RG-4e: known where this component is applied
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
  private outlets: { region: Region; comp: Region; applied?: Region }[] = [];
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
          if (appliedBy(m)) { this.contentCheck(m.children, env, []); break; }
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
  /** A name's failures (the crate's \`sym_fails\`), read through the names it reads, one inside another (CP-9b). */
  private failsThunk(e: Expr, env: Env, also?: [Expr, Env]): FailsT {
    let cache: Fails | null = null, kept: Fails | undefined; let busy = false;
    const all = () => {
      if (cache) return cache; if (busy) return noFails(); busy = true;
      if (!this.deeper(e)) return noFails();
      let f = this.failsOf(e, env, "shown", new Map());
      if (also) { const g = this.failsOf(also[0], also[1], "shown", new Map()); f = { cls: new Set([...f.cls, ...g.cls]), props: [...f.props, ...g.props] }; }
      this.inferDepth--;
      busy = false; cache = f; return f;
    };
    // R-f-6 (2026-12-21): what a handler or an action can meet reading an equation: a seed the region shows, which it is
    // computed from, has already answered. The crate's `kept_fails`
    return Object.assign(all, { of: { e, env }, ...(!also && { kept: () => {
      const whole = all(); if (!whole.props.length && !whole.cls.size) return whole;
      if (kept) return kept;
      kept = whole;
      if (!this.deeper(e)) return whole;
      kept = this.failsOf(e, env, "kept", new Map()); this.inferDepth--;
      return kept;
    } }) });
  }

  // ---- R-f-6, R-8: seeds (the crate's seeds.rs) ----
  // A source seeded by a `peek` takes its value once, as its region is made, and holds it. Its seed can fail, and then
  // whoever reads the source fails; but where the region it is declared in shows it, or shows what was peeked, that reader
  // failed first: the region is gone, and nothing made in it is left to be clicked or run. So a handler and an action read
  // such a source freely. One no reader shows fails unseen, and the click that reads it throws.
  private seededIn = new Map<Region, Sym[]>();
  private seeded(s: Sym): boolean { return s.kind === "source" && !s.question; }
  /** Whether everything `s`'s seed can fail with is shown by a reader that always runs, beside `s` itself. */
  private seedShown(s: Sym): boolean {
    const seed = s.failsT?.of; if (!seed) return false;
    const roots: Root[] = [];
    if (!this.seedRoots(seed.e, seed.env, roots)) return false;
    // the sources seeded at that same moment from the same thing: they fail together
    const twins = this.seededIn.get(s.region) ?? [];
    return roots.every(r => {
      const hit = (x: Root) => sameRoot(x, r), together = twins.filter(t => t === s || this.surely(t.failsT!.of!.e, t.failsT!.of!.env, true, new Set(), hit));
      return this.readers.some(rd => rd.region === s.region && this.surely(rd.e, rd.env, false, new Set(), x => hit(x) || x.field === undefined && together.includes(x.s)));
    });
  }
  /** R-8 (2026-12-21): whether a reader that always runs shows `props.field` in region `r` or in one around it, in the same
   *  component: when the prop fails, that reader takes the region down, and what a handler in it reads never throws. */
  private propShown(r: Region, props: Sym, field: string): boolean { return this.shown(r, { s: props, field }); }
  /** The same of a name or a prop: a reader that always runs shows it in region `r` or in one around it. */
  private shown(r: Region, root: Root): boolean {
    const inside = (r: Region | null, anc: Region) => { for (let c = r; c; c = c.parent) if (c === anc) return true; return false; };
    return this.readers.some(rd => inside(r, rd.region) && (root.field === undefined || inside(rd.region, root.s.region)) && this.surely(rd.e, rd.env, false, new Set(), x => sameRoot(x, root)));
  }
  /** R-f-6 (2026-12-22): the regions of the elements whose handlers start an action, where nothing else can: an element's
   *  click runs the action up to its first `await`, and what a reader around the element shows cannot have failed there, or
   *  the element is gone. None where the action is exported, or named anywhere but as a handler (`onClick={save}`) or as
   *  what one calls before it waits: a timer, an effect, a prop, another action or a `blur` may start it at any time. */
  private clickRegions(): (a: { name: string; body: Stmt[]; env: Env; line: number }) => Region[] {
    const named = new Map<Sym, Expr[]>(), starts = new Map<Expr, Region[]>(), bodies = new Map<Stmt[], Region[]>();
    const put = <K>(m: Map<K, Region[]>, k: K, r: Region) => { const xs = m.get(k); if (xs) xs.push(r); else m.set(k, [r]); };
    for (const [e, { env }] of this.nodes) if (e.k === "id") { const s = env.lookup(e.name); if (s?.kind === "action") { const xs = named.get(s); if (xs) xs.push(e); else named.set(s, [e]); } }
    for (const h of this.handlers) {
      if (!clicks(h)) continue;
      if (h.h.k === "id") put(starts, h.h, h.region);
      if (h.h.k !== "fn") continue;
      const calls = (x: Expr): void => { if (x.k === "fn" || x.k === "serverfn") return; if (x.k === "call" && x.f.k === "id") put(starts, x.f, h.region); exprsIn(x).forEach(calls); };
      const run = (ss: Stmt[]): boolean => ss.every(s => {
        const waits = !!firstAwait([s]);
        if (waits && !(stmtAwait(s) && "e" in s && s.e?.k === "await")) return false;
        switch (s.k) {
          case "let": calls(first(s.e)); break;
          case "expr": case "write": calls(s.e); break;
          case "return": if (s.e) calls(s.e); break;
          case "sif": calls(s.c); run(s.t); run(s.f); break;
          case "for": calls(s.e); run(s.body); break;
          case "try": run(s.body); run(s.handler ?? []); run(s.fin ?? []); break;
        }
        return !waits;
      });
      if (h.h.stmts) { put(bodies, h.h.stmts, h.region); run(h.h.stmts); } else calls(h.h.body);
    }
    return a => {
      const own = bodies.get(a.body); if (own) return own;                                    // AC-1b: the handler is the action
      const s = a.env.lookup(a.name), at = s?.kind === "action" && s.line === a.line ? named.get(s) : undefined;
      return at && !this.exportedSyms.has(s!) && at.every(e => starts.has(e)) ? at.flatMap(e => starts.get(e)!) : [];
    };
  }
  /** The regions `failsOf` reads for "clicked": those of the elements that start the action it is reading. */
  private clicks: Region[] = [];
  private clickShows(e: Expr, env: Env): boolean { const r = this.seedRoot(e, env); return !!r && this.clicks.every(at => this.shown(at, r)); }
  /** R-f-6 (2026-12-22): what a clicked read finds in a prop is the caller's to show, at each application. All the props
   *  (`*`) are not: the object is kept, and its fields are read when they are asked for. */
  private clickedProps(f: Fails): Fails { return { cls: f.cls, props: f.props.map(p => p.field === "*" || p.field.endsWith(P.CALLED) ? p : { ...p, clicked: true as const }) }; }
  /** The names and fields a seed reads. `false`: it reads something that is not followed here. */
  private seedRoots(e: Expr, env: Env, out: Root[]): boolean {
    if (e.k === "fn" || e.k === "serverfn") return true;
    // what a context, a wait or a call into JS fails with is of no name
    if (e.k === "use" || e.k === "await" || e.k === "throw" || e.k === "call" && this.invocation(e, env, "return").effects.fails?.length) return false;
    if (e.k === "member" || e.k === "id") {
      const r = this.seedRoot(e, env);
      if (r) { if (!out.some(x => sameRoot(x, r))) out.push(r); return true; }
      if (e.k === "member") return this.seedRoots(e.o, env, out);
      const s = env.lookup(e.name); if (!s) return true;
      // a function that can fail by itself, whatever it is given
      const f = s.kind === "fn" ? s.failsT?.() : undefined;
      return s.kind !== "props" && !f?.cls.size && !f?.props.length;
    }
    return exprsIn(e).map(x => this.seedRoots(x, env, out)).every(Boolean);
  }
  private seedRoot(e: Expr, env: Env): Root | undefined {
    if (e.k === "id") { const s = env.lookup(e.name); return s && (s.kind === "eq" || s.kind === "source") ? { s } : undefined; }
    if (e.k !== "member" || e.o.k !== "id") return;
    const s = env.lookup(e.o.name); return s?.kind === "props" ? { s, field: e.p } : undefined;
  }
  /** Whether evaluating `e` always reads one that `hit` names, and fails when that one does. `seed`: `peek` reads it too. */
  private surely(e: Expr, env: Env, seed: boolean, busy: Set<Sym>, hit: (r: Root) => boolean): boolean {
    const r = this.seedRoot(e, env);
    if (r) {
      if (hit(r)) return true;
      const s = r.s; if (s.kind !== "eq" || !s.expr || !s.env || busy.has(s)) return false;
      busy.add(s); return this.surely(s.expr, s.env, false, busy, hit);
    }
    switch (e.k) {
      case "fn": case "serverfn": case "pending": case "latest": case "pre": case "catch": return false;
      case "peek": return seed && this.surely(e.e, env, seed, busy, hit);
      case "await": if (e.init) return false; break;
      case "bin": if (e.op === "&&" || e.op === "||" || e.op === "??") return this.surely(e.l, env, seed, busy, hit); break;
      case "if": return this.surely(e.c, env, seed, busy, hit);
    }
    return exprsIn(e).some(x => this.surely(x, env, seed, busy, hit));
  }
  /** R-f-2/3/4: the failures an expression's evaluation can produce. `at`: who reads.
   *  `bound`: catch bindings in scope and what they caught (for a rethrow). */
  private failsOf(e: Expr, env: Env, at: When, bound: Map<string, Set<string>>): Fails {
    const out = noFails(); const go = (x: Expr) => addF(out, this.failsOf(x, env, at, bound));
    const read = (f: Fails) => addF(out, at === "clicked" ? this.clickedProps(f) : f);
    switch (e.k) {
      case "lit": case "pending": case "pre": case "serverfn": return out;                // making a server fn fails nothing                                 // `pending? e` is a verdict, never e's error (R-f-4); `pre` is a value seen
      case "omit": {
        // A direct props rest cannot read fields removed by the pattern.
        if (e.e.k === "id" && !bound.has(e.e.name)) {
          const s = env.lookup(e.e.name);
          if (s?.kind === "props") {
            out.props.push({ comp: s.region, field: "*", pre: [], excluded: e.keys });
            return out;
          }
        }
        go(e.e);
        return out;
      }
      case "id": {
        if (bound.has(e.name)) return out;
        const s = env.lookup(e.name); if (!s) return out;
        if (at !== "shown" && this.seeded(s) && this.seedShown(s)) return out;              // R-f-6 (2026-12-21): a seed the region shows
        if (at === "clicked" && this.clickShows(e, env)) return out;                         // R-f-6 (2026-12-22)
        if (s.kind === "props") { out.props.push({ comp: s.region, field: "*", pre: [] }); return out; }
        if (s.failsT && (s.kind === "eq" || s.kind === "source")) return read((at !== "shown" && s.kind === "eq" && s.failsT.kept || s.failsT)());
        return out;
      }
      case "member": {
        if (e.o.k === "id" && !bound.has(e.o.name)) { const s = env.lookup(e.o.name); if (s?.kind === "props") return at === "clicked" && this.clickShows(e, env) ? out : read({ cls: new Set(), props: [{ comp: s.region, field: e.p, pre: [] }] }); }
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
        // A provider may read its parent. Its outer query visits every provider of this key.
        if (this.resolvingContextFailures.has(c.key)) return out;
        this.resolvingContextFailures.add(c.key);
        for (const p of this.provisions) if (p.key === c.key) addF(out, this.failsOf(p.e, p.env, "shown", new Map()));
        this.resolvingContextFailures.delete(c.key);
        return out;
      }
      case "await": {
        go(e.e); if (e.init) go(e.init);
        const had = this.promised; this.promised = at === "shown" ? undefined : [];
        for (const c of this.rejects(e.e, env, new Set())) out.cls.add(c);
        for (const [k, f] of this.promised ?? []) out.props.push({ comp: this.propsAt(k), field: f + P.CALLED, pre: [] });   // R-f-6 (2026-12-23): what is given there answers for it
        this.promised = had; return out;
      }
      case "throw": go(e.e); out.cls.add(this.classOf(e.e, env, bound)); return out;
      case "catch": {
        const inner = this.failsOf(e.e, env, at, bound); const c = this.catches(e.classes, env);
        const got = new Set([...inner.cls].filter(x => caught(c, x)));
        for (const x of inner.cls) if (!caught(c, x)) out.cls.add(x);
        for (const pr of inner.props) out.props.push({ ...pr, pre: [...pr.pre, c] });
        const b2 = new Map(bound); if (e.name) b2.set(e.name, c === "all" ? new Set([...inner.cls]) : got);
        return addF(out, this.failsOf(e.alt, env, at, b2));
      }
      case "fn": {
        if (at === "acting" || at === "clicked" || e.stmts) return out;                                                    // an imperative closure runs later, not now
        const b2 = new Map(bound); for (const p of e.params) b2.set(p, new Set());         // a parameter shadows: not a catch binding, not a symbol
        const inner = new Env(env, env.region); for (const p of e.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: 0 });
        return addF(out, this.failsOf(e.body, inner, at, b2));                             // a pure closure may be called during this evaluation (map, filter)
      }
      case "call": {
        if (e.f.k === "id" && !bound.has(e.f.name)) {
          const s = env.lookup(e.f.name);
          if (s?.kind === "fn" && s.failsT) read(s.failsT());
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
  /** R-f-6 (2026-12-23): while an `await` in an action is read, the props whose call it waits for. */
  private promised: P.Place[] | undefined;
  private propsAt(k: string): Region { return [...this.compSyms.keys()].find(r => P.PROPS + r.id === k)!; }
  /** R-f-8: what an awaited value's promise may reject with. A call into a JS import: its declared failure (Error unless narrowed). */
  private rejects(e: Expr, env: Env, seen: Set<Sym>): Set<string> {
    const root = (x: Expr): Expr => x.k === "member" || x.k === "index" ? root(x.o) : x;
    switch (e.k) {
      case "bin": {                                                                          // G7: `&&` answers its right side (a promise is truthy), `||` and `??` either side
        if (e.op === "&&") return this.rejects(e.r, env, seen);
        if (e.op === "||" || e.op === "??") return new Set([...this.rejects(e.l, env, seen), ...this.rejects(e.r, env, seen)]);
        return new Set();
      }
      case "lit": case "tpl": case "arr": case "rec": case "un": return new Set();   // values: `await` is the value (R-1)
      case "if": return new Set([...this.rejects(e.t, env, seen), ...this.rejects(e.f, env, seen)]);
      // R-1 (2026-12-21): the answer of a `fn` that waits is settled, so it rejects with what its own wait lets through
      case "await": return this.rejects(e.e, env, seen);
      case "throw": return new Set([this.classOf(e.e, env, new Map())]);
      case "catch": {
        const c = this.catches(e.classes, env), had = this.promised?.length;
        const kept = [...this.rejects(e.e, env, seen)].filter(x => !caught(c, x)); if (c === "all" && this.promised) this.promised.length = had!;
        return new Set([...kept, ...this.rejects(e.alt, env, seen)]);
      }
      case "call": {
        if (e.f.k === "id" && e.f.name === PROMISE_ALL) {                                    // R-io-5b: what any of the asks may reject with
          const asks = e.args[0] && asksTogether(e.args[0]);
          if (asks && "each" in asks) return new Set(asks.each.flatMap(x => [...this.rejects(x, env, new Set(seen))]));
          return asks && asks.by.k === "fn" ? this.rejects(asks.by.body, env, seen) : new Set(["Error"]);
        }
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
        if (e.f.k === "id" && e.f.name === "until" && !env.lookup("until")) { const p = e.args[0]; return p?.k === "fn" && !p.stmts ? new Set(this.failsOf(p.body, env, "shown", new Map()).cls) : new Set(); }   // AC-6: until rejects with what its predicate fails with
        if (r.k === "id") {
          const s = env.lookup(r.name);
          if (s?.kind === "import") return new Set(s.rejects ?? ["Error"]);
          if (s?.kind === "server") return s.serverRejects?.() ?? new Set(["Error"]);       // SF-6b
          if (s?.kind === "fn" && s.fnTail && s.fnEnv && e.f.k === "id" && !seen.has(s)) {
            seen.add(s);
            if (!this.deeper(s.fnTail)) return new Set(["Error"]);   // CP-9b: each function it calls in turn is a level deeper
            const out = this.rejects(s.fnTail, s.fnEnv, seen); this.inferDepth--; return out;
          }
          if (s?.kind === "fn" && s.rejects) return new Set(s.rejects);                     // an imported fn: its signature (MO-3)
          if (s?.kind === "action") return new Set(s.rejects ?? []);                         // an action fails its caller's await only with what it declares (R-f-6, G7)
        }
        // (2026-12-23) an action or a closure reached through a record, a hook, a context or a prop: what its value says
        const safe = this.stateOf(e.f, this.ownEnv(e.f, env)).safe;
        if (!safe || safe.some(p => p.length !== 2 || p[1] === "*" || !this.promised)) return new Set(["Error"]);
        for (const p of safe) this.promised!.push(p);
        return new Set();
      }
      case "id": {
        const s = env.lookup(e.name);
        if (s?.expr && s.env && !seen.has(s)) { seen.add(s); return this.rejects(s.expr, s.env, seen); }
        // G7: a local holding a rejecting action's promise (`let p = save()`) rejects with what that action declares
        if (s?.kind === "value" && s.val && !seen.has(s) && (s.val.e.k === "call" || this.droppedAction(e, env, false).name)) { seen.add(s); return this.rejects(s.val.e, s.val.env, seen); }
        if (s && (s.kind === "source" || s.kind === "value")) return new Set(["Error"]);
        return new Set(["Error"]);
      }
      default: return new Set(["Error"]);
    }
  }
  /** R-f-3: the class a `throw` fails with — a declared class's construction, a rethrown catch binding, else Error. */
  /** Where an expression stands, once the walk has been there: a closure's parameters and a body's own locals are named in
   *  an env of their own (`env` is its caller's: the closure's, or the component's). The crate's `own_env`. */
  private ownEnv(e: Expr, env: Env): Env { return this.nodes.get(e)?.env ?? env; }
  private states = new Map<Sym | RunFacts, P.State>();
  private runOf = new Map<Sym | Expr, (typeof this.runs)[number]>();   // the run of an action, and of a closure
  private instances = new Map<string, string>();         // the prefix an instance gives the sources of its hook, and theirs there
  private crossings = new Map<Region, P.Crossing[]>();   // AC-1d: what each component does in one change with what it is given
  private leavesRun: (f: Expr, env: Env) => boolean = () => false;   // AC-1h: what this call is given may outlive the run (`lostUpdates`)
  private holders: { p: P.Place; who: string; line: number }[] = [];   // AC-1h: of those, what a call from outside this module's own writes holds, and which
  private usedWhole = new Set<string>();                  // `mentions`
  private usedFields = new Set<string>();
  private ownCounts = new Map<RunFacts, P.Place[]>();     // AC-1h: what a run writes from the value it replaces
  private heldAt: P.Place[] = [];                        // AC-1h: the places an action holds a write to, here or in the module of what it calls
  /** AC-1d (2026-12-23): what reading `e` reads of the module's state and what calling it writes and reads there, each place
   *  named (`places.ts`). at: the name an instance made here goes by. The crate's `state_of`. */
  private stateOf(e: Expr, env: Env, at?: string, depth = 0): P.State {
    if (depth > 32) return {};
    const go = (x: Expr, at?: string) => this.stateOf(x, env, at, depth + 1);
    const uses = (...xs: Expr[]): P.State => { const u = P.places(xs.flatMap(x => P.reads(go(x)))); return u.length ? { uses: u } : {}; };
    switch (e.k) {
      case "id": { const s = env.lookup(e.name); return s ? this.stateOfName(s, depth) : {}; }
      case "use": {
        const c = env.lookup(e.name)?.ctx; if (!c) return {};
        const at = (s: P.State, p: P.Place): P.State => ({ from: [p], ...(s.safe && { safe: s.safe }), ...(s.fields && { fields: s.fields.map(([k, f]): [string, P.State] => [k, at(f, [...p, k])]) }) });
        return at(c.state ?? this.safeIn(c.key) ?? {}, [P.USE + c.key]);
      }
      case "peek": case "omit": case "spread": return go(e.e, at);
      case "member": return P.step(go(e.o), e.p);
      case "index": return P.using(P.step(go(e.o), e.i.k === "lit" && ["string", "number"].includes(typeof e.i.v) ? String(e.i.v) : "*"), uses(e.i));
      case "catch": return P.either(go(e.e, at), go(e.alt, at));
      case "if": return P.using(P.either(go(e.t, at), go(e.f, at)), uses(e.c));
      case "bin": return ["??", "||", "&&"].includes(e.op) ? P.either(go(e.l, at), go(e.r, at)) : uses(e.l, e.r);
      case "un": return uses(e.e);
      case "tpl": return uses(...e.parts.filter(p => typeof p !== "string"));
      case "arr": {
        if (e.items.some(i => i.k === "spread")) return uses(...e.items);
        return { fields: e.items.map((x, i): [string, P.State] => [String(i), P.shallow(go(x, at && `${at}.${i}`))]) };
      }
      case "rec": {
        let out: P.State = {};
        for (const f of e.fields) {
          if ("spread" in f) { const s = go(f.spread, at); out = { ...P.either(out, s), fields: [...new Set([...out.fields ?? [], ...s.fields ?? []].map(([k]) => k))].map(k => [k, s.fields?.some(([n]) => n === k) ? P.step(s, k) : P.either(P.step(out, k), P.step(s, k))]) }; }
          else if (f.computed) out = P.either(out, uses(f.v));
          else out = { ...out, fields: [...(out.fields ?? []).filter(([k]) => k !== f.key), [f.key, P.shallow(go(f.v, at && `${at}.${f.key}`))]] };
        }
        return out;
      }
      case "call": {
        if (e.f.k === "id" && !env.lookup(e.f.name)) return uses(...e.args);
        const f = go(e.f), given: P.State = { ...uses(...e.args), made: true };
        if (f.own && at) this.instances.set(at + ".", f.own);
        return f.result ? P.using(P.instance(f.result, f.own, at), given) : P.either(P.reads(f).length ? { uses: P.reads(f) } : {}, given);
      }
      case "fn": {
        const r = this.runOf.get(e), run = r ? this.stateOfRun(r, depth) : {};
        // a closure that waits for nothing and answers nothing has no promise to reject
        if (e.stmts) return !this.awaitingArrows.has(e) && !returnedScoped(e.stmts, [], []).length && !firstAwait(e.stmts) ? { ...run, safe: [] } : run;
        const inner = this.ownEnv(e.body, env), body = this.stateOf(e.body, inner, undefined, depth + 1), tails = tailsOf(e), calls = tails.map(c => this.stateOf(c.f, inner, undefined, depth + 1)), out = this.calling(body, calls, calls, [], this.seen(e.body, inner, depth + 1));
        // `v => set(v)` puts its argument where `set` does
        const puts = tails.flatMap((c, i) => (calls[i].puts ?? []).flatMap(([at, p]) => {
          const names = new Set<string>(); if (c.args[at]) freeNames(c.args[at], new Set(), names);
          return e.params.flatMap((n, ix): [number, P.Place][] => names.has(n) ? [[ix, p]] : []);
        }));
        if (puts.length) out.puts = [...new Map(puts.map(p => [JSON.stringify(p), p])).values()];
        const hands = P.places([...out.hands ?? [], ...tails.flatMap((c, i) => this.takes(c.f, inner, calls[i]) ? c.args.flatMap(a => P.reads(this.stateOf(a, inner, undefined, depth + 1))) : [])]);
        if (hands.length) out.hands = hands;
        const all = P.either(out, run), safe = this.safeAnswer(e.body, inner, depth + 1); if (safe) all.safe = safe;
        if (run.again) all.again = run.again;
        return all;
      }
      default: return {};
    }
  }
  /** What evaluating `e` in a function reads then. A `let` was read where it was written, before: only the fields of a hook's
   *  instance or of what is given are read when they are named. The crate's `seen`. */
  private seen(e: Expr, env: Env, depth = 0): P.Place[] {
    const all = (...xs: Expr[]) => xs.flatMap(x => this.seen(x, env, depth + 1));
    if (depth > 32) return [];
    switch (e.k) {
      case "id": return P.reads(this.live(env.lookup(e.name), 0, depth) ?? this.stateOf(e, env, undefined, depth + 1));
      case "member": case "index": {
        const path: string[] = [], at: Expr[] = []; let o: Expr = e;
        while (o.k === "member" || o.k === "index") { path.unshift(o.k === "member" ? o.p : o.i.k === "lit" && ["string", "number"].includes(typeof o.i.v) ? String(o.i.v) : "*"); if (o.k === "index") at.push(o.i); o = o.o; }
        const live = o.k === "id" ? this.live(env.lookup(o.name), path.length, depth) : undefined;
        return [...live ? P.reads(path.reduce(P.step, live)) : P.reads(this.stateOf(e, env, undefined, depth + 1)), ...all(...at)];
      }
      case "call": return e.f.k === "id" && !env.lookup(e.f.name) ? all(...e.args) : [...this.stateOf(e.f, env, undefined, depth + 1).sees ?? [], ...all(e.f, ...e.args)];
      case "peek": case "omit": case "spread": case "un": return all(e.e);
      case "catch": return all(e.e, e.alt);
      case "if": return all(e.c, e.t, e.f);
      case "bin": return all(e.l, e.r);
      case "tpl": return all(...e.parts.filter(p => typeof p !== "string"));
      case "arr": return all(...e.items);
      case "rec": return all(...e.fields.map(f => "spread" in f ? f.spread : f.v));
      default: return [];
    }
  }
  /** Of a `let`, what is read of it when it is named, `steps` fields down; undefined for any other name. */
  private live(s: Sym | undefined, steps: number, depth: number): P.State | undefined {
    if (s?.kind !== "value" || !s.val) return undefined;
    if (s.val.e.k === "rec" || s.val.e.k === "arr") return {};
    const x = this.stateOfName(s, depth), from = steps ? x.from?.filter(P.given) : undefined;
    return { ...(from?.length && { from }), ...(x.fields && { fields: x.fields }) };
  }
  /** R-f-6 (2026-12-23): the places on which it depends whether the promise `e` answers rejects; none, it cannot; undefined, it may.
   *  What is no promise is the value itself (R-1). The crate's `safe_answer`. */
  private safeAnswer(e: Expr, env: Env, depth = 0): P.Place[] | undefined {
    const both = (a: Expr, b: Expr) => { const x = this.safeAnswer(a, env, depth), y = x && this.safeAnswer(b, env, depth); return x && y && P.places([...x, ...y]); };
    switch (e.k) {
      case "lit": case "tpl": case "un": case "arr": case "rec": return [];
      case "call": return this.stateOf(e.f, env, undefined, depth + 1).safe;
      case "if": return both(e.t, e.f);
      case "bin": return e.op === "&&" ? this.safeAnswer(e.r, env, depth) : e.op === "||" || e.op === "??" ? both(e.l, e.r) : [];
      default: return undefined;
    }
  }
  /** R-f-6: whether a call of what `e` gives can reject: as `safeAnswer`. Nothing given is nothing called. */
  private safeCall(e: Expr, env: Env, path: string[] = []): P.Place[] | undefined {
    if (e.k === "lit") return [];
    if (e.k === "if") { const x = this.safeCall(e.t, env, path), y = this.safeCall(e.f, env, path); return x && y && P.places([...x, ...y]); }
    return path.reduce(P.step, this.stateOf(e, env)).safe;
  }
  private kept: { name: string; e: Expr; env: Env; line: number; state: P.State }[] = [];   // the provisions of imported contexts whose own module promises something
  private safeContexts = new Map<string, P.State | undefined>();
  /** R-f-6: the functions that every provision of a context in the module that declares it gives and that cannot reject, or
   *  undefined. Readers count on them wherever they are, and a provision in another module must keep to it (`keepsSafe`). */
  private safeIn(key: string): P.State | undefined {
    if (this.safeContexts.has(key)) return this.safeContexts.get(key);
    this.safeContexts.set(key, undefined);                                                 // one provided from the one above
    const only = (s: P.State, depth: number): P.State => {
      if (s.safe && !s.safe.length) return { safe: [] };
      const fields = depth ? s.fields?.flatMap(([k, f]): [string, P.State][] => { const x = only(f, depth - 1); return P.nothing(x) ? [] : [[k, x]]; }) : undefined;
      return fields?.length ? { fields } : {};
    };
    const all = this.provisions.filter(p => p.key === key).map(p => only(this.stateOf(p.e, p.env), 2));
    const s = all.length ? P.published(all.reduce((a, b) => P.either(a, b))) : undefined;
    this.states.clear();                                                                   // a name read meanwhile did not know it
    this.safeContexts.set(key, s); return s;
  }
  /** Of a function that answers `body`: what it calls before its first `await`, and what it calls at all. */
  private calling(result: P.State, now: P.State[], all: P.State[], moves: P.Place[] = [], sees: P.Place[] = [], turns: P.Place[] = [], hands: P.Place[] = []): P.State {
    const out: P.State = {}, set = (k: "moves" | "late" | "counts" | "sees" | "asks" | "turns" | "hands" | "held", ps: P.Place[]) => { const xs = P.places(ps); if (xs.length) out[k] = xs; };
    set("moves", [...moves, ...now.flatMap(s => s.moves ?? [])]);
    set("late", all.flatMap(s => [...s.late ?? [], ...now.includes(s) ? [] : s.moves ?? []]));
    set("counts", all.flatMap(s => s.counts ?? []));
    set("sees", [...sees, ...all.flatMap(s => s.sees ?? [])]);
    set("asks", now.flatMap(P.asked));
    set("turns", [...turns, ...now.flatMap(s => s.turns ?? [])]);
    set("hands", [...hands, ...now.flatMap(s => s.hands ?? [])]);
    set("held", now.flatMap(s => s.held ?? []));
    if (!P.nothing(result)) out.result = result;
    return out;
  }
  /** `declarationKey`, with a component's own sources named by it: an importer meets them through what it provides. */
  private placeKey(s: Sym): string {
    if (s.exportKey) return s.exportKey;
    const f = this.fnRegions.get(s.region), c = s.region.isComponentRoot ? this.compSyms.get(s.region) : undefined;
    return f?.instantiating ? `${this.placeKey(f)}.${s.name}` : c ? `${this.opts.file ?? ""}#${c.name}.${s.name}` : this.declarationKey(s);
  }
  private stateOfName(s: Sym, depth: number): P.State {
    const had = this.states.get(s); if (had) return had;
    if (s.kind === "source") return { from: [[this.placeKey(s)]] };
    if (s.kind === "props") return { from: [[P.PROPS + s.region.id]], safe: [[P.PROPS + s.region.id]] };
    const sure = (x: P.State): P.State => s.kind === "action" && !s.rejects?.size ? { ...x, safe: [] } : x;   // R-f-6: it catches what it does not declare
    if (s.state || s.kind === "action" && !this.runOf.has(s)) return sure(s.state ?? {});
    if (s.fromModule !== undefined || s.imported !== undefined || s.rowOf || s.iterOf || s.paramOf || s.ofFn) return {};
    const self = s.kind === "action" ? this.runOf.get(s) : undefined; this.states.set(s, self ? { again: [[P.RUN, String(self.no)]] } : {});                                                                // one that names itself
    let out: P.State = {};
    if (s.kind === "eq" || s.kind === "value") {
      const v = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
      if (v) out = this.stateOf(v.e, v.env, this.placeKey(s), depth + 1);
    } else if (s.kind === "fn" && s.fnTail && s.fnEnv) {
      out = this.calling(this.stateOf(s.fnTail, s.fnEnv, undefined, depth + 1), [], [], [], this.seen(s.fnTail, s.fnEnv, depth + 1));
      const safe = !s.instantiating && this.safeAnswer(s.fnTail, s.fnEnv, depth + 1); if (safe) out.safe = safe;
      if (s.instantiating && out.result) out.own = this.placeKey(s) + ".";
    } else if (s.kind === "action") { const r = this.runOf.get(s); if (r) out = sure(this.stateOfRun(r, depth + 1)); }
    this.states.set(s, out);
    return out;
  }
  /** AC-1h: the places a function puts its argument `ix` to, or without one those it writes as a function of the value there, where
   *  an action holds a write. */
  private heldPuts(s: P.State, ix?: number): P.Place[] {
    const all = ix === undefined ? s.turns ?? [] : (s.puts ?? []).flatMap(([i, p]) => i === ix ? [p] : []);
    return all.filter(p => s.held?.some(q => P.meets(p, q)) || this.heldPlace(p));
  }
  /** Whether what this call is given may be kept: an action of a record or a hook is one too, and one given from outside may be. */
  private takes(f: Expr, env: Env, s: P.State): boolean { return !!(s.moves || s.puts) || !!P.asked(s).length || this.leavesRun(f, env); }
  /** What a value computed from these names reads, and what it calls from outside for it: `count() + 1`. */
  private valueOf(ds: { k: string; path: string[] }[], env: Env): [P.Place[], P.Place[]] {
    const all = ds.map(d => this.readOf(d.k.replace(/^\(\)/, ""), d.path, env));
    return [all.flatMap(s => [...P.reads(s), ...s.sees ?? []]), all.flatMap(P.asked)];
  }
  /** A place, and the same one in the hook its source is of. */
  private forms(p: P.Place): P.Place[] {
    const out = [p];
    for (let i = 0; i < 8; i++) { const cut = p[0].lastIndexOf(".") + 1, own = this.instances.get(p[0].slice(0, cut)); if (!own) break; out.push(p = [own + p[0].slice(cut), ...p.slice(1)]); }
    return out;
  }
  /** AC-1h (2026-12-23): a source of another module that something here holds, and that a function of that module computes from its
   *  old value: said where it is called, or where it enters this module. `local`: the places this module's own statements compute so,
   *  which are said there. */
  private countedElsewhere(local: P.Place[], own: (c: { f: Expr; env: Env }) => boolean) {
    const line0 = this.line, told = new Set<string>();
    const find = (s: P.State) => s.counts?.find(p => !told.has(p[0]) && this.heldPlace(p) && !this.forms(p).some(q => local.some(l => P.meets(l, q))));
    const say = (p: P.Place, name: string) => {
      told.add(p[0]); const n = P.placeName(p), h = this.holders.find(h => P.meets(h.p, p));
      return `${name} computes ${n} from its old value, and ${h ? `${h.who} on line ${h.line}, inside a change that ends later, and that writes ${n}` : `an action here holds a write to ${n}`}: the write waits until that change ends (AC-1), so the next run reads the same old value, and one change is lost. Where ${n} is declared, write \`${n} := v => …\` and compute the next value from v (W-6), or read it as \`latest ${n}\` (R-12)`;
    };
    for (const { facts, env } of this.runs) for (const c of facts.calls) {
      if (own({ f: c.f, env })) continue;
      const p = find(this.stateOf(c.f, this.ownEnv(c.f, env))); if (!p) continue;
      const text = say(p, `${show(c.f)}(…)`); this.line = c.line ?? line0; this.errAt(c.s, "LOST_UPDATE", "AC-1h", text);
    }
    // of a record, the parts this module names, or all of it where it is handed on whole
    const walk = (s: P.State, name: string, line: number, whole = this.usedWhole.has(name), depth = 0) => {
      const p = whole || depth ? find(s) : undefined; if (p) { const text = say(p, `${name}(…)`); this.line = line; this.err("LOST_UPDATE", "AC-1h", text); }
      if (depth < 4) for (const [k, f] of s.fields ?? []) if (whole || this.usedFields.has(k)) walk(f, `${name}.${k}`, line, whole, depth + 1);
    };
    for (const s of this.importSyms) if (s.state && s.kind !== "context") walk(s.state, s.name, s.line);
    for (const s of this.eqSyms) if (!this.fnRegions.has(s.region)) walk(this.stateOfName(s, 0), s.name, s.line);
    for (const a of this.apps) for (const [key, s] of a.comp.sig?.gives ?? []) walk(s, keyName(key), a.line, true);
    this.line = line0;
  }
  /** Held there, or in the hook an instance is of: every instance runs the same actions. */
  private heldPlace(p: P.Place): boolean {
    for (let i = 0; i < 8; i++) {
      if (this.heldAt.some(q => P.meets(p, q))) return true;
      const cut = p[0].lastIndexOf(".") + 1, own = this.instances.get(p[0].slice(0, cut)); if (!own) return false;
      p = [own + p[0].slice(cut), ...p.slice(1)];
    }
    return false;
  }
  /** As an export says it: `heldPuts` is decided here, where the module's actions are known, and what it counts while one of them holds it is refused here. */
  private publishedState(s: P.State): P.State | undefined {
    const held = (s: P.State) => P.places([...s.held ?? [], ...[...s.turns ?? [], ...(s.puts ?? []).map(([, p]) => p)].filter(p => this.heldPlace(p))]);
    // AC-4b: what its runs ask again, none where one may ask any
    const again = (s: P.State) => { const xs = s.again!.map(([k, i]) => k === P.RUN ? this.runAsks[+i] : [[k]]); return xs.every(x => x) ? P.places(xs.flatMap(x => x!)) : undefined; };
    const go = (s: P.State): P.State => ({ ...s, ...(s.again && { again: again(s) }), ...((s.puts || s.turns) && { held: held(s) }), ...(s.counts && { counts: s.counts.filter(p => !this.heldPlace(p)) }), ...(s.fields && { fields: s.fields.map(([k, f]): [string, P.State] => [k, go(f)]) }), ...(s.result && { result: go(s.result) }) });
    return P.published(go(s));
  }
  /** AC-1d, AC-1h (2026-12-23): what a component does in one change with what it is given, where it is given: at each of its
   *  applications, and through a context at the provision above the reader. What stays open goes on to the component around, and
   *  into its signature (`changes`). The crate's `cross`. */
  private cross(work: { c: P.Crossing; site: Region; line: number; tag?: string; s?: Stmt }[], holds = false) {
    const done = new Set<string>(), said = new Set<string>();
    for (const a of new Map(this.apps.map(a => [a.comp, a])).values()) for (const c of a.comp.sig?.changes ?? []) if ((c.kind === "holds") === holds)
      work.push({ c: P.mapCrossing(c, k => k === "props" ? P.PROPS + a.comp.id : k), site: a.comp, line: a.line });
    for (let i = 0; i < work.length; i++) {
      const { site, line, tag, s } = work[i];
      const c = P.settle(work[i].c, p => p[0].startsWith(P.USE) ? this.providedState(site, p) : undefined, (s, ix) => this.heldPuts(s, ix));
      const id = JSON.stringify([site.id, line, c]); if (done.has(id) || (holds ? P.idle(c.first) && P.idle(c.then) : P.idle(c.first) || P.idle(c.then))) continue; done.add(id);
      if (holds) for (const x of [c.first, c.then]) { for (const p of x.at ?? []) if (!P.given(p)) this.holders.push({ p, who: tag ? `<${tag}>: ${c.names[0]}` : c.names[0], line }); delete x.at; }
      const w = holds ? undefined : P.met(c);
      if (w) {
        const n = P.placeName(w), [a, b] = c.names, once = `${line} ${c.kind} ${n} ${a}`; if (said.has(once)) continue; said.add(once);
        const who = tag ? `<${tag}>` : "this", calls = b.endsWith("(…)"); this.line = line;
        const text = c.kind === "stale"
          ? `${who} calls ${a} and then ${calls ? "calls" : "reads"} ${b} in one change. Here the first writes ${n} and the second reads it, so it sees the value from before the change. ${calls ? `Pass ${b} the new value as an argument, or give one action that does both.` : `Read ${b} before the call, or compute it from the value given to ${a}.`}`
          : c.kind === "beside" ? `${who} calls ${a} and ${b} in one change. Here the first writes ${n} as a function of its value, and what the second stores or sends was computed from a plain read of ${n}. An action holds ${n} until its work ends (AC-1): while it is held, a second click reads the same ${n} again, and two items get one id. Do both in one action, from \`latest ${n}\` (R-12).`
          : `${who} gives ${a} a value computed from ${b}, and here that is ${n}, which an action holds until its work ends: while it is held, the read sees the committed value, and this write drops the held one (AC-1). Give an action that takes the change, not the new value: \`() => { ${n} := v => … }\``;
        if (s) this.errAt(s, c.kind === "stale" ? "STALE_OWN_READ" : "LOST_UPDATE", c.kind === "stale" ? "AC-1d" : "AC-1h", text); else this.err(c.kind === "stale" ? "STALE_OWN_READ" : "LOST_UPDATE", c.kind === "stale" ? "AC-1d" : "AC-1h", text);
        continue;
      }
      const all = [c.first, c.then].flatMap(s => [...s.at ?? [], ...s.asks ?? []]).filter(P.given); if (!all.length) continue;
      const comp = site.component; if (!comp) continue;
      const mine = P.PROPS + comp.id;
      // a prop of another component around the provision it came through: whatever its applications give there
      const other = all.find(p => p[0].startsWith(P.PROPS) && p[0] !== mine)?.[0];
      if (!other && !comp.sig) this.crossings.set(comp, [...this.crossings.get(comp) ?? [], c]);
      for (const a of this.apps) if (other ? P.PROPS + a.comp.id === other : a.comp === comp) {
        const x = P.settle(c, p => p[0] === (other ?? mine) ? this.passedState(a, p.slice(1)) : undefined, (s, ix) => this.heldPuts(s, ix));
        work.push(other ? { c: x, site, line, tag, s } : { c: x, site: a.site, line: a.line, tag: a.tag });
      }
    }
  }
  private passedState(a: (typeof this.apps)[number], [f, ...rest]: string[]): P.State {
    let out: P.State = {};
    for (const x of [...a.passed].reverse()) {
      if (f === undefined || x.field !== f && x.field !== "*") continue;
      out = P.either(out, (x.field === "*" ? [f, ...rest] : rest).reduce(P.step, this.stateOf(x.e, x.env)));
      if (x.field === f) break;
    }
    return out;
  }
  /** What the context place `p` is for a reader at `site`, or undefined where no provision stands above it in its component. */
  private providedState(site: Region, [k, ...path]: P.Place): P.State | undefined {
    const key = k.slice(P.USE.length), provider = this.providerOf(site, key); if (!provider) return undefined;
    let out: P.State = {};
    for (const p of this.provisions) if (p.key === key && !p.dflt && p.env.region === provider) out = P.either(out, this.stateOf(p.e, p.env));
    for (const [k, s] of provider.sig?.gives ?? []) if (k === key) out = P.either(out, P.mapKeys(s, k => k === "props" ? P.PROPS + provider.id : k));
    return path.reduce(P.step, out);
  }
  /** The places a read is of; of a name that is called, what it is read from: a list's own method reads the list. */
  private placesRead({ name, path, called }: { name: string; path: string[]; called: boolean }, env: Env, depth = 0): P.Place[] {
    const live = this.live(env.lookup(name), path.length, depth), s = live ? path.reduce(P.step, live) : this.readOf(name, path, env, depth);
    return P.reads(called ? P.step(s, P.CALLED) : s);
  }
  private readOf(name: string, path: string[], env: Env, depth = 0): P.State {
    const s = env.lookup(name.startsWith(P.USE) ? name.slice(P.USE.length) : name); if (!s) return {};
    return path.reduce(P.step, name.startsWith(P.USE) ? s.ctx ? { from: [[P.USE + s.ctx.key]] } : {} : this.stateOfName(s, depth));
  }
  private stateOfRun(r: (typeof this.runs)[number], depth: number): P.State {
    const had = this.states.get(r.facts); if (had) return had;
    const again: P.Place[] = [[P.RUN, String(r.no)]]; this.states.set(r.facts, { again });                                                          // one that calls itself
    const { writes, calls, reads } = r.facts;
    const moves = writes.flatMap(w => { const t = w.epoch ? undefined : r.env.lookup(w.name); return t?.kind === "source" ? [[this.placeKey(t), ...w.path]] : []; });
    const each = calls.map(c => this.stateOf(c.f, this.ownEnv(c.f, r.env), undefined, depth + 1));
    const turns = writes.flatMap(w => { const t = w.epoch ? undefined : r.env.lookup(w.name); return t?.kind === "source" && (w.value.k === "fn" || this.fnValued(w.value, r.env)) ? [[this.placeKey(t), ...w.path]] : []; });
    const handed = [...r.facts.kept.flatMap(k => k.from), ...calls.flatMap((c, i) => c.awaited || this.takes(c.f, r.env, each[i]) ? c.from.flat() : [])].filter(d => !d.epoch);
    const out = this.calling({}, each.filter((_, i) => !calls[i].epoch), each, moves, reads.flatMap(x => this.placesRead(x, r.env, depth + 1)), turns, this.valueOf(handed, r.env)[0]);
    const late = writes.flatMap(w => { const t = w.epoch ? r.env.lookup(w.name) : undefined; return t?.kind === "source" ? [[this.placeKey(t), ...w.path]] : []; });
    // an action started inside it is a part of the caller's change, and lands as late as its own work
    const inside = r.facts.events.flatMap(e => { const x = e.inline && this.runs.find(x => x.stmts === e.inline!.body); return x ? [this.stateOfRun(x, depth + 1)] : []; });
    const all = P.places([...late, ...out.late ?? [], ...inside.flatMap(s => [...s.moves ?? [], ...s.late ?? []])]); if (all.length) out.late = all;
    const counts = P.places([...this.ownCounts.get(r.facts) ?? [], ...out.counts ?? [], ...inside.flatMap(s => s.counts ?? [])]); if (counts.length) out.counts = counts;
    // the places its parameters are written to as they are given, through what it hands them to
    const puts = r.facts.passes.flatMap((p): [number, P.Place][] => { const t = r.env.lookup(p.name); return t?.kind === "source" ? [[p.ix, [this.placeKey(t), ...p.path]]] : []; });
    for (const [i, s] of each.entries()) for (const [at, p] of s.puts ?? []) for (const ix of calls[i].params[at] ?? []) puts.push([ix, p]);
    if (puts.length) out.puts = [...new Map(puts.map(p => [JSON.stringify(p), p])).values()];
    out.again = again;
    this.states.set(r.facts, out);
    return out;
  }
  /** G7: the action that declares `rejects(…)` whose promise `e` answers (`call` false), or calling `e` answers (`call`
   *  true) — through an alias (`alias = save`, `let f = save`), a named `fn`'s result, a conditional, `&&`, `||`, `??`,
   *  an arrow's result and a statement-bodied arrow's `return`s. `await` ends the search: it handles it. */
  private rejectingAction(e: Expr, env: Env, call: boolean, seen = new Set<Sym>(), lets: [string, Expr][] = []): string | undefined {
    const name = this.rejectingStep(e, env, call, seen, lets);
    if (name !== undefined) this.crossed.push(e);
    return name;
  }
  /** Whether `e` names a parameter, and what it is given here is not known: an updater's is the value before. */
  private openParam(e: Expr, lets: [string, Expr][]): boolean {
    return !!this.stands?.paramAt.has(e) && (lets.findLast(([m]) => e.k === "id" && m === e.name)?.[1] ?? OPAQUE) === OPAQUE;
  }
  private rejectingStep(e: Expr, env: Env, call: boolean, seen: Set<Sym>, lets: [string, Expr][]): string | undefined {
    const rejectingValue = () => { if (!call) return false; const v = this.value(e, this.ownEnv(e, env)); return valueRejects(v, []) || V.callRejects(v, []); };
    switch (e.k) {
      case "call": {
        if (!call) return (this.called(e) ? this.entering(e, seen, seen => this.rejectingAction(e.f, env, true, seen, lets)) : this.rejectingAction(e.f, env, true, seen, lets)) ?? this.answeredArgs(e, env, seen) ?? (this.value(e, this.ownEnv(e, env)).rejected ? show(e.f) : undefined);   // what it was given rejects (`call(save)`)
        if (e.f.k === "member" && e.f.p === "bind") { const n = this.rejectingAction(e.f.o, env, true, seen, lets); if (n) return n; }   // `f.bind(…)` answers f, bound: calling it calls f
        // calling what a call answers (`pick(ok)()`, `onClick={pick(ok)}`): a named `fn`'s result, else the call's value summary
        const n = this.answersAt(e, env, [], seen, lets); if (n) return n;
        return rejectingValue() ? show(e) : undefined;
      }
      case "if": return this.rejectingAction(e.t, env, call, seen, lets) ?? this.rejectingAction(e.f, env, call, seen, lets);
      case "bin": return e.op === "&&" ? this.rejectingAction(e.r, env, call, seen, lets)   // a promise (or an action) is truthy: `p && x` answers x, and p is dropped where it stands
        : e.op === "||" || e.op === "??" ? this.rejectingAction(e.l, env, call, seen, lets) ?? this.rejectingAction(e.r, env, call, seen, lets) : undefined;
      case "fn": {
        if (!call) return undefined;
        const inner: [string, Expr][] = [...lets, ...e.params.map((p): [string, Expr] => [p, OPAQUE])];   // its parameters shadow what they name
        if (!e.stmts) return this.rejectingAction(e.body, env, false, seen, inner);
        for (const [x, vis] of returnedScoped(e.stmts, inner, [])) { const n = this.rejectingAction(x, env, false, seen, vis); if (n) return n; }
        return undefined;
      }
      case "id": {
        if (this.openParam(e, lets)) return call ? this.givenParam(e, [], seen) ?? (rejectingValue() ? show(e) : undefined) : undefined;
        const i = lets.findLastIndex(([m]) => m === e.name);   // a statement body's own local, which `env` does not hold yet (followed once)
        if (i >= 0) return this.rejectingAction(lets[i][1], env, call, seen, lets.slice(0, i));   // only the locals before it are visible there
        const s = env.lookup(e.name);
        if (!s) return undefined;
        if (call && s.kind === "action") {
          if (s.rejects?.size) return e.name;
          // what it returns is what it was given answered: `action run(f) { return f() }`
          if (!s.actDecl || seen.has(s)) return undefined; seen.add(s);
          for (const [x, vis] of returnedScoped(s.actDecl.body, [], [])) { const n = this.rejectingAction(x, this.ownEnv(x, env), false, seen, vis); if (n) return n; }
          return undefined;
        }
        // R-f-6 (2026-12-14): a JS fn whose row says what its promise rejects with — read from its value summary (`rejecting`, 2026-12-15)
        if (seen.has(s)) return undefined;
        seen.add(s);
        if (call && s.kind === "fn" && s.fnTail && s.fnEnv) return this.rejectingAction(s.fnTail, s.fnEnv, false, seen);
        const v = s.expr && s.env ? { e: s.expr, env: s.env } : s.val;
        // G7: a source called holds what a whole write gives it too (`cb := save`), or what a functional write's function answers
        for (const w of call && s.kind === "source" ? s.writes ?? [] : []) {
          if (w.path) continue;
          const { env: we, results } = this.writtenResults(w.e, w.env, OPAQUE);
          for (const [value, locals] of results) {
            const n = this.rejectingAction(value, we, true, seen, locals);
            if (n) return n;
          }
        }
        if (v) return this.rejectingAction(v.e, v.env, call, seen);
        const row = call ? s.rowOf ?? s.iterOf : undefined;   // an item of a list: what the list holds
        if (row) { const a = this.reachAt(row.e, row.env, ["*"], seen); if (a) return a; }
        return s.kind !== "fn" && rejectingValue() ? e.name : undefined;   // an import's value summary (an exported alias of an action, MO-3)
      }
      case "member": case "index": {
        if (call && e.k === "member" && (e.p === "call" || e.p === "apply")) return this.rejectingAction(e.o, env, true, seen, lets);   // `f.call(…)`, `f.apply(…)` call f
        // G7: calling a field: the record's field, followed (`h.click` for `h = { click: save }`, `make().click`); a prop of the
        // component's own (`props.click`, `props.h.click`, `q.click` for `q = props`, `props[key]`) is for the application to
        // decide (`drops`); a key the checker cannot read is any key, `*`
        if (!call) return undefined;
        // (2026-12-15, item 3) what the walk cannot follow (a helper's or a callback's answer, `same([save])[0]`, `copy(…)[0]`,
        // `rec({ k: save }).k`): the value summary, as for a call's answer
        return this.reachAt(e.o, env, [e.k === "member" ? segKey(e.p) : (k => k === undefined ? "*" : segKey(k))(this.keyOf(e.i, env, lets))], seen, lets)
          ?? (rejectingValue() ? show(e) : undefined);
      }
      default: return undefined;
    }
  }
  /** G7: the props of a component that it calls where what the call answers is dropped — a handler, a statement, a local
   *  never awaited, a prop of a component it applies that drops it in turn (field → the line), checked at each application. */
  private propDrops = new Map<Region, Map<string, number>>();
  private dropCollect: Reached[] | null = null;
  /** R-f-6a: the functions a search has entered, innermost last, each with what it was given; what the last search that
   *  found an action went through, its own mention last to first; how deep it is, and how many functions it may still enter. */
  private entered: Entered[] = [];
  private crossed: Expr[] = [];
  private depth = 0;
  private fuel = 0;
  /** G7: a computed key the checker can read: a literal, or a name bound to one (`key = "click"`). */
  private keyOf(i: Expr, env: Env, lets: [string, Expr][]): string | undefined {
    let x = i, xe = env, ls = [...lets]; const seen = new Set<Sym>();
    for (;;) {
      if (x.k !== "id") return litKey(x);
      const name = x.name, j = ls.findLastIndex(([m]) => m === name);
      if (j >= 0) { x = ls[j][1]; ls = ls.slice(0, j); continue; }
      const s = xe.lookup(name);
      if (!s || seen.has(s)) return undefined; seen.add(s);
      const v = s.expr && s.env ? { e: s.expr, env: s.env } : s.val;
      if (!v) return undefined;
      x = v.e; xe = v.env; ls = [];
    }
  }
  /** G7: the rejecting action a spread `{...x}` hands a prop called where its answer is dropped — `pat` a step (`click`, `*`,
   *  `on*`), `later` the fields given after the spread, which override it. */
  private spreadAnswer(x: Expr, env: Env, pat: string, later: Set<string>): string | undefined {
    const seg = segWithout(pat, later);
    return seg === undefined ? undefined : this.reachAt(x, env, [seg]);
  }
  /** G7: the rejecting action that calling `x` at `path` answers (`path` steps as in `segMatches`) — through records (the
   *  last field of a name wins, spreads, a destructuring's rest), aliases, a local `fn`'s result, conditionals and the
   *  logical operators; what the search cannot see into (an import, another call) by its value summary. The component's own
   *  props at a path are recorded as that component's drops (`h.click`), for its applications. */
  private reachSeen: Map<Sym, Set<string>> | null = null;
  /** The same of a body's own locals: by the calls entered, and the locals up to that one. */
  private reachLets = new Map<string, Set<string>>();
  private places = new Map<Expr, number>();
  private place(e: Expr): number { let n = this.places.get(e); if (n === undefined) this.places.set(e, n = this.places.size); return n; }
  private reachAt(x: Expr, env: Env, path: string[], seen = new Set<Sym>(), lets: [string, Expr][] = []): string | undefined {
    if (!path.length) return this.rejectingAction(x, env, true, seen, lets);
    // what is here, then what it holds
    if (path[0] === ALL && !this.openParam(x, lets)) { const a = this.rejectingAction(x, env, true, seen, lets); if (a) return a; }
    const top = !this.reachSeen; if (top) { this.reachSeen = new Map(); this.reachLets.clear(); }
    try { return this.reachStep(x, env, path, seen, lets); } finally { if (top) this.reachSeen = null; }
  }
  /** G7: the keys a spread surely gives — a record literal's names (through its own spreads and aliases of it). */
  private sureKeys(x: Expr, env: Env, lets: [string, Expr][], depth = 0): string[] {
    if (depth > 8) return [];
    if (x.k === "rec") return x.fields.flatMap(f => "spread" in f ? this.sureKeys(f.spread, env, lets, depth + 1) : f.computed ? [] : [f.key]);
    if (x.k !== "id") return [];
    const i = lets.findLastIndex(([m]) => m === x.name);
    if (i >= 0) return this.sureKeys(lets[i][1], env, lets.slice(0, i), depth + 1);
    const s = env.lookup(x.name), v = s?.expr && s.env ? { e: s.expr, env: s.env } : s?.val;
    return v && s?.kind !== "props" && s?.kind !== "source" ? this.sureKeys(v.e, v.env, [], depth + 1) : [];
  }
  // A functional write stores the returned value. Each return sees only its own enclosing locals.
  private writtenResults(e: Expr, env: Env, previous: Expr): { env: Env; results: [Expr, [string, Expr][]][] } {
    let f = e, scope = env;
    const seen = new Set<Sym>();
    while (f.k === "id") {
      const s = scope.lookup(f.name);
      if (!s || seen.has(s) || s.kind === "source" || s.kind === "props" || s.kind === "action") break;
      if (s.kind === "fn" && s.fnTail && s.fnEnv) {
        const locals = (s.params ?? []).map((p, i): [string, Expr] => [p.name, i === 0 ? previous : OPAQUE]);
        return { env: s.fnEnv, results: [[s.fnTail, locals]] };
      }
      const alias = s.expr && s.env ? { e: s.expr, env: s.env } : s.val;
      if (!alias) break;
      seen.add(s);
      f = alias.e;
      scope = alias.env;
    }
    if (f.k !== "fn") return { env, results: [[e, []]] };
    const locals = f.params.map((p, i): [string, Expr] => [p, i === 0 ? previous : OPAQUE]);
    return { env: scope, results: f.stmts ? returnedScoped(f.stmts, locals, []) : [[f.body, locals]] };
  }
  private reachStep(x: Expr, env: Env, path: string[], seen: Set<Sym>, lets: [string, Expr][]): string | undefined {
    const asked = path, summary = () => valueRejects(this.value(x, env), asked) ? show(x) : undefined;
    if (path.length > 16) return summary();   // a path that only grows (`a = { x: a.x.x }`): the summary decides
    const deep = path[0] === ALL, [seg] = path; let rest = deep ? path : path.slice(1);
    // the step once what `given` names is left out: of everything held, each step but those
    const without = (given: Iterable<string>) => segWithout(deep ? "*" : seg, given);
    switch (x.k) {
      case "id": {
        if (this.openParam(x, lets)) return this.givenParam(x, path, seen) ?? summary();
        const i = lets.findLastIndex(([m]) => m === x.name);
        if (i >= 0) {
          const way = `${this.entered.map(g => this.place(g.e))}|${lets.slice(0, i + 1).map(([, e]) => this.place(e))}`, been = this.reachLets.get(way) ?? new Set<string>();
          this.reachLets.set(way, been);
          const p = newPath(been, path);
          return p && this.reachAt(lets[i][1], env, p, seen, lets.slice(0, i));
        }
        const s = env.lookup(x.name);
        if (!s) return undefined;
        if (s.kind === "props") { this.collect({ comp: s.region, i: 0 }, path, this.stands?.typed.get(x)); return undefined; }
        const been = this.reachSeen!.get(s) ?? new Set<string>(), p = newPath(been, path);
        if (!p) return undefined;
        this.reachSeen!.set(s, been); path = p; rest = deep ? path : path.slice(1);
        const v = s.expr && s.env ? { e: s.expr, env: s.env } : s.val;
        const row = s.rowOf ?? s.iterOf;
        const first = v && s.eqDecl?.perRow ? this.reachAt(v.e, v.env, rest, seen)   // a list of what each turn answers
          : v ? this.reachAt(v.e, v.env, path, seen)
          : (row && this.reachAt(row.e, row.env, ["*", ...path], seen)) ?? summary();   // an item of a list: what the list holds; an import: its value summary (MO-3)
        // a source holds what any of its writes gives, too; a functional write answers its body, its parameter the value
        // before (followed through the other writes)
        if (first !== undefined) return first;
        for (const w of s.writes ?? []) {
          // a field written (`h.click := v`) holds v at that field: a path through it reaches the rest in v (a key the
          // checker cannot read is any key); a functional write stores what its function answers there (W-1a)
          const wp = w.path ?? [];
          const at = segUnder(path, wp.map(k => k ?? "*"));
          if (!at) continue;
          // a function written is applied as an updater (W-1a) — through aliases of one (`up = () => save; h.click := up`); its
          // parameter is the value before: the source itself for a whole write (`h := c => ({ ...c, click: c.other })`)
          const { env: we, results } = this.writtenResults(w.e, w.env, wp.length ? OPAQUE : x);
          for (const [value, locals] of results) {
            const a = this.reachAt(value, we, at, seen, locals);
            if (a !== undefined) return a;
          }
        }
        return undefined;
      }
      case "rec": {
        const given = new Set<string>();   // the last field of a name wins: walk back, each name given once
        for (const f of [...x.fields].reverse()) {
          if ("spread" in f) {
            const s2 = without(given);
            if (s2 !== undefined) { const n = this.reachAt(f.spread, env, [s2, ...rest], seen, lets); if (n) return n; }
            for (const k of this.sureKeys(f.spread, env, lets)) given.add(k);   // what it surely holds overrides what comes before
            continue;
          }
          const known = !f.computed;
          if ((!known || deep || segMatches(seg, f.key)) && !(known && given.has(f.key))) { const n = this.reachAt(f.v, env, rest, seen, lets); if (n) return n; }
          if (known) given.add(f.key);
        }
        return undefined;
      }
      case "arr": {   // a list literal (2026-12-14, after review): the item at the index, every item for an unread index; after a spread, any
        let shifted = false;
        for (const [n, it] of x.items.entries()) {
          if (it.k === "spread") { shifted = true; const a = this.reachAt(it.e, env, ["*", ...rest], seen, lets); if (a) return a; }
          else if (shifted || deep || segMatches(seg, String(n))) { const a = this.reachAt(it, env, rest, seen, lets); if (a) return a; }
        }
        return undefined;
      }
      case "omit": {   // the rest of a destructuring: what it does not name
        const s2 = without(x.keys);
        return s2 === undefined ? undefined : this.reachAt(x.e, env, [s2, ...rest], seen, lets);
      }
      case "member":
        if (x.p === "call" || x.p === "apply" || x.p === "bind") return summary();
        return this.reachAt(x.o, env, [segKey(x.p), ...path], seen, lets);
      case "index": { const k = this.keyOf(x.i, env, lets); return this.reachAt(x.o, env, [k === undefined ? "*" : segKey(k), ...path], seen, lets); }
      case "call": return this.answersAt(x, env, path, seen, lets) ?? summary();
      case "if": return this.reachAt(x.t, env, path, seen, lets) ?? this.reachAt(x.f, env, path, seen, lets);
      case "bin": return x.op === "&&" ? this.reachAt(x.r, env, path, seen, lets)
        : x.op === "||" || x.op === "??" ? this.reachAt(x.l, env, path, seen, lets) ?? this.reachAt(x.r, env, path, seen, lets) : undefined;
      case "lit": return undefined;
      default: return summary();
    }
  }
  /** `spreadAnswer`, with the component's own props it spreads on: the caller records them. */
  private droppedSpread(x: Expr, env: Env, pat: string, later: Set<string>) { return this.searched(() => this.spreadAnswer(x, env, pat, later)); }
  /** A search from where nothing has been entered: the action it found, and the values it reached instead. */
  private searched(f: () => string | undefined): { name?: string; got: Reached[] } {
    const { dropCollect, entered, crossed, depth, fuel, reachSeen, reachLets } = this, got: Reached[] = [];
    // a value the search asks for may start a search of its own
    Object.assign(this, { dropCollect: got, entered: [], crossed: [], depth: 0, fuel: 512, reachSeen: null, reachLets: new Map() });
    try { return { name: f(), got }; } finally { Object.assign(this, { dropCollect, entered, depth, fuel, reachSeen, reachLets, ...(dropCollect && { crossed }) }); }
  }
  private collect(of: { comp?: Region; frame?: Frame; i: number }, path: string[], type: string | undefined) {
    if (type === undefined || !this.plain(type, path)) this.dropCollect?.push({ ...of, field: path.join("."), line: this.line });
  }
  /** Whether a written type surely has no function at `path` whose answer could be a promise. */
  private plain(t: string, path: string[], depth = 0): boolean {
    if (depth > 8) return false;
    const ms = tyMembers(t, false);
    return ms.length > 0 && ms.every(m => {
      if (tyScalar(m)) return true;
      const to = this.stands.opened(m);
      if (to !== undefined && to !== m) return this.plain(to, path, depth + 1);
      const item = tyStep(m, "elem"), answers = tyStep(m, "call");
      if (!path.length) return item !== undefined || m.startsWith("{") || (answers !== undefined && tyScalar(answers) && !tyMembers(answers, false).includes("void"));
      const deep = path[0] === ALL, seg = path[0], rest = deep ? path : path.slice(1);
      if (item !== undefined) return (deep || seg.includes("*") || /^\d*$/.test(seg)) && this.plain(item, rest, depth + 1);
      if (answers !== undefined) return deep && this.plain(m, [], depth + 1);
      const fs = tyFields(m);
      if (!fs) return false;
      if (deep || seg.includes("*")) return fs.every(([, f]) => this.plain(f, rest, depth + 1));
      const f = fs.find(([k]) => k === seg);
      return !!f && this.plain(f[1], rest, depth + 1);
    });
  }
  /** The function a call calls, when it is written in this module, with what it is given. */
  private called(e: Expr): { frame: Frame; args: Expr[]; env: Env } | undefined {
    const n = this.nodes.get(e);
    const frame = n && e.k === "call" ? this.frameAt(e.f, n.env) : undefined;
    return frame && { frame, args: (e as Extract<Expr, { k: "call" }>).args, env: n!.env };
  }
  /** A search that goes into the function a call calls: its parameters stand for the arguments there, and it may be entered
   *  again for another call — by one call again, inside itself, as often as it has arguments to pass round. Where that, the
   *  depth or the search's whole `fuel` ends, the call's value summary decides. */
  private entering(e: Expr, seen: Set<Sym>, f: (seen: Set<Sym>) => string | undefined): string | undefined {
    const c = this.called(e);
    return c && this.walked({ frame: c.frame, env: c.env, e, args: c.args }, c.args.length, () => f(new Set(seen)));
  }
  private walked(given: Entered, again: number, f: () => string | undefined): string | undefined {
    if (this.depth === 32 || !this.fuel || this.entered.filter(x => x.e === given.e).length > again) return undefined;
    this.depth++; this.fuel--; this.entered.push(given);
    try { return f(); } finally { this.entered.pop(); this.depth--; }
  }
  /** What a parameter holds at `path`: what the call that led here gave it, else its callers' (`dropCollect`). */
  private givenParam(x: Expr, path: string[], seen: Set<Sym>): string | undefined {
    const [frame, i] = this.stands.paramAt.get(x)!;
    const at0 = this.entered.findLastIndex(f => f.frame === frame);
    if (at0 < 0) { this.collect({ frame, i }, path, this.stands.typed.get(x)); return undefined; }
    const below = this.entered.splice(at0), { args, turns: t, env } = below[0];
    const rest = this.stands.rests.get(frame) === i;
    // a rest parameter's item n is what stands n after it
    const at = (j: number): string[] | undefined => {
      if (!rest) return j === i ? path : undefined;
      if (j < i || !path.length) return undefined;
      return path[0] === ALL ? path : segMatches(path[0], String(j - i)) ? path.slice(1) : undefined;
    };
    const reach = (e: Expr, p: string[] | undefined, item = false) => p && this.reachAt(e, this.ownEnv(e, env), item ? ["*", ...p] : p, seen);
    let found: string | undefined;
    if (args) {
      const s = args.findIndex(a => a.k === "spread"), spread = s < 0 ? args.length : s;
      for (const [j, a] of args.entries()) {
        found = a.k === "spread" ? spread <= i || rest ? reach(a.e, rest ? at(i) ?? [] : path, true) : undefined : reach(a, j > spread ? path : at(j));
        if (found) break;
      }
    } else if (t) {
      for (const j of t.items) if ((found = reach(t.list, at(j), true))) break;
      found ||= (t.whole === undefined ? undefined : reach(t.list, at(t.whole))) ?? (t.seed && reach(t.seed, at(0)));
    }
    this.entered.push(...below);
    return found;
  }
  /** What an imported function's signature says its call answers: what an argument called at that path answers. */
  private answeredArgs(e: Expr, env: Env, seen: Set<Sym>): string | undefined {
    const n = this.nodes.get(e);
    if (!n || e.k !== "call" || e.f.k !== "id") return undefined;
    for (const [i, p] of n.env.lookup(e.f.name)?.sigAnswers ?? []) { const a = e.args[i] && this.reachAt(e.args[i], this.ownEnv(e.args[i], env), p, seen); if (a) return a; }
    return undefined;
  }
  /** What a call answers, at `path`: a function's of this module, a list's method's that hands on what the list holds. */
  private answersAt(x: Extract<Expr, { k: "call" }>, env: Env, path: string[], seen: Set<Sym>, lets: [string, Expr][]): string | undefined {
    const f = x.f, t = f.k === "id" && env.lookup(f.name) ? undefined : turns(f, x.args);
    if (t && ["map", "flatMap", "reduce", "reduceRight"].includes(t.name)) {
      const g = this.nodes.get(t.f), frame = g && this.frameAt(t.f, g.env), at = this.nodes.get(x);
      if (frame && at) {
        // an item of the list `map` answers is what one turn answers; `flatMap`'s, an item of it
        const one = t.name === "map" && path.length && path[0] !== ALL ? path.slice(1) : path;
        return this.walked({ frame, env: at.env, e: x, turns: t }, 1, () => this.frameAnswers(frame, one, seen)) ?? (t.seed && this.reachAt(t.seed, this.ownEnv(t.seed, env), path, seen));
      }
    }
    const m = method(f);
    if (m) {
      let item: string[];
      if (["find", "findLast", "at", "pop", "shift"].includes(m.p)) item = path;
      else if (["filter", "slice", "toSorted", "toReversed", "sort", "reverse", "splice", "toSpliced", "with", "concat", "flat", "fill", "copyWithin"].includes(m.p)) { if (!path.length) return undefined; item = path[0] === ALL ? path : path.slice(1); }
      else return undefined;
      item = ["*", ...item];
      const a = this.reachAt(m.o, env, item, seen, lets); if (a) return a;
      if (m.p === "concat") for (const y of x.args) { const a = this.reachAt(y, env, item, seen, lets); if (a) return a; }
      return undefined;
    }
    if (f.k === "id") {
      if (f.name === "filter" && x.args.length && !env.lookup(f.name)) return this.reachAt(x.args[0], env, path, seen, lets);
      if (lets.some(([m]) => m === f.name)) return undefined;
    }
    const c = this.called(x);
    if (!c || c.frame.k === "action") return undefined;
    return this.entering(x, seen, seen => this.frameAnswers(c.frame, path, seen));
  }
  /** What a function answers, at `path`. */
  private frameAnswers(frame: Frame, path: string[], seen: Set<Sym>): string | undefined {
    if (frame.k !== "fn") return undefined;
    if ("tail" in frame) return this.reachAt(frame.tail, this.ownEnv(frame.tail, this.rootEnv!), path, seen);
    const locals = frame.params.map((p): [string, Expr] => [p, OPAQUE]);
    for (const [x, lets] of frame.stmts ? returnedScoped(frame.stmts, locals, []) : [[frame.body, locals]] as [Expr, [string, Expr][]][]) { const a = this.reachAt(x, this.ownEnv(x, this.rootEnv!), path, seen, lets); if (a) return a; }
    return undefined;
  }
  /** `rejectingAction`, with the component's own props it reaches in a dropping position: the caller records them. */
  private droppedAction(e: Expr, env: Env, call: boolean) { return this.searched(() => this.rejectingAction(e, env, call)); }
  private addDrop(comp: Region, field: string, line: number): boolean {
    let m = this.propDrops.get(comp); if (!m) this.propDrops.set(comp, m = new Map());
    if (m.has(field)) return false; m.set(field, line); return true;
  }
  private addDrops(got: Reached[], why: string): boolean {
    let grew = false;
    for (const { comp, frame, i, field, line } of got) {
      if (comp) { if (this.addDrop(comp, field, line)) grew = true; continue; }
      const m = this.ofParam(this.unhandled, frame!, i, () => new Map<string, string>());
      if (!m.has(field)) { m.set(field, why); grew = true; }
    }
    return grew;
  }
  private ofParam<T>(all: Map<Frame, Map<number, T>>, frame: Frame, i: number, made: () => T): T {
    let ps = all.get(frame); if (!ps) all.set(frame, ps = new Map());
    let m = ps.get(i); if (!m) ps.set(i, m = made());
    return m;
  }
  /** G7: each application of a component that drops a prop's answer is given no rejecting action there — through a wrapper
   *  that passes its own prop on, to a fixed point, and through an imported component's `drops(…)` (MO-3). */
  private hostDrops: { e: Expr; env: Env; line: number }[] = [];
  /** G7: a statement that calls and a write that applies (`write`, its target) what it is given, checked once every source's
   *  writes are known (`reachStep` follows them) */
  private callDrops: { e: Expr; env: Env; line: number; write?: string }[] = [];
  /** G7: an argument, array item … whose call answers a promise nothing handles; a local bound to one and dropped */
  private argDrops: { e: Expr; env: Env; line: number }[] = [];
  private letDrops: { e: Expr; env: Env; line: number; name: string; why: string }[] = [];
  /** G7: an element's handlers, judged once every name's value is known (2026-12-16) */
  private viewDrops: { line: number; e?: Expr; env: Env; found: () => { name?: string; got: Reached[] }; msg: (name: string) => string }[] = [];
  private resolveDrops() {
    // what each call that nothing handles leads to; judged below, once every parameter's uses are known
    const errs: [number, string, Expr[], boolean][] = [];
    // where what they lead to stands, on the way: told of there, not again where it is bound (`alias = save`)
    const by = new Set<Expr>();
    const note = (line: number, found: () => { name?: string; got: Reached[] }, msg: (name: string) => string, sure: () => boolean) => {
      this.line = line;
      const { name, got } = found();
      this.addDrops(got, LOST);
      const crossed = this.crossed;
      if (name) errs.push([line, msg(name), crossed, sure()]);
    };
    // whether the summary of what is dropped says it too: an item picked from a list may be another (`[save, quiet].at(-1)`)
    const told = (e: Expr, env: Env, call: boolean) => () => { const v = this.value(e, this.ownEnv(e, env)); return call ? valueRejects(v, []) || V.callRejects(v, []) : !!v.rejected; };
    for (const { line, found, msg, e, env } of this.viewDrops) note(line, found, msg, e ? told(e, env, true) : () => true);
    for (const { e, env, line } of this.hostDrops) note(line, () => this.droppedAction(e, env, true), name => `action ${name} can reject, but the host callback returns void and discards its promise — pass an action that catches the failure`, told(e, env, true));
    for (const { e, env, line } of this.argDrops) note(line, () => this.droppedAction(e, env, true), name => this.unreadAsks.has(e) ? `${name}(…) answers a promise that rejects (\`rejects(…)\`), and ${this.unreadAsks.get(e)}(…) is seen to wait for it only where every item of the list is a call: choose what the call is given (\`ask(on ? a : b)\`), or write each list in a branch of its own` : `${name}(…) answers a promise that rejects (\`rejects(…)\`), and nothing handles it where it is passed: \`await\` it in an action, in \`try { … } catch (e) { … }\` or one that declares \`rejects(…)\` too`, told(e, env, true));
    // a prop's answer bound and dropped: `drops`
    for (const { e, env, line, name: n, why } of this.letDrops) note(line, () => this.droppedAction(e, env, false), a => `${a}(…) answers a promise that rejects (\`rejects(…)\`), and \`${n}\` ${why}: nothing handles the failure — \`await\` it in an action, in \`try { … } catch (e) { … }\` or one that declares \`rejects(…)\` too`, told(e, env, false));
    for (const { e, env, line, write } of this.callDrops) note(line, () => this.droppedAction(e, env, write !== undefined), name => write === undefined
      ? `${name}(…) answers a promise that rejects (\`rejects(…)\`), and this statement drops it: nothing handles the failure — \`await\` it in an action, in \`try { … } catch (e) { … }\` or one that declares \`rejects(…)\` too`
      : e.k === "fn"
      ? `${name}(…) answers a promise that rejects (\`rejects(…)\`), and the function written to ${write} is an updater that answers it: the write stores the promise, and nothing handles the failure — \`await\` it in an action and write what it answers`
      : `action ${name} can reject, and a function written to ${write} is an updater: the write calls it with the value before and drops its promise — write an action that catches the failure, or a value`, told(e, env, write !== undefined));
    this.resolveParams();
    for (const [line, msg, crossed, sure] of errs) {
      this.line = line;
      // the list that holds it is told of, below
      if (!sure && crossed.some(x => { const u = this.stands.at.get(x), at = u && this.standing(u, []); return at?.why === LISTED; })) continue;
      this.err("REJECTION_DROPPED", "R-f-6", msg);
      for (const e of crossed) by.add(e);
    }
    const fields = (c: Region): Set<string> => new Set([...(this.propDrops.get(c)?.keys() ?? []), ...(c.sig?.drops ?? [])]);
    // each argument given a prop the component drops, with the rest of the dropped path (`h.click` given `h={…}`: `click`);
    // for a spread `{...x}`, the whole path, its first step without the fields given after it — a later field overrides it
    type Hit = { field: string; e: Expr; env: Env; path: string[]; spread: boolean; j: number };
    const hits = (a: (typeof this.apps)[number]): Hit[] => {
      const ds = [...fields(a.comp)]; const out: Hit[] = [];
      a.passed.forEach((x, j) => {
        for (const d of ds) {
          const [seg, ...rest] = d.split("."), later = () => a.passed.slice(j + 1).filter(y => y.field !== "*").map(y => y.field);
          const shown = (ks: string[]) => ks.map(t => t.split("!")[0]).filter(k => k !== ALL).join(".");
          if (seg === ALL) out.push({ field: x.field, e: x.e, env: x.env, path: x.field !== "*" ? [ALL] : [segWithout("*", later())!, ALL], spread: x.field === "*", j });
          else if (x.field === "*") {
            const s2 = segWithout(seg, later());
            if (s2 !== undefined) out.push({ field: shown([seg, ...rest]), e: x.e, env: x.env, path: [s2, ...rest], spread: true, j });
          } else if (segMatches(seg, x.field)) out.push({ field: [x.field, shown(rest)].filter(k => k).join("."), e: x.e, env: x.env, path: rest, spread: false, j });
        }
      });
      return out;
    };
    const answer = (x: Hit) => this.searched(() => this.reachAt(x.e, x.env, x.path));
    for (let more = true; more;) {
      more = false;
      for (const a of this.apps) for (const x of hits(a)) {
        this.line = a.line;
        for (const d of answer(x).got) if (d.comp && this.addDrop(d.comp, d.field, a.line)) more = true;
      }
    }
    for (const a of this.apps) {
      const told = new Set<number>();   // one error for each argument
      for (const x of hits(a)) {
        if (told.has(x.j)) continue;
        this.line = a.line;
        const { name } = answer(x);
        if (!name) continue;
        told.add(x.j);
        for (const e of this.crossed) by.add(e);
        this.err("REJECTION_DROPPED", "R-f-6", `<${a.tag}> ${x.spread ? `{...…} gives ${x.field}` : x.field} is given action ${name}, which rejects (\`rejects(…)\`), and ${a.tag} calls that prop, or keeps it, where nothing awaits what it answers (a handler, a statement): nothing handles the failure — pass an action that catches it (\`action go() { try { await ${name}(…) } catch (e) { … } }\`)`);
      }
    }
    this.resolveUses(by);
  }
  // ---- spec/14-analysis.md §9.2: where a function that can reject, a change in place and an adapter may stand ----
  private stands!: Uses;
  /** R-f-6a: the parameters a function may not be given a function that rejects for, and why. */
  private unhandled = new Map<Frame, Map<number, Map<string, string>>>();
  /** `value`, once the module is bound: the questions of one pass share what they infer. A summary a recursion cut short is
   *  its asker's alone, so it ends the sharing. The crate's `settled`. */
  private settled(e: Expr, env: Env): V.Value {
    const v = this.value(e, env, this.settling);
    if (this.settling.cycles) this.settling = new Inference();
    return v;
  }
  private settling = new Inference();
  private frameAt(f: Expr, env: Env): Frame | undefined {
    if (f.k === "fn") return f;
    const s = f.k === "id" ? env.lookup(f.name) : undefined;
    const e = s?.val?.e ?? s?.expr;
    return s?.fnDecl ?? s?.actDecl ?? (e?.k === "fn" ? e : undefined);
  }
  /** R-f-6a: why what a function given there answers may be left unhandled; undefined when the position is known to handle
   *  it: a parameter every use of which awaits or answers its call, or a JS parameter declared as a function that answers.
   *  The crate's `handoff`. */
  private handoff(call: Extract<Expr, { k: "call" }>, i: number, path: string[]): string | undefined {
    const env = this.nodes.get(call)?.env; if (!env) return undefined;
    if (call.args.slice(0, i + 1).some(a => a.k === "spread")) return `a spread before it leaves open which parameter of ${show(call.f)}(…) takes it`;
    const why = this.taken(call.f, env, i, path), by = this.unreadAsks.get(call);
    return why !== undefined && by !== undefined ? `${by}(…) is seen to wait for the promises of this list only where the callback is one call, \`x => ask(x)\`` : why;
  }
  /** Whether `f` is a function of an `.rx` module's, whose parameters are judged where it is written. */
  private native(f: Expr, env: Env): Sym | undefined {
    const s = f.k === "id" ? env.lookup(f.name) : undefined;
    return s && s.kind !== "import" && (s.kind === "server" || s.fromModule !== undefined || s.kind === "action" || (s.kind === "fn" && s.foreign === undefined)) ? s : undefined;
  }
  /** A function's parameter, with the path into it: a rest one gathers the arguments from its place on. */
  private parameter(frame: Frame, i: number, path: string[]): [number, string[]] {
    const r = this.stands.rests.get(frame);
    return r !== undefined && i >= r ? [r, [String(i - r), ...path]] : [i, path];
  }
  /** `handoff`, of the function itself. */
  private taken(f: Expr, env: Env, i: number, path: string[]): string | undefined {
    const name = show(f), frame = this.frameAt(f, env);
    if (frame) {
      if (path.includes("()")) return `${name}(…) is given what answers it, where nothing says what becomes of it`;
      const [j, at] = this.parameter(frame, i, path);
      for (const [d, why] of this.unhandled.get(frame)?.get(j) ?? []) if (segMeets(steps(d), at)) return `${name}(…) ${why}`;
      return undefined;
    }
    const s = this.native(f, env);
    if (s) return s.sigAccepts?.some(([j, p]) => j === i && p.length === path.length && p.every((k, n) => k === "*" || k === path[n])) ? undefined : `${name}(…) is not known to await it (its signature has no \`accepts\` there)`;
    const r = this.settled(f, env).result;
    const cut = path.indexOf("()"), at = cut < 0 ? path : path.slice(0, cut);
    const covers = (p: string[], q: string[]) => p.length <= q.length && p.every((k, n) => k === "*" || k === q[n]);
    const here = ([j, p]: [number, string[]]) => j === i && p.length === at.length && covers(p, at);
    if (r?.loose?.some(([j, p]) => j === i && covers(p, path))) return `${name}(…) declares that parameter with a type that does not say what becomes of a function's answer (\`any\`, \`unknown\`, \`Function\`, a bare type parameter)`;
    if (cut < 0 && r?.voids?.some(here) && !r.answered?.some(here)) return `${name}(…) declares that it ignores what the function answers`;
    const known = r?.answered?.some(here) || r?.handlers?.some(here) || r?.voids?.some(here)
      || r?.runs?.some(([t, , mode]) => t.args?.some(([d, j, p]) => { const q = p.filter(k => !k.startsWith("\0repeat:")); return d === 0 && j === i && covers(q, at) && (q.length === at.length || mode === "opaque"); }));
    return known ? undefined : f.k === "member" && listMethod(f.p) && !r ? `a list's ${f.p}(…) does not wait for what its callback answers` : `${name}(…) declares no function there`;
  }
  /** The paths of `f`'s parameter i under which a function is called and what it answers is handled. */
  private handles(f: Expr, env: Env, i: number): string[][] {
    const s = this.native(f, env);
    if (s) return (s.sigAccepts ?? []).filter(([j]) => j === i).map(([, p]) => p);
    const r = this.settled(f, env).result;
    if (!r) return [];
    const out = [...r.answered ?? [], ...r.handlers ?? []].filter(([j]) => j === i).map(([, p]) => p);
    for (const [t] of r.runs ?? []) for (const [d, j, p] of t.args ?? []) if (d === 0 && j === i) out.push(p.filter(k => !k.startsWith("\0repeat:")));
    const seen = new Set<string>();
    return out.filter(p => { const k = JSON.stringify(p); return !seen.has(k) && !!seen.add(k) && !p.includes("()") && this.taken(f, env, i, p) === undefined; });
  }
  /** R-f-6a: the paths under what stands at `path` of `f`'s argument i that `f` may call, or keep, and leave unhandled. */
  private loses(f: Expr, env: Env, i: number, path: string[]): Lost[] {
    const name = show(f);
    if (path.includes("()")) { const why = this.taken(f, env, i, path); return why === undefined ? [] : [{ path: [ALL], why }]; }
    const frame = this.frameAt(f, env);
    if (frame) {
      const [j, at] = this.parameter(frame, i, path);
      return [...this.unhandled.get(frame)?.get(j) ?? []].flatMap(([d, why]) => { const p = segUnder(steps(d), at); return p ? [{ path: p, why: `hands it to ${name}(…), which ${why}` }] : []; });
    }
    if (f.k === "id" && !env.lookup(f.name) && BUILTINS.has(f.name) && !["map", "filter", "every"].includes(f.name)) return [];
    const handled = this.handles(f, env, i).flatMap(p => { const q = segUnder(p, path); return q ? [q] : []; });
    return segRest(handled).map(p => ({ path: p, why: `hands it to ${name}(…), which is not known to await it` }));
  }
  /** R-f-6a: the paths of a prop's or a parameter's value that a use of it may leave unhandled. What is bound to a name, or
   *  answered by a function with one, is judged where the name stands. The crate's `lost`. */
  private lost(e: Expr, u: Use): Lost[] {
    const all = (why: string): Lost[] => [{ path: [ALL], why }];
    switch (u.k) {
      case "given": {
        const env = this.nodes.get(u.call)?.env; if (!env) return [];
        return u.call.args.slice(0, u.i + 1).some(a => a.k === "spread") ? all("hands it on after a spread") : this.loses(u.call.f, env, u.i, u.path);
      }
      case "object": return u.p === "call" || u.p === "apply" || u.p === "bind" ? [{ path: [], why: `calls it through \`.${u.p}\`` }] : [];
      case "callee": {
        if (e.k !== "fn" && !this.stands.framed.has(u.call)) return [];
        const at = this.stands.at.get(u.call)!;
        // a local's: judged by the local's own uses (`letDrops`)
        return at.k === "await" || at.k === "answer" || (at.k === "value" && at.bound && at.at.startsWith("the local")) ? [] : [{ path: [], why: LOST }];
      }
      case "spread": {
        if (!u.in) return all("hands on what it holds");
        return this.lost(e, u.in).flatMap(x => {
          if (!x.path.length) return [];
          const [seg, ...rest] = x.path, s = segWithout(seg === ALL ? "*" : seg, u.but ?? []);
          return s === undefined ? [] : [{ ...x, path: [s, ...(seg === ALL ? x.path : rest)] }];
        });
      }
      case "items": return this.lost(e, u.in).flatMap(x => x.path.length ? [x.path[0] === ALL ? x : { ...x, path: ["*", ...x.path.slice(1)] }] : []);
      case "field": return this.lost(e, u.in).flatMap(x => { const p = x.path.length ? segUnder(x.path, [u.key]) : undefined; return p ? [{ ...x, path: p }] : []; });
      case "answer": {
        if (u.into) return this.lost(e, u.into);
        if (u.frame.k === "effect") return [{ path: [], why: "answers it from an effect, which calls it when it ends" }];
        if (u.frame.k !== "fn") return u.frame.k === "serverfn" ? this.answeredBy(u.frame) : all("answers it from an action");
        return "tail" in u.frame ? [] : this.answeredBy(u.frame);
      }
      case "write": return all("keeps it");
      case "value": return u.bound || u.at === "the view" ? [] : all("keeps it");
      default: return [];
    }
  }
  private answeredBy(f: Frame): Lost[] {
    const at = this.stands.at.get(f as Expr);
    return at?.k === "callee" || (at?.k === "value" && at.bound) ? [] : [{ path: [ALL], why: "answers it from another function", but: f }];
  }
  /** R-f-6a: every use of a prop and of a parameter, to a fixed point: which functions given there are called, or kept, where
   *  nothing handles what they answer (`propDrops`, `unhandled`), then which are called and handled (`accepts`). */
  private resolveParams() {
    const sites: { e: Expr; u: Use; env: Env; line: number }[] = [], lists: { e: Expr; t: Turns; env: Env; line: number }[] = [];
    for (const [e, u] of this.stands.at) {
      if (!["id", "member", "index", "call", "fn", "omit"].includes(e.k) || ["attr", "test", "await", "statement"].includes(u.k)) continue;
      const n = this.nodes.get(e); if (!n) continue;
      this.line = n.line;
      // only what a prop or a parameter gives
      if (this.searched(() => this.reachAt(e, n.env, [ALL])).got.length) sites.push({ e, u, env: n.env, line: n.line });
    }
    // a list's items, given to a function in turn
    for (const e of this.stands.at.keys()) {
      const n = e.k === "call" ? this.nodes.get(e) : undefined; if (!n || e.k !== "call") continue;
      const t = e.f.k === "id" && n.env.lookup(e.f.name) ? undefined : turns(e.f, e.args);
      if (t) lists.push({ e, t, env: n.env, line: n.line });
    }
    for (let grew = true; grew;) {
      grew = false;
      for (const { e, u, env, line } of sites) {
        this.line = line;
        for (const { path, why, but } of this.lost(e, u)) if (this.addDrops(this.searched(() => this.reachAt(e, env, path)).got.filter(g => !g.frame || g.frame !== but), why)) grew = true;
      }
      this.turned = [];
      for (const { e, t, env, line } of lists) {
        this.line = line;
        const lost = t.items.flatMap(i => this.loses(t.f, env, i, []).map(x => ({ ...x, path: ["*", ...x.path] })));
        if (t.whole !== undefined && this.frameAt(t.f, env)) lost.push(...this.loses(t.f, env, t.whole, []));
        for (const { path, why } of lost) {
          const { name, got } = this.searched(() => this.reachAt(t.list, this.ownEnv(t.list, env), path));
          if (name) this.turned.push({ e, line, name, crossed: this.crossed });
          if (this.addDrops(got, why)) grew = true;
        }
      }
    }
    // the parameters that are called, here or where they are handed on: the only ones a signature says `accepts` of
    for (let grew = true; grew;) {
      grew = false;
      for (const { e, u, env, line } of sites) {
        this.line = line;
        let called: string[][] = [];
        if (u.k === "callee") called = [[]];
        else if (u.k === "given") {
          const at = this.nodes.get(u.call)?.env; if (!at) continue;
          const frame = this.frameAt(u.call.f, at), [j, under] = frame ? this.parameter(frame, u.i, u.path) : [u.i, u.path];
          const of = frame ? [...this.calledParams.get(frame)?.get(j) ?? []].map(steps) : this.handles(u.call.f, at, u.i);
          called = of.flatMap(p => { const q = segUnder(p, under); return q ? [q] : []; });
        }
        for (const path of called) for (const g of this.searched(() => this.reachAt(e, env, path)).got) if (g.frame) {
          const m = this.ofParam(this.calledParams, g.frame, g.i, () => new Set<string>());
          if (!m.has(g.field)) { m.add(g.field); grew = true; }
        }
      }
    }
  }
  private calledParams = new Map<Frame, Map<number, Set<string>>>();
  /** R-f-6a: a list's method whose callback loses what an item can reject with: the call, the function, and the way to it. */
  private turned: { e: Expr; line: number; name: string; crossed: Expr[] }[] = [];
  /** R-f-6a: the parameters an exported fn or action calls, or hands on to what does, and handles what they answer: each with
   *  the path to the function in it; and those of them whose answer is its own: the caller handles it, as any promise it is given. */
  private exportedAccepts(d: Extract<Decl, { k: "fn" | "action" }>): { accepts?: [number, string[]][]; answers?: [number, string[]][] } {
    const sorted = (xs: [number, string[]][]) => xs.sort(([i, a], [j, b]) => i - j || order(a, b));
    const accepts: [number, string[]][] = [];
    for (const [i, paths] of this.calledParams.get(d) ?? []) if (this.stands.rests.get(d) !== i) for (const p of paths) {
      const at = steps(p);
      // a step neither can read may be the other's
      if (![...this.unhandled.get(d)?.get(i)?.keys() ?? []].some(k => segMeets(steps(k), at) || segMeets(at, steps(k)))) accepts.push([i, at]);
    }
    if (!accepts.length) return {};
    const known = new Set(accepts.map(x => JSON.stringify(x))), answers: [number, string[]][] = [];
    for (const [x, lets] of d.k === "fn" ? [[d.tail, []]] as [Expr, [string, Expr][]][] : returnedScoped(d.body, [], [])) for (const g of this.searched(() => this.rejectingAction(x, this.ownEnv(x, this.rootEnv!), false, new Set(), [...lets])).got) {
      const at: [number, string[]] = [g.i, steps(g.field)];
      if (g.frame === d && known.delete(JSON.stringify(at))) answers.push(at);
    }
    return { accepts: sorted(accepts), ...(answers.length && { answers: sorted(answers) }) };
  }
  /** R-io-5a: whether `o.p` (call, apply, bind) is Function.prototype's, not a field `o` has under that name. */
  private adapterOf(o: Expr, p: string, env: Env, depth = 0): boolean {
    if (o.k === "fn") return true;
    const v = this.settled(o, env);
    if (V.members(v).some(([k]) => k === p)) return false;
    if (v.effect || v.result || v.adapters || v.mutates || v.rejecting) return true;
    const m = method(o); if (m) return listMethod(m.p);
    const s = o.k === "id" ? env.lookup(o.name) : undefined;
    if (!s) return false;
    if (s.kind === "fn" || s.kind === "action" || s.kind === "server" || s.declaredFn) return true;
    const to = s.val ?? (s.expr && s.env ? { e: s.expr, env: s.env } : undefined);
    return !!to && depth < 16 && this.adapterOf(to.e, p, to.env, depth + 1);
  }
  /** @param by where a call that nothing handles has been told of already */
  private resolveUses(by: Set<Expr>) {
    this.freshLists();
    this.listHolds();
    const told = (codes: string[]) => this.diags.some(d => d.line === this.line && codes.includes(d.code));
    const adapters = new Set<Expr>(), rejections = new Map<Sym, string[][]>();
    for (const [e, use] of this.stands.at) {
      const node = this.nodes.get(e); if (!node) continue;
      const { env, line } = node; this.line = line;
      // R-io-5a: `f.call(…)`, `f.apply(…)`, `f.bind(…)`
      const by = method(e);
      if (by && (by.p === "call" || by.p === "apply" || by.p === "bind")) {
        const inner = method(by.o);
        if (adapters.has(by.o) || this.adapterOf(by.o, by.p, env)) {
          adapters.add(e); if (inner) adapters.add(by.o);
          if (![...adapters].some(x => x !== e && method(x)?.o === e)) this.errAt(e, "FUNCTION_ADAPTER", "R-io-5a", `\`${show(e)}\` calls a function with another receiver or with arguments gathered elsewhere: what it changes and what becomes of its answer are not followed through \`${by.p}\` — ${by.p === "bind" ? "write a closure where it is handed on, `x => f(a, x)`" : by.p === "apply" ? "call it, `f(...args)`" : "call it, `f(x)`"}${inner && listMethod(inner.p) ? `, and a list's method on the list itself, \`[...xs].${inner.p}(…)\`` : ""}`);
        }
      }
      // W-1b: a change in place of what may not be this function's own list
      if (e.k === "call") {
        const m = method(e.f);
        if (m && CHANGES.has(m.p) && !this.stands.other.has(e) && !told(["MUTATION_IN_PLACE"])) this.ownList(e, e.f as Extract<Expr, { k: "member" | "index" }>, m.p, env);
        // the same, its name read from a local or an equation
        else if (!m && e.f.k === "index") {
          const p = this.keyOf(e.f.i, env, []);
          if (p !== undefined && CHANGES.has(p) && !told(["MUTATION_IN_PLACE"]) && !V.members(this.settled(e.f.o, env)).some(([k]) => k === p) && !this.recordReceiver(e.f.o, env, [])) {
            const o = show(e.f.o), i = show(e.f.i);
            this.errAt(e, "LIST_NOT_OWN", "W-1b", `${o}[${i}](…) calls \`${p}\`, which changes a list in place, under a name read from \`${i}\`: whether the list is this function's own is read from the method's name — write \`${o}.${p}(…)\``);
          }
        }
      }
    }
    // R-f-6a: a function that can reject, where it is not called: given to a call first, which tells of the name it is bound to
    const fix = "call it where its promise is awaited, or pass a function that catches the failure (`action go() { try { await … } catch (e) { … } }`)";
    for (const handed of [true, false]) for (const [e, use] of this.stands.at) {
      const node = this.nodes.get(e); if (!node) continue;
      const { env, line } = node; this.line = line;
      if (!["id", "member", "index", "call", "fn"].includes(e.k) || !["given", "value", "answer", "field", "spread", "items"].includes(use.k)) continue;
      // the same for every mention of a name
      const named = e.k === "id" ? env.lookup(e.name) : undefined;
      const paths = (named && rejections.get(named)) ?? [[], ...heldRejections(this.settled(e, env))];
      if (named) rejections.set(named, paths);
      for (const path of paths) {
        // (2026-12-21) R-io-5b: `await Promise.all(xs.map(ask))`: each promise is waited for, and that `await` is what fails
        if (!path.length && use.k === "given" && use.i === 0 && !use.path.length && this.waitedFor.has(use.call)) continue;
        const stand = this.standing(use, path); if (!stand || !!stand.given !== handed) continue;
        if (!handed && by.has(e)) break;
        const name = path.length ? `${show(e)}.${path.join(".")}` : this.droppedAction(e, env, true).name;
        if (!name) continue;
        if (told(["REJECTION_DROPPED", "ASYNC_CALLBACK", "REJECTING_FUNCTION_VALUE"])) break;
        if (handed && !path.length) for (const x of this.crossed) by.add(x);
        if (handed) this.errAt(e, "REJECTION_DROPPED", "R-f-6a", `${name} can reject (\`rejects(…)\`), and ${stand.why}: nothing is known to handle the failure — ${fix}`);
        else by.add(e), this.errAt(e, "REJECTING_FUNCTION_VALUE", "R-f-6a", `${name} can reject (\`rejects(…)\`), and ${stand.why}: a function that can reject is called, handed straight to what awaits it, or named by a field of a record — ${fix}`);
        break;
      }
    }
    // and one a list's method gives its callback, where nothing on the way to it has been told of
    for (const { e, line, name, crossed } of this.turned) {
      this.line = line;
      if (e.k !== "call" || this.waitedFor.has(e) || crossed.some(x => by.has(x)) || told(["REJECTION_DROPPED", "ASYNC_CALLBACK", "REJECTING_FUNCTION_VALUE"])) continue;
      this.errAt(e, "REJECTION_DROPPED", "R-f-6a", `${name} can reject (\`rejects(…)\`), and ${show(e.f)}(…) gives it to a callback that does not handle it: nothing is known to handle the failure — ${fix}`);
    }
  }
  /** R-f-6a: why a function that can reject may not stand there, under `path` of what does. The crate's `standing`. */
  private standing(use: Use, path: string[]): { given?: true; why: string } | undefined {
    switch (use.k) {
      case "given": { const why = this.handoff(use.call, use.i, [...use.path, ...path]); return why === undefined ? undefined : { given: true, why }; }
      case "answer": return use.into ? this.standing(use.into, path) : path.length ? undefined : { why: "here a function answers it" };
      case "field": return use.key === "*" && !path.length ? { why: LISTED } : this.standing(use.in, [use.key, ...path]);
      case "items": return { why: LISTED };
      case "spread": return use.but?.includes(path[0]) ? undefined : use.in ? this.standing(use.in, path) : { why: LISTED };
      case "value": return use.bound && path.length ? undefined : { why: `here ${use.at} holds it` };
      default: return undefined;
    }
  }
  /** A record's field as it is written, unless a spread after it may give another. */
  private fieldOf(o: Extract<Expr, { k: "rec" }>, p: string): Expr | undefined {
    for (const f of [...o.fields].reverse()) { if ("spread" in f || f.computed) return undefined; if (f.key === p) return f.v; }
    return undefined;
  }
  /** A call may still hold its argument, let go of it, or depend on
   *  the parameter a local callee takes it at (its list of uses). */
  private listTarget(call: Expr, i: number): boolean | Lent[] {
    const env = this.nodes.get(call)?.env; if (!env || call.k !== "call") return true;
    const f = call.f;
    if (call.args.slice(0, i + 1).some(a => a.k === "spread")) return true;
    const awaited = this.awaitedCalls.has(call);
    if (f.k === "id") {
      const s = env.lookup(f.name); if (!s) return !BUILTINS.has(f.name);
      if (s.kind === "server" || s.undeclared === "./prelude") return false;
      if (s.instantiating || s.awaits && !awaited) return true;
      if (s.lists?.includes(i)) return false;
    }
    const frame = this.frameAt(f, env); if (!frame) return true;
    if (frame.k === "fn" && "body" in frame && !awaited && this.settled(f, env).awaits) return true;
    const rest = this.stands.rests.get(frame); if (rest !== undefined && i >= rest) return true;
    return this.stands.holds.get(frame)?.get(i) ?? false;
  }
  private heldLists = new Set<Lent[]>();
  /** One fixed point for local calls and exported proofs, including cycles. */
  private listHolds() {
    const callers = new Map<Lent[], Lent[][]>(), work: Lent[][] = [];
    for (const ps of this.stands.holds.values()) for (const uses of ps.values()) {
      for (const x of uses) {
        const to = x.to ? this.listTarget(...x.to) : true;
        if (to === true) { work.push(uses); break; }
        if (to === false) continue;
        const at = callers.get(to) ?? [];
        at.push(uses); callers.set(to, at);
      }
    }
    while (work.length) {
      const p = work.pop()!; if (this.heldLists.has(p)) continue;
      this.heldLists.add(p);
      for (const a of callers.get(p) ?? []) work.push(a);
    }
  }
  private keepsList(call: Expr, i: number): boolean {
    const x = this.listTarget(call, i);
    return typeof x === "boolean" ? x : this.heldLists.has(x);
  }
  private exportedLists(s: Sym) {
    if (s.instantiating || this.tooDeep) return {};
    const lists = [...(s.lists ?? [])], d = s.fnDecl ?? s.actDecl;
    if (d) {
      const rest = this.stands.rests.get(d) ?? d.params.length;
      for (const [i, uses] of this.stands.holds.get(d) ?? []) if (i < rest && !this.heldLists.has(uses)) lists.push(i);
    }
    return lists.length ? { lists } : {};
  }
  /** `declTy`, through a call of an imported function too. */
  private toldTy(e: Expr, env: Env, depth = 0): string | undefined {
    if (depth > 32) return undefined;
    const t = this.declTy(e, env); if (t !== undefined) return t;
    const step = (t: string | undefined, s: Parameters<typeof tyStep>[1]) => t === undefined ? undefined : tyStep(t, s);
    switch (e.k) {
      case "id": { const s = env.lookup(e.name); return s?.val && (s.kind === "eq" || s.kind === "value") ? this.toldTy(s.val.e, s.val.env, depth + 1) : undefined; }
      case "member": return step(this.toldTy(e.o, env, depth + 1), { field: e.p });
      case "index": return step(this.toldTy(e.o, env, depth + 1), "elem");
      case "call": return e.f.k === "id" ? env.lookup(e.f.name)?.answerTy : step(this.toldTy(e.f, env, depth + 1), "call");
      default: return undefined;
    }
  }
  /** Every way a fn answers makes a new list. A named call depends on
   *  the proof of that fn, from here or its imported rows. */
  private freshLists() {
    const pending = new Map<Sym, Expr[]>();
    for (const s of this.valueFns) {
      const needs: Expr[] = [];
      if (s.fnTail && !s.instantiating && fresh(s.fnTail, needs)) pending.set(s, needs);
    }
    for (;;) {
      const left = pending.size;
      for (const [s, needs] of pending) if (needs.every(m => this.listCall(m, s.fnEnv!))) {
        s.lists = ["return"];
        pending.delete(s);
      }
      if (left === pending.size) break;
    }
  }
  /** A list's own method, or a named fn that makes the list it answers. */
  private listCall(f: Expr, env: Env, sure = true): boolean {
    const at = this.nodes.get(f)?.env ?? env;
    if (f.k === "id") {
      const s = at.lookup(f.name);
      return s ? !!s.lists?.includes("return") : ["map", "filter"].includes(f.name);
    }
    const m = method(f); if (!m || this.toldTy(f, at) !== undefined) return false;
    if (sure) {
      if (this.recordReceiver(m.o, at, [])) return false;
      const t = this.stands.opened(this.stands.typed.get(m.o) ?? this.toldTy(m.o, at));
      if (t !== undefined && tyMembers(t, true).some(u => u === "any" || u === "unknown" || tyStep(u, { field: m.p }) !== undefined || this.stands.foreign.has(u) && !this.dataType(u))) return false;
    }
    return !V.members(this.settled(m.o, at)).some(([k, v]) => k === m.p && (v.effect || v.result));
  }
  /** W-1b: `xs.push(x)` changes a list this function made and alone holds, a library's draft, or is a method a declaration
   *  names. The crate's `own_list`. */
  private ownList(e: Extract<Expr, { k: "call" }>, f: Extract<Expr, { k: "member" | "index" }>, p: string, env: Env) {
    const needs = this.stands.own.get(e), bad = needs?.find(m => !this.listCall(m, env));
    const lent = needs && !bad ? this.stands.lent.get(e)?.find(x => !x.to || this.keepsList(x.to[0], x.to[1]))?.why : undefined;
    if ((needs && !bad && lent === undefined) || this.draftChain(f.o, env) || !this.listCall(f, env, false)) return;
    const t = this.declTy(f, env); if (t !== undefined) return;   // a declared type names the method as its own
    if (this.recordReceiver(f.o, env, [])) return;
    const why = this.stands.shared.get(e) ?? lent ?? (bad && (bad.k === "id" ? `\`${show(bad)}(…)\` is not known to make a new list on every call` : `\`${show(bad)}\` may be no list's own method: what it is read from is declared as something else, which may answer a list it keeps, or run its callback later`)) ?? `\`${show(f.o)}\` is not a list this function made`;
    const o = show(f.o), copy = { sort: `\`[...${o}].sort(…)\` answers a sorted copy`, reverse: `\`[...${o}].reverse()\` answers a reversed copy`, splice: `\`${o}.toSpliced(…)\` answers a changed copy`, shift: `\`${o}.slice(1)\` answers the rest`, pop: `\`${o}.slice(0, -1)\` answers the rest` }[p] ?? `make the new list, \`[...${o}, x]\``;
    this.errAt(e, "LIST_NOT_OWN", "W-1b", `${f.k === "index" ? `${o}.${p}` : show(f)}(…) changes a list in place, and ${why}: whoever else holds it sees the change, and no reader of a source is told — ${copy}, or copy it first (\`let own = [...${o}]\`); a JavaScript module that owns the list declares the method that changes it, and a value that is no list is given its type (\`let a: Animation = …\`)`);
  }
  /** G7: the `return`s of a body whose promise is a rejecting action's — a body's own `let`s resolved too. */
  private rejectingReturns(ss: Stmt[], env: Env): Expr[] {
    // a returned local (`let p = save(); return p`) stands for what it was bound to, so its classes are the action's
    const bound = (x: Expr, rest: [string, Expr][]): Expr => {
      if (x.k !== "id") return x;
      const i = rest.findLastIndex(([m]) => m === x.name);
      return i < 0 ? x : bound(rest[i][1], rest.slice(0, i));
    };
    return returnedScoped(ss, [], []).filter(([x, lets]) => this.searched(() => this.rejectingAction(x, env, false, new Set(), [...lets])).name).map(([x, lets]) => bound(x, lets));
  }
  private catches(classes: string[] | undefined, env: Env): Catch {
    return catchOf(classes?.map(n => classKey(env, n)));
  }
  private classOf(e: Expr, env: Env, bound: Map<string, Set<string>>): string {
    if (e.k === "call" && e.f.k === "id") { const s = env.lookup(e.f.name); if (s?.kind === "errclass" || s?.kind === "import") return s.errorKey ?? e.f.name; }
    if (e.k === "id" && bound.has(e.name)) { const b = bound.get(e.name)!; return b.size === 1 ? [...b][0] : b.size ? `${[...b].join("|")}` : "Error"; }
    return "Error";
  }
  /** R-f-6: the failures an action body lets out. */
  private stmtsFails(ss: Stmt[], env0: Env, bound: Map<string, Set<string>>, at: When = "acting"): Fails {
    const out = noFails(); const env = new Env(env0, env0.region);
    const ex = (x: Expr) => addF(out, this.failsOf(x, env, at, bound));
    for (const s of ss) {
      // R-f-6: the click runs up to the first `await`, with what that one is given (its `catch` runs later)
      const waits = at === "clicked" && !!firstAwait([s]);
      if (waits && !(stmtAwait(s) && "e" in s && s.e?.k === "await")) at = "acting";
      switch (s.k) {
        // 07 §5a: what the local is given later fails where it is given, inside the `try` that stands there
        case "let": ex(first(s.e)); env.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: 0, val: { e: s.e, env } }); break;
        case "expr": ex(s.e); break;
        case "return": if (s.e) ex(s.e); break;
        case "write": case "optimistic": s.target.path.forEach(p => typeof p !== "string" && ex(p)); ex(s.e); break;
        case "throw": ex(s.e); for (const c of this.classOf(s.e, env, bound).split("|")) out.cls.add(c); break;
        case "sif": ex(s.c); addF(out, this.stmtsFails(s.t, env, bound, at)); addF(out, this.stmtsFails(s.f, env, bound, at)); break;
        case "for": { ex(s.e); const lenv = new Env(env, env.region); lenv.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: 0 }); addF(out, this.stmtsFails(s.body, lenv, bound, at)); break; }
        case "try": {
          const b = this.stmtsFails(s.body, env, bound, at);
          if (s.handler) {
            const c = this.catches(s.catchClasses, env);
            for (const x of b.cls) if (!caught(c, x)) out.cls.add(x);
            for (const pr of b.props) out.props.push({ ...pr, pre: [...pr.pre, c] });
            const b2 = new Map(bound); if (s.catchName) b2.set(s.catchName, new Set([...b.cls].filter(x => caught(c, x))));
            const h = new Env(env, env.region); if (s.catchName) h.vars.set(s.catchName, { kind: "value", name: s.catchName, region: env.region, line: 0 });
            addF(out, this.stmtsFails(s.handler, h, b2, at));
          } else addF(out, b);
          if (s.fin) addF(out, this.stmtsFails(s.fin, env, bound, at));
          break;
        }
        case "action": case "refresh": case "affects": break;                               // a nested action is its own (R-f-6)
      }
      if (waits) at = "acting";
    }
    return out;
  }

  /** R-f-5/6 and RG-7b over the static application tree. Every reader's failures are discharged by a catch or a boundary
   *  above it, and every `use` finds a provision above it, through each place its component is applied (and, for an imported
   *  component, through its signature, MO-3); every action catches what its body can fail with. */
  private resolveTree() {
    type Item = { cls: string; line: number; what: string };
    type Req = { name: string; line: number; what: string };
    // (2026-12-18, follow-ups 3) what each reader, argument and action fails with and needs changes nothing an inference
    // reads: these share their inferences (the crate's \`resolve_tree\`)
    this.freezing(true);
    const readerF = this.readers.map(r => ({ ...r, f: this.failsOf(r.e, r.env, "shown", new Map()) }));
    const firstMemo = new Map<Sym, boolean>();
    const need = (e: Expr, env: Env) => this.rowsThunk(e, env)().has("client") ? HOLD
      : this.firstAbsent(e, env, undefined, firstMemo, new Set()) ? FIRST : undefined;
    for (const r of this.readers) {
      const name = need(r.e, r.env);
      if (name) this.uses.push({ region: r.region, name, line: r.line, display: show(r.e) });
    }
    const argR = this.apps.flatMap(a => a.args.flatMap(x => {
      const name = need(x.e, x.env);
      return name ? [{ app: a, field: x.field, name }] : [];
    }));
    const argF = this.apps.flatMap(a => a.args.map(x => ({ app: a, field: x.field, f: this.failsOf(x.e, x.env, "shown", new Map()) })));
    // G7: what an action declares it rejects with is its caller's to handle (R-f-6)
    const clicked = this.clickRegions();
    this.guessWithoutRefresh(clicked);
    const actF = this.actions.map(a => { this.clicks = clicked(a); const f = this.stmtsFails(a.body, a.env, new Map(), this.clicks.length ? "clicked" : "acting"); this.clicks = [];
      // G7: `return save()` hands save's promise to the action's own, past any `try` in the body
      for (const x of this.rejectingReturns(a.body, a.env)) for (const c of this.rejects(x, a.env, new Set())) f.cls.add(c);
      if (a.rejects) for (const c of [...f.cls]) if (caught(a.rejects, c)) f.cls.delete(c); return { ...a, f }; });
    // R-f-6 (2026-12-23): `await props.save(x)` in an action: at each application, what a call of the function given there rejects with
    const asked = actF.flatMap(a => a.f.props.filter(p => p.field.endsWith(P.CALLED)).map((p): [Region, string] => [p.comp, p.field]));
    for (const a of this.apps) for (const f of Object.keys(a.comp.sig?.props ?? {})) if (f.endsWith(P.CALLED)) asked.push([a.comp, f]);
    const met = new Set<string>();
    for (let i = 0; i < asked.length; i++) {
      const [comp, field] = asked[i], name = field.slice(0, -P.CALLED.length), id = `${comp.id} ${field}`; if (met.has(id)) continue; met.add(id);
      for (const app of this.apps) if (app.comp === comp) {
        const f = noFails(); let given = false;
        for (const x of [...app.passed].reverse()) {
          if (x.field !== name && x.field !== "*") continue;
          const v = this.value(x.e, x.env), rejects = x.field === name ? v.rejects : V.members(v).find(([k]) => k === name)?.[1].rejects, safe = this.safeCall(x.e, x.env, x.field === name ? [] : [name]);
          given = true;
          if (rejects?.length) for (const c of rejects) f.cls.add(c);
          else if (!safe || safe.some(p => p.length !== 2 || p[1] === "*")) f.cls.add("Error");
          else for (const [k, n] of safe) { const c = this.propsAt(k); f.props.push({ comp: c, field: n + P.CALLED, pre: [] }); asked.push([c, n + P.CALLED]); }
          if (x.field === name) break;
        }
        if (given) argF.push({ app, field, f });
      }
    }
    this.freezing(false);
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
    // R-f-6 (2026-12-22): whether what an argument can fail with is shown around its application, where a click reads it
    const argShown = (a: (typeof argF)[number]): boolean => {
      const roots: Root[] = [], x = a.app.args.find(x => x.field === a.field);
      return !!x && this.seedRoots(x.e, x.env, roots) && roots.length > 0 && roots.every(r => this.shown(a.app.site, r));
    };
    // PF: where a component's prop field goes once read — up to its root, or out of an action
    const occ: { excluded?: string[]; comp: Region; field: string; pre: Step[]; via: () => PFEntry[] }[] = [];
    for (const r of readerF) for (const pr of r.f.props) occ.push({ excluded: pr.excluded, comp: pr.comp, field: pr.field, pre: pre(pr.pre), via: () => routes(r.region).map(q => ({ chain: q, term: null })) });
    // MO-11p: an outlet places the children; an applied outlet component places them where it places its own children
    // (through its boundaries and provisions), or, where that is unknown (a JS component's), at its application
    for (const o of this.outlets) occ.push({ comp: o.comp, field: "children", pre: [], via: () => { const at = () => routes(o.region).map(q => ({ chain: q, term: null })); if (!o.applied) return at(); const v = PF(o.applied, "children").flatMap(p => p.term ? [p] : routes(o.region).map(q => ({ chain: [...p.chain, ...q], term: null }))); return v.length ? v : at(); } });
    for (const o of this.forwards) occ.push({ comp: o.comp, field: o.field, pre: [], via: () => routes(o.region).map(q => ({ chain: q, term: null })) });   // MO-11o: what the prop carries is rendered there
    // RG-4e: the props spread give on the components among them: each is applied where the component spread onto applies its own
    for (const a of argF) if (a.field === "*") for (const pr of a.f.props) if (pr.field === "*") for (const k of Object.keys(pr.comp.slots ?? {})) {
      const f = k.slice(1, -1); if (!k.startsWith("<") || pr.excluded?.includes(f)) continue;
      const js = !!a.app.comp.js && !!a.app.comp.sig?.props[f]?.component;
      if (js || this.takesComponent(a.app.comp, f)) occ.push({ comp: pr.comp, field: k, pre: [], via: () => PF(a.app.comp, js ? "children" : k).flatMap(p => p.term ? [p] : routes(a.app.site).map(q => ({ chain: [...p.chain, ...q], term: null }))) });
    }
    for (const a of argF) for (const pr of a.f.props) occ.push({ excluded: pr.excluded, comp: pr.comp, field: pr.field, pre: pre(pr.pre), via: () => PF(a.app.comp, a.field).flatMap(p => p.term ? p.term.clicked && argShown(a) ? [] : [p] : routes(a.app.site).map(q => ({ chain: [...p.chain, ...q], term: null }))) });
    for (const a of actF) for (const pr of a.f.props) occ.push({ excluded: pr.excluded, comp: pr.comp, field: pr.field, pre: pre(pr.pre), via: () => [{ chain: [], term: { line: a.line, name: a.name, ...(pr.clicked && { clicked: true as const }) } }] });
    const pfMemo = new Map<string, PFEntry[]>(); const pfBusy = new Set<string>();
    const PF = (G: Region, field: string): PFEntry[] => {
      if (G.sig) {                                                                           // MO-3: an imported component's summary
        const ss = field.endsWith(P.CALLED) ? [G.sig.props[field]] : field === "*" ? Object.entries(G.sig.props).filter(([k]) => !k.startsWith("<") && !k.endsWith(P.CALLED)).map(([, v]) => v) : [G.sig.props[field] ?? G.sig.props["*"]];   // a spread ("*") goes wherever any field goes
        const out: PFEntry[] = [];
        for (const s of ss) { if (!s) continue; out.push({ chain: [{ f: s.f, p: s.p }], term: null }); if (s.action) out.push({ chain: [{ f: s.action.f }], term: { line: -1, name: s.action.name, ...(s.action.clicked && { clicked: true as const }) } }); }
        return out;
      }
      const k = `${G.id}:${field}`; if (pfMemo.has(k)) return pfMemo.get(k)!; if (pfBusy.has(k)) return []; pfBusy.add(k);
      const out: PFEntry[] = [];
      for (const o of occ) if (o.comp === G && (o.field === field || !field.endsWith(P.CALLED) && !o.field.endsWith(P.CALLED) && !field.startsWith("<") && (field === "*" && !o.field.startsWith("<") || o.field === "*" && !o.excluded?.includes(field)))) for (const v of o.via()) out.push({ chain: [...o.pre, ...v.chain], term: v.term });
      const res = dedupe(out); pfBusy.delete(k); pfMemo.set(k, res); return res;
    };
    // what escapes each component's root (and the program's): failures and provisions
    const escMemo = new Map<Region | null, { fails: Item[]; reqs: Req[] }>(); const escBusy = new Set<Region | null>();
    const compOf = (r: Region) => r.component;
    const esc = (C: Region | null): { fails: Item[]; reqs: Req[] } => {
      if (C?.sig) return { fails: C.sig.own.map(o => ({ cls: o.cls, line: -1, what: o.at ? `${o.what} at ${o.at}` : o.what })), reqs: C.sig.requires.map(n => ({ name: n, line: -1, what: C.sig!.readers?.[n] ?? (n === FIRST ? "a reader waiting for its first value" : n === HOLD ? "a reader of a client question" : `use ${keyName(n)}`) })) };
      if (escMemo.has(C)) return escMemo.get(C)!; if (escBusy.has(C)) return { fails: [], reqs: [] }; escBusy.add(C);
      const fails: Item[] = []; const reqs: Req[] = []; const seen = new Set<string>();
      const pushF = (it: Item) => { const k = `F${it.cls}@${it.line}:${it.what}`; if (!seen.has(k)) { seen.add(k); fails.push(it); } };
      const pushR = (it: Req) => { const k = `R${it.name}@${it.line}:${it.what}`; if (!seen.has(k)) { seen.add(k); reqs.push(it); } };
      for (const r of readerF) if (compOf(r.region) === C) for (const cls of r.f.cls) if (routes(r.region).some(q => escF(q, cls))) pushF({ cls, line: r.line, what: show(r.e) });
      for (const u of this.uses) if (compOf(u.region) === C) if (routes(u.region).some(q => escP(q, u.name))) pushR({ name: u.name, line: u.line, what: u.name === HOLD || u.name === FIRST ? `a reader of ${u.display}` : `use ${u.display}` });
      for (const a of argR) if (compOf(a.app.site) === C) for (const p of PF(a.app.comp, a.field)) if (!p.term && routes(a.app.site).some(q => escP([...p.chain, ...q], HOLD))) { pushR({ name: a.name, line: a.app.line, what: `<${a.app.tag} ${a.field === "*" ? "{...…}" : `${a.field}={…}`}>, read in ${a.app.tag},` }); break; }   // SV-7b through a prop
      for (const a of this.apps) if (compOf(a.site) === C) {
        const e = esc(a.comp);
        // MO-8l: a component a generated draft's fn is given is under a root of its own only because the draft does not say
        // where it renders it: what escapes there is advice (below)
        const draft = C === null ? this.draftRoots.get(a.site) : undefined;
        for (const it of e.fails) if (routes(a.site).some(q => escF(q, it.cls))) { const x = { ...it, line: it.line < 0 ? a.line : it.line, what: `${it.what} (in <${a.tag}>)` }; if (draft !== undefined) draftEscapes.push({ fail: true, line: x.line, what: x.what, x: x.cls, g: draft }); else pushF(x); }
        for (const it of e.reqs) if (routes(a.site).some(q => escP(q, it.name))) { const x = { ...it, line: it.line < 0 ? a.line : it.line, what: `${it.what} (in <${a.tag}>)` }; if (draft !== undefined) draftEscapes.push({ fail: false, line: x.line, what: x.what, x: x.name, g: draft }); else pushR(x); }
      }
      for (const a of argF) if (compOf(a.app.site) === C) for (const cls of a.f.cls) {
        // (2026-12-21) every action that lets it out, in one message
        const actions: string[] = [];
        for (const p of PF(a.app.comp, a.field)) {
          if (p.term) { if (escF(p.chain, cls) && !(p.term.clicked && argShown(a)) && !actions.includes(p.term.name)) actions.push(p.term.name); continue; }
          if (routes(a.app.site).some(q => escF([...p.chain, ...q], cls))) { pushF({ cls, line: a.app.line, what: `<${a.app.tag} ${a.field === "*" ? "{...…}" : `${a.field}={…}`}>` }); break; }
        }
        if (actions.length) { this.line = a.app.line; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", (a.field.endsWith(P.CALLED) ? uncaughtCall : uncaughtProp)(actions, a.app.tag, a.field, cls, a.app.line)); }
      }
      const res = { fails, reqs }; escBusy.delete(C); escMemo.set(C, res); return res;
    };
    const draftEscapes: { fail: boolean; line: number; what: string; x: string; g: string }[] = [];
    const top = esc(null);
    for (const it of top.fails) { this.line = it.line; this.err("UNHANDLED_FAILURE", "R-f-5", `a reader of ${it.what} can fail with ${it.cls} and no catch or errored boundary above it discharges ${it.cls} — show it where it is read: \`errored fallback(e${it.cls === "Error" || it.cls.includes("#") ? "" : `: ${it.cls}`}) { … } { … }\` around the reader (or \`await … catch (e) => …\` at the await, to make the rejection an answer)`); }
    for (const it of top.reqs) { this.line = it.line; if (it.name === FIRST && !this.opts.spa) continue; if ((it.name === HOLD || it.name === FIRST) && this.opts.spa) { this.err("ASYNC_OUTSIDE_LOADING_BOUNDARY", "CN-3d", `${it.what} can have no value yet, and no \`loading\` region above it holds it on some path that renders it: in a client-only build the first load would show nothing until it answers — put it under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`). Later answers are transitions and need no region`); continue; } if (it.name === HOLD) { this.err("CLIENT_QUESTION_UNHELD", "SV-7b", `${it.what} awaits \`client\` JS, and no \`loading\` region above it holds it on any path that renders it: the server never asks a client question, so it could never finish this page — put the reader under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`)`); continue; } this.err("CONTEXT_NOT_FOUND", "RG-7b", `${it.what}: no provision of ${keyName(it.name)} (declared in ${it.name.split("#")[0].split("/").pop()}) above this region on any path that renders it`); }
    // MO-8l: what escapes the root of a component a generated draft's fn is given (MO-11s) — advice, since where the fn
    // renders it (`renders(…)`, `nests(… under …)`) is what the draft leaves undecided
    for (const { fail, line, what, x, g } of draftEscapes) {
      this.line = line;
      const q = "where does it render the components it is given? `renders(…)`, or `nests(<field> under <parent>)`";
      if (fail) this.draftAdvice(NO_SITE, "UNHANDLED_FAILURE", "R-f-5", `a reader of ${what} can fail with ${x} and no catch or errored boundary above it discharges ${x} — show it where it is read: \`errored fallback(e${x === "Error" || x.includes("#") ? "" : `: ${x}`}) { … } { … }\` around the reader (or \`await … catch (e) => …\` at the await, to make the rejection an answer)`, g, q);
      else if (x === FIRST && !this.opts.spa) continue;
      else if ((x === HOLD || x === FIRST) && this.opts.spa) this.draftAdvice(NO_SITE, "ASYNC_OUTSIDE_LOADING_BOUNDARY", "CN-3d", `${what} can have no value yet, and no \`loading\` region above it holds it on some path that renders it: in a client-only build the first load would show nothing until it answers — put it under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`). Later answers are transitions and need no region`, g, q);
      else if (x === HOLD) this.draftAdvice(NO_SITE, "CLIENT_QUESTION_UNHELD", "SV-7b", `${what} awaits \`client\` JS, and no \`loading\` region above it holds it on any path that renders it: the server never asks a client question, so it could never finish this page — put the reader under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`)`, g, q);
      else this.draftAdvice(NO_SITE, "CONTEXT_NOT_FOUND", "RG-7b", `${what}: no provision of ${keyName(x)} (declared in ${x.split("#")[0].split("/").pop()}) above this region on any path that renders it`, g, q);
    }
    // R-f-6 (2026-12-23): readers of an imported context count on what its own module gives there never to reject
    for (const { name, e, env, line, state } of this.kept) {
      const go = (s: P.State, path: string[]): void => {
        for (const [k, f] of s.fields ?? []) go(f, [...path, k]);
        if (!s.safe || e.k === "rec" && !e.fields.some(f => "spread" in f || f.computed || f.key === path[0]) || this.safeCall(e, env, path)?.length === 0) return;
        this.line = line; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", `what this provides as ${[name, ...path].join(".")} can fail when it is called, and readers of ${name} do not catch it: where ${name} is declared, what is provided there cannot fail (R-f-6). Give an action that catches what it awaits`);
      };
      go(state, []);
    }
    for (const a of actF) if (a.f.cls.size) { this.line = a.line; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", `action ${a.name} can fail with ${[...a.f.cls].join(", ")} and does not catch it: a handler cannot (it does not await the action) — \`try { … } catch (e) { … }\` in the body, or declare \`rejects(…)\` after its parameters to hand the failure to the caller's promise`); }
    // MO-3: the summaries an importing module checks against
    const meet = (a: Catch, b: Catch): Catch => a === "all" ? b : b === "all" ? a : new Set([...a].filter(x => b.has(x)));
    const along = (chain: Step[], which: "f" | "p"): Catch => { const out = new Set<string>(); for (const st of chain) { const c = st[which]; if (c === "all") return "all"; if (c) for (const x of c) out.add(x); } return out; };
    this.compSig = (G: Region): CompSig => {
      const fields = new Set(occ.filter(o => o.comp === G).map(o => o.field));
      for (const key of Object.keys(G.slots ?? {})) fields.add(key);
      const props: CompSig["props"] = {};
      for (const f of fields) {
        const es = PF(G, f); let df: Catch = "all", dp: Catch = "all", da: Catch | null = null; let an = "", clicked = true; let rendered = false;
        for (const e of es) { if (e.term) { clicked &&= !!e.term.clicked; da = da === null ? along(e.chain, "f") : meet(da, along(e.chain, "f")); an = e.term.name; } else { rendered = true; df = meet(df, along(e.chain, "f")); dp = meet(dp, along(e.chain, "p")); } }
        props[f] = { f: df, p: dp, rendered, ...G.slots?.[f], ...(this.syncResults.get(G)?.has(f) ? { syncResult: true } : {}), ...(da !== null ? { action: { f: da, name: an, ...(clicked && { clicked: true as const }) } } : {}), ...(this.carriedProps.get(G)?.has(f) ? { renders: true } : {}), ...((() => { const ts = (this.propHeld.get(G) ?? []).flatMap(([p, h, c]) => p.startsWith(`${f}.`) ? [[p.slice(f.length + 1), h, c] as [string, boolean, string[]]] : []); return ts.length ? { takes: ts } : {}; })()) };
      }
      const e = esc(G);
      const file = (this.opts.file ?? "main.rx").split("/").pop();
      const cs = this.compSyms.get(G);
      const st = this.retains.get(G); const stored: Record<string, string[]> = {};
      if (st) for (const [f, ts] of st) stored[f] = [...new Set([...ts].map(t => t.startsWith("d:") ? "module" : t.slice(2)))].sort();   // an exported component's outside is its module
      const values = this.provisions.filter(p => !p.dflt && p.env.region === G).map(p => ({ key: p.key, v: this.value(p.e, p.env) }));
      const provided = (effect: "io" | "action") => values.flatMap(p => V.paths(p.v, effect).map(path => [p.key, ...path]));
      const providedActions = provided("action"), providedIo = provided("io");
      const providedAwaits = [...new Map([...values.flatMap(p => V.awaitPaths(p.v).map(path => [p.key, ...path])), ...(this.provAwaits.get(G) ?? [])].map(p => [JSON.stringify(p), p])).values()];   // AC-1h
      const forwards = this.provForwards.get(G) ?? [];
      const borrows = this.borrows(G);
      const runs = [...new Map((this.openRuns.get(G) ?? []).map(r => [JSON.stringify(r), r]))].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, r]) => r);
      const changes = P.publishedCrossings(this.crossings.get(G) ?? [], G.id);
      const gives = this.provisions.filter(p => !p.dflt && p.env.region === G).flatMap((p): [string, P.State][] => { const s = this.publishedState(P.mapKeys(this.stateOf(p.e, p.env), k => k === P.PROPS + G.id ? "props" : k)); return s ? [[p.key, s]] : []; });
      return { ...(runs.length && { runs }), own: e.fails.map(i => ({ cls: i.cls, what: i.what, at: `${file}:${i.line}` })), requires: [...new Set(e.reqs.map(r => r.name))], ...(e.reqs.length ? { readers: Object.fromEntries([...e.reqs].reverse().map(r => [r.name, `${r.what} at ${file}:${r.line}`])) } : {}), props, shape: cs ? this.shape(cs) : EMPTY_SHAPE, ...(this.propDrops.get(G)?.size ? { drops: widest([...this.propDrops.get(G)!.keys()]) } : {}), ...(st ? { stored } : {}), ...(this.lends.get(G)?.size ? { lends: Object.fromEntries([...this.lends.get(G)!].map(([f, ps]) => [f, [...ps].sort((a, b) => a - b)])) } : {}), ...(this.calls.has(G) ? { calls: this.calls.get(G) } : {}), ...(this.nowaits.has(G) ? { nowait: this.nowaits.get(G) } : {}), ...(this.pends.get(G)?.length ? { pends: this.pends.get(G) } : {}), ...(providedAwaits.length ? { providedAwaits } : {}), ...(forwards.length ? { forwards } : {}), ...(this.drafts.get(G)?.length ? { drafts: this.drafts.get(G) } : {}), ...(changes.length ? { changes } : {}), ...(gives.length ? { gives } : {}), ...(providedActions.length ? { providedActions } : {}), ...(providedIo.length ? { providedIo } : {}), ...(borrows.length ? { borrows } : {}), ...(this.outletRegions.has(G) ? { outlet: true } : {}) };
    };
  }
  compSig: ((G: Region) => CompSig) | null = null;
}

// ---- MO-10k: a declared result's type, read as the closed set of what its value answers ----
/** One step down a declared type: a field, what a call of it answers, an element of it. */
export type TStep = { field: string } | "call" | "elem";
/** The type text without what does not change what it answers: outer parentheses, `readonly`, the words before it. */
function tyClean(t: string): string {
  for (;;) {
    const before = t;
    t = leading(t).rest.trim().replace(/^readonly\s+/, "");
    if (t.startsWith("(") && closesAt(t, 0) === t.length - 1) t = t.slice(1, -1).trim();
    if (t === before) return t;
  }
}
// Only unwrap a complete promise type. Promise<T>[] is an array, and
// Promise<T> & Controls can carry methods on the outer object itself.
export function promisePayload(type: string): string | undefined {
  const t = tyClean(type);
  const open = /^Promise(?:Like)?\s*</.exec(t);
  if (!open || closesAt(t, open[0].length - 1) !== t.length - 1) return;
  return t.slice(open[0].length, -1).trim();
}
/** A union's members; `null` and `undefined` dropped when `present` (a read of a field that is there). */
/** MO-10b (R-g, 2026-12-14): \`io\` before a function type, \`preloadRoute: io (opts: any) => Promise<Match[]>\`: calling it is
 *  a command, whatever it answers. The declaration's word, erased for TypeScript as \`handler\` is. The crate's \`ty_io\`. */
export function tyIo(t: string): boolean { return leading(t).words.some(w => w.name === "io"); }
export function tyMembers(t: string, present: boolean): string[] { return splitTop(tyClean(t), "|").map(tyClean).filter(m => !(present && (m === "null" || m === "undefined"))); }
/** A record type's fields, as written: `{ a: T; b?: (x: U) => V }`. */
/** MO-12e: a declared type with a member `undefined`, `null` or `void`, as written. */
function tyAdmitsNothing(t: string): boolean { return splitTop(tyClean(t), "|").some(m => ["undefined", "null", "void"].includes(tyClean(m))); }
/** MO-12e: a record type's field `k`: whether it is optional (`k?:`), and its type as written. */
function tyFieldOpt(t: string, k: string): [boolean, string] | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1 || !ms[0].startsWith("{")) return undefined;
  for (const f of splitTop(ms[0].slice(1, -1), ",;")) for (const [name, type] of memberOf(f)) if (name === k) return [/^[^:(<]*\?/.test(f), type];
  return undefined;
}
export function tyFields(t: string): [string, string][] | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; t = ms[0];
  // R-d (2026-12-14, Astra P1): \`Record<K, V>\` is the mapped type \`{ [P in K]: V }\`: a literal key union names its keys, any
  // other key type is the index field "*". Read as no record, its callbacks were no call positions at all.
  if (t.startsWith("Record<") && t.endsWith(">")) {
    const parts = splitTop(t.slice(7, -1), ","); if (parts.length !== 2) return undefined;
    const v = parts[1].trim(); const keys = tyMembers(parts[0], true);
    const quoted = (m: string) => m.length >= 2 && (m.startsWith('"') && m.endsWith('"') || m.startsWith("'") && m.endsWith("'"));
    return keys.length && keys.every(quoted) ? keys.map(m => [m.slice(1, -1), v] as [string, string]) : [["*", v]];
  }
  if (!(t.startsWith("{") && t.endsWith("}") && t.length >= 2)) return undefined;
  return splitTop(t.slice(1, -1), ",;").flatMap(memberOf);
}
/** The declared type one step down, where the text says it: a field of a record type, the result of a function type, the
 *  element of an array type. Undefined: the declaration does not say (`any`, a named type, a union of several). */
export function tyStep(t: string, s: TStep): string | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; t = ms[0];
  if (s === "call") { if (t.startsWith("<")) t = t.slice((closesAt(t, 0) ?? t.length) + 1).trimStart(); if (!t.startsWith("(")) return undefined; const end = closesAt(t, 0); if (end === undefined) return undefined; const rest = t.slice(end + 1).trim(); return rest.startsWith("=>") ? rest.slice(2).trim() : undefined; }
  if (s === "elem") { if (t.endsWith("[]")) return t.slice(0, -2).trim(); for (const w of ["Array<", "ReadonlyArray<"]) if (t.startsWith(w)) return t.endsWith(">") ? t.slice(w.length, -1).trim() : undefined; return undefined; }
  const fs = tyFields(t);   // a key the record does not name is its index signature's, when it has one (R-d)
  return (fs?.find(f => f[0] === s.field) ?? fs?.find(f => f[0] === "*"))?.[1];
}
/** MO-11k. The type graph can be cyclic independently of the value graph.
 * Seed only the exported view descriptions. No value module runs here. */
function emptyViews(): TypeViews { return { render: false, plain: false, slots: [] }; }
function importedViews(sig: ModSig | undefined, name: string): TypeViews {
  const x = sig?.exports.get(name);
  return sig?.types?.get(name) ?? (x?.kind === "type" ? x.views : emptyViews());
}
function typeSignatures(set: ModuleSet) {
  const sigs = new Map<string, ModSig>(set.signatures ?? []);
  const consumers = new Map<string, string[]>();
  const queue = new Set<string>();
  for (const file of set.order) for (const d of set.programs.get(file)!.decls) {
    if (d.k === "typedecl" && d.exported || d.k === "import" && d.reexport) queue.add(file);
    if (d.k === "import" && d.resolved) {
      const list = consumers.get(d.resolved) ?? [];
      list.push(file); consumers.set(d.resolved, list);
    }
  }
  for (const file of queue) {
    queue.delete(file);
    const ds = set.programs.get(file)!.decls;
    const record = (name: string, v: TypeViews) => {
      if (!v.render && !v.plain && !v.component && !v.slots.length) return;
      if (!sigs.has(file)) sigs.set(file, { file, exports: new Map() });
      const sig = sigs.get(file)!;
      const known = importedViews(sig, name);
      if (!mergeViews(known, v)) return;
      (sig.types ??= new Map()).set(name, known);
      for (const dep of consumers.get(file) ?? []) queue.add(dep);
    };
    for (const d of ds) {
      if (d.k === "typedecl" && d.exported) record(d.name, typeViews(d.name, ds, { sigs, declarations: set.declarations }));
      if (d.k === "import" && d.reexport) {
        for (const n of d.names) record(n.alias, reexportViews({ sigs, declarations: set.declarations }, d, n.name));
      }
    }
  }
  // C-3, O-4b: the shape of each exported type, the modules read together (a type may reach itself through two of them)
  const scope = TypeScope.among(set.programs, { sigs: set.signatures, declarations: set.declarations });
  for (const file of set.order) for (const d of set.programs.get(file)!.decls) {
    for (const name of d.k === "typedecl" && d.exported ? [d.name] : d.k === "import" && d.reexport ? d.names.map(n => n.alias) : []) {
      const data = scope.exportedBy(file, name); if (!data) continue;
      if (!sigs.has(file)) sigs.set(file, { file, exports: new Map() });
      const types = sigs.get(file)!.types ??= new Map();
      types.set(name, { ...(types.get(name) ?? emptyViews()), data });
    }
  }
  return sigs;
}
function mergeViews(out: TypeViews, incoming: TypeViews): boolean {
  let changed = (!out.render && incoming.render) || (!out.plain && incoming.plain) || (!out.component && !!incoming.component);
  out.render ||= incoming.render; out.plain ||= incoming.plain; if (incoming.component) out.component = true;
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
  // Within this signature snapshot only. Field mode suppresses nested slots.
  // The shape reader handles type arguments separately.
  let cuts = 0, loops = false;   // loops: the type just visited only leads back to one being visited
  const visit = (text: string, js: JsDecl[] | undefined, memo: Map<Decl, TypeViews>, field = false): TypeViews => {
    const out = emptyViews();
    // RG-4e: a component where every member of the union is one; a member that only leads back here adds none
    const members = tyMembers(text, true).map(m => ({ parts: splitTop(m, "&"), component: false, looped: 0 }));
    for (const m of members) for (const part of m.parts) {
      const t = tyClean(part);
      if (t === "View" || t === "JSX.Element") { out.plain = true; continue; }
      if (t === "Component" || t.startsWith("Component<")) { m.component = true; continue; }
      if (["View", "JSX.Element"].includes(tyClean(tyStep(t, "call") ?? ""))) { out.render = true; continue; }
      if (t.startsWith("{") && t.endsWith("}")) {
        if (field) continue;
        // A field answer may reach a different enclosing alias in another record.
        const fields = new Map<Decl, TypeViews>();
        for (const f of splitTop(t.slice(1, -1), ",;\n")) {
          const i = f.indexOf(":"); if (i < 0) continue;
          const key = f.slice(0, i).trim().replace(/^readonly\s+/, "");
          const name = key.replace(/\?$/, "").replace(/^["']|["']$/g, "");
          const v = visit(f.slice(i + 1), js, fields, true);
          if (v.component) out.slots.push([componentSlot(name), { optional: key.endsWith("?"), plain: false }]);
          else if (v.render) out.slots.push([name, { optional: key.endsWith("?"), plain: v.plain }]);
        }
        continue;
      }
      const head = t.split("<", 1)[0].trim();
      if (!/^[A-Za-z_$][\w$]*$/.test(head)) continue;
      let local = head, source = js;
      if (!js) for (const d of decls) if (d.k === "import" && !d.reexport) {
        const n = d.names.find(n => n.alias === head); if (!n) continue;
        local = n.name;
        if (d.resolved) { const v = importedViews(opts.sigs?.get(d.resolved), n.name); mergeViews(out, v); if (v.component) m.component = true; local = ""; }
        if (d.declared) source = opts.declarations?.get(d.declared);
        break;
      }
      if (!local) continue;
      const alias = source?.find(d => d.kind === "type" && d.name === local);
      const d = !source && decls.find(d => d.k === "typedecl" && d.name === local);
      const def = alias?.kind === "type" ? alias.text : d && d.k === "typedecl" ? d.text : undefined;
      if (!def) continue;
      if (active.has(def)) { cuts++; m.looped++; continue; }
      let body = def.replace(/^(type|interface)\s+/, "").slice(local.length).trimStart();
      if (body.startsWith("<")) {
        const end = closesAt(body, 0); if (end === undefined) continue;
        body = body.slice(end + 1).trimStart();
      }
      active.add(def);
      // A cycle cut or a foreign declaration can depend on active text.
      const mark = cuts;
      if (source) cuts++;
      const cached = d && memo.get(d);
      loops = false;
      const nested = cached || visit(body.replace(/^=/, ""), source, memo, field);
      if (loops) m.looped++;
      if (!cached && d && mark === cuts) memo.set(d, nested);
      mergeViews(out, nested); if (nested.component) m.component = true;
      active.delete(def);
    }
    const own = members.filter(m => m.component || m.looped < m.parts.length);
    delete out.component; if (own.length && own.every(m => m.component)) out.component = true;
    loops = members.length > 0 && !own.length;
    return out;
  };
  return visit(ty, source, new Map());
}

/** The expressions a block's \`return\`s give, through \`if\`, \`for\`, \`try\` and nested blocks (not a closure's). The crate's
 *  \`returned_exprs\`. */
function returnedExprs(ss: Stmt[], out: Expr[] = []): Expr[] {
  for (const s of ss) {
    if (s.k === "return" && s.e) out.push(s.e);
    else if (s.k === "sif") { returnedExprs(s.t, out); returnedExprs(s.f, out); }
    else if (s.k === "for") returnedExprs(s.body, out);
    else if (s.k === "try") { returnedExprs(s.body, out); returnedExprs(s.handler ?? [], out); returnedExprs(s.fin ?? [], out); }
    else if (s.k === "action") returnedExprs(s.body, out);
  }
  return out;
}
// Resolve only locally defined type constructors. Type arguments are inserted
// simultaneously so the caller's names cannot capture another formal.
type Alias = { params: [string, string?][]; body: string; given?: true };   // `given`: a type parameter of the declaration, so a value of it is what the caller gave
type Aliases = Map<string, Alias>;
function jsAliases(decls: JsDecl[], generics?: string): Aliases {
  const parameters = splitTop(generics?.slice(1, -1) ?? "", ",");
  const aliases: Aliases = new Map();
  for (const d of decls) {
    if (d.kind !== "type" || !d.text) continue;
    let body = d.text.replace(/^(?:type|interface)\s+/, "").slice(d.name.length).trim();
    const params: Alias["params"] = [];
    if (body.startsWith("<")) {
      const end = closesAt(body, 0);
      if (end === undefined) continue;
      for (const p of splitTop(body.slice(1, end), ",")) {
        const name = p.replace(/^const\s+/, "").split(/[\s=]/)[0];
        params.push([name, splitTop(p, "=")[1]]);
      }
      body = body.slice(end + 1).trim();
    }
    if (body.startsWith("=") || body.startsWith("{"))
      aliases.set(d.name, { params, body: body.replace(/^=/, "").trim() });
  }
  // A default alone does not constrain the caller.
  for (const p of parameters) {
    const [name, bound] = splitTop(p, "=")[0]?.replace(/^const\s+/, "").split(/\s+extends\s+(.+)/) ?? [];
    if (bound) aliases.set(name, { params: [], body: bound, given: true });
    else if (name) aliases.set(name, { params: [], body: "unknown", given: true });   // R-f-6a: a bare type parameter is whatever it is given
  }
  return aliases;
}

function substituteType(body: string, args: Map<string, string>): string | undefined {
  if (!args.size) return body;
  let out = "", from = 0;
  for (let i = 0; i < body.length;) {
    if ("'\"`".includes(body[i])) { i = quotedEnd(body, i, []) ?? body.length; continue; }
    if (!/[A-Za-z_$]/.test(body[i])) { i++; continue; }
    const start = i++;
    while (i < body.length && /[\w$]/.test(body[i])) i++;
    const arg = args.get(body.slice(start, i));
    if (!arg) continue;
    const after = body.slice(i).trimStart();
    // Preserve field and argument names, methods and qualified names.
    if (/^\??\s*[:(]/.test(after) || body.slice(0, start).trimEnd().endsWith(".")) continue;
    if (out.length + i - from + arg.length > 65536) return;
    out += body.slice(from, start) + (/^[\w$]+$/.test(arg) ? arg : "(" + arg + ")");
    from = i;
  }
  return out + body.slice(from);
}

function instantiate(type: string, aliases: Aliases): string | undefined {
  const at = type.indexOf("<");
  const def = aliases.get(at < 0 ? type : type.slice(0, at).trimEnd());
  if (!def || (at >= 0 && closesAt(type, at) !== type.length - 1)) return;
  const actual = at < 0 ? [] : splitTop(type.slice(at + 1, -1), ",");
  if (actual.length > def.params.length) return;
  const args = new Map<string, string>();
  for (const [i, [name, fallback]] of def.params.entries()) {
    const arg = actual[i] ?? (fallback && substituteType(fallback, args));
    if (!arg) return;
    args.set(name, tyClean(arg));
  }
  return substituteType(def.body, args);
}
function jsReturnType(ty: string, aliases: Aliases) {
  for (let i = 0; i < 32; i++) {
    const body = instantiate(tyClean(ty), aliases);
    if (!body) break;
    ty = body;
  }
  return ty;
}
// Stop at back edges and bound expansion through distinct paths.
function aliasWalk(aliases: Aliases) {
  const active = new Map<string, { depth: number; cycles: string[][] }>();
  let remaining = 256;
  return (name: string, path: string[], visit: (body: string, cycles: string[][]) => void) => {
    const prior = active.get(name);
    if (prior) {
      const route = path.slice(prior.depth);
      if (route.length) prior.cycles.push(route);
      return true;
    }
    const body = instantiate(name, aliases);
    if (!body || active.size >= 32 || !remaining) return false;
    remaining--;
    const cycles: string[][] = [];
    active.set(name, { depth: path.length, cycles });
    visit(body, cycles);
    active.delete(name);
    return true;
  };
}
// Keep foreign callback obligations in the same summary as local calls.
/** G4: the \`handler\` marks a native fn's summary bears out: none of its runs or answers calls that parameter (or that field
 *  of it) in the fn's own computation. Answers the proven marks and the refused positions. The crate's \`proven_handlers\`. */
function provenHandlers(marks0: ([boolean, string[]] | null)[] | undefined, value: V.Value): [([boolean, string[]] | null)[] | undefined, [string, boolean][]] {
  if (!marks0) return [undefined, []];
  const marks = marks0.map(m => m && [m[0], [...m[1]]] as [boolean, string[]]);
  const refused: [string, boolean][] = [];
  const targets: [V.Value, boolean][] = [...V.period(value.runs ?? []).map(r => [r[0], r[2] === "opaque"] as [V.Value, boolean]), ...(value.answers ?? []).map(a => [a[0], false] as [V.Value, boolean]), ...(value.adapters ?? []).map(a => [a[0], false] as [V.Value, boolean])];
  for (const [t, host] of targets) for (const [depth, arg, path] of t.args ?? []) {
    if (depth !== 0 || typeof arg !== "number") continue;
    const m = marks[arg]; if (!m) continue;
    if (m[0]) { refused.push([`parameter ${arg + 1}`, host]); marks[arg] = null; continue; }
    const f = path[0];
    const hit = f === undefined ? [...m[1]] : m[1].filter(x => x === f || f.startsWith("\0") || f === "*");
    m[1] = m[1].filter(x => !hit.includes(x));
    refused.push(...hit.map(x => [`parameter ${arg + 1}'s \`${x}\``, host] as [string, boolean]));
    if (!m[1].length) marks[arg] = null;
  }
  return [marks.some(Boolean) ? marks : undefined, refused];
}
/** MO-10m: a host type that shows no function the host would call, and could still hold one (\`any\`, \`unknown\`, a bare
 *  type parameter, \`object\`, \`{}\`, a name the walk cannot open). Primitives and literals hold no function. The crate's \`ty_opaque\`. */
function tyOpaque(t0: string): boolean {
  const t = t0.trim().replace(/^ref /, "").replace(/^readonly /, "").trim();
  const primitive = ["string", "number", "boolean", "bigint", "symbol", "null", "undefined", "void", "never", "true", "false"].includes(t)
    || /^["'`\-]/.test(t) || /^[0-9]/.test(t);
  return t !== "" && !primitive;
}
/** R-f-6a: a type that says nothing of a function it may hold: what the host does with its answer is not declared. The crate's `ty_loose`. */
function tyLoose(t: string): boolean { return ["any", "unknown", "object", "{}", "Object", "Function"].includes(tyClean(t).replace(/\s+/g, "")); }
function jsCallContract(params: (string | undefined)[], handlers: Sym["cbs"], ret: string | undefined, aliases: Aliases, may = true): V.Value | undefined {
  const out: V.Value = (ret && jsResultEffects(ret, aliases)) || {};
  takeCalls(out, params, handlers, may ? ret : undefined, aliases);
  return V.empty(out) ? undefined : out;
}
/** (2026-12-21) A position of a JavaScript function's parameters that may hold a function: the value given there, and the type it
 *  is declared as where that is no function (`T`, `any`, a record). */
type GivenTo = [V.Value, string | undefined];
/** The type parameter a type is (`T`), or that a type the walk cannot open is made of (`T[K]`, `Partial<T>`). The crate's `parameter`. */
function parameterOf(t: string, aliases: Aliases): [string, boolean] | undefined {
  const known = (n: string) => !!aliases.get(n)?.given;
  if (known(t)) return [t, true];
  if (tyFn(t) || aliases.has(t.split("<")[0].trimEnd()) || tyStep(t, "elem") !== undefined || splitTop(t, "&").length > 1 || promisePayload(t) !== undefined || tyFields(t)?.length || t.startsWith("[")) return undefined;
  const n = t.split(/[^\p{L}\p{N}_$]/u).find(known);
  return n === undefined ? undefined : [n, false];
}
/** Each position of a parameter's type that may hold a function; `asked` (what the parameters hold themselves): what a callback
 *  there answers instead, given values of its parameters' types. The crate's `gives`. */
function gives(out: GivenTo[], at: V.Value, ty: string, handler: [boolean, string[]] | null | undefined, depth: number, asked: GivenTo[] | undefined, aliases: Aliases, expand: ReturnType<typeof aliasWalk>): void {
  if (depth > 8 || leading(ty).words.some(w => w.name === "handler") || handler?.[0]) return;
  for (const t of tyMembers(ty, true)) {
    const own = parameterOf(t, aliases), parts = splitTop(t, "&"), item = tyStep(t, "elem"), fields = tyFields(t);
    if (own && !asked) out.push([at, own[0]]);
    if (expand(t, [], body => { if (!own || body !== "unknown") gives(out, at, body, handler, depth, asked, aliases, expand); }) || own) continue;
    if (parts.length > 1) for (const part of parts) gives(out, at, part, handler, depth, asked, aliases, expand);
    else if (t === "Function" || t === "VoidFunction" || tyFn(t)) {
      if (!asked) { out.push([at, undefined]); continue; }
      const answer = tyStep(t, "call"); if (answer === undefined) continue;
      const actual = (tyParamTypes(t) ?? []).map(tyClean).map(p => asked.reduce((v, [g, open]) => tyLoose(p) || open === p ? V.join(v, g) : v, {} as V.Value));
      const answered: V.Value = { answers: [[at, V.pack(actual), [], false]] }, output = promisePayload(answer) ?? answer;
      gives(out, answered, output, undefined, depth + 1, undefined, aliases, expand);
      gives(out, answered, output, undefined, depth + 1, asked, aliases, expand);
    }
    else if (t.startsWith("[") && closesAt(t, 0) === t.length - 1) splitTop(t.slice(1, -1), ",").forEach((x, i) => gives(out, V.select(at, String(i)), x, undefined, depth + 1, asked, aliases, expand));
    else if (item !== undefined) gives(out, V.select(at, "*"), item, undefined, depth + 1, asked, aliases, expand);
    else if (fields?.length) {
      // a record may be a wider one, with a function its type does not say
      if (!asked) out.push([at, t]);
      for (const [key, field] of fields) if (depth || !handler?.[1].includes(key)) gives(out, V.select(at, key), field, undefined, depth + 1, asked, aliases, expand);
    }
    else if (tyOpaque(t) && !asked) out.push([at, t]);
  }
}
/** (2026-12-21) What a JavaScript function answers holds what it was given, as far as its types say, and calling that calls it. A
 *  `T` is the value given as `T` (`once<T>(f: T): T`, `lazy<T>(f: () => T): () => T`), so it holds what that holds (`V.GIVEN`).
 *  An `any` may be anything given. A function may call each function given (`compose(f, g)`). A list of data, a number holds
 *  nothing. `known`: what the answer is already declared to be; a command says enough. The crate's `holds`. */
function holds(ty: string, given: GivenTo[], depth: number, known: V.Value, aliases: Aliases, expand: ReturnType<typeof aliasWalk>, path: string[]): V.Value {
  let out: V.Value = {};
  const held = (of?: string) => given.reduce((v, [at, open]) => of === undefined || open === of ? V.join(v, V.project(V.outOf(at, depth), [V.GIVEN])) : v, {} as V.Value);
  const calls = (): V.Value => {
    const runs = given.filter(([, open]) => open === undefined || tyLoose(open)).map(([at]) => [V.outOf(at, depth + 1), [], "may"]);
    return runs.length ? { runs } as V.Value : {};
  };
  const child = (key: string, ty: string) => { const v = holds(ty, given, depth, V.select(known, key), aliases, expand, [...path, key]); if (!V.empty(v)) out = V.join(out, V.field(key, v)); };
  const answers = (nested: V.Value) => { if (!V.empty(nested)) out = V.join(out, { result: nested }); };
  for (const member of tyMembers(ty, true)) {
    const t = member.replace(/^ref /, "").trim(), own = parameterOf(t, aliases);
    if (own) {
      const v = held(own[0]);
      if (V.empty(v)) continue;
      // `T[K]` is a part of it; `Partial<T>`, `Ref<T>` hold its parts, or it
      if (!own[1]) out = V.join(out, V.field("*", v));
      out = V.join(out, !own[1] && t.startsWith(own[0]) ? V.select(v, "*") : v);
      continue;
    }
    if (expand(t, path, body => { out = V.join(out, holds(body, given, depth, known, aliases, expand, path)); })) continue;
    const payload = promisePayload(t), result = tyStep(t, "call"), parts = splitTop(t, "&"), item = tyStep(t, "elem");
    if (payload !== undefined) out = V.join(out, holds(payload, given, depth, known, aliases, expand, path));
    else if (parts.length > 1) for (const part of parts) out = V.join(out, holds(part, given, depth, known, aliases, expand, path));
    else if (t === "Function" || t === "VoidFunction" || result !== undefined) {
      if (known.effect) continue;
      const nested = calls();
      answers(result === undefined ? nested : V.join(nested, holds(result, given, depth + 1, known.result ?? {}, aliases, expand, [...path, "\0result"])));
    }
    else if (t.startsWith("[") && closesAt(t, 0) === t.length - 1) splitTop(t.slice(1, -1), ",").forEach((x, i) => child(String(i), x));
    else if (item !== undefined) child("*", item);
    else if (tyFields(t)?.length) { out = V.join(out, held(t)); for (const [key, field] of tyFields(t)!) child(key, field); }
    else if (tyLoose(t)) {
      const v = held();
      // any part of an `any` is one
      if (t === "any" && !V.empty(v)) out = V.join(out, V.ANY_PART);
      out = V.join(out, v);
      answers(calls());
    }
    else if (tyOpaque(t)) out = V.join(out, held(t));
  }
  return out;
}
/** What calling a JavaScript function does with its parameters, joined to what it answers (`out`). The crate's `take_calls`. */
function takeCalls(out: V.Value, params: (string | undefined)[], handlers: Sym["cbs"], ret: string | undefined, aliases: Aliases): void {
  // R-f-6 / MO-10g (2026-12-14): the callback positions calling it hands the host, read through the aliases they name — one
  // that discards its answer (voids), one the host calls later (handlers). \`sole\`: the position holds this type alone.
  const has = (xs: [number, string[]][] | undefined, p: [number, string[]]) => xs?.some(x => JSON.stringify(x) === JSON.stringify(p));
  function visit(i: number, path: string[], ty: string, expand: ReturnType<typeof aliasWalk>, sole: boolean) {
    const members = tyMembers(ty, true);
    sole = sole && members.length === 1;
    const here: [number, string[]] = [i, [...path]];
    if (sole && (voidCallback(ty) || voidCallback(jsReturnType(members[0], aliases))) && !has(out.voids, here)) (out.voids ??= []).push(here);
    const handler = handlers?.[i];
    if (leading(ty).words.some(w => w.name === "handler") || (handler && (handler[0] || (path.length === 1 && handler[1].includes(path[0]))))) {
      if (!members.every(m => voidCallback(m) || voidCallback(jsReturnType(m, aliases))) && !has(out.answered, here)) (out.answered ??= []).push(here);   // review P1: an answering handler still reads it
      if (!has(out.handlers, here)) (out.handlers ??= []).push(here);
      return;
    }
    for (const t of tyMembers(ty, true)) {
      if (expand(t, path, (body, cycles) => {
        const start = out.runs?.length ?? 0;
        visit(i, path, body, expand, sole);
        if (cycles.length) for (const [target] of V.period(out.runs ?? []).slice(start))
          target.args![0][2].splice(path.length, 0, "\0repeat:" + JSON.stringify(cycles));
      })) continue;
      if ((t === "Function" || t === "VoidFunction" || tyFn(t)) && t !== "VoidFunction" && !voidCallback(t) && !has(out.answered, here)) (out.answered ??= []).push(here);   // review P1: a member, part or choice that reads the answer keeps it
      if (t === "Function" || t === "VoidFunction" || tyFn(t))
        V.appendRun(out, [{ args: [[0, i, [...path]]] }, [], tyMembers(jsReturnType(tyStep(t, "call") ?? "", aliases), true).some(m => promisePayload(m) !== undefined) ? { catch: [] } : "sync"]);   // G5: `T | Promise<T>` admits a promise too
      else {
        const parts = splitTop(t, "&");
        const elem = tyStep(t, "elem");
        if (parts.length > 1) for (const part of parts) visit(i, path, part, expand, sole);
        else if (t.startsWith("[") && closesAt(t, 0) === t.length - 1)
          splitTop(t.slice(1, -1), ",").forEach((item, j) => visit(i, [...path, String(j)], item, expand, true));
        else if (elem) visit(i, [...path, "*"], elem, expand, true);
        else if (tyFields(t)?.length) for (const [key, field] of tyFields(t)!) visit(i, [...path, key], field, expand, true);
        else if (tyOpaque(t)) V.appendRun(out, [{ args: [[0, i, [...path]]] }, [], "opaque"]);
      }
    }
  }
  // R-f-6a: where the type says nothing of a function it may be given, in what a callback answers ("()") too
  function loose(i: number, path: string[], ty: string, expand: ReturnType<typeof aliasWalk>) {
    if (path.length > 8) return;
    for (const t of tyMembers(ty, true)) {
      if (tyLoose(t)) { if (!has(out.loose, [i, path])) (out.loose ??= []).push([i, [...path]]); continue; }
      if (expand(t, path, body => loose(i, path, body, expand))) continue;
      const parts = splitTop(t, "&"), answer = tyStep(t, "call"), elem = tyStep(t, "elem");
      if (parts.length > 1) for (const part of parts) loose(i, path, part, expand);
      else if (answer !== undefined) loose(i, [...path, "()"], promisePayload(answer) ?? answer, expand);
      else if (t.startsWith("[") && closesAt(t, 0) === t.length - 1) splitTop(t.slice(1, -1), ",").forEach((item, j) => loose(i, [...path, String(j)], item, expand));
      else if (elem) loose(i, [...path, "*"], elem, expand);
      else for (const [key, field] of tyFields(t) ?? []) loose(i, [...path, key], field, expand);
    }
  }
  params.forEach((t, i) => { if (t) { visit(i, [], t, aliasWalk(aliases), true); loose(i, [], t, aliasWalk(aliases)); } });
  if (ret === undefined) return;
  const given: GivenTo[] = [], answered: GivenTo[] = [];
  for (const [found, asked] of [[given, undefined], [answered, given]] as const)
    params.forEach((t, i) => { if (t) gives(found, { args: [[0, i, []]] }, t, handlers?.[i], 0, asked, aliases, aliasWalk(aliases)); });
  given.push(...answered);
  if (!given.length) return;
  const joined = V.join(out, holds(ret, given, 0, out, aliases, aliasWalk(aliases), []));
  Object.assign(out, joined);
}

/** MO-10b: preserve void-returning methods when JS results pass through
 *  native factories, fields, tuples or higher-order functions. */
function jsResultEffects(ty: string, aliases: Aliases): V.Value | undefined {
  const expand = aliasWalk(aliases);
  function collect(ty: string, path: string[]): V.Value | undefined {
    let out: V.Value = {};
    const io = tyIo(ty.trim().replace(/^readonly /, ""));
    for (const member of tyMembers(ty, true)) {
      const t = member.replace(/^ref /, "").trim();
      if (expand(t, path, (body, cycles) => {
        const value = collect(body, path);
        if (value) out = V.join(out, cycles.length ? V.join(value, { cycles }) : value);
      })) continue;
      const payload = promisePayload(t);
      if (payload !== undefined) {
        out = V.join(out, collect(payload, path) ?? {});
        continue;
      }
      if (t === "VoidFunction") { out.effect = "io"; continue; }
      const result = tyStep(t, "call");
      if (result !== undefined) {
        const owned = releaseType(result), cleanup = owned !== undefined;
        const output = owned ?? result;
        const answer = jsReturnType(output, aliases);
        // A possible void answer makes this a command. Keep any possible
        // rejection independently, including in void | Promise<void>.
        let mayReject = false;
        if (io) out.effect = "io";
        for (const member of tyMembers(answer, true)) {
          const arm = jsReturnType(member, aliases);
          const payload = promisePayload(arm);
          mayReject ||= payload !== undefined;
          // R-g (2026-12-14): so does answering what undoes it (`subscribe(…): () => void`): the call did something to
          // undo — a listener added, a blocker set
          if (tyClean(arm) === "void" || (payload !== undefined && tyClean(payload) === "void") || tyClean(arm) === "VoidFunction" || tyDisposer(arm)) out.effect = "io";
        }
        let nested = collect(output, [...path, "\0result"]);
        const one = tyMembers(answer, true);
        if (one.length === 1 && tyDisposer(one[0])) nested = V.join(nested ?? {}, { disposer: true, ...(cleanup && { cleanup: true }) });
        if (mayReject) nested = V.join(nested ?? {}, { promise: ["Error"] });
        // R-g (2026-12-14): its own callback parameters are call positions, as a declared fn's are (MO-10g): an
        // action or io function given to one while rendering may run there (IO-2), unless the parameter says \`handler\`
        // (written on it, on a field of it, or on the alias it names). They are what calling it does: its result's runs.
        const ps = tyParamTypes(t);
        if (ps?.length) { nested = { ...nested }; takeCalls(nested, ps, aliasMarked(ps, "handler", aliases), output, aliases); if (V.empty(nested)) nested = undefined; }
        if (nested) out = V.join(out, { result: nested });
        continue;
      }
      // A bare arrow above owns its result. Here we can split the
      // callable itself from the methods it carries.
      const parts = splitTop(t, "&");
      if (parts.length > 1) {
        for (const part of parts) out = V.join(out, collect(part, path) ?? {});
        continue;
      }
      const add = (key: string, field: string) => {
        const child = collect(field, [...path, key]);
        if (child) out = V.join(out, V.field(key, child));
      };
      const item = tyStep(t, "elem");
      if (item !== undefined) add("*", item);
      else if (t.startsWith("[") && t.endsWith("]")) splitTop(t.slice(1, -1), ",").forEach((v, i) => add(String(i), v));
      else for (const [key, field] of tyFields(t) ?? []) add(key, field);
    }
    return V.empty(out) ? undefined : out;
  }
  return collect(ty, []);
}

/** R-g (2026-12-14): a function type's parameter types, as written (\`(fn: handler () => void, n?: number) => T\`), words
 *  kept. Undefined: not a function type the text shows. The crate's \`ty_param_types\`. */
export function tyParamTypes(t0: string): string[] | undefined {
  let t = t0.trim();
  for (;;) {
    const before = t;
    for (const w of ["readonly ", "handler ", "tracked "]) if (t.startsWith(w)) t = t.slice(w.length).trim();
    if (tyIo(t)) t = t.slice(2).trim();
    if (t === before) break;
  }
  // its own type parameters: `<T>(f: T) => T`
  if (t.startsWith("<")) { const end = closesAt(t, 0); if (end === undefined) return undefined; t = t.slice(end + 1).trim(); }
  if (!t.startsWith("(")) return undefined;
  const end = closesAt(t, 0);
  if (end === undefined || !t.slice(end + 1).trim().startsWith("=>")) return undefined;
  return splitTop(t.slice(1, end), ",").map(p => p.trim()).filter(p => p !== "").map(p => {
    const parts = splitTop(p.replace(/^\.\.\./, ""), ":");
    return parts.length > 1 ? parts.slice(1).join(":").trim() : "any";
  });
}
/** R-g (2026-12-14): marked through type aliases — a parameter, or a field of a record parameter, whose type names an
 *  alias of a type the word marks (\`type Listener = handler () => void\`). The crate's \`alias_marked\`. */
function aliasMarked(ptypes: string[], word: string, aliases: Aliases): ([boolean, string[]] | null)[] | undefined {
  const resolve = (t0: string) => {
    let t = t0.trim();
    for (let i = 0; i < 16 && /^[A-Za-z_$][\w$.]*(?:<.*>)?$/s.test(t); i++) { const body = instantiate(t, aliases); if (body === undefined) break; t = body.trim(); }
    return t;
  };
  return marked(ptypes.map(t0 => {
    const t = resolve(t0);
    if (!(t.startsWith("{") && t.endsWith("}") && closesAt(t, 0) === t.length - 1)) return t;
    return `{ ${splitTop(t.slice(1, -1), ",;").map(f => { const i = f.indexOf(":"); return i >= 0 ? `${f.slice(0, i)}: ${resolve(f.slice(i + 1))}` : f; }).join("; ")} }`;
  }), word);
}
/** Whether a declared type is a primitive's — `string`, `number`, `boolean`, `bigint`, `null`, `undefined`, `void`, a
 *  literal, or a union of those: a value of it holds nothing. */
export function tyScalar(t: string): boolean {
  const ms = tyMembers(t, false);
  return ms.length > 0 && ms.every(m => ["string", "number", "boolean", "bigint", "null", "undefined", "void", "never", "true", "false"].includes(m) || /^-*[\d.]*\d[\d.]*$/.test(m) || (m.length >= 2 && ((m.startsWith('"') && m.endsWith('"')) || (m.startsWith("'") && m.endsWith("'"))) && !/["']/.test(m.slice(1, -1))));
}
/** Whether a declared result is a function that takes nothing and answers nothing, `() => void`: what undoes a call. */
export function tyDisposer(t: string): boolean { const c = tyClean(t); const r = tyStep(c, "call"); return c === "VoidFunction" || c.startsWith("()") && r !== undefined && tyClean(r) === "void"; }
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
/** An integer written out (`1`, `-1`). The crate's `int_literal`. */
function intLiteral(e: Expr): number | undefined {
  if (e.k === "lit" && typeof e.v === "number" && Number.isInteger(e.v) && Math.abs(e.v) < 1e9) return e.v;
  if (e.k === "un" && e.op === "-") { const v = intLiteral(e.e); return v === undefined ? undefined : -v; }
  return undefined;
}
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

/** G7: whether evaluating `e` surely awaits the promise the local `name` holds — not in a branch, a short-circuited side,
 *  a `catch` alternative or a closure. */
function awaitsLocal(e: Expr, name: string): boolean {
  switch (e.k) {
    case "await": return answersLocal(e.e, name) || awaitsLocal(e.e, name);
    case "fn": return false;
    case "if": return awaitsLocal(e.c, name) || (awaitsLocal(e.t, name) && awaitsLocal(e.f, name));
    case "bin": return e.op === "&&" || e.op === "||" || e.op === "??" ? awaitsLocal(e.l, name) || (rightRuns(e.op, e.l) && awaitsLocal(e.r, name)) : awaitsLocal(e.l, name) || awaitsLocal(e.r, name);
    case "catch": return awaitsLocal(e.e, name);
    default: return subExprs(e).some(x => awaitsLocal(x, name));
  }
}
/** G7: whether `e` answers what the local `name` holds, handing it on (`let q = p`, `return p`, a statement — checked there). */
function answersLocal(e: Expr, name: string): boolean {
  if (e.k === "id") return e.name === name;
  if (e.k === "if") return answersLocal(e.t, name) && answersLocal(e.f, name);
  // A promise is truthy and non-null. Only || and ?? retain a promise on the left; a literal left side that surely runs
  // the right one (`true && p`, `false || p`, `null ?? p`) answers it
  if (e.k === "bin" && (e.op === "&&" || e.op === "||" || e.op === "??")) return (e.op !== "&&" && answersLocal(e.l, name)) || (rightRuns(e.op, e.l) && answersLocal(e.r, name));
  return false;
}
/** G7: whether `l op r` surely evaluates r and answers it: a literal left side that `&&` passes (truthy), `||` passes
 *  (falsy) or `??` passes (nullish). Any other left side may skip r. */
function rightRuns(op: string, l: Expr): boolean {
  if (l.k !== "lit" || typeof l.v === "bigint" || (typeof l.v === "object" && l.v !== null)) return false;
  return op === "&&" ? !!l.v : op === "||" ? !l.v : op === "??" ? l.v === null || l.v === undefined : false;
}
/** G7: the promise the local `name` holds, followed through `ss` (what follows its `let`): [unhandled where `ss` falls
 *  through (undefined: it never does), some path leaves it unhandled — a `return`, a `throw` or a `let` that shadows it].
 *  It is handled where it is surely awaited, returned or handed on (another local, a statement: each checked in turn). */
type Flow = { held: boolean; caught: boolean; threw: boolean };   // held: AC-1o; caught: a `try` around takes every failure; threw: a wait there can fail before it is handled
/** Whether a `catch`'s alternative can fail in its turn. */
const mayThrow = (e: Expr): boolean => e.k !== "fn" && (e.k === "throw" || e.k === "call" || e.k === "await" || subExprs(e).some(mayThrow));
function promiseFlow(ss: Stmt[], name: string, at: Flow): [boolean | undefined, boolean] {
  let drop = false;
  const sure = (e: Expr) => awaitsLocal(e, name);
  const settle = (fall: boolean | undefined): [boolean | undefined, boolean] | undefined => fall === undefined ? [undefined, drop] : fall ? undefined : [false, drop];
  for (const s of ss) {
    switch (s.k) {
      case "let": case "expr": {
        if (answersLocal(s.e, name) || sure(s.e)) return [false, drop];
        if (s.k === "let" && s.name === name) return [undefined, true];
        // While this run is suspended a promise the body does not hold may reject unobserved. One it holds is only left
        // where that wait fails and ends the body (AC-1o).
        const operand = s.e.k === "catch" ? s.e.e : s.e;
        if (operand.k === "await" && !(at.held && s.e.k === "catch" && !s.e.classes && !mayThrow(s.e.alt))) {
          if (!at.held || !at.caught) return [undefined, true];
          at.threw = true;
        }
        break;
      }
      case "write": case "optimistic": if (sure(s.e) || s.target.path.some(p => typeof p !== "string" && sure(p))) return [false, drop]; break;
      case "return": return [undefined, drop || !(s.e && (answersLocal(s.e, name) || sure(s.e)))];
      case "throw": return [undefined, drop || !sure(s.e)];
      case "sif": {
        if (sure(s.c)) return [false, drop];
        const [t, dt] = promiseFlow(s.t, name, at), [f, df] = promiseFlow(s.f, name, at);
        drop ||= dt || df;
        const r = settle(t === undefined ? f : f === undefined ? t : t || f); if (r) return r;
        break;
      }
      case "for": if (sure(s.e)) return [false, drop]; if (s.name !== name) drop ||= promiseFlow(s.body, name, at)[1]; break;   // the body may not run
      case "try": {
        const all = s.handler && !s.catchClasses && s.catchName !== name, tried = { held: at.held, caught: !!all, threw: false };
        const [b, db] = promiseFlow(s.body, name, tried); drop ||= db;
        let fall = b;
        if (s.handler && (b !== false || tried.threw)) {                                                    // entered with it unhandled
          const [h, dh] = s.catchName === name ? [true, false] : promiseFlow(s.handler, name, at); drop ||= dh;
          fall = b === undefined ? h : h === undefined ? b : b || h;
        }
        if (s.fin && fall === true) { const [fi, dfi] = promiseFlow(s.fin, name, at); drop ||= dfi; fall = fi; }
        const r = settle(fall); if (r) return r;
        break;
      }
      default: break;                                                                       // a nested action is its own
    }
  }
  return [true, drop];
}
/** G7: the expressions a body's `return` statements answer (not those of nested arrows), each with the `let` locals
 *  visible where it stands, in order: those of the blocks around it, before it — a `let` in a sibling branch is not. */
function returnedScoped(ss: Stmt[], vis: [string, Expr][], out: [Expr, [string, Expr][]][]): [Expr, [string, Expr][]][] {
  const v = [...vis];
  for (const s of ss) {
    if (s.k === "let") v.push([s.name, s.e]);
    else if (s.k === "return" && s.e) out.push([s.e, [...v]]);
    else if (s.k === "sif") { returnedScoped(s.t, v, out); returnedScoped(s.f, v, out); }
    else if (s.k === "for" || s.k === "action") returnedScoped(s.body, v, out);
    else if (s.k === "try") { returnedScoped(s.body, v, out); if (s.handler) returnedScoped(s.handler, v, out); if (s.fin) returnedScoped(s.fin, v, out); }
  }
  return out;
}

/** R-f-6 (2026-12-14): a write's value joined into an exported source's summary at the path written (`*` every field). */
function movedFailures(current: V.Value, answer: V.Value): V.Value | undefined {
  const rejects = answer.effect === "action" ? answer.rejects?.filter(k => !current.rejects?.includes(k)) : undefined;
  const fields: [string, V.Value][] = [];
  for (const [key, child] of answer.fields ?? []) {
    const old = current.fields?.find(([k]) => k === key);
    const delta = old && movedFailures(old[1], child);
    if (delta) fields.push([key, delta]);
  }
  if (!rejects?.length && !fields.length) return;
  return { ...(rejects?.length && { effect: "action" as const, rejects, ...(answer.awaits && { awaits: true as const }) }), ...(fields.length && { fields }) };
}
/** The write key of a function the checker cannot follow (C-3): it may write any source. The crate's \`held::ANY_WRITE\`. */
const ANY_WRITE = "*";
/** Words of a declared type that name plain data (\`dataType\`; the crate's \`DATA_WORDS\`). */
const DATA_WORDS = new Set(["string", "number", "boolean", "null", "undefined", "true", "false", "bigint", "symbol", "never", "void",
  "readonly", "Array", "ReadonlyArray", "Record", "Date", "Map", "Set", "ReadonlyMap", "ReadonlySet"]);
/** What a parameter may hold, by mention: \`flat\`, whole and at every path, to the depth a call's path is read (an item of a
 *  list given, a field of it). The crate's \`held::everywhere\`. */
function everywhere(flat: V.Value): V.Value {
  if (V.empty(flat)) return flat;
  const { fields: _fields, ...top } = flat;
  let out: V.Value = top;
  for (let i = 0; i < V.DEEPEST; i++) out = { ...top, fields: [["*", out]] };
  return out;
}
/** A value whose parameter places are not given here (a callable's that is not the part's, past the substitution): each is
 *  opaque where it stands (a field, an answer), and nothing else is. \`depth\`: how many closures in the value stands (a place
 *  \`depth\` or more levels out is the part's; one nearer is a closure's own, given when it is called). */
function opaqueArgs(v: V.Value, depth: number): V.Value {
  const out: V.Value = { ...v };
  if (v.args) {
    const kept = v.args.filter(a => a[0] < depth);
    if (kept.length < v.args.length) { out.opaque = true; delete out.checked; }
    if (kept.length) out.args = kept; else delete out.args;
  }
  if (v.runs) out.runs = V.mapRuns(v.runs, ([t, a, m]) => [opaqueArgs(t, depth), V.mapActuals(a, x => opaqueArgs(x, depth)), m]);
  if (v.answers) out.answers = v.answers.map(([t, a, p, w]) => [opaqueArgs(t, depth), V.mapActuals(a, x => opaqueArgs(x, depth)), p, w]);
  if (v.fields) out.fields = v.fields.map(([k, f]) => [k, opaqueArgs(f, depth)]);
  if (v.result) out.result = opaqueArgs(v.result, depth + 1);
  return out;
}
/** Structural equality of two values, whatever the order of their keys (the crate's \`PartialEq\`). */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every(k => k === "inputs" && x[k] && y[k] ? V.sameInputs(x[k] as [Region, string[]][], y[k] as [Region, string[]][]) : sameValue(x[k], y[k]));
}
/** IO-2: how an expression written where a value is stored stands for a parameter: whole, inside a closure, or some other way. */
type Stands = "whole" | "called" | "below";
/** A function handed over: the argument and the part of it stored, where, and the text and line of the call. */
type Handed = { e: Expr; env: Env; part: string[]; to: string[]; by: Expr; line: number };
const pathCmp = (a: string[], b: string[]): number => V.atCmp(V.mkAt(0, a), V.mkAt(0, b));
const storeCmp = ([a, p]: [V.At, string[]], [b, q]: [V.At, string[]]): number => V.atCmp(a, b) || pathCmp(p, q);
/** Two paths alike as far as both go: each step the same or any key. */
const storeAlong = (a: string[], b: string[]): boolean => a.slice(0, b.length).every((k, i) => k === b[i] || k === "*" || b[i] === "*");
/** `path` met by a read of `whole`: each step the same or any key (`*`), and nothing left over but below an open end. */
function storeMeets(path: string[], open: boolean, whole: string[]): boolean {
  const [at, any] = V.splitAll(whole);
  return storeAlong(path, at) && (path.length === at.length || (path.length > at.length ? any : open || ["call", "apply", "bind"].includes(at[path.length])));
}
/** Where a part is stored, and how what stands there holds it: `()` calls any of it, `**` it is somewhere below. */
function storeEnd(to: string[], least = 2): [string[], string | undefined] {
  const last = to[to.length - 1];
  return to.length >= least && (last === V.ANSWER || last === V.ALL) ? [to.slice(0, -1), last] : [to, undefined];
}
/** What is stored at `to` is stored as `stands` says there, at `rest` of the part. */
const storePlaced = (to: string[], rest: string[], stands: Stands): string[] =>
  to[0] === V.CALLED || storeEnd(to)[1] !== undefined ? to : [...to, ...rest, ...(stands === "called" ? [V.ANSWER] : stands === "below" ? [V.ALL] : [])];
/** What a source is named in a message: `cb`, `items.render`. */
const storeName = (to: string[]): string => [to[0].split(/[#.]/).pop()!, ...to.slice(1).filter(k => !["*", "**", "()"].includes(k))].join(".");
/** The effect of calling each part of a value, by its path. */
function storeEffects(v: V.Value, at: string[], out: [string[], "action" | "io"][]): void {
  const { fields: _, ...own } = v, effect = V.invoke(own, [], "sync").effects.effect;
  if (effect) out.push([at, effect]);
  if (at.length < V.DEEPEST) for (const [k, f] of V.members(v)) storeEffects(f, [...at, k], out);
}
function joinWritten(v: V.Value, path: string[], w: V.Value): V.Value {
  if (!path.length) return V.joinAlternatives(v, w);
  const [k, ...rest] = path;
  const fields = v.fields ?? [];
  if (k === "*") return { ...v, fields: fields.map(([n, f]) => [n, joinWritten(f, rest, w)] as [string, V.Value]) };
  const i = fields.findIndex(([n]) => n === k);
  return { ...v, fields: i < 0 ? [...fields, [k, joinWritten({}, rest, w)]] : fields.map((f, j) => j === i ? [f[0], joinWritten(f[1], rest, w)] as [string, V.Value] : f) };
}
