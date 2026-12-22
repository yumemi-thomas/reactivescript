// Where an expression stands, and which lists a function owns (spec/14-analysis.md §9.2). Both are read from the syntax alone,
// before any inference: the rules that use them (R-f-6a, W-1b, R-io-5a) restrict where a function that can reject, a change in
// place or an adapter may be written, so that the value summary need not follow every way JavaScript has of moving them.
// The crate's compiler/src/uses.rs is the same walk, in the same order.
import type { Decl, Expr, Markup, Program, Stmt } from "./ast.ts";
import { tyMembers, tyStep } from "./check.ts";
import { typeParamList } from "./shapes.ts";

type Call = Extract<Expr, { k: "call" }>;
/** What a function frame is keyed by: a closure's expression, or a fn's, an action's or a server function's declaration. */
export type Frame = Expr | Decl;
/** Where an expression stands. The arms of a `?:` and the answers of `&&`, `||` and `??` stand where the whole does. */
export type Use =
  | { k: "callee"; call: Call }                              // `f(…)`
  | { k: "given"; call: Call; i: number; path: string[] }    // an argument, or a field of a literal written as one ("()": what a closure written there answers)
  | { k: "attr" }                                            // an attribute: its component's or element's own contract
  | { k: "object"; p?: string }                              // what a field or a method (p) is read from
  | { k: "test" }                                            // its truth, or its identity
  | { k: "await" }
  | { k: "statement" }
  | { k: "spread"; in?: Use; but?: string[] }                // its items are copied; in: where the record stands its fields are copied into, those (but) written after it apart
  | { k: "items"; in: Use }                                  // its items are copied into the list that stands at `in`
  | { k: "field"; key: string; in: Use }                     // a field of a record literal no call or attribute is given, or ("*") an item of the list `map` answers
  | { k: "answer"; frame: Frame; into?: Use }                // what a function answers; into: where a literal a closure answers stands, when the closure is an argument or an attribute
  | { k: "write" }                                           // written: a function is an updater (W-1a), a value is stored
  | { k: "value"; at: string; bound?: true };                // kept: an item, a source, a provision …; bound: an equation's or a local's, whose fields are still known by name
/** A list given to a call (argument i), and what a message says of it. */
export type Lent = { why: string; to?: [Call, number] };
export type Uses = {
  at: Map<Expr, Use>;
  /** The occurrences of each frame's parameters, by position. */
  params: Map<Frame, Map<number, Expr[]>>;
  /** The parameter each of them is, and those a closure that may run later names. */
  paramAt: Map<Expr, [Frame, number]>;
  later: Set<Expr>;
  /** The calls written in a function's body, a component's own apart. */
  framed: Set<Call>;
  /** Which of a function's parameters is its rest one. */
  rests: Map<Frame, number>;
  /** The changes in place of a list its function owns, each with the method reads that must be a list's own for it to be one
   *  (`xs.slice()`, `rows.forEach(…)`); and why a local list is no longer its function's alone. */
  own: Map<Call, Expr[]>;
  shared: Map<Call, string>;
  /** The calls a list its function owns was given to before it changes it: the function's alone still if none of them keeps it. */
  lent: Map<Call, Lent[]>;
  /** What each parameter's function does with the list it is given there that may hold it after the call ends. */
  holds: Map<Frame, Map<number, Lent[]>>;
  /** The written type of a name, where it is named. */
  typed: Map<Expr, string>;
  /** The type a name of this module's stands for, one member at a time. */
  opened: (t: string | undefined) => string | undefined;
  foreign: Set<string>;
  /** The calls of a method named as a list's whose receiver is written with a type that is no list (`a: Animation`). */
  other: Set<Call>;
};

/** The fields JavaScript calls by itself: a conversion, an `await`. */
const IMPLICIT = new Set(["toString", "valueOf", "toJSON", "then"]);
/** The methods of a list that change it in place, and those of them that answer the list itself. */
export const CHANGES = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);
const ITSELF = new Set(["sort", "reverse", "fill", "copyWithin"]);
/** The methods that answer a new list. */
const COPIES = new Set(["slice", "concat", "map", "filter", "flat", "flatMap", "toSorted", "toReversed", "toSpliced", "with", "split", "splice"]);
/** The methods that run the closure they are given before they answer. */
export const RUNS = new Set(["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some", "sort", "toSorted"]);
/** The methods of a list that answer neither the list nor anything that reads it later. */
const READS = new Set(["at", "concat", "every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flat", "flatMap", "forEach", "includes", "indexOf", "join", "lastIndexOf", "map", "reduce", "reduceRight", "slice", "some", "toReversed", "toSorted", "toSpliced", "toString", "with"]);

/** TypeScript's own names for what may be a list. */
const MAYBE = new Set(["any", "unknown", "object", "Object", "NonNullable", "Readonly", "Required", "Partial", "Awaited", "Exclude", "Extract", "NoInfer", "Pick", "Omit", "Record", "Iterable", "IterableIterator", "ArrayLike", "ConcatArray", "Parameters", "ConstructorParameters", "ReturnType", "InstanceType", "ThisType", "PromiseLike"]);
/** The platform's functions that answer something new, and hold nothing they are given. */
const FORGETS = new Set(["JSON.stringify", "Array.from", "Array.isArray", "String", "Boolean", "structuredClone", "console.log", "console.warn", "console.error", "Math.max", "Math.min", "Object.keys"]);

/** A list's methods, by name. */
export const listMethod = (name: string): boolean => CHANGES.has(name) || READS.has(name) || COPIES.has(name);

/** A method read off a value, by name: `o.p`, or `o["p"]`. */
export const method = (f: Expr): { o: Expr; p: string } | undefined => f.k === "member" ? f : f.k === "index" && f.i.k === "lit" && typeof f.i.v === "string" ? { o: f.o, p: f.i.v } : undefined;

/** A call that runs the function it is given on a list's items, as its method's name says (or the prelude's `map`, `filter`,
 *  `every`): the list, the function, the positions of the item and of the list itself, and what a `reduce` starts from. */
export type Turns = { name: string; list: Expr; f: Expr; items: number[]; whole?: number; seed?: Expr };
export const turns = (f: Expr, args: Expr[]): Turns | undefined => {
  if (f.k === "id") return args.length >= 2 && (f.name === "map" || f.name === "filter" || f.name === "every") ? { name: f.name, list: args[0], f: args[1], items: [0], whole: 2 } : undefined;
  const m = method(f), g = args[0];
  if (!m || !g || !RUNS.has(m.p) || g.k === "spread") return undefined;
  const of = { name: m.p, list: m.o, f: g };
  return m.p === "reduce" || m.p === "reduceRight" ? { ...of, items: [1], whole: 3, seed: args[1] } : m.p === "sort" || m.p === "toSorted" ? { ...of, items: [0, 1] } : { ...of, items: [0], whole: 2 };
};

/** Whether an expression makes a list where it stands: a literal, or a copy of one. */
export const madeList = (e: Expr): boolean => {
  if (e.k !== "call") return e.k === "arr";
  const m = method(e.f);
  return !!m && (COPIES.has(m.p) || ITSELF.has(m.p)) && madeList(m.o);
};

/** Every alternative makes a new list if the named calls and methods
 *  below do, checked once their names are bound. */
export const fresh = (e: Expr, needs: Expr[]): boolean => {
  switch (e.k) {
    case "arr": return true;
    case "peek": return fresh(e.e, needs);
    case "if": return fresh(e.t, needs) && fresh(e.f, needs);
    case "bin": return (e.op === "||" || e.op === "??") && fresh(e.l, needs) && fresh(e.r, needs);
    case "call": {
      const m = method(e.f);
      if (e.f.k === "id" || m && COPIES.has(m.p)) { needs.push(e.f); return true; }
      return !!m && ITSELF.has(m.p) && fresh(m.o, needs);
    }
    default: return false;
  }
};

/** A list a `let` made, and what else holds it on a path that reaches here. turn: the `reduce` callback every turn of which
 *  is given it, and answers it. of: a parameter's, the function it is given to, which changes no list it did not make, and may
 *  keep it. */
type Own = { id: number; name: string; needs: Expr[]; turn?: Frame; of?: Frame };
type Shares = Map<Own, Lent[]>;
/** given: what stands for the list a parameter may be given; closure: a local closure, and how many scopes are around it;
 *  takes: how many parameters a function takes, a rest one counting as every one. */
type Name = { own?: Own; given?: Own; param?: [Frame, number]; type?: string; draft?: true; closure?: [Closure, number]; takes?: number; prelude?: string };
type Closure = Extract<Expr, { k: "fn" }>;
const takesOf = (e: Expr): number | undefined => e.k === "fn" ? e.rest ? Infinity : e.params.length : undefined;

export function usesOf(p: Program): Uses {
  // types as the module writes them: its own aliases, and the names it imports, which may stand for anything
  const aliases = new Map<string, string>(), foreign = new Set<string>();
  for (const d of p.decls) {
    if (d.k === "typedecl") { const m = /^(?:type\s+[\w$]+\s*=\s*|interface\s+[\w$]+\s*(?=\{))([\s\S]*)$/.exec(d.text ?? ""); if (m) aliases.set(d.name, m[1].trim().replace(/;$/, "")); else foreign.add(d.name); }
    if (d.k === "import") for (const { alias } of d.names) foreign.add(alias);
  }
  // a local closure that is only called, where it was made, does what it does at each call: walked there, once the first walk
  // has seen every mention of it
  const kept = new Set<Expr>();
  let uses = walk(p, aliases, foreign, kept, false);
  if (uses.shared.size) uses = walk(p, aliases, foreign, kept, true);
  for (const [f, ps] of uses.params) for (const [i, xs] of ps) for (const x of xs) uses.paramAt.set(x, [f, i]);
  return uses;
}

/** kept: the local closures that are more than called where they were made, as the first of two walks finds them. */
function walk(p: Program, aliases: Map<string, string>, foreign: Set<string>, kept: Set<Expr>, again: boolean): Uses {
  const scopes: { names: Map<string, Name>; frame: boolean; inline: boolean }[] = [];
  /** The local closures being walked: where they are made, or where they are called. */
  const inside: Expr[] = [];
  let shares: Shares = new Map();
  const within = <T>(names: Map<string, Name>, frame: boolean, inline: boolean, f: () => T): T => { scopes.push({ names, frame, inline }); try { return f(); } finally { scopes.pop(); } };
  // a name: what it is, and whether a closure that runs later stands between it and here
  const look = (name: string): { n: Name; captured: boolean } | undefined => {
    let captured = false;
    for (let i = scopes.length - 1; i >= 0; i--) {
      const n = scopes[i].names.get(name);
      if (n) return { n, captured };
      if (scopes[i].frame && !scopes[i].inline) captured = true;
    }
    return undefined;
  };
  const typed = (type: string | undefined): Name => type === undefined ? {} : { type };
  const generics: ReturnType<typeof typeParamList> = [];
  const opened = (t: string | undefined): string | undefined => {
    const bound = generics.findLast(([n]) => n === t);
    if (bound) t = bound[1] ?? "unknown";
    for (let i = 0; t !== undefined && i < 8; i++) { const ms: string[] = tyMembers(t, true); const to: string | undefined = ms.length === 1 ? aliases.get(ms[0]) : undefined; if (to === undefined) return ms.length === 1 ? ms[0] : t; t = to; }
    return t;
  };
  const uses: Uses = { at: new Map(), params: new Map(), paramAt: new Map(), later: new Set(), framed: new Set(), rests: new Map(), own: new Map(), shared: new Map(), lent: new Map(), holds: new Map(), typed: new Map(), opened, foreign, other: new Set() };
  const typeOf = (e: Expr): string | undefined => {
    const step = (o: Expr, s: Parameters<typeof tyStep>[1]) => { const t = opened(typeOf(o)); return t === undefined || t === "any" || t === "unknown" ? t : tyStep(t, s); };
    switch (e.k) {
      case "id": return look(e.name)?.n.type;
      case "member": return step(e.o, { field: e.p });
      case "index": return step(e.o, "elem");
      case "call": return step(e.f, "call");
      default: return undefined;
    }
  };
  /** Whether a written type is surely no list: a record, a function, or a name of the platform's (`Animation`, `Map<K, V>`). */
  const noList = (t: string | undefined): boolean => t !== undefined && tyMembers(t, true).every(m => {
    m = opened(m) ?? m;
    if (tyMembers(m, true).length > 1) return noList(m);
    const name = /^([A-Za-z_$][\w$]*)\s*(<|$)/.exec(m)?.[1];
    return name !== undefined ? !foreign.has(name) && !aliases.has(name) && !generics.some(([n]) => n === name) && !/Array$/.test(name) && !MAYBE.has(name) : /^\{[\s\S]*\}$/.test(m) || tyStep(m, "call") !== undefined;
  });
  const generic = <T>(tparams: string | undefined, f: () => T): T => { const n = generics.length; if (tparams) generics.push(...typeParamList(tparams)); try { return f(); } finally { generics.length = n; } };
  const elem = (xs: Expr) => { const t = opened(typeOf(xs)); return t === undefined ? undefined : tyStep(t, "elem"); };
  const drafted = (e: Expr): boolean => e.k === "id" ? !!look(e.name)?.n.draft : e.k === "member" || e.k === "index" ? drafted(e.o) : e.k === "call" && (e.f.k === "member" || e.f.k === "index") && drafted(e.f.o);
  let made = 0;
  const share = (o: Own, why: string) => lend(o, { why });
  /** The first that surely shares it says why; before it, each call it was given to once. */
  const lend = (o: Own, by: Lent) => {
    let held = shares.get(o); if (!held) shares.set(o, held = []);
    if (!held.some(x => !x.to || (by.to && x.to[0] === by.to[0] && x.to[1] === by.to[1]))) held.push(by);
  };
  const join = (held: Shares) => { for (const [o, xs] of held) for (const x of xs) lend(o, x); };
  const copied = (): Shares => new Map([...shares].map(([o, xs]) => [o, [...xs]]));
  const nameOf = (f: Expr): string => f.k === "id" ? f.name : f.k === "member" ? (f.o.k === "id" || f.o.k === "member" ? nameOf(f.o) + "." : "") + f.p : "a function";
  /** The local list `e` names, when this function owns it. */
  const local = (e: Expr): Own | undefined => { const r = e.k === "id" ? look(e.name) : undefined; return r && !r.captured ? r.n.own ?? r.n.given : undefined; };
  /** Where the parts of a literal standing at `use` are read: the call or the attribute it is written for, or the record it makes. */
  const into = (use: Use): Use | undefined => use.k === "given" || use.k === "attr" || use.k === "field" ? use : use.k === "answer" ? use.into : undefined;
  const below = (use: Use, key: string): Use => use.k === "given" ? { ...use, path: [...use.path, key] } : use.k === "field" || use.k === "answer" || (use.k === "value" && use.bound) ? { k: "field", key, in: use } : use;
  const whole = (use: Use): Use => use.k === "answer" && use.into ? use.into : use;
  const expr = (e: Expr, use: Use): void => {
    uses.at.set(e, use);
    const value = (x: Expr, at: string) => expr(x, { k: "value", at });
    const test = (x: Expr) => expr(x, { k: "test" });
    switch (e.k) {
      case "lit": case "use": case "stylemap": return;
      case "pre": if (e.init) value(e.init, "a previous value"); return;
      case "id": {
        const r = look(e.name);
        if (!r) return;
        const { n, captured } = r;
        if (n.param) {
          const [frame, i] = n.param;
          let m = uses.params.get(frame); if (!m) uses.params.set(frame, m = new Map());
          const xs = m.get(i) ?? []; if (!xs.includes(e)) xs.push(e); m.set(i, xs);
          if (captured) uses.later.add(e);
        }
        if (n.closure && (captured || use.k !== "callee")) kept.add(n.closure[0]);
        if (n.type !== undefined) uses.typed.set(e, n.type);
        const o = n.own ?? n.given;
        if (!o) return;
        if (captured) share(o, "a closure that may run later holds it");
        else if (use.k === "given") {
          const name = nameOf(use.call.f);
          if (!look(name.split(".")[0]) && !foreign.has(name) && (FORGETS.has(name) || (!use.path.length && (name === "str" || name === "len")))) return;
          lend(o, { why: `${name}(…) was given it`, ...(!use.path.length && { to: [use.call, use.i] as [Call, number] }) });
        }
        else if (use.k === "await") share(o, "an `await` answers it");
        else if (use.k === "value") share(o, `${use.at} holds it`);
        else if (use.k === "write") share(o, "a write stored it");
        else if (use.k === "attr") share(o, "an attribute was given it");
        else if (use.k === "field") share(o, "a record holds it");
        else if (use.k === "answer" && o.of === use.frame) share(o, "its answer is it");
        else if (use.k === "answer" && use.into && use.frame !== o.turn && scopes.some(c => c.inline)) share(o, "a callback answers it");
        return;
      }
      case "member": expr(e.o, { k: "object", p: e.p }); return;
      case "index": expr(e.o, { k: "object", p: method(e)?.p }); test(e.i); return;
      case "un": test(e.e); return;
      case "peek": case "latest": case "pending": expr(e.e, use); return;
      case "await":
        // what follows it may run after its caller went on
        for (const f of inside) kept.add(f);
        expr(e.e, { k: "await" }); if (e.init) value(e.init, "a first value"); return;
      case "catch": expr(e.e, use); within(new Map(e.name ? [[e.name, {}]] : []), false, true, () => expr(e.alt, use)); return;
      case "throw": value(e.e, "a failure"); return;
      case "tpl": for (const x of e.parts) if (typeof x !== "string") test(x); return;
      case "if": test(e.c); expr(e.t, use); expr(e.f, use); return;
      case "bin":
        if (e.op === "||" || e.op === "??") { expr(e.l, use); expr(e.r, use); }
        else if (e.op === "&&") { test(e.l); expr(e.r, use); }
        else { test(e.l); test(e.r); }
        return;
      case "spread": expr(e.e, { k: "spread" }); return;
      case "omit": expr(e.e, { k: "object" }); return;
      case "arr": { const to = into(use)?.k === "field" ? undefined : into(use); e.items.forEach((x, i) => x.k === "spread" ? (uses.at.set(x, { k: "items", in: use }), expr(x.e, { k: "items", in: use })) : to ? expr(x, below(to, String(i))) : value(x, "a list")); return; }
      case "rec": {
        const to = whole(use);
        for (const [i, f] of e.fields.entries()) {
          if ("spread" in f) { expr(f.spread, { k: "spread", in: to, but: e.fields.slice(i + 1).flatMap(g => "spread" in g || g.computed ? [] : [g.key]) }); continue; }
          if (f.computed) test(f.computed);
          // what JavaScript calls by itself, and a key read from a module, are no fields of the program's
          if (!f.computed && IMPLICIT.has(f.key)) value(f.v, `the field \`${f.key}\`, which JavaScript calls by itself,`);
          else if (f.computed && to.k !== "given" && to.k !== "attr") value(f.v, "a computed field");
          else { const u = below(to, f.computed ? "*" : f.key); expr(f.v, u === to && to.k !== "attr" ? { k: "value", at: `the field \`${f.key}\` of a record` } : u); }
        }
        return;
      }
      case "fn": closure(e, use, false); return;
      case "serverfn": frame(e, e.params, e.ptypes, false, () => stmts(e.body, { k: "answer", frame: e })); return;
      case "draft": expr(e.seed, { k: "test" }); within(new Map<string, Name>([["d", { draft: true }]]), false, true, () => stmts(e.body, use)); return;
      case "call": call(e); return;
    }
  };
  const frame = (key: Frame, params: string[], types: (string | undefined)[] | undefined, inline: boolean, body: () => void) => {
    const names = params.map((_, i) => param(key, i, types?.[i]));
    given(key, names, () => within(new Map(params.map((p, i): [string, Name] => [p, names[i]])), true, inline, body));
  };
  const param = (key: Frame, i: number, type: string | undefined): Name => ({ param: [key, i], ...typed(type), given: { id: made + i, name: "", needs: [], of: key } });
  /** The body of a function whose parameters `param` named, and what it does with the lists it is given. */
  const given = (key: Frame, names: Name[], body: () => void) => {
    made += names.length;
    body();
    uses.holds.set(key, new Map(names.map((n, i) => { const held = shares.get(n.given!) ?? []; shares.delete(n.given!); return [i, held]; })));
  };
  const closure = (e: Closure, use: Use, inline: boolean, item?: Use, own?: Own) => {
    // a closure written as an argument: a record it answers is still what the call is given (`useQuery(() => ({ queryFn: f }))`)
    const to = into(use), answer: Use = { k: "answer", frame: e, ...(item ? { into: item } : to && to.k !== "field" && { into: below(to, "()") }) };
    const body = () => frame(e, e.params, e.ptypes, inline, () => {
      if (own) scopes[scopes.length - 1].names.set(e.params[0], { param: [e, 0], own });
      if (e.stmts) stmts(e.stmts, answer); else expr(e.body, answer);
    });
    if (e.rest) uses.rests.set(e, e.params.length - 1);
    if (inline) { body(); return; }
    const before = copied(); body(); const held = shares; shares = before;   // what it holds is shared from here; what it does is not done yet
    join(held);
  };
  const call = (e: Call) => {
    const f = e.f, m = method(f);
    const bound = f.k === "id" ? look(f.name) : undefined;
    const id = bound ? bound.n.prelude : f.k === "id" ? f.name : undefined;
    const prelude = id && ["map", "filter", "every", "indexOf"].includes(id) ? id : undefined;
    const list = m ? local(m.o) : prelude && e.args[0] ? local(e.args[0]) : undefined;
    if (!m && f.k === "index") {
      const xs = local(f.o); if (xs) share(xs, "a call through a computed key may answer it or keep it");
    }
    const own = list && !list.of && m && CHANGES.has(m.p) ? list : undefined;
    expr(f, { k: "callee", call: e });
    if (m && (RUNS.has(m.p) || COPIES.has(m.p))) {
      const t = opened(typeOf(m.o)); if (t !== undefined) uses.typed.set(m.o, t);
    }
    if (scopes.some(c => c.frame)) uses.framed.add(e);
    const runs = m ? RUNS.has(m.p) : !!prelude, callback = prelude ? 1 : 0;
    // a local closure, called where it was made
    const c = again && f.k === "id" ? look(f.name)?.n.closure : undefined;
    if (c && !kept.has(c[0]) && !inside.includes(c[0])) {
      const around = scopes.splice(c[1]);
      inside.push(c[0]); closure(c[0], uses.at.get(c[0])!, true); inside.pop();
      scopes.push(...around);
    }
    if (list && m && !own && !READS.has(m.p) && !(CHANGES.has(m!.p) && !ITSELF.has(m!.p))) share(list, `${m!.p}(…) answers it or reads it later`);
    const name = m?.p ?? prelude ?? "", last = name.startsWith("reduce") ? 3 : 2;
    e.args.forEach((a, i) => {
      if (a.k === "fn" && (runs && i === callback || f.k === "fn")) {
        uses.at.set(a, { k: "given", call: e, i, path: [] });
        // its last parameter may be the list itself
        if (list && (a.rest || a.params.length > last)) share(list, "a callback's last parameter names it");
        const needs = runs && m ? [f] : [];
        const item: Use | undefined = name === "map" ? { k: "field", key: "*", in: whole(uses.at.get(e)!) } : undefined;
        const seed: Expr[] = [];
        const acc: Own | undefined = i === 0 && name.startsWith("reduce") && gathers(a, e.args[1], seed) ? { id: made++, name: a.params[0], needs: seed, turn: a } : undefined;
        twice(() => inlined(needs, () => closure(a, { k: "given", call: e, i, path: [] }, true, item, acc)));
      } else if (a.k === "spread") expr(a, { k: "spread" });
      else {
        // a function named as the callback: one this module declares says how many parameters it takes
        if (list && runs && i === callback) {
          const r = a.k === "id" ? look(a.name) : undefined;
          const known = a.k === "id" ? r ? r.n.takes : ["String", "Number", "Boolean", "str"].includes(a.name) ? 1 : undefined : a.k === "lit" ? 0 : undefined;
          if (known === undefined || known > last) share(list, `${name}(…) hands it to ${nameOf(a)}, as a last argument`);
        }
        expr(a, { k: "given", call: e, i, path: [] });
      }
    });
    if (m && CHANGES.has(m.p)) {
      // a closure's body, walked at each call of it: what one call may not change, none may
      if (inside.length && uses.shared.has(e)) return;
      const needs: Expr[] = [];
      uses.own.delete(e); uses.shared.delete(e); uses.lent.delete(e);
      if (drafted(m.o)) uses.own.set(e, []);
      else if (noList(typeOf(m.o))) uses.other.add(e);
      else if (own) {
        const held = (shares.get(own) ?? []).map(x => ({ ...x, why: `\`${own.name}\` is not this function's alone here: ${x.why}` })), sure = held.find(x => !x.to);
        if (sure) uses.shared.set(e, sure.why);
        else { uses.own.set(e, [...own.needs, ...pending.flat()]); if (held.length) uses.lent.set(e, held); }
      }
      else if (fresh(m.o, needs)) uses.own.set(e, needs);
      else if (m.o.k === "id") { const r = look(m.o.name); if (r?.captured && r.n.own) uses.shared.set(e, `\`${m.o.name}\` is another function's: this closure may run after it ended`); }
      if (own && ITSELF.has(m.p)) { const u = uses.at.get(e)!; if (u.k !== "statement" && u.k !== "object" && u.k !== "test") share(own, `${m.p}(…) answers it`); }
    }
  };
  /** `xs.reduce((acc, x) => { acc.push(x); return acc }, [])`: every turn is given the list the first one was. */
  const gathers = (a: Extract<Expr, { k: "fn" }>, seed: Expr | undefined, needs: Expr[]): boolean => {
    const acc = a.params[0]; if (!seed || acc === undefined || !fresh(seed, needs)) return false;
    const it = (x: Expr): boolean => x.k === "id" ? x.name === acc : x.k === "if" ? it(x.t) && it(x.f) : x.k === "arr" || (x.k === "call" && x.f.k === "member" && ITSELF.has(x.f.p) && it(x.f.o));
    const out = (ss: Stmt[]): boolean => ss.every(s => s.k === "return" ? !!s.e && it(s.e) : s.k === "sif" ? out(s.t) && out(s.f) : s.k === "for" ? out(s.body) : s.k === "try" ? out(s.body) && out(s.handler ?? []) && out(s.fin ?? []) : s.k !== "let" || s.name !== acc);
    return a.stmts ? out(a.stmts) : it(a.body);
  };
  /** The method reads that must run their closure at once for what it changes to be changed here. */
  const pending: Expr[][] = [];
  const inlined = (needs: Expr[], f: () => void) => { pending.push(needs); try { f(); } finally { pending.pop(); } };
  /** Code that may run again: what a turn shares of the lists made before it is shared for the next turn. */
  const twice = (f: () => void) => {
    const before = made, count = () => [...shares].reduce((n, [o, xs]) => o.id < before ? n + xs.length : n, 0), n = count();
    f(); if (count() !== n) f();
  };
  /** Whether a block surely leaves its function. */
  const leaves = (ss: Stmt[]): boolean => ss.some(s => s.k === "return" || s.k === "throw" || (s.k === "sif" && leaves(s.t) && leaves(s.f)));
  const stmts = (ss: Stmt[], answer: Use): void => within(new Map(), false, true, () => {
    const names = scopes[scopes.length - 1].names;
    for (const s of ss) switch (s.k) {
      case "let": {
        const needs: Expr[] = [];
        const at: Use = { k: "value", at: `the local \`${s.name}\``, bound: true };
        if (s.e.k === "fn") { uses.at.set(s.e, at); inside.push(s.e); closure(s.e, at, again && !kept.has(s.e)); inside.pop(); }
        else expr(s.e, at);
        names.set(s.name, { ...(fresh(s.e, needs) && { own: { id: made++, name: s.name, needs } }), ...typed(s.type ?? typeOf(s.e)), ...(s.e.k === "fn" && { closure: [s.e, scopes.length] as [Closure, number] }), takes: takesOf(s.e) });
        break;
      }
      case "expr": expr(s.e, { k: "statement" }); break;
      case "throw": expr(s.e, { k: "value", at: "a failure" }); break;
      case "return": if (s.e) expr(s.e, answer); break;
      case "write": case "optimistic": for (const p of s.target.path) if (typeof p !== "string") expr(p, { k: "test" }); expr(s.e, { k: "write" }); break;
      case "sif": {
        expr(s.c, { k: "test" });
        const before = copied();
        stmts(s.t, answer); const a = leaves(s.t) ? before : shares;
        shares = new Map([...before].map(([o, xs]) => [o, [...xs]]));
        stmts(s.f, answer); if (leaves(s.f)) shares = new Map([...before].map(([o, xs]) => [o, [...xs]]));
        join(a);
        break;
      }
      case "for": expr(s.e, { k: "test" }); twice(() => within(new Map([[s.name, typed(elem(s.e))]]), false, true, () => stmts(s.body, answer))); break;
      case "try": stmts(s.body, answer); if (s.handler) within(new Map(s.catchName ? [[s.catchName, {}]] : []), false, true, () => stmts(s.handler!, answer)); if (s.fin) stmts(s.fin, answer); break;
      case "action": stmts(s.body, { k: "statement" }); break;
      case "refresh": case "affects": break;
    }
  });
  const decls = (ds: Decl[]): void => {
    // a function the block declares, whatever stands before it
    for (const d of ds) {
      if (d.k === "import" && !d.typeOnly && !d.reexport) for (const n of d.names) {
        scopes[scopes.length - 1].names.set(n.alias, d.from === "./prelude" ? { prelude: n.name } : {});
      }
      const takes = d.k === "fn" ? d.params.some(q => q.rest) ? Infinity : d.params.length : d.k === "action" || d.k === "server" ? d.params.length : d.k === "eq" ? takesOf(d.e) : undefined;
      if (takes !== undefined && "name" in d) scopes[scopes.length - 1].names.set(d.name, { takes });
    }
    for (const d of ds) switch (d.k) {
      case "source": expr(d.init, { k: "value", at: `the source \`${d.name}\`` }); break;
      case "eq": expr(d.e, { k: "value", at: `the equation \`${d.name}\``, bound: true }); if (d.perRow) expr(d.perRow.xs, { k: "test" }); break;
      case "error": if (d.msg) within(new Map(d.params.map(n => [n, {}])), false, true, () => expr(d.msg!, { k: "test" })); break;
      case "effect": { for (const x of d.inputs) expr(x, { k: "value", at: "an effect's input" }); within(new Map(), true, false, () => stmts(d.body, { k: "answer", frame: d })); break; }
      case "fn": generic(d.tparams, () => {
        const rest = d.params.findIndex(q => q.rest); if (rest >= 0) uses.rests.set(d, rest);
        const names = d.params.map((q, i) => param(d, i, q.type));
        given(d, names, () => within(new Map(d.params.map((q, i): [string, Name] => [q.name, names[i]])), true, false, () => { decls(d.decls); expr(d.tail, { k: "answer", frame: d }); }));
      }); break;
      case "component": generic(d.tparams, () => within(new Map([[d.props, typed(d.propsType)]]), false, false, () => { decls(d.decls); markup(d.view); })); break;
      case "action": case "server": frame(d, d.params, d.ptypes, false, () => stmts(d.body, { k: "answer", frame: d })); break;
      case "provide": expr(d.e, { k: "value", at: `the context \`${d.name}\`` }); break;
      case "context": if (d.dflt) expr(d.dflt, { k: "value", at: `the context \`${d.name}\`` }); break;
      case "import": case "typedecl": break;
    }
  };
  const block = (ds: Decl[], ms: Markup[], names: string[] = []) => within(new Map(names.map(n => [n, {}])), false, true, () => { decls(ds); markup(ms); });
  const markup = (ms: Markup[]): void => {
    for (const m of ms) switch (m.k) {
      case "el": for (const a of m.attrs) expr(a.e, { k: "attr" }); markup(m.children); break;
      case "read": expr(m.e, { k: "value", at: "the view" }); break;
      case "mif": expr(m.c, { k: "test" }); block(m.tDecls, m.t); block(m.fDecls, m.f); break;
      case "mfor": expr(m.xs, { k: "test" }); block(m.decls, m.body, [m.name]); break;
      case "mview": block(m.decls, m.body, m.params); break;
      case "loading": if (m.on) expr(m.on, { k: "test" }); block([], m.fallback); block(m.decls, m.body); break;
      case "errored": block([], m.fallback, m.errName ? [m.errName] : []); block(m.decls, m.body); break;
      case "portal": if (m.to) expr(m.to, { k: "test" }); block(m.decls, m.body); break;
      case "text": case "style": break;
    }
  };
  within(new Map(), false, true, () => { decls(p.decls); markup(p.view); });
  return uses;
}
