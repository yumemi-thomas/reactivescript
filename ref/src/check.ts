// The checker: spec/08-constraints.md made executable. Runs over the AST before the interpreter.
// Every diagnostic is an error (CN-1a). Codes keep Solid's names where one exists (CN-1b); `rule`
// is the spec rule enforced. Names resolve lexically (a component body sees its declaration
// site, never its caller — RG-7a); provisions resolve through the static application tree (RG-7b).
import { HARNESS, stdPlatform, language, scalar, listOf, builtin, builtinMemberMissing, platformMethod, platformTarget, syncDispatch, wholeObject } from "./names.ts";
import type { Decl, Expr, Markup, Param, Program, Stmt } from "./ast.ts";
import { astJson, hasRegion, instantiates, instantiatesWhy, ownUses, usesNow, spanOf, SOURCES, SPANS, positions } from "./ast.ts";
import type { Diagnostic } from "./errors.ts";
import { styleScope } from "./style.ts";
import { childrenParam, fnText, expandType, otherMention, shown, shownIn, usedIn, typesOf, viewUses, viewNotShown, takesView, viewCtx, genericCtx, declaresViewFn, type ViewUses, type ModuleSet, type Shown, type Types } from "./modules.ts";
import { closes, splitTop, members, fieldName, EVERY_FIELD, fieldMarked, memberKey, memberSplit, fnParamsText, fnType, fieldRows, instance, isGenerated, isViewType, litJs, isRegexLit, type JsDecl, type Shape } from "./parse.ts";
import { misnested, misnestedInside, P_CLOSERS, P_SCOPE, EMPTY_SHAPE, USE, carriedBy, type Shape } from "./content.ts";
import { ModelBuilder, type Model, type RegionKind, type CompKind } from "./model.ts";
import { scopeFacts, scoped } from "./scope.ts";
import { addWrite, chain, copyText, ident, keeps, meets, merge, pathText as keptPath, readAfterWrite, replaced, unambiguous, wholeSpan, shapeOfType, shapeOfValue, step, stepsOf, structured, written, type Keep, type Shape as AShape, type Step } from "./aliased.ts";
import { actionJoins, actionWaits, awaitOrder, exprDeps, guessFacts, heldWord, inferredAction, ownNextWrites, runFindings, scalarType, stmtsAwait, triggerText, type RunOpts } from "./infer.ts";

/** MO-10i (closed 2026-11-22): what is called on a draft is a method of plain data, by name — an Array's, a Map's, a Set's,
 *  a string's or a number's. `DRAFT_CALLBACKS` are the ones that call a function they are given, now, with parts of the data. */
const DRAFT_METHODS = new Set([
  "push", "pop", "shift", "unshift", "splice", "reverse", "fill", "copyWithin", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat", "join", "flat", "keys", "values", "entries", "with", "toReversed", "toSpliced",
  "set", "get", "has", "add", "delete", "clear",
  "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
  "toFixed", "toPrecision", "toString", "toLocaleString", "valueOf", "hasOwnProperty",
]);
/** W2: an Array's methods that answer a list of some of the items it holds, as they are. */
const SAME_ITEMS = new Set(["filter", "toSorted", "toReversed", "slice", "concat", "reverse", "sort", "flat", "with", "toSpliced", "splice", "fill", "copyWithin", "values"]);
/** R-io-3d (2026-11-27): …that answer one of its items; that put what they are given among the items; and the methods of
 *  plain data that answer a primitive, nothing, or a list of primitives, whatever they are called on. A method that is in
 *  none of these lists answers a value that holds whatever it was called on or given held (`?`). */
const ITEM_OF = new Set(["at", "find", "findLast", "pop", "shift"]);
const GIVEN_ITEMS = new Set(["concat", "with", "toSpliced", "splice", "fill"]);
const ANSWERS_PLAIN = new Set(["push", "unshift", "includes", "indexOf", "lastIndexOf", "join", "keys", "has", "delete", "clear", "forEach", "findIndex", "findLastIndex", "some", "every",
  "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
  "toFixed", "toPrecision", "toString", "toLocaleString", "hasOwnProperty"]);
/** AC-1n (round G): the methods of plain data that only read what they are called on — a list's, a string's, a number's —
 *  so a call of one on a prop or a context's value is no write (`props.items.join(",")`). */
const READ_ONLY_METHODS = new Set(["includes", "indexOf", "lastIndexOf", "at", "slice", "concat", "join", "flat", "keys", "values", "entries", "with", "toReversed", "toSpliced", "toSorted", "get", "has",
  "forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "reduce", "reduceRight",
  "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
  "toFixed", "toPrecision", "toString", "toLocaleString", "valueOf", "hasOwnProperty"]);
/** A method of plain data, by name (MO-10i's lists): what a value of a shape that is not known is called with. */
const plainMethod = (m: string) => DRAFT_METHODS.has(m) || DRAFT_CALLBACKS.has(m);
/** W-1a: what a mutating method's change is, written as an updater of the array (`v => …`). */
const UPDATED: Record<string, string> = { push: "[...v, x]", unshift: "[x, ...v]", pop: "v.slice(0, -1)", shift: "v.slice(1)", sort: "v.toSorted(…)", reverse: "v.toReversed()", splice: "v.toSpliced(…)" };
const DRAFT_CALLBACKS = new Set(["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "reduce", "reduceRight", "sort", "toSorted"]);
/** W-1a (2026-11-29, N5): an Array's methods that answer a row of it, and those that answer a new list of its rows. */
const ROW_PICKS = new Set(["find", "findLast", "at"]);
const ROW_COPIES = new Set(["filter", "slice", "concat", "flat", "toSorted", "toReversed", "toSpliced", "with"]);
/** W-1a: an Array's methods that change it in place. */
const ARRAY_MUTATORS = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);
/** W-1a (2026-11-29): the methods that change a Map, a Set or a Date in place (and a WeakMap's, a WeakSet's). */
const BUILTIN_MUTATORS: Record<string, string[]> = { Map: ["set", "delete", "clear"], WeakMap: ["set", "delete"], Set: ["add", "delete", "clear"], WeakSet: ["add", "delete"], Date: ["setDate", "setFullYear", "setHours", "setMilliseconds", "setMinutes", "setMonth", "setSeconds", "setTime", "setUTCDate", "setUTCFullYear", "setUTCHours", "setUTCMilliseconds", "setUTCMinutes", "setUTCMonth", "setUTCSeconds", "setYear"] };
const BUILTIN_MUTATOR_NAMES = new Set(Object.values(BUILTIN_MUTATORS).flat());
/** The function of the language a name is, where it is mentioned (`names.ts`). */
/** MO-6g: a stand-in, or a name whose value is made from one — what a stand-in answers (`Router = createRouter(…)`), or a
 *  field of it — is a stand-in too: what it is is not known (the crate's `made_of_standin`). */
function madeOfStandin(s: Sym, depth = 0): boolean {
  if (s.standin) return true;
  let e = s.expr; const env = s.env; if (!e || !env) return false;
  for (;;) {
    if (e.k === "call") e = e.f; else if (e.k === "member" || e.k === "index") e = e.o; else if (e.k === "await") e = e.e;
    else if (e.k === "id") { const t = env.lookup(e.name); return depth < 8 && !!t && t !== s && madeOfStandin(t, depth + 1); }
    else return false;
  }
}
/** RG-4e: what is said of a function shown as a child (the same words in the crate's check.rs). */
const fnShown = (n: string) => `${n} is a function, shown as a child: Solid calls a function child as an accessor, with no argument — so \`{${n}}\` would show what \`${n}()\` answers, or fail — call it with what it takes, \`{${n}(…)}\``;
const lang = (env: Env, name: string) => language(name, env.lookup(name), env.conformance);
/** MO-8j: the language's methods and functions that call a function they are given while the call runs. */
const CALLS_NOW = new Set(["map", "filter", "some", "every", "find", "reduce", "forEach", "flatMap", "toSorted", "replace"]);
/** W2 (2026-11-26): a path into a value — fields by name, an item of a list `*` — "" is the value itself. */
export const joinPath = (a: string, b: string): string => deepCut(a === "" ? b : b === "" ? a : `${a}.${b}`);
/** R-io-3d (2026-11-27): `?` ends a path — somewhere at it or below, where the form that made the value is not one the
 *  checker reads; `()` is what calling the value answers. */
const cutAt = (p: string): string => { if (!p.includes("?")) return p; const s = p.split("."); return s.slice(0, s.indexOf("?") + 1).join("."); };
/** R-io-3e (2026-11-27): `!` marks a caller — a function that calls what it is given: before it, where the value holds
 *  one; after it, the path of what it is given that it calls (`0.render.!.go`). Each side ends at its `?`. */
const deepCut = (p: string): string => { const i = p === "!" || p.startsWith("!.") ? 0 : p.indexOf(".!"); if (i < 0 || (i > 0 && p[i + 2] !== undefined && p[i + 2] !== ".")) return cutAt(p); const w = cutAt(p.slice(0, i)), c = cutAt(p.slice(i === 0 ? 2 : i + 3)); return `${w === "" ? "" : `${w}.`}!${c === "" ? "" : `.${c}`}`; };
/** …the callers a value holds: where, and what each calls of what it is given. */
export const callersIn = (ps: Iterable<string>): { at: string; calls: string }[] => [...ps].flatMap(p => { const s = p.split("."), i = s.indexOf("!"); return i < 0 ? [] : [{ at: s.slice(0, i).join("."), calls: s.slice(i + 1).join(".") }]; });
const callerPath = (calls: string) => calls === "" ? "!" : `!.${calls}`;
/** …every path of a value under which a part of it may be handed on: the path itself and each of its ends. */
const tailsOf = (ps: Iterable<string>): Set<string> => { const out = new Set<string>(); for (const q of ps) { const segs = q === "" ? [] : q.split("."); for (let k = 0; k <= segs.length; k++) out.add(segs.slice(k).join(".")); } return out; };
const isIndex = (s: string) => /^\d+$/.test(s);
/** …what a value with these io parts holds at a key (`*`: an item, any index; null: a key that is not known, any). */
export function partsAt(o: Iterable<string>, k: string | null): Set<string> {
  const out = new Set<string>();
  for (const p of o) {
    if (p === "") continue;
    const i = p.indexOf("."), h = i < 0 ? p : p.slice(0, i);
    if (h === "!") continue;
    if (h === "?") out.add(p);
    else if (k === null ? h !== "()" : k === "*" ? h === "*" || isIndex(h) : h === k || (h === "*" && isIndex(k))) out.add(i < 0 ? "" : p.slice(i + 1));
  }
  return out;
}
/** …with each index an item (`0.go` is `*.go`). */
export const itemPath = (p: string): string => p === "" ? "" : p.split(".").map(s => /^\d+$/.test(s) ? "*" : s).join(".");
/** MO-8j, W2 (2026-11-26): the paths of a fn's i-th parameter that its body calls while the fn runs ("": the parameter
 *  itself; `go`: its field; `*`: an item of it). Called by its name or a path of it, or given (by a path) to one of
 *  `CALLS_NOW` — whose callback's parameter is then an item of what it is called on —, or to a parameter of another fn
 *  that calls that one now (`isFn`: a fn of the module or one imported by its row; `called`: its paths): a fixpoint
 *  over the module's fns, the cycle cut where it closes (by the caller of `called`). Outside any closure,
 *  or in a closure given to one of `CALLS_NOW`. A closure kept, a statement body, a call of JavaScript: not read — what
 *  is not known to call now is not refused. */
export function calledPaths(d: { params: { name: string }[]; decls: Decl[]; tail: Expr }, i: number, isFn: (name: string) => boolean, called: (name: string, j: number) => Set<string>, callers?: (callee: Expr) => Iterable<string>): Set<string> {
  const p = d.params[i]?.name, out = new Set<string>(); if (p === undefined) return out;
  type Names = Map<string, Set<string> | null>;   // the paths of the parameter a name may stand for; null: a name that is none (a closure's parameter, a local)
  const none = new Set<string>(), closures = new Map<string, Extract<Expr, { k: "fn" }>>();   // …and the locals that name a closure written there
  /** R-io-3d: a form that is not read holds whatever the names in it hold — each path they stand for, and anything below. */
  const mentions = (x: Expr, names: Names, to: Set<string>): Set<string> => {
    const go = (y: Expr) => mentions(y, names, to);
    switch (x.k) {
      case "id": for (const q of names.get(x.name) ?? none) to.add(joinPath(q, "?")); break;
      case "call": go(x.f); x.args.forEach(go); break;
      case "fn": if (!x.stmts) mentions(x.body, scoped(names, x.params), to); break;
      case "bin": go(x.l); go(x.r); break;
      case "un": case "peek": case "latest": case "pending": case "spread": case "omit": case "throw": go(x.e); break;
      case "await": go(x.e); if (x.init) go(x.init); break;
      case "pre": if (x.init) go(x.init); break;
      case "if": go(x.c); go(x.t); go(x.f); break;
      case "catch": go(x.e); go(x.alt); break;
      case "tpl": for (const q of x.parts) if (typeof q !== "string") go(q); break;
      case "member": go(x.o); break;
      case "index": go(x.o); go(x.i); break;
      case "arr": x.items.forEach(go); break;
      case "rec": for (const f of x.fields) go("spread" in f ? f.spread : f.v); break;
      case "draft": go(x.seed); break;
      default: break;   // lit, use, stylemap, serverfn
    }
    return to;
  };
  /** The paths of the parameter an expression's value may be (R-io-3d): through names, fields, items, choices and the
   *  methods of a list that answer its items; any other form by `mentions`. */
  const pathsOf = (x: Expr, names: Names): Set<string> => {
    const r = new Set<string>(); const all = (ps: Iterable<string>, k = "") => { for (const q of ps) r.add(joinPath(q, k)); return r; };
    switch (x.k) {
      case "id": return all(names.get(x.name) ?? none);
      case "member": return all(pathsOf(x.o, names), x.p);
      case "index": { const k = litKey(x.i); return all(pathsOf(x.o, names), k === undefined ? "?" : isIndex(k) ? "*" : k); }
      case "peek": case "latest": case "await": case "omit": return all(pathsOf(x.e, names));
      case "if": all(pathsOf(x.t, names)); return all(pathsOf(x.f, names));
      case "bin": if (x.op === "??" || x.op === "||" || x.op === "&&") { if (x.op !== "&&") all(pathsOf(x.l, names)); all(pathsOf(x.r, names)); } return r;
      case "catch": all(pathsOf(x.e, names)); return all(pathsOf(x.alt, names));
      case "call": {
        const m = x.f.k === "member" ? x.f.p : x.f.k === "id" && !names.has(x.f.name) && !isFn(x.f.name) ? x.f.name : undefined;
        const o = x.f.k === "member" ? x.f.o : x.args[0], rest = x.f.k === "member" ? x.args : x.args.slice(1);
        if (m !== undefined && o && ITEM_OF.has(m)) return all(pathsOf(o, names), "*");
        if (m !== undefined && o && SAME_ITEMS.has(m)) { all(pathsOf(o, names)); if (GIVEN_ITEMS.has(m)) for (const a of rest) all(pathsOf(a, names), "?"); return r; }
        if (m !== undefined && (ANSWERS_PLAIN.has(m) || (x.f.k === "id" && scalar(m, false)))) return r;
        return mentions(x, names, r);
      }
      case "lit": case "tpl": case "un": case "pending": case "throw": case "stylemap": case "serverfn": case "use": return r;
      default: return mentions(x, names, r);   // arr, rec, fn, spread, draft, pre: not read
    }
  };
  const scoped = (names: Names, ps: string[], bind?: (Set<string> | undefined)[]) => { const m: Names = new Map(names); ps.forEach((q, j) => m.set(q, bind?.[j]?.size ? bind[j]! : null)); return m; };
  const fnOf = (n: string, names: Names) => !names.has(n) && isFn(n);
  const items = (ps: Set<string>) => new Set([...ps].map(q => joinPath(q, "*")));
  /** …a path the callee calls, under a path it is given: a method of plain data called on a part that is not known is no call of it */
  const under = (ap: string, q: string) => { if (!(ap.endsWith("?") && plainMethod(q.slice(q.lastIndexOf(".") + 1)))) out.add(joinPath(ap, q)); };
  let depth = 0;
  const visit = (x: Expr, now: boolean, names: Names): void => {
    switch (x.k) {
      case "call": {
        if (now) { const plain = x.f.k === "member" && plainMethod(x.f.p); for (const fp of pathsOf(x.f, names)) if (!(plain && fp.endsWith("?"))) out.add(fp); }
        const method = x.f.k === "member" ? x.f.p : x.f.k === "id" && !names.has(x.f.name) && !fnOf(x.f.name, names) ? x.f.name : undefined;
        const c = now && method !== undefined && CALLS_NOW.has(method);
        const recv = !c ? undefined : x.f.k === "member" ? x.f.o : x.args[0];
        const rps = recv ? pathsOf(recv, names) : none, k = method === "reduce" ? 1 : 0;
        const cbs = !c ? [] : x.f.k === "member" ? x.args : x.args.slice(1);
        const g = x.f.k === "id" && fnOf(x.f.name, names) ? x.f.name : undefined;
        // a closure written there and called where it is written, or by the local that names it: its body, with what it is given
        const own = x.f.k === "fn" ? x.f : x.f.k === "id" && names.get(x.f.name) === null ? closures.get(x.f.name) : undefined;
        if (own && !own.stmts && now && depth < 8) { depth++; visit(own.body, true, scoped(names, own.params, x.args.map(a => pathsOf(a, names)))); depth--; }
        if (x.f.k !== "id" && x.f.k !== "fn") visit(x.f, now, names);
        // R-io-3e: a callee the body does not make — a name of the scope around it, a part of one — that holds a caller
        // calls, of what it is given here, what that caller calls
        if (now && callers && !own && g === undefined && !c) { const root = rootOf(x.f); if (root !== undefined && !names.has(root)) { const cs = [...callers(x.f)]; if (cs.length) for (const a of x.args) for (const ap of pathsOf(a, names)) for (const q of cs) under(ap, q); } }
        x.args.forEach((a, j) => {
          if (cbs.includes(a)) {
            if (a.k === "fn") { if (!a.stmts) { const it = items(rps), acc = method === "reduce" ? new Set([...rps, ...cbs.filter(y => y !== a).flatMap(y => [...pathsOf(y, names)])].map(r => joinPath(r, "?"))) : undefined, bind = a.params.map((_, q) => q === k ? it : q === 0 ? acc : undefined); visit(a.body, true, scoped(names, a.params, bind)); } return; }
            const aps = pathsOf(a, names);
            if (aps.size) { for (const ap of aps) out.add(ap); return; }
            if (a.k === "id" && fnOf(a.name, names)) for (const rp of rps) for (const q of called(a.name, k)) under(joinPath(rp, "*"), q);
            visit(a, now, names); return;
          }
          if (g !== undefined && now) for (const ap of pathsOf(a, names)) for (const q of called(g, j)) under(ap, q);
          if (a.k === "fn") { if (!a.stmts) visit(a.body, false, scoped(names, a.params)); return; }
          visit(a, now, names);
        });
        return;
      }
      case "fn": if (!x.stmts) visit(x.body, false, scoped(names, x.params)); return;
      case "bin": visit(x.l, now, names); visit(x.r, now, names); return;
      case "un": case "peek": case "latest": case "pending": case "spread": case "omit": case "throw": visit(x.e, now, names); return;
      case "await": visit(x.e, now, names); if (x.init) visit(x.init, now, names); return;
      case "pre": if (x.init) visit(x.init, now, names); return;
      case "if": visit(x.c, now, names); visit(x.t, now, names); visit(x.f, now, names); return;
      case "catch": visit(x.e, now, names); visit(x.alt, now, names); return;
      case "tpl": for (const q of x.parts) if (typeof q !== "string") visit(q, now, names); return;
      case "member": visit(x.o, now, names); return;
      case "index": visit(x.o, now, names); visit(x.i, now, names); return;
      case "arr": for (const y of x.items) visit(y, now, names); return;
      case "rec": for (const f of x.fields) visit("spread" in f ? f.spread : f.v, now, names); return;
      case "draft": visit(x.seed, now, names); return;
      default: return;   // lit, id, use, stylemap, serverfn
    }
  };
  const names: Names = new Map([[p, new Set([""])]]); for (const x of d.decls) if ("name" in x && typeof x.name === "string") names.set(x.name, null);
  // a local is the paths its expression may be; one written above what it reads is read again (twice: a chain of three)
  for (let n = 0; n < 3; n++) for (const x of d.decls) if (x.k === "eq") { if (x.e.k === "fn") closures.set(x.name, x.e); else { const ps = pathsOf(x.e, names); names.set(x.name, ps.size ? ps : null); } }
  for (const x of d.decls) {
    if (x.k === "eq") visit(x.e, true, names);
    else if (x.k === "source") visit(x.init, true, names);
  }
  visit(d.tail, true, names);
  return new Set([...out].map(itemPath));
}
/** R-io-3f: the values a statement body gives to what it writes — what is written (`d.x := v`), what a call is given (`d.push(v)`). */
function writtenIn(body: Stmt[]): Expr[] {
  const out: Expr[] = [];
  const go = (ss: Stmt[]) => { for (const st of ss) switch (st.k) {
    case "write": case "optimistic": out.push(st.e); break;
    case "let": out.push(st.e); break;
    case "expr": if (st.e.k === "call") out.push(...st.e.args); break;
    case "action": go(st.body); break;
    case "sif": go(st.t); go(st.f); break;
    case "for": go(st.body); break;
    case "try": go(st.body); if (st.handler) go(st.handler); if (st.fin) go(st.fin); break;
    case "return": if (st.e) out.push(st.e); break;
    default: break;
  } };
  go(body); return out;
}
/** The name an expression is a part of, through fields, items and calls. */
const rootOf = (e: Expr): string | undefined => e.k === "id" ? e.name : e.k === "member" || e.k === "index" ? rootOf(e.o) : e.k === "call" ? rootOf(e.f) : e.k === "peek" || e.k === "latest" ? rootOf(e.e) : undefined;
/** W2: whether a value with these io parts holds one at a path that is called (paths as `itemPath` writes them). */
export const callsHeld = (parts: Iterable<string>, called: Set<string>): string | undefined => {
  for (const q of parts) { const a = q === "" ? [] : q.split(".");
    for (const c of called) { const b = c === "" ? [] : c.split(".");
      for (let i = 0; ; i++) {
        if (a[i] === "?") { if (!plainMethod(b[b.length - 1] ?? "")) return c; break; }   // somewhere in it: a method of plain data called on a part of it is no call of it
        if (b[i] === "?") return c;
        if (i >= a.length || i >= b.length) { if (a.length === b.length) return c; break; }
        if ((isIndex(a[i]) ? "*" : a[i]) !== (isIndex(b[i]) ? "*" : b[i])) break;
      } } }
  return undefined;
};
/** `map(…)` is the language's only where nothing binds `map`. */
const ownMap = (e: Expr, env: Env): boolean => !(e.k === "call" && e.f.k === "id" && !lang(env, e.f.name));
const isHandler = (attr: string) => /^on[A-Z:]/.test(attr) || attr === "ref";                // SC-4; `ref`: called once with the element (07 §4)

// ---------------------------------------------------------------- regions and symbols
type Region = {
  id: number; depth: number;
  parent: Region | null;               // lexical
  component: Region | null;            // nearest enclosing component root (possibly self)
  isComponentRoot: boolean;
  fn?: Sym;                            // RG-6a: the region of a fn's calls
  provParent: Region | null;           // where provisions come from when not a component root (children: the component's root)
  appSites: Region[];                  // component roots: the regions it is applied in
  provides: Set<string>;
  catches?: Catch;                     // an `errored` body: what its boundary discharges (R-f-4)
  kids?: { comp: Region; site: Region; view?: string };   // children passed to a component: read where it reads props.children (R-f-5)
  js?: boolean;                        // a declared JS component's root (MO-11a)
  sig?: CompSig;                       // an imported component's root: its signature stands in for its body (MO-3)
  key?: string;                        // E-5a: a component root's identity across modules (`file#name`), for what its props are given
  hostKey?: string;                    // MO-11u: a declared JS component some fn of its declaration `renders(…)` beneath: `declaration#Name`
  opaque?: boolean;                    // MO-6g: the children of a component that is not known (unbound, or a stand-in): nothing beneath it escapes it
};
// ---------------------------------------------------------------- failures (R-f)
/** What a catch or a boundary discharges: named classes, or every failure. `Error` is the top: only "all" discharges it. */
type Catch = Set<string> | "all";
/** A read of a component's prop: its failures are the argument's, known only at each application (R-f-5). `pre`: catches already applied. */
/** RG-4c: what is given to a context that holds a view, around a place: a view of the walked component (`own`), markup written there, or a value. */
type Carrier = { key: string; own?: string; content?: Markup[]; env?: Env; text?: boolean };
type PropRef = { comp: Region; field: string; pre: Catch[]; from?: Region };   // from: RG-4c, read through a context that holds a view: the block that provides it, above every place that shows it
type Fails = { cls: Set<string>; props: PropRef[] };
/** One step on the way up from a read: what it discharges — failures (`f`: a boundary or a catch) and provisions (`p`). */
type Step = { f?: Catch; p?: Catch };
/** Where a prop goes once read: up to the component's root (`term` null) or out of an action (an error). */
type PFEntry = { chain: Step[]; term: null | { line: number; name: string } };
const caught = (c: Catch, cls: string) => c === "all" || (cls !== "Error" && c.has(cls));
const escF = (chain: Step[], cls: string) => !chain.some(s => s.f && caught(s.f, cls));
const escP = (chain: Step[], name: string) => !chain.some(s => s.p && (s.p === "all" || s.p.has(name)));
/** RG-7b: the same for a `use` written in its own provision: the first provision on its way up is that one, and is not its. */
const escAbove = (chain: Step[], name: string) => { const i = chain.findIndex(s => s.p && (s.p === "all" || s.p.has(name))); return i < 0 || escP(chain.slice(i + 1), name); };
/** MO-3: an exported component as an importer sees it — what escapes its root, the provisions it needs from above, and per prop
 *  what it discharges on every path from its reads (`f`, `p`), and what an action reading it catches. */
export type CompSig = { /** MO-11a: a JavaScript component's declaration (not printed) */ js?: boolean; /** 07 §2: `<T>`, as text */ tparams?: string; made?: boolean; own: { cls: string; what: string; at?: string }[]; requires: string[]; props: Record<string, { f: Catch; p: Catch; rendered: boolean; action?: { f: Catch; name: string }; component?: boolean; render?: boolean; renderOptional?: boolean; view?: { optional: boolean; mixed: boolean; values: string[]; type?: string }; callback?: boolean; pure?: boolean; takes?: [string, boolean, string[]][]; components?: boolean; }>; hosts?: Record<string, HostSite[]>; shape?: Shape; stored?: Record<string, string[]>; through?: boolean };   // through: MO-14f (2026-11-25), in a host's view — the component's view applies a component the host renders through, so it renders its applier's children there (not printed: a host's view is checked from source)   // keeps: MO-11l, the props whose value never leaves the component   // shape: SV-7d; stored: O-3, a prop the component stores where it outlives it ("module", or a provision's key)
/** MO-11u: one application of a component a declared fn `renders(…)` beneath, as the components that fn is given see it:
 *  what is discharged and provided between that application's children and the root of the component it is written in
 *  (in a module's own list: the program's). */
export type HostSite = { f: Catch; p: Catch };
/** MO-11u: a call of a fn declared `renders(H)` that was given components — what they let out of H's children, H's own
 *  `uses(…)` and `provides(…)` taken off: judged at each application of H in the program (`judgeHosted`). */
export type Hosted = { host: string; name: string; fn: string; line: number; fails: string[]; requires: string[]; inner?: Record<string, HostSite[]>; /** spec/99 *Where a diagnostic is*: the call's anchor on `line`, in this run (a printed signature has none) */ col?: number; end?: { line: number; col: number } };   // inner: the places those components themselves apply a host (a routed layout's `<Toaster />`), from their own root, with what H uses and provides above them
const siteKeyOf = (x: HostSite) => { const ck = (c: Catch) => c === "all" ? "*" : [...c].sort().join("|"); return `${ck(x.f)}~${ck(x.p)}`; };
const joinCatch = (a: Catch, b: Catch): Catch => a === "all" || b === "all" ? "all" : new Set([...a, ...b]);
const noFails = (): Fails => ({ cls: new Set(), props: [] });
/** A context key (`file#name`, `@n` for one declared in a block) → its name. */
/** SV-7a: why an io built-in is one. */
const IO_WHY = "it reads the clock, chance or the console, or schedules work on the page: 10 SV-7a";
/** Re-check 14's F3: a type written in a row is a function's — \`=>\` at its top level, outside every bracket. */
function fnTyped(t: string): boolean {
  let depth = 0;
  for (let i = 0; i < t.length; i++) { const c = t[i]; if ("([{<".includes(c)) depth++; else if (")]}".includes(c) || (c === ">" && t[i - 1] !== "=")) depth--; else if (c === "=" && t[i + 1] === ">" && depth === 0) return true; }
  return false;
}
/** Re-check 14 (c08): JavaScript's error constructors, written where .rx declares an error class (R-f-1). */
const JS_ERRORS = new Set("Error TypeError RangeError SyntaxError ReferenceError EvalError URIError AggregateError".split(" "));
const JS_GLOBALS = new Set("Math JSON Date Number String Boolean Array Object Promise Set Map WeakMap WeakSet Symbol RegExp BigInt Intl URL console document window globalThis navigator localStorage sessionStorage location history setTimeout setInterval clearTimeout clearInterval requestAnimationFrame queueMicrotask structuredClone parseInt parseFloat isNaN crypto performance alert encodeURIComponent decodeURIComponent encodeURI decodeURI".split(" "));
/** A type's text on one line, as a signature's row is (MO-9b): a line's end between two members is their `;`. */
const oneLine = (t: string) => t.split("\n").map(x => x.trim()).filter(Boolean).reduce((a, b) => a === "" ? b : a + (/[{([<|&,;:>]$/.test(a) || /^[})\]>|&]/.test(b) ? " " : "; ") + b, "");
type Use = { region: Region; name: string; line: number; at?: [number, number]; display: string; above?: boolean };   // at: the `use` (the reader, the call) it is   // above (RG-7b): written in its own provision — what is above that provision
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
export function show(e: Expr): string {
  switch (e.k) {
    case "lit": return typeof e.v === "number" && Number.isFinite(e.v) ? JSON.stringify(e.v) : typeof e.v === "number" && !Number.isNaN(e.v) ? String(e.v) : typeof e.v === "bigint" || isRegexLit(e.v) ? litJs(e.v) : JSON.stringify(e.v); case "id": return e.name; case "member": return `${show(e.o)}.${e.p}`;
    case "call": return `${show(e.f)}(…)`; case "await": return `await ${show(e.e)}`; case "latest": return `latest ${show(e.e)}`; case "pending": return `pending? ${show(e.e)}`;
    case "peek": return `peek ${show(e.e)}`; case "throw": return `throw ${show(e.e)}`; case "index": return `${show(e.o)}[…]`;
    case "use": return `use ${e.name}`; case "catch": return `${show(e.e)} catch …`; case "tpl": return "`…`"; case "bin": return `${show(e.l)} ${e.op} ${show(e.r)}`; case "if": return `${show(e.c)} ? … : …`;
    default: return "…";
  }
}
type SymKind = "source" | "eq" | "props" | "value" | "fn" | "action" | "comp" | "import" | "errclass" | "context" | "server";
/** MO-10k: the kind of value the checker confines by mention (`Checker.tainted`): the instance a declared primitive made
 *  (E-10, E-5a). */
type Taint = "instance";
type Sym = {
  kind: SymKind; name: string; region: Region; line: number;
  question?: boolean;                  // source x = e
  eqDecl?: Extract<Decl, { k: "eq" }>;  // a declared equation: a guess may sit over it (AC-3, ST-5c)
  lit?: { ids: Extract<Expr, { k: "id" }>[]; env: Env; line: number; sites: Set<Expr>; exported: boolean };   // MO-11c: bound to a literal of components, read as the literal where it is given to a prop that holds components
  io?: boolean;                        // calling it is io (R-io)
  retIo?: string;                      // MO-10b (2026-11-26): a declared fn's result type, each `io` before a function part left where it stood
  constTy?: string;                    // MO-8t: a declared JS value's type (`export const client: { … }`), read a step at a time as a declared result's is
  param?: boolean;                     // a fn's parameter: never a write target (O-4)
  instantiating?: boolean;             // fn with ref params or declarations (E-9)
  params?: { name: string; ref: boolean }[];
  arity?: number;                      // an action declared here: how many arguments a call passes (AC-1f)
  arityMin?: number;                   // …at least, where its last parameters may be left out (`by?`)
  outlasts?: boolean;                     // an action declared here: whether its change can outlast the call (an `await`, `refresh`, `affects`; AC-1h)
  staleWrites?: string[];                 // AC-1h (2026-11-27): one that settles as it returns: the sources its run writes computed from their own value
  eqDeps?: { k: string; path: string[] }[];   // AC-1h, AC-1d (2026-11-27): an equation: the sources it is computed from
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
  rejects?: Set<string>;               // an import: what its promises reject with (R-f-8)
  imported?: string;                   // a source imported from an .rx module: read-only here (MO-2)
  ctx?: { key: string; source: boolean; dflt: boolean; contract: { rows: Set<string>; fails: Set<string> } | null; ty?: string; view?: { fn: boolean; param?: string } };   // view: it holds a view (RG-4c)   // ty: its declared type, the row words taken out (MO-10k: read a step at a time, as a declared result's is)
  side?: "server" | "client";          // 12 SF-5: JS that runs on one side only
  clientValue?: true;                  // 12 SF-5d: an import of a value only the browser has (`export client const window: Window`): every read is io
  ioVia?: string;                      // 12 SF-1: a server fn that is io — the call in its body that makes it so
  serverRejects?: () => Set<string>;   // SF-6b: what a call's promise rejects with — its body's failures, and Error (transit)
  foreign?: Shape;                     // MO-10: a declared JS primitive (a fn) or an instance of one (an equation): what its result is
  rowOf?: { e: Expr; env: Env };       // E-5a: a `for` row's binding — the list it is a row of
  thrown?: { es: Expr[]; env: Env };  // W-1a (2026-11-30, the fourth review's N4-6): a `catch`'s binding — what its `try` throws
  turnOf?: { e: Expr; env: Env };      // W-1a (2026-11-29): a turn of an imperative loop, `for (const t of e)` — the row itself, as `e` holds it
  viaField?: boolean;                  // RFC 14: bound from a field of an instance (`w = size.width`), which tracks (MO-10b)
  reader?: boolean;                    // MO-10d: bound from a foreign accessor — it may hold, as a question's reader does
  cbs?: ([boolean, string[]] | null)[];   // MO-10g: where a declared JS fn takes callbacks
  listens?: [number, string | null, number, number | undefined][];   // C-3 (2026-12-01, the sixth review's N6-1): `listener(target[, type])` — parameter, field, target, type
  unwritten?: true;   // MO-8y: a JS fn whose row marks fields of a result it names by its type and does not write out — and a name bound to such a result: what its other functions do is not said
  ioFields?: string[];   // MO-8y: the functions of such a result an `extend` row marks `io`
  pureCbs?: ([boolean, string[]] | null)[];   // MO-10g: where a declared fn's row types a callback the library computes with — a parameter that is a function with no `handler`, the fields of an options record that are functions answering a value
  held?: [string, boolean, string[]][];   // MO-10l: a JS fn's result parts — `ref` items of its tuple, `ref` fields of its record — that wait or fail where they are read (part, holds, classes); on a binding of its result too. MO-10f: the same of a prop's fields, by the component's props type
  waits?: [boolean, string[]];   // MO-10l: a JS fn whose whole result is an accessor that waits or fails (holds, classes)
  result?: Result;                     // MO-13i: an imported fn — the parts of its result, where they are known
  fnDecls?: Set<string>;               // MO-13i: an instantiating fn of this module — the names its body declares
  callParts?: string[];                // R-io-3e: an import's callers, or a closure's parameter bound for a reading of its body
  givenAt?: { e: Expr; env: Env }[];   // R-io-3f: an action's parameter — what the calls of the action in the module give it
  itemSrc?: { e: Expr; env: Env };     // R-io-3e: a closure's parameter that is an item of a list a calling method runs over
  clParts?: string[];                  // R-io-3d: a closure's parameter, bound for a reading of its body — the statement closures it is given (B3)
  mayGet?: { e: Expr; env: Env }[];    // R-io-3d: a closure's parameter — what the call the closure is written in may hand it (its other arguments, what it is called on)
  actionParts?: string[];              // R-io-3: an import — the parts of its value (a fn's: of its result) that are actions, as paths
  needs?: string[];                    // MO-12b: the JS contexts a declared hook reads (keys) — a use at each call
  gives?: string[];                    // MO-12c: the JS contexts a declared factory's component provides to what it renders
  generated?: string;                  // MO-8l: a JS fn declared by a generated draft (node_modules/.rx-types): its package's specifier
  extendRow?: string;                  // re-check 15 (C2): that `extend` row as written — a word it lacks is printed merged into it
  extended?: string;                   // MO-8y (N7-1): a JS fn whose row a project's declaration of its package extends: the package's specifier — a word the row lacks is added in that `extend` row
  rowParams?: [string, string | undefined][];
  /** R9-2 (2026-12-04): whether a caller may leave each out (`cb?: …`) */
  rowOpts?: boolean[];
  noRow?: boolean;                     // N5-6 (2026-12-01): a name the package's draft has no row for — the package is declared, the name is not   // C-3 (2026-12-01, the fifth review's N5-5): a declared JS fn's parameters, each with its type as its row writes it (the way-through hint prints the one to mark)
  makes?: boolean;                     // MO-8l: …whose row says itself that a call makes something
  standin?: boolean;                   // MO-6g: a name an import cannot give (its module not there or not parsed, the specifier "", the name not exported): every use accepts it, so the mistake is said once, at the import
  undeclared?: string;                 // MO-8k: a JS import with no declaration in any of the four places: its specifier
  /** N8-3 (2026-12-03): a JS import as the program writes it, the declaration file that holds its row, and whether that row is
   *  a class's: what a message prints to be pasted is the import and the row as they are */
  importAs?: { name: string; alias: string; from: string }; declaredIn?: string; ctorRow?: boolean;
  /** MO-15f: `reads` — a call that writes nothing and reads what may change: accepted where it is asked once, refused where
   *  an answer is kept (R-io-5); `io` stays set. `readsWhy`: why it is not `pure`, as rx-declare read the code; `readsBy`:
   *  who says it (the draft, a row, the import); `claimedPure`: the import says `pure` over a draft that says `reads` */
  reads?: true; readsWhy?: string; readsBy?: "draft" | "row" | "import" | "server"; claimedPure?: true;
  pureFn?: boolean;                    // MO-11g: a JS fn declared or imported `pure` that makes nothing: among a factory's arguments it hands the components it is given on
  drafts?: [number, number[]][];       // MO-10i: a JS fn's callbacks whose parameters are its drafts (argument index, parameter positions)
  fieldDrafts?: [number, string, number[]][];   // MO-10i, N7-3: the fields of an options record whose callbacks a JS fn gives a library's draft
  partDrafts?: Record<string, [number, number[]][]>;   // MO-10i: the same, for its result's function parts (tuple index or field)
  jsDraft?: boolean;                   // MO-10i: a callback's parameter the library declares a draft: its paths are written
  handed?: boolean;                    // MO-11k, W-1a: a view lambda's parameter: what the component hands its render prop, the component's own value
  draftFn?: number;                    // MO-10i: the closure whose parameter the draft is (its fnStack id)
  letOf?: { fn: number; scalar: boolean };   // W-1c (2026-11-29): a `let` of imperative scope — the closure it is declared in (its fnStack id, 0 outside one), and whether it holds a primitive by its type or its first value
  rowKey?: string;                     // ST-4: `xs key id`, the field its rows are keyed by
  draftArgs?: number[];                // MO-10i (2026-11-22): a declared JS fn's parameters marked `draft`: changed in place by the call
  disposer?: string;                   // EF-5a (2026-11-22): a declared JS fn whose result undoes the call (a subscription's disposer): the declared type that says so, `() => void` or `{ unsubscribe: () => void }` (tyUndoes)
  updater?: number[];                  // MO-10i (2026-11-22): a closure bound to this name that is used only as the callback of a function that hands it a draft: the parameter positions that are drafts
  readsLoader?: boolean;               // re-check 14's F4: a `reads` row whose result is a promise — a loader
  /** Round G (re-check 17's C3): \`import reads\` of what no row declares — what it answers is not known, and the import's
   *  word is the author's: where an expression closure given to JavaScript answers its call, it is read as a loader's */
  readsOpen?: boolean;
  retTy?: string;                      // MO-10k: a declared JS fn's result type as written (rows and `ref` taken out), and on a binding of its result or of a part of it, that part's: the closed set of what the value answers (`tyStep`)
  made?: { e: Expr; env: Env; ty?: string };   // W-1a: what a source or an equation is made from, and the type written on it
  eqExpr?: { e: Expr; env: Env };   // every equation's expression (E-10: whether it ever changes)
  val?: { e: Expr; env: Env };          // MO-10k: the expression a name is bound to — an equation's, a local's
  srcs?: { e: Expr; env: Env }[];       // MO-10k: what else a name's value may come from — a closure's parameter: the call's other arguments and its receiver; a loop's variable: what it loops over; an effect's `$n`: its input
  ofFn?: Expr;                          // MO-10k: a closure literal's parameter: that closure 
  adds?: OvAdd[];                       // W-1a (2026-11-30): a `let` of imperative scope — what the rest of its block puts into it (`xs.push(row)`): it holds that too
  accOf?: { init?: Expr; recv: Expr; env: Env };   // W-1a (2026-11-30): the first parameter of a closure given to `reduce`: what the call starts from, or (with nothing given) a row of what it runs over
  givenRx?: true;                       // W-1a (2026-11-30): a parameter of a closure written among the arguments of a call the module's own code answers (a fn, a closure, a method of its data): it may be handed whatever the call holds (`srcs`)
  retFlows?: { names: Set<string>; env: Env };   // MO-10k: what an `.rx` fn or an action of this module may give back: the names its result mentions, in its scope
  nests?: { kids: string; inside: string };   // MO-11i: how a declared factory nests what it is given
  rendersIn?: { key: string; name: string; credit: string[] };   // MO-11u: a declared JS fn `renders(H)` — H's key (`declaration#H`), its name as written, and the contexts H itself uses and provides
  factory?: { args: Expr[]; env: Env; values?: string[]; nests?: { kids: string; inside: string }; exported?: Sym; /** the fn that made it (VIEW_FN_MISPLACED names it) */ fn?: string };   // MO-11f; exported: MO-11j, the component an importer sees: a component a JS factory made — the call's arguments, and the components in them
  exportKey?: string;                  // E-5a: an .rx import's `file#name`, whose changing the whole-program pass knows
  through?: boolean;                   // MO-14f: a JS component the host renders through — applied in a component's view, it renders that component's children there
  viewOf?: { comp: Sym; view: string };   // RG-4c: the parameter of a view (the field it is given for) of `comp`, an .rx component: its props
  noProps?: string;                    // RG-4b: the props of `component C()`, which declares none — C's name: reading them is UNBOUND
  actionDecl?: Extract<Decl, { k: "action" }>;   // C-3 (2026-11-29): an action of this module — its body, read in declEnv, is what an apply's call of it writes
  fnDecl?: Extract<Decl, { k: "fn" }>; declEnv?: Env; /** MO-9b, W2: an imported fn's row, `calls(…)`: the paths of each parameter it calls while it runs */ calls?: string[][];   // a fn's declaration and the scope it names from (SF-3: what it reaches)   // a context (RG-7): its identity, whether it carries a source, and its declared rows (null: inferred from its provisions)
};
const reactiveKinds = new Set<SymKind>(["source", "eq", "props"]);

/** N8-3 (2026-12-03): a declaration's file as the program names it (the crate's \`row_file\`). */
const rowFile = (declared: string, from: string): string => { const base = declared.split("/").pop()!; return from.startsWith(".") && from.includes("/") ? `${from.slice(0, from.lastIndexOf("/"))}/${base}` : declared.includes("node_modules/") ? declared.split("node_modules/").pop()! : declared.includes("rx-types/") ? `rx-types/${declared.slice(declared.lastIndexOf("rx-types/") + "rx-types/".length)}` : base; };
/** SV-7a: `new X(…)` of what is neither a built-in made so nor a JavaScript import (the crate's `made_msg`). */
const madeMsg = (x: string) => `new ${x}(…): \`new\` makes a built-in that is made so — \`new Date(…)\`, an observer (\`new IntersectionObserver(…)\`, \`ResizeObserver\`, \`MutationObserver\`, \`PerformanceObserver\`), \`new AbortController()\` — or a class a JavaScript import gives (\`import { Chart } from "chart.js"\`, then \`new Chart(…)\`: its constructor, called, by its row's words as any call is) (10 SV-7a). ${x} is neither: a class of JavaScript's own (\`Map\`, \`URL\`) or of the program's is made in a \`.js\` module of the app's own — \`export const make${x.replace(/\W/g, "")} = (...args) => new ${x}(...args)\` in ./made.js, its row \`export fn make${x.replace(/\W/g, "")}(...args: any[]): InstanceType<typeof ${x}>\` in ./made.d.rx beside it — imported, \`import { make${x.replace(/\W/g, "")} } from "./made.js"\`, and called as \`make${x.replace(/\W/g, "")}(…)\``;

class Env {
  vars = new Map<string, Sym>(); parent: Env | null; region: Region; conformance: boolean;   // CP-4c: loaded for the scenario runners
  constructor(parent: Env | null, region: Region, conformance = !!parent?.conformance) { this.parent = parent; this.region = region; this.conformance = conformance; }
  lookup(n: string): Sym | undefined { return this.vars.get(n) ?? this.parent?.lookup(n); }
}
type Ctx = { scope: "reactive" | "imperative"; inFn?: boolean; lifted?: boolean; inAction?: boolean; server?: boolean };   // server: inside a server function's body (12)

// ---------------------------------------------------------------- free names
/** Free identifiers of an expression (`pre:x` for `pre x`), minus names bound inside it. */
/** AC-1h (round C1, re-check 13's N13-4): \`n := e\` written functionally — \`e\`'s text with each read of \`n\` read as the
 *  updater's parameter (\`likes + 1\` → \`likes := v => v + 1\`); undefined where a read of \`n\` is not plainly in \`e\` (in a
 *  closure, a probe, a record's shorthand) or the text is not at hand. The crate's \`functional_fix\`. */
export function functionalFix(n: string, e: Expr, src: string | undefined): string | undefined {
  const at: [number, number][] = [];
  const go = (x: Expr): boolean => {
    switch (x.k) {
      case "lit": return true;
      case "id": if (x.name === n) { const sp = spanOf(x); if (!sp) return false; at.push(sp); } return true;
      case "bin": return go(x.l) && go(x.r);
      case "un": case "spread": return go(x.e);
      case "if": return go(x.c) && go(x.t) && go(x.f);
      case "tpl": return x.parts.every(p => typeof p === "string" || go(p));
      case "member": return go(x.o);
      case "index": return go(x.o) && go(x.i);
      case "call": return go(x.f) && x.args.every(go);
      case "arr": return x.items.every(go);
      case "rec": return x.fields.every(f => "spread" in f ? go(f.spread) : !(f.key === n && f.v.k === "id" && f.v.name === n) && go(f.v));
      default: return false;
    }
  };
  const sp = spanOf(e);
  if (!sp || !src || !go(e) || !at.length) return undefined;
  const names = new Set<string>(); freeNames(e, new Set(), names);
  const p = ["v", "cur", "prev", "old"].find(p => !names.has(p)); if (!p) return undefined;
  let t = src.slice(sp[0], sp[1]);
  for (const [a, b] of at.sort((x, y) => y[0] - x[0])) { if (a < sp[0] || b > sp[1] || a > b) return undefined; t = t.slice(0, a - sp[0]) + p + t.slice(b - sp[0]); }
  t = t.trim();
  return e.k === "rec" ? `${n} := ${p} => (${t})` : `${n} := ${p} => ${t}`;
}
/** AC-1h (round C1, N13-4): a write after an \`await\` computed from its source as read there. The crate's \`after_await_msg\`. */
export const afterAwaitMsg = (n: string, fix: string | undefined): string => `${n} := … after an \`await\` is computed from ${n} as this run reads it there: another run of this action may be out at once (a second click before the first answers), runs out together land their writes together when the last one ends (AC-1), so each reads the same committed ${n} and the later writes erase the earlier — three quick clicks count one; and once a later run has started, a write an older run makes after its \`await\` is dropped (AC-1l). Write it functionally, ${fix ? `\`${fix}\`` : `\`${n} := v => …\`, the value computed from \`v\` where it reads ${n}`} (W-6): it applies to ${n} as it stands when it lands, and it always lands`;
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
/** W-1a, C-3 (2026-11-30, the third review's R3-2, R3-7): where a value may hold the program's state. An `Origin` says:
 *  the object reached from the value by the steps `at` may be the object the state `root` holds at `path` (`any`: or anything below it, at
 *  `at` or anywhere below — what a call the rules do not name answered). A step is a key as written, some key
 *  (`O_SOME`: a computed one, an item a method picked), or each key in its place (`O_ALL`: what a copy keeps of what it
 *  copied — `[...xs]`, `{ ...o }`, `filter`, `map`'s rows — every item once, so a copy written back makes no second
 *  name for a row). `pair`: the step of `at` and the step of `path` that are one `O_ALL`; `ex`: the keys a record written
 *  out sets after a spread, which the spread's step does not reach; `row`: handed out by an operation, not read at its
 *  path (the message's "a row of"); `src`: a source no symbol of this scope names (one a fn's instance declares). */
const O_SOME = "\u0000some", O_ALL = "\u0000all";
type Origin = { at: string[]; any?: true; root: Sym; path: string[]; row?: true; src?: true; ex?: { i: number; keys: string[] }; pair?: [number, number]; as?: string;
  /** C-3: a JS store's state (`tuple`: read off the store's whole result, whose first step is the part), and a list or a
   *  record a name of the program was bound to, written out (`own`: the program's own to change, and one object all the same) */
  js?: true; tuple?: true; own?: true };
/** C-3 (2026-11-30, R3-2): a place of the state — a source or a JS store, and a path of it (`any`: or anything below);
 *  and two places that may hold one object, with the line that put it there. */
type Place = { t: Sym; path: string[]; any?: boolean };
type Link = { a: Place; b: Place; line: number };
/** Two paths meet when one is the other, holds it or is inside it — a key that is not written out is any key. */
function meetWild(a: string[], b: string[]): boolean { for (let i = 0; i < Math.min(a.length, b.length); i++) if (oKey(a[i]) && oKey(b[i]) && a[i] !== b[i]) return false; return true; }
const placeText = (p: Place): string => `${p.t.name.startsWith("$$") ? "the store's state" : p.t.name}${p.path.map(k => !oKey(k) ? "[…]" : /^\d+$/.test(k) ? `[${k}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`).join("")}`;
/** What a name is bound to where the checker reads a body it is not walking (a closure's, a fn's, where it is called):
 *  an expression read in a scope, a turn of a loop over one (`row`), what was put into it since (`adds`); origins
 *  already known; whatever some expressions hold, anywhere (`smear`); or nothing the module's text says (null). */
type Smear = { es: Expr[]; env: Env; ov?: Ov };
type OvEntry = { e: Expr; env: Env; ov?: Ov; row?: true; adds?: OvAdd[] } | { os: Origin[] } | { smear: Smear[] } | null;
type Ov = Map<string, OvEntry>;
type OvAdd = { e: Expr; env: Env; ov?: Ov };
const oKey = (s: string) => !s.startsWith("\u0000");
/** One step down: a field, an item. */
function oDown(os: Origin[], k: string): Origin[] {
  const out: Origin[] = [];
  for (const o of os) {
    if (!o.at.length) { out.push(o.any ? o : { ...o, path: [...o.path, k] }); continue; }
    const h = o.at[0];
    if (oKey(h) && oKey(k) && h !== k) continue;
    if (h === O_ALL && oKey(k) && o.ex?.i === 0 && o.ex.keys.includes(k)) continue;
    const n: Origin = { ...o, at: o.at.slice(1) };
    if (o.ex) { if (o.ex.i === 0) delete n.ex; else n.ex = { i: o.ex.i - 1, keys: o.ex.keys }; }
    if (o.pair) { if (o.pair[0] === 0) { n.path = [...o.path]; n.path[o.pair[1]] = k; delete n.pair; } else n.pair = [o.pair[0] - 1, o.pair[1]]; }
    out.push(n);
  }
  return out;
}
/** Put under a key of a container made here. */
function oWrap(os: Origin[], k: string): Origin[] {
  return os.map((o): Origin => ({ ...o, at: [k, ...o.at], ...(o.pair ? { pair: [o.pair[0] + 1, o.pair[1]] as [number, number] } : {}), ...(o.ex ? { ex: { i: o.ex.i + 1, keys: o.ex.keys } } : {}) }));
}
/** A copy one level deep (a spread, `slice`, `filter`, an object rest without `ex`): the container is new, what it holds
 *  is what the copied one held, each in its place. */
function oCopy(os: Origin[], ex?: string[]): Origin[] {
  const out: Origin[] = [];
  for (const o of os) {
    if (o.any && !o.at.length) { out.push({ ...o, at: [O_SOME] }); continue; }
    if (!o.at.length) { out.push({ ...o, at: [O_ALL], path: [...o.path, O_ALL], pair: [0, o.path.length], row: true, ...(ex?.length ? { ex: { i: 0, keys: ex } } : {}) }); continue; }
    if (ex && oKey(o.at[0]) && ex.includes(o.at[0])) continue;
    if (ex?.length && o.at[0] === O_ALL && (!o.ex || o.ex.i === 0)) { out.push({ ...o, ex: { i: 0, keys: [...(o.ex?.keys ?? []), ...ex] } }); continue; }
    out.push(o);
  }
  return out;
}
/** The items of a list (or the fields of a record) as items of a new list: `Object.values`, `flat`, a `flatMap`'s answers. */
function oItems(os: Origin[], each: string): Origin[] {
  return os.map((o): Origin => {
    if (o.any && !o.at.length) return { ...o, at: [O_SOME] };
    const n: Origin = { ...o, row: true };
    if (!o.at.length) { delete n.pair; delete n.ex; return { ...n, at: [each], path: [...o.path, each], ...(each === O_ALL ? { pair: [0, o.path.length] as [number, number] } : {}) }; }
    if (o.pair?.[0] === 0) delete n.pair; if (o.ex?.i === 0) delete n.ex;                    // (what was said of the first step is said of a key, not of a place in the list)
    return { ...n, at: [O_SOME, ...o.at.slice(1)] };
  });
}
/** Whatever these hold, anywhere in the value: what an operation nobody names answered. */
function oSmear(os: Origin[]): Origin[] {
  const out: Origin[] = [];
  for (const o of os) if (!out.some(x => x.root === o.root && x.as === o.as)) out.push({ at: [], any: true, root: o.root, path: [], row: true, ...(o.src ? { src: true } : {}), ...(o.js ? { js: true } : {}), ...(o.own ? { own: true } : {}), ...(o.as !== undefined ? { as: o.as } : {}) });
  return out;
}
const oRow = (os: Origin[]): Origin[] => os.map(o => o.row ? o : { ...o, row: true });
/** One container holds each thing once: what two copies of one list put into it is there twice (`[...xs, ...xs]`), and
 *  is no longer "each in its place". */
function oOnce(os: Origin[]): Origin[] {
  const key = (o: Origin) => o.pair?.[0] === 0 && o.at[0] === O_ALL ? `${o.path.join("\u0001")}` : undefined;
  return os.map((o, i): Origin => {
    const k = key(o); if (k === undefined || !os.some((x, j) => j !== i && x.root === o.root && key(x) === k)) return o;
    const n: Origin = { ...o, at: [O_SOME, ...o.at.slice(1)], path: [...o.path] }; n.path[o.pair![1]] = O_SOME; delete n.pair; delete n.ex; return n;
  });
}
/** The name a path of fields and items is read from (no call on the way). */
function staticRoot(e: Expr): string | undefined { return e.k === "id" ? e.name : e.k === "member" || e.k === "index" ? staticRoot(e.o) : undefined; }
/** `e`, read down a path of fields (a key that is not written out: some item). */
function pathExpr(e: Expr, path: (string | undefined)[]): Expr { let x = e; for (const k of path) x = k === undefined ? { k: "index", o: x, i: { k: "id", name: "\u0000" } } : { k: "member", o: x, p: k }; return x; }
/** W-1a: the methods that put what they are given into what they are called on. */
const ADDERS = new Set(["push", "unshift", "splice", "fill", "set", "add"]);
/** W-1a: the methods of plain data that answer a primitive, nothing, or a list of primitives, whatever they are called on
 *  (R-io-3d's list), and a Date's and a Map's readers that do. */
const ANSWERS_OWN = new Set(["push", "unshift", "includes", "indexOf", "lastIndexOf", "join", "keys", "has", "delete", "clear", "forEach", "findIndex", "findLastIndex", "some", "every",
  "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
  "toFixed", "toPrecision", "toString", "toLocaleString", "hasOwnProperty", "getTime", "toISOString", "toJSON", "getFullYear", "getMonth", "getDate", "getDay", "getHours", "getMinutes", "getSeconds", "getMilliseconds", "toDateString", "toLocaleDateString", "toLocaleTimeString"]);
/** A function of the module's text a call may run: a closure, a fn, an action — `skip`: the arguments before its first
 *  parameter's (`.call(this, …)`: 1), -1 where the positions are not written (`.apply`, `.bind`); `extra`: what `.bind` gave. */
/** W-1a: a parameter a body changes in place — its position, the call that does, the path below it that is changed. */
type Mut = [number, string, (string | undefined)[]];
type Callee = { fn?: Extract<Expr, { k: "fn" }>; decl?: Sym; act?: Sym; env: Env; ov?: Ov; skip?: number; extra?: Smear[] };
/** C-3, C-3b (2026-11-29, the second review's N1): what an effect's compute half reads — how the place was reached, and
 *  the paths read of it (`eq`: an equation, which only `refresh` of it feeds) — and what its apply's run writes: the
 *  place, the apply's statement that makes the write, how it gets there, the path written, the primitive constant written
 *  there (`konst`), or that it is `refresh`. */
type EffRead = { via: string; paths: string[][]; eq?: boolean };
type EffWrite = { t: Sym; st: Stmt; how: string; path: string[]; konst?: string; refresh?: boolean; /** N5-5: the platform's call that delivered it in a microtask (a promise's reaction, `queueMicrotask`, a MutationObserver's) */ micro?: string; /** made by the apply's cleanup (what it answers, run before the next run) or by what `onSettled`/`onFlush`, a microtask, are given (run after it, in the same flush): a constant written there rests */ cleanup?: true; /** N4-4: the import whose callback the run counted as called, no declaration saying it runs later (the message's way through) */ given?: Given };
/** C-3 (2026-11-30, the fourth review's N4-4): a JS fn of an import that was given a function the run then counted as
 *  called — the first on the way to the write — and what its import is. */
type Given = { name: string; s: Sym; i: number; /** N7-1: the field of an options record written at the call */ field?: string };
/** C-3 (2026-11-30, the fourth review's N4-4): the way through, where the loop was counted through a callback given to a
 *  JS fn that no declaration says calls it later — the word, and where it is written for this import. The crate's
 *  `later_hint`. */
function laterHint(g: Given): string {
  const { name: n, s, i, field } = g, what = field !== undefined ? "that field" : "that parameter", own = " — JavaScript's own timers, listeners and observers are the language's built-ins, whose callbacks are known to run later (`setTimeout`, `requestAnimationFrame`, `el.addEventListener`, `new IntersectionObserver`: 10 SV-7a)";
  // (2026-12-01, the fifth review's N5-3, N5-5) a microtask is not "later": what follows an `await`, a promise's reaction and
  // queueMicrotask run before the page renders again; and the row offered is the parameter as the declaration writes it
  const head = `. If ${n}(…) calls it in a later task — a timer, a listener, a frame; not in a promise's reaction or after an \`await\`, which run before the page renders again — ${what} is \`handler\` (09 MO-10g)`;
  return `${head}${handlerSpelling(n, s, i, field)}${own}`;
}
/** R9-3 (2026-12-04, re-check 9's d06): a statement closure that writes nothing itself and answers a closure (`() => { let t =
 *  title; return () => { title := t } }`, an undo history's source): the library calls it while it computes, and keeps what
 *  it answers to call later. compiler/src/check.rs `answers_callback` the same. */
function answersCallback(e: Expr): boolean {
  const writes = (ss: Stmt[]): boolean => ss.some(s => s.k === "write" || s.k === "optimistic" || s.k === "refresh" || s.k === "affects" || s.k === "action" || (s.k === "sif" && (writes(s.t) || writes(s.f))) || (s.k === "for" && writes(s.body)) || (s.k === "try" && (writes(s.body) || writes(s.handler ?? []) || writes(s.fin ?? []))));
  if (e.k !== "fn" || !e.stmts) return false;
  const last = e.stmts.at(-1);
  return last?.k === "return" && last.e?.k === "fn" && !writes(e.stmts);
}
/** The item or field of a list or a record written at `p` (one step: `0`, `onChange`). */
function partAt(e: Expr, p: string): Expr | undefined {
  if (e.k === "arr") return /^\d+$/.test(p) ? e.items[Number(p)] : undefined;
  if (e.k === "rec") { const f = e.fields.find(f => "key" in f && f.key === p); return f && "key" in f ? f.v : undefined; }
  return undefined;
}
/** R9-3: the way through for a closure that answers a closure that writes (`answersCallback`). compiler/src/check.rs
 *  `callback_answer_hint` the same. */
function callbackAnswerHint(name: string): string {
  return `. ${name}(…) calls it while it computes and keeps the closure it answers, which writes, to call later (an undo history's restore): no word of a row says that of what a callback answers — \`handler\` on the parameter would have it read its values once, untracked, and ${name}(…) would follow nothing (09 MO-10g). The closure it answers is JavaScript's to make: a helper, \`export const restoring = (get, set) => () => { const v = get(); return () => set(v) }\` in ./restoring.js, declared \`export pure fn restoring<T>(ref get: T, set: handler (v: T) => void): () => () => void\` in ./restoring.d.rx and \`export declare const restoring: <T>(get: () => T, set: (v: T) => void) => () => () => void\` in ./restoring.d.ts, imported \`import { restoring } from "./restoring.js"\`, bound in the component for each value the closure reads, \`undo = restoring(x, (v) => { x := v })\`, and \`undo\` written where the closure is`;
}

/** A body's tokens as TWO_ASYNC_WRITERS's one action reads them: string and number literals, names, and every other
 *  character, each with where it starts. The crate's \`lex_lits\`. */
export function lexLits(t: string): { kind: "str" | "num" | "id" | "op"; t: string; at: number }[] {
  const out: { kind: "str" | "num" | "id" | "op"; t: string; at: number }[] = [];
  for (let i = 0; i < t.length;) {
    const c = t[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") { let j = i + 1; while (j < t.length && t[j] !== c) j += t[j] === "\\" ? 2 : 1; out.push({ kind: "str", t: t.slice(i, j + 1), at: i }); i = j + 1; continue; }
    if (/[0-9]/.test(c)) { let j = i; while (j < t.length && /[0-9._]/.test(t[j])) j++; out.push({ kind: "num", t: t.slice(i, j), at: i }); i = j; continue; }
    if (/[A-Za-z_$]/.test(c)) { let j = i; while (j < t.length && /[\w$]/.test(t[j])) j++; out.push({ kind: "id", t: t.slice(i, j), at: i }); i = j; continue; }
    out.push({ kind: "op", t: c, at: i }); i++;
  }
  return out;
}
/** Re-check 15's c05 (2026-12-02): where the reader that can fail is a hole of the view (\`{book.title}\`), the boundary
 *  printed around it, from its own text — \`[hole, wrapped]\`; elsewhere (an attribute, a control) undefined. The crate's
 *  \`hole_wrap\`. */
export function holeWrap(src: string, at: [number, number] | undefined, cls: string): [string, string] | undefined {
  if (!at || !src) return undefined;
  let a = at[0] - 1; while (a >= 0 && /\s/.test(src[a])) a--;
  let b = at[1]; while (b < src.length && /\s/.test(src[b])) b++;
  if (src[a] !== "{" || src[b] !== "}") return undefined;
  let p = a - 1; while (p >= 0 && /\s/.test(src[p])) p--;
  if (src[p] === "=") return undefined;   // (an attribute's value)
  const hole = src.slice(a, b + 1), expr = src.slice(at[0], at[1]);
  return [hole, `{errored fallback(e${cls === "Error" ? "" : `: ${cls}`}) { <span>{e.message}</span> } { {${expr}} }}`];
}
/** Round G (re-check 17's c04): where the reader that can fail is no hole — an \`if\`'s condition, an attribute — the
 *  boundary printed around what holds it: the \`{if …}\` (its whole chain) or the element, from their own text. On one line,
 *  the whole replacement; over several, what to write before its first line and after its last. The crate's
 *  \`markup_wrap\`. */
export function markupWrap(src: string, program: unknown, at: [number, number] | undefined, cls: string): string | undefined {
  if (!at || !src || !program) return undefined;
  let best: [number, number] | undefined;
  const seen = new Set<object>();
  const walk = (x: unknown): void => {
    if (!x || typeof x !== "object" || seen.has(x)) return; seen.add(x);
    const k = (x as { k?: string }).k;
    if (k === "mif" || (k === "el" && (x as { tag: string }).tag !== "")) { const sp = spanOf(x); if (sp && src[sp[0]] === (k === "mif" ? "{" : "<") && sp[0] <= at[0] && at[1] <= sp[1] && (!best || sp[1] - sp[0] < best[1] - best[0])) best = sp; }
    for (const v of Object.values(x)) walk(v);
  };
  walk(program);
  if (!best) return undefined;
  const text = src.slice(best[0], best[1]), open = `{errored fallback(e${cls === "Error" ? "" : `: ${cls}`}) { <span>{e.message}</span> } {`;
  if (!text.includes("\n")) return `write \`${open} ${text} }}\` in place of \`${text}\``;
  const lineOf = (i: number) => src.slice(0, i).split("\n").length;
  const first = text.slice(0, text.indexOf("\n")).trimEnd(), last = text.slice(text.lastIndexOf("\n") + 1).trim();
  return `write \`${open}\` before \`${first}\` (line ${lineOf(best[0])}), and \`}}\` after its last line, \`${last}\` (line ${lineOf(best[1])})`;
}
/** Re-check 15 (C2, 2026-12-02): an export has one \`extend\` row (MO-8y), so a word it lacks is printed merged into it —
 *  \`handler\` at a parameter or a field of its options record, \`reads\` or \`pure\` before \`fn\`, a word at its end. The
 *  crate's \`merge_extend\`. */
export function mergeExtend(row: string, add: { at?: [string, string | undefined]; prefix?: string; tail?: string }): string {
  const m = /^(\s*extend\s+)((?:(?:pure|reads|server)\s+)*)((?:fn|class|component)\s+[\w$.]+)/.exec(row); if (!m) return row;
  let head = m[1] + m[2] + m[3], rest = row.slice(m[0].length);
  if (add.prefix !== undefined) head = m[1] + `${add.prefix} ` + m[3];
  if (add.at) {
    const [pname, key] = add.at, word = key !== undefined ? `${pname}: { ${key}: handler }` : `${pname}: handler`;
    if (!rest.startsWith("(")) rest = `(${word})${rest}`;
    else {
      let d = 0, end = -1; for (let i = 0; i < rest.length; i++) { const c = rest[i]; if (c === "(" || c === "{" || c === "[") d++; else if (c === ")" || c === "}" || c === "]") { d--; if (d === 0) { end = i; break; } } }
      if (end < 0) return row;
      const ps = rest.slice(1, end), tail = rest.slice(end);
      const at = key !== undefined ? new RegExp(`(^|[,(]\\s*)${pname.replace(/[$]/g, "\\$")}\\s*:\\s*\\{`).exec(ps) : null;
      let merged: string | undefined;
      if (at) {
        const open = at.index + at[0].length - 1; let e = -1; d = 0;
        for (let i = open; i < ps.length; i++) { const c = ps[i]; if (c === "{" || c === "(" || c === "[") d++; else if (c === "}" || c === ")" || c === "]") { d--; if (d === 0) { e = i; break; } } }
        if (e > 0) { const inner = ps.slice(open + 1, e).trim().replace(/;$/, ""); merged = `${ps.slice(0, open)}{ ${inner ? `${inner}; ` : ""}${key}: handler }${ps.slice(e + 1)}`; }
      }
      rest = `(${merged ?? (ps.trim() ? `${ps.trim()}, ${word}` : word)}${tail}`;
    }
  }
  const out = head + rest;
  return add.tail !== undefined && !out.trimEnd().endsWith(` ${add.tail}`) ? `${out.trimEnd()} ${add.tail}` : out;
}
/** The \`extend\` row of \`s\` with \`add\` merged, as a message prints it to replace the row in its file. */
const mergedRowSay = (s: Sym, add: Parameters<typeof mergeExtend>[1]): string | undefined => s.extendRow !== undefined && s.extended !== undefined ? `replace its \`extend\` row in rx-types/${s.extended}.d.rx with \`${mergeExtend(s.extendRow, add)}\` (an export has one \`extend\` row, 09 MO-8y)` : undefined;
/** MO-10g: where the word `handler` is written for a parameter of a declared fn, or for a field of its options record
 *  (N7-1): the row a person wrote, an `extend` row over a draft, or the command that drafts a declaration. The crate's
 *  `handler_spelling`. */
function handlerSpelling(n: string, s: Sym, i: number, field: string | undefined): string {
  const what = field !== undefined ? "that field" : "that parameter", p = s.rowParams?.[i];
  if (s.undeclared !== undefined) { const local = s.undeclared.startsWith("."), out = local ? `${s.undeclared.replace(/\.[cm]?[jt]sx?$/, "")}.d.rx` : `rx-types/${s.undeclared}.d.rx`; return `: ${s.undeclared} has no declaration — \`npx rx-declare ${s.undeclared} --out ${out}\` proves the word from the code (09 MO-8v); where it cannot, mark ${what} in the row it writes`; }
  const pname = p?.[0] ?? "…";
  // (N8-3: the row by its export's name and kind, as the import writes it — a default import's row is \`default\`)
  const ename = s.importAs?.name ?? n, kind = s.ctorRow ? "class" : "fn";
  // N8-2 (2026-12-03): a field the record does not name, of a record with an index signature, is the index signature's —
  // the word goes there, for every key (\`[keybinding: string]: handler\`)
  const keyed = field !== undefined && p?.[1] !== undefined && fieldTy(p[1], field) === undefined ? indexSig(p[1]) : undefined;
  const atField = (k: string) => keyed ? `${pname}: { ${keyed[0]}: handler }` : `${pname}: { ${k}: handler }`;
  const merged = mergedRowSay(s, { at: [pname, keyed ? keyed[0] : field] });
  if (merged !== undefined) return `: say so in its \`extend\` row — ${merged}`;
  if (s.extended !== undefined) return `: say so in its \`extend\` row, in rx-types/${s.extended}.d.rx — \`(${field !== undefined ? atField(field) : `${pname}: handler`})\` after \`extend ${kind} ${ename}\` (09 MO-8y)`;   // (the row states no type: the word goes there)
  if (s.generated !== undefined) return `, which the draft of ${s.generated} could not prove: say so over the draft, in rx-types/${s.generated}.d.rx, \`extend ${kind} ${ename}(${field !== undefined ? atField(field) : `${pname}: handler`})\` (09 MO-8y)`;
  // MO-15c (2026-12-01): a declaration under node_modules — the package's own, or a shared one (@rx-types) — is not
  // the program's to edit: the word is said over it, in the project's declaration, as over a draft (MO-8y; the io
  // message does the same)
  if (s.declaredIn?.includes("node_modules/") && s.importAs?.from !== undefined && !s.importAs.from.startsWith(".")) return `: its declaration, ${s.declaredIn.split("node_modules/").pop()}, does not say so — say so over it, in rx-types/${s.importAs.from}.d.rx, \`extend ${kind} ${ename}(${field !== undefined ? atField(field) : `${pname}: handler`})\` (09 MO-8y)`;
  // (N8-3, 2026-12-03: the row's file, as the import names its folder — the place a paste goes)
  const rowOf = (() => { const file = s.declaredIn, from = s.importAs?.from; if (file === undefined || from === undefined) return `${n}'s row`; const base = file.split("/").pop()!;
    const shown = from.startsWith(".") && from.includes("/") ? `${from.slice(0, from.lastIndexOf("/"))}/${base}` : file.includes("node_modules/") ? file.split("node_modules/").pop()! : file.includes("rx-types/") ? `rx-types/${file.slice(file.lastIndexOf("rx-types/") + "rx-types/".length)}` : base;
    return `${n}'s row, in ${shown}`; })();
  // N8-3: a row that takes the rest (\`...args: any[]\`, as a row written by hand starts) says nothing of a callback: the
  // callback's parameter is written before the rest, at its place
  { const r = (s.rowParams ?? []).findIndex(([n]) => n.startsWith("..."));
    if (r >= 0 && field === undefined && i >= r) { const [rest, rty] = s.rowParams![r]; let pad = ""; for (let k = r; k < i; k++) pad += `a${k}: any, `; return `: its declaration says so — ${n}'s row takes the rest, \`${rest}: ${rty ?? "any[]"}\`, which says nothing of a callback: the callback's parameter is written before it, \`${pad}callback: handler (...args: any[]) => unknown\`, before \`${rest}\` in ${rowOf}`; } }
  // R9-2 (2026-12-04, the corpus property, compiler/test/corpus.mjs): the place the word goes, as the row writes it — the head
  // of the parameter or of the field (`onIdle?:`), in the parameter that holds it — and the whole of it after
  const q = s.rowOpts?.[i] ? "?" : "";
  if (field !== undefined) { const ft = p?.[1] !== undefined ? fieldTy(p[1], field) : undefined; const head = p?.[1] !== undefined ? fieldHead(p[1], field) ?? field : field; return `: its declaration says so${ft !== undefined ? ` — write \`handler\` after \`${head}:\` in the record of ${pname}, in ${rowOf} (\`${head}: handler ${ft}\`)` : keyed ? ` — write \`handler\` after \`${keyed[0]}:\` in the record of ${pname}, in ${rowOf}: its index signature, the word of every field the record does not name (\`${keyed[0]}: handler ${keyed[1]}\`)` : `, the field \`${field}\` written \`handler\` in ${rowOf}`}`; }
  return `: its declaration says so${p?.[1] !== undefined ? ` — write \`handler\` after \`${p[0]}${q}:\` in ${rowOf} (\`${p[0]}${q}: handler ${p[1]}\`)` : `, ${what} written \`handler\``}`;
}
/** R9-2 (2026-12-04): the head of a field of a record type as the row writes it — its name, and `?` where it may be left out.
 *  The crate's `field_head`. */
function fieldHead(t: string, k: string): string | undefined {
  for (const seg0 of splitTop(t, "&")) {
    const seg = seg0.trim(); if (!(seg.length >= 2 && seg.startsWith("{") && seg.endsWith("}"))) continue;
    for (const f of members(seg.slice(1, -1))) { const at = f.indexOf(":"); if (at >= 0 && !f.slice(0, at).includes("(") && fieldName(f.slice(0, at)) === k) return f.slice(0, at).trim().replace(/^readonly /, ""); }
  }
  return undefined;
}
/** N8-2 (2026-12-03): a record type's index signature, as the row writes it: its key and its type. The crate's \`index_sig\`. */
function indexSig(t: string): [string, string] | undefined {
  for (const seg0 of splitTop(t, "&")) {
    const seg = seg0.trim(); if (!(seg.length >= 2 && seg.startsWith("{") && seg.endsWith("}"))) continue;
    for (const f of members(seg.slice(1, -1))) { const m = memberSplit(f); if (m && m[0].trim().startsWith("[")) return [m[0].trim(), m[1].trim()]; }
  }
  return undefined;
}
/** N7-3 (2026-12-02, the seventh review's b06): the spelling that works for a statement closure written where the component
 *  computes and called later, from an event (a library's listener, d3's `.on("zoom", …)`): an action of the component, given
 *  by name — with the closure's own parameters, under a name nothing in scope has. The crate's `action_spelling`. */
function actionSpelling(params: string[], ptypes: (string | undefined)[] | undefined, env: Env): string {
  let name = "handle"; for (let k = 2; env.lookup(name) || lang(env, name); k++) name = `handle${k}`;
  const ps = params.map((p, i) => ptypes?.[i] !== undefined ? `${p}: ${ptypes[i]}` : p);
  return `. Where it runs later — called from an event, as a listener a library adds — it is an action of the component, given by name: \`action ${name}(${ps.join(", ")}) { … }\`, with this closure's statements as its body, declared in the component, and \`${name}\` written where the closure is`;
}
/** N7-1: the type a record type, as a row writes it, gives a field (`{ onChange: (v: number) => void }` at `onChange`). The
 *  crate's `field_ty`. */
function fieldTy(t: string, k: string): string | undefined {
  for (const seg0 of splitTop(t, "&")) {
    const seg = seg0.trim(); if (!(seg.length >= 2 && seg.startsWith("{") && seg.endsWith("}"))) continue;
    for (const f of members(seg.slice(1, -1))) { const at = f.indexOf(":"); if (at >= 0 && !f.slice(0, at).includes("(") && fieldName(f.slice(0, at)) === k) return f.slice(at + 1).trim(); }
  }
  return undefined;
}
/** W-1a (2026-11-30, the fourth review's N4-6): what a `try` body may throw to its `catch` — each `throw`'s value in it,
 *  and in what it nests (a nested `try`'s body only where nothing catches there). `throw todos[0]` then `catch (e) {
 *  e.tags.push(…) }` changed a row in place unseen: the binding held nothing. The crate's `thrown_in`. */
function thrownIn(ss: Stmt[], out: Expr[] = []): Expr[] {
  for (const s of ss) switch (s.k) {
    case "throw": out.push(s.e); break;
    case "sif": thrownIn(s.t, out); thrownIn(s.f, out); break;
    case "for": thrownIn(s.body, out); break;
    case "action": thrownIn(s.body, out); break;
    case "try": if (!s.handler) thrownIn(s.body, out); thrownIn(s.handler ?? [], out); thrownIn(s.fin ?? [], out); break;
  }
  return out;
}
/** Two paths meet when one is the other, holds it or is inside it. */
function pathsMeet(a: string[], b: string[]): boolean { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return false; return true; }
/** ST-1, R10-1: what holds a source whole (`Check.heldWhole`). */
type Whole = { obj?: string; first?: string; record?: boolean; ty?: string };
/** ST-1, R10-1 (2026-12-05): WRITE_TO_NON_SOURCE for a path into a source the runtime holds whole — what does the
 *  write: a whole value written to the source (a record that begins as `null`), or a helper of JavaScript's that sets the
 *  property (an element's, an instance's: no state of the program's), its module, its `.d.ts` and its call printed whole. */
/** ST-1, W-1 (2026-12-05): a property set JavaScript's way — the helper's module, its `.d.ts`, its import and the call
 *  that does the write, printed whole (compiler/test/paste-apply.mjs's `setter` pastes it). The crate's `setter_text`. */
export function setterText(name: string, path: (string | Expr)[], e: Expr, ty: string, text: (x: Expr) => string = show): string {
  const v = text(e);
  const last = [...path].reverse().find((p): p is string => typeof p === "string") ?? "value";
  const fn = `set${last[0].toUpperCase()}${last.slice(1)}`.replace(/[^\w$]/g, "");
  const vty = e.k === "lit" ? (typeof e.v === "string" ? "string" : typeof e.v === "number" ? "number" : typeof e.v === "boolean" ? "boolean" : "any") : e.k === "tpl" ? "string" : "any";
  // (a computed key is a parameter of the helper's: `(o, k0, v) => { o.rows[k0].done = v }`)
  const keys = path.filter((p): p is Expr => typeof p !== "string"), kps = keys.map((_, i) => `k${i}`);
  let ki = 0; const jpath = path.map(p => typeof p === "string" ? `.${p}` : `[k${ki++}]`).join("");
  return `set in JavaScript — a helper in a \`.js\` module of the app's, \`export const ${fn} = (${["o", ...kps, "v"].join(", ")}) => { o${jpath} = v }\` in ./set.js, its types beside it in ./set.d.ts for TypeScript, \`export declare function ${fn}(${[`o: ${ty}`, ...kps.map(k => `${k}: any`), `v: ${vty}`].join(", ")}): void\`, imported, \`import { ${fn} } from "./set.js"\`, and the write called as \`${fn}(${[name, ...keys.map(text), v].join(", ")})\``;
}
export function wholeWriteMsg(name: string, path: (string | Expr)[], e: Expr, w: Whole, text: (x: Expr) => string = show): string {
  const ptext = path.map(p => typeof p === "string" ? `.${p}` : `[${text(p)}]`).join(""), v = text(e);
  const helper = setterText(name, path, e, w.ty ?? "any", text);
  const names = path.every(p => typeof p === "string") ? path as string[] : undefined;
  const nest = (base: string, ks: string[]): string => ks.length ? `{ ...${base}, ${ks[0]}: ${nest(`${base}.${ks[0]}`, ks.slice(1))} }` : v;
  const one = path.length === 1 && typeof path[0] !== "string" ? `\`${name} := ${name}.with(${text(path[0] as Expr)}, ${v})\`` : undefined;
  const whole = names ? `\`${name} := ${nest(name, names)}\`` : one;
  if (w.obj) return `${name}${ptext} := …: ${name} holds ${/^([AEIOU]|HTML|SVG|URL|RTC|IDB|MIDI)/.test(w.obj) ? "an" : "a"} ${w.obj}, which is no record and no list: the runtime keeps it whole, as a signal keeps a number (ST-1), and a path written into it is no change of ${name} — a property of an element or of a JavaScript object (a video's \`volume\`, a canvas's \`width\`, an instance's field) is no state of the program's: it is ${helper}`;
  return `${name}${ptext} := …: ${name} begins as ${w.first}, so the runtime holds it whole, as a signal (ST-1: a source is a store, written along its paths, only when its first value is a record or a list), and a path written into it is no change it can make — ${w.record ? "" : "for a record or a list, "}${whole ? `write it whole, ${whole}` : `write it whole, a new value made from it (\`${name} := …\`)`}${w.record ? "" : `; for an element or a JavaScript object, its property is ${helper}`}`;
}
function pathText(p: string[]): string { return p.map(k => /^\d+$/.test(k) ? `[${k}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`).join(""); }
/** The read path a write feeds: none when it feeds none of them. */
function effFeeds(w: EffWrite, r: EffRead): string[] | undefined {
  if (r.eq) return w.refresh ? [] : undefined;
  return w.refresh ? [] : r.paths.find(p => pathsMeet(p, w.path));
}
/** A path written with names and literal keys: `form.q`, `rows[0].done`. */
function staticChain(e: Expr): { name: string; path: string[] } | undefined {
  if (e.k === "id") return { name: e.name, path: [] };
  if (e.k === "member") { const c = staticChain(e.o); return c && { name: c.name, path: [...c.path, e.p] }; }
  if (e.k === "index") { const k = litKey(e.i), c = k === undefined ? undefined : staticChain(e.o); return c && { name: c.name, path: [...c.path, k!] }; }
  return undefined;
}
/** A write target's path as far as it is written with names and literal keys; `whole`: all of it is. */
function staticPath(path: (string | Expr)[]): { path: string[]; whole: boolean } {
  const out: string[] = [];
  for (const p of path) { const k = typeof p === "string" ? p : litKey(p); if (k === undefined) return { path: out, whole: false }; out.push(k); }
  return { path: out, whole: true };
}
/** A primitive constant, as written: a literal, a negative number, a template with no hole. */
function konstOf(e: Expr): string | undefined {
  if (e.k === "lit" && (e.v === null || e.v === undefined || typeof e.v === "string" || typeof e.v === "number" || typeof e.v === "boolean")) return `${e.v === null ? "null" : typeof e.v}:${String(e.v)}`;
  if (e.k === "un" && e.op === "-" && e.e.k === "lit" && typeof e.e.v === "number") return `number:${String(-e.e.v)}`;
  if (e.k === "tpl" && e.parts.every(p => typeof p === "string")) return `string:${e.parts.join("")}`;
  return undefined;
}
/** C-3 (N1): the free names an expression reads, each with the paths it is read at — `form.q` reads `form` at `q`;
 *  a method's receiver is read (`form.items.filter(…)`: `items`), a `length` is its list's, a computed key ends the
 *  path, and a name read any other way (inside a closure, a draft block, a `catch`) is read whole. */
export function pathReads(e: Expr, bound: Set<string>, out: Map<string, string[][]>): void {
  const add = (n: string, p: string[]) => { const l = out.get(n); if (l) l.push(p); else out.set(n, [p]); };
  const go = (x: Expr): void => {
    if (x.k === "member" && x.p === "length") { go(x.o); return; }
    if (x.k === "id" || x.k === "member" || x.k === "index") { const c = staticChain(x); if (c) { if (!bound.has(c.name)) add(c.name, c.path); return; } }
    switch (x.k) {
      case "lit": case "use": case "id": return;
      case "pre": if (!bound.has(x.name)) add(x.name, []); return;
      case "peek": case "latest": case "pending": case "un": case "spread": case "omit": case "throw": go(x.e); return;
      case "await": go(x.e); if (x.init) go(x.init); return;
      case "bin": go(x.l); go(x.r); return;
      case "if": go(x.c); go(x.t); go(x.f); return;
      case "tpl": for (const p of x.parts) if (typeof p !== "string") go(p); return;
      case "member": go(x.o); return;
      case "index": go(x.o); go(x.i); return;
      case "call": go(x.f.k === "member" ? x.f.o : x.f); x.args.forEach(go); return;
      case "arr": x.items.forEach(go); return;
      case "rec": for (const f of x.fields) go("spread" in f ? f.spread : f.v); return;
      default: { const names = new Set<string>(); freeNames(x, bound, names); for (const n of names) add(n.startsWith("pre:") ? n.slice(4) : n, []); }
    }
  };
  go(e);
}
/** C-3 (N1): the paths of its draft `d` that a draft callback writes (MO-10i) — `(d) => { d.page := 1 }`: `page`, with the
 *  constant written there. A write is a statement's (`d.a.b := e`, of a turn of a loop over a path, of a row an Array's
 *  calling method hands its callback: that path), a method that changes a path in place (`d.items.push(x)`: `items`), or
 *  a path given to a fn that may change it (`mayChange`). null: not read — the callback answers a value, which replaces
 *  the draft's, or a name of the draft is bound again. */
function draftWritesOf(f: Extract<Expr, { k: "fn" }>, d: string, mayChange: (n: string) => boolean): { path: string[]; konst?: string }[] | null {
  type Ch = { path: string[]; open: boolean };                                             // open: every step so far is written
  const out: { path: string[]; konst?: string }[] = []; let whole = false;
  const roots = new Map<string, Ch>([[d, { path: [], open: true }]]); const handed = new Set<Expr>();
  const chain = (x: Expr): Ch | undefined => {
    if (x.k === "id") return roots.get(x.name);
    if (x.k === "member") { const c = chain(x.o); return c && (c.open ? { path: [...c.path, x.p], open: true } : c); }
    if (x.k === "index") { const c = chain(x.o); if (!c) return undefined; const k = litKey(x.i); return c.open && k !== undefined ? { path: [...c.path, k], open: true } : { path: c.path, open: false }; }
    return undefined;
  };
  /** What a name bound to `e` may be a path of: `e` itself, the receiver of a method, an argument of a call. */
  const from = (e: Expr): Ch | undefined => { if (e.k !== "call") return chain(e); const c = e.f.k === "member" ? chain(e.f.o) : undefined; if (c) return c; for (const a of e.args) { const x = chain(a.k === "spread" ? a.e : a); if (x) return x; } return undefined; };
  const name = (n: string, c: Ch | undefined) => { if (roots.has(n)) whole = true; else if (c) roots.set(n, { path: c.path, open: false }); };
  const ex = (x: Expr): void => {
    if (x.k === "serverfn" || x.k === "draft") return;
    if (x.k === "fn") { if (!handed.has(x) && x.params.some(p => roots.has(p))) { whole = true; return; } if (x.stmts) ss(x.stmts); else ex(x.body); return; }
    if (x.k === "call") {
      if (x.f.k === "member") {
        const c = chain(x.f.o);
        if (c && (ARRAY_MUTATORS.has(x.f.p) || BUILTIN_MUTATOR_NAMES.has(x.f.p))) out.push({ path: c.path });
        if (c && DRAFT_CALLBACKS.has(x.f.p)) for (const a of x.args) if (a.k === "fn") { handed.add(a); for (const p of a.params) name(p, c); }
      } else if (x.f.k === "id" && (roots.has(x.f.name) || mayChange(x.f.name))) for (const a of x.args) { const c = chain(a.k === "spread" ? a.e : a); if (c) out.push({ path: c.path }); }
    }
    for (const y of subExprs(x)) ex(y);
  };
  const ss = (list: Stmt[]): void => {
    for (const st of list) switch (st.k) {
      case "write": case "optimistic": {
        for (const p of st.target.path) if (typeof p !== "string") ex(p);
        ex(st.e);
        const r = st.target.ctx ? undefined : roots.get(st.target.name); if (!r) break;
        const p = staticPath(st.target.path), k = r.open && p.whole && st.k === "write" ? konstOf(st.e) : undefined;
        out.push({ path: r.open ? [...r.path, ...p.path] : r.path, ...(k !== undefined ? { konst: k } : {}) });
        break;
      }
      case "let": ex(st.e); name(st.name, from(st.e)); break;
      case "for": ex(st.e); name(st.name, from(st.e)); ss(st.body); break;
      case "expr": case "throw": ex(st.e); break;
      case "return": if (st.e) whole = true; break;
      case "sif": ex(st.c); ss(st.t); ss(st.f); break;
      case "try": ss(st.body); if (st.handler) ss(st.handler); if (st.fin) ss(st.fin); break;
      case "action": ss(st.body); break;
    }
  };
  if (f.stmts) ss(f.stmts); else if (f.body.k === "call") ex(f.body); else whole = true;
  return whole ? null : out;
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
/** MO-10k (ruled 2026-11-22): the names an expression's value may come from, **by mention**. One syntactic rule, no values
 *  followed: a value comes from the names written in the expression, except where what is written there cannot be handed
 *  on — an operand of an operator that makes a primitive (arithmetic, a comparison, `!`, `typeof`, a template), a
 *  condition, a key, the argument of a builtin that answers a primitive (`len`, `str`, `sum`, `every`, `indexOf`). A call
 *  is opaque: what it gives may be anything it was given (its callee, its arguments); a closure gives what it returns (its
 *  parameters give nothing by themselves: the call that hands them a value is where they are named). Names bound inside
 *  (`bound`) give nothing; a closure's own locals (`locals`) give what their values do. `use c` is written `use:c`, for
 *  the checks that must know a value came from where they cannot look. */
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
/** E-10, E-5a (2026-11-22, a closure given to a closure): how a closure's body uses one of its parameters, as far as
 *  what it may call goes. `callees`: the paths of the parameter it calls (`g()`, `o.total()`, `o.fmt[0]()`; a step is a
 *  field or a literal index); `passed`: what those calls are given; `any`: the parameter is used some other way that may
 *  come to a call — handed to a call, kept in a local, a record or an array, written, looped over, called through a
 *  computed slot. A read that makes a primitive (an operand, a template's part, a test), a value that is dropped, and
 *  the value the closure answers (whoever calls that is read where it is called) are none of these. */
type ParamUses = { any: boolean; callees: string[][]; passed: Expr[] };
/** The path an expression reads of `p`: `p` itself, `p.a`, `p["a"]`, `p[0]`; a computed step is `undefined`. */
function paramChain(e: Expr, p: string): (string | undefined)[] | undefined {
  if (e.k === "id") return e.name === p ? [] : undefined;
  if (e.k === "member") { const c = paramChain(e.o, p); return c && [...c, e.p]; }
  if (e.k === "index") { const c = paramChain(e.o, p); return c && [...c, litKey(e.i)]; }
  return undefined;
}
const PRIM_OPS = new Set(["+", "-", "*", "/", "%", "**", "==", "!=", "===", "!==", "<", ">", "<=", ">=", "in", "instanceof", "&", "|", "^"]);
function paramUses(n: Expr | Stmt, p: string, tail: boolean, prim: boolean, u: ParamUses): void {
  const rest = (x: Expr | Stmt) => { for (const k of subExprs(x as Expr)) paramUses(k, p, false, false, u); };
  switch (n.k) {
    // statements (a `throw` is an expression's shape)
    case "expr": paramUses(n.e, p, false, true, u); return;                                // its value is dropped
    case "return": if (n.e) paramUses(n.e, p, true, false, u); return;
    case "sif": paramUses(n.c, p, false, true, u); for (const s of [...n.t, ...n.f]) paramUses(s, p, false, false, u); return;
    case "write": case "optimistic": for (const seg of n.target.path) if (typeof seg !== "string") paramUses(seg, p, false, false, u); paramUses(n.e, p, false, false, u); return;
    case "let": case "refresh": case "affects": case "action": case "for": case "try": rest(n); return;
  }
  const e = n as Expr;
  if (paramChain(e, p) !== undefined) { if (!(tail || prim)) u.any = true; return; }
  switch (e.k) {
    case "call": {
      const path = paramChain(e.f, p);
      if (path === undefined) paramUses(e.f, p, false, false, u);
      else if (path.some(k => k === undefined)) u.any = true;
      else { u.callees.push(path as string[]); u.passed.push(...e.args); }
      for (const a of e.args) paramUses(a, p, false, false, u);
      return;
    }
    case "fn":
      if (e.params.includes(p)) return;                                                    // another value under the name
      if (e.stmts) for (const st of e.stmts) paramUses(st, p, false, false, u); else paramUses(e.body, p, true, false, u);
      return;
    case "bin": { const pr = prim || PRIM_OPS.has(e.op); paramUses(e.l, p, tail && !pr, pr, u); paramUses(e.r, p, tail && !pr, pr, u); return; }
    case "un": paramUses(e.e, p, false, true, u); return;
    case "tpl": for (const part of e.parts) if (typeof part !== "string") paramUses(part, p, false, true, u); return;
    case "if": paramUses(e.c, p, false, true, u); paramUses(e.t, p, tail, prim, u); paramUses(e.f, p, tail, prim, u); return;
    case "index": paramUses(e.o, p, false, false, u); paramUses(e.i, p, false, true, u); return;
    default: rest(e);
  }
}
/** Every provision a program writes, by its context's name, and every name it declares by `action`: read from the text. */
function providesIn(decls: Decl[], view: Markup[], provided: Map<string, Expr[]>, actions: Set<string>): void {
  for (const d of decls) {
    if (d.k === "provide") { if (!provided.has(d.name)) provided.set(d.name, []); provided.get(d.name)!.push(d.e); }
    else if (d.k === "action") actions.add(d.name);
    else if (d.k === "component") providesIn(d.decls, d.view, provided, actions);
    else if (d.k === "fn") providesIn(d.decls, [], provided, actions);
  }
  for (const m of view) switch (m.k) {
    case "el": providesIn([], m.children, provided, actions); break;
    case "mif": providesIn(m.tDecls, m.t, provided, actions); providesIn(m.fDecls, m.f, provided, actions); break;
    case "mfor": case "mview": case "portal": providesIn(m.decls, m.body, provided, actions); break;
    case "loading": case "errored": providesIn([], m.fallback, provided, actions); providesIn(m.decls, m.body, provided, actions); break;
  }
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
    case "member": case "index": {                                                         // a slot of a literal written here is that slot: `[clock, 5][1]` is `5`
      const lp = literalPart(e); if (lp) { go(lp); return; }
      go(e.o);
      return;
    }
    case "call": if (e.f.k === "id" && scalar(e.f.name, bound.has(e.f.name) || locals.has(e.f.name) || !builtin.builtin(e.f.name))) return; go(e.f); e.args.forEach(go); return;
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
/** MO-11g: a JS fn that, called among a factory's arguments, hands the components it is given on to the factory — one
 *  declared (or imported) `pure` that makes nothing: it keeps nothing, and what it is given comes back only in its result
 *  (MO-10k's reading of `pure` at the JS boundary). An io fn, or one that instantiates, may keep or render them itself. */
const handsOn = (g: Sym | undefined): boolean => !!g && g.kind === "import" && !!g.pureFn;
/** RFC 14 (bounded, 2026-11-21): the methods called on a name outside `peek` and closures (`route.addChildren(…)`):
 *  a method of a stable instance is a call whose answer may change (E-10). */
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
export function subExprs(e: Expr): Expr[] {
  const out: Expr[] = [];
  for (const v of Object.values(e as object)) {
    if (Array.isArray(v)) { for (const x of v) if (x && typeof x === "object") { if ("k" in x) out.push(x as Expr); else if ("v" in x) out.push((x as { v: Expr }).v); else if ("spread" in x) out.push((x as { spread: Expr }).spread); } }
    else if (v && typeof v === "object" && "k" in (v as object)) out.push(v as Expr);
  }
  return out;
}
/** E-5a: the outermost `peek`s of an expression, outside closures (a closure's body is read when it is called). */
/** N7-3 (2026-12-02): the names a module hands on — called (`f()`), a method's receiver (`x.m()`, `x.a.m()`), a call's
 *  argument (`g(x)`), a component's prop (`<Field of={x}>`) — as against one that is only read. The crate's `handed_names`. */
function handedNames(p: Program): Set<string> {
  const out = new Set<string>();
  const root = (e: Expr): string | undefined => { let r = e; while (r.k === "member" || r.k === "index") r = r.o; return r.k === "id" ? r.name : undefined; };
  const unspread = (e: Expr): Expr => e.k === "spread" ? e.e : e;
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(walk); return; } if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    if (o.k === "call") { const c = o as Extract<Expr, { k: "call" }>; const r = root(c.f); if (r !== undefined) out.add(r); for (const a of c.args) { const u = unspread(a); if (u.k === "id") out.add(u.name); } }
    if (o.k === "el" && typeof o.tag === "string" && (/^[A-Z]/.test(o.tag) || o.tag.includes("."))) for (const a of o.attrs as { e: Expr }[]) { const u = unspread(a.e); if (u.k === "id") out.add(u.name); }
    for (const v of Object.values(o)) walk(v);
  };
  walk(p.decls); walk(p.view);
  return out;
}
/** MO-11q, 07 §4: `<wardic.div>`, where wardic is a name of the module — a tag that begins with a small letter is an
 *  element's, and a member component is applied through a name with a capital. */
export function memberTagLowercase(tag: string): string {
  const head = tag.slice(0, tag.indexOf(".")); const cap = head[0].toUpperCase() + head.slice(1); const rest = tag.slice(head.length);
  return `<${tag}> is not ${head}'s member ${rest.slice(1)}: a tag is a component's by its capital (07 §4), so this is an element named "${tag}", which no element is — import ${head} under a capital, \`import { ${head} as ${cap} }\`, and apply the member, <${cap}${rest}> (declared \`export component ${tag}(…)\`, MO-11q)`;
}
/** N7-3 (2026-12-02, the seventh review's b02): `<ctx.Provider>` where `ctx` is a value the component made (a library's
 *  README: `ctx = createDragContext(…)`) — the one-line JS hand-back that works, under names nothing in scope has. The
 *  crate's `member_tag_local`. */
export /** MO-11k (2026-12-02, the cold start's N4): `<Router>{view (p) { … }}</Router>` where `Router = createRouter(…)` — the
 *  component a JS factory made takes what the factory's declaration says, here a bare `Component`, so it takes no view
 *  lambda; where the factory nests its records (`nests(children in component)`), the layout is a record around the rest. */
function viewMadeBy(tag: string, fn: string, nests: { kids: string; inside: string } | undefined): string {
  return `. <${tag}> is the component ${fn}(…) makes, and ${fn}'s declaration gives it no \`children\` function` + (nests
    ? `: ${fn} nests a record's \`${nests.kids}\` in its \`${nests.inside}\` (\`nests(${nests.kids} in ${nests.inside})\`), so write the layout as a record around the others, \`{ ${nests.inside}: Layout, ${nests.kids}: [ … ] }\`, where Layout shows \`{props.children}\` (a router's root layout is a route with no path)`
    : `: render it as \`<${tag} />\`, and put what the view would show around it or in the components it is given`);
}
function memberTagLocal(tag: string, bound: (n: string) => boolean): string {
  const dot = tag.indexOf("."), head = tag.slice(0, dot), m = tag.slice(dot + 1), low = m ? m[0].toLowerCase() + m.slice(1) : "", cap = m ? m[0].toUpperCase() + m.slice(1) : "";
  const free = (n: string) => { let x = n; for (let k = 2; bound(x); k++) x = `${n}${k}`; return x; };
  const f = free(`${low}Of`), c = free(cap);
  return `<${tag}> is not ${head}'s member ${m}: a tag is a component's by its capital (07 §4), so this is an element named "${tag}", which no element is — and ${head} is a value made here, not an import: a component that is a field of what a call answers is applied through a name of its own, which a JS module of the app's hands back. Write \`export const ${f} = (made) => made.${m}\` in ./${low}.js and \`export pure fn ${f}(made: { ${m}: Component }): Component\` in ./${low}.d.rx beside it, then \`import { ${f} } from "./${low}.js"\`, \`${c} = ${f}(${head})\` in the component, and <${c}> here (MO-11q)`;
}
/** MO-11a, MO-8k: what UNKNOWN_COMPONENT says for a JS import — where its declaration goes, and for a package how to draft one. */
export function unknownJsComponent(tag: string, from?: string, noRow = false): string {
  const pkg = from !== undefined && !from.startsWith(".") && !from.startsWith("/");
  // (2026-12-01, the fifth review's N5-6) a package whose declaration is there, and has no such export
  if (pkg && noRow) return `<${tag}> is imported from ${from}, whose declaration (drafted from its types) has no export ${tag}: the package exports no such name — check the name and the version (TypeScript says the same, TS2305) (MO-8k, MO-11a)`;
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
  escapes: string[]; exported: string[]; aliases: [string, string][]; deferred: { line: number; peek: Expr; p: Ch; o: Ch; at?: { col: number; end: { line: number; col: number } } | {} }[] };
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
    const d: Diagnostic = { code: "SNAPSHOT_KEPT", rule: "E-5a", line: x.line, ...x.at, msg: keptMsg(x.peek as Extract<Expr, { k: "peek" }>, `${show((x.peek as Extract<Expr, { k: "peek" }>).e)} changes`), file: path };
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
/** MO-13i: a value that asks, or keeps what it was, is one equation's: its parts are read off that equation. */
function asksOrKeeps(x: unknown): boolean {
  if (!x || typeof x !== "object") return false;
  if (Array.isArray(x)) return x.some(asksOrKeeps);
  const k = (x as { k?: string }).k;
  return k !== "fn" && (k === "await" || k === "pre" || k === "draft" || k === "omit" || Object.values(x).some(asksOrKeeps));
}
/** MO-13i: what a fn's result is made of. An action; one value, read (`reader`: it changes, with the rows it is read with) or
 *  plain (made once), and the parts of it that are actions; a record or a tuple of such. */
export type Result =
  | { k: "io" }
  | { k: "leaf"; reader: boolean; rows: string[]; fails: string[]; actions: string[] }
  | { k: "rec"; fields: [string, Result][] }
  | { k: "arr"; items: Result[] };
/** MO-3: what an importer sees of each export — rows, parameters, and for a component its summary. Never its body. */
export type ExportSig =
  | { kind: "source"; question: boolean; rows: string[]; fails: string[]; actions?: string[] }
  | { kind: "eq"; rows: string[]; fails: string[]; io: boolean; actions?: string[] }
  | { kind: "fn"; /** 07 §2: `<T>`, as text */ tparams?: string; params: { name: string; ref: boolean }[]; instantiating: boolean; rows: string[]; fails: string[]; rejects: string[]; /** MO-13i: the parts of its result, where they are known */ result?: Result; /** R-io-3: the parts of its result that are actions, as paths ("": the result) */ actions?: string[]; /** RG-7b: the contexts a call of it reads above the place it is written (keys) */ uses?: string[]; /** MO-9b, W2: the paths of its parameters it calls while it runs, `p` or `p.path` (`calls(f, xs.*)`) */ calls?: string[] }
  | { kind: "action" }
  | { kind: "server"; io: boolean; params: string[]; rejects: string[] }   // 12 SF-1c
  | { kind: "errclass"; params: string[] }
  | { kind: "comp"; sig: CompSig }
  | { kind: "context"; key: string; source: boolean; dflt: boolean; rows: string[]; fails: string[]; type?: string }
  | { kind: "type"; /** what it stands for (RG-4c), where a signature can hold it */ text?: string; /** 07 §2: `<T>`, as text */ tparams?: string };                                                                   // `export type T`: importable, binds no value (MO-6c)   // an exported context: its written type is the contract (RG-7e)
export type ModSig = { file: string; exports: Map<string, ExportSig>; hosted?: Hosted[]; hosts?: Record<string, HostSite[]>; /** MO-6e: the names the module re-exports, by the module that declares them */ reexports?: Reexport[] };
export type Reexport = { from: string; names: { name: string; alias: string }[] };   // MO-11u: hosted, the calls of `renders(H)` fns that were given components; hosts, the applications of such an H the module itself roots (its mounted view, a root of a library's own)
/** MO-10f, MO-8y: what every object has, which may answer the object itself — no field of a result whose type is named, not written out. */
const OBJECT_MEMBERS = new Set(["valueOf", "toJSON", "toString", "toLocaleString", "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__proto__"]);
type Opts = { sigs?: Map<string, ModSig>; file?: string; declarations?: Map<string, JsDecl[]>; drafted?: Map<string, number>; /** MO-8y: a project's declaration read over another — the exports it has an `extend` row of */ extended?: Map<string, string[]>; extendedRows?: Map<string, Record<string, string>>; spa?: boolean; whole?: boolean; hosted?: boolean; dependency?: boolean; through?: Set<string>; placed?: Set<string>; under?: Set<string>; conformance?: boolean; /** what the module's types stand for, its own and what it imports from `.rx` */ types?: Types };   // placed, under: MO-14h — the components a host's view places (`module#Name`), and the JS components its declaration says the host renders through: a component given to a fn that `renders(H)`, H among them, is checked where the view places it   // through: MO-14f, in a host's view — the JS components the host renders through (`declaration#Name`)   // dependency: MO-1c, the module is not the program's entry: its default component is a component like any other, mounted by no one   // hosted: MO-14d, a JS host renders the module's components: its default component is no mounted view   // whole: E-5a, the modules checked are the whole program   // spa: 08 CN-3d, a client-only build

export function check(p: Program, opts: Opts = {}): Diagnostic[] { const c = new Checker(opts); c.run(p); return [...c.diags, ...judgeHosted([c.signature(p)], [], !!opts.spa)]; }
export function checkWithSignature(p: Program, opts: Opts = {}): { diags: Diagnostic[]; advice: Diagnostic[]; sig: ModSig; model: Model; peeks: PeekFacts } { const c = new Checker(opts); c.run(p); return { diags: c.diags, advice: c.advice, sig: c.signature(p), model: c.model.build(opts.file ?? "main.rx"), peeks: c.peekFacts(p) }; }
/** CN-4b / MO-3: check every module of a program, dependencies first, each against its imports' signatures only. */
export function checkModules(set: ModuleSet, spa = false, whole = false, hosts: string[] = [], judge = true): { diags: Diagnostic[]; advice: Diagnostic[]; sigs: Map<string, ModSig>; models: Map<string, Model> } {   // whole: E-5a, the modules are the whole program   // judge: MO-11u, this set is the program (a host's view is judged with the program it is the view of)
  const sigs = new Map<string, ModSig>(set.signatures ?? []); const diags: Diagnostic[] = [...set.diags];   // MO-9: a module known by its .d.rx
  const models = new Map<string, Model>();                              // CP-6: each module's resolved model
  const hostSigs: ModSig[] = [];   // MO-11u: the modules of a host's view (MO-14), judged with this program
  const facts: [string, PeekFacts][] = []; const advice: Diagnostic[] = [];   // advice: 99, the advisory rows — about a correct program, never an error
  for (const path of set.order) { const r = checkWithSignature(set.programs.get(path)!, { sigs, file: path, declarations: set.declarations, drafted: set.drafted, extended: set.extended, extendedRows: set.extendedRows, spa, whole, hosted: !!set.hosted?.has(path), dependency: path !== set.entry, through: set.through, placed: set.placed, under: set.under, conformance: set.conformance, types: typesOf(set, path) }); diags.push(...r.diags); advice.push(...r.advice); sigs.set(path, r.sig); models.set(path, r.model); facts.push([path, r.peeks]); }
  // MO-14d: a module the host's declaration imports is one a JS host renders (CP-4d), whatever the build found
  if (whole) { const all = [...new Set([...hosts, ...(set.hosted ?? [])])]; diags.push(...resolvePeeks(facts, set, all)); diags.push(...hostExports(sigs, all, spa, set.placed)); }
  if (set.host) {   // MO-14c: the host's view, checked as a program of its own; what it says is the declaration's
    const h = checkModules(set.host.set, spa, whole, hosts, false); for (const [p, x] of h.sigs) if (!sigs.has(p)) hostSigs.push(x); const at = (d: Diagnostic): Diagnostic => { if ((d.file ?? set.host!.entry) !== set.host!.entry) return d; const { col, end, ...rest } = d; const [r0, r1] = set.host!.rowLines, [gc, dc] = set.host!.treeCols; if (d.line < r0 || d.line > r1) return { ...d, file: set.host!.file }; if (d.line < r1 || col === undefined || !end || col < gc) return { ...rest, file: set.host!.file }; return { ...d, col: col - gc + dc, end: end.line === r1 ? { line: end.line, col: end.col - gc + dc } : end, file: set.host!.file }; };   // spec/99: an anchor on the row's lines is on the lowered text, not the declaration's; on the tree's first line, at another column
    const key = (d: Diagnostic) => `${d.file ?? set.entry}\0${d.line}\0${d.code}\0${d.msg}`; const have = new Set(diags.map(key)); const said = new Set(advice.map(key));
    for (const d of h.diags.map(at)) if (!have.has(key(d))) { have.add(key(d)); diags.push(d); }
    for (const d of h.advice.map(at)) if (!said.has(key(d))) { said.add(key(d)); advice.push(d); }
  }
  // MO-11u: what the components given to a fn declared `renders(H)` need is judged at the program, at every application
  // of H in it — in whichever module the call and the application are (a component's `uses` is judged at its application)
  if (judge) {
    const hostedBy = [...new Set([...hosts, ...(set.hosted ?? [])])].flatMap(h => [...(sigs.get(h)?.exports ?? [])].flatMap(([n, x]) => x.kind === "comp" && !set.placed?.has(`${h}#${n}`) && x.sig.hosts ? [x.sig.hosts] : []));   // CP-4d: a component a JS host applies, with nothing above it
    const have = new Set(diags.map(d => `${d.file ?? set.entry}\0${d.line}\0${d.code}\0${d.msg}`));
    for (const d of judgeHosted([...sigs.values(), ...hostSigs], hostedBy, spa)) { const k = `${d.file ?? set.entry}\0${d.line}\0${d.code}\0${d.msg}`; if (!have.has(k)) { have.add(k); diags.push(d); } }
  }
  return { diags, advice, sigs, models };
}

/** MO-11u: a fn declared `renders(H)` hands the components it is given to H, which renders them later, any number of times,
 *  among its children. So each is checked as applied there, with no arguments, at every application of H in the program:
 *  what it lets out of H's children (its failures, the contexts it uses, a first load it waits on) must be discharged
 *  above one of them: which application a call is for is the library's to say (an id, the nearest), so a need that one
 *  application meets is let be (revised 2026-11-24). With no application of H anywhere, nothing renders them yet, and they are held to the least H could
 *  have above it: what H itself uses and provides (already taken off), under a root of its own (MO-11s). */
export function judgeHosted(sigs: ModSig[], extra: Record<string, HostSite[]>[], spa: boolean): Diagnostic[] {
  const sites = new Map<string, HostSite[]>(); const seen = new Set<string>();
  const add = (r?: Record<string, HostSite[]>) => { for (const [k, xs] of Object.entries(r ?? {})) sites.set(k, [...(sites.get(k) ?? []), ...xs]); };
  for (const s of sigs) { if (seen.has(s.file)) continue; seen.add(s.file); add(s.hosts); }
  for (const r of extra) add(r);
  // a component given to such a fn may itself apply a host (a routed layout with the app's `<Toaster />` in it): that
  // place is wherever its own host renders it — what is above it there, and what is above the host — to a fixed point
  const calls: Hosted[] = []; seen.clear();
  for (const s of sigs) { if (seen.has(s.file)) continue; seen.add(s.file); calls.push(...(s.hosted ?? [])); }
  for (let changed = true; changed;) {
    changed = false;
    for (const h of calls) for (const [k, xs] of Object.entries(h.inner ?? {})) for (const b of [...(sites.get(h.host) ?? [])]) for (const x of xs) {
      const y: HostSite = { f: joinCatch(x.f, b.f), p: joinCatch(x.p, b.p) }; const cur = sites.get(k) ?? [];
      if (!cur.some(z => siteKeyOf(z) === siteKeyOf(y))) { cur.push(y); sites.set(k, cur); changed = true; }
    }
  }
  const out: Diagnostic[] = []; seen.clear();
  for (const s of sigs) {
    if (seen.has(s.file)) continue; seen.add(s.file);
    for (const h of s.hosted ?? []) {
      const at = sites.get(h.host) ?? []; const none = !at.length; const xs = none ? [{ f: new Set<string>(), p: new Set<string>() } as HostSite] : at;
      const where = none
        ? `${h.fn}() is declared \`renders(${h.name})\`, and the program applies <${h.name}> nowhere: what it is given is checked under a root of its own, with what <${h.name}> itself uses and provides (MO-11u, MO-11s)`
        : `${h.fn}() is declared \`renders(${h.name})\`: what it is given is rendered beneath <${h.name}>, and no place the program applies it has that above it (MO-11u)`;
      const file = { ...(s.file ? { file: s.file } : {}), ...(h.col !== undefined && h.end ? { col: h.col, end: h.end } : {}) };
      for (const cls of h.fails) if (xs.every(x => !caught(x.f, cls))) out.push({ code: "UNHANDLED_FAILURE", rule: "R-f-5", line: h.line, msg: `a component given to ${h.fn}() can fail with ${cls} where it renders, and no errored boundary above ${none ? "it" : `any application of <${h.name}>`} discharges ${cls} — ${where}: put <${h.name}> under \`errored fallback(e${cls === "Error" ? "" : `: ${cls}`}) { … } { … }\`, or catch it inside the component`, ...file });
      for (const k of h.requires) {
        if (xs.some(x => x.p === "all" || x.p.has(k))) continue;
        if (k === HOLD) out.push({ code: spa ? "ASYNC_OUTSIDE_LOADING_BOUNDARY" : "CLIENT_QUESTION_UNHELD", rule: spa ? "CN-3d" : "SV-7b", line: h.line, msg: `a reader in a component given to ${h.fn}() can have no value yet, and no \`loading\` region above ${none ? "it" : `any application of <${h.name}>`} holds it — ${where}: put <${h.name}> under \`loading fallback { … } { … }\`, or the reader under one inside the component`, ...file });
        else out.push({ code: "CONTEXT_NOT_FOUND", rule: "RG-7b", line: h.line, msg: `a component given to ${h.fn}() uses ${keyName(k)} (declared in ${k.split("#")[0].split("/").pop()}), and no provision of it is above ${none ? "it" : `any application of <${h.name}>`} — ${where}: provide it above <${h.name}>, or give the component the value as a prop`, ...file });
      }
    }
  }
  return out;
}

/** 11 CP-4d: a component a JS host renders (`pages.rx?rx-lib`) is applied where the checker cannot see, so nothing above
 *  it is credited to it — the cautious placement (09 MO-11s), a root of its own. What its summary lets out of its root is
 *  therefore unhandled: a failure no boundary of its own discharges, a context nothing in it provides, a first load
 *  nothing in it holds. */
function hostExports(sigs: Map<string, ModSig>, hosts: string[], spa: boolean, placed?: Set<string>): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const h of hosts) for (const [name, x] of sigs.get(h)?.exports ?? []) {
    if (x.kind !== "comp") continue;
    if (placed?.has(`${h}#${name}`)) continue;   // MO-14d: the host's declaration says where it renders this one
    const why = `${name} is exported from a module a JS host renders (\`?rx-lib\`): JS applies it where the checker cannot see, so no boundary or provision above it is credited (CP-4d)`;
    for (const o of x.sig.own) { const n = Number(o.at?.split(":").pop()); out.push({ code: "UNHANDLED_FAILURE", rule: "R-f-5", line: Number.isInteger(n) ? n : 1, msg: `a reader of ${o.what} (in <${name}>) can fail with ${o.cls} and no catch or errored boundary inside ${name} discharges it — ${why}: show it where it is read, \`errored fallback(e) { … } { … }\` inside the component`, file: h }); }
    for (const k of x.sig.requires) {
      if (k === HOLD) out.push({ code: spa ? "ASYNC_OUTSIDE_LOADING_BOUNDARY" : "CLIENT_QUESTION_UNHELD", rule: spa ? "CN-3d" : "SV-7b", line: 1, msg: `a reader in <${name}> can have no value yet, and no \`loading\` region inside ${name} holds it — ${why}: put the reader under \`loading fallback { … } { … }\` inside the component`, file: h });
      else out.push({ code: "CONTEXT_NOT_FOUND", rule: "RG-7b", line: 1, msg: `use ${keyName(k)} (in <${name}>): no provision of it inside ${name} — ${why}: provide it inside the component, or take the value as a prop`, file: h });
    }
  }
  return out;
}

// ---------------------------------------------------------------- R-8: a handler's snapshot (UNGUARDED_SNAPSHOT)
/** R-8: one site's props — the props value's name and the site's `(field, value, scope)` triples (`sureParts`). */
type SiteArg = [string, Expr, Env];
type SiteArgs = [string, SiteArg[]] | undefined;
type CV = { t: "b"; v: boolean } | { t: "n"; v: number } | { t: "s"; v: string } | { t: "nil" };
const truthy = (c: CV): boolean => c.t === "b" ? c.v : c.t === "n" ? c.v !== 0 : c.t === "s" ? c.v !== "" : false;
const cvEq = (a: CV, b: CV): boolean => a.t === b.t && (a.t === "nil" || (a as { v: unknown }).v === (b as { v: unknown }).v);
/** A value known at this site: a literal, a prop the site binds to a literal, and `!`, `==`, `!=`, `&&`, `||` over them. */
function constEval(e: Expr, site: SiteArgs): CV | undefined {
  switch (e.k) {
    case "lit": { const v = e.v; return typeof v === "boolean" ? { t: "b", v } : typeof v === "number" ? { t: "n", v } : typeof v === "string" ? { t: "s", v } : v === null || v === undefined ? { t: "nil" } : undefined; }
    case "member": { if (!site || e.o.k !== "id" || e.o.name !== site[0]) return undefined; const a = site[1].find(x => x[0] === e.p); return a && a[1].k === "lit" ? constEval(a[1], undefined) : undefined; }
    case "un": { if (e.op !== "!") return undefined; const v = constEval(e.e, site); return v && { t: "b", v: !truthy(v) }; }
    case "bin": {
      if (e.op === "==" || e.op === "===" || e.op === "!=" || e.op === "!==") { const l = constEval(e.l, site); if (!l) return undefined; const r = constEval(e.r, site); if (!r) return undefined; return { t: "b", v: cvEq(l, r) === (e.op === "==" || e.op === "===") }; }
      if (e.op === "&&") { const a = constEval(e.l, site); return a === undefined ? undefined : !truthy(a) ? a : constEval(e.r, site); }
      if (e.op === "||") { const a = constEval(e.l, site); return a === undefined ? undefined : truthy(a) ? a : constEval(e.r, site); }
      return undefined;
    }
  }
  return undefined;
}
/** R-8: the parts of `e` that every evaluation reads: the left of `&&`, `||`, `??` and the test of `?:`, and what they
 *  lead to only when the site's props decide it (`col == "done" && props.full` reads `props.full` only in the done column). */
function sureParts(e: Expr, site: SiteArgs, out: Expr[] = []): Expr[] {
  if (e.k === "bin" && (e.op === "&&" || e.op === "||" || e.op === "??")) {
    sureParts(e.l, site, out); const v = constEval(e.l, site);
    if (v !== undefined && (e.op === "&&" ? truthy(v) : e.op === "||" ? !truthy(v) : v.t === "nil")) sureParts(e.r, site, out);
  } else if (e.k === "if") { sureParts(e.c, site, out); const v = constEval(e.c, site); if (v !== undefined) sureParts(truthy(v) ? e.t : e.f, site, out); }
  else if (e.k !== "fn") out.push(e);
  return out;
}
/** Whether `e` reads `root.f` (or the whole `root`, as a spread or an argument). */
function readsMember(e: Expr, root: string, f: string): boolean {
  const stack: Expr[] = [e];
  while (stack.length) {
    const x = stack.pop()!;
    if (x.k === "member" && x.o.k === "id" && x.o.name === root) { if (x.p === f) return true; continue; }
    if (x.k === "id" && x.name === root) return true;
    stack.push(...subExprs(x));
  }
  return false;
}
/** `readsMember` over the parts of `e` that every evaluation reads (`sureParts`). */
function readsMemberSure(e: Expr, root: string, f: string, site: SiteArgs): boolean {
  return sureParts(e, site).some(p => p.k === "bin" ? readsMemberSure(p.l, root, f, site) || readsMemberSure(p.r, root, f, site) : p.k === "un" ? readsMemberSure(p.e, root, f, site) : readsMember(p, root, f));
}
/** R-8: the names a handler reads as snapshots (not under `pending?` or `peek`), each with whether a `try` or a `catch`
 *  expression around it takes its failure; `locals`: the names the handler binds itself (parameters, `let`s). */
function snapshotReads(n: Expr | Stmt, caught: boolean, locals: Set<string>, out: [string, boolean][]) {
  switch (n.k) {
    case "id": out.push([n.name, caught]); return;
    case "pending": case "peek": return;
    case "fn": n.params.forEach(p => locals.add(p)); break;
    case "catch": snapshotReads(n.e, true, locals, out); snapshotReads(n.alt, caught, locals, out); return;
    case "let": case "for": locals.add(n.name); break;
    case "try": { for (const x of n.body) snapshotReads(x, caught || !!n.handler, locals, out); if (n.catchName) locals.add(n.catchName); for (const x of [...(n.handler ?? []), ...(n.fin ?? [])]) snapshotReads(x, caught, locals, out); return; }
  }
  for (const c of subExprs(n as Expr)) snapshotReads(c, caught, locals, out);
}
/** R-8 through props: `props.f` reads in a handler (the root, the field, whether a `try`/`catch` covers it). */
function propSnapshotReads(n: Expr | Stmt, caught: boolean, locals: Set<string>, out: [string, string, boolean][]) {
  switch (n.k) {
    case "member": if (n.o.k === "id") { out.push([n.o.name, n.p, caught]); return; } break;
    case "pending": case "peek": return;
    case "fn": n.params.forEach(p => locals.add(p)); break;
    case "catch": propSnapshotReads(n.e, true, locals, out); propSnapshotReads(n.alt, caught, locals, out); return;
    case "let": locals.add(n.name); break;
    case "try": { for (const x of n.body) propSnapshotReads(x, caught || !!n.handler, locals, out); if (n.catchName) locals.add(n.catchName); for (const x of [...(n.handler ?? []), ...(n.fin ?? [])]) propSnapshotReads(x, caught, locals, out); return; }
  }
  for (const c of subExprs(n as Expr)) propSnapshotReads(c, caught, locals, out);
}

class Checker {
  diags: Diagnostic[] = [];
  advice: Diagnostic[] = [];                                             // 99, the advisory rows: what the checker says about a correct program
  model = new ModelBuilder();                                           // CP-6: the resolved facts, recorded as the walk resolves them
  private opts: Opts;
  private rootEnv: Env | null = null;
  /** MO-15f: the fnStack's depth in the equation of the module's top level being walked, where it never changes (R-io-5) */
  private onceEq?: number;
  /** MO-15f (R-io-5): whether a call here is made once — a source's first value, an awaited call, an equation of the
   *  module's top level that never changes (or imperative scope: a handler, an action, an effect's apply) — so that one
   *  which writes nothing and reads what may change is honest: nothing keeps its answer and waits for it to change */
  private once(e: Expr, ctx: Ctx): boolean {
    if (ctx.scope === "imperative") return true;
    if (ctx.inFn) return false;
    if (this.handed.has(e)) return true;
    if (this.seed && this.fnStack.length === this.seed.depth) return true;
    if (this.awaited.has(e) && !this.fnStack.length) return true;
    return this.onceEq !== undefined && this.fnStack.length === this.onceEq;
  }
  /** MO-15f (R-io-5): where an io import is called once, a call that only reads needs no more than `reads` — said after the
   *  message's way through, for an import with no declaration or a draft's row (a row written by hand says its own word). */
  private readsHint(s: Sym, call?: Expr): string {
    const ia = s.importAs; if (!ia || s.draftArgs?.length) return "";
    if (s.generated === undefined && s.undeclared === undefined) {
      // re-check 13's C3 (2026-12-02, b01): a row written by hand that says io, called once — awaited, a loader's way — is
      // honest with `reads`; `pure` is true only where what it answers is its arguments' (R-io-6). The crate's `reads_hint`.
      const kind = s.ctorRow ? "class" : "fn";
      if (s.side) return "";
      const word = s.extended !== undefined ? mergedRowSay(s, { prefix: "reads" }) ?? `\`extend reads ${kind} ${ia.name}\`, in rx-types/${s.extended}.d.rx`
        : s.declaredIn === undefined ? undefined
        : s.declaredIn.includes("node_modules/") ? `\`extend reads ${kind} ${ia.name}\`, in rx-types/${ia.from}.d.rx (read over ${rowFile(s.declaredIn, ia.from)})` : `\`export reads ${kind} ${ia.name}\`, in ${rowFile(s.declaredIn, ia.from)}`;
      if (word === undefined) return "";
      const awaited = call && this.awaited.has(call) ? ", awaited: asked again when what it is given changes, or by `refresh`" : "";
      return `. It is called once here (R-io-5${awaited}): where calling it writes nothing that was there before — a loader that only asks, whose answer is the world's, not its arguments' (so \`pure\` is not true of it, R-io-6), or a call that reads what may change — the row's word is \`reads\`, ${word}`;
    }
    const oName = ia.name.split(".")[0], oAlias = ia.alias.split(".")[0];
    const imp = oName === "default" ? `import reads ${oAlias} from ${JSON.stringify(ia.from)}` : oName === oAlias ? `import reads { ${oName} } from ${JSON.stringify(ia.from)}` : `import reads { ${oName} as ${oAlias} } from ${JSON.stringify(ia.from)}`;
    return `. It is called once here (R-io-5): if calling it writes nothing that was there before — it only reads what may change (the clock, a stored value), or only makes new state of its own (a client, a cache: nothing it registers, starts or configures) — no more than \`${imp}\` is true. If it writes what was there (a library configured: \`init\`, \`use\`, \`set…\`; something started), no word of a row says so truthfully: make the call in a JavaScript module of your own, imported for its effect where the program starts (\`import "./setup.js"\`, 07 §1a), or from a handler`;
  }
  /** Re-check 14's F6: a server fn that is io for a call in its body — where that call only reads, the word that says so,
   *  and where the server fn is then honest. The crate's \`server_io_fix\`. */
  private serverIoFix(via: string, call: string, env: Env): string {
    const t = env.lookup(via.replace(/\(…\)$/, "")), ia = t?.importAs; if (!t || !ia || (t.side && t.side !== "server") || t.draftArgs?.length) return "";
    const kind = t.ctorRow ? "class" : "fn";
    // (re-check 15's c08: a row of the server's own module, \`export server fn\` — its word is \`server reads\`, in its file)
    const word = t.side === "server" ? (t.declaredIn !== undefined && !t.declaredIn.includes("node_modules/") ? `its row says so, \`export server reads ${kind} ${ia.name}\`, in ${rowFile(t.declaredIn, ia.from)}` : undefined)
      : t.extended !== undefined ? (t.extendRow !== undefined ? `say so over the row: ${mergedRowSay(t, { prefix: "reads" })}` : `say so over the row, \`extend reads ${kind} ${ia.name}\`, in rx-types/${t.extended}.d.rx`)
      : t.generated !== undefined ? `say so over the draft, \`extend reads ${kind} ${ia.name}\`, in rx-types/${t.generated}.d.rx`
      : t.undeclared !== undefined ? `say so at the import, \`import reads { ${ia.name} } from ${JSON.stringify(ia.from)}\``
      : t.declaredIn === undefined ? undefined
      : t.declaredIn.includes("node_modules/") ? `say so over its row, \`extend reads ${kind} ${ia.name}\`, in rx-types/${ia.from}.d.rx` : `its row says so, \`export reads ${kind} ${ia.name}\`, in ${rowFile(t.declaredIn, ia.from)}`;
    if (word === undefined) return "";
    return `. If ${via} writes nothing — it only reads what may change (a table, a file) — ${word}: ${call} then only reads, a loader (R-io-5, SF-1b), and awaited (\`x = await ${call}(…)\`) it is asked again when what it is given changes, or by \`refresh\` (\`pure\` is not true of it: what it answers is the server's, R-io-6). If it writes, call ${call}(…) from a handler or an action`;
  }
  /** MO-15f: IO_IN_REACTIVE (IO_IN_FN in a fn) for a `reads` call where its answer is kept — why it is not `pure`, where
   *  it would be honest, and the word that says otherwise, where it goes. The crate's `reads_refusal`. */
  private readsRefusal(s: Sym, call: string, ctx: Ctx, at: Expr) {
    const ia = s.importAs, name = ia?.name ?? call, alias = ia?.alias ?? call;
    const why = s.readsWhy !== undefined ? `rx-declare read its code: ${s.readsWhy}` : s.readsBy === "import" ? "its import says `reads`" : s.readsBy === "server" ? `its server body calls ${s.ioVia ?? "a call"}, which only reads` : "its row says `reads`";
    const kind = s.ctorRow ? "class" : "fn", v = this.boundCalls.get(at) ?? "x";
    const oName = name.split(".")[0], oAlias = alias.split(".")[0];
    const imp = ia === undefined ? "" : oName === "default" ? `import pure ${oAlias} from ${JSON.stringify(ia.from)}` : oName === oAlias ? `import pure { ${oName} } from ${JSON.stringify(ia.from)}` : `import pure { ${oName} as ${oAlias} } from ${JSON.stringify(ia.from)}`;
    const claimed = s.claimedPure ? ` The import says \`pure\`, and the draft, read from the code, says \`reads\`: the import does not lower it.` : "";
    const fix = s.readsBy === "draft" || s.claimedPure ? `say so over the draft, in rx-types/${s.generated ?? ia?.from ?? "…"}.d.rx, \`extend pure ${kind} ${name}\` (MO-8y)`
      : s.readsBy === "row" ? `its row says so, \`export pure ${kind} ${name}\`${s.declaredIn ? `, in ${rowFile(s.declaredIn, ia?.from ?? "")}` : ""}`
      : imp ? `say so at the import, \`${imp}\`, in place of \`import reads\`` : "its declaration says so";
    // (re-check 13's b02, 2026-12-02: a constructor's call is `new C(…)`, and answers no promise to await; one whose instance is
    // state of its own that lives with the component says `instantiates`. The crate's `reads_refusal`)
    const made = s.ctorRow ? ` A constructor whose instance is state of its own that lives with the component — a client, a cache — is \`instantiates\`, bound where the component is made (\`${v} = new ${alias}(…)\`)${s.readsBy === "import" ? `: take ${alias} out of \`import reads\`, and say it over the row, in rx-types/${ia?.from ?? "…"}.d.rx, \`extend class ${name} instantiates\`` : s.readsBy === "row" ? `: its row ends \`instantiates\` in place of \`reads\`, \`export class ${name}(…): … instantiates\`${s.declaredIn ? `, in ${rowFile(s.declaredIn, ia?.from ?? "")}` : ""}` : `: say it over the draft, in rx-types/${s.generated ?? ia?.from ?? "…"}.d.rx, \`extend class ${name} instantiates\``}` : "";
    // re-check 14's F4: a loader (a promise) is never offered \`pure\`: what it answers is the world's (R-io-6)
    const tail = s.readsLoader ? ` What a loader answers is the world's, not its arguments': \`pure\` is not true of it (R-io-6). A closure that answers its promise to a library that asks it again is honest too (TanStack's \`queryFn: () => ${alias}(…)\`)`
      : ` Where what it reads does not change while the page is open — the host's locale and time zone, configuration the program sets where it starts, if ever — \`pure\` is true (configuration changed later goes in as an argument, \`f(x, { locale })\`; the clock, chance and storage change by themselves and are never \`pure\`, R-io-6): ${fix}`;
    const where = `a call that only reads is honest where it is asked once: at the module's top level, as a source's first value (\`source ${v} := ${s.ctorRow ? "new " : ""}${alias}(…)\`, written again from a handler where it should change)${s.ctorRow ? "" : `, awaited (\`${v} = await ${alias}(…)\`)`}, or in a handler.${claimed}${made}${tail}`;
    if (ctx.inFn) this.err("IO_IN_FN", "R-io-5", `${call}(…) writes nothing, but reads what may change (${why}); a fn is computed again only when what it is given changes, so nothing would ask it again — ${where}`);
    else this.err("IO_IN_REACTIVE", "R-io-5", `${call}(…) writes nothing, but reads what may change (${why}), and is called where its answer is kept: a view or an equation is computed again only when what it is given changes, so nothing will ask it again, and what it shows never updates. ${where[0].toUpperCase()}${where.slice(1)}`);
  }
  constructor(opts: Opts = {}) { this.opts = opts; }
  private line_ = 1;
  /** The line diagnostics are said on now. Set from a record or a node's line, it has no node walked (`at`) until one is
   *  named after it (the crate's `set_line`). */
  private get line() { return this.line_; }
  private set line(v: number) { this.line_ = v; this.at = undefined; }
  private seq = 0;
  private hookCalls: { region: Region; fn: Sym; line: number; display: string; at?: [number, number] }[] = [];   // the calls of fns that instantiate, each in its region (RG-6a)
  private uses: Use[] = [];   // name: the context's key
  // R-f: recorded during the walk, resolved after it (every symbol's thunks exist by then)
  private readers: { region: Region; e: Expr; env: Env; line: number }[] = [];
  private eqSites: { name: string; e: Expr; env: Env; line: number }[] = [];   // R-11 (99, PROBE_BESIDE_HELD_READ): the equations, each a computation
  private actionWritten = new Set<Sym>();                                      // R-11: the sources an action's body writes (`:=`): their writes can be held
  // CN-3e: `loading on(…)` regions (the region made, its `on`) and effect inputs, by where they are
  private loadOns: { region: Region; e: Expr; env: Env; line: number }[] = [];
  private effectIns: { region: Region; e: Expr; env: Env; line: number }[] = [];
  private apps: { comp: Region; site: Region; line: number; at?: [number, number]; tag: string; args: { field: string; e: Expr; env: Env }[]; passed: { field: string; e: Expr; env: Env }[] }[] = [];   // passed: every attribute, handlers too (O-3)
  private actions: { name: string; body: Stmt[]; env: Env; line: number; at?: [number, number]; /** a handler that is an action: its parameters */ params?: string[] }[] = [];
  private scalarAliases = new Set<string>();
  private handlers: { attrs: { name: string; e: Expr }[]; kids: Markup[]; h: Expr; env: Env; region: Region; line: number; what: string }[] = [];   // AC-3a: element handlers, by where they are
  private ownCtx: string[] = [];   // RG-7b: the contexts whose provision's expression is being read: a `use` of one there is what is above it
  private provisions: { key: string; e: Expr; env: Env; block?: Region }[] = [];   // block: of a context that holds a view, the region of its `provide`
  private textGiven = new Set<string>();                                                   // RG-4c: the contexts that hold a view and are given a value somewhere: text
  private carriedFns: { key: string; comp: Sym; view: string; block: Region }[] = [];       // RG-4c: `provide item = props.f` of a view with a parameter: the component, its prop, the block
  private shownUse: Expr | null = null;                                                    // RG-4c: the `use` of a context that holds a view that a reader shows
  /** SV-7a (2026-12-03): what a JavaScript import bound (a JS module's, a package's): `new` of it is a call of its
   *  constructor, under its row's words (a class row, `export class C(…)`, or a fn's), as a factory's call is */
  private jsImports = new Set<Sym>();
  private importSyms = new Set<Sym>();                                                     // MO-1d: what imports bound; a nested block may not shadow it
  private later: (() => void)[] = [];
  private importedAs = new Map<Env, Map<string, { key: string; reexport: boolean }>>();   // MO-6e: what each imported name of a block is, and whether it is given on
  private compSyms = new Map<Region, Sym>();
  private rowsBusy = new Set<string>();
  private retains = new Map<Region, Map<string, Set<string>>>();   // O-3: per component, the props it stores where they outlive it — "d:<depth>" (a source), "p:<key>" (a provision above)
  private nss: string[] = [];   // MO-6d: the module's namespaces; a member is `Select$Item` to the checker and `Select.Item` to its reader
  private err(code: string, rule: string, msg: string) { this.errAt(this.at, code, rule, msg); }
  /** A diagnostic about `n` (its anchor, a node or a span), said on the line diagnostics are said on now. */
  private errOn(n: object | [number, number] | undefined, code: string, rule: string, msg: string) { this.errAt(Array.isArray(n) ? n : spanOf(n), code, rule, msg); }
  private errAt(sp: [number, number] | undefined, code: string, rule: string, msg: string) {
    for (const n of this.nss) { if (code === "UNBOUND" && msg.startsWith(`${n} is not declared here`)) msg = `${n} is a namespace (\`import * as ${n}\`): it is named as the first part of a tag or of a type, \`<${n}.Item>\`, and is no value (MO-6d)`; msg = msg.replaceAll(`${n}$`, `${n}.`); }
    const line = this.line, at = this.place(sp);
    if (!this.diags.some(d => d.code === code && d.line === line && d.msg === msg)) this.diags.push({ code, rule, line, ...at, msg, ...(this.opts.file ? { file: this.opts.file } : {}) });
  }
  /** The anchor of a diagnostic said now about `sp` (spec/99 *Where a diagnostic is*): `sp` without its white space, where
   *  it starts on the diagnostic's line — an anchor never moves the line, the diagnostic's key (the crate's `place`). */
  private place(sp: [number, number] | undefined): { col: number; end: { line: number; col: number } } | {} {
    sp = this.trimmed(sp); const pos = sp && this.pos ? this.pos(sp[0]) : undefined;
    if (!sp || !pos || pos.line !== this.line) return {};
    const end = this.pos!(sp[1]);
    return { col: pos.col, end: { line: end.line, col: end.col } };
  }
  /** A diagnostic said after the walk about `sp` (a record's node): said on `sp`'s line and anchored on it; with no node,
   *  on `line` and `at` (the run's, the record's). Moves the line — for what a record carries, not the walk's node. */
  private onNode(sp: [number, number] | undefined, line: number, at: [number, number] | undefined) {
    const pos = sp && this.pos ? this.pos(this.trimmed(sp)![0]) : undefined;
    if (pos) { this.line = pos.line; this.at = sp; } else { this.line = line; this.at = at; }
  }
  /** SV-7d: the node `contentCheck` is at — what a content-model diagnostic is placed on. */
  private ccAt: [number, number] | undefined;
  private src = "";
  /** `sp` without the white space it begins and ends with (a text of markup is read from the end of what is before it). */
  private trimmed(sp: [number, number] | undefined): [number, number] | undefined {
    if (!sp) return sp; const t = this.src.slice(sp[0], sp[1]); if (!t) return sp;
    return [sp[0] + t.length - t.trimStart().length, sp[0] + t.trimEnd().length];
  }
  /** The first place `name` is written as a whole name inside `sp` (a declaration's name, after its words), or `sp`. */
  private nameIn(sp: [number, number] | undefined, name: string): [number, number] | undefined {
    if (!sp) return sp; const t = this.src.slice(sp[0], sp[1]); const w = /[A-Za-z0-9_$]/;
    for (let i = t.indexOf(name); i >= 0; i = t.indexOf(name, i + 1)) { const e = i + name.length; if ((i === 0 || !w.test(t[i - 1])) && (e === t.length || !w.test(t[e]))) return [sp[0] + i, sp[0] + e]; }
    return sp;
  }
  /** A declaration's name, what a diagnostic about the declaration is placed on; one with no name, itself. */
  private declAt(d: Decl): [number, number] | undefined { return "name" in d && d.name ? this.nameIn(spanOf(d), d.name) : spanOf(d); }
  /** An element's tag name (`p` of `<p …>`), what a diagnostic about the element is placed on; other markup, itself. */
  private tagAt(m: Markup): [number, number] | undefined {
    const sp = spanOf(m);
    if (m.k === "el" && m.tag && sp) return this.src[sp[0]] !== "<" ? this.nameIn(sp, m.tag) : [sp[0] + 1, sp[0] + 1 + m.tag.length];   // (the mounted `<App />` is the default component's declaration: placed on its name)
    if (m.k === "style" && sp) return [sp[0] + 1, sp[0] + 6];
    return m.k === "text" ? this.trimmed(sp) : sp;
  }
  /** 99, the advisory rows: about a program that is accepted. */
  private advise(code: string, rule: string, msg: string) {
    const line = this.line, at = this.place(this.at);
    if (!this.advice.some(d => d.code === code && d.line === line && d.msg === msg)) this.advice.push({ code, rule, line, ...at, msg, ...(this.opts.file ? { file: this.opts.file } : {}) });
  }
  /** The node being walked, innermost (a declaration, a statement, markup, an expression): a diagnostic said while it is
   *  walked, on its line, is placed on it. */
  private at: [number, number] | undefined;
  /** An offset of the module's text as a line and a 1-based UTF-16 column (the crate's `LineIndex::line_col`). */
  private pos?: (i: number) => { line: number; col: number };
  private region(parent: Region | null, kind: RegionKind, opts: { component?: boolean; provParent?: Region | null; name?: string } = {}): Region {
    const r: Region = { id: this.seq++, depth: parent ? parent.depth + 1 : 0, parent, component: null, isComponentRoot: !!opts.component, provParent: opts.provParent === undefined ? parent : opts.provParent, appSites: [], provides: new Set() };
    r.component = opts.component ? r : parent?.component ?? null;
    this.model.region(r.id, kind, parent, opts.name);
    return r;
  }
  /** CP-6: a computation the walk enters — its reads, writes and calls are recorded on it. */
  private comp(kind: CompKind, env: Env, info: { name?: string; at?: string }, f: () => void) { this.model.within(kind, env.region, this.line, info, f); }
  /** CP-6: a symbol bound in `env`, recorded for the model. */
  private bind(env: Env, name: string, sym: Sym) { env.vars.set(name, sym); this.model.sym(sym); this.allSyms.push(sym); }
  /** Every name bound, in the order it was (the crate's `syms`): R-8 asks which can fail. */
  private allSyms: Sym[] = [];

  private program?: Program;
  run(p: Program) {
    this.nss = p.decls.flatMap(d => d.k === "import" && d.ns ? [d.ns] : []);
    const src = SOURCES.get(p); if (src !== undefined) { this.pos = positions(src); this.src = src; }
    this.program = p; this.handed = handedNames(p);
    { const f = scopeFacts(p); this.argCalls = f.argCalls; this.idCounts = f.mentions; } this.throughPre(p);
    const root = new Env(null, this.region(null, "program"), !!this.opts.conformance); this.rootEnv = root;
    if (p.legacyView) { this.line = p.view[0]?.line ?? 1; this.at = p.view[0] && this.tagAt(p.view[0]); this.err("TOP_LEVEL_MARKUP", "MO-1c", "markup at a module's top level: a module is declarations; the app's view is a component — `export default component App() { … }`"); }
    // MO-1c: the runtime mounts the entry's default component, and no other module's — a dependency's is applied where an
    // importer applies it. MO-14d: a hosted module's is rendered by the host, where its declaration says
    const view = this.opts.hosted || this.opts.dependency || p.legacyView ? [] : p.view;   // markup at the top level is refused whole (TOP_LEVEL_MARKUP): what it reads is not asked, as no view of a component
    providesIn(p.decls, view, this.provided, this.actionNames);
    this.block(p.decls, view, root, { scope: "reactive" });
    this.later.push(() => this.contentCheck(view, root, []));
    this.partsMemo.clear(); this.closureMemo.clear(); this.callerMemo.clear(); this.closureCalls.clear(); this.calledMemo.clear();   // R-io-3f: read again, now that every write of a source is known
    for (const f of this.later) f();
    this.retained(); this.viewsStored();
    this.resolveTree();
    this.loadingOnOutside();
    this.probeBesideHeld();
    this.snapshotGuards();
    this.guessWhileLoading();
    this.keptPeekCheck();
    this.litCheck();
    this.effectCycles();
    this.aliasedState();
    this.pendingNever(p.decls);
    for (const [line, msg, at] of styleScope(p.decls)) { this.line = line; this.at = at; this.err("STYLE_SCOPE", "CSS-2a", msg); }   // 07 CSS-2a
  }

  /** Re-check 16's M5 (2026-12-03): \`pending? x\` of a source that asks nothing, where every write of it in the module
   *  comes after an \`await\` of an action (or is a guess) and no action says \`affects x\`: it is never true —
   *  \`PENDING_NEVER\`, advice (99), with the statement to write. A write before an \`await\` in an action is held, and
   *  that is pending; a write nothing here places (a plain handler's, a closure's) is not judged. The crate's
   *  \`pending_never\`. */
  private probedPlain: { t: Sym; name: string; line: number; at?: [number, number] }[] = [];
  private affectsSaid = new Set<Sym>();
  private pendingNever(decls: Decl[]) {
    const exported = new Map(decls.flatMap(d => d.k === "source" && d.exported ? [[d.name, d.line] as const] : []));
    const said = new Set<Sym>();
    for (const q of this.probedPlain) {
      if (said.has(q.t) || this.affectsSaid.has(q.t) || exported.get(q.t.name) === q.t.line) continue;
      const total = this.srcWrites.get(q.t)?.length ?? 0; let late = 0; let who: (typeof this.actions)[number] | undefined;
      for (const a of this.actions) for (const w of awaitOrder(a.body).writes) if (!w.s.target.ctx && a.env.lookup(w.s.target.name) === q.t && (w.after || w.s.k === "optimistic")) { late++; if (w.after && w.s.k === "write") who ??= a; }
      if (!who || late !== total) continue;
      said.add(q.t); this.line = q.line; this.at = q.at;
      const where = who.name.startsWith("inferred here") ? `the handler that writes it (line ${who.line})` : who.name === "(inline)" ? `the \`action { … }\` block that writes it (line ${who.line})` : `\`action ${who.name}\` (line ${who.line})`;
      this.advise("PENDING_NEVER", "AC-5", `\`pending? ${q.name}\` is never true here: ${q.name} is a source that asks nothing (\`:=\`), every write of it comes after an \`await\` (it lands when its action ends, and nothing is pending while the action runs), and no action says \`affects ${q.name}\`. Say that the action changes it — write \`affects ${q.name}\` as the first statement of ${where}: \`pending? ${q.name}\` is then true until the action ends`);
    }
  }
  /** Round H (re-check 18's C2 c03): a context a package declares, used below a component the same declaration declares
   *  whose row says nothing of what it provides — \`<QueryClientProvider client={client}>\` above \`useQuery(…)\`: the message
   *  prints the row that says it, \`extend component QueryClientProvider provides(queryClient)\`, and the project's declaration
   *  of the package it goes in (read over its draft, 09 MO-8y), not a host declaration's advice. The crate's
   *  \`library_provider\`. Nothing of any one package: the declaration file the context's key names, and the components the
   *  program imports from that file and renders around the component of the \`use\`. */
  private libraryProvider(key: string, what: string): string | undefined {
    const file = key.split("#")[0], ctx = keyName(key);
    const chain = new Set([...what.matchAll(/\(in <([^>]+)>\)/g)].map(m => m[1]));
    const imps = new Map<string, { name: string; from: string }>();
    for (const d of this.program?.decls ?? []) if (d.k === "import" && !d.ns && d.declared === file) for (const n of d.names) imps.set(n.alias, { name: n.name, from: d.from });
    if (!imps.size) return undefined;
    const holds = (x: unknown): boolean => { if (!x || typeof x !== "object") return false; const o = x as { k?: string; tag?: string }; if (o.k === "el" && typeof o.tag === "string" && chain.has(o.tag)) return true; return Object.values(x).some(holds); };
    let found: { name: string; from: string; alias: string } | undefined;
    const walk = (x: unknown): void => { if (found || !x || typeof x !== "object") return; const o = x as { k?: string; tag?: string; children?: unknown }; if (o.k === "el" && typeof o.tag === "string" && imps.has(o.tag) && holds(o.children)) { found = { ...imps.get(o.tag)!, alias: o.tag }; return; } for (const v of Object.values(x)) walk(v); };
    walk([this.program?.decls, this.program?.view]);
    if (!found) return undefined;
    return ` — <${found.alias}> is above it, a component of the same declaration whose row says nothing of what it provides: where it provides ${ctx}, say so in the project's declaration of ${found.from}, read over its draft (09 MO-8y) — \`extend component ${found.name} provides(${ctx})\` in rx-types/${found.from}.d.rx`;
  }
  // ---- R-11 (99): a computation that reads ahead beside a plain read of a value that can be held ----
  /** `PROBE_BESIDE_HELD_READ`, advice (DV-21 closed 2026-11-27: Solid's posture, followed). Solid makes a pass that reads
   *  ahead anywhere — a `latest`, a `pending?`, or a read of an equation that does — a reader ahead for every held read in
   *  it, and the next pass too. A computation (an equation, or a reader: `{…}`, an attribute, an `if` condition, a `for`
   *  list, `loading on`, `portal to`) that reads ahead and also reads plainly a value an open change can hold — a source an
   *  action writes, a value that waits on a question, or one computed from either — shows that value as the screen has
   *  it and waits for none of its changes, whatever each read says alone. Not advised: a plain read of a name the same
   *  computation probes where it is always evaluated (`[pending? x, x]` is one answer either way), a value computed from a
   *  probe (its own computation is the one advised), reads inside a closure or `peek`, and a read under `pending? x ? … :
   *  e` or `pending? x || e` that can be held only through what `x` is held through (read only once `x` is not held). */
  private probeBesideHeld() {
    const hold = new Map<Sym, string | null>();
    const plainSyms = (e: Expr, env: Env): Sym[] => {
      const out: Sym[] = [];
      const go = (x: Expr): void => {
        if (x.k === "fn" || x.k === "serverfn" || x.k === "peek" || x.k === "latest" || x.k === "pending") return;
        if (x.k === "id") { const t = env.lookup(x.name); if (t && (t.kind === "eq" || t.kind === "source") && !out.includes(t)) out.push(t); return; }
        subExprs(x).forEach(go);
      };
      go(e); return out;
    };
    /** Why `t`'s value can be held, or null. */
    const holdOf = (t: Sym): string | null => {
      if (hold.has(t)) return hold.get(t)!;
      hold.set(t, null);
      let r: string | null = null;
      if (t.kind === "source" && this.actionWritten.has(t)) r = "an action writes it";
      else if (t.rows?.().has("pending")) r = "it waits on a question";
      else if (t.kind === "eq" && t.expr && t.env) { const u = plainSyms(t.expr, t.env).find(u => holdOf(u) !== null); if (u) r = `it is computed from ${u.name}, which can be held`; }
      hold.set(t, r); return r;
    };
    /** An expression that waits itself, not through a name it reads: an `await`, or a part of a JS result that holds. */
    const waitsHere = (e: Expr, env: Env): boolean => {
      const go = (x: Expr): boolean => {
        if (x.k === "fn" || x.k === "serverfn" || x.k === "peek" || x.k === "latest" || x.k === "pending") return false;
        if (x.k === "await") return true;
        if ((x.k === "member" || x.k === "index" || x.k === "call") && this.heldField(x, env)?.[1]) return true;
        return subExprs(x).some(go);
      };
      return go(e);
    };
    /** The values `t` can be held through: the sources an action writes and the values that wait on a question, that
     *  it is or reads plainly. */
    const basesMemo = new Map<Sym, Sym[]>();
    const basesOf = (t: Sym): Sym[] => {
      const m = basesMemo.get(t); if (m) return m;
      const out: Sym[] = []; basesMemo.set(t, []);
      if ((t.kind === "source" && this.actionWritten.has(t)) || (t.kind === "source" ? !!t.rows?.().has("pending") : !!t.expr && !!t.env && waitsHere(t.expr, t.env))) out.push(t);
      if (t.kind === "eq" && t.expr && t.env) for (const u of plainSyms(t.expr, t.env)) for (const b of basesOf(u)) if (!out.includes(b)) out.push(b);
      basesMemo.set(t, out); return out;
    };
    const rootOf = (x: Expr): string | undefined => x.k === "id" ? x.name : x.k === "member" || x.k === "index" || x.k === "latest" ? rootOf(x.k === "latest" ? x.e : x.o) : undefined;
    const sites = [...this.eqSites.map(q => ({ ...q, name: q.name as string | undefined })), ...this.readers.map(r => ({ ...r, name: undefined as string | undefined }))];
    for (const site of sites) {
      const env = site.env;
      let ahead: string | undefined; const always = new Set<Sym>(); const plain: Sym[] = []; const plainAt = new Map<Sym, Expr>();
      /** `pending? x ? … : e`, `pending? x || e`: `e` is read only where `x` answered `false`; a read there that can be
       *  held only through `x` is not held when it is read. */
      const guardOf = (c: Expr): Sym | undefined => { if (c.k !== "pending") return undefined; const r = rootOf(c.e); return r === undefined ? undefined : env.lookup(r); };
      const guarded = (t: Sym, guards: Sym[]): boolean => { const bs = basesOf(t); if (!bs.length) return false; const by = new Set(guards.flatMap(g => [g, ...basesOf(g)])); return bs.every(b => by.has(b)); };
      const go = (x: Expr, cond: boolean, guards: Sym[] = []): void => {
        switch (x.k) {
          case "fn": case "serverfn": case "peek": return;
          case "latest": case "pending": {
            const r = rootOf(x.e); const t = r === undefined ? undefined : env.lookup(r);
            ahead ??= `\`${x.k === "latest" ? "latest" : "pending?"}${r === undefined ? "" : ` ${r}`}\``;
            if (t && !cond) always.add(t);
            return;
          }
          case "id": {
            const t = env.lookup(x.name); if (!t || (t.kind !== "eq" && t.kind !== "source")) return;
            if (t.rows?.().has("lane")) { ahead ??= `through ${t.name}, which is computed from a probe`; return; }
            if (!plain.includes(t) && !(guards.length && guarded(t, guards))) { plain.push(t); plainAt.set(t, x); }
            return;
          }
          case "if": { const g = guardOf(x.c); go(x.c, cond, guards); go(x.t, true, guards); go(x.f, true, g ? [...guards, g] : guards); return; }
          case "bin": { const g = x.op === "||" ? guardOf(x.l) : undefined; go(x.l, cond, guards); go(x.r, cond || x.op === "&&" || x.op === "||" || x.op === "??", g ? [...guards, g] : guards); return; }
          case "catch": go(x.e, cond, guards); go(x.alt, true, guards); return;
        }
        subExprs(x).forEach(y => go(y, cond, guards));
      };
      go(site.e, false);
      if (ahead === undefined) continue;
      const n = plain.find(t => !always.has(t) && holdOf(t) !== null);
      if (!n) continue;
      const subj = site.name !== undefined ? `the equation ${site.name}` : "this reader", short = site.name ?? "it";
      this.onNode(spanOf(plainAt.get(n)), site.line, undefined);   // spec/99 *Where a diagnostic is* (2026-11-29): on the plain read
      this.advise("PROBE_BESIDE_HELD_READ", "R-11", `${subj} reads ahead (${ahead}) and reads ${n.name} plainly, which can be held (${holdOf(n)}): Solid reads ahead with the whole of a computation that reads ahead anywhere — with the pass after it too, and with what reads it — so ${n.name} is read as the screen shows it, and ${short} does not wait for ${n.name}'s held change. That is right where it is meant; for ${n.name} to wait for its change while the probe shows ahead, read it in a computation of its own that reads no probe and nothing computed from one — its own \`{…}\` or equation, apart from this one up to the screen`);
    }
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
    /** AC-3a (2026-11-27): the handler tests the verdict where the click starts — its whole body is `if (!(pending? t)) { … }`; a handler reads it as it stands (R-12). */
    const testedIn = (h: Expr, env: Env, t: Sym) => { const st = h.k === "fn" && h.stmts?.length === 1 ? h.stmts[0] : undefined; if (!st || st.k !== "sif" || st.f.length) return false; const c = st.c; return c.k === "un" && c.op === "!" && c.e.k === "pending" && c.e.e.k === "id" && env.lookup(c.e.e.name) === t; };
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
      // — and the actions those call, which the click launches too (2026-11-27, the claims hunt: `rename2(t) { rename(t) }`)
      const bodies: { root: N; env: Env; via?: string }[] = [{ root: hr.h, env: hr.env }];
      const stack: { n: N; env: Env; via?: string }[] = [{ n: hr.h, env: hr.env }]; const entered = new Set<unknown>();
      while (stack.length) {
        const { n, env: at, via } = stack.pop()!;
        if (n.k === "call" && (n as Extract<Expr, { k: "call" }>).f.k === "id") {
          const name = ((n as Extract<Expr, { k: "call" }>).f as Extract<Expr, { k: "id" }>).name;
          const a = at.lookup(name);
          if (a?.kind === "action") for (const act of this.actions) if (act.name === name && act.line === a.line && !entered.has(act)) { entered.add(act); const v = via ?? name; bodies.push(...act.body.map(st => ({ root: st as N, env: act.env, via: v }))); stack.push(...act.body.map(st => ({ n: st as N, env: act.env, via: v }))); }
        }
        stack.push(...kidsOf(n).map(k => ({ n: k, env: at, via })));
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
              && !testedIn(hr.h, hr.env, t)
              && !(submits.length > 0 && submits.every(at => disabledOn(at, hr.env, t)))
              && !heldBy(hr.region, t)) {
              this.line = hr.line; this.at = spanOf(hr.h);
              this.err("GUESS_WHILE_LOADING", "AC-3a", `${hr.what} ${b.via ? `starts \`${b.via}\`, which can run` : "can run"} \`guess ${tn}\` while ${tn} is loading a new question (its question reads what the click reads): the guess composes on the previous answer, and the new answer replaces it, so the change disappears while it is out (D-34) — put the element inside the \`loading\` region whose content reads ${tn}, or give it \`disabled={pending? ${tn}}\`, or test it where the click starts, \`onClick={() => { if (!(pending? ${tn})) { … } }}\` (a handler reads the verdict as it stands, R-12), or keep the pending change in a source of its own until it lands`);
            }
          }
          st.push(...kidsOf(n));
        }
      }
    }
  }

  // ---- R-8: a handler's snapshot of a value that may be absent or failing ----
  /** R-8 through components: a callback prop given to a component (`<Column onMove={(c) => { … }} />`), a handler that
   *  runs on the child's click — with the component it is given to. */
  private compHandlers: { attrs: { name: string; e: Expr }[]; h: Expr; env: Env; region: Region; line: number; what: string; comp: Region }[] = [];
  /** `resolveTree`'s routes (the steps from a region up to its component's root, through children's reads), for R-8. */
  private routesOf: (R: Region) => Step[][] = () => [];
  /** R-8: `s` can be read before its first answer, at any time: an `await` with no first paint (`-> v`, R-7) in it or what
   *  it reads — `peek` is the snapshot's own read, and every branch counts (`firstAbsent` is the first load's, CN-3d). */
  private anyAbsent(s: Sym, memo: Map<Sym, boolean>, busy: Set<Sym>): boolean {
    if (memo.has(s)) return memo.get(s)!;
    if (!s.expr || !s.env || busy.has(s)) return false;
    busy.add(s);
    const env = s.env; let out = false;
    const stack: Expr[] = [s.expr];
    while (stack.length && !out) {
      const x = stack.pop()!;
      if (x.k === "fn" || x.k === "serverfn" || x.k === "peek") continue;
      if (x.k === "await") { if (!x.init) out = true; else continue; break; }
      if ((x.k === "member" || x.k === "index" || x.k === "call") && this.heldField(x, env)?.[1]) { out = true; break; }   // MO-10l, MO-10f: a part that holds
      if (x.k === "id") { const t = env.lookup(x.name); if (t && t !== s && (t.kind === "eq" || t.kind === "source") && this.anyAbsent(t, memo, busy)) out = true; continue; }
      stack.push(...subExprs(x));
    }
    busy.delete(s); memo.set(s, out); return out;
  }
  /** Whether `e` reads `s`, itself or through the equations it reads (`probes`: a read under `pending?` counts). */
  private dependsIn(e: Expr, env: Env, s: Sym, busy: Set<Sym>, probes: boolean): boolean {
    const stack: Expr[] = [e];
    while (stack.length) {
      const x = stack.pop()!;
      if (x.k === "fn" || x.k === "serverfn" || (x.k === "pending" && !probes)) continue;
      if (x.k === "id") { const t = env.lookup(x.name); if (t) { if (t === s) return true; if (t.expr && t.env && !busy.has(t)) { busy.add(t); if (this.dependsIn(t.expr, t.env, s, busy, probes)) return true; } } continue; }
      stack.push(...subExprs(x));
    }
    return false;
  }
  /** R-8 through props: whether `e` reads `root.f` (or all of `root`), itself or through the equations it reads. */
  private dependsMember(e: Expr, env: Env, root: string, f: string, busy: Set<Sym>): boolean {
    const stack: Expr[] = [e];
    while (stack.length) {
      const x = stack.pop()!;
      if (x.k === "fn" || x.k === "serverfn" || x.k === "pending") continue;
      if (x.k === "member" && x.o.k === "id" && x.o.name === root) { if (x.p === f) return true; continue; }
      if (x.k === "id") { if (x.name === root) return true; const t = env.lookup(x.name); if (t?.expr && t.env && !busy.has(t)) { busy.add(t); if (this.dependsMember(t.expr, t.env, root, f, busy)) return true; } continue; }
      stack.push(...subExprs(x));
    }
    return false;
  }
  private dependsMemberSure(e: Expr, env: Env, root: string, f: string, site: SiteArgs): boolean {
    return sureParts(e, site).some(p => p.k === "bin" ? this.dependsMemberSure(p.l, env, root, f, site) || this.dependsMemberSure(p.r, env, root, f, site) : p.k === "un" ? this.dependsMemberSure(p.e, env, root, f, site) : this.dependsMember(p, env, root, f, new Set()));
  }
  /** `dependsIn` over the parts of `e` that every evaluation reads (`sureParts`); an equation read is followed whole. */
  private sureDepends(e: Expr, env: Env, s: Sym, probes: boolean): boolean {
    return sureParts(e, undefined).some(p => p.k === "bin" ? this.sureDepends(p.l, env, s, probes) || this.sureDepends(p.r, env, s, probes) : p.k === "un" ? this.sureDepends(p.e, env, s, probes) : this.dependsIn(p, env, s, new Set(), probes));
  }
  private insideR(r: Region | null, anc: Region): boolean { for (let c = r; c; c = c.parent) if (c === anc) return true; return false; }
  /** Some region around `r` that is `kind` has a reader of `s` in it (`probes`: a read under `pending?` counts — not for the
   *  failure half: a region catches only what its content reads, ruled 2026-11-13). */
  private regionReadsIn(r: Region, s: Sym, kind: (x: Region) => boolean, probes: boolean): boolean {
    for (let c: Region | null = r; c; c = c.parent) {
      if (kind(c) && this.readers.some(rd => this.insideR(rd.region, c!) && this.dependsIn(rd.e, rd.env, s, new Set(), probes))) return true;
      if (c.isComponentRoot) break;
    }
    return false;
  }
  private regionReadsMember(r: Region, root: string, f: string, site: SiteArgs): boolean {
    for (let c: Region | null = r; c; c = c.parent) {
      if (c.catches && this.readers.some(rd => this.insideR(rd.region, c!) && this.dependsMemberSure(rd.e, rd.env, root, f, site))) return true;
      if (c.isComponentRoot) break;
    }
    return false;
  }
  /** Whether component `g` reads `props.f` in an `errored` region's content (`probes`: or a `loading` one's, or in a
   *  `disabled`), so a value bound to `f` that fails takes the elements there down with it. A component from another
   *  module (its body isn't here) is trusted to show what it is handed. */
  private childShows(g: Region, f: string, probes: boolean, args: SiteArg[]): boolean {
    const ps = this.allSyms.find(t => t.kind === "props" && t.region === g); if (!ps) return true;
    const root = ps.name; const site: SiteArgs = [root, args];
    const compOf = (r: Region): Region => { let c = r; while (!c.isComponentRoot && c.parent) c = c.parent; return c; };
    const inG = (r: Region) => compOf(r) === g;
    return this.readers.some(rd => inG(rd.region) && this.dependsMemberSure(rd.e, rd.env, root, f, site) && (() => { for (let c: Region | null = rd.region; c; c = c.parent) { if (c.catches || (probes && c.provides.has(HOLD))) return true; if (c.isComponentRoot) break; } return false; })())
      || this.handlers.some(h => inG(h.region) && h.attrs.some(a => a.name === "disabled" && readsMemberSure(a.e, root, f, site)));
  }
  /** R-8: the component the element is in is applied inside a region that covers it, at every place it is applied — its
   *  own content reads `s`, outside any such region of its own. */
  private componentCovered(r: Region, s: Sym, probes: boolean, held: (q: Step[]) => boolean): boolean {
    const c = r.component; if (!c) return false;
    const reads = this.readers.some(rd => rd.region.component === c && this.dependsIn(rd.e, rd.env, s, new Set(), probes) && this.routesOf(rd.region).some(q => !held(q)));
    const sitesHeld = (c: Region, seen: Set<Region>): boolean => {
      if (seen.has(c)) return true; seen.add(c);
      return this.apps.filter(a => a.comp === c).map(a => a.site).every(site => this.routesOf(site).every(q => held(q)) || (!!site.component && sitesHeld(site.component, seen)));
    };
    return reads && sitesHeld(c, new Set());
  }
  private symFailsNone(s: Sym): boolean { return !s.failsT || s.failsT().cls.size === 0; }
  /** R-8: every element handler's snapshot reads of an equation that can have no value yet (a first load with no `-> v`)
   *  or can fail, unless handled (`-> v`; a `try` or `catch` for the failure) or covered (the element's `disabled` reads
   *  it, or the element sits in a `loading` / `errored` region whose content reads it) — the crate's `snapshot_guards`. */
  private snapshotGuards() {
    const hs = [...this.handlers.map(h => ({ ...h, comp: undefined as Region | undefined })), ...this.compHandlers];
    const absentMemo = new Map<Sym, boolean>(); const done = new Set<Expr>();
    const valued = this.allSyms.filter(t => t.kind === "eq" || t.kind === "source");
    const risky = valued.filter(t => this.anyAbsent(t, new Map(), new Set()) || (!!t.failsT && !this.symFailsNone(t)));
    for (const { attrs, h, env, region, line, what, comp } of hs) {
      if (done.has(h)) continue; done.add(h);
      if (!comp) this.propSnapshotGuards(attrs, h, env, region, line, what);
      this.heldSnapshotGuards(attrs, h, env, region, line, what);
      const locals = new Set<string>(); const reads: [string, boolean][] = [];
      snapshotReads(h, false, locals, reads);
      const seen = new Set<Sym>();
      for (const [n, caught] of reads) {
        if (locals.has(n)) continue;
        const s = env.lookup(n);
        if (!s || (s.kind !== "eq" && s.kind !== "source") || seen.has(s)) continue;
        const absent = this.anyAbsent(s, absentMemo, new Set());
        const failing = !caught && !!s.failsT && !this.symFailsNone(s);
        if (!absent && !failing) continue;
        seen.add(s);
        // a `disabled` that reads `s` covers the handler (for a failure it must read the value: `pending? s` of a failed `s`
        // is false); a callback prop is covered as well when the element hands the component the value, or a value it takes
        // its failure from, by another prop the child shows
        const from = comp && s.expr && s.env ? risky.filter(u => u !== s && this.dependsIn(s.expr!, s.env!, u, new Set(), false)) : [];
        const siteArgs: SiteArg[] = attrs.filter(a => !isHandler(a.name)).map(a => [a.name === "..." ? "*" : a.name, a.e, env]);
        const disabledBy = (probes: boolean) => attrs.some(a => (a.name === "disabled" && this.sureDepends(a.e, env, s, probes)) || (!!comp && !isHandler(a.name) && this.childShows(comp, a.name === "..." ? "*" : a.name, probes, siteArgs) && (this.dependsIn(a.e, env, s, new Set(), probes) || from.some(u => this.dependsIn(a.e, env, u, new Set(), probes)))));
        let needHold = absent && !disabledBy(true) && !this.regionReadsIn(region, s, r => r.provides.has(HOLD), true);
        let needCatch = failing && !disabledBy(false) && !this.regionReadsIn(region, s, r => !!r.catches, false);
        if (needHold) needHold = !this.componentCovered(region, s, true, q => !escP(q, HOLD));
        if (needCatch) { const cls = [...s.failsT!().cls]; needCatch = !this.componentCovered(region, s, false, q => cls.every(c => !escF(q, c))); }
        if (!needHold && !needCatch) continue;
        const why = needHold && needCatch ? "can have no value yet (a first load) and can fail" : needHold ? "can have no value yet (a first load)" : "can fail";
        this.line = line; this.at = spanOf(h);
        this.err("UNGUARDED_SNAPSHOT", "R-8", `${what} reads ${n} as a snapshot, and ${n} ${why}: the click then ${needHold ? "sees no value" : "throws its error"} — move the element inside a \`loading\` / \`errored\` region whose content reads ${n} (with \`disabled={pending? ${n}}\` for a new question)${needCatch ? ", or read it inside `try { … } catch (e) { … }`" : ""}`);
      }
    }
  }
  /** R-8 over a JS result (2026-11-29; the second review's N8): a handler that reads, as a snapshot, a field of a declared
   *  result that waits or fails where it is read (MO-10m), or a `ref` part that does (MO-10l) — `todos.data` in a click —
   *  is held to what a snapshot of an awaited equation is: handled (a `try` or a `catch` for the failure), or covered (the
   *  element's `disabled` reads the field, or the element sits in a `loading` / `errored` region whose content reads it,
   *  in the component or above every place it is applied). It was accepted with neither. */
  private heldSnapshotGuards(attrs: { name: string; e: Expr }[], h: Expr, env: Env, region: Region, line: number, what: string) {
    const locals = new Set<string>(); const reads: [string, string, boolean][] = [];
    propSnapshotReads(h, false, locals, reads);
    const seen = new Set<string>();
    for (const [root, f, caught] of reads) {
      if (locals.has(root) || seen.has(`${root}\0${f}`)) continue; seen.add(`${root}\0${f}`);
      const s = env.lookup(root); if (!s || s.foreign === undefined) continue;
      const row = s.held?.find(x => x[0] === f); if (!row) continue;
      const [, holds, fails] = row; const failing = !caught && fails.length > 0;
      if (!holds && !failing) continue;
      const disabled = attrs.some(a => a.name === "disabled" && readsMemberSure(a.e, root, f, undefined));
      // the regions around the element, up to its component's root, whose content reads the field
      const around = (kind: (r: Region) => boolean): boolean => { for (let r: Region | null = region; r; r = r.parent) { if (kind(r) && this.readers.some(rd => this.insideR(rd.region, r!) && this.dependsMemberSure(rd.e, rd.env, root, f, undefined))) return true; if (r.isComponentRoot) break; } return false; };
      let needHold = holds && !disabled && !around(r => r.provides.has(HOLD));
      let needCatch = failing && !disabled && !around(r => !!r.catches);
      // …or the component's own content reads the field outside any such region of its own, and every place the component
      // is applied is inside one
      const c = region.component;
      if ((needHold || needCatch) && c) {
        const own = this.readers.filter(rd => rd.region.component === c && this.dependsMemberSure(rd.e, rd.env, root, f, undefined)).map(rd => rd.region);
        const sitesHeld = (c: Region, held: (q: Step[]) => boolean, seen: Set<Region>): boolean => { if (seen.has(c)) return true; seen.add(c); return this.apps.filter(a => a.comp === c).map(a => a.site).every(site => this.routesOf(site).every(q => held(q)) || (!!site.component && sitesHeld(site.component, held, seen))); };
        const covered = (held: (q: Step[]) => boolean) => own.some(r => this.routesOf(r).some(q => !held(q))) && sitesHeld(c, held, new Set());
        if (needHold) needHold = !covered(q => !escP(q, HOLD));
        if (needCatch) needCatch = !covered(q => fails.every(cl => !escF(q, cl)));
      }
      if (!needHold && !needCatch) continue;
      const why = needHold && needCatch ? "can have no value yet (a first load) and can fail" : needHold ? "can have no value yet (a first load)" : "can fail";
      this.line = line; this.at = spanOf(h);
      this.err("UNGUARDED_SNAPSHOT", "R-8", `${what} reads ${root}.${f} as a snapshot, and ${root}.${f} ${why} (its declaration says so of the field, 09 MO-10m, MO-10l): the click then ${needHold ? "sees no value" : "throws its error"} — move the element inside a \`loading\` / \`errored\` region whose content reads ${root}.${f}${needCatch ? ", or read it inside `try { … } catch (e) { … }`" : ""}`);
    }
  }
  /** R-8 through props: an element handler that reads `props.f` as a snapshot, where some site gives the component a value
   *  for `f` that can fail, and neither the child (an `errored` region whose content reads `props.f`, or a `disabled` that
   *  reads it) nor the site (an `errored` region whose content reads the value) covers it. */
  private propSnapshotGuards(attrs: { name: string; e: Expr }[], h: Expr, env: Env, region: Region, line: number, what: string) {
    const locals = new Set<string>(); const reads: [string, string, boolean][] = [];
    propSnapshotReads(h, false, locals, reads);
    const seen = new Set<string>();
    for (const [root, f, caught] of reads) {
      if (caught || locals.has(root) || seen.has(`${root}\0${f}`)) continue; seen.add(`${root}\0${f}`);
      const ps = env.lookup(root); if (!ps || ps.kind !== "props") continue;
      const g = ps.region;
      const failing = this.allSyms.filter(t => (t.kind === "eq" || t.kind === "source") && !!t.failsT && !this.symFailsNone(t));
      const sites = this.apps.filter(a => a.comp === g).flatMap(a => a.args.filter(x => x.field === f).map(x => ({ site: a.site, sline: a.line, tag: a.tag, e: x.e, aenv: x.env, args: a.args.map(y => [y.field, y.e, y.env] as SiteArg) })));
      site: for (const { site, sline, tag, e, aenv, args } of sites) {
        for (const t of failing) {
          if (!this.dependsIn(e, aenv, t, new Set(), false) || this.regionReadsIn(site, t, r => !!r.catches, false)) continue;
          // a failure `t` takes from another failing value `u` is shown wherever `u` is
          const fromU = (u: Sym) => u !== t && !!t.expr && !!t.env && this.dependsIn(t.expr, t.env, u, new Set(), false);
          if (failing.some(u => fromU(u) && this.regionReadsIn(site, u, r => !!r.catches, false))) continue;
          const sa: SiteArgs = [root, args];
          const covered = args.some(([gf, ge, genv]) => this.dependsIn(ge, genv, t, new Set(), false) && (attrs.some(a => a.name === "disabled" && readsMemberSure(a.e, root, gf, sa)) || this.regionReadsMember(region, root, gf, sa)));
          if (!covered) {
            this.line = line; this.at = spanOf(h);
            this.err("UNGUARDED_SNAPSHOT", "R-8", `${what} reads ${root}.${f} as a snapshot, and <${tag}> (line ${sline}) gives it a value that reads ${t.name}, which can fail: the click then throws its error — read in the handler only what its region shows, or move the element inside an \`errored\` region whose content reads ${root}.${f}, or read it inside \`try { … } catch (e) { … }\``);
            break site;
          }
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
        if ((x.k === "member" || x.k === "index" || x.k === "call") && this.heldField(x, env)?.[1]) return true;   // MO-10l, MO-10f: a part that holds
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
    const found: { line: number; name: string; on: string; at?: [number, number] }[] = [];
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
        if (this.loadOns.some((o, oi) => oi !== li && rd.e === o.e && allKeys[oi].some(k => keys.some(q => sameKey(k, q))))) continue;   // 2026-11-27 (the apps hunt): a sibling region's own `on` over the same key re-arms it with the same change — it holds nothing of this one's
        const held = heldReads(rd.e, rd.env);
        const t = waits.find(w => held.includes(w));
        if (t) found.push({ line: rd.line, name: t.name, on: show(lo.e), at: spanOf(rd.e) });
      }
    });
    for (const f of found) {
      this.line = f.line; this.at = f.at;
      this.err("LOADING_ON_OUTSIDE_HOLD", "CN-3e", `\`${f.name}\` is read here, outside the \`loading on(${f.on})\` region that waits on it: when \`${f.on}\` changes this read holds the change, so the region's fallback never shows and the old content stays up with no sign of the wait — move the read under the region, or read \`latest ${f.name}\` here`);
    }
  }

  // ---- blocks: declarations, then a view (02 §1, 03) ----
  private block(decls: Decl[], view: Markup[], env: Env, ctx: Ctx) {
    // 1. names (E-7: one declaration per name in a block)
    for (const d of decls) {
      this.line = d.line; this.at = this.declAt(d);
      if (d.k === "import") {
        // MO-6e (2026-11-27): a module may use a name and give it on — `import { A } from "./a.rx"` beside `export { A } from
        // "./a.rx"` — where both name one export of one module, under one name: they are one binding
        { let seen = this.importedAs.get(env); if (!seen) this.importedAs.set(env, (seen = new Map()));
          for (const { name, alias } of d.names) {
            const key = `${d.resolved ?? d.from}#${name}`, was = seen.get(alias);
            if (env.vars.has(alias) && !(was && was.key === key && was.reexport !== !!d.reexport)) this.err("DUPLICATE_DECLARATION", "E-7", was && was.reexport !== !!d.reexport ? `${alias} is imported and re-exported from two places in one module (${was.key.replace("#", ": ")} and ${key.replace("#", ": ")}): one name, one binding — a name used here and given on is the same export of the same module in both (\`import { ${name} } from "${d.from}"\` beside \`export { ${name} } from "${d.from}"\`), or one of them takes another name (\`as other\`)` : `${alias} is imported twice in one module: one name, one import (\`import { … as other }\`)`);   // 2026-11-26: the second was taken in silence
            if (!was) seen.set(alias, { key, reexport: !!d.reexport });
          } }
        if (d.resolved) this.importRx(d, env);                                                                    // MO-1/MO-3: an .rx module's signature
        else if (d.declared) this.importDeclared(d, env);                                                         // MO-8: a JS module's declaration file
        else if (d.from === "") for (const { alias } of d.names) this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, standin: true });   // MO-6g: `from ""` names no module (the loader says MODULE_NOT_FOUND at the import): its names stand in
        else for (const { alias } of d.names) this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: !d.pure, ...(d.pure ? { pureFn: true } : {}), ...(d.reads ? { reads: true, readsBy: "import", readsOpen: true } : {}), rejects: new Set(d.fails ?? ["Error"]), side: d.side, undeclared: d.from });   // R-io-4, R-f-8, SF-5; MO-15f
        for (const { name, alias } of d.names) { const s = env.vars.get(alias); if (s) { this.importSyms.add(s); if (!d.resolved && d.from !== "") { this.jsImports.add(s); s.importAs = { name, alias, from: d.from }; if (d.declared) { s.declaredIn = d.declared; s.ctorRow = (this.opts.declarations?.get(d.declared) ?? []).some(y => y.kind === "fn" && y.name === name && !!y.ctor); } } }
          // R10-4 (2026-12-05, re-check 10): a method's row (`export fn default.createInstance(…)`, MO-8t) is bound as the
          // name it is written by (`i18next.createInstance`): it is the import's too, so a message prints its way through
          if (!d.resolved && d.from !== "") for (const [k, m] of env.vars) if (k.startsWith(`${alias}.`) && !m.importAs) { const row = name + k.slice(alias.length); m.importAs = { name: row, alias: k, from: d.from }; if (d.declared) { m.declaredIn = d.declared; m.ctorRow = (this.opts.declarations?.get(d.declared) ?? []).some(y => y.kind === "fn" && y.name === row && !!y.ctor); } } }
        continue;
      }
      if (d.k === "typedecl") { const m = /^type\s+\w+\s*=\s*([\s\S]*)$/.exec(d.text ?? ""); if (m && scalarType(m[1].trim())) this.scalarAliases.add(d.name); continue; }   // AC-1g: a local alias of a plain value
      if (d.k === "effect" || d.k === "provide") continue;
      if (d.k === "context") {                                                             // RG-7: a declared context — its identity is the declaration, not its spelling
        if (env.vars.has(d.name)) this.err("DUPLICATE_DECLARATION", "E-7", `${d.name} is declared twice in one block`);
        const contract = (d.type && ROW_WORDS.test(d.type)) || d.exported ? this.contractOf(d.type) : null;   // RG-7e: written rows, or exported (its type is then the contract: no row words, no rows)
        if (genericCtx(d.type?.replace(ROW_WORDS, ""), this.types)) this.err("GENERIC_CONTEXT", "RG-7a", `context ${d.name} is declared a generic function type: a context is declared once, at module level, and has no type parameter — every provision and \`use\` of it is of one type. Write the parameter's place \`any\` or \`unknown\` (\`context ${d.name}: (p: { item: any }) => View\`); a generic root's props type the caller's view`);
        if (d.source) this.err("SOURCE_CONTEXT", "O-4", `context ${d.name}: source … is withdrawn (RG-7c, 2026-10-31): what is provided is read beneath it — provide the writes you allow, as actions (\`context ${d.name}: { current: T; set: (v: T) => void }\`)`);
        this.bind(env, d.name, { kind: "context", name: d.name, region: env.region, line: d.line, ctx: { key: `${this.opts.file ?? "main.rx"}#${d.name}${env.region.parent ? `@${this.seq++}` : ""}`, source: d.source, dflt: !!d.dflt, contract, ...(d.type !== undefined ? { ty: fieldRows(d.type.replace(ROW_WORDS, "")).text } : {}) } });
        { const view = viewCtx(d.type?.replace(ROW_WORDS, ""), this.types);                  // RG-4c: a context that holds a view
          if (view) { env.vars.get(d.name)!.ctx!.view = view;
            if (d.exported) this.err("VIEW_NOT_SHOWN", "RG-4c", `context ${d.name} holds a view, and is exported: a view carried by a context is provided and shown in the module that declares it, where every place that shows it is checked — export the components that provide and show it`);
            else if (d.type && ROW_WORDS.test(d.type)) this.err("VIEW_NOT_SHOWN", "RG-4c", `context ${d.name} holds a view: it has no rows of its own (what the view waits on and fails with is checked at each place that shows it)`); } }
        if (d.dflt) this.provisions.push({ key: env.vars.get(d.name)!.ctx!.key, e: d.dflt, env });
        continue;
      }
      if (env.vars.has(d.name) && env.vars.get(d.name)!.kind !== "import") this.err("DUPLICATE_DECLARATION", "E-7", `${d.name} is declared twice in one block`);
      const shadowed = env.parent?.lookup(d.name);
      if (shadowed && this.importSyms.has(shadowed)) this.err("SHADOWED_IMPORT", "MO-1d", `${d.name} shadows the imported ${d.name}: rename one (\`import { ${d.name} as … }\`)`);
      const sym: Sym = { kind: d.k === "fn" ? "fn" : d.k === "component" ? "comp" : d.k === "action" ? "action" : d.k === "server" ? "server" : d.k === "source" ? "source" : d.k === "error" ? "errclass" : "eq", name: d.name, region: env.region, line: d.line };
      if (d.k === "server") sym.params = d.params.map(name => ({ name, ref: false }));
      if (d.k === "source") sym.question = !!d.question;
      if ((d.k === "source" || d.k === "eq") && d.key !== undefined) sym.rowKey = d.key;   // ST-4d: what its rows are keyed by
      if (d.k === "action") { sym.actionDecl = d; sym.declEnv = env; }   // C-3: what a call of it from an apply block writes
      if (d.k === "action") { sym.io = true; sym.arity = d.params.length; if (d.required !== undefined) sym.arityMin = d.required; sym.outlasts = d.ret === undefined && actionWaits(d.body); }                 // R-io-2: an action is io; AC-1f: its parameters
      if (d.k === "fn") { sym.params = d.params; sym.instantiating = instantiates(d); sym.fnDecl = d; sym.declEnv = env; }
      if (d.k === "component") { sym.comp = d; sym.compRegion = this.region(env.region, "component", { component: true, name: d.name }); this.compSyms.set(sym.compRegion, sym); sym.compRegion.key = `${this.opts.file ?? "main.rx"}#${d.name}${env.region.parent ? `@${sym.compRegion.id}` : ""}`; }   // E-5a
      if (d.k === "eq") sym.eqDecl = d;
      if (d.k === "source" || d.k === "eq") sym.made = { e: d.k === "source" ? d.init : d.e, env, ty: d.type };
      if (d.k === "source") this.allSources.push(sym);
      if (d.k === "eq") { sym.mapsRecords = !d.key && mapsIntoRecords(d.e); if (d.e.k === "id") { const t = env.lookup(d.e.name); if (t?.io) sym.io = true; } this.foreignPart(sym, d.e, env); sym.eqExpr = { e: d.e, env }; sym.val = { e: d.e, env }; }   // MO-10k
      if (d.k === "eq") { const sf = unwrapServer(d.e); if (sf) { sym.kind = "server"; sym.params = sf.params.map(name => ({ name, ref: false })); this.serverExprs.set(sf, sym); } }   // SF-1d: a wrapped server fn is one, its rows the function's
      this.bind(env, d.name, sym);
    }
    this.serverIo(decls, env);
    this.propInterfaces(decls, env);
    // AC-1h, AC-1 (D-7): an action that launches one whose change outlasts the call outlasts it too — its writes join that
    // change (an action that answers at the call included, AC-1i: it waits for nothing itself)
    for (let changed = true; changed;) {
      changed = false;
      for (const d of decls) {
        if (d.k !== "action") continue;
        const sym = env.vars.get(d.name)!; if (sym.outlasts) continue;
        if (actionJoins(d.body, n => { if (d.params.includes(n)) return false; const t = env.lookup(n); return t?.kind === "action" && t.outlasts === true; }) !== undefined) { sym.outlasts = true; changed = true; }   // only what is known to outlast: an action of another module (MO-3) adds nothing here
      }
    }
    // AC-1h (2026-11-27): an action that settles as it returns writes in its caller's run (AC-1i), so what it writes computed
    // from its own value is the caller's write: a caller that joins an action that waits holds it, and the next run mints
    // the same id again (`let id = mint(); send(id)`). Read to a fixpoint, through the actions it calls
    for (let changed = true; changed;) {
      changed = false;
      for (const d of decls) {
        if (d.k !== "action") continue;
        const sym = env.vars.get(d.name)!; if (sym.outlasts !== false) continue;
        const w = ownNextWrites(d.body, d.params, this.runScope(env));
        if (w.length > (sym.staleWrites?.length ?? 0)) { sym.staleWrites = w; changed = true; }
      }
    }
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
    for (const d of decls) { this.line = d.line; this.at = this.declAt(d); this.decl(d, env, ctx); }
    // 4. the view
    this.markup(view, env, env.region.isComponentRoot || !env.region.parent);   // CSS-1: a component's view, or the program's, may hold its <style>
  }

  /** 12 SF-1: a server fn is io when its body calls io — JS declared io, `log`, or another server fn that is (to a fixpoint).
   *  Called in reactive scope it is a question, which may be asked again, so io there is IO_IN_REACTIVE at the call. */
  private serverIo(decls: Decl[], env: Env) {
    const servers = decls.flatMap(d => d.k === "server" ? [d] : d.k === "eq" && unwrapServer(d.e) ? [{ name: d.name, params: unwrapServer(d.e)!.params, body: unwrapServer(d.e)!.body }] : []);
    const freeCalls = (d: { params: string[]; body: Stmt[] }): string[] => { const out: string[] = []; scoped({ k: "server", params: d.params, body: d.body }, (o, bound) => { const f = o.f as { k?: string; name: string } | undefined; if (o.k === "call" && f?.k === "id" && !bound.some(b => b.name === f.name)) out.push(f.name); }); return out; };   // what nothing in the body binds
    for (let changed = true; changed;) {
      changed = false;
      for (const d of servers) {
        const sym = env.vars.get(d.name)!; if (sym.io && !sym.reads) continue;
        const calls = freeCalls(d);
        const hit = calls.find(n => { const t = env.lookup(n); return t ? !!t.io && !t.reads : lang(env, n) === "log"; });
        if (hit) { sym.io = true; sym.ioVia = `${hit}(…)`; delete sym.reads; delete sym.readsBy; delete sym.readsLoader; changed = true; continue; }
        // re-check 14's F6 (R-io-5, SF-1b): a body that only reads (\`reads\` rows, server fns that only read) makes the server
        // fn a loader that only reads — honest where it is asked once (awaited: \`refresh\` asks it again), never \`pure\`
        const rd = sym.reads ? undefined : calls.find(n => !!env.lookup(n)?.reads);
        if (rd) { sym.io = true; sym.reads = true; sym.readsBy = "server"; sym.readsLoader = true; sym.ioVia = `${rd}(…)`; changed = true; }
      }
    }
  }
  /** MO-3/MO-4: bind an `.rx` import's names from its module's signature. Its rows are the signature's: `pure` must agree and
   *  `fails` is refused. An imported source is read-only here (MO-2). */
  private importRx(d: Extract<Decl, { k: "import" }>, env: Env) {
    const sig = this.opts.sigs?.get(d.resolved!);
    if (d.fails) this.errOn(this.nameIn(spanOf(d), "fails"), "IMPORT_ROW_MISMATCH", "MO-4", `\`fails\` asserts rows at the JS boundary; ${d.from} is .rx and its rows are its signature's`);
    const missing: string[] = [];
    for (const { name, alias } of d.names) {
      const base: Sym = { kind: "import", name: alias, region: env.region, line: d.line, standin: true };   // MO-6g: what the import cannot give stands in
      const x = sig?.exports.get(name);
      if (!sig) { this.bind(env, alias, base); continue; }                                      // the module was not found or not checked (reported there)
      if (!x) { missing.push(name === "default" ? "a default" : name); this.bind(env, alias, base); continue; }   // said once below, for the whole declaration
      if (x.kind === "type") continue;                                                      // a type name: text to the checker (07 §2), nothing to bind
      const rowsOf = (r: string[]) => () => new Set(r);
      const failsOf = (f: string[]) => () => ({ cls: new Set(f), props: [] as PropRef[] });
      const held = (ps?: string[]) => { const io = (ps ?? []).filter(q => !q.split(".").includes("!")), cs = (ps ?? []).filter(q => q.split(".").includes("!")); return { ...(io.length ? { actionParts: io } : {}), ...(cs.length ? { callParts: cs } : {}) }; };   // R-io-3e: the io parts, and the callers
      let sym: Sym;
      switch (x.kind) {
        case "source": sym = { kind: "source", name: alias, region: env.region, line: d.line, question: x.question, imported: d.from, ...held(x.actions), rows: rowsOf(x.rows), failsT: failsOf(x.fails) }; break;
        case "eq": sym = { kind: "eq", name: alias, region: env.region, line: d.line, io: x.io, ...held(x.actions), rows: rowsOf(x.rows), failsT: failsOf(x.fails) }; break;
        case "fn": sym = { ...held(x.actions), ...(x.result ? { result: x.result } : {}), kind: "fn", name: alias, region: env.region, line: d.line, params: x.params, instantiating: x.instantiating, ...(x.uses ? { needs: x.uses } : {}), ...(x.calls?.length ? { calls: x.params.map(q => x.calls!.flatMap(c => c === q.name ? [""] : c.startsWith(`${q.name}.`) ? [c.slice(q.name.length + 1)] : [])) } : {}), rows: rowsOf(x.rows), failsT: failsOf(x.fails), rejects: new Set(x.rejects) }; break;
        case "action": sym = { kind: "action", name: alias, region: env.region, line: d.line, io: true }; break;
        case "server": { const rj = new Set(x.rejects); sym = { kind: "server", name: alias, region: env.region, line: d.line, io: x.io, params: x.params.map(n => ({ name: n, ref: false })), serverRejects: () => rj }; break; }
        case "errclass": sym = { kind: "errclass", name: alias, region: env.region, line: d.line }; break;
        case "comp": { const r = this.region(null, "imported", { component: true, name: alias }); r.sig = x.sig; r.key = `${d.resolved}#${name}`; sym = { kind: "comp", name: alias, region: env.region, line: d.line, compRegion: r, ...(x.sig.through && this.opts.through?.size ? { through: true } : {}) }; { const ph = Object.entries(x.sig.props).flatMap(([k, v]) => (v.takes ?? []).map(([p, h, c]) => [`${k}.${p}`, h, c] as [string, boolean, string[]])); if (ph.length) this.propHeld.set(r, ph); } break; }   // E-5a
        case "context": sym = { kind: "context", name: alias, region: env.region, line: d.line, ctx: { key: x.key, source: x.source, dflt: x.dflt, contract: { rows: new Set(x.rows), fails: new Set(x.fails) }, ...(x.type !== undefined ? { ty: fieldRows(x.type).text } : {}) } }; break;
      }
      if (sym.kind === "source" || sym.kind === "eq" || sym.kind === "fn") sym.exportKey = `${d.resolved}#${name}`;   // E-5a
      if (d.pure && sym.io) this.errOn(this.nameIn(spanOf(d), name), "IMPORT_ROW_MISMATCH", "MO-4", `${name} is io in ${d.from}'s signature; \`pure\` cannot lower an .rx row`);
      this.bind(env, alias, sym);
    }
    if (missing.length) this.errOn(this.nameIn(spanOf(d), missing[0]), "NOT_EXPORTED", "MO-6", `${d.from} does not export ${missing.join(", ")}`);   // MO-6g: once a declaration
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
    // MO-8l: a draft's rows — the whole file, or (MO-8y) the rows a project's declaration leaves to the draft below it
    const draftFrom = isGenerated(d.declared!) ? 0 : this.opts.drafted?.get(d.declared!);
    const draftedRow = (x: JsDecl | undefined) => draftFrom !== undefined && (!x || decls.indexOf(x) >= draftFrom);
    let generated: string | undefined, stated = false;
    const rowOf = (x: JsDecl | undefined) => { generated = draftedRow(x) ? d.from : undefined; stated = generated !== undefined && !!d.pure; };   // MO-8l: what a draft does not say is not known, so what the import says of it stands, as with no declaration
    const jsKeys = (names?: string[]) => (names ?? []).map(n => {                          // MO-12a: a JS context's key is its declaration file's
      const c = decls.find(y => y.kind === "context" && y.name === n);
      // (round D2: a package's declaration that names a context it lacks is fixed in the project's file of the package)
      if (!c || c.kind !== "context") { this.err("NOT_EXPORTED", "MO-12", `${file} names context ${n} in uses(…) or provides(…) but declares none: ${/^[./]/.test(d.from) ? `add \`export context ${n}\`` : `paste \`export context ${n}\` into rx-types/${d.from}.d.rx (MO-8y)`}`); return `${d.declared}#${n}`; }
      if (c.from === undefined) return `${d.declared}#${n}`;
      if (c.resolved !== undefined) return `${c.resolved}#${n}`;                             // MO-12e: the context another module's declaration declares, under that declaration's key
      this.err("NOT_EXPORTED", "MO-12", `${file} takes context ${n} from "${c.from}", whose declaration declares none: ${/^[./]/.test(c.from) ? `it is declared there as \`export context ${n}\`, in the \`.d.rx\` an import of "${c.from}" finds` : `paste \`export context ${n}\` into rx-types/${c.from}.d.rx, a project's declaration of the package, read over its draft (MO-8y)`} (MO-12e)`);
      return `${d.declared}#${n}`;
    });
    const unsaid = (alias: string): Sym => ({ kind: "import", name: alias, region: env.region, line: d.line, undeclared: d.from, io: !d.pure, ...(d.pure ? { pureFn: true } : {}), ...(d.reads ? { reads: true, readsBy: "import", readsOpen: true } : {}), rejects: new Set(d.fails ?? ["Error"]), side: d.side });
    if (d.fails && d.names.some(n => !draftedRow(decls.find(y => y.name === n.name)))) this.errOn(this.nameIn(spanOf(d), "fails"), "IMPORT_ROW_MISMATCH", "MO-8", `${d.from}'s rows are declared in ${file}: \`fails\` on the import cannot restate them`);
    const undoes = (ret: string) => tyUndoes(ret, n => { const y = decls.find(y => y.kind === "type" && y.name === n); return y?.kind === "type" && y.text !== undefined ? aliasText(y.text) : undefined; });   // EF-5a
    const bindComp = (x: Extract<JsDecl, { kind: "comp" }>, alias: string) => {   // MO-11a: a Solid component — its declaration is its summary
        rowOf(x);
        const gives = jsKeys(x.provides);   // MO-12c: provided to everything it renders
        const sig: CompSig = { js: true, own: x.fails.map(cls => ({ cls, what: `${alias}'s root`, at: file })), requires: jsKeys(x.uses), props: { "*": { f: new Set(), p: new Set(gives), rendered: true } }, shape: x.content };   // MO-11b: an undeclared prop is read too; MO-12b: what it uses itself
        for (const p of x.props) sig.props[p.name] = { f: p.catches === "*" ? "all" : new Set(p.catches ?? []), p: new Set(gives), rendered: true, ...(p.component ? { component: true } : {}), ...(p.components ? { components: true } : {}), ...(p.render ? { render: true, ...(p.optional ? { renderOptional: true } : {}) } : {}), ...(jsPropHandles(p) ? { callback: true } : {}), ...(p.pure && !jsPropHandles(p) ? { pure: true } : {}) };
        const r = this.region(null, "imported", { component: true, name: alias }); r.sig = sig; r.js = true; this.jsDecl.set(r, { file: file!, drafted: generated !== undefined });
        if (decls.some(y => y.kind === "fn" && y.renders === x.name)) r.hostKey = `${d.declared}#${x.name}`;   // MO-11u: its applications are where a fn's components render
        { const vp = x.props.filter(p => p.view).map(p => p.name); if (vp.length) this.viewProps.set(r, new Set(vp)); }   // MO-11t: the props that take a view
        this.bind(env, alias, { kind: "comp", name: alias, region: env.region, line: d.line, compRegion: r, ...(this.opts.through?.has(`${d.declared}#${x.name}`) ? { through: true } : {}) });
    };
    const bindFn = (x: Extract<JsDecl, { kind: "fn" }>, alias: string, name: string, base: boolean) => {
      // MO-11u: `renders(H)` — H is a component of the same declaration; what H itself uses and provides is above everything it renders
      const rendersIn = (): Pick<Sym, "rendersIn"> => { if (x.kind !== "fn" || x.renders === undefined) return {}; const h = decls.find(y => y.kind === "comp" && y.name === x.renders); return { rendersIn: { key: `${d.declared}#${x.renders}`, name: x.renders, credit: h?.kind === "comp" ? [...new Set([...jsKeys(h.uses), ...jsKeys(h.provides)])] : [] } }; };
      rowOf(x);
      const extended = generated === undefined && this.opts.extended?.get(d.declared!)?.includes(name) ? d.from : undefined;   // MO-8y (N7-1): the row a project's declaration extends
      const extendRow = extended !== undefined ? this.opts.extendedRows?.get(d.declared!)?.[name] : undefined;
      // MO-15f: a draft that says `reads` has read the code, which reads what may change: `pure` on the import does not lower it
      // (where the call is made once that is no matter; where its answer is kept, the call says why, R-io-5)
      const pure = x.pure || (stated && !x.reads);
      const reads = !pure && (!!x.reads || !!d.reads);
      const readsSym: Partial<Sym> = reads ? { reads: true, ...(x.kind === "fn" && x.ret !== undefined && tyClean(x.ret).startsWith("Promise<") ? { readsLoader: true } : {}), ...(x.reads && x.readsWhy !== undefined ? { readsWhy: x.readsWhy } : {}), readsBy: x.reads ? (generated !== undefined ? "draft" : "row") : "import", ...(x.reads && d.pure ? { claimedPure: true } : {}) } : {};
      // (2026-12-01, MO-15c: a hook or a primitive is no value a `pure` fn computes — the crate's the same)
      // (2026-12-02, round D1, from round D2's e02: a draft's \`instantiates\` is read from the code, MO-8v — \`pure\` over it is a
      // word the code shows false, and MO-8l lets a draft refuse where a word it holds shows a mistake)
      if (base && d.pure && !x.pure && generated !== undefined && instance(x, false, true)) this.errOn(this.nameIn(spanOf(d), name), "IMPORT_ROW_MISMATCH", "MO-8l", `${name} is drafted \`instantiates\` from ${generated}'s code (MO-8v): calling it makes what lives with the component (state, an effect, a context it reads), which is no value a \`pure\` fn computes, so \`pure\` on the import says what the code shows false — the import is \`import { ${name} } from ${JSON.stringify(d.from)}\`, without \`pure\`, and the call is made once, where the component is made (MO-10a)`);
      else if (base && d.pure && !pure && generated === undefined && instance(x, false, true)) this.errOn(this.nameIn(spanOf(d), name), "IMPORT_ROW_MISMATCH", "MO-8", `${name} is declared \`instantiates\` in ${file}: calling it makes what lives with the component (state, an effect, a context it reads), which is no value a \`pure\` fn computes, and \`pure\` on the import cannot say otherwise — the import is \`import { ${name} } from ${JSON.stringify(d.from)}\`, without \`pure\`, and the call is made once, where the component is made (MO-10a)`);
      else if (base && d.reads && !pure && !x.reads && generated === undefined && !instance(x, false, false)) this.errOn(this.nameIn(spanOf(d), name), "IMPORT_ROW_MISMATCH", "MO-15f", `${name} is declared io in ${file} (\`export ${x.kind === "fn" && x.ctor ? "class" : "fn"}\`, not \`export reads ${x.kind === "fn" && x.ctor ? "class" : "fn"}\`); \`reads\` on the import cannot lower it — where calling it writes nothing, its row says so, \`export reads ${x.kind === "fn" && x.ctor ? "class" : "fn"} ${name}\` in ${rowFile(d.declared!, d.from)}; otherwise the import is \`import { ${name} } from ${JSON.stringify(d.from)}\`, without \`reads\``);
      else if (base && d.pure && !pure && !(generated !== undefined && x.reads)) this.errOn(this.nameIn(spanOf(d), name), "IMPORT_ROW_MISMATCH", "MO-8", `${name} is declared io in ${file} (\`export ${x.kind === "fn" && x.ctor ? "class" : "fn"}\`, not \`export pure ${x.kind === "fn" && x.ctor ? "class" : "fn"}\`); \`pure\` on the import cannot lower it — where calling it only computes, its row says so, \`export pure ${x.kind === "fn" && x.ctor ? "class" : "fn"} ${name}\` in ${rowFile(d.declared!, d.from)}; otherwise the import is \`import { ${name} } from ${JSON.stringify(d.from)}\`, without \`pure\``);
      if (base && d.side && !generated && x.side !== d.side) this.errOn(this.nameIn(spanOf(d), name), "IMPORT_ROW_MISMATCH", "SF-5", `${name} is declared ${x.side ? `\`${x.side}\`` : "for both sides"} in ${file}; \`${d.side}\` on the import cannot restate it`);
      if (instance(x, generated !== undefined, !!d.pure)) { this.bind(env, alias, { kind: "fn", name: alias, region: env.region, line: d.line, params: x.params.map((n, i) => ({ name: n, ref: !!x.refs?.[i] })), instantiating: true, ...(generated ? { generated } : {}), ...(extended ? { extended, ...(extendRow ? { extendRow } : {}) } : {}), ...(x.held?.length && (x.ret === undefined || tyFields(x.ret) === undefined) ? { unwritten: true as const } : {}), ...(x.ioParts ? { ioFields: x.ioParts } : {}), ...(x.makes ? { makes: true } : {}), foreign: x.shape, rows: () => new Set(), failsT: () => ({ cls: new Set(), props: [] }), rejects: new Set(), ...(x.uses ? { needs: jsKeys(x.uses) } : {}), ...(x.provides ? { gives: jsKeys(x.provides) } : {}), ...(x.nests ? { nests: x.nests } : {}), ...(x.held ? { held: x.held } : {}), ...(x.waits ? { waits: x.waits } : {}), ...(x.cbs ? { cbs: x.cbs } : {}), ...(x.listens ? { listens: x.listens } : {}), ...(pureCallbacks(x.ptypes, x.cbs).some(Boolean) ? { pureCbs: pureCallbacks(x.ptypes, x.cbs) } : {}), rowParams: x.params.map((p, j): [string, string | undefined] => [p, x.ptypes?.[j]]), rowOpts: x.opts ?? [], ...(x.drafts ? { drafts: x.drafts } : {}), ...(x.fieldDrafts ? { fieldDrafts: x.fieldDrafts } : {}), ...(x.partDrafts ? { partDrafts: x.partDrafts } : {}), ...(x.ret ? { retTy: x.retIo ?? x.ret } : {}), ...rendersIn() }); return; }   // MO-10a: a primitive is an instantiation (RG-6)
      this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: !pure, ...readsSym, ...(extended ? { extended, ...(extendRow ? { extendRow } : {}) } : {}), ...(x.kind === "fn" && pure ? { pureFn: true } : {}), ...(x.kind === "fn" ? { rowParams: x.params.map((p, j): [string, string | undefined] => [p, x.ptypes?.[j]]), rowOpts: x.opts ?? [] } : {}), ...(x.kind === "fn" && !generated && x.ret !== undefined && undoes(x.ret) !== undefined ? { disposer: undoes(x.ret) } : {}), rejects: new Set(d.fails ?? x.rejects ?? ["Error"]), side: x.side ?? (generated && (base || d.side === "server") ? d.side : undefined), ...(x.kind === "fn" && x.cbs ? { cbs: x.cbs } : {}), ...(x.kind === "fn" && x.listens ? { listens: x.listens } : {}), ...(x.kind === "fn" && pureCallbacks(x.ptypes, x.cbs).some(Boolean) ? { pureCbs: pureCallbacks(x.ptypes, x.cbs) } : {}), ...(x.kind === "fn" && x.drafts ? { drafts: x.drafts } : {}), ...(x.kind === "fn" && x.fieldDrafts ? { fieldDrafts: x.fieldDrafts } : {}), ...(x.kind === "fn" && x.draftArgs ? { draftArgs: x.draftArgs } : {}), ...(x.kind === "fn" && x.partDrafts ? { partDrafts: x.partDrafts } : {}), ...rendersIn(),  ...(x.makes ? { makes: true } : {}), ...(x.kind === "fn" && (x.retIo ?? (generated ? undefined : x.ret)) !== undefined ? { retIo: x.retIo ?? x.ret } : {}), ...(generated ? { generated } : {}) });   // (MO-8l: a draft's types are no claim — of a draft only a part it marks `io` is read)
    };
    const missing: string[] = [];
    for (const { name, alias } of d.names) {
      const x = decls.find(y => y.name === name);
      // MO-11q: `export component Dialog.Root(…)`: the import's members, each a component named as it is written (`<Dialog.Root>`)
      const members = decls.filter((y): y is Extract<JsDecl, { kind: "comp" }> => y.kind === "comp" && y.name.startsWith(name + "."));
      for (const m of members) bindComp(m, alias + m.name.slice(name.length));
      rowOf(x);
      if (!x && members.length) { this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: false, rejects: new Set(["Error"]) }); continue; }   // the object itself: a value
      if (generated && (!x || x.kind === "context")) { this.bind(env, alias, { ...unsaid(alias), noRow: true }); continue; }   // MO-8l: a name the draft has no row for
      if (!x) { missing.push(name); this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, standin: true }); continue; }   // MO-6g: said once below; the name stands in
      if (x.kind === "type" || x.kind === "context") continue;   // MO-12a: a JS context is named only by its declaration file's rows
      if (x.kind === "value") { this.bind(env, alias, { kind: "import", name: alias, region: env.region, line: d.line, io: false, rejects: new Set(["Error"]), ...(x.side ? { side: x.side, clientValue: true as const } : generated && d.side ? { side: d.side } : {}), ...(stated ? { pureFn: true } : x.type !== undefined ? { constTy: x.type } : {}) });   // MO-8g: a value, read as any import, never io; SF-5d: a client value's every read is io
        for (const m of decls) if (m.kind === "fn" && m.name.startsWith(name + ".")) bindFn(m, alias + m.name.slice(name.length), m.name, false);   // MO-8t: `export fn toaster.show(…)`, a method of the value, a fn named as it is written
        continue; }
      if (x.kind === "error") { this.bind(env, alias, { kind: "errclass", name: alias, region: env.region, line: d.line }); continue; }
      if (x.kind === "comp") { bindComp(x, alias); continue; }   // MO-11a
      bindFn(x, alias, name, true);
      // MO-8t: `export fn toast.success(…)` — the fn's own methods, each a fn named as it is written
      for (const m of decls) if (m.kind === "fn" && m.name.startsWith(name + ".")) bindFn(m, alias + m.name.slice(name.length), m.name, false);
    }
    if (missing.length) this.errOn(this.nameIn(spanOf(d), missing[0]), "NOT_EXPORTED", "MO-8", `${file} declares no export ${missing.join(", ")} (declare it, or it is not ${d.from}'s)`);   // MO-6g: once a declaration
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
        case "member": case "index": case "call": if (this.heldField(x, env)?.[1]) return true; break;   // MO-10l, MO-10f: a part that holds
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
  /** MO-10g (2026-11-29): a declared JS component's declaration file and whether a tool drafted it */
  private jsDecl = new WeakMap<Region, { file: string; drafted: boolean }>();
  /** MO-10g: the prop being walked of a JS component whose declaration types it a function without `handler` — its
   *  expression, and what a write or an action given there is told */
  private jsProp: { e: Expr; tail: string } | null = null;
  /** N8-3 (2026-12-03): a statement closure written as a JS fn's argument where its row does not say \`handler\`: what its
   *  message says of the call, with the word and where it goes (the crate's \`given_tail\`) */
  private givenTail = new Map<Expr, string>();
  /** R9-3: expression closures given to a JS fn, by where they are written, with the way through for an action they call */
  private givenAct: [number, number, string][] = [];
  /** MO-11k: view lambdas in a render-prop position (the only child of a JS component whose `children` gives a View). */
  private viewFns = new WeakSet<Markup>();
  private viewNotes = new WeakMap<Markup, string>();                                       // MO-11k: why a view lambda has no host (a component a JS factory made)
  /** RG-4c: the views an `.rx` component takes and shows as `<props.f … />`, by field, and what it shows them with. */
  private shownMemo = new Map<Sym, Map<string, Shown>>();
  private shownBy(s: Sym): Map<string, Shown> | undefined {
    if (s.compRegion?.sig) { const ps = Object.entries(s.compRegion.sig.props).flatMap(([f, p]) => p.view ? [[f, { optional: p.view.optional, mixed: p.view.mixed, ...(p.view.type !== undefined ? { param: p.view.type } : {}) }] as [string, Shown]] : []); return ps.length ? new Map(ps) : undefined; }
    if (!s.comp) return undefined;
    let r = this.shownMemo.get(s); if (!r) this.shownMemo.set(s, r = shown(s.comp, this.types));
    return r.size ? r : undefined;
  }
  private get types(): Types { return this.opts.types ?? new Map(); }
  private viewFor = new WeakMap<Markup, { comp: Sym; view: string }>();                     // what a view lambda is given to
  private placed = new Map<string, { e: Expr; field: string; env: Env }[][]>();            // by component and view, each place it shows it: what with
  private shownAt: { region: Region; comp: Region; view: string; from?: Region }[] = [];                   // … and where: what is read there goes up from there
  private viewStores: { comp: Sym; view: string; field: string; line: number; at?: [number, number] }[] = [];      // O-3: what a view stores where it outlives it
  private asked = new Map<Region, string>();                                                // the branch of `if props.f` where it is
  /** The component a tag shows a view of, `<props.f … />` in its own view, and which. */
  private shows(tag: string, env: Env): { comp: Sym; view: string } | undefined {
    const n = shownIn(tag); const p = n && env.lookup(n[0]); const c = p?.kind === "props" && !p.viewOf ? this.compSyms.get(p.region) : undefined;
    return c && this.shownBy(c)?.has(n![1]) ? { comp: c, view: n![1] } : undefined;
  }
  /** O-3: whether a field a component shows its view with holds no closure of the component's, in every place it does. */
  private viewValue(c: Sym, view: string, field: string, seen = new Set<string>()): boolean {
    if (c.compRegion!.sig) { const vs = c.compRegion!.sig.props[view]?.view?.values ?? []; return vs.includes(field) || vs.includes("*"); }
    const key = `${c.compRegion!.id}:${view}:${field}`; if (seen.has(key)) return true; seen.add(key);
    const given = (this.placed.get(`${c.compRegion!.id}:${view}`) ?? []).flatMap(xs => xs.filter(x => x.field === field || x.field === "*"));
    return given.length > 0 && given.every(x => this.stored(x.e, x.env).every(k => {
      if (!k.propOf) return k.region.depth === 0;
      if (k.propOf.field === "*") return false;
      if (k.viewOf) return this.viewValue(k.viewOf.comp, k.viewOf.view, k.propOf.field, seen);
      const t = this.propsTy.get(k.propOf.comp); const ft = t === undefined ? undefined : tyStep(t, { field: k.propOf.field });
      return ft !== undefined && tyScalar(ft);
    }));
  }
  private markCallbacks(args: Expr[], cbs?: ([boolean, string[]] | null)[]) {
    if (cbs) args.forEach((a, i) => {
      const c = cbs[i]; if (!c) return;
      if (c[0]) { if (a.k === "fn") this.callbackFns.add(a); else if (a.k === "arr") for (const x of a.items) if (x.k === "fn") this.callbackFns.add(x); }   // (R9-2: a list's items are the parameter's)
      else if (a.k === "rec") for (const f of a.fields) if (!("spread" in f) && fieldMarked(c[1], f.key) && f.v.k === "fn") this.callbackFns.add(f.v);
    });
  }
  /** MO-10f: the declared rows of a field read, `x.data` where `x` was bound from a JS fn's result. */
  private heldField(e: Expr, env: Env): [string, boolean, string[]] | undefined {
    if (e.k === "call") { const w = e.f.k === "id" ? env.lookup(e.f.name)?.waits : undefined; return w && ["", w[0], w[1]]; }   // MO-10l: the call that makes an accessor that waits or fails — its reader's rows are read off it, as a question's off its `await`
    const fp = fieldPath(e); if (!fp) return undefined;                                // `q.result.data`: the path from the bound name; `q["data"]` is `q.data`, `q[k]` any field there
    return heldMatch(env.lookup(fp.root)?.held ?? [], fp.path);
  }
  /** MO-10f: a field that fails, at any depth, read by `.` or `[…]` */
  private heldFails(e: Expr, env: Env, bound: Map<string, Set<string>>, out: Fails) {
    if (e.k === "call") { if (e.f.k === "id" && !bound.has(e.f.name)) for (const c of this.heldField(e, env)?.[2] ?? []) out.cls.add(c); return; }   // MO-10l
    const fp = fieldPath(e); if (!fp || bound.has(fp.root)) return;
    const h = this.heldField(e, env); if (h) for (const c of h[2]) out.cls.add(c);
  }
  /** MO-10b: an equation bound from a primitive's result, or from a part of it (`[a, b] = f(…)`, `x.k`): a `ref` part is a
   *  reader (it may hold, MO-10d), a function part is io (R-io-3), anything else is a value. */
  private foreignPart(sym: Sym, e: Expr, env: Env) {
    if (e.k === "id") {                                                                    // MO-10b, MO-10f: an alias of a result is the result — its shape, its fields' rows and draft parts
      const t = env.lookup(e.name);
      if (t && !t.foreign && t.kind === "props" && t.held?.length) { sym.held = t.held; if (t.retTy !== undefined) sym.retTy = t.retTy; return; }   // MO-10f: another name for props whose fields hold or fail is those props
      if (!t?.foreign || t.kind === "comp") return;
      sym.foreign = t.foreign; if (t.held) sym.held = t.held; if (t.partDrafts) sym.partDrafts = t.partDrafts; if (t.retTy) sym.retTy = t.retTy; if (t.unwritten && t.kind !== "fn") sym.unwritten = true; if (t.ioFields && t.kind !== "fn") sym.ioFields = t.ioFields;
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
    if (e.k === "call" && e.f.k === "id") { const f = env.lookup(e.f.name); if (f?.held) sym.held = f.held; if (f?.retTy) sym.retTy = f.retTy; if (f?.unwritten) sym.unwritten = true; if (f?.ioFields) sym.ioFields = f.ioFields; }   // MO-10f: its fields' rows come with it; E-10: its declared methods; MO-10k: its declared type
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
    if (shape === "comp" && e.k === "call") {                                              // MO-11f: the bound name is a component
      const gives = e.f.k === "id" ? env.lookup(e.f.name)?.gives ?? [] : [];                 // MO-12c: what it provides to what it renders
      const r = this.region(null, "imported", { component: true, name: sym.name }); r.sig = { own: [], requires: [], props: { "*": { f: new Set(), p: new Set(gives), rendered: true } }, shape: { roots: [], closesP: false, a: false, form: false, childrenAt: [[]] } };   // it renders what it was given where it is applied
      sym.kind = "comp"; sym.compRegion = r; sym.factory = { args: e.args, env, nests: e.f.k === "id" ? env.lookup(e.f.name)?.nests : undefined, ...(e.f.k === "id" ? { fn: e.f.name } : {}) };
      if (!sym.factory.nests && e.f.k === "id") { const fx = this.nestsFix(e.f.name, e.args, env); if (fx) for (const c of fx[1]) if (!this.unnested.has(c)) this.unnested.set(c, [e.f.name, this.line, fx[0]]); }   // round D2
    }
    if (shape === "fn") sym.io = true;
    if (shape === "ref") sym.reader = true;
  }
  /** MO-3: this module's signature — every export as an importer sees it. */
  signature(p: Program): ModSig {
    const exports = new Map<string, ExportSig>(); const env = this.rootEnv!;
    const arr = (x?: Set<string>) => [...(x ?? [])];
    const actions = (e?: Expr, en?: Env) => { const ps = e && en ? this.heldParts(e, en) : []; return ps.length ? { actions: ps } : {}; };
    for (const d of p.decls) {
      if (!(d as { exported?: boolean }).exported || !("name" in d)) continue;
      if (d.k === "typedecl") { const t = this.types.get(d.name), text = t === undefined ? undefined : printedType(oneLine(t)).type; exports.set(d.name, { kind: "type", ...(text !== undefined ? { text, ...(this.types.has(`${d.name}<`) ? { tparams: oneLine(this.types.get(`${d.name}<`)!) } : {}) } : {}) }); continue; }
      const s = env.vars.get(d.name); if (!s) continue;
      switch (s.kind) {
        case "source": exports.set(d.name, { kind: "source", question: !!s.question, rows: arr(s.rows?.()), fails: arr(s.failsT?.().cls), ...actions({ k: "id", name: d.name }, env) }); break;   // R-io-3f: what it holds
        case "eq": exports.set(d.name, { kind: "eq", rows: arr(s.rows?.()), fails: arr(s.failsT?.().cls), io: !!s.io, ...actions(s.val?.e, s.val?.env) }); break;
        case "fn": exports.set(d.name, { kind: "fn", ...(d.k === "fn" && d.tparams ? { tparams: oneLine(d.tparams) } : {}), params: (s.params ?? []).map(q => "type" in q && typeof q.type === "string" ? { ...q, type: oneLine(q.type) } : q), instantiating: !!s.instantiating, rows: arr(s.rows?.()), fails: arr(s.failsT?.().cls), rejects: arr(s.fnTail && s.fnEnv ? this.rejects(s.fnTail, s.fnEnv, new Set()) : s.rejects), ...actions(s.fnTail, s.fnEnv), ...(() => { const r = this.fnResult(s); return r && r.k === "leaf" && r.reader ? {} : r ? { result: r } : {}; })(), ...(s.needs?.length ? { uses: s.needs } : {}), ...(() => { const cs = (s.params ?? []).flatMap((q, i) => [...this.calledOf(s, i)].sort().map(p => joinPath(q.name, p))); return cs.length ? { calls: cs } : {}; })() }); break;
        case "action": exports.set(d.name, { kind: "action" }); break;
        case "server": exports.set(d.name, { kind: "server", io: !!s.io, params: (s.params ?? []).map(p => p.name), rejects: arr(s.serverRejects?.()) }); break;
        case "errclass": exports.set(d.name, { kind: "errclass", params: d.k === "error" ? d.params : [] }); break;
        case "comp": exports.set(d.name, { kind: "comp", sig: s.factory?.exported ? { ...this.compSig!(s.factory.exported.compRegion!), made: true } : { ...this.compSig!(s.compRegion!), ...(d.k === "component" && d.tparams ? { tparams: oneLine(d.tparams) } : {}), ...(this.throughNames.has(d.name) ? { through: true } : {}) } }); break;   // MO-11j: a made component's summary is its wrapper's, and it is a JS component
        case "context": { const c = s.ctx!; exports.set(d.name, { kind: "context", key: c.key, source: c.source, dflt: c.dflt, rows: arr(c.contract?.rows), fails: arr(c.contract?.fails), type: d.k === "context" ? d.type?.replace(ROW_WORDS, "") : undefined }); break; }
      }
    }
    const reexports = p.decls.flatMap(d => d.k === "import" && d.reexport ? [{ from: d.from, names: d.names.map(n => ({ name: n.name, alias: n.alias })) }] : []);   // MO-6e
    return { file: this.opts.file ?? "", exports, ...(this.hosted.length ? { hosted: this.hosted } : {}), ...(Object.keys(this.hosts).length ? { hosts: this.hosts } : {}), ...(reexports.length ? { reexports } : {}) };
  }

  private cycles(decls: Decl[], env: Env) {
    const eqs = new Map<string, { e: Expr; line: number; at?: [number, number] }>();   // at: its declared name (a cycle is placed on it)
    for (const d of decls) { if (d.k === "eq") eqs.set(d.name, { e: d.e, line: d.line, at: this.declAt(d) }); if (d.k === "source" && d.question) eqs.set(d.name, { e: d.init, line: d.line, at: this.declAt(d) }); }
    // RG-7b: a block's provision is the block's own too — what uses the context beside it, where it stands, reads that
    // provision. Only a `use` written in what the provision is given is what is above it. (`provide c`: a name no
    // equation has.)
    const provs = new Map<string, Set<object>>();
    for (const d of decls) if (d.k === "provide" && !eqs.has(`provide ${d.name}`)) { eqs.set(`provide ${d.name}`, { e: d.e, line: d.line, at: this.declAt(d) }); provs.set(d.name, ownUses(d.name, d.e)); }
    // … and a context's default is computed where the context is declared: a `use` there of a context this block
    // declares and does not provide is that default (`default c`)
    for (const d of decls) if (d.k === "context" && d.dflt) eqs.set(`default ${d.name}`, { e: d.dflt, line: d.line, at: this.declAt(d) });
    const color = new Map<string, 1 | 2>(); const reported = new Set<string>();
    const visit = (n: string, stack: string[]) => {
      if (color.get(n) === 2) return;
      if (color.get(n) === 1) {
        const cyc = [...stack.slice(stack.indexOf(n)), n]; const key = [...cyc].sort().join(); if (reported.has(key)) return; reported.add(key);
        const p = cyc.find(x => x.startsWith("provide ")), df = cyc.find(x => x.startsWith("default ")); this.line = eqs.get(p ?? df ?? n)!.line; this.at = eqs.get(p ?? df ?? n)!.at;
        if (!p && df) this.err("CYCLE", "C-1", `instantaneous cycle: ${cyc.join(" → ")} — the default of context ${df.slice(8)} is computed where the context is declared, and nothing provides it there: a \`use\` of it there is that default`);
        else if (!p) this.err("CYCLE", "C-1", `instantaneous cycle: ${cyc.join(" → ")} (break it with \`pre\`, C-2)`);
        else { const c = p.slice(8); this.err("CYCLE", "C-1", `instantaneous cycle: ${cyc.join(" → ")} — \`use ${c}\` beside \`provide ${c}\` is that provision (it is the block's, wherever it is written); what is above it is read in the provision itself: \`provide ${c} = … (use ${c}) …\``); }
        return;
      }
      color.set(n, 1);
      const names = new Set<string>(); freeNames(eqs.get(n)!.e, new Set(), names);
      for (const m0 of names) { const own = m0 === `pre:${n}`; const m = m0.startsWith("pre:") ? m0.slice(4) : m0; if (own) continue; if (eqs.has(m) && env.vars.get(m) && env.vars.get(m)!.region === env.region) visit(m, [...stack, n]); }
      for (const c of usesNow(eqs.get(n)!.e)) {
        if (provs.has(c)) { if (`provide ${c}` !== n) visit(`provide ${c}`, [...stack, n]); else if (eqs.has(`default ${c}`)) visit(`default ${c}`, [...stack, n]); }   // (its own: what is above it — here, the default)
        else if (eqs.has(`default ${c}`)) visit(`default ${c}`, [...stack, n]);
      }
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
          case "member": case "index": case "call": if (this.heldField(x, env)?.[1]) rows.add("pending"); break;   // MO-10l, MO-10f: a part that holds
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
  /** A call that is the whole of an equation (`form = createForm(…)`): bound where the block is made, as an instantiation is. */
  private fieldClosures = new WeakMap<Expr, { name: string; s: Sym; i: number; key: string }>();   // N7-3: a closure written in a field of an options record given to a declared JS fn
  private boundCalls = new WeakMap<Expr, string>(); private handed = new Set<string>();   // N7-3: the names the module hands on (called, a method's receiver, a call's argument, a component's prop)
  private serverExprs = new WeakMap<Expr, Sym>();
  private decl(d: Decl, env: Env, ctx: Ctx) {
    const reactive: Ctx = { scope: "reactive", inFn: ctx.inFn };
    // ST-4d (2026-11-22): the rows of a keyed list written out with two alike keys
    if ((d.k === "source" || d.k === "eq") && d.key !== undefined) {
      const v = duplicateKey(d.k === "source" ? d.init : d.e, d.key);
      if (v !== undefined) this.err("DUPLICATE_KEY", "ST-4d", `${d.name} is keyed by ${d.key}, and two of the rows written here have ${d.key}: ${v} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. Give each row its own ${d.key}`);
    }
    switch (d.k) {
      case "import": if (d.fails) for (const n of d.fails) this.errClass(n, env, d); return;
      case "typedecl": return;
      case "error": if (d.msg) { const inner = new Env(env, env.region); for (const p of d.params) inner.vars.set(p, { kind: "value", name: p, region: env.region, line: d.line }); this.expr(d.msg, inner, { scope: "reactive", inFn: true }); } return;
      case "source": {
        if (d.question) { this.comp("question", env, { name: d.name }, () => this.expr(d.init, env, reactive)); this.rowCheck(d.name, d.type, env); return; }
        const reads = new Set<string>(); readsOutsidePeek(d.init, reads);
        const hit = [...reads].find(n => { const s = env.lookup(n); return s && reactiveKinds.has(s.kind) && !(this.constantEq(s) && !/"k":"fn"/.test(astJson(s.eqExpr!.e))); });   // (re-check 10, 2026-12-05: an equation that never changes and holds no closure — a module's list written out — is no value to snapshot; a record of closures is, where one is called, and so is an instance made once, where its fields are read: MO-10b)
        if (hit) this.err("SNAPSHOT_INITIALIZER", "E-4", `source ${d.name} := … reads ${hit} outside peek(…): write the snapshot as one, \`source ${d.name} := peek(${show(d.init)})\` (DV-6) — or, for a source that follows it and that a write overrides, \`source ${d.name} = ${show(d.init)}\` (ST-5)`);
        this.comp("seed", env, { name: d.name }, () => { this.model.snap++; const was = this.seed; this.seed = { name: d.name, depth: this.fnStack.length }; this.expr(d.init, env, { scope: "reactive", inFn: ctx.inFn }); this.seed = was; });   // E-4: a seed is a snapshot
        return;
      }
      case "eq": {
        const kind = d.deferred ? "deferred" : d.key ? "keyed" : "memo";
        const made = env.vars.get(d.name);
        if (made?.factory) { this.factoryValues(made); this.readers.push({ region: env.region, e: d.e, env, line: this.line });   /* the call runs once, here: its failures and holds are a reader's */ if (d.exported) this.exportMade(made, d.name, d.line); }
        if (d.exported) {
          // MO-10f: a signature carries an equation's rows, not its fields': an importer's `x.data` would be unseen
          const h = made?.held?.[0];
          if (h) this.err("RESULT_AS_VALUE", "MO-10f", `${d.name} is a JS result whose fields hold or fail where each is read (${d.name}.${h[0]}), and a module's signature says nothing of a value's fields: export the field, \`export ${h[0].split(".").pop()} = ${d.name}.${h[0]}\`, which carries its rows`);
          this.closureGiven(d.e, env, () => false, `as ${d.name}, an export of the module, which what imports it (JavaScript too, a router's \`route\`) may call while it computes — export an action`);   // B3
        }
        if (made && !made.factory && (d.e.k === "rec" || d.e.k === "arr")) this.litBinding(made, d, env);   // MO-11c: a literal of components bound to a name
        if (d.e.k === "id" || d.e.k === "member" || d.e.k === "index") this.wholeOk.add(d.e);   // MO-10f, MO-10i: an equation may give a result another name (`q = orig`, `r = q.result`)
        { const ps = this.updaterPositions(d.name, d.line, d.e, env);                               // MO-10i (2026-11-22): a closure bound here and given only to what hands it a draft is that callback
          if (ps) { if (made) made.updater = ps; if (d.exported) this.err("DRAFT_ESCAPES", "MO-10i", `${d.name} is a draft callback: it is used only where it is given to the function that hands it a draft, in this module — an importer would call it with something that is no draft; export an action that calls the setter`); } }
        if (d.e.k === "call" && d.e.f.k === "id") { const f = env.lookup(d.e.f.name); if (f?.kind === "fn" && f.instantiating) { const call = d.e; this.markHanded(call, env); this.refAccessor(call, env); this.callMarks(call.f, call.args, env); this.ioGiven(call, env, false); this.jsGiven(call, f, env);   /* W2: an instantiation runs where it is written, in reactive scope */ this.markCallbacks(call.args, f.cbs); if (f.foreign !== undefined && f.foreign !== "comp") this.unplaced(call, env, f);   /* MO-11s, MO-11u */ this.snapshotArgs(call, f, env); this.hookCalls.push({ region: env.region, fn: f, line: this.line, at: spanOf(d.e), display: `${d.e.f.name}()` });   /* RG-7b, MO-12b: a hook reads its context where it is called */ call.args.forEach((a, i) => { if (f.params![i]?.ref) this.keep(a, env); });   /* E-5a: a ref argument is kept */ this.comp(kind, env, { name: d.name }, () => { this.model.call(f); call.args.forEach((a, i) => { const value = !!f.params![i] && !f.params![i].ref; if (value) this.model.snap++; this.expr(a, env, reactive); if (value) this.model.snap--; }); }); this.rowCheck(d.name, d.type, env); return; } }   // E-10: a value parameter's argument is a snapshot
        if (ctx.lifted) { this.expr(d.e, env, { ...reactive, lifted: true }); this.rowCheck(d.name, d.type, env); return; }   // E-9b: a part of the fn's result, no equation of its own
        if (d.e.k === "call") this.boundCalls.set(d.e, d.name);
        // MO-15f (R-io-5): an equation of the module's top level that never changes is computed once, where the app is made
        const once = env === this.rootEnv && !ctx.inFn && !!made && this.onceOk(made);
        { const was = this.onceEq; this.onceEq = once ? this.fnStack.length : undefined; try { this.comp(kind, env, { name: d.name }, () => this.expr(d.e, env, reactive)); } finally { this.onceEq = was; } } this.keep(d.e, env); this.rowCheck(d.name, d.type, env); this.eqSites.push({ name: d.name, e: d.e, env, line: d.line }); return;
      }
      case "provide": {
        this.comp("provide", env, { name: d.name }, () => { this.ownCtx.push(d.name); try { this.expr(d.e, env, reactive); } finally { this.ownCtx.pop(); } }); this.keep(d.e, env);
        const c = this.ctxOf(d.name, env); if (!c) return;
        env.region.provides.add(c.ctx!.key); this.provisions.push({ key: c.ctx!.key, e: d.e, env, ...(c.ctx!.view && env.region.component ? { block: env.region } : {}) });
        if (c.ctx!.view && !c.ctx!.view.fn) {                                              // RG-4c: given what is no view of the component alone (a value, a choice with one), it may hold text
          const comp = env.region.component ? this.compSyms.get(env.region.component) : undefined;
          if (!(comp && this.usesOf(comp)?.only.has(d))) this.textGiven.add(c.ctx!.key);
        }
        if (c.ctx!.view?.fn) {                                                             // RG-4c: a context that holds a view with a parameter is given one the component was given, as it is
          const p = d.e.k === "member" && d.e.o.k === "id" ? env.lookup(d.e.o.name) : undefined; const cs = p?.kind === "props" && !p.viewOf ? this.compSyms.get(p.region) : undefined; const how = cs && this.shownBy(cs)?.get((d.e as { p: string }).p);
          if (!cs || !how) this.err("VIEW_NOT_SHOWN", "RG-4c", `context ${d.name} holds a view with a parameter: it is provided one this component was given, \`provide ${d.name} = props.item\`, of a prop declared with the context's type`);
          else if (how.mixed || (how.param === undefined) !== (c.ctx!.view.param === undefined)) /* whether the two types are one is the type pass's to say (13: it reads a recursive type, fields in another order, `Array<T>`); here, that both are a view with a parameter */ this.err("VIEW_NOT_SHOWN", "RG-4c", `context ${d.name} is declared ${c.ctx!.ty}, and ${show(d.e)} is another type: what shows it, \`<use.${d.name} … />\`, gives it what the context says`);
          else this.carriedFns.push({ key: c.ctx!.key, comp: cs, view: (d.e as { p: string }).p, block: env.region });
        }
        const contract = c.ctx!.contract; const line = this.line, lat = this.at;
        if (contract) this.later.push(() => {                                              // RG-7e: a provision is checked against the declared rows
          const rows = this.rowsThunk(d.e, env)(); const f = this.failsOf(d.e, env, false, new Map());
          this.line = line; this.at = lat;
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
          this.runChecks(d.body, env, false, []);
        });
        this.relayWrites(d, env, this.ownSourceWrites(d, env));
        return;
      }
      case "action": {
        const inner = new Env(env, env.region); const me = env.lookup(d.name);
        d.params.forEach((p, i) => inner.vars.set(p, { kind: "value", name: p, region: env.region, line: d.line, ...(me ? { givenAt: this.argsGiven(me, i) } : {}) }));   // R-io-3f: what the module's calls give each parameter
        this.comp("action", env, { name: d.name }, () => this.stmts(d.body, inner, { scope: "imperative", inAction: true }));
        this.actions.push({ name: d.name, body: d.body, env: inner, line: d.line, at: this.at });
        this.lateCallbacks(d.body, inner, n => d.params.includes(n) && inner.vars.has(n), true);   // AC-1n
        if (d.ret !== undefined) {
          // AC-1i (B10): an action that answers at the call never waits — its writes land as a handler's do, so
          // nothing would hold a change, and its body is checked as a handler's run (AC-1h's form for a run, not an action's)
          const h = heldWord(d.body);
          if (h) { const line0 = this.line; if (h.line) { this.line = h.line; this.at = h.sp; } this.err("ACTION_ANSWER_HELD", "AC-1i", `action ${d.name} declares what it answers (\`: ${d.ret}\`), so it answers at the call and never waits; \`${h.word}\` would make its change outlive the call, and the answer would come before its writes settle: leave the result out (a caller then gets a promise, which settles with the change), or move the waiting part to an action the caller launches after it`); this.line = line0; }
          this.runChecks(d.body, inner, false, d.params, false, this.runScope(inner));
          return;
        }
        this.runChecks(d.body, inner, true, d.params, false, { ptypes: (d.ptypes ?? d.params.map(() => undefined)).map(t => t && this.scalarAliases.has(t.trim()) ? "string" : t), answered: n => { const t = inner.lookup(n); return !!t && t.kind === "source" && !!t.question; }, stateful: n => { const t = inner.lookup(n); return !!t && (t.kind === "source" || t.kind === "eq"); }, ...this.runScope(inner) });   // AC-1h (2026-11-27): a declared action that launches one that waits holds its own writes with it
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
        const r = hasRegion(d) ? this.region(env.region, "fn", { name: d.name }) : env.region; if (r !== env.region) r.fn = env.lookup(d.name)!;                     // RG-6: an instantiating fn is a region
        const inner = new Env(env, r);
        const me = env.lookup(d.name);
        for (const p of d.params) this.bind(inner, p.name, { kind: p.ref ? "eq" : "value", name: p.name, region: r, line: d.line, param: true });
        this.comp("fn", env, { name: d.name }, () => { this.block(d.decls, [], inner, { scope: "reactive", inFn: true, lifted: !!d.named }); this.expr(d.tail, inner, { scope: "reactive", inFn: true, lifted: !instantiates(d) }); });
        { const sym = env.lookup(d.name)!; sym.fnTail = d.tail; sym.fnEnv = inner; if (instantiates(d)) sym.fnDecls = new Set(d.decls.flatMap(x => x.k === "eq" && !x.deferred && x.key === undefined && !asksOrKeeps(x.e) ? [x.name] : [])); sym.failsT = this.failsThunk(d.tail, inner); sym.rows = this.rowsThunk(d.tail, inner); }
        return;
      }
      case "component": {
        const sym = env.lookup(d.name)!; const r = sym.compRegion!;
        const inner = new Env(env, r);
        // MO-10f (2026-11-22): a prop whose type is a record with field rows (`query: { data: pending fails(Error) T }`) is
        // read as a JS result with those fields is: a field at a time, each held field's read checked
        const ph = this.propHeld.get(r);
        if (d.propsType !== undefined) this.propsTy.set(r, fieldRows(d.propsType).text);
        this.bind(inner, d.props, { kind: "props", name: d.props, region: r, line: d.line, ...(d.noProps ? { noProps: d.name } : {}), ...(ph ? { held: ph, ...(d.propsType !== undefined ? { retTy: fieldRows(d.propsType).text } : {}) } : {}) });
        sym.compEnv = inner;
        { const fs = this.shownBy(sym); const o = fs && otherMention(d, fs, n => !!inner.lookup(n)?.ctx?.view?.fn); if (o) { const at = this.line; this.line = o.line || d.line; this.at = o.at; const p = `${d.props}.${o.field}`; this.err("VIEW_FN_MISPLACED", "RG-4c", `${d.name} shows ${p} as a view, \`<${p} … />\`: it is named nowhere else (not read, called, stored, passed or spread; \`if ${p}\` asks for an optional one that takes no plain content, and \`{ ${o.field}: none, ...rest } = ${d.props}\` leaves it out of a rest)`); this.line = at; } }
        { const t = childrenParam(d.propsType, this.types, d.tparams); if (t) this.err("VIEW_NOT_SHOWN", "RG-4c", `${d.name}'s children are declared a type parameter, ${t}: children are content, a view, and a type parameter stands for a value — declare them \`View\`, or a view with a parameter, \`(r: { item: ${t} }) => View\``); }   // 07 §2
        { const o = process.env.RX_VIEW_WIDE ? undefined : viewUses(d, this.types, new Set(this.shownBy(sym)?.keys() ?? []), (tag, attr) => { const s = inner.lookup(tag); return s?.comp ? takesView(s.comp.propsType, this.types, attr, s.comp.tparams) : undefined; }, n => !!inner.lookup(n)?.ctx?.view).bad[0]; if (o) { const at = this.line; this.line = o.line || d.line; this.at = o.at; this.err("VIEW_NOT_SHOWN", "RG-4c", viewNotShown(d.name, d.props, o.field, o.how, o.of)); this.line = at; } }
        this.block(d.decls, d.view, inner, { scope: "reactive" });
        this.later.push(() => this.contentCheck(d.view, inner, []));
        return;
      }
    }
  }

  /** C-3 (ruled 2026-10-23): an apply block's own run may not write a source its compute half reads, directly or
   *  through the equations it reads — a loop across instants. Its run is its statements and what they run now (2026-11-29,
   *  `runWrites`): an action of this module, a closure it calls, a store's setter. Writes inside closures the apply creates
   *  and does not call (timers, listeners, its cleanup) are later events and stay legal; writes through a provision are not
   *  visible here. What it reads and writes is kept for C-3b (`effectCycles`): two effects that feed each other.
   *  *Paths (2026-11-29, the second review's N1).* A read and a write are of a place: the source (or the JS store) and the
   *  path written there, as far as it is written with names and literal keys (`form.q`, `rows[0].done`; a computed key ends
   *  it). A write feeds a read when one path is, holds or is inside the other: `effect (form.q) { form.page := 1 }` does
   *  not. `refresh x` asks `x` again, and feeds every read of it. */
  private ownSourceWrites(d: Extract<Decl, { k: "effect" }>, env: Env) {
    const read = new Map<Sym, EffRead>();                                                  // source, JS store or equation → how it is reached, and at which paths
    const seen = new Set<Sym>();
    const note = (s: Sym, via: string, paths: string[][], eq = false) => { const r = read.get(s); if (r) { r.paths.push(...paths); if (!eq) delete r.eq; } else read.set(s, { via, paths: [...paths], ...(eq ? { eq: true } : {}) }); };
    const use = (n: string, ps: string[][], scope: Env, via: string, depth: number): void => {
      const s = scope.lookup(n); if (!s || depth > 32) return;
      const here = via ? `${via} → ${s.name}` : s.name;
      const root = this.storeRoot(s);
      if (root) { note(root, here, this.storePaths(s, root, ps)); return; }                // MO-10i: a JS store, by the name it was read through
      if (s.kind === "source") note(s, here, ps);
      else if (s.kind === "eq") note(s, here, [], true);                                   // (what `refresh` of an equation re-asks)
      // another name for a path (`q = form.q`, `{ q } = form`): the paths read of it are paths of what it names
      const alias = s.kind === "eq" && s.expr && s.env ? staticChain(s.expr) : undefined;
      if (alias) { use(alias.name, ps.map(p => [...alias.path, ...p]), s.env!, here, depth + 1); return; }
      if (seen.has(s)) return; seen.add(s);
      if (s.expr && s.env) visit(s.expr, s.env, here, depth + 1);
    };
    const visit = (e: Expr, scope: Env, via: string, depth = 0) => {
      const uses = new Map<string, string[][]>(); pathReads(e, new Set(), uses);
      for (const [n, ps] of uses) use(n, ps, scope, via, depth);
    };
    for (const i of d.inputs) visit(i, env, "");
    const writes = this.runWrites(d.inputs, d.body, env), own = new Set<EffWrite>();
    for (const w of writes) {
      const r = read.get(w.t), hit = r && effFeeds(w, r); if (!r || hit === undefined) continue;
      if (w.cleanup && w.konst !== undefined) continue;                                    // a cleanup's constant: its second write is equal, and tells no reader (W-3) — it rests
      own.add(w);
      const line0 = this.line; if (w.st.line !== undefined) this.line = w.st.line;
      const name = w.t.kind === "source" || w.refresh ? w.t.name : r.via;
      if (w.refresh) this.errOn(w.st, "EFFECT_WRITES_OWN_SOURCE", "C-3", `the apply block asks ${name} again${w.how} (\`refresh ${name}\`), which its compute half reads (${r.via}): each answer runs the block, which asks again — a loop across instants, and one no check at run time stops (each turn waits for an answer) — ask again from the event that calls for it: a handler, or a timer the block sets (\`setInterval(() => { refresh ${name} }, …)\`)`);
      else this.errOn(w.st, "EFFECT_WRITES_OWN_SOURCE", "C-3", `the apply block writes ${name}${pathText(w.path)}${w.how}, which its compute half reads (${r.via}${pathText(hit)}): a loop across instants — ${w.t.kind === "source" ? `derive it as an equation, or as \`source ${w.t.name} = …\` (ST-5)` : "derive what it holds as an equation"}, or write it from the event that changes the inputs${w.micro ? `. ${w.micro}(…) runs what it is given in a microtask, before the page renders again — part of this run: a value that comes from a promise is an async equation, \`x = await load(…)\` (R-1), not a reaction in an effect` : ""}${w.t.kind === "source" ? this.flushHint(w, w.t.name, d.inputs, env) : ""}${w.given ? laterHint(w.given) : ""}`);
      this.line = line0;
    }
    this.effectGraph.push({ line: d.line, read, writes: writes.filter(w => !own.has(w)), all: writes });
    return new Set([...own].map(w => w.t));
  }
  /** MO-10i: the JS store a name is, or is a function part of — the result of a call whose declaration hands drafts
   *  (`[board, setBoard] = createStore(…)`: the result is the store, `setBoard` writes it, `board` reads it). */
  private storeRoot(s: Sym | undefined): Sym | undefined {
    if (!s || s.kind === "fn" || s.kind === "import") return undefined;
    if (s.partDrafts && Object.keys(s.partDrafts).length) return s;
    const x = s.expr;
    if (x && (x.k === "member" || x.k === "index") && x.o.k === "id") { const o = (s.env ?? s.declEnv)?.lookup(x.o.name); if (o && o !== s && o.kind !== "fn" && o.kind !== "import" && o.partDrafts && Object.keys(o.partDrafts).length) return o; }
    return undefined;
  }
  /** C-3 (2026-11-29, N1): the part of a JS store's result that is its state, where the declaration's types say which —
   *  the one part typed as the draft its setter hands out is (`[T, (update: (draft state: T) => …) => void]`: part 0).
   *  A path of a draft is then a path of that part. No such part, or two: the store is compared whole. */
  private statePartMemo = new Map<Sym, string | null>();
  private statePart(root: Sym): string | undefined {
    const memo = this.statePartMemo.get(root); if (memo !== undefined) return memo ?? undefined;
    const found = ((): string | null => {
      const pd = root.partDrafts; if (root.retTy === undefined || !pd) return null;
      const t = tyClean(root.retTy);
      const parts: [string, string][] | undefined = t.startsWith("[") && t.endsWith("]") ? splitTop(t.slice(1, -1), ",").map((x, i): [string, string] => [String(i), x.replace(/^[A-Za-z_$][\w$]*\??\s*:\s*/, "").trim()]) : tyFields(t)?.map(([k, v]): [string, string] => [k, v.trim()]);
      if (!parts) return null;
      const params = (fn: string): string[] | undefined => { const c = tyClean(fn); if (!c.startsWith("(")) return undefined; const end = closes(c, 0); return end === undefined ? undefined : splitTop(c.slice(1, end - 1), ",").map(p => p.slice(p.indexOf(":") + 1).trim()); };
      const drafts = new Set<string>();
      for (const [key, ds] of Object.entries(pd)) {
        const fn = parts.find(p => p[0] === key)?.[1], ps = fn === undefined ? undefined : params(fn); if (!ps) return null;
        for (const [ai, pps] of ds) { const cb = ps[ai] === undefined ? undefined : params(ps[ai]); if (!cb) return null; for (const pp of pps) { if (cb[pp] === undefined) return null; drafts.add(cb[pp]); } }
      }
      if (drafts.size !== 1) return null;
      const ty = [...drafts][0], hits = parts.filter(p => !Object.hasOwn(pd, p[0]) && p[1] === ty);
      // (2026-11-30, R3-2) …and only where the module writes the state out: a store JavaScript made may hold a getter
      // (`get total() { return this.qty * this.price }`), a field that is every field it reads, under no path the module sees
      return hits.length === 1 && this.storeLit(root) ? hits[0][0] : null;
    })();
    this.statePartMemo.set(root, found); return found ?? undefined;
  }
  /** The paths of a store's state that paths `ps` of `s` — the store's result, or a part of it — read. */
  private storePaths(s: Sym, root: Sym, ps: string[][]): string[][] {
    const k = this.statePart(root); if (k === undefined) return [[]];
    if (s === root) return ps.map(p => p[0] === k ? this.storeCut(root, p.slice(1)) : []);   // another part may be computed from the state: the whole of it
    const x = s.expr!; const key = x.k === "member" ? x.p : x.k === "index" ? litKey(x.i) : undefined;
    return key === k ? ps.map(p => this.storeCut(root, p)) : [[]];
  }
  /** C-3 (2026-11-30, R3-2): what a JS store's state is first given, where the module writes it out — the list or the
   *  record written as the first argument of the call that makes the store (`createStore({ q: "", page: 1 })`), or a name
   *  bound to one. What is written in `.rx` has no getter; what JavaScript made (`makeCart()`) may. */
  private storeLit(root: Sym): Extract<Expr, { k: "rec" | "arr" }> | undefined {
    let x = root.expr ?? root.val?.e; const env = root.env ?? root.val?.env ?? root.declEnv; if (!x || !env) return undefined;
    if (x.k === "await") x = x.e;
    const a = x.k === "call" ? x.args[0] : undefined; if (!a || a.k === "spread") return undefined;
    const ls = this.litsOf(a, env, undefined, 0); return ls?.length === 1 ? ls[0].e : undefined;
  }
  /** …and a path of the state as far as it is written out there: below a field that JavaScript made (a call's answer,
   *  a name), or one a spread may have put there, the place is that field, whole. */
  private storeCut(root: Sym, path: string[]): string[] {
    let x: Expr | undefined = this.storeLit(root);
    for (let i = 0; i < path.length; i++) {
      if (!x) return path.slice(0, i);
      const k = path[i];
      if (x.k === "rec") { if (x.fields.some(f => "spread" in f)) return path.slice(0, i); const f = x.fields.findLast(f => !("spread" in f) && f.key === k) as { v: Expr } | undefined; if (!f) return path; x = f.v; }
      else if (x.k === "arr") { if (x.items.some(y => y.k === "spread") || !oKey(k)) return path.slice(0, i); x = /^\d+$/.test(k) && Number(k) < x.items.length ? x.items[Number(k)] : x.items.length ? x.items[0] : undefined; if (!x) return path; }
      else return x.k === "lit" || x.k === "tpl" ? path : path.slice(0, i);
    }
    return path;
  }
  /** C-3 (2026-11-29): the writes an apply block's run makes, each placed on the apply's own statement that makes it — its
   *  statements' writes, and what those statements run now: an action of this module they call (and what it calls), a
   *  closure they call (a local bound to one, or one called where it is written), and a function part of a JS store
   *  (MO-10i: a result whose declaration hands drafts — `setBoard(…)`, `thing.set(…)`), which writes the store. A closure
   *  made and not called here (given to a timer, a listener, a library, kept) runs later, and its writes are not the run's.
   *  *The second review's N4 (2026-11-29).* A closure is called under whatever names it: a second local (`let g = f;
   *  g()`), a field of a record or an item of a list written there (`o.f()`, `[f][0]()`), a parameter of a closure the
   *  block calls (`run(() => { … })`). A function given to one of an Array's own methods that call what they are given
   *  while they run (`forEach`, `map`, `some`, … — JavaScript's closed list, not a library's contract) runs now; the
   *  callback a store's setter is given too. `refresh x` asks `x` again. Each write has its path (N1), and a write of a
   *  primitive constant says which (`konst`): C-3b reads it. */
  /** C-3 (2026-12-01, the sixth review's a07): an input written back where a promise answers — in its reaction, or by an
   *  action the apply calls — is a flush (a queue sent and cleared): the spelling that works is the action, called from the
   *  event that changes the input and from an effect on the other inputs. The crate's `flush_hint`. */
  private flushHint(w: EffWrite, src: string, inputs: Expr[], env: Env): string {
    const others = inputs.map(show).filter(t => t !== src && !t.startsWith(`${src}.`) && !t.startsWith(`${src}[`));
    const on = others.length ? ` and from an effect on the other inputs, \`effect (${others.join(", ")}) { if ($0) { ACT() } }\`` : "";
    const m = /^ through ([A-Za-z0-9_$]+)\(…\)/.exec(w.how), act = m && env.lookup(m[1])?.kind === "action" ? m[1] : undefined;
    if (act) return `. ${act} writes ${src}: call ${act}() from the event that changes ${src} (the handler that adds to it)${on.replace("ACT", act)}, not from an effect that reads ${src}`;
    if (w.micro) return `. Where what the promise answers is written back into ${src} (a queue sent and cleared), the work is an action that awaits it and reads ${src} itself (\`action send() { let r = await …; ${src} := … }\`), called from the event that changes ${src}${on.replace("ACT", "send")}, not from an effect that reads ${src}`;
    return "";
  }
  private runWrites(inputs: Expr[], body: Stmt[], env: Env): EffWrite[] {
    const out: EffWrite[] = [];
    const followed = new Set<object>();                                                    // actions, closures and named values already read
    /** What a local holds that is not run by being bound: a closure written there (it runs where the local is named), a
     *  record or a list written out (the closures written in it run where they are reached — `o.f()`, `fs[0]()` — or
     *  where the whole of it goes anywhere). null: any other local — the functions its value holds ran where it was bound. */
    type Lit = Extract<Expr, { k: "rec" | "arr" }>;
    type Held = { f?: Extract<Expr, { k: "fn" }>; lit?: Lit; scope: Env; locals: Locals } | null;
    type Locals = Map<string, Held>;
    /** `lazy`: what is being read is handed to what runs it later — a function it is, or answers, is not run. */
    type At = { st: Stmt; how: string; cleanup: boolean; lazy?: boolean; given?: Given; micro?: string };
    const via = (how: string, call: string) => how ? `${how} → ${call}` : ` through ${call}`;
    // N5-2 (2026-12-01): the event types this apply dispatches at once, anywhere in it (its closures too: one it calls
    // runs now, its cleanup is part of the run) — each with the call that does; "" for any type
    const dispatched = new Map<string, string>();
    const scan = (x: unknown): void => {
      if (!x || typeof x !== "object") return;
      if (Array.isArray(x)) { for (const y of x) scan(y); return; }
      const o = x as { k?: string; f?: Expr };
      if (o.k === "call" && o.f?.k === "member") { const ts = syncDispatch(o.f.p); if (ts) for (const t of ts.length ? ts : [""]) if (!dispatched.has(t)) dispatched.set(t, `${show(o.f)}(…)`); }
      for (const [k, v] of Object.entries(o)) if (k !== "k") scan(v);
    };
    scan(body);
    const push = (w: Omit<EffWrite, "st" | "how">, at: At, how = at.how) => out.push({ ...w, st: at.st, how, ...(at.cleanup ? { cleanup: true as const } : {}), ...(at.given ? { given: at.given, micro: at.micro } : {}), ...(at.micro ? { micro: at.micro } : {}) });
    const stmts = (ss: Stmt[], scope: Env, locals0: Locals, top: At | undefined, apply: boolean) => {
      const locals: Locals = new Map(locals0);
      for (const st of ss) {
        const at: At = top ? { ...top, lazy: false } : { st, how: "", cleanup: false };
        const ex = (e: Expr) => val(e, scope, locals, at);
        switch (st.k) {
          case "write": case "optimistic":
            for (const p of st.target.path) if (typeof p !== "string") ex(p);
            ex(st.e);
            if (!st.target.ctx && !locals.has(st.target.name)) { const t = scope.lookup(st.target.name); if (t && !(st.target.path.length && this.heldWhole(t))) { const p = staticPath(st.target.path), k = st.k === "write" && p.whole ? konstOf(st.e) : undefined; push({ t, path: p.path, ...(k !== undefined ? { konst: k } : {}) }, at); } }
            break;
          case "refresh": if (!locals.has(st.name)) { const t = scope.lookup(st.name); if (t) push({ t, path: [], refresh: true }, at); } break;
          case "let": {
            const h: Held | undefined = st.e.k === "fn" ? { f: st.e, scope, locals } : st.e.k === "rec" || st.e.k === "arr" ? { lit: st.e, scope, locals } : st.e.k === "id" && locals.get(st.e.name) ? locals.get(st.e.name)! : undefined;
            if (h?.lit && h.lit === st.e) made(h.lit, scope, locals, at);
            if (h) locals.set(st.name, h); else { ex(st.e); locals.set(st.name, null); }
            break;
          }
          case "expr": case "throw": ex(st.e); break;
          case "return":
            if (!st.e) break;
            // what the apply answers is its cleanup: run before the next run, for the same change — a part of every run but the first
            if (apply) answered(st.e, scope, locals, at); else val(st.e, scope, locals, top?.lazy ? { ...at, lazy: true } : at);
            break;
          case "sif": ex(st.c); stmts(st.t, scope, locals, top, apply); stmts(st.f, scope, locals, top, apply); break;
          case "for": ex(st.e); stmts(st.body, scope, new Map(locals).set(st.name, null), top, apply); break;
          case "try": stmts(st.body, scope, locals, top, apply); if (st.handler) stmts(st.handler, scope, st.catchName ? new Map(locals).set(st.catchName, null) : locals, top, apply); if (st.fin) stmts(st.fin, scope, locals, top, apply); break;
          case "action": stmts(st.body, scope, locals, top, apply); break;
        }
      }
    };
    /** A record or a list written out and bound to a local: what is not a closure in it is computed now. */
    const made = (l: Lit, scope: Env, locals: Locals, at: At): void => {
      for (const x of l.k === "rec" ? l.fields.map(f => "spread" in f ? f.spread : f.v) : l.items) { if (x.k === "fn") continue; if (x.k === "rec" || x.k === "arr") made(x, scope, locals, at); else val(x, scope, locals, at); }
    };
    /** …and where the whole of it goes somewhere, every closure written in it runs. */
    const whole = (l: Lit, scope: Env, locals: Locals, at: At): void => {
      if (followed.has(l)) return; followed.add(l);
      for (const x of l.k === "rec" ? l.fields.map(f => "spread" in f ? f.spread : f.v) : l.items) { if (x.k === "fn") run(x, scope, locals, at, "a closure it keeps there"); else if (x.k === "rec" || x.k === "arr") whole(x, scope, locals, at); }
    };
    /** What a path of fields and items written with names and literal keys reaches in a local's record or list. */
    const reached = (e: Expr, locals: Locals): { x: Expr; h: NonNullable<Held> } | { h: NonNullable<Held> } | undefined => {
      if (e.k === "id") { const h = locals.get(e.name); return h?.lit ? { x: h.lit, h } : undefined; }
      if (e.k !== "member" && e.k !== "index") return undefined;
      const r = reached(e.o, locals); if (!r) return undefined;
      const k = e.k === "member" ? e.p : litKey(e.i), l = "x" in r && (r.x.k === "rec" || r.x.k === "arr") ? r.x : undefined;
      if (!l || k === undefined) return { h: r.h };
      const x = l.k === "rec" ? recField(l.fields, k) : /^\d+$/.test(k) && !l.items.slice(0, Number(k) + 1).some(y => y.k === "spread") ? l.items[Number(k)] : undefined;
      return x ? { x, h: r.h } : { h: r.h };
    };
    /** The apply's answer: a closure written there, or named, is the cleanup (the arms of a choice too); anything else is
     *  computed now — a call's result is what the callee made (`return every(ms, () => { … })`). */
    const answered = (e: Expr, scope: Env, locals: Locals, at: At): void => {
      const c: At = { st: at.st, how: via(at.how, "its cleanup"), cleanup: true, given: at.given, micro: at.micro };
      if (e.k === "fn") run(e, scope, locals, { st: at.st, how: at.how, cleanup: true, given: at.given, micro: at.micro }, "its cleanup");
      else if (e.k === "id") named(e.name, scope, locals, c, false);
      else if (e.k === "if") { val(e.c, scope, locals, at); answered(e.t, scope, locals, at); answered(e.f, scope, locals, at); }
      else if (e.k === "bin" && (e.op === "??" || e.op === "||" || e.op === "&&")) { if (e.op === "&&") val(e.l, scope, locals, at); else answered(e.l, scope, locals, at); answered(e.r, scope, locals, at); }
      else val(e, scope, locals, at);
    };
    /** A closure runs: its statements, or what it answers (a function it answers runs too — nothing says it is kept —
     *  unless the answer is what is handed on, `lazy`). */
    const run = (f: Extract<Expr, { k: "fn" }>, scope: Env, locals: Locals, at: At, call: string) => {
      if (followed.has(f)) return; followed.add(f);
      const l: Locals = new Map(locals); for (const p of f.params) l.set(p, null);
      const inner: At = { st: at.st, how: via(at.how, call), cleanup: at.cleanup, lazy: at.lazy, given: at.given, micro: at.micro };
      if (f.stmts) stmts(f.stmts, scope, l, inner, false); else val(f.body, scope, l, inner);
    };
    /** What a name runs, named anywhere that is not proven later: a local's closure, an action of the module (its body),
     *  a name of the block bound to a closure or to what holds one (its expression, read once). */
    const named = (name: string, scope: Env, locals: Locals, at: At, callee: boolean) => {
      if (locals.has(name)) { const h = locals.get(name); if (h?.f) run(h.f, h.scope, h.locals, at, `${name}()`); else if (h?.lit) whole(h.lit, h.scope, h.locals, at); return; }
      const s = scope.lookup(name); if (!s || followed.has(s)) return;
      if (s.kind === "action" && s.actionDecl && s.declEnv) { followed.add(s); stmts(s.actionDecl.body, s.declEnv, new Map(s.actionDecl.params.map(p => [p, null])), { st: at.st, how: via(at.how, `${name}(…)`), cleanup: at.cleanup, given: at.given, micro: at.micro }, false); return; }
      const v = (s.kind === "eq" || s.kind === "value") && s.foreign === undefined && !s.jsDraft ? s.val : undefined;
      if (v) { followed.add(s); val(v.e, v.env, new Map(), { st: at.st, how: via(at.how, callee ? `${name}()` : name), cleanup: at.cleanup, given: at.given, micro: at.micro }); }
    };
    /** The argument positions of a call that its declaration says run later: a parameter marked `handler`, a field of
     *  an options record that is one (MO-10g). What the language's `onSettled` and `onFlush` are given is `"settles"`
     *  (2026-11-30, the fourth review's N4-1): it runs after this run, but within the same flush — `effect (n) {
     *  onSettled(() => { n := n + 1 }) }` looped at mount, and the `onFlush` form froze the page — so it is part of the
     *  run, as the cleanup is: a write there of what the compute half reads is the loop, and a constant rests. */
    const later = (e: Extract<Expr, { k: "call" }>, scope: Env, locals: Locals): ((i: number) => true | "settles" | string[] | { now: string } | undefined) => {
      // the platform's (2026-11-30, the fourth review's N4-4): a listener (later), a promise's reaction (settles)
      if (e.f.k === "member" && e.f.p === "addEventListener") {
        // N5-2 (2026-12-01): a listener runs later where what it is added to is one of the platform's targets (the type
        // written or declared for it says so), and nothing in this apply dispatches its event at once
        const f = e.f, ty = writtenTy(f.o, scope, locals), a = e.args[0], type = a?.k === "lit" && typeof a.v === "string" ? a.v : undefined;
        const by = dispatched.get("") ?? (type !== undefined ? dispatched.get(type) : dispatched.values().next().value);
        const given = `the listener given to ${show(f)}(…)`;
        const now = by !== undefined ? `${given}, which ${by} runs at once, in the same apply`
          : ty === undefined ? `${given}: nothing says ${show(f.o)} is one of the platform's EventTargets (a DOM node, the window, a socket, …), whose events come later, and a JavaScript object's own addEventListener may call the listener at once — where it is one, a type written on it says so (\`source el: HTMLElement | null\`, a declaration's \`(): Document\`)${undeclaredRoot(f.o, scope, locals)}`
          : !platformTarget(ty) ? `${given}: ${show(f.o)} is \`${ty.trim()}\`, not one of the platform's EventTargets (whose events come later) — its own addEventListener may call the listener at once`
          : undefined;
        return i => i !== 1 ? undefined : now === undefined ? true : { now };
      }
      if (e.f.k === "member") { const p = e.f.p; return i => platformMethod(p, i); }
      if (e.f.k !== "id" || locals.has(e.f.name)) return () => undefined;
      const s = scope.lookup(e.f.name);
      if (!s) {
        const l = lang(scope, e.f.name); if (l === "onSettled" || l === "onFlush") return () => "settles";
        // a timer, a frame or idle callback, an observer (10 SV-7a): what the table says of each argument
        const b = builtin(e.f.name, undefined); return i => b?.later?.includes(i) ? true : b?.settles?.includes(i) ? "settles" : undefined;
      }
      return i => {
        const c = s.cbs?.[i]; if (!c) return undefined;
        // N6-1 (2026-12-01): a callback a declaration says runs later (`handler`, `listener(…)`) is part of the run where the
        // apply dispatches an event at once — a listener of any target may be what it was given to (the window's, the
        // document's: an event bubbles to them), and the declaration does not say which type, unless `listener(t, type)`
        // names the parameter that does
        const l0 = s.listens?.find(l => l[0] === i && l[1] === null), listen = l0 ? [l0[2], l0[3]] as const : undefined, ta = listen?.[1] !== undefined ? e.args[listen[1]] : undefined;
        const type = ta?.k === "lit" && typeof ta.v === "string" ? ta.v : undefined;
        const by = dispatched.get("") ?? (type !== undefined ? dispatched.get(type) : dispatched.values().next().value);
        const given = `the callback given to ${show(e.f)}(…), which its declaration says runs later (\`${listen ? "listener" : "handler"}\`)`;
        if (by !== undefined) return { now: `${given}: ${by} runs the listeners of its event at once, in the same apply — and it may be one of them` };
        // …and a listener the fn adds to what a parameter is given is later only where that is one of the platform's targets
        if (listen) {
          const t0 = e.args[listen[0]]; if (!t0) return undefined;
          const target = t0.k === "spread" ? t0.e : t0, ty = writtenTy(target, scope, locals);
          if (ty === undefined) return { now: `${given}, a listener ${show(e.f)} adds to ${show(target)}: nothing says ${show(target)} is one of the platform's EventTargets (a DOM node, the window, a socket, …), whose events come later, and a JavaScript object's own addEventListener may call the listener at once — where it is one, a type written on it says so (\`source el: HTMLElement | null\`, a declaration's \`(): Document\`)${undeclaredRoot(target, scope, locals)}` };
          if (!platformTarget(ty)) return { now: `${given}, a listener ${show(e.f)} adds to ${show(target)}: that is \`${ty.trim()}\`, not one of the platform's EventTargets (whose events come later) — its own addEventListener may call the listener at once` };
        }
        // …a field's listener, where what its target is given is one of the platform's (a field that is not later is part
        // of the run)
        return c[0] ? true : c[1].filter(fd => { const l = s.listens?.find(l => l[0] === i && l[1] === fd); if (!l) return true; const t0 = e.args[l[2]]; if (!t0) return false; const ty = writtenTy(t0.k === "spread" ? t0.e : t0, scope, locals); return ty !== undefined && platformTarget(ty); });
      };
    };
    /** N6-8 (2026-12-01, the sixth review's F3): where what a listener is added to comes from a JS module with no `.d.rx`
     *  (`doc().addEventListener(…)`, `doc` typed by a `.d.ts`), the command that drafts one — a `.d.ts` is TypeScript's, and
     *  the checker reads none. */
    const undeclaredRoot = (e: Expr, scope: Env, locals: Locals): string => {
      let r = e; for (;;) { if (r.k === "member" || r.k === "index") r = r.o; else if (r.k === "call") r = r.f; else break; }
      if (r.k !== "id" || locals.has(r.name)) return "";
      const from = scope.lookup(r.name)?.undeclared; if (from === undefined) return "";
      const out = from.startsWith(".") ? `${from.replace(/\.[cm]?[jt]sx?$/, "")}.d.rx` : `rx-types/${from}.d.rx`;
      return `. ${r.name} is imported from ${from}, which has no \`.d.rx\` — a \`.d.ts\` beside it is TypeScript's, which the checker does not read: \`npx rx-declare ${from} --out ${out}\` drafts one, with the type the module answers`;
    };
    /** N6-8 (2026-12-01): the type written for what `e` names in a run — `$n` is the n-th input's (the effect's own names
     *  are read where the apply is declared). */
    const writtenTy = (e: Expr, scope: Env, locals: Locals): string | undefined => {
      let r = e; const path: TStep[] = [];
      for (;;) { if (r.k === "member") { path.push({ field: r.p }); r = r.o; } else if (r.k === "index") { path.push("elem"); r = r.o; } else break; }
      if (r.k === "id") { const m = /^\$(\d+)$/.exec(r.name);
        if (m && !locals.has(r.name) && !scope.lookup(r.name)) {
          const x = inputs[Number(m[1])]; if (!x) return undefined;
          let t = this.writtenTy(x, env); for (const st of path.reverse()) { if (t === undefined) return undefined; t = tyStep(this.types.get(t.trim()) ?? t, st); }
          return t;
        } }
      return this.writtenTy(e, scope);
    };
    /** An expression's value is made: every function it mentions runs now, unless it is where a declaration says it
     *  runs later (`at.lazy`: this value itself is handed there — a function it is, is not run; what computing it calls is). */
    const val = (e: Expr, scope: Env, locals: Locals, at: At): void => {
      const now: At = at.lazy ? { ...at, lazy: false } : at;
      switch (e.k) {
        case "serverfn": case "draft": case "lit": case "stylemap": return;
        case "fn": if (!at.lazy) run(e, scope, locals, at, "a closure it makes there"); return;
        case "id": if (!at.lazy) named(e.name, scope, locals, at, false); return;
        case "arr": if (at.lazy) { for (const x of e.items) val(x.k === "spread" ? x.e : x, scope, locals, at); return; } for (const x of subExprs(e)) val(x, scope, locals, now); return;   // (R9-2: a list handed where it is called later: its callbacks are, and making the list calls none)
        case "if": val(e.c, scope, locals, now); val(e.t, scope, locals, at); val(e.f, scope, locals, at); return;
        case "bin": if (e.op === "??" || e.op === "||" || e.op === "&&") { val(e.l, scope, locals, e.op === "&&" ? now : at); val(e.r, scope, locals, at); } else { val(e.l, scope, locals, now); val(e.r, scope, locals, now); } return;
        case "member": case "index": {
          const r = reached(e, locals);
          if (r) { if (e.k === "index") val(e.i, scope, locals, now);
            if (!("x" in r)) { if (r.h.lit) whole(r.h.lit, r.h.scope, r.h.locals, now); }           // a key that is not written out: any of them
            else if (r.x.k === "fn") { if (!at.lazy) run(r.x, r.h.scope, r.h.locals, at, `${show(e)}()`); }
            else if (r.x.k === "rec" || r.x.k === "arr") { if (!at.lazy) whole(r.x, r.h.scope, r.h.locals, at); }
            return; }
          if (at.lazy && staticRoot(e) !== undefined) { for (let x: Expr = e; x.k === "member" || x.k === "index"; x = x.o) if (x.k === "index") val(x.i, scope, locals, now); return; }   // a path read and handed on: nothing is called
          for (const x of subExprs(e)) val(x, scope, locals, now); return;
        }
        case "call": {
          if (at.lazy && e.f.k === "member" && e.f.p === "bind") { val(e.f.o, scope, locals, at); for (const a of e.args) val(a.k === "spread" ? a.e : a, scope, locals, now); return; }   // `f.bind(…)` handed on is `f` handed on
          // MO-10i: a store's setter writes the store, at the paths its callback writes of the draft
          const setter = (r: Sym, drafts: [number, number[]][], call: string) => {
            for (const w of this.draftWrites(e, drafts, r, a => a.k === "fn" ? { e: a } : a.k !== "id" ? null : locals.has(a.name) ? (locals.get(a.name)?.f ? { e: locals.get(a.name)!.f! } : null) : (v => v?.e.k === "fn" ? { e: v.e } : null)(scope.lookup(a.name)?.val), n => !locals.has(n) && this.mayChange(scope.lookup(n)))) push({ t: r, ...w }, now, via(at.how, call));
          };
          const s = e.f.k === "id" && !locals.has(e.f.name) ? scope.lookup(e.f.name) : undefined;
          if (s?.drafts?.length) { const r = this.storeRoot(s); if (r) setter(r, s.drafts, `${s.name}(…)`); }
          else if (e.f.k === "member" && e.f.o.k === "id" && !locals.has(e.f.o.name)) {
            const o = scope.lookup(e.f.o.name), r = this.storeRoot(o);
            if (r && Object.prototype.hasOwnProperty.call(r.partDrafts!, e.f.p)) setter(r, r.partDrafts![e.f.p], `${e.f.o.name}.${e.f.p}(…)`);
          }
          // what is called runs: a closure written there, a name, and whatever the callee's expression mentions; what it
          // answers is run too, unless this call's value is what is handed on
          if (e.f.k === "fn") run(e.f, scope, locals, at, "the closure it calls");
          else if (e.f.k === "id") { const h = locals.get(e.f.name); if (h?.f) run(h.f, h.scope, h.locals, at, `${e.f.name}()`); else named(e.f.name, scope, locals, now, true); }
          else val(e.f, scope, locals, now);
          const when = later(e, scope, locals);
          e.args.forEach((a, i) => {
            const w = when(i), x = a.k === "spread" ? a.e : a;
            if (w === true) { val(x, scope, locals, { ...now, lazy: true }); return; }
            if (w && typeof w === "object" && !Array.isArray(w)) { val(x, scope, locals, { st: at.st, how: via(at.how, w.now), cleanup: at.cleanup, given: at.given, micro: at.micro }); return; }
            // (a microtask of the platform's — a promise's reaction, queueMicrotask, a MutationObserver — not Solid's onSettled)
            if (w === "settles") { const l = e.f.k === "id" && !locals.has(e.f.name) && !scope.lookup(e.f.name) ? lang(scope, e.f.name) : undefined; val(x, scope, locals, { st: at.st, how: via(at.how, `what ${e.make ? "new " : ""}${show(e.f)}(…) is given`), cleanup: true, given: at.given, micro: at.micro ?? (l === "onSettled" || l === "onFlush" ? undefined : show(e.f)) }); return; }
            // (N8-2, 2026-12-03: a field the declaration does not mark is named, with the word that would say it is later, as
            // one of a record whose declaration marks none is — N7-1's)
            if (w && w !== "settles" && x.k === "rec") { const im = e.f.k === "id" && !locals.has(e.f.name) ? (s => s && (s.kind === "import" || (s.kind === "fn" && s.foreign !== undefined)) && !s.standin ? s : undefined)(scope.lookup(e.f.name)) : undefined; for (const f of x.fields) { if ("spread" in f) val(f.spread, scope, locals, now); else if (fieldMarked(w, f.key)) val(f.v, scope, locals, { ...now, lazy: true }); else { const v0 = f.v.k === "spread" ? f.v.e : f.v, named = !!im && (v0.k === "fn" || v0.k === "id"); val(f.v, scope, locals, { st: at.st, how: named ? via(at.how, `what ${e.make ? "new " : ""}${show(e.f)}(…) is given at \`${f.key}\``) : at.how, cleanup: at.cleanup, given: at.given ?? (named ? { name: (e.f as { name: string }).name, s: im!, i, field: f.key } : undefined), micro: at.micro }); } } return; }
            // a function given to a JS fn no declaration says calls it later counts as called (default-deny): the import is
            // what the message names as the way through (N4-4)
            // (R9-2, 2026-12-04: a declared primitive's too — one whose row instantiates — as the record's case above reads it)
            const imp = e.f.k === "id" && !locals.has(e.f.name) ? (s => s && (s.kind === "import" || (s.kind === "fn" && s.foreign !== undefined)) && !s.standin ? s : undefined)(scope.lookup(e.f.name)) : undefined, fname = (e.f as { name: string }).name;
            // N7-1 (2026-12-02): a callback in a field of an options record written at the call carries the field's word as a
            // parameter does, and none counts it in the run: the field is named, and the word that would say it is later is
            // offered for that field
            if (imp && x.k === "rec") { for (const f of x.fields) { if ("spread" in f) { val(f.spread, scope, locals, now); continue; } const named = f.v.k === "fn" || f.v.k === "id"; val(f.v, scope, locals, { st: at.st, how: named ? via(at.how, `what ${e.make ? "new " : ""}${show(e.f)}(…) is given at \`${f.key}\``) : at.how, cleanup: at.cleanup, given: at.given ?? (named ? { name: fname, s: imp, i, field: f.key } : undefined), micro: at.micro }); } return; }
            // (R9-2, 2026-12-04: a list of callbacks is the parameter's — its word is the parameter's own, `fns: handler`)
            const fnLike = x.k === "fn" || x.k === "id" || (x.k === "arr" && x.items.some(y => y.k === "fn" || y.k === "id"));
            const g = at.given ?? (imp && fnLike ? { name: fname, s: imp, i } : undefined);
            val(x, scope, locals, { st: at.st, how: fnLike ? via(at.how, `what ${e.make ? "new " : ""}${show(e.f)}(…) is given`) : at.how, cleanup: at.cleanup, given: g, micro: at.micro });
          });
          return;
        }
        default: for (const x of subExprs(e)) val(x, scope, locals, now);
      }
    };
    stmts(body, env, new Map(), undefined, true);
    return out;
  }
  /** MO-10i, C-3: a JS fn that may change what it is given — io, or declared with a `draft` parameter; a fn or a closure
   *  of the module. A `pure` import has no draft parameter, and the language's own functions change nothing. */
  private mayChange(s: Sym | undefined): boolean { return !!s && (s.kind === "import" ? !!s.io || !!s.draftArgs?.length : true); }
  /** C-3 (2026-11-29, N1): what a call of a store's setter writes of the store's state — the paths its callback writes of
   *  the draft it is handed (`draftWritesOf`). The whole of it where the declaration does not say which part the draft
   *  is (`statePart`), or the callback is not one the checker can read. */
  private draftWrites(call: Extract<Expr, { k: "call" }>, drafts: [number, number[]][], root: Sym, resolve: (a: Expr) => { e: Expr } | null, mayChange: (n: string) => boolean): { path: string[]; konst?: string }[] {
    if (this.statePart(root) === undefined) return [{ path: [] }];
    const out: { path: string[]; konst?: string }[] = [];
    for (const [ai, pps] of drafts) {
      const a = call.args[ai]; if (!a) continue;
      const f = resolve(a)?.e; if (!f || f.k !== "fn") return [{ path: [] }];
      for (const pp of pps) { const d = f.params[pp]; if (d === undefined) continue; const ws = draftWritesOf(f, d, mayChange); if (!ws) return [{ path: [] }]; out.push(...ws); }
    }
    return out.map(w => { const p = this.storeCut(root, w.path); return p.length === w.path.length ? w : { path: p }; });
  }
  /** C-3 (2026-11-30, the third review's R3-2): the places of the state that may hold one object. The path rule (N1)
   *  compares what is read and what is written by their paths, and two paths can name one place: `st.cur := st.rows[0]`
   *  puts a row under `st.cur` too, and `effect (st.cur.n) { st.rows[0].n := $0 + 1 }` then loops, on every runner. So
   *  every value the module gives a source — what it is first made from, each write, what an updater answers — and
   *  every write of a store's draft is read for what it holds of the state (`origins`): a place that is given what
   *  another place holds (or may: default-deny) is linked to it, unless it is that very place (a copy written back —
   *  `rows := rows.filter(…)`, `form := { ...form, q }`, `rows[i] := { ...rows[i], done }` — keeps each thing where it
   *  was); and two places given one thing that is not the state's (a prop, a list written out and named) are linked to
   *  each other. A primitive is no object (its type, or what is written there, says so). */
  private linksMemo: Link[] | undefined;
  private aliasLinks(): Link[] {
    if (this.linksMemo) return this.linksMemo;
    const links: Link[] = []; this.linksMemo = links;
    const held: { root: object; path: string[]; at: Place; line: number }[] = [];
    const wild = (p: string[]) => p.map(k => oKey(k) || k === O_ALL ? k : O_SOME);
    const keys = (path: (string | Expr)[]) => path.map(p => typeof p === "string" ? p : litKey(p) ?? (p.k === "id" ? `${O_SOME}:${p.name}` : O_SOME));
    const note = (t: Sym, P: string[], os: Origin[], line: number) => {
      for (const o of os) {
        if (this.shapeOf(o) === "prim") continue;
        let path = o.path, any = !!o.any;
        if (o.tuple) { const k = this.statePart(o.root); if (k !== undefined && path[0] === k) path = path.slice(1); else { path = []; any = true; } }
        const full = [...P, ...o.at], at: Place = { t, path: wild(full) };
        if (!o.own && (o.js || o.root.kind === "source")) {
          const same = o.root === t && !any && path.length === full.length && full.every((k, i) => k === path[i] && k !== O_SOME);
          if (!same) links.push({ a: at, b: { t: o.root, path: wild(path), ...(any ? { any: true } : {}) }, line });
        } else held.push({ root: o.root, path: wild(path), at, line });
      }
    };
    for (const t of this.allSources) if (t.made) note(t, [], this.origins(t.made.e, t.made.env, undefined, 0, true), t.line);
    for (const [t, ws] of this.srcWrites) for (const w of ws) {
      const P = keys(w.path);
      if (w.e.k === "fn") note(t, P, this.returnOrigins({ fn: w.e, env: w.env }, i => i === 0 ? { os: [{ at: [], root: t, path: P }] } : null, 0), w.line);   // an updater: what it answers, given the slot
      else note(t, P, this.origins(w.e, w.env, undefined, 0, true), w.line);
    }
    for (const c of this.storeCalls) {
      if (this.statePart(c.root) === undefined) continue;                                  // compared whole
      for (const [ai, pps] of c.drafts) { const f = c.call.args[ai]; if (f?.k !== "fn") continue;
        for (const pp of pps) { const d = f.params[pp]; if (d === undefined) continue;
          const ov: Ov = new Map<string, OvEntry>([[d, { os: [{ at: [], root: c.root, path: [], js: true }] }]]);
          if (!f.stmts) { if (f.body.k !== "call") note(c.root, [], this.origins(f.body, c.env, ov, 0, true), c.line); continue; }   // a callback that answers a value replaces the state
          this.collectAdds(f.stmts, c.env, ov, new Map(), (st, o) => {
            for (const b of this.nameOrigins(st.target.name, c.env, o, 0)) if (b.js && b.root === c.root && !b.at.length && !b.any) note(c.root, [...b.path, ...keys(st.target.path)], this.origins(st.e, c.env, o, 0, true), c.line);
          });
        } }
    }
    for (let i = 0; i < held.length && i < 400; i++) for (let j = i + 1; j < held.length && j < 400; j++) {
      const x = held[i], y = held[j]; if (x.root !== y.root || !meetWild(x.path, y.path)) continue;
      if (x.at.t === y.at.t && x.at.path.length === y.at.path.length && x.at.path.every((k, n) => k === y.at.path[n] && k !== O_SOME)) continue;
      links.push({ a: x.at, b: y.at, line: y.line });
    }
    return links;
  }
  /** Whether what is read at `from` may be the object written at `to`, through the places that may hold one object: the
   *  link that says so. A path below a linked place is the same path below the other. */
  private reaches(from: Place, to: Place, links: Link[]): Link | undefined {
    const seen: Place[] = [from], first: (Link | undefined)[] = [undefined];
    for (let i = 0; i < seen.length && seen.length < 64; i++) {
      const p = seen[i];
      for (const l of links) for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) {
        if (p.t !== x.t || !meetWild(p.path, x.path)) continue;
        const q: Place = p.path.length >= x.path.length && !x.any && !y.any ? { t: y.t, path: [...y.path, ...p.path.slice(x.path.length)], ...(p.any ? { any: true } : {}) } : { t: y.t, path: y.path, any: true };
        const fl = first[i] ?? l;
        if (q.t === to.t && meetWild(q.path, to.path)) return fl;
        if (!seen.some(z => z.t === q.t && !!z.any === !!q.any && z.path.length === q.path.length && z.path.every((k, j) => k === q.path[j]))) { seen.push(q); first.push(fl); }
      }
    }
    return undefined;
  }
  /** The read a write feeds: at its own path (`effFeeds`), or through two places that may hold one object (`link`). */
  private feeds(w: EffWrite, read: Map<Sym, EffRead>): { r: EffRead; hit: string[]; link?: Link } | undefined {
    const r = read.get(w.t), hit = r && effFeeds(w, r); if (r && hit !== undefined) return { r, hit };
    if (w.refresh) return undefined;
    const links = this.aliasLinks(); if (!links.length) return undefined;
    for (const [t, x] of read) { if (x.eq) continue; for (const p of x.paths) { const link = this.reaches({ t, path: p }, { t: w.t, path: w.path }, links); if (link) return { r: x, hit: p, link }; } }
    return undefined;
  }
  /** C-3b (2026-11-29): what each effect's compute half reads (sources, JS stores, equations) and what its apply's run writes
   *  that it does not read itself (C-3 has refused those; `all`: those too), in the order the effects are declared. */
  private effectGraph: { line: number; read: Map<Sym, EffRead>; writes: EffWrite[]; all: EffWrite[] }[] = [];
  /** C-3a's advice, by the write it is about: a write C-3b refuses is reported once, as C-3b's. */
  private relayAdvice: { st: Stmt; d: Diagnostic }[] = [];
  /** C-3b (2026-11-29): effects that feed each other — one's apply writes what another's compute reads, and so on back to
   *  the first — are one loop across instants, as an apply feeding its own compute is (C-3), and an error with the same
   *  code. Each cycle is said once, on the write that closes it in the effect declared last, naming every step.
   *  *A write that settles (2026-11-29, N1).* A place every effect of the module writes one primitive constant to (and
   *  nothing else, at that path or one that holds it or is inside it) changes at most once for each change something
   *  else makes: the second write is equal, and an equal write tells no reader (W-3). Such a write carries no loop and is
   *  no step of a cycle — `effect (text) { open := true }` beside `effect (open) { text := "" }` settles in two runs. Two
   *  constants written to one place by turns (`if ($0) { on := false } else { on := true }`) do not settle, and count. */
  private effectCycles() {
    const g = this.effectGraph;
    // C-3 (2026-11-30, R3-2): an apply's write that feeds its own compute half through a second name for the place
    for (const f of g) for (const w of [...f.writes]) {
      const hit = this.feeds(w, f.read); if (!hit?.link || (w.cleanup && w.konst !== undefined)) continue;
      f.writes.splice(f.writes.indexOf(w), 1);
      this.line = w.st.line ?? f.line;
      const name = w.t.kind === "source" ? w.t.name : hit.r.via, l = hit.link;
      this.errOn(w.st, "EFFECT_WRITES_OWN_SOURCE", "C-3", `the apply block writes ${name}${pathText(w.path)}${w.how}, which its compute half reads (${hit.r.via}${pathText(hit.hit)}): ${placeText(l.a)} may hold the very object ${placeText(l.b)} holds (it is given it on line ${l.line}) — one object under two paths, and a write through either is a change of both: a loop across instants — give the second place a copy (\`{ ...row }\`) or the row's key, derive it as an equation, or write it from the event that changes the inputs`);
    }
    const settles = (w: EffWrite) => w.konst !== undefined && g.every(f => f.all.every(v => v.t !== w.t || !pathsMeet(v.path, w.path) || (v.konst === w.konst && v.path.length === w.path.length)));
    const next = (i: number) => g.flatMap((f, j) => j === i ? [] : g[i].writes.filter(w => !!this.feeds(w, f.read) && !settles(w)).map(w => ({ j, w })));
    const done = new Set<number>();
    for (let i = g.length - 1; i >= 0; i--) {
      if (done.has(i)) continue;
      // the shortest way back to i, breadth first
      const prev = new Map<number, { from: number; w: EffWrite }>(); const queue = [i]; let found = false;
      while (queue.length && !found) {
        const k = queue.shift()!;
        for (const { j, w } of next(k)) { if (j === i) { prev.set(-1, { from: k, w }); found = true; break; } if (!prev.has(j) && !done.has(j)) { prev.set(j, { from: k, w }); queue.push(j); } }
      }
      if (!found) continue;
      const steps: { from: number; to: number; w: EffWrite }[] = [];
      for (let to = i, p = prev.get(-1)!; ; ) { steps.unshift({ from: p.from, to, w: p.w }); if (p.from === i) break; to = p.from; p = prev.get(p.from)!; }
      for (const s of steps) done.add(s.from);
      { const k = steps.reduce((m, s, n) => g[s.from].line < g[steps[m].from].line ? n : m, 0); steps.push(...steps.splice(0, k)); }   // said from the effect declared first
      const say = (s: typeof steps[number]) => { const fd = this.feeds(s.w, g[s.to].read)!, r = fd.r, hit = fd.hit; return s.w.refresh ? `the effect on line ${g[s.from].line} asks ${s.w.t.name} again${s.w.how}, which the effect on line ${g[s.to].line} reads (${r.via})` : `the effect on line ${g[s.from].line} writes ${s.w.t.kind === "source" ? s.w.t.name : r.via}${pathText(s.w.path)}${s.w.how}, which the effect on line ${g[s.to].line} reads (${r.via}${pathText(hit)}${fd.link ? `, which may be the very object ${placeText(fd.link.a)} and ${placeText(fd.link.b)} hold, line ${fd.link.line}` : ""})`; };
      const last = steps.find(s => s.from === i)!;
      const drop = new Set(steps.map(s => s.w.st));
      this.advice = this.advice.filter(a => !this.relayAdvice.some(r => r.d === a && drop.has(r.st)));
      this.line = last.w.st.line ?? g[i].line;
      this.errOn(last.w.st, "EFFECT_WRITES_OWN_SOURCE", "C-3b", `effects that feed each other: ${steps.map(say).join("; ")} — a loop across instants, as an apply that writes its own input is (C-3): derive one of them as an equation of the other, or write both from the event that changes the first`);
    }
  }

  /** E-10: a reactive argument for a value parameter of an instantiating fn is snapshotted. */
  /** C-3a (2026-11-22): state derived through an effect. An apply block's own write of a source declared beside the
   *  effect (in its block), with a value or a path computed from reactive values — the effect's inputs (`$n`, or an input read by its name), another source, an
   *  equation, a prop — is `EFFECT_RELAY_TEAR`, advice: it is an equation written the long way, a frame late where the effect
   *  names what it reads, and never again where it does not. What is not derived stays an apply's to write: a constant,
   *  the target's own value, what an io call answers (a measurement, a JS module's state), a reading under `peek(…)`,
   *  and every write of a closure the apply creates (a later event). The same walk gives the advice
   *  `SNAPSHOT_IN_EFFECT` (99): an apply's own statement reads a changing value its effect does not take as an input. */
  private relayWrites(d: Extract<Decl, { k: "effect" }>, env: Env, own: Set<Sym>) {
    const inputs = new Set<string>(); for (const i of d.inputs) freeNames(i, new Set(), inputs);
    const reactive = (s: Sym | undefined) => !!s && (s.kind === "source" || s.kind === "eq" || s.kind === "props") && !this.constantEq(s) && !this.madeOnce(s);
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
        this.advice.push({ code: "SNAPSHOT_IN_EFFECT", rule: "EF-1", line: this.line, ...this.place(this.at), msg: `the apply block reads ${n}, which is not one of the effect's inputs: the block runs ${d.inputs.length ? "when its inputs change" : "once, when the effect is declared (it has no inputs)"}, and sees ${n} as it was then — it is not run again when ${n} changes. Name it as an input (\`effect (${[...d.inputs.map(show), n].join(", ")}) { … }\`, read as \`$${d.inputs.length}\`) to run when it changes; where a reading taken once is meant, say so: \`peek(${n})\``, ...(this.opts.file ? { file: this.opts.file } : {}) });
      };
      /** C-3a: a write of t, derived from `names`, the apply's own or an action's it calls (`via`). */
      const relay = (st: Stmt, t: Sym, names: string[], via: string) => {
            const stale = names.find(n => !/^\$\d+$/.test(n) && !locals.has(n) && !inputs.has(n));
            const fix = `write the equation, \`${t.name} = …\` (or \`source ${t.name} = …\`, ST-5, if it is also written by hand; \`pre ${t.name}\` for a value built on its last one), or write ${t.name} from the event that changes what it is computed from; a reading taken once on purpose — a measurement of the page as it is now — says so: \`peek(…)\``;
            const n0 = this.advice.length;
            this.advise("EFFECT_RELAY_TEAR", "C-3a", stale !== undefined
              ? `the apply block writes ${t.name}${via} from ${stale}, which is not one of the effect's inputs: the block runs ${d.inputs.length ? "when its inputs change" : "once, when the effect is declared (it has no inputs)"}, so ${t.name} is computed from ${stale} as it was then and never follows it — ${fix}`
              : `the apply block writes ${t.name}${via} from what the effect fired for (${names.join(", ")}): state derived through an effect is one instant late — the frame in between shows the new value beside the old ${t.name}, and the server, which runs no apply block, never computes it — ${fix}`);
            if (this.advice.length > n0) this.relayAdvice.push({ st, d: this.advice[n0] });
      };
      for (const st of ss) {
        if (st.line !== undefined) { this.line = st.line; this.at = spanOf(st); }
        switch (st.k) {
          case "let": locals.add(st.name); if (from(st.e).length) derived.add(st.name); else { derived.delete(st.name); snapshot(st.e); } break;
          case "write": {
            const t = st.target.ctx || locals.has(st.target.name) ? undefined : env.lookup(st.target.name);
            // the state and the effect side by side: a source of an outer block has other writers (each instance of a
            // component registers with it, or reports to it), and no equation written here could stand for it
            if (t?.kind !== "source" || t.region !== env.region || own.has(t)) break;   // own: C-3 has refused it already
            if (st.target.path.length && this.heldWhole(t)) break;   // ST-1, R10-1: refused, WRITE_TO_NON_SOURCE — no write of the source
            const names = [...new Set([...st.target.path.flatMap(p => typeof p === "string" ? [] : from(p, t)), ...from(st.e, t)])];
            if (!names.length) break;
            relay(st, t, names, "");
            break;
          }
          case "expr": case "throw": {
            snapshot(st.e);
            // re-check 12's N12-6 (2026-12-02): an action of the block called from the apply, which writes a source beside
            // it from what it is given and awaits nothing, writes it for the apply (\`effect (qty) { setTotal($0 * 10) }\`)
            const c = st.e.k === "call" && st.e.f.k === "id" && !locals.has(st.e.f.name) ? env.lookup(st.e.f.name) : undefined;
            const a = c?.kind === "action" && c.actionDecl && c.declEnv === env ? c.actionDecl : undefined;
            if (!a || st.e.k !== "call" || JSON.stringify(a.body).includes('"k":"await"')) break;
            const args = st.e.args;
            for (const w of a.body) {
              if (w.k !== "write" || w.target.ctx || w.target.path.length || a.params.includes(w.target.name)) continue;
              const t = env.lookup(w.target.name); if (t?.kind !== "source" || t.region !== env.region || own.has(t)) continue;
              const ns = new Set<string>(); freeNames(w.e, new Set(), ns);
              if (![...ns].every(n => a.params.includes(n)) || !ns.size) continue;
              const names = [...new Set([...ns].flatMap(n => { const x = args[a.params.indexOf(n)]; return x ? from(x, t) : []; }))];
              if (names.length) relay(st, t, names, ` (through ${st.e.f.name}(…), an action that writes it from what it is given)`);
            }
            break;
          }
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
  /** MO-15f: whether an equation of the top level is made once — E-10's constant, where an io import changes nothing either
   *  (it is no reactive value): the crate's `once_eq_ok` */
  private ioFixed = false;
  private onceOk(s: Sym): boolean { const memo = this.constEqs; this.constEqs = new Map(); this.ioFixed = true; try { return this.constantEq(s); } finally { this.ioFixed = false; this.constEqs = memo; } }
  /** MO-10i: closures passed where a JS fn's declaration makes their parameters drafts, with those positions. */
  private draftFns = new Map<Expr, number[]>();
  /** RG-6 (re-check 10's R9-5/R10-6, 2026-12-05): an equation bound to what a declared primitive made, where the component
   *  is made, whose result is one whole value (`q$ = new Subject()`, `chart = makeChart(…)`): it is called once, and the
   *  name holds that one object for the component's life — no changing value, to snapshot or to name as an input. */
  private madeOnce(s: Sym): boolean { const f = s.foreign; return s.kind === "eq" && !s.viaField && !s.held?.length && f !== undefined && f !== "ref" && f !== "comp" && (typeof f === "string" || !("items" in f ? f.items : f.fields.map(x => x[1])).includes("ref")); }   // (no reader in it, and no field that waits or fails: such a part, `a.data`, is read where it is read, MO-10b, MO-10l)
  private constantEq(s: Sym): boolean {
    if (s.kind !== "eq" || !s.eqExpr) return false;
    const memo = this.constEqs.get(s); if (memo !== undefined) return memo === true;   // null: being decided (a cycle is not constant)
    this.constEqs.set(s, null);
    const { e, env } = s.eqExpr;
    let ok = !/"k":"(await|latest|use|pre)"/.test(astJson(e));
    // RFC 14: a field read of an instance tracks (MO-10b), so an equation that reads one, or is bound to one, changes
    if (ok && s.viaField) ok = false;
    if (ok) { const rooted = new Set<string>(); rootedReads(e, rooted); ok = ![...rooted].some(n => !!env.lookup(n)?.foreign); }
    if (ok) {
      const reads = new Set<string>(); readsOutsidePeek(e, reads);
      const ts: Sym[] = []; for (const n of reads) { const t = env.lookup(n); if (t) ts.push(t); }
      for (const [, t] of this.calledReads(e, env)) ts.push(t);                            // a closure the equation calls reads what its body reads
      ok = ts.every(t => (t.kind === "import" && (!t.io || !!t.reads || this.ioFixed)) || t.kind === "comp" || t.kind === "errclass" || this.constantEq(t));   // an .rx fn may read a source: not constant (MO-15f: a `reads` import is read once where the equation never changes)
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
  /** E-10, E-5a (2026-11-22, a closure given to a closure): a closure the checker can see, called with arguments, may
   *  call what they hold: `pick = (o) => o.total(); pick(fmt)` calls the closure in `fmt.total`, `apply = (g) => g();
   *  apply(total)` calls `total`. For each parameter the closure's body calls through (`paramUses`): the closure in that
   *  slot of the argument where what is written says which (`staticPart`), else any closure the argument holds, by
   *  mention; and any closure the argument holds when the parameter is handed on or kept. What such a call is given
   *  (`g(fmt)`, in the callee's scope) may be called in turn by the closure it reaches. */
  private argClosures(call: Expr, env: Env): { f: Extract<Expr, { k: "fn" }>; env: Env }[] {
    if (call.k !== "call") return [];
    const out: { f: Extract<Expr, { k: "fn" }>; env: Env }[] = [];
    const spread = call.args.some(a => a.k === "spread");
    for (const c of this.calledClosures(call, env)) {
      c.f.params.forEach((p, i) => {
        const u: ParamUses = { any: false, callees: [], passed: [] };
        if (c.f.stmts) for (const st of c.f.stmts) paramUses(st, p, false, false, u); else paramUses(c.f.body, p, true, false, u);   // an expression body is what the closure answers
        if (!u.any && !u.callees.length) return;
        // the argument the parameter is: its position's, or any of them behind a spread
        for (const a of spread ? call.args : call.args.slice(i, i + 1)) {
          let whole = u.any || spread;
          if (!whole) for (const path of u.callees) {
            let x = this.staticPart(a, env, 0); let read = true;
            for (const k of path) {
              let v: Expr | undefined;
              if (x.e.k === "rec") v = recField(x.e.fields, k);
              else if (x.e.k === "arr" && /^\d+$/.test(k)) { const n = Number(k); if (!x.e.items.slice(0, n + 1).some(y => y.k === "spread")) v = x.e.items[n]; }
              if (!v) { read = false; break; }
              x = this.staticPart(v, x.env, 0);
            }
            if (!read) { whole = true; break; }
            if (x.e.k === "fn") { const f = x.e; if (!out.some(o => o.f === f)) out.push({ f, env: x.env }); }
            else this.heldClosures(x.e, x.env, new Set(), out);
          }
          if (whole) this.heldClosures(a, env, new Set(), out);
        }
        // what the body gives the closure it calls, the closure may call
        for (const x of u.passed) this.heldClosures(x, c.env, new Set(), out);
      });
    }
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
        for (const c of [...this.calledClosures(x, env), ...this.argClosures(x, env)]) if (!seen.has(c.f)) {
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
   *  (MO-10k, by mention) — as written. An instance never changes, so naming it and passing it whole
   *  read nothing that does; a field of it tracks (MO-10b), and what
   *  a method of it answers the declaration does not say. So a field read, an index or a method call on anything that
   *  may be the instance — an alias's record, an array holding it, what a call given it returns, a parameter of a closure
   *  handed it — is a read of what may change, and so is handing it to a function of `.rx` that the checker cannot see
   *  into. A JS fn takes it whole (the exemption). A closure reads when it is called: one written among a call's
   *  arguments, or called by the name it is bound to, is read here. `peeks`: look inside `peek`. */
  /** MO-11s: a root of a library's own — nothing above reaches what is checked under it */
  private rootOf(): Region { return this.region(null, "root"); }
  private instanceRead(e: Expr, env: Env, peeks: boolean): string | undefined { return this.instRead(e, env, peeks, new Set(), new Set()); }
  private mayBeInstance(e: Expr, env: Env, tp: Set<string>): boolean {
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
        const mc = methodCallee(e.f);
        const recv = e.f.k === "member" || e.f.k === "index" ? e.f.o : undefined;
        { const r = this.instRead(e.f, env, peeks, tp, seen); if (r !== undefined) return mc ? `${r}(…)` : r; }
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
          // and what it calls through a parameter, of what it is given (a closure given to a closure): called with
          // what the callee has — its other arguments among them
          for (const c of this.argClosures(e, env)) if (!seen.has(c.f)) {
            seen.add(c.f);
            const tp2 = new Set<string>(recvGiven || given.some(g => g) ? c.f.params : []);
            const r = kids(c.f, c.env, tp2); if (r !== undefined) return r;
          }
          if (!called.length && !builtin) {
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
  private snapshotArgs(call: Extract<Expr, { k: "call" }>, f: Sym, env: Env) {
    f.params!.forEach((p, i) => {
      const a = call.args[i]; if (!a || p.ref) return;
      const reads = new Set<string>(); readsOutsidePeek(a, reads);
      const rooted = new Set<string>(); rootedReads(a, rooted);   // RFC 14: the instance passed whole is exempt; a field read through it is not
      // a method called on it is a call whose answer may change: what a method gives back may track (E-10)
      const methods: [string, string][] = []; methodCalls(a, methods);
      const instance = (s: Sym) => s.foreign === "value" || s.foreign === "comp" || (typeof s.foreign === "object" && "fields" in s.foreign);
      const undeclared = (s: Sym, n: string) => methods.find(([r]) => r === n)?.[1];
      const exempt = (s: Sym, n: string) => instance(s) && !s.viaField && !rooted.has(n);
      let hit = [...reads].find(n => { const s = env.lookup(n); return s && reactiveKinds.has(s.kind) && !(exempt(s, n) && undeclared(s, n) === undefined) && !this.constantEq(s); });   // E-10: an instance a primitive made (its value result) is made once and never changes; so does an equation that reads nothing that changes
      if (hit) { const s = env.lookup(hit)!; const m = exempt(s, hit) ? undeclared(s, hit) : undefined; if (m !== undefined) hit = `${hit}.${m}(…), a method of the instance ${hit}: what a method answers may change (where it is made once, say so: \`peek ${hit}.${m}(…)\`)`; }
      // E-10: a field read through a `for` row (`counter(r.x)`): the row is a constant (RG-2b), but its fields are written
      // by path or reconciled by key while it lives (ST-4a). The row passed whole reads no field; `peek r.x` is meant
      if (!hit) { const row = [...rooted].find(n => !!env.lookup(n)?.rowOf); if (row) hit = `a field of the row ${row}`; }
      // E-10 (ruled 2026-11-22): a closure the argument calls reads what its body reads
      if (!hit) for (const [n, s] of this.calledReads(a, env)) if (reactiveKinds.has(s.kind) && !this.constantEq(s)) { hit = `${n}, in a closure it calls`; break; }
      // and a read through anything that may be an instance is a read of what may change
      if (!hit) { const r = this.instanceRead(a, env, false); if (r !== undefined) hit = `${r}, through a value that may be the instance a primitive made: a field of it tracks, and what a method answers may change (read it where it is used, or say it is read once: \`peek\`)`; }
      if (hit) this.errOn(a, "SNAPSHOT_ARGUMENT", "E-10", `${f.name}(…): the argument for value parameter ${p.name} reads ${hit} and would be snapshotted — declare the parameter \`ref\`, or pass peek(…)${getterHint(a, hit, f.name)}`);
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
    for (const c of [...this.calledClosures(e, env), ...this.argClosures(e, env)]) if (!this.chFns.has(c.f)) { this.chFns.add(c.f); for (const k of subExprs(c.f)) this.chWalk(k, c.env, mode, acc, inPeek); this.chFns.delete(c.f); }
    switch (e.k) {
      case "peek": if (mode !== "out") this.chWalk(e.e, env, mode, acc, true); return acc;
      case "fn": case "serverfn": return acc;                                              // a closure reads when it is called
      case "id": if (counting) this.addCh(acc, this.symCh(env.lookup(e.name))); return acc;
      case "pre": if (counting) this.addCh(acc, this.symCh(env.lookup(e.name))); if (e.init) this.chWalk(e.init, env, mode, acc, inPeek); return acc;
      case "use": { const c = env.lookup(e.name); if (counting && c?.kind === "context") { if (/\.d\.rx#/.test(c.ctx!.key)) acc.yes = true; else acc.deps.add(`ctx|${c.ctx!.key}`); } return acc; }   // a JS context's provider is JS
      case "call":                                                                         // a method called on a name reads no field of it (E-10's exemption): the name, and the arguments
        { const mc = methodCallee(e.f); if (mc && mc.o.k === "id" && env.lookup(mc.o.name)?.kind !== "props") { const on = mc.o.name; if (counting) { const r = env.lookup(on); if (r?.kind === "eq" && r.foreign !== undefined) acc.yes = true;   /* E-10 (bounded): a method of a primitive's instance may answer something that changes */ this.addCh(acc, this.symCh(r)); } for (const a of e.args) this.chWalk(a, env, mode, acc, inPeek); return acc; } }
        break;
      case "member": case "index": {
        const o = e.k === "member" && e.o.k === "id" ? env.lookup(e.o.name) : undefined;
        if (o?.viewOf) { if (counting) acc.yes = true; return acc; }   // RG-4c: what the component shows its view with, it can change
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
      case "props": return s.viewOf ? ch(true) : ch(false, `prop|${s.region.key ?? ""}|*`);
      case "import": return ch(!!s.reader || !!s.standin);                                  // MO-6g: what a stand-in answers is not known: it may change
      case "source": return this.changed.has(s) ? ch(true) : s.question && s.expr && s.env ? this.chOf(s.expr, s.env, "out") : ch(false);
      case "eq": {
        if (s.param || s.reader || this.changed.has(s)) return ch(true);                  // a ref parameter: the caller's, reactive
        if (s.foreign) return ch(!!s.viaField || s.foreign === "ref" || !!s.held?.length || (typeof s.foreign === "object" && ("items" in s.foreign ? s.foreign.items : s.foreign.fields.map(f => f[1])).includes("ref")));   // MO-10b: a value result is made once; a reader, or a field that holds, changes
        return s.eqExpr ? this.chOf(s.eqExpr.e, s.eqExpr.env, "out") : ch(true);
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
      // N7-3 (2026-12-02, the seventh review's b09): a peek among the arguments of a drafted io call bound here, which
      // IO_IN_REACTIVE names: the row's word decides what it is (`instantiates`: read once where it is made, which `peek` says)
      if (k.e.k === "call" && k.e.f.k === "id" && this.boundCalls.has(k.e)) { const f = k.env.lookup(k.e.f.name); if (f?.io && f.generated !== undefined) continue; }
      for (const p of peeksIn(k.e)) {
        const pc = this.chOf(p.e, k.env, "all");
        if (!pc.yes && !pc.deps.size) continue;
        this.line = k.line; this.at = spanOf(p);
        // E-9b: a call of a fn that only names values is a part of the equation, so what it is given is kept with it
        const lifted = k.e.k === "call" && k.e.f.k === "id" && k.env.lookup(k.e.f.name)?.fnDecl?.named ? ` (an argument of ${k.e.f.name}(…), a lifted call: a fn that only names values is a part of the equation that calls it, E-9b)` : "";
        if (!this.opts.whole) this.err("SNAPSHOT_KEPT", "E-5a", keptMsg(p, whyOf(p, pc)) + lifted);
        else if (pc.yes && !o.deps.size) this.err("SNAPSHOT_KEPT", "E-5a", keptMsg(p, whyOf(p, pc)) + lifted);
        else this.deferred.push({ line: k.line, at: this.place(spanOf(p)), peek: p, p: pc, o });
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
    const line = this.line, lat = this.at;
    this.later.push(() => {
      const f = env.vars.get(name)?.failsT?.(); if (!f) return;
      const allowed = fw ? fw.slice(6, -1).split("|").map(x => x.trim()).filter(Boolean) : null;
      const all = !allowed || allowed.includes("Error");
      if (fw === undefined) { if (!f.cls.size) return; }
      for (const c of f.cls) if (fw === undefined || (!all && !allowed!.includes(c))) { this.line = line; this.at = lat; this.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", `${name} is declared \`${m[0].trim()}\` but its value also fails with ${c}`); }
    });
  }
  /** R-f-1: a name in a catch, a boundary or an import's `fails` must be an error class (declared, or a JS class imported). */
  private errClass(n: string, env: Env, within: object) {   // within: the node that names it (an import's `fails`, a catch, an `errored` region): its anchor is the name there
    if (n === "Error" || n === "Panic") return;                                           // the top class; R-f-10's panics-only
    const s = env.lookup(n);
    if (!s || (s.kind !== "errclass" && s.kind !== "import")) this.errOn(this.nameIn(spanOf(within), n), "NOT_AN_ERROR_CLASS", "R-f-1", `${n} is not an error class (declare it: \`error ${n}(…)\`)`);
  }

  // ---- expressions ----
  private resolve(name: string, env: Env, ctx: Ctx): Sym | undefined {
    const s = env.lookup(name);
    if (s?.noProps) this.err("UNBOUND", "RG-4b", `${name} is not declared here: component ${s.noProps} declares no props — declare what it takes, \`component ${s.noProps}(props: { … })\`, and pass it where it is applied`);
    if (s) { this.sided(s, ctx); return s; }
    const l = lang(env, name);
    if (l === "fn") return undefined;
    if (ctx.scope === "imperative" && (l === "log" || /^\$\d+$/.test(name))) return undefined;   // the apply block's parameters; `log` is io and only in imperative scope
    const std = stdPlatform(name); if (std) { this.err("UNBOUND", "SV-7f", std); return undefined; }
    this.err("UNBOUND", "SCOPE", HARNESS.has(name) ? `${name} is not declared here${HARNESS.get(name)}` : name === "as" ? "as is not declared here: `as` is not .rx: a value has the type it was made with — give the type where the value is declared (`source s: T := …`, a parameter, a fn's result), or narrow it with a fn, `fn asT(v: string): T => …` (07 §2)" : JS_ERRORS.has(name) ? `${name} is not declared here: a failure in .rx is an error class the program declares (R-f-1) — declare one at the module's top, \`error Failed(message: string) => message\`, and throw it, \`throw Failed("…")\` (its \`message\` is what it says); a \`catch\` or an \`errored\` region that names \`Error\` takes every failure` : JS_GLOBALS.has(name) ? `${name} is not declared here: JavaScript's globals are not in scope — export what you use of it from a \`.js\` module, and import that` : `${name} is not declared here (a component sees its declaration site, not its caller — RG-7a)`);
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
    const u = /"k":"use","name":"([^"]+)"/.exec(astJson([d.decls, d.tail])); if (u) return `use ${u[1]}`;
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
        const sy = env.lookup(e.name);
        if (sy?.kind === "props") return this.propsTy.get(sy.region);                          // a component's props are what its props type says (2026-11-22)
        if (sy?.kind === "import" && sy.constTy !== undefined) return sy.constTy;                // MO-8t: a declared value's type says what its function fields answer, as a declared result's does
        if (!sy || (sy.kind !== "eq" && sy.kind !== "value")) return undefined;
        if (sy.retTy !== undefined) return sy.retTy;
        if (sy.rowOf) return step(this.declTy(sy.rowOf.e, sy.rowOf.env, depth + 1), "elem");
        const v = sy.val; if (!v) return undefined;
        return v.e.k === "id" || v.e.k === "member" || v.e.k === "index" || v.e.k === "call" || v.e.k === "use" ? this.declTy(v.e, v.env, depth + 1) : undefined;
      }
      case "use": return env.lookup(e.name)?.ctx?.ty;                                          // what a context provides is what its declaration types it (2026-11-22)
      case "member": return step(this.declTy(e.o, env, depth + 1), { field: e.p });
      case "index": { const t = this.declTy(e.o, env, depth + 1); const k = litKey(e.i); const item = t !== undefined && e.i.k === "lit" && typeof e.i.v === "number" ? tyItem(t, e.i.v) : undefined; return item ?? ((e.i.k === "lit" && typeof e.i.v === "number") || k === undefined ? step(t, "elem") : step(t, { field: k })); }
      case "call": return e.f.k === "member" || e.f.k === "index" ? step(this.declTy(e.f, env, depth + 1), "call") : e.f.k === "id" ? env.lookup(e.f.name)?.retIo : undefined;   // MO-10b: what a declared fn answers, where its row marks a part `io`
      default: return undefined;
    }
  }
  /** MO-10k: a value its declaration says is a primitive (a declared scalar field, what a declared method answers) holds
   *  no part of the value it was read from. */
  private declPrim(e: Expr, env: Env): boolean { const t = this.declTy(e, env); return t !== undefined && tyScalar(t); }
  /** MO-10k: whether `e`'s value may be, or hold, a value of kind `k`: the first name it mentions that may, and the binding
   *  that value was made at. */
  private gives(e: Expr, env: Env, k: Taint): { n: string; root: Sym } | undefined {
    for (const n of this.flowNames(e, env)) {
      const s = env.lookup(n); if (!s) continue;
      const root = this.tainted(s, k); if (root) return { n, root };
    }
    return undefined;
  }
  private propsTy = new Map<Region, string>();            // a component's props type, as written (its row words taken out)
  private taintMemo: Record<Taint, Map<Sym, Sym | null>> = { instance: new Map() };
  private taintBusy: Record<Taint, Set<Sym>> = { instance: new Set() };
  private taintCut = 0;
  /** MO-10k: a name may be, or hold, a value of kind `k` when it is bound to one (`taintRoot`), or to an expression that
   *  mentions a name that may (`flows`): an equation's or a local's value, the list a row or a loop variable goes through,
   *  the arguments a parameter may be given, what an `.rx` fn or an action of this module returns. A name whose value comes
   *  from where the checker cannot look — a prop, a parameter of a function passed as a value, a source, an import — is not
   *  one. A least fixpoint: a name being decided adds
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
    return s.kind === "eq" && !s.viaField && (s.foreign === "value" || (typeof s.foreign === "object" && "fields" in s.foreign));
  }
  private taintedOf(s: Sym, k: Taint): Sym | undefined {
    if (this.taintRoot(s, k)) return s;
    const from: { e: Expr; env: Env }[] = [];
    if (s.val) from.push(s.val);
    if (s.rowOf) from.push(s.rowOf);
    if (s.srcs) from.push(...s.srcs);
    for (const x of from) { const g = this.gives(x.e, x.env, k); if (g) return g.root; }
    if (s.retFlows) for (const n of s.retFlows.names) { const t = s.retFlows.env.lookup(n); if (!t) continue; const r = this.tainted(t, k); if (r) return r; }
    return undefined;
  }
  /** What every call does for the values the checker confines (MO-10i, MO-10k), whether it is written in an
   *  expression or is the instantiation an equation binds. */
  private callMarks(f: Expr, args: Expr[], env: Env) {
    this.calleeIds.add(f);
    // MO-10i: the callbacks this call hands a library's draft — by the callee's own name, or a part read off a result
    // (`st[1](…)`). Each is a closure written here, so its parameter is known to be the draft
    // MO-10i, N7-3 (2026-12-02): a callback written in a field of an options record a JS fn gives its library's draft
    // (`createWSStore(ws, { patch: (draft, msg) => { … } })`): its parameter is the draft, as a callback parameter's is
    if (f.k === "id") { const t = env.lookup(f.name); if (t && (t.kind === "import" || t.foreign !== undefined)) args.forEach((a, i) => { if (a.k === "rec") for (const fl of a.fields) if (!("spread" in fl) && fl.v.k === "fn") this.fieldClosures.set(fl.v, { name: (f as { name: string }).name, s: t, i, key: fl.key }); }); }
    for (const [i, k, ps] of f.k === "id" ? env.lookup(f.name)?.fieldDrafts ?? [] : []) { const a = args[i]; if (a?.k !== "rec") continue;
      for (const fl of a.fields) if (!("spread" in fl) && fl.key === k) { if (fl.v.k === "fn") this.draftFns.set(fl.v, ps); else this.err("DRAFT_ESCAPES", "MO-10i", `${show(f)}(…) hands the callback at \`${k}\` a library's draft: write the callback there, as a closure (\`${k}: (d) => { … }\`) — a function made elsewhere would be given the draft where the checker cannot see what it does with it`); } }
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
    // W-1a (2026-11-29, N5): a closure given to one of an Array's own methods that call it with the rows (`forEach`, `map`,
    // `find`, … — `reduce`'s second parameter, both of a comparator's) is handed the row itself, as a loop's turn is
    if (f.k === "member" && DRAFT_CALLBACKS.has(f.p) && !this.draftChain(f.o, env)) for (const a of args) if (a.k === "fn") this.rowFns.set(a, { ks: f.p === "reduce" || f.p === "reduceRight" ? [1] : f.p === "sort" || f.p === "toSorted" ? [0, 1] : [0], e: f.o, env });
    // W-1a (2026-11-30): …`reduce`'s first parameter is what the call starts from and what the closure answers; the function
    // `Array.from` and `Object.groupBy` are given is handed each row; and a closure written among the arguments of any
    // other call the module's own code answers may be handed whatever the call holds (`givenRx`)
    if (f.k === "member" && (f.p === "reduce" || f.p === "reduceRight") && args[0]?.k === "fn" && !this.draftChain(f.o, env)) this.accFns.set(args[0], { ...(args[1] ? { init: args[1] } : {}), recv: f.o, env });
    if (f.k === "member" && f.o.k === "id" && (f.o.name === "Array" && f.p === "from" || f.o.name === "Object" && f.p === "groupBy") && builtin(f.o.name, env.lookup(f.o.name)) && args[0] && args[1]?.k === "fn") this.rowFns.set(args[1], { ks: [0], e: args[0], env });
    if (!this.outside(f, env, undefined) && !(f.k === "id" && !env.lookup(f.name))) for (const a of args) if (a.k === "fn" && !this.rowFns.has(a) && !this.draftFns.has(a)) this.rxGiven.add(a);
    const recv = f.k === "member" || f.k === "index" ? [f.o] : [];
    args.forEach((a, i) => { if (a.k === "fn") this.fnSrcs.set(a, [...recv, ...args.filter((_, j) => j !== i)].map(x => ({ e: x, env }))); });
    if (f.k === "fn") this.fnSrcs.set(f, args.map(x => ({ e: x, env })));
    // W2 (2026-11-26): a closure given to one of the language's methods that call now is handed an item of what the
    // method runs over (the second parameter of `reduce`'s): its parameter holds what an item holds
    const method = f.k === "member" ? f.p : f.k === "id" && lang(env, f.name) === "fn" ? f.name : undefined;
    if (method !== undefined && CALLS_NOW.has(method) && method !== "replace") {
      const over = f.k === "member" ? f.o : args[0];
      if (over) for (const a of f.k === "member" ? args : args.slice(1)) if (a.k === "fn") { this.itemOf.set(a, { k: method === "reduce" ? 1 : 0, e: over, env }); if (method === "reduce") this.handedOf.set(a, { only: 0, srcs: [over, ...args.filter(x => x !== a && x !== over)].map(x => ({ e: x, env })) }); }
    }
    // R-io-3d (2026-11-27): …and a closure written among the arguments of any other call the module's text can make —
    // a fn of `.rx`, a closure, a part of a value — may be handed the other arguments, or what it is called on
    else if (!this.opaque(f, env) && !(f.k === "member" && plainMethod(f.p))) for (const a of args) if (a.k === "fn" && !a.stmts) this.handedOf.set(a, { srcs: [...recv, ...args.filter(x => x !== a)].map(x => ({ e: x, env })) });
  }
  private handedOf = new Map<Expr, { only?: number; srcs: { e: Expr; env: Env }[] }>();
  /** W-1a (2026-11-30): a closure given to `reduce` — what its first parameter starts from; and the closures written
   *  among the arguments of a call the module's own code answers (`callMarks`) */
  private accFns = new Map<Expr, { init?: Expr; recv: Expr; env: Env }>();
  private rxGiven = new Set<Expr>();
  /** W-1a (N5): a closure's parameters that an Array's calling method hands a row of what it runs over (`callMarks`) */
  private rowFns = new Map<Expr, { ks: number[]; e: Expr; env: Env }>();
  /** W2: a closure's parameter that a calling method hands an item of a list (`callMarks`) */
  private itemOf = new Map<Expr, { k: number; e: Expr; env: Env }>();
  /** MO-10i: the closures being walked (ids, innermost last) — a library's draft is its callback's alone */
  private fnStack: number[] = []; private fnSeq = 0;
  private seed?: { name: string; depth: number };                         // ST-5a (bug 42): the plain source whose seed is being walked, and the fnStack's depth there
  private updaters = new Set<Expr>();                                    // MO-10i: a draft path's updater (`d.n := v => v + 1`): applied where it is written, not a closure that runs later
  private draftCbs: number[] = [];                                       // MO-10i: the draft callbacks being walked, innermost last (their fnStack ids)
  private wholeOk = new Set<Expr>();                                     // MO-10f, MO-10i: expressions written where a result with held fields, or one with draft parts, may stand whole
  private refCalls = new Set<Expr>();                                    // MO-8l: what a `ref` attribute is, or lists: a call there runs as the element is made, under the region's owner
  private calleeIds = new Set<Expr>();                                   // MO-10i: expressions written as what a call calls
  private fnSrcs = new Map<Expr, { e: Expr; env: Env }[]>();             // MO-10k: a closure literal's other arguments in the call it is given to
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
    else if (k !== undefined && !fields && OBJECT_MEMBERS.has(k)) this.err("RESULT_AS_VALUE", "MO-10f", `${whole}.${k} is a member every object has, and may answer the result itself: ${whole} is a JS result whose fields hold or fail where each is read, so what is read from it is a field of the result (its declaration names the result's type and the fields that hold or fail, 09 MO-8y)`);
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
  /** MO-10i (2026-11-22): where a binding is written as a call's whole argument, in this module: `name@line` → (callee's
   *  name, argument index); and the arguments so written that a draft-handing call took as its callback. */
  private argCalls = new Map<string, [string, number][]>();
  private updaterOk = new Set<Expr>();
  /** MO-10i (2026-11-22): a closure bound to `name` — an equation's or a local's — is a draft callback when the name is
   *  written, somewhere in its scope, as the argument of a call that hands that position a draft (`setTodos(up)`): its
   *  body is then checked as that callback's, its parameters at those positions the draft's. Read from what is written
   *  (`argCalls`), before the body is walked; the walk holds the name to it — `callMarks` takes the name at such a
   *  position, and any other use of it is refused where it is written. */
  private updaterPositions(name: string, line: number, e: Expr, env: Env): number[] | undefined {
    if (e.k !== "fn" || !e.params.length) return undefined;
    let found: number[] | undefined;
    for (const [callee, i] of this.argCalls.get(`${name}@${line}`) ?? []) {
      const dot = callee.indexOf(".");   // a name's drafts, or a field's of a result whose function parts take them (`thing.set(up)`)
      const ds = dot < 0 ? env.lookup(callee)?.drafts : ((pd) => pd && Object.prototype.hasOwnProperty.call(pd, callee.slice(dot + 1)) ? pd[callee.slice(dot + 1)] : undefined)(env.lookup(callee.slice(0, dot))?.partDrafts);
      const ps = ds?.find(([j]) => j === i)?.[1]; if (!ps) continue;
      if (!found) found = ps; else if (JSON.stringify(found) !== JSON.stringify(ps)) return undefined;   // two kinds of callback: neither is assumed
    }
    if (!found) return undefined;
    this.draftFns.set(e, found); this.callbackFns.add(e);
    return found;
  }
  /** W-1a: the functions of functional writes of a source (`x := xs => …`): their parameter is the slot's value. */
  private writeFns = new Map<Expr, { name: string; env: Env }>();   // a functional write's function, and the source it writes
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
  /** W-1a: whether `e`, read down `steps`, is an array by what the program writes: a type (`string[]`), a list, or a call
   *  that answers one. A record's own `push` (`router.push("/a")`) is a method of its own, and what nothing says is an
   *  array is let be. */
  private isList(e: Expr, env: Env, steps: TStep[] = [], depth = 0): boolean {
    if (depth > 32) return false;
    const go = (x: Expr, en = env, ss = steps) => this.isList(x, en, ss, depth + 1);
    const al = (t: string) => this.types.get(t.trim()) ?? t;   // a step through a type alias (2026-11-29): `gs: G[]`, `type G = { items: string[] }`
    const typed = (t: string | undefined) => { for (const s of steps) t = t === undefined ? undefined : tyStep(al(t), s); return t !== undefined && tyList(al(t)); };
    if (typed(this.declTy(e, env))) return true;
    switch (e.k) {
      case "arr": return !steps.length || (steps[0] === "elem" && e.items.length > 0 && e.items.every(x => x.k === "spread" ? go(x.e) : go(x, env, steps.slice(1))));
      case "rec": { const s = steps[0]; if (s === "elem") return e.fields.some(f => !("spread" in f) && go(f.v, env, steps.slice(1)));   /* N5: a record read by a computed key, or through `Object.values`: a field of it */ const f = s !== undefined && typeof s === "object" ? e.fields.findLast(f => !("spread" in f) && f.key === s.field) : undefined; return !!f && !("spread" in f) && go(f.v, env, steps.slice(1)); }
      case "member": return go(e.o, env, [{ field: e.p }, ...steps]);
      case "index": { const k = litKey(e.i); return go(e.o, env, [k === undefined || (e.i.k === "lit" && typeof e.i.v === "number") ? "elem" : { field: k }, ...steps]); }
      case "if": return go(e.t) && go(e.f);
      case "bin": return (e.op === "??" || e.op === "||") && go(e.l) && go(e.r);
      case "peek": case "latest": return go(e.e);
      case "pre": return go({ k: "id", name: e.name });
      case "call":
        { const l = e.f.k === "id" ? listOf(e.f.name, env.lookup(e.f.name)) : undefined; if (l) return !steps.length || (l === "argument" && !!e.args[0] && go(e.args[0])); }
        if (e.f.k === "member" && e.f.o.k === "id" && builtin(e.f.o.name, env.lookup(e.f.o.name))) { const a = e.args[0]; return !!a && a.k !== "spread" && ((e.f.o.name === "Array" && e.f.p === "from" && e.args.length === 1) || (e.f.o.name === "Object" && e.f.p === "values")) && (!steps.length || go(a)); }   // N5: `Array.from(xs)`, `Object.values(o)`: a list, of what they were given
        if (e.f.k === "member" && ROW_PICKS.has(e.f.p)) return go(e.f.o, env, ["elem", ...steps]);   // N5: the row itself
        if (e.f.k === "member" && e.f.p === "map" && steps[0] === "elem" && e.args[0]?.k === "fn" && !e.args[0].stmts && e.args[0].params.length) {   // N5: an item of what `map` answers, where its callback answers a path of the row, or a record spread from it
          const f = e.args[0], c = staticChain(f.body), s1 = steps[1];
          if (c && c.name === f.params[0]) return go(e.f.o, env, ["elem", ...c.path.map((p): TStep => ({ field: p })), ...steps.slice(1)]);
          return f.body.k === "rec" && s1 !== undefined && typeof s1 === "object" && f.body.fields.some(x => "spread" in x && x.spread.k === "id" && x.spread.name === f.params[0]) && !f.body.fields.some(x => !("spread" in x) && x.key === s1.field) && go(e.f.o, env, ["elem", ...steps.slice(1)]);
        }
        if (e.f.k !== "member" || !["filter", "slice", "concat", "toSorted", "toReversed", "toSpliced", "map", "flatMap"].includes(e.f.p)) return false;
        return e.f.p === "map" || e.f.p === "flatMap" ? !steps.length && go(e.f.o, env, []) : go(e.f.o);
      case "id": {
        const sy = env.lookup(e.name); if (!sy) return false;
        { const row = sy.rowOf ?? sy.turnOf; if (row) return go(row.e, row.env, ["elem", ...steps]); }
        const w = sy.ofFn && this.writeFns.get(sy.ofFn); if (w) return go({ k: "id", name: w.name }, w.env);
        if (sy.made) return typed(sy.made.ty) || go(sy.made.e, sy.made.env);
        return !!sy.val && go(sy.val.e, sy.val.env);
      }
      default: return false;
    }
  }
  /** W-1a (2026-11-29): a Map, a Set or a Date (a WeakMap, a WeakSet) by the type written on it or on what it is made from. */
  private builtinOf(e: Expr, env: Env, depth = 0): string | undefined {
    if (depth > 32) return undefined;
    const t = this.declTy(e, env); const b = t === undefined ? undefined : tyBuiltin(t); if (b) return b;
    if (e.k === "call" && e.make && e.f.k === "id" && e.f.name === "Date" && builtin("Date", env.lookup("Date"))) return "Date";   // N3: `new Date(…)`, the one the language makes (10 SV-7a)
    if (e.k === "member" || e.k === "index") { const p = this.madePart(e, env); return p ? this.builtinOf(p.e, p.env, depth + 1) : undefined; }   // N3: a field of a record written out (`ev.at`, of `source ev := { at: new Date(0) }`)
    if (e.k === "peek" || e.k === "latest") return this.builtinOf(e.e, env, depth + 1);
    if (e.k === "if") return this.builtinOf(e.t, env, depth + 1) ?? this.builtinOf(e.f, env, depth + 1);   // (2026-11-30) an arm of a choice
    if (e.k === "bin" && (e.op === "??" || e.op === "||" || e.op === "&&")) return this.builtinOf(e.r, env, depth + 1) ?? (e.op === "&&" ? undefined : this.builtinOf(e.l, env, depth + 1));
    if (e.k !== "id") return undefined;
    const sy = env.lookup(e.name); if (!sy) return undefined;
    if (sy.made) { const m = sy.made.ty === undefined ? undefined : tyBuiltin(sy.made.ty); return m ?? this.builtinOf(sy.made.e, sy.made.env, depth + 1); }
    if (sy.turnOf) { const lt = this.writtenTy(sy.turnOf.e, sy.turnOf.env); const et = lt === undefined ? undefined : tyStep(this.types.get(lt.trim()) ?? lt, "elem"); return et === undefined ? undefined : tyBuiltin(this.types.get(et.trim()) ?? et); }   // a turn of a loop over a list of them
    return sy.val ? this.builtinOf(sy.val.e, sy.val.env, depth + 1) : undefined;
  }
  /** W-1a (2026-11-29, N3): what a path denotes in what its root was first made from, where that is written out — a field
   *  of a record, an item of a list — through the locals and equations that name it. A root with a type is its type's. */
  private madePart(e: Expr, env: Env, depth = 0): { e: Expr; env: Env } | undefined {
    if (depth > 32) return undefined;
    const path = (x: Expr) => x.k === "id" || x.k === "member" || x.k === "index";
    if (e.k === "id") { const sy = env.lookup(e.name); const m = sy?.made ? (sy.made.ty === undefined ? sy.made : undefined) : sy?.val; return m ? (path(m.e) ? this.madePart(m.e, m.env, depth + 1) : { e: m.e, env: m.env }) : undefined; }
    if (e.k !== "member" && e.k !== "index") return undefined;
    const r = this.madePart(e.o, env, depth + 1), k = e.k === "member" ? e.p : litKey(e.i); if (!r || k === undefined) return undefined;
    const v = r.e.k === "rec" ? recField(r.e.fields, k) : r.e.k === "arr" && /^\d+$/.test(k) && !r.e.items.slice(0, Number(k) + 1).some(x => x.k === "spread") ? r.e.items[Number(k)] : undefined;
    return v ? (path(v) ? this.madePart(v, r.env, depth + 1) : { e: v, env: r.env }) : undefined;
  }
  /** W-1a (2026-11-29): `e` is a path of a turn of a loop over a path of a source (`for (const t of todos) { t.tags… }`):
   *  the turn's name, the list as written, and the path below the row (`.tags`) — the place a write of it names. */
  private turnPlace(e: Expr, env: Env): { name: string; list: string; rest: string } | undefined {
    let r = e, rest = "";
    while (r.k === "member" || r.k === "index") { rest = (r.k === "member" ? `.${r.p}` : `[${show(r.i)}]`) + rest; r = r.o; }
    if (r.k !== "id") return undefined;
    const sy = env.lookup(r.name); if (!sy?.turnOf) return undefined;
    let l = sy.turnOf.e; while (l.k === "member" || l.k === "index") l = l.o;
    if (l.k !== "id" || sy.turnOf.env.lookup(l.name)?.kind !== "source") return undefined;
    return { name: r.name, list: show(sy.turnOf.e), rest };
  }
  /** W-1a: the type written for what `e` reads — a declared JS value's (`declTy`), or the type written on a source or an
   *  equation of the program, stepped down `e`'s path (through type aliases); a turn's row is an item of its list's. */
  private writtenTy(e: Expr, env: Env, depth = 0): string | undefined {
    if (depth > 32) return undefined;
    const d = this.declTy(e, env); if (d !== undefined) return d;
    const step = (t: string | undefined, s: TStep) => t === undefined ? undefined : tyStep(this.types.get(t.trim()) ?? t, s);
    if (e.k === "member") return step(this.writtenTy(e.o, env, depth + 1), { field: e.p });
    if (e.k === "index") return step(this.writtenTy(e.o, env, depth + 1), "elem");
    if (e.k !== "id") return undefined;
    const sy = env.lookup(e.name); if (!sy) return undefined;
    if (sy.made?.ty !== undefined) return sy.made.ty;
    const row = sy.rowOf ?? sy.turnOf; if (row) return step(this.writtenTy(row.e, row.env, depth + 1), "elem");
    return undefined;
  }
  /** *Rows handed out (2026-11-29, the second review's N5).* `steps`: the path read below `e` (a name, or null where the
   *  key is computed or a list's). What JavaScript's own row-preserving operations answer is rows of what they were
   *  given: `find`, `findLast`, `at` answer the row itself; `filter`, `slice`, `concat`, `flat`, `toSorted`,
   *  `toReversed`, `toSpliced`, `with`, a spread (`[...xs]`, `{ ...o }`), `Array.from(xs)`, `Object.values(o)` and
   *  `Object.entries(o)` answer a new list or record — the program's own to change — whose items are the state's:
   *  one step below the copy is a path of it. A list or a record written out is its items' and its fields'. */
  private reactivePlace(e: Expr, env: Env): string | undefined {
    const o = this.origins(e, env).find(x => !x.at.length && !x.js && !x.own); return o && this.placeText(o);
  }
  /** W-1a (2026-11-29, N5): nothing says what `e` is, and it is a path of a source — its type is not written, or is
   *  `any` or `unknown` there, and its first value is not written out there (what a JS call answered: `JSON.parse(…)`,
   *  an `await`). An Array's mutating method (or a Date's) called on it is refused as on a list: a source holds data,
   *  which only a write changes, and a JS object with a method of that name is an equation's to name. */
  private unsaid(e: Expr, env: Env, steps: TStep[] = [], depth = 0): boolean {
    if (depth > 32) return false;
    const any = (t: string) => { const c = tyClean(t); return c === "any" || c === "unknown"; };
    switch (e.k) {
      case "member": return this.unsaid(e.o, env, [{ field: e.p }, ...steps], depth + 1);
      case "index": { const k = litKey(e.i); return this.unsaid(e.o, env, [k === undefined || (e.i.k === "lit" && typeof e.i.v === "number") ? "elem" : { field: k }, ...steps], depth + 1); }
      case "peek": case "latest": return this.unsaid(e.e, env, steps, depth + 1);
      case "call": return e.f.k === "member" && (ROW_PICKS.has(e.f.p) ? this.unsaid(e.f.o, env, ["elem", ...steps], depth + 1) : ROW_COPIES.has(e.f.p) && this.unsaid(e.f.o, env, steps, depth + 1));
      case "id": {
        const sy = env.lookup(e.name); if (!sy || sy.foreign !== undefined || sy.retTy !== undefined || sy.jsDraft) return false;
        const turn = sy.rowOf ?? sy.turnOf; if (turn) return this.unsaid(turn.e, turn.env, ["elem", ...steps], depth + 1);
        if (sy.kind === "value") return !!sy.val && this.unsaid(sy.val.e, sy.val.env, steps, depth + 1);
        if (sy.kind !== "source" || !sy.made) return false;
        if (sy.made.ty !== undefined) {
          let t: string | undefined = sy.made.ty;
          for (const st of steps) { t = this.types.get(t.trim()) ?? t; if (any(t)) return true; t = tyStep(t, st); if (t === undefined) return false; }
          return any(this.types.get(t.trim()) ?? t);
        }
        let x = sy.made.e;
        for (const st of steps) {
          if (x.k === "rec" && typeof st === "object") { const v = recField(x.fields, st.field); if (!v) return false; x = v; }
          else if (x.k === "arr" && st === "elem") { if (!x.items.length) return true; if (x.items.some(i => i.k === "spread")) return false; x = x.items[0]; }
          else break;
        }
        return (x.k === "call" && !x.make) || x.k === "await" || x.k === "catch";
      }
      default: return false;
    }
  }
  // ---- W-1a, C-3 (2026-11-30): where a value comes from --------------------------------------------------------------
  /** *Default-deny (2026-11-30, the third review's R3-7).* Three rounds each closed the spellings a review listed of
   *  "a row of the state reaches a mutating method" and the next found more (a row spread, an `entries` pair, a
   *  conditional, a fn of the module, a closure). So the question is asked the other way round: what `e`'s value holds
   *  of the program's state, with an answer for every expression — and one no rule below names answers "whatever it was
   *  made from, anywhere in it" (`oSmear`). What is the program's own to change is what a rule proves: a list or a
   *  record written out (its items and fields are what is written there), a copy one level deep (the container),
   *  what `JSON.parse` answers, a primitive, and what JavaScript answers (its declaration's; what it was lent of the
   *  state is checked by the development build, `__rt.lent`). `ov`: the names of a body read where it is called. */
  private originBusy = new Map<object, number>();
  private origins(e: Expr, env: Env, ov?: Ov, depth = 0, tok = false): Origin[] {
    if (depth > 48) return oSmear(this.mentioned(e, env, ov, 0, true));
    const go = (x: Expr, o: Ov | undefined = ov) => this.origins(x, env, o, depth + 1, tok);
    switch (e.k) {
      case "lit": case "tpl": case "un": case "stylemap": case "pending": case "throw": case "serverfn": case "fn": case "draft": return [];
      case "id": case "pre": return this.nameOrigins(e.name, env, ov, depth);
      case "use": { const c = env.lookup(e.name); return c ? [{ at: [], root: c, path: [], as: `the provision ${e.name}` }] : []; }
      case "peek": case "latest": case "spread": return go(e.e);
      case "await": return [...go(e.e), ...(e.init ? go(e.init) : [])];
      case "omit": return oCopy(go(e.e), e.keys);
      case "catch": return [...go(e.e), ...go(e.alt, e.name ? new Map(ov ?? []).set(e.name, null) : ov)];
      case "bin": return e.op === "??" || e.op === "||" ? [...go(e.l), ...go(e.r)] : e.op === "&&" ? go(e.r) : [];
      case "if": return [...go(e.t), ...go(e.f)];
      case "member": return oDown(go(e.o), e.p);
      // (`tok`: a key computed from a name, written in the statement that is being read, is one key throughout it)
      case "index": return oDown(go(e.o), litKey(e.i) ?? (tok && e.i.k === "id" ? `${O_SOME}:${e.i.name}` : O_SOME));
      case "arr": {
        const out: Origin[] = []; let exact = true;
        e.items.forEach((x, i) => { if (x.k === "spread") { exact = false; out.push(...oCopy(go(x.e))); } else out.push(...oWrap(go(x), exact ? String(i) : O_SOME)); });
        return oOnce(out);
      }
      case "rec": {
        let out: Origin[] = [];
        for (const f of e.fields) {
          if ("spread" in f) { out.push(...oCopy(go(f.spread))); continue; }
          // a field written after a spread, or after itself, is what the record has there
          out = out.flatMap((o): Origin[] => !o.at.length ? [o] : o.at[0] === f.key ? [] : o.at[0] === O_ALL && (!o.ex || o.ex.i === 0) ? [{ ...o, ex: { i: 0, keys: [...(o.ex?.keys ?? []), f.key] } }] : [o]);
          out.push(...oWrap(go(f.v), f.key));
        }
        return out;
      }
      case "call": return this.callOrigins(e, env, ov, depth);
      default: return oSmear(this.mentioned(e, env, ov, depth));
    }
  }
  /** What the names an expression mentions hold: what a value nothing reads the making of may hold. */
  private mentioned(e: Expr, env: Env, ov: Ov | undefined, depth: number, shallow = false): Origin[] {
    const names = new Set<string>(); freeNames(e, new Set(), names);
    return [...names].flatMap(n => { const name = n.startsWith("pre:") ? n.slice(4) : n; if (shallow) { const s = ov?.has(name) ? undefined : env.lookup(name); return s && (s.kind === "source" || s.kind === "props") ? [{ at: [], root: s, path: [] } as Origin] : []; } return this.nameOrigins(name, env, ov, depth + 1); });
  }
  private nameOrigins(name: string, env: Env, ov: Ov | undefined, depth: number): Origin[] {
    const once = <T extends object>(key: T, f: () => Origin[]): Origin[] => { if (this.originBusy.has(key)) return []; this.originBusy.set(key, 1); try { return f(); } finally { this.originBusy.delete(key); } };
    if (ov?.has(name)) {
      const b = ov.get(name); if (!b) return [];
      if ("os" in b) return b.os;
      if ("smear" in b) return once(b, () => oSmear(b.smear.flatMap(m => m.es.flatMap(x => this.origins(x.k === "spread" ? x.e : x, m.env, m.ov, depth + 1)))));
      return once(b, () => {
        const base = this.origins(b.e, b.env, b.ov, depth + 1), v = b.row ? oRow(oDown(base, O_SOME)) : base;
        const self: Origin[] = !b.row && (b.e.k === "rec" || b.e.k === "arr") ? [{ at: [], root: b.e as unknown as Sym, path: [], own: true }] : [];
        return [...self, ...v, ...(b.adds ?? []).flatMap(a => oWrap(this.origins(a.e, a.env, a.ov, depth + 1), O_SOME))];
      });
    }
    const sy = env.lookup(name); if (!sy) return [];
    { const root = this.storeRoot(sy);                                                     // MO-10i, C-3: a JS store, read beside its setter — its state (the part the declaration types as the draft)
      if (root) { const k = this.statePart(root); if (sy === root) return [{ at: [], root, path: [], js: true, ...(k === undefined ? { any: true as const } : { tuple: true as const }) }];
        const x = sy.expr, key = x?.k === "member" ? x.p : x?.k === "index" ? litKey(x.i) : undefined; return [{ at: [], root, path: [], js: true, ...(k !== undefined && key === k ? {} : { any: true as const }) }]; } }
    if (sy.foreign !== undefined || sy.retTy !== undefined || sy.jsDraft) return [];
    if (sy.kind === "source" || sy.kind === "props") return [{ at: [], root: sy, path: [] }];
    if (sy.kind !== "eq" && sy.kind !== "value") return [];
    if (sy.thrown) { const t = sy.thrown; return once(sy, () => t.es.flatMap(x => this.origins(x, t.env, undefined, depth + 1))); }   // a `catch`'s binding: whatever its `try` throws (N4-6)
    const turn = sy.rowOf ?? sy.turnOf;   // a row of a view's `for`, a turn of a loop, a row an Array's method hands its callback: the row itself
    if (turn) return once(sy, () => oRow(oDown(this.origins(turn.e, turn.env, undefined, depth + 1), O_SOME)));
    if (sy.ofFn && this.writeFns.has(sy.ofFn)) { const w = this.writeFns.get(sy.ofFn)!, t = w.env.lookup(w.name); return t ? [{ at: [], root: t, path: [], as: `the value the write is given (${name})` }] : []; }
    if (sy.handed) return [{ at: [], root: sy, path: [], as: `what the component hands its view (${name})` }];
    if (sy.accOf) {                                                                        // `reduce`'s first: what it starts from, and what its callback answers
      const a = sy.accOf, f = sy.ofFn as Extract<Expr, { k: "fn" }>;
      return once(sy, () => { const rows = oRow(oDown(this.origins(a.recv, a.env, undefined, depth + 1), O_SOME)), start = a.init ? this.origins(a.init, a.env, undefined, depth + 1) : rows;
        return [...start, ...this.returnOrigins({ fn: f, env: a.env }, i => i === 0 ? { os: start } : i === 1 ? { os: rows } : null, depth)]; });
    }
    if (sy.givenRx) return once(sy, () => oSmear((sy.srcs ?? []).flatMap(s => this.origins(s.e.k === "spread" ? s.e.e : s.e, s.env, undefined, depth + 1))));
    const v = sy.val; if (!v || v.e.k === "fn") return [];
    return once(sy, () => {
      const base = this.origins(v.e, v.env, undefined, depth + 1);
      if (sy.kind === "value") return [...(v.e.k === "rec" || v.e.k === "arr" ? [{ at: [], root: sy, path: [], own: true } as Origin] : []), ...base, ...(sy.adds ?? []).flatMap(a => oWrap(this.origins(a.e, a.env, a.ov, depth + 1), O_SOME))];   // a local is what it was bound to, and what was put into it
      return [{ at: [], root: sy, path: [], as: `the equation ${name}` }, ...base];
    });
  }
  /** A callee that is not the module's text: JavaScript's (an import, a declared result, a server fn), or a context's. What
   *  it answers is its declaration's (MO-10b); what it was lent of the state is guarded where it runs (MO-10i). */
  private outside(f: Expr, env: Env, ov: Ov | undefined): boolean {
    let r = f; for (;;) { if (r.k === "member" || r.k === "index") r = r.o; else if (r.k === "call") r = r.f; else if (r.k === "peek" || r.k === "latest" || r.k === "await") r = r.e; else break; }
    if (r.k !== "id" || ov?.has(r.name)) return false;
    const s = env.lookup(r.name); if (!s) return false;
    return s.kind === "import" || s.kind === "errclass" || s.kind === "server" || s.kind === "comp" || s.kind === "context" || s.foreign !== undefined || (s.retTy !== undefined && s.kind !== "props") || !!s.jsDraft;
  }
  /** W-1a (2026-12-04, re-check 9's R9-3): a source whose value is an instance of a JavaScript class — its written type
   *  names a class a JS import's row declares (`source pad: SignaturePad | null := null`), or it is made by `new` of a JS
   *  import — holds JavaScript's object, not the program's data: what a method of it answers (`pad.toData()`) is
   *  JavaScript's own, no row of the source. By where the value comes from, not by the method's name.
   *  compiler/src/origins.rs `js_instance` the same. */
  private jsInstance(o: Expr, env: Env, ov: Ov | undefined): boolean {
    let r = o; while (r.k === "peek" || r.k === "latest") r = r.e;
    if (r.k !== "id" || ov?.has(r.name)) return false;
    const s = env.lookup(r.name); if (!s || s.kind !== "source" || !s.made) return false;
    const { e: mx, env: menv, ty } = s.made;
    const cls = (c: string) => { const t = menv.lookup(c); return !!t && this.jsImports.has(t) && !!t.ctorRow; };
    if (ty !== undefined) {
      const named = splitTop(ty, "|").map(x => x.trim()).filter(x => x !== "null" && x !== "undefined");
      const t = named.length === 1 ? named[0].split("<")[0].trim() : "";
      return /^[\w$]+$/.test(t) && cls(t);
    }
    if (mx.k === "call" && mx.make && mx.f.k === "id") { const t = menv.lookup(mx.f.name); return !!t && this.jsImports.has(t); }
    return false;
  }
  private callOrigins(e: Extract<Expr, { k: "call" }>, env: Env, ov: Ov | undefined, depth: number): Origin[] {
    const go = (x: Expr) => this.origins(x.k === "spread" ? x.e : x, env, ov, depth + 1);
    const f = e.f;
    const held = () => oSmear([...e.args.flatMap(go), ...this.mentioned(f, env, ov, depth)]);
    const bound = (n: string) => ov?.has(n) ? true : env.lookup(n);
    if (e.make) return f.k === "id" && f.name === "Date" && !!builtin("Date", bound("Date")) ? [] : held();
    if (f.k === "member" && f.o.k === "id" && builtin(f.o.name, bound(f.o.name))) return this.staticOrigins(f.o.name, f.p, e, env, ov, depth);
    if (f.k === "id" && !bound(f.name)) {                                                  // the language's (`len`, `map`, `log`, …), a built-in called (`Number(x)`): none keeps what it is given but these two
      const l = lang(env, f.name) === "fn" && e.args[0] ? listOf(f.name, undefined) : undefined;   // (names.ts: a list of rows made anew, or of its argument's own)
      return l === "made" ? this.mapOrigins(go(e.args[0]), e.args[1], env, ov, depth, false) : l === "argument" ? oCopy(go(e.args[0])) : [];
    }
    // a function the module's text holds — by a name, a field or an item of what is written out, an arm of a choice, what
    // such a function answers, `.call` — answers what its body does, read with what this call gives it
    const cs = this.calleesOf(f, env, ov, depth);
    if (cs) return cs.flatMap(c => this.returnOrigins(c, this.givenBy(c, e.args, env, ov), depth));
    if (f.k === "member") {                                                                // a method of plain data, by its name (JavaScript's closed lists)
      const m = f.p, recv = () => go(f.o);
      if (ITEM_OF.has(m)) return oRow(oDown(recv(), O_SOME));
      if (m === "map" || m === "flatMap") return this.mapOrigins(recv(), e.args[0], env, ov, depth, m === "flatMap");
      if (m === "reduce" || m === "reduceRight") {
        const r = recv(), rows = oRow(oDown(r, O_SOME)), start = e.args[1] ? go(e.args[1]) : rows;
        const fs = e.args[0] ? this.calleesOf(e.args[0], env, ov, depth) : undefined;
        if (!fs) return oSmear([...r, ...start, ...(e.args[0] ? this.mentioned(e.args[0], env, ov, depth) : [])]);
        return [...start, ...fs.flatMap(c => this.returnOrigins(c, i => i === 0 ? { os: start } : i === 1 ? { os: rows } : i === 3 ? { os: r } : null, depth))];
      }
      if (m === "concat") return oOnce([...oCopy(recv()), ...e.args.flatMap(a => { const x = go(a); return [...oCopy(x), ...oWrap(x, O_SOME)]; })]);
      if (m === "flat") { const r = recv(); return [...oCopy(r), ...oItems(oDown(r, O_SOME), O_SOME)]; }
      if (m === "toSpliced" || m === "splice") return [...oCopy(recv()), ...e.args.slice(2).flatMap(a => oWrap(go(a), O_SOME))];
      if (m === "with") return [...oCopy(recv()), ...(e.args[1] ? oWrap(go(e.args[1]), O_SOME) : [])];
      if (m === "fill") return [...recv(), ...(e.args[0] ? oWrap(go(e.args[0]), O_SOME) : [])];
      if (m === "sort" || m === "reverse" || m === "copyWithin" || m === "valueOf") return recv();   // the receiver itself
      if (SAME_ITEMS.has(m)) return oCopy(recv());                                         // filter, slice, toSorted, toReversed, values
      if (ANSWERS_OWN.has(m)) return [];
      if (this.outside(f.o, env, ov) || this.jsInstance(f.o, env, ov)) return [];
      return oSmear([...recv(), ...e.args.flatMap(go)]);
    }
    return this.outside(f, env, ov) ? [] : held();
  }
  /** SV-7a: what a built-in's function answers of what it is given (the list is closed: `names.ts`). */
  private staticOrigins(ns: string, m: string, e: Extract<Expr, { k: "call" }>, env: Env, ov: Ov | undefined, depth: number): Origin[] {
    const go = (x: Expr | undefined) => x ? this.origins(x.k === "spread" ? x.e : x, env, ov, depth + 1) : [];
    switch (`${ns}.${m}`) {
      case "Array.from": return e.args.length === 1 ? oCopy(go(e.args[0])) : this.mapOrigins(go(e.args[0]), e.args[1], env, ov, depth, false);
      case "Array.of": return oOnce(e.args.flatMap((a, i) => a.k === "spread" ? oCopy(go(a)) : oWrap(go(a), String(i))));
      case "Object.values": return oItems(go(e.args[0]), O_SOME);
      case "Object.entries": return oItems(go(e.args[0]), O_SOME).map((o): Origin => ({ ...o, at: [o.at[0], "1", ...o.at.slice(1)], ...(o.ex ? { ex: { i: o.ex.i + 1, keys: o.ex.keys } } : {}) }));
      case "Object.fromEntries": return oRow(oWrap(oDown(oDown(go(e.args[0]), O_SOME), "1"), O_SOME));
      case "Object.groupBy": return oWrap(oCopy(go(e.args[0])), O_SOME);
    }
    if (ns !== "Object" && ns !== "Array") return [];                                      // Math, Number, String, JSON (a parse is new all the way down), Date, console: primitives, or new
    if (["keys", "is", "hasOwn", "getOwnPropertyNames", "getPrototypeOf", "isFrozen", "isSealed", "isExtensible", "isArray"].includes(m)) return [];
    return oSmear(e.args.flatMap(go));
  }
  /** `xs.map(f)`, `Array.from(xs, f)`: a new list of what `f` answers for each row, in its place; `flat`: of the items of
   *  what it answers. A callback the module's text does not hold may answer anything it was handed. */
  private mapOrigins(list: Origin[], cb: Expr | undefined, env: Env, ov: Ov | undefined, depth: number, flat: boolean): Origin[] {
    const cs = cb ? this.calleesOf(cb, env, ov, depth) : undefined;
    if (!cs) return cb && cb.k === "id" && !ov?.has(cb.name) && !env.lookup(cb.name) && (builtin(cb.name, undefined) || lang(env, cb.name)) ? [] : oSmear([...list, ...(cb ? this.mentioned(cb, env, ov, depth) : [])]);   // (`xs.map(Number)`, `xs.map(String)`)
    const rows = oRow(oDown(list, O_ALL));
    const body = cs.flatMap(c => this.returnOrigins(c, i => i === 0 ? { os: rows } : i === 2 ? { os: list } : null, depth));
    return flat ? [...oItems(body, O_SOME), ...oWrap(body, O_ALL)] : oWrap(body, O_ALL);
  }
  /** The functions of the module's text a callee may be: a closure written there, a fn or an action of the module, under
   *  whatever names it — a name, a field or an item of what is written out, an arm of a choice, what such a function
   *  answers, `.call`, `.apply`, `.bind(…)`. undefined: one of them is not the module's text to read. */
  private calleesOf(f: Expr, env: Env, ov: Ov | undefined, depth: number): Callee[] | undefined {
    if (depth > 48) return undefined;
    const go = (x: Expr, en: Env = env, o: Ov | undefined = ov) => this.calleesOf(x, en, o, depth + 1);
    const all = (xs: (Callee[] | undefined)[]) => xs.every(x => x) ? xs.flatMap(x => x!) : undefined;
    switch (f.k) {
      case "fn": return [{ fn: f, env, ov }];
      case "peek": case "latest": return go(f.e);
      case "if": return all([go(f.t), go(f.f)]);
      case "bin": return f.op === "??" || f.op === "||" ? all([go(f.l), go(f.r)]) : f.op === "&&" ? go(f.r) : undefined;
      case "id": {
        if (ov?.has(f.name)) { const b = ov.get(f.name); return b && "e" in b && !b.row ? go(b.e, b.env, b.ov) : undefined; }
        const s = env.lookup(f.name); if (!s) return undefined;
        if (s.kind === "fn") return s.fnDecl && s.declEnv ? [{ decl: s, env: s.declEnv }] : undefined;
        if (s.kind === "action") return s.actionDecl && s.declEnv ? [{ act: s, env: s.declEnv }] : undefined;
        if ((s.kind === "eq" || s.kind === "value") && s.val && !s.rowOf && !s.turnOf && s.foreign === undefined && !s.jsDraft) return go(s.val.e, s.val.env, undefined);
        return undefined;
      }
      case "member": case "index": {
        const k = f.k === "member" ? f.p : litKey(f.i);
        if (f.k === "member" && (k === "call" || k === "apply")) { const cs = go(f.o); if (cs) return cs.map(c => ({ ...c, skip: k === "call" && c.skip !== -1 ? (c.skip ?? 0) + 1 : -1 })); }
        const ls = this.litsOf(f.o, env, ov, depth + 1); if (!ls) return undefined;
        return all(ls.flatMap((l): (Callee[] | undefined)[] => {
          if (l.e.k === "rec") {
            if (l.e.fields.some(x => "spread" in x)) return [undefined];
            if (k === undefined) return l.e.fields.map(x => "spread" in x ? undefined : go(x.v, l.env, l.ov));
            const x = l.e.fields.findLast(x => !("spread" in x) && x.key === k) as { v: Expr } | undefined; return [x ? go(x.v, l.env, l.ov) : undefined];
          }
          if (l.e.items.some(x => x.k === "spread")) return [undefined];
          if (k === undefined) return l.e.items.map(x => go(x, l.env, l.ov));
          const x = /^\d+$/.test(k) ? l.e.items[Number(k)] : undefined; return [x ? go(x, l.env, l.ov) : undefined];
        }));
      }
      case "call": {
        if (f.f.k === "member" && f.f.p === "bind") { const cs = go(f.f.o); return cs?.map(c => ({ ...c, skip: -1, extra: [...(c.extra ?? []), { es: f.args.slice(1), env, ov }] })); }
        const cs = go(f.f); if (!cs) return undefined;
        return all(cs.map(c => { const sc = this.callScope(c, this.givenBy(c, f.args, env, ov)); return all((sc.tail ? [sc.tail] : this.stmtReturns(sc.stmts!, sc.env, sc.ov)).map(r => go(r, sc.env, sc.ov))); }));
      }
      default: return undefined;
    }
  }
  /** The lists and records written out that an expression may be: itself, through the names and the arms of a choice. */
  private litsOf(e: Expr, env: Env, ov: Ov | undefined, depth: number): { e: Extract<Expr, { k: "rec" | "arr" }>; env: Env; ov?: Ov }[] | undefined {
    if (depth > 48) return undefined;
    switch (e.k) {
      case "rec": case "arr": return [{ e, env, ov }];
      case "peek": case "latest": return this.litsOf(e.e, env, ov, depth + 1);
      case "if": { const a = this.litsOf(e.t, env, ov, depth + 1), b = this.litsOf(e.f, env, ov, depth + 1); return a && b ? [...a, ...b] : undefined; }
      case "id": {
        // (a list something was put into since is no longer what was written)
        if (ov?.has(e.name)) { const b = ov.get(e.name); return b && "e" in b && !b.row && !(b.adds && b.e.k !== "rec") ? this.litsOf(b.e, b.env, b.ov, depth + 1) : undefined; }
        const s = env.lookup(e.name);
        return s && (s.kind === "eq" || s.kind === "value") && s.val && !s.rowOf && !s.turnOf && !(s.adds && s.val.e.k !== "rec") && s.foreign === undefined ? this.litsOf(s.val.e, s.val.env, undefined, depth + 1) : undefined;
      }
      default: return undefined;
    }
  }
  /** What a call gives each parameter of a callee: the argument in its position, or — where the positions are not
   *  written (a spread, `.apply`, `.bind`) — whatever any of them holds. */
  private givenBy(c: Callee, args: Expr[], env: Env, ov: Ov | undefined): (i: number) => OvEntry {
    if (c.skip === -1 || args.some(a => a.k === "spread")) { const any: OvEntry = { smear: [{ es: args, env, ov }, ...(c.extra ?? [])] }; return () => any; }
    const k = c.skip ?? 0; return i => { const a = args[i + k]; return a ? { e: a, env, ov } : null; };
  }
  /** A callee's body, with its parameters bound to what a call gives them. */
  private callScope(c: Callee, given: (i: number) => OvEntry): { env: Env; ov: Ov; tail?: Expr; stmts?: Stmt[] } {
    if (c.fn) { const ov: Ov = new Map(c.ov ?? []); c.fn.params.forEach((p, i) => ov.set(p, given(i))); return c.fn.stmts ? { env: c.env, ov, stmts: c.fn.stmts } : { env: c.env, ov, tail: c.fn.body }; }
    const ov: Ov = new Map();
    if (c.decl) {
      const d = c.decl.fnDecl!; d.params.forEach((p, i) => ov.set(p.name, given(i)));
      for (const x of d.decls) { if (x.k === "eq") ov.set(x.name, { e: x.e, env: c.env, ov }); else if (x.k === "source") ov.set(x.name, { os: [{ at: [], root: c.decl, path: [x.name], src: true, as: `the source ${x.name} of ${c.decl.name}(…)` }] }); else if ("name" in x && typeof x.name === "string") ov.set(x.name, null); }
      return { env: c.env, ov, tail: d.tail };
    }
    const a = c.act!.actionDecl!; a.params.forEach((p, i) => ov.set(p, given(i))); return { env: c.env, ov, stmts: a.body };
  }
  /** What a callee answers, read with what a call gives it. A function met again while it is being read (it calls
   *  itself, or is given its own answer) answers what anything it mentions holds. */
  private returnOrigins(c: Callee, given: (i: number) => OvEntry, depth: number): Origin[] {
    const key: object = c.fn ?? c.decl ?? c.act!, n = this.originBusy.get(key) ?? 0;
    if (n >= 4) return [];
    const sc = this.callScope(c, given);
    this.originBusy.set(key, n + 1);
    try {
      if (n >= 2 || depth > 40) { const names = new Set<string>(); if (sc.tail) freeNames(sc.tail, new Set(), names); else freeNamesStmts(sc.stmts!, new Set(), names); for (const p of sc.ov.keys()) names.add(p); return oSmear([...names].flatMap(x => this.nameOrigins(x.startsWith("pre:") ? x.slice(4) : x, sc.env, sc.ov, depth + 1))); }
      return (sc.tail ? [sc.tail] : this.stmtReturns(sc.stmts!, sc.env, sc.ov)).flatMap(r => this.origins(r, sc.env, sc.ov, depth + 1));
    } finally { if (n) this.originBusy.set(key, n); else this.originBusy.delete(key); }
  }
  /** A statement body's names, bound in `ov` (each `let` with what the body puts into it), and what it answers. */
  private stmtReturns(ss: Stmt[], env: Env, ov: Ov): Expr[] {
    const adds = new Map<string, OvAdd[]>(); this.collectAdds(ss, env, ov, adds);
    // (a parameter the body puts things into holds them too: `reduce((acc, t) => { acc.push(t); return acc }, [])`)
    for (const [n, as] of adds) if (ov.has(n) && ov.get(n) !== null) { const prev = this.nameOrigins(n, env, ov, 0), more = as.flatMap(a => oWrap(this.origins(a.e, a.env, a.ov, 0), O_SOME)); ov.set(n, { os: [...prev, ...more] }); }
    const rets: Expr[] = [];
    const walk = (list: Stmt[]): void => { for (const st of list) switch (st.k) {
      case "let": { const a = adds.get(st.name); ov.set(st.name, { e: st.e, env, ov, ...(a ? { adds: a } : {}) }); break; }
      case "for": ov.set(st.name, { e: st.e, env, ov, row: true }); walk(st.body); break;
      case "sif": walk(st.t); walk(st.f); break;
      case "try": walk(st.body); if (st.handler) { if (st.catchName) ov.set(st.catchName, null); walk(st.handler); } if (st.fin) walk(st.fin); break;
      case "action": walk(st.body); break;
      case "return": if (st.e) rets.push(st.e); break;
    } };
    walk(ss); return rets;
  }
  /** What the statements put into the names they are given by a method that adds (`xs.push(row)`, `m.set(k, row)`): each
   *  argument, with the names bound between here and there — a loop's turn, a `let`, a callback's parameters (which may
   *  be handed whatever the call they are written in holds). */
  private collectAdds(ss: Stmt[], env: Env, ov: Ov | undefined, out: Map<string, OvAdd[]>, onWrite?: (s: Extract<Stmt, { k: "write" | "optimistic" }>, ov: Ov | undefined) => void): void {
    type In = Set<string>;   // the names bound since the scan began: one of them is not the name the scan is asked about
    const with_ = (b: In, n: string): In => new Set(b).add(n);
    const ex = (x: Expr, o: Ov | undefined, b: In): void => {
      if (x.k === "serverfn" || x.k === "draft") return;
      if (x.k === "fn") { const o2: Ov = new Map(o ?? []); let b2 = b; for (const p of x.params) { o2.set(p, null); b2 = with_(b2, p); } if (x.stmts) st(x.stmts, o2, b2); else ex(x.body, o2, b2); return; }
      if (x.k === "call") {
        if (x.f.k === "member" && ADDERS.has(x.f.p)) { const r = staticRoot(x.f.o); if (r !== undefined && !b.has(r)) for (const a of x.args) { const l = out.get(r); const add = { e: a.k === "spread" ? a.e : a, env, ov: o }; if (l) l.push(add); else out.set(r, [add]); } }
        const recv = x.f.k === "member" || x.f.k === "index" ? [x.f.o] : [];
        ex(x.f, o, b);
        for (const a of x.args) {
          if (a.k !== "fn") { ex(a, o, b); continue; }
          const o2: Ov = new Map(o ?? []); let b2 = b; const es = [...recv, ...x.args.filter(y => y !== a && y.k !== "fn")];
          const ks = x.f.k === "member" && DRAFT_CALLBACKS.has(x.f.p) ? (x.f.p === "reduce" || x.f.p === "reduceRight" ? [1] : x.f.p === "sort" || x.f.p === "toSorted" ? [0, 1] : [0]) : [];   // an Array's calling method hands the row
          a.params.forEach((p, j) => { o2.set(p, ks.includes(j) ? { e: (x.f as { o: Expr }).o, env, ov: o, row: true } : { smear: [{ es, env, ov: o }] }); b2 = with_(b2, p); });
          if (a.stmts) st(a.stmts, o2, b2); else ex(a.body, o2, b2);
        }
        return;
      }
      for (const y of subExprs(x)) ex(y, o, b);
    };
    const st = (list: Stmt[], o0: Ov | undefined, b0: In): void => {
      let o = o0, b = b0;
      for (const s of list) switch (s.k) {
        case "let": { ex(s.e, o, b); const o2: Ov = new Map(o ?? []); o2.set(s.name, { e: s.e, env, ov: o }); o = o2; b = with_(b, s.name); break; }
        case "for": { ex(s.e, o, b); const o2: Ov = new Map(o ?? []); o2.set(s.name, { e: s.e, env, ov: o, row: true }); st(s.body, o2, with_(b, s.name)); break; }
        case "write": case "optimistic": for (const p of s.target.path) if (typeof p !== "string") ex(p, o, b); ex(s.e, o, b); onWrite?.(s, o); break;
        case "expr": case "throw": ex(s.e, o, b); break;
        case "return": if (s.e) ex(s.e, o, b); break;
        case "sif": ex(s.c, o, b); st(s.t, o, b); st(s.f, o, b); break;
        case "try": st(s.body, o, b); if (s.handler) { if (s.catchName) st(s.handler, new Map(o ?? []).set(s.catchName, null), with_(b, s.catchName)); else st(s.handler, o, b); } if (s.fin) st(s.fin, o, b); break;
        case "action": st(s.body, o, b); break;
      }
    };
    st(ss, ov, new Set());
  }
  /** W-1a: whether what a place of the state holds is a list, by the type written at its root or by what the root was
   *  first given, written out; `other`: it is said, and is none. undefined: nothing says. */
  private shapeOf(o: Origin): "list" | "prim" | "other" | undefined {
    if (o.any || o.src || o.own) return undefined;
    type Sh = "list" | "prim" | "other" | undefined;
    const r = o.root, al = (t: string) => this.types.get(t.trim()) ?? t, open = (t: string) => { const c = tyClean(t); return c === "any" || c === "unknown"; };
    const one = (xs: Sh[]): Sh => xs.length && xs.every(x => x === xs[0]) ? xs[0] : undefined;
    let path = o.path; const exAt = o.ex && o.pair && o.pair[0] === o.ex.i ? o.pair[1] - (o.tuple ? 1 : 0) : -1, not = (i: number, k: string) => i === exAt && o.ex!.keys.includes(k);
    if (o.js) { const k = this.statePart(r); if (o.tuple) { if (k === undefined || path[0] !== k) return undefined; path = path.slice(1); } }
    const byType = (ty: string, i: number): Sh => {
      const t = al(ty); if (open(t)) return undefined;
      if (i === path.length) return tyList(t) ? "list" : tyScalar(t) ? "prim" : "other";
      const k = path[i];
      if (tyList(t)) { const n = tyStep(t, "elem"); return n === undefined ? undefined : byType(n, i + 1); }
      if (oKey(k)) { const n = tyStep(t, { field: k }); return n === undefined ? undefined : byType(n, i + 1); }
      const fs = tyFields(t)?.filter(f => !not(i, f[0])); return fs?.length ? one(fs.map(f => byType(f[1], i + 1))) : undefined;   // a key that is not written out: every field alike, or nothing is said
    };
    const byLit = (x: Expr | undefined, i: number): Sh => {
      if (!x) return undefined;
      if (i === path.length) return x.k === "arr" ? "list" : x.k === "tpl" || (x.k === "lit" && x.v !== null && x.v !== undefined) ? "prim" : x.k === "rec" || x.k === "fn" ? "other" : undefined;
      const k = path[i];
      if (x.k === "rec") { if (x.fields.some(f => "spread" in f)) return undefined; return oKey(k) ? byLit(recField(x.fields, k), i + 1) : one(x.fields.filter(f => !not(i, (f as { key: string }).key)).map(f => byLit((f as { v: Expr }).v, i + 1))); }
      if (x.k === "arr") { if (!x.items.length || x.items.some(y => y.k === "spread")) return undefined; return oKey(k) && /^\d+$/.test(k) && Number(k) < x.items.length ? byLit(x.items[Number(k)], i + 1) : one(x.items.map(y => byLit(y, i + 1))); }
      return undefined;
    };
    if (o.js) return byLit(this.storeLit(r), 0);
    const ty: string | undefined = r.kind === "props" ? this.propsTy.get(r.region) : r.kind === "source" || r.kind === "eq" ? r.made?.ty : undefined;
    if (ty !== undefined) return byType(ty, 0);
    return byLit(r.kind === "source" || r.kind === "eq" ? r.made?.e : undefined, 0);
  }
  private placeText(o: Origin): string {
    const base = o.as ?? (o.root.kind === "source" ? `the source ${o.root.name}` : o.root.kind === "props" ? `a prop of ${o.root.name}` : `the equation ${o.root.name}`);
    return o.row ? `a row of ${base}` : base;
  }
  /** W-1a: `e`, about to be changed where it stands, is the state's. What a source holds is refused unless something
   *  says it is no list (default-deny: a source holds data, and data has no other method of these names); what a prop
   *  or an equation holds is refused where something says it is one (it may be a JavaScript object with a method of
   *  that name — `router.push("/a")`). `unsaid`: refused for what nothing says the shape of (N5's message). */
  private inPlace(e: Expr, env: Env): { what: string; unsaid?: true } | undefined {
    const hits = this.origins(e, env).filter(x => !x.at.length && !x.js && !x.own); if (!hits.length) return undefined;
    const shapes = hits.map(h => this.shapeOf(h)), text = (n: number) => this.placeText(hits[0].as !== undefined && hits[0].root.kind === "eq" ? hits[0] : hits[n]);
    const i = shapes.indexOf("list");
    if (i >= 0 || this.isList(e, env)) return { what: text(Math.max(i, 0)) };
    if (this.unsaid(e, env)) return { what: text(0), unsaid: true };
    const j = hits.findIndex((h, n) => (h.src || h.root.kind === "source") && shapes[n] === undefined);
    return j >= 0 ? { what: text(j) } : undefined;
  }
  /** W-1a (2026-11-30): the parameters a closure changes in place, each with the call that does — as `mutatedParams` reads
   *  a fn of the module: a mutating method on a path of the parameter, or of a name its body binds to one. */
  private closureMutates(f: Extract<Expr, { k: "fn" }>, env: Env, seen: Set<object> = new Set()): Mut[] {
    if (seen.has(f)) return []; seen.add(f);
    try { return this.mutatesIn(f.params, f.stmts ?? f.body, env, seen, []); } finally { seen.delete(f); }
  }
  /** W-1a: the parameters a body changes in place, with the call that does and the path below the parameter that is
   *  changed (`(r) => { r.tags.push(x) }`: `tags`) — a mutating method on a path of the parameter, of a name the body
   *  binds to one (a `let`, a turn of a loop over one, an equation of a fn), or a fn or a closure of the module given a
   *  path of it where that one changes its own. Closures in the body are read too (they may run during the call). */
  private mutatesIn(params: string[], body: unknown, env: Env, seen: Set<object>, eqs: [string, Expr][]): Mut[] {
    type Ch = { i: number; path: (string | undefined)[] };
    const alias = new Map<string, Ch>(); params.forEach((p, i) => alias.set(p, { i, path: [] }));
    const chain = (x: Expr): Ch | undefined => x.k === "id" ? alias.get(x.name) : x.k === "member" ? (c => c && { i: c.i, path: [...c.path, x.p] })(chain(x.o)) : x.k === "index" ? (c => c && { i: c.i, path: [...c.path, litKey(x.i)] })(chain(x.o)) : undefined;
    for (let more = true; more;) { more = false; for (const [n, e] of eqs) if (!alias.has(n)) { const c = chain(e); if (c) { alias.set(n, c); more = true; } } }
    const out: Mut[] = []; const add = (c: Ch, how: string, below: (string | undefined)[] = []) => { const path = [...c.path, ...below]; if (!out.some(m => m[0] === c.i && m[2].join("\u0001") === path.join("\u0001"))) out.push([c.i, how, path]); };
    const go = (x: unknown): void => {
      if (!x || typeof x !== "object") return; if (Array.isArray(x)) { x.forEach(go); return; }
      const o = x as Expr | Stmt;
      if (o.k === "let" || o.k === "for") { const c = chain(o.e); if (c && !alias.has(o.name)) alias.set(o.name, o.k === "for" ? { i: c.i, path: [...c.path, undefined] } : c); }
      if (o.k === "call") {
        if (o.f.k === "member" && ARRAY_MUTATORS.has(o.f.p)) { const c = chain(o.f.o); if (c) add(c, `${show(o.f)}(…)`); }
        if (o.f.k === "id" && !alias.has(o.f.name)) {
          const g = env.lookup(o.f.name);
          const ms = g?.kind === "fn" && g.fnDecl && g.declEnv ? this.mutatedParams(g, seen as Set<Sym>) : g && (g.kind === "eq" || g.kind === "value") && g.val?.e.k === "fn" ? this.closureMutates(g.val.e, g.val.env, seen) : [];
          for (const [j, how, below] of ms) { const a = o.args[j], c = a && chain(a); if (c) add(c, how, below); }
        }
      }
      for (const v of Object.values(o)) if (v && typeof v === "object") go(v);
    };
    go(body);
    return out;
  }
  /** MO-10b: a function field whose declared type answers nothing — `() => void`, or a promise of nothing — read off a
   *  declared JS result, a component's props or what a context provides: it is called for what it does. */
  /** MO-8t (2026-11-25): a method, one step from an import that is io — an undeclared one (R-io-4), or a declared `fn` —
   *  with no row of its own: it is io as its object is. (A declared value's method is read by its type; a `pure` import's
   *  is pure; one with a row is that row's fn, by the name the loader gave it.) Through another name of the import it is
   *  the same method, and its row is read (2026-11-24): `t = toast`, `{ success } = t`, a field of a record written here. */
  private ioMember(f: Expr, env: Env, depth = 0): string | undefined {
    if (depth > 32) return undefined;
    if (f.k === "id") { const s = env.lookup(f.name); return s && (s.kind === "eq" || s.kind === "value") && !s.io && s.val && !s.rowOf ? this.ioMember(s.val.e, s.val.env, depth + 1) : undefined; }
    if (f.k !== "member") return undefined;
    const r = this.importOf(f.o, env); if (!r) return undefined;
    const row = r.env.lookup(`${r.s.name}.${f.p}`);
    return (row ? row.io : r.s.io) ? r.s.name : undefined;
  }
  /** M-1 (re-check 11): how IO_IN_REACTIVE's MO-8t message says an io import's method only reads, written so it pastes —
   *  over a draft, or with no declaration, the import with \`pure\` (a class's static, \`DateTime.fromISO\`, has no row of its
   *  own to write), and over a draft's class row \`extend pure class X\` too; a project's own class row, \`export pure class\`;
   *  otherwise a row of the object's method. The crate's \`member_fix\`. */
  private memberFix(f: Expr, env: Env, of: string): string {
    const r = f.k === "member" ? this.importOf(f.o, env) : undefined, s = r?.s, ia = s?.importAs;
    if (!s || !ia || ia.name.includes(".")) return `its declaration says so, \`export pure fn ${of}.<method>(…)\``;
    const imp = ia.name === "default" ? `import pure ${ia.alias} from ${JSON.stringify(ia.from)}` : ia.name === ia.alias ? `import pure { ${ia.name} } from ${JSON.stringify(ia.from)}` : `import pure { ${ia.name} as ${ia.alias} } from ${JSON.stringify(ia.from)}`;
    const at = ia.name === "default" ? `\`${imp}\`, in place of its import` : `\`${imp}\`, with ${ia.alias} taken out of the import that names it`;
    if (s.generated !== undefined) return `say so at the import, ${at}${s.ctorRow ? `, or over the draft, in rx-types/${s.generated}.d.rx, \`extend pure class ${ia.name}\`` : ""}`;
    if (s.undeclared !== undefined) return `say so at the import, ${at}`;
    return s.ctorRow ? `its row says so, \`export pure class ${ia.name}(…)\`` : `its declaration says so, \`export pure fn ${of}.<method>(…)\``;
  }
  /** The import `e` is, as far as the names and the records written here say. */
  private importOf(e: Expr, env: Env, depth = 0): { s: Sym; env: Env } | undefined {
    if (depth > 32) return undefined;
    if (e.k === "peek") return this.importOf(e.e, env, depth + 1);
    if (e.k === "id") { const s = env.lookup(e.name); return s?.kind === "import" ? { s, env } : s && (s.kind === "eq" || s.kind === "value") && s.val && !s.rowOf ? this.importOf(s.val.e, s.val.env, depth + 1) : undefined; }
    if (e.k !== "member" || e.o.k !== "id") return undefined;
    const s = env.lookup(e.o.name); if (!s || (s.kind !== "eq" && s.kind !== "value") || s.val?.e.k !== "rec") return undefined;
    const f = s.val.e.fields.findLast(f => "spread" in f || f.key === e.p);
    return f && !("spread" in f) ? this.importOf(f.v, s.val.env, depth + 1) : undefined;
  }
  /** MO-10b (2026-11-26): what is called is a field or an item — or a name bound to one (`{ write } = makeClipboard()`),
   *  not one that is io by its own binding already. */
  private declaredCallee(f: Expr, env: Env): boolean {
    if (f.k === "member" || f.k === "index") return true; if (f.k !== "id") return false;
    const s = env.lookup(f.name); return !!s && !s.io && (s.kind === "eq" || s.kind === "value");
  }
  /** MO-8y, MO-10f (2026-11-29): a member called on a JS result whose fields hold or fail and whose type the row names and
   *  does not write out (an `extend` row's words on a drafted row): the result's name, and the member's. */
  private unwrittenMethod(f: Expr, env: Env): [string, string] | undefined {
    if (f.k !== "member" || f.o.k !== "id") return undefined;
    const s = env.lookup(f.o.name);
    // (a member every object has is said as what it is, RESULT_AS_VALUE)
    return s && s.foreign !== undefined && s.kind !== "fn" && !OBJECT_MEMBERS.has(f.p) && (s.unwritten || s.ioFields?.includes(f.p)) ? [f.o.name, f.p] : undefined;
  }
  private voidMethod(f: Expr, env: Env): boolean {
    if (!this.declaredCallee(f, env)) return false;
    const t = this.declTy(f, env); if (t !== undefined && tyIo(t)) return true;
    const r = t === undefined ? undefined : tyStep(t, "call");
    return r !== undefined && (tyClean(r) === "void" || tyClean(r) === "Promise<void>");
  }
  /** (2026-12-01, the sixth review's N6-10, a04) a function part that is io because a generated draft marks it so — the
   *  package and the fn whose call answered it (`t = translator(…)`, `t(…)`), where its type answers a value. */
  private draftedIo(f: Expr, env: Env): [string, string] | undefined {
    const t = this.declTy(f, env); if (t === undefined || !tyIo(t)) return undefined;
    const r0 = tyStep(t, "call"); if (r0 !== undefined && (tyClean(r0) === "void" || tyClean(r0) === "Promise<void>")) return undefined;
    let x: { e: Expr; env: Env } = { e: f, env };
    for (let i = 0; i < 32 && x.e.k === "id"; i++) { const sy = x.env.lookup(x.e.name); const v = sy && (sy.kind === "eq" || sy.kind === "value") ? sy.val : undefined; if (!v) break; x = v; }
    let r = x.e; for (;;) { if (r.k === "call") r = r.f; else if (r.k === "member" || r.k === "index") r = r.o; else break; }
    if (r.k !== "id") return undefined;
    const g = x.env.lookup(r.name)?.generated; return g !== undefined ? [g, r.name] : undefined;
  }
  /** MO-10b (2026-11-22): a function field whose declared type answers a promise (`mutate: (v) => Promise<T>`, `refetch`):
   *  calling it starts work. Not awaited in reactive scope, nothing waits for that work and the view is handed a promise. */
  private awaited = new WeakSet<Expr>();
  /** (2026-12-01, the sixth review's a08) the components given to an io call refused in reactive scope: the call and its
   *  line — what is above such a component is not followed, and CONTEXT_NOT_FOUND says why */
  private ioComps = new Map<string, [string, number]>();
  /** Round D2 (2026-12-02): the components a declared JS factory with no `nests(…)` is given in a record's list: the factory,
   *  its line, the row to paste (compiler/src/check.rs `unnested`, nests.rs). */
  private unnested = new Map<string, [string, number, string]>();
  /** Round D2: for a declared JS fn with no `nests(…)` given a tree of records (a record with a component field and a list
   *  field), the row that nests the list in the component (MO-11i) and the components in such a list (compiler/src/nests.rs `nests_fix`). */
  private nestsFix(f: string, args: Expr[], env: Env): [string, string[]] | undefined {
    const s = env.lookup(f), ia = s?.importAs; if (!s || !ia) return undefined;
    const isComp = (e: Expr) => e.k === "id" && env.lookup(e.name)?.kind === "comp";
    const pair = (e: Expr): [string, string] | undefined => {
      switch (e.k) {
        case "rec": {
          const comp = e.fields.find(x => !("spread" in x) && isComp(x.v)), list = e.fields.find(x => !("spread" in x) && x.v.k === "arr");
          if (comp && list && !("spread" in comp) && !("spread" in list)) return [list.key, comp.key];
          for (const x of e.fields) { const p = pair("spread" in x ? x.spread : x.v); if (p) return p; } return undefined;
        }
        case "arr": for (const x of e.items) { const p = pair(x); if (p) return p; } return undefined;
        case "call": for (const x of e.args) { const p = pair(x); if (p) return p; } return undefined;
        case "spread": return pair(e.e);
        default: return undefined;
      }
    };
    let kv: [string, string] | undefined; for (const a of args) if ((kv = pair(a))) break; if (!kv) return undefined;
    const [kids, inside] = kv, comps: string[] = [];
    const all = (e: Expr): void => { switch (e.k) { case "id": if (isComp(e) && !comps.includes(e.name)) comps.push(e.name); return; case "rec": for (const x of e.fields) all("spread" in x ? x.spread : x.v); return; case "arr": e.items.forEach(all); return; case "call": e.args.forEach(all); return; case "spread": all(e.e); return; default: return; } };
    const under = (e: Expr): void => { switch (e.k) { case "rec": for (const x of e.fields) { if ("spread" in x) under(x.spread); else if (x.key === kids) all(x.v); else under(x.v); } return; case "arr": e.items.forEach(under); return; case "call": e.args.forEach(under); return; case "spread": under(e.e); return; default: return; } };
    args.forEach(under);
    const words = `nests(${kids} in ${inside})`;
    return [s.extended !== undefined ? mergedRowSay(s, { tail: words }) ?? `\`${words}\` at the end of its \`extend\` row in rx-types/${s.extended}.d.rx (\`extend fn ${ia.name} … ${words}\`, MO-8y)` : /^[./]/.test(ia.from) ? `\`${words}\` on ${ia.name}'s row in ${s.declaredIn?.split("/").pop() ?? `${ia.from}'s declaration`}` : `\`extend fn ${ia.name} ${words}\` in rx-types/${ia.from}.d.rx (MO-8y)`, comps];
  }
  /** Round D2: what UNHANDLED_FAILURE adds where the reader is in a component of `unnested` (compiler/src/nests.rs `nests_hint`). */
  private nestsHint(what: string): string {
    const c = /\(in <([^>]+)>\)/.exec(what)?.[1], u = c !== undefined ? this.unnested.get(c) : undefined; if (!u) return "";
    const [f, line, fix] = u;
    return ` — or, where the boundary is in a component around <${c}> in the records given to ${f}(…) (line ${line}): ${f}'s row says nothing of where JavaScript renders them, so <${c}> is checked where what ${f} answers is applied (MO-11f); if ${f} renders each record's list among its component's children, say so: ${fix}`;
  }
  private promiseMethod(f: Expr, env: Env): boolean {
    if (!this.declaredCallee(f, env)) return false;
    const t = this.declTy(f, env); const r = t === undefined ? undefined : tyStep(t, "call");
    return r !== undefined && tyClean(r).startsWith("Promise<");
  }
  /** R-io-3, CN-1b: whether what a void function field names is an action, as far as this module says: the field of a
   *  context every provision of which, in this module, gives it a name declared by `action`. Solid's runtime names that
   *  call `ACTION_CALLED_IN_OWNED_SCOPE`; any other io is `IO_IN_REACTIVE`. */
  private provided = new Map<string, Expr[]>();
  private actionNames = new Set<string>();
  private providedAction(f: Expr, env: Env): boolean {
    if (f.k !== "member" && f.k !== "index") return false;
    const field = f.k === "member" ? f.p : litKey(f.i); if (field === undefined) return false;
    let x: { e: Expr; env: Env } = { e: f.o, env };                                          // a name's expression, through the equations and locals that name it (`c = use cart`)
    for (let i = 0; i < 32 && x.e.k === "id"; i++) { const sy = x.env.lookup(x.e.name); const v = sy && (sy.kind === "eq" || sy.kind === "value") ? sy.val : undefined; if (!v) break; x = v; }
    if (x.e.k !== "use") return false;
    const ps = this.provided.get(x.e.name);
    return !!ps?.length && ps.every(e => { const v = e.k === "rec" ? recField(e.fields, field) : undefined; return v?.k === "id" && this.actionNames.has(v.name); });
  }
  /** R-io-3 (2026-11-24): the parts of a value that are actions, as paths ("": the value itself) — carrying an action is not
   *  a call, and the value's type carries the row: through the names and the fns it goes by, as far as their literals say. */
  private partsMemo = new Map<Sym, Set<string>>(); private closureMemo = new Map<Sym, Set<string>>();
  /** SC-4b (2026-11-26): a handler the component is given — `props.onPick`, `props.ref`, the same read off a rest or a copy
   *  of its props. Its closure was written in imperative scope where the component is applied (SC-4), so inside the
   *  component it is io: given on to what takes a handler, or called from imperative scope. */
  private handlerProp(e: Expr, env: Env): boolean {
    const k = e.k === "member" ? e.p : e.k === "index" ? litKey(e.i) : undefined; if (k === undefined || !isHandler(k)) return false;
    if (tyAnswersValue(this.declTy(e, env))) return false;                                    // typed as a function called for what it answers: pure, no handler
    const of = (o: Expr, en: Env, depth: number): boolean => {
      if (depth > 16) return false;
      switch (o.k) {
        case "id": { const s = en.lookup(o.name); return !!s && (s.kind === "props" || ((s.kind === "eq" || s.kind === "value") && !!s.val && !s.rowOf && of(s.val.e, s.val.env, depth + 1))); }
        case "omit": return !o.keys.includes(k) && of(o.e, en, depth + 1);
        case "peek": return of(o.e, en, depth + 1);
        case "if": return of(o.t, en, depth + 1) || of(o.f, en, depth + 1);
        case "bin": return (o.op === "??" || o.op === "||" || o.op === "&&") && ((o.op !== "&&" && of(o.l, en, depth + 1)) || of(o.r, en, depth + 1));
        case "rec": { const f = o.fields.findLast(f => "spread" in f || f.key === k); return !!f && "spread" in f && of(f.spread, en, depth + 1); }
        default: return false;
      }
    };
    return of((e as { o: Expr }).o, env, 0);
  }
  /** …`cl`: the parts that are a statement closure written as an item or a field (B3), and nothing else (step 4).
   *  R-io-3d (2026-11-27): the fact follows the value through every form. A form the checker reads gives the paths (a
   *  name, a field, an item, a literal, a choice, `??`, a list's methods that answer its items, a closure's answer `()`);
   *  any other form — a call of a fn with what it was given, a method that is in no list, a closure handed arguments —
   *  gives `?`: the value holds, somewhere, whatever it was made from. Only what the module's text does not make is left
   *  to its declaration (`opaque`). */
  private actionParts(e: Expr, env: Env, cl = false): Set<string> {
    const out = new Set<string>();
    const m2 = this.m2; const go = (x: Expr) => this.actionParts(x, env, cl); const memo = m2 ? this.callerMemo : cl ? this.closureMemo : this.partsMemo;
    // a form that is not read: the value holds, somewhere, what these hold (a caller keeps what it calls)
    const deep = (...sets: Iterable<string>[]) => { for (const ps of sets) for (const q of ps) { if (!m2) out.add("?"); else { const i = q.split(".").indexOf("!"); if (i >= 0) out.add(deepCut(`?.${q.split(".").slice(i).join(".")}`)); } } return out; };
    const leaf = (calls: Iterable<string>) => { for (const q of calls) out.add(deepCut(callerPath(q))); return out; };
    const named = (s: Sym, v: { e?: Expr; env?: Env }): Set<string> => { const m = memo.get(s); if (m) return new Set(m); memo.set(s, out); if (!v.e || !v.env) return out; const r = this.actionParts(v.e, v.env, cl); memo.set(s, r); return new Set(r); };   // one being read by itself adds nothing
    const add = (ps: Iterable<string>, pre = "") => { for (const p of [...ps]) out.add(joinPath(pre, p)); return out; };
    const put = (k: string, v: Expr) => { for (const p of [...out]) if (p === k || p.startsWith(`${k}.`)) out.delete(p); const ps = go(v); if (k === "" || k.includes(".") || k.includes("!") || k === "?" || k === "*" || k === "()") deep(ps); else add(ps, k); };
    const sourced = (s: Sym, from: () => Set<string>): Set<string> => { const m = memo.get(s); if (m) return new Set(m); memo.set(s, new Set()); const r = from(); memo.set(s, r); return new Set(r); };
    switch (e.k) {
      case "id": {
        const s = env.lookup(e.name); if (!s) return out;
        if (m2) {
          if (s.kind === "fn") return leaf(this.fnCalled(s));                          // R-io-3e: a fn that calls what it is given, by its name
          if (s.callParts) return new Set(s.callParts);
        } else {
          if (!cl && s.kind === "action") return out.add("");
          if (!cl && s.actionParts) return new Set(s.actionParts); if (cl && s.clParts) return new Set(s.clParts);
        }
        { const of = cl ? undefined : s.itemSrc ?? s.rowOf; if (of) return sourced(s, () => partsAt(this.actionParts(of.e, of.env, cl), "*")); }   // W2: a row, or the parameter of a closure a calling method runs, holds what an item holds
        if ((s.kind === "eq" || s.kind === "value") && s.val) return named(s, s.val);
        if (s.givenAt) { const from = s.givenAt; return sourced(s, () => { for (const x of from) add(this.actionParts(x.e, x.env, cl)); return out; }); }
        if (s.kind === "value" && s.mayGet) { const from = s.mayGet; return sourced(s, () => deep(...from.map(x => this.actionParts(x.e, x.env, cl)))); }   // a closure's parameter: what the call beside it gives
        if (s.kind === "source" && !s.imported) return sourced(s, () => this.sourceParts(s, cl));   // R-io-3f: a source holds what it is given
        return out;
      }
      case "member": return !cl && !m2 && this.handlerProp(e, env) ? out.add("") : partsAt(go(e.o), e.p);   // SC-4b: a handler the component is given is io, as an action is
      case "index": return !cl && !m2 && this.handlerProp(e, env) ? out.add("") : partsAt(go(e.o), litKey(e.i) ?? null);
      case "rec": for (const f of e.fields) if ("spread" in f) add(go(f.spread)); else put(f.key, f.v); return out;
      case "arr": { let rest = false; for (const [i, x] of e.items.entries()) { if (x.k === "spread") { rest = true; add(partsAt(go(x.e), "*"), "*"); } else add(go(x), rest ? "*" : String(i)); } return out; }
      case "if": add(go(e.t)); return add(go(e.f));
      case "bin": if (e.op === "??" || e.op === "||" || e.op === "&&") for (const x of e.op === "&&" ? [e.r] : [e.l, e.r]) add(go(x)); return out;   // `h = props.onPick ?? other`
      case "peek": case "latest": case "spread": return go(e.e);
      case "await": add(go(e.e)); return e.init ? add(go(e.init)) : out;
      case "catch": add(go(e.e)); return add(go(e.alt));
      case "omit": for (const p of go(e.e)) if (!e.keys.includes(p.split(".")[0])) out.add(p); return out;
      case "draft": deep(go(e.seed)); for (const x of writtenIn(e.body)) deep(go(x)); return out;   // R-io-3f: and what its body writes into it
      case "fn": if (m2) { if (e.stmts) return out; leaf(this.closureCalled(e, env)); } return e.stmts ? out.add("") : add(this.actionParts(e.body, this.closureEnv(e, env), cl), "()");   // B3: a statement closure is io, as an action is; a closure of an expression answers what its body holds
      case "call": {
        const f = e.f, fs = f.k === "id" ? env.lookup(f.name) : undefined;
        if (fs?.kind === "fn") {                                           // a fn: what its result holds, and — a fn of `.rx` — what it was given, where its body can reach it
          add(m2 ? (fs.fnTail ? named(fs, { e: fs.fnTail, env: fs.fnEnv }) : fs.callParts ?? []) : fs.actionParts && !cl ? fs.actionParts : fs.fnTail ? named(fs, { e: fs.fnTail, env: fs.fnEnv }) : []);
          const gives = fs.foreign !== undefined ? [] : fs.fnDecl ? this.fnGives(fs.fnDecl) : e.args.map((_, i) => i);
          return deep(...gives.flatMap(i => e.args[i] !== undefined ? [go(e.args[i])] : []));
        }
        const m = f.k === "member" ? f.p : f.k === "id" && !fs && lang(env, f.name) === "fn" ? f.name : undefined;
        const o = f.k === "member" ? f.o : e.args[0], rest = f.k === "member" ? e.args : e.args.slice(1);
        if (m !== undefined && o && !(f.k === "member" && [...partsAt(go(o), m)].some(q => q === "" || q === "!" || q.startsWith("!.")))) {
          const items = () => partsAt(go(o), "*");
          if (ITEM_OF.has(m)) return items();
          if (SAME_ITEMS.has(m)) { const it = items(); add(it, "*"); if (m === "flat") add(partsAt(it, "*"), "*"); if (GIVEN_ITEMS.has(m)) for (const a of rest) { const ps = go(a); add(ps, "*"); add(partsAt(ps, "*"), "*"); } return out; }
          if (m === "map" || m === "flatMap") {
            const cb = rest[0]; if (!cb) return out;
            if (cb.k === "fn" && !cb.stmts) { const b = this.actionParts(cb.body, this.closureEnv(cb, env, [[...items()]], cl), cl); add(b, "*"); if (m === "flatMap") add(partsAt(b, "*"), "*"); return out; }
            add(partsAt(go(cb), "()"), "*"); return deep(items());
          }
          if (ANSWERS_PLAIN.has(m) || (f.k === "id" && scalar(m, false))) return out;
        }
        if (f.k === "id" && (!fs || this.opaque(f, env))) return out;         // the language's, JavaScript's, an action's: its declaration says
        add(partsAt(go(f), "()"));
        return this.opaque(f, env) ? out : deep(...e.args.map(go), [...go(f)].filter(q => q === "?" || q.startsWith("?.")), f.k === "member" ? go(f.o) : []);
      }
      default: return out;   // lit, tpl, un, pre, pending, throw, use, stylemap, serverfn: a primitive, or its declaration's
    }
  }
  /** A closure's body is read in a scope of its own: its parameters, with what they are given where that is known. */
  private closureEnv(e: Extract<Expr, { k: "fn" }>, env: Env, bind?: string[][], cl = false): Env {
    const inner = new Env(env, env.region);
    e.params.forEach((p, j) => inner.vars.set(p, { kind: "value", name: p, region: env.region, line: this.line, ...(bind?.[j]?.length ? (this.m2 ? { callParts: bind[j] } : cl ? { clParts: bind[j] } : { actionParts: bind[j] }) : {}) }));
    return inner;
  }
  /** R-io-3e (2026-11-27): a second fact follows a value as io does — where it holds a *caller*, a function that calls
   *  what it is given: an expression closure or a fn whose body calls a path of a parameter, read through every form
   *  `actionParts` reads (`m2`). `!` in a path: before it where the caller is, after it what it calls. */
  private m2 = false; private callerMemo = new Map<Sym, Set<string>>();
  /** …both facts, as a signature says them: the io parts, and the callers (`!`). */
  private heldParts(e: Expr, env: Env): string[] { return [...new Set([...this.ioParts(e, env), ...this.callerParts(e, env)])].sort(); }
  private callerParts(e: Expr, env: Env): Set<string> { const was = this.m2; this.m2 = true; try { return this.actionParts(e, env); } finally { this.m2 = was; } }
  private ioParts(e: Expr, env: Env): Set<string> { const was = this.m2; this.m2 = false; try { return this.actionParts(e, env); } finally { this.m2 = was; } }
  /** …what the callers a callee holds — the value itself, or somewhere in a value no form says the inside of — call. */
  private calleeCalls(f: Expr, env: Env): Set<string> {
    const out = new Set<string>(); if (this.opaque(f, env)) return out;
    const plain = f.k === "member" && plainMethod(f.p);
    for (const c of callersIn(this.callerParts(f, env))) if (c.at === "" || (c.at === "?" && !plain)) out.add(c.calls);
    return out;
  }
  /** …every path of any parameter a fn calls. */
  private fnCalled(g: Sym): Set<string> { const out = new Set<string>(); if (g.kind !== "fn" || g.foreign !== undefined) return out; (g.fnDecl?.params ?? g.params ?? []).forEach((_, j) => { for (const q of this.calledOf(g, j)) out.add(q); }); return out; }
  /** …and an expression closure: the paths its body calls, and those it gives to a caller of the scope around it. */
  private closureCalls = new Map<Expr, Set<string>>(); private closureStack = new Set<Expr>();
  private closureCalled(c: Extract<Expr, { k: "fn" }>, env: Env, i?: number): Set<string> {
    if (i === undefined) { const m = this.closureCalls.get(c); if (m) return m; }
    const out = new Set<string>(); if (c.stmts || this.closureStack.has(c)) return out;
    this.closureStack.add(c);
    const d = { params: c.params.map(name => ({ name })), decls: [], tail: c.body };
    for (const j of i === undefined ? c.params.map((_, j) => j) : [i]) for (const q of calledPaths(d, j, n => env.lookup(n)?.kind === "fn", (n, k) => this.calledOf(env.lookup(n), k), f => this.calleeCalls(f, env))) out.add(q);
    this.closureStack.delete(c);
    if (i === undefined && !this.closureStack.size) this.closureCalls.set(c, out);
    return out;
  }
  /** R-io-3f (2026-11-27): a source holds what it is given — its initializer, and every value written to it (W-5: only
   *  its own block writes it, so the module shows them all). A write of a function is applied (W-6): what it answers. */
  private actionArgs = new Map<Sym, { e: Expr; env: Env }[][]>();
  /** 06 ST-2d (Simplify S1): each call of an action of this module, and each `let` with the statements after it — what
   *  `aliasedState` reads */
  private letSites: { sym: Sym; rest: Stmt[] }[] = [];
  /** Where a kept value comes from: a source, the steps below it, and the `let` that named it first, where one did. (An
   *  action's parameter comes from none: the call gives it a copy, 06 AC-1j.) */
  private keptOrigin(x: Expr, env: Env, params: string[], depth: number): { src: Sym; xs: Step[]; via?: Sym } | undefined {
    const c = chain(x); if (!c) return undefined;
    const [n, steps] = c; if (params.includes(n) || depth > 4) return undefined;
    const s = env.lookup(n); if (!s) return undefined;
    if (s.kind === "source") return !s.imported && !s.jsDraft ? { src: s, xs: steps } : undefined;
    if (s.kind !== "value") return undefined;
    if (s.givenAt) return undefined;
    const row = s.rowOf ?? s.turnOf;   // (a `for`'s row: an item of the list it runs over)
    if (row) { const o = this.keptOrigin(row.e, row.env, [], depth + 1); return o && { src: o.src, xs: [...o.xs, { idx: true }, ...steps] }; }
    if (!s.val || !s.letOf) return undefined;
    const o = this.keptOrigin(s.val.e, s.val.env, [], depth + 1); if (!o) return undefined;
    return { src: o.src, xs: [...o.xs, ...steps], via: o.via ?? s };
  }
  /** Whether what a source born of no list or record holds is always a store's row: each value written into it is a row
   *  read from a source (`sel := xs[0]`, a `for`'s row) or no object. Its record is then a row wherever it is put (ST-2);
   *  one it was given otherwise (a copy, a literal, an argument) is its own object, which a list it is put in would change
   *  in place behind the source's back. The crate's `holds_rows`. */
  private holdsRows(k: Sym): boolean {
    const rowRead = (e: Expr, env: Env, params: string[]): boolean => {
      if (e.k === "lit" && (e.v === null || e.v === undefined) || e.k === "id" && e.name === "undefined") return true;
      if (e.k === "if") return rowRead(e.t, env, params) && rowRead(e.f, env, params);
      if (e.k === "bin" && (e.op === "??" || e.op === "||")) return rowRead(e.l, env, params) && rowRead(e.r, env, params);
      const o = this.keptOrigin(e, env, params, 0); return !!o && o.xs.some(x => "idx" in x);
    };
    return (this.srcWrites.get(k) ?? []).every(w => { if (w.path.length) return false; const [body, params] = written(w.e); return rowRead(body, w.env, params); });
  }
  /** Whether no value written into a source keeps another source's object (every write is fresh: a literal, a copy, an
   *  action's argument, no object). A keyed source written whole with what it holds reconciles the rows into its own (ST-4a):
   *  a row no store held is merged by its key, never taken (Solid's `merge`, the interpreter's `reconcile`), so nothing the
   *  keyed source writes later reaches it. The crate's `fresh_only`. */
  private freshOnly(k: Sym): boolean {
    return (this.srcWrites.get(k) ?? []).every(w => { const [body, params] = written(w.e), ks: Keep[] = []; keeps(body, true, false, ks);
      return ks.every(kp => {
        const o = this.keptOrigin(kp.src, w.env, params, 0); if (!o) return true;
        // (what is kept is no object: a leaf, or a record's fields that are leaves, `{ ...r }`)
        const obj = (x: AShape): boolean => x.k === "leaf" ? false : x.k === "opt" ? obj(x.inner) : true;
        const sh = step(this.srcShape(o.src), [...o.xs, ...kp.more]);
        return kp.kind.k === "fields" && sh.k === "rec" ? !sh.fields.some(([f, fsh]) => !(kp.kind as { set: string[] }).set.includes(f) && obj(fsh)) : !obj(sh);
      });
    });
  }
  /** A source's shape: its declared type (or its first value), and what its writes say. */
  private srcShape(k: Sym): AShape {
    let s: AShape = k.made ? (k.made.ty !== undefined ? shapeOfType(k.made.ty, this.types, 0, tyClean, tyScalar) : shapeOfValue(k.made.e)) : { k: "unknown" };
    for (const w of this.srcWrites.get(k) ?? []) s = addWrite(s, stepsOf(w.path), shapeOfValue(written(w.e)[0]));
    return s;
  }
  /** Whether what `xs` names of the source is kept whole: a list or a record, and not a row (a record reached through an
   *  index, ST-2's shared row; `row`: or one a source born of no list or record holds, put where an index leads). */
  private static keptWhole(s: AShape, xs: Step[], row: boolean): boolean { const bare = s.k === "opt" ? s.inner : s; return row || xs.some(x => "idx" in x) ? bare.k === "list" : structured(s); }
  /** A write that would show the keep through the other name: one of the source's below what is kept, or one of the
   *  target's below where it is put. `root`: the keep is the target's whole value (its root takes a copy of the list or
   *  record, and shares what it holds); otherwise the object itself is put there. Its text and line. */
  private keptShows(k: Sym, xs: Step[], t: Sym, pos: Step[], root: boolean, self: Expr): [string, number, boolean] | undefined {
    const keyed = (s: Sym) => s.rowKey !== undefined;
    // (a source born of no list or record holds what it is given as it is: its writes replace that, and change nothing it held)
    const kw: [Step[], string, number][] = [...(this.heldWhole(k) ? [] : this.srcWrites.get(k) ?? []).map(w => [stepsOf(w.path), keptPath(k.name, stepsOf(w.path)), w.line] as [Step[], string, number]), ...this.heldRows(k, [t])];
    const tw: [Step[], string, number][] = [...(this.srcWrites.get(t) ?? []).filter(w => w.e !== self).map(w => [stepsOf(w.path), keptPath(t.name, stepsOf(w.path)), w.line] as [Step[], string, number]), ...this.heldRows(t, [k])];
    // A write below what is kept, or below where it is put, reaches it; a keyed source's whole write is reconciled into it,
    // at every depth, in place, and reaches it only where a row of the same key comes with other values: the message
    // names one of the first kind wherever there is one.
    const kBelow = (ws: Step[]) => root ? meets(ws, xs) && ws.length >= xs.length + 2 : meets(ws, xs) && (ws.length > xs.length || !xs.length);
    const tBelow = (ws: Step[]) => root ? ws.length >= 2 : meets(ws, pos) && ws.length > pos.length;
    for (const [ws, wt, l] of kw) if (kBelow(ws)) return [wt, l, true];
    for (const [ws, wt, l] of tw) if (tBelow(ws)) return [wt, l, false];
    for (const [ws, wt, l] of kw) if (keyed(k) && !ws.length) return [wt, l, true];
    for (const [ws, wt, l] of tw) if (keyed(t) && !ws.length) return [wt, l, false];
    return undefined;
  }
  /** The writes another source makes into a row of `of` it holds (a row kept is shared, ST-2): each as a path of `of` (the
   *  row's own path, then the steps the write goes below where it was put), with its text and line. Where the row was put
   *  inside the written value, one step is taken for the place (`[…, r]`, `{ sel: r }`). The crate's `held_rows`. */
  private heldRows(of: Sym, except: Sym[]): [Step[], string, number][] {
    const out: [Step[], string, number][] = [];
    for (const [u, ws] of this.srcWrites) {
      if (u === of || except.includes(u) || u.imported || this.heldWhole(u)) continue;
      for (const w of ws) {
        const [body, params] = written(w.e), ks: Keep[] = []; keeps(body, true, false, ks);
        for (const kp of ks) {
          const o = this.keptOrigin(kp.src, w.env, params, 0); if (!o || o.src !== of) continue;
          const xsU = [...o.xs, ...kp.more]; if (!xsU.some(x => "idx" in x)) continue;
          const upos = stepsOf(w.path), extra = kp.top ? 0 : 1;
          for (const uw of ws) {
            const uws = stepsOf(uw.path);
            if (uws.length > upos.length + extra && JSON.stringify(uws.slice(0, upos.length)) === JSON.stringify(upos)) out.push([[...xsU, ...uws.slice(upos.length + extra)], keptPath(u.name, uws), uw.line]);
          }
        }
      }
    }
    return out;
  }
  /** The wholes a keep keeps of `k` (each a path from k's root: the keep's own, or one per field a spread record takes
   *  that is a whole), and the copy its text is replaced by. `tshape`: the target's shape where a keep is its whole value.
   *  `heldRow`: k is a source born of no list or record (06 ST-1: it holds what it is given as it is, and its own writes
   *  only replace that) and the keep is put where an index leads in the target — a record it holds is a row there.
   *  The crate's `kept_wholes`. */
  private keptWholes(kp: Keep, k: Sym, xs0: Step[], tshape: AShape | undefined, heldRow: boolean): [Step[][], string | undefined] {
    const xs = [...xs0, ...kp.more], text = this.srcOf(kp.x); let sh = step(this.srcShape(k), xs);
    if (kp.kind.k === "value") { if (tshape) sh = merge(sh, tshape); return Checker.keptWhole(sh, xs, heldRow) ? [[xs], copyText(text, sh, kp.paren, kp.depth)] : [[], undefined]; }
    // (a list's items, rows too, kept as a list: what a spread, `filter` or `slice` keeps is the list's rows, as the list
    // itself kept at a root is — `snap := [...todos]` is `snap := todos`)
    if (kp.kind.k === "items") return structured(sh) ? [[xs], copyText(text, { k: "list", item: sh }, kp.paren, kp.depth)] : [[], undefined];
    if (sh.k !== "rec") return [[], undefined];
    const paths: Step[][] = [], parts = [text];
    for (const [f, fsh] of sh.fields) {
      const p = [...xs, { field: f } as Step]; if (kp.kind.set.includes(f) || !Checker.keptWhole(fsh, p, heldRow)) continue;
      const c = copyText(ident(f) ? `${text}.${f}` : `${text}["${f}"]`, fsh, false, kp.depth); if (c !== undefined) parts.push(`${ident(f) ? f : `"${f}"`}: ${c}`);
      paths.push(p);
    }
    return [paths, parts.length > 1 ? parts.join(", ") : undefined];
  }
  /** What a message says is kept: the keep's text, a field of the record it spreads (`r.subs`), or the items of a list it
   *  spreads or filters. The crate's `kept_text`. */
  private keptText(kp: Keep, xs0: Step[], xs: Step[]): string {
    const text = this.srcOf(kp.x), last = xs[xs.length - 1];
    if (kp.kind.k === "items") return `the items of ${text} themselves, not copies`;
    return `${kp.kind.k === "fields" && last && "field" in last && xs.length === xs0.length + kp.more.length + 1 ? (ident(last.field) ? `${text}.${last.field}` : `${text}["${last.field}"]`) : text} itself, not a copy`;
  }
  /** The copy a fix writes: at the `let` that named the source first, or in place of `x` inside `whole` (its text). */
  private fixAt(via: Sym | undefined, k: Sym, whole: Expr, x: Expr, c: string | undefined, line: number): [string, string, number] | undefined {
    if (via) {
      const e2 = via.val?.e, c2 = e2 && chain(e2); if (!e2 || !c2) return undefined;
      const c = copyText(this.srcOf(e2), step(this.srcShape(k), c2[1]), false); if (c === undefined) return undefined;
      const sp = spanOf(e2); if (!sp || !this.src) return [c, this.srcOf(e2), via.line];
      const [nw, old] = unambiguous(this.src, via.line, sp[0], sp[1], c); return [nw, old, via.line];
    }
    if (c === undefined) return undefined;
    const ws0 = spanOf(whole), xsp = spanOf(x); if (!ws0 || !xsp) return undefined;
    if (!this.src) { const old = this.srcOf(whole), nw = replaced(old, ws0[0], xsp, c); return nw === undefined ? undefined : [nw, old, line]; }
    const ws = wholeSpan(this.src, ws0[0], ws0[1]), nw = replaced(this.src.slice(ws[0], ws[1]), ws[0], xsp, c); if (nw === undefined) return undefined;
    const [nw2, old] = unambiguous(this.src, line, ws[0], ws[1], nw); return [nw2, old, line];
  }
  /** 06 ST-2d (Simplify S1): `ALIASED_STATE`, an error — a keep of another source's whole list or record that a write would
   *  show through the other name, with the same write printed with a copy. The crate's `aliased_state`. */
  private aliasedState() {
    if (!this.src) return;
    const out: { line: number; at: [number, number] | undefined; msg: string }[] = [];
    for (const [t, ws] of this.srcWrites) for (const w of ws) {
      if (t.imported) continue;
      const [body, params] = written(w.e), ks: Keep[] = []; keeps(body, true, false, ks);
      const tsteps = stepsOf(w.path), line = w.line;
      const root = !w.path.length && !this.heldWhole(t), tn = keptPath(t.name, tsteps);
      for (const kp of ks) {
        const pos = kp.top ? tsteps : [...tsteps, { idx: true } as Step], tshape = kp.top ? step(this.srcShape(t), tsteps) : undefined;
        const o = this.keptOrigin(kp.src, w.env, params, 0); if (!o) continue;
        const { src: k, xs: xs0, via } = o;
        // (a keyed source written whole with what a source born of no list or record holds, there or as a row, and that one
        // only ever given fresh values: its rows are merged into the keyed source's own by key, at every depth, and nothing
        // is shared)
        if (k === t || root && t.rowKey !== undefined && this.heldWhole(k) && this.freshOnly(k)) continue;
        const heldRow = !!this.heldWhole(k) && this.holdsRows(k) && (kp.row || tsteps.some(x => "idx" in x));
        const [wholes, c] = this.keptWholes(kp, k, xs0, tshape, heldRow);
        let shown: [string, number, boolean] | undefined, xs: Step[] = [];
        for (const p of wholes) { shown = this.keptShows(k, p, t, pos, kp.top && root, w.e); if (shown) { xs = p; break; } }
        if (!shown) continue;
        const fix = this.fixAt(via, k, w.e, kp.x, c, line); if (!fix) continue;
        const [wt, wl, ofK] = shown, [nw, old, fl] = fix, what = ofK ? `what ${t.name} holds` : k.name;
        out.push({ line, at: spanOf(w.e), msg: `\`${tn} := …\` keeps ${this.keptText(kp, xs0, xs)}: a source's list or record is one object wherever it is kept (06 ST-2d), and \`${wt} := …\` (line ${wl}) changes ${what} too. Keep a copy: write \`${nw}\` in place of \`${old}\` (line ${fl})` });
      }
    }
    // a `let` read after a write of what it names, in the same body
    for (const { sym, rest } of this.letSites) {
      const v = sym.val; if (!v) continue;
      const ks: Keep[] = []; keeps(v.e, true, false, ks);
      for (const kp of ks) {
        const o = this.keptOrigin(kp.src, v.env, [], 0); if (!o) continue;
        if (this.heldWhole(o.src)) continue;   // (what it named stays what it was: k's writes replace it)
        const { src: k, xs: xs0, via } = o, [wholes, c] = this.keptWholes(kp, k, xs0, undefined, false), keyed = k.rowKey !== undefined;
        let hit: ReturnType<typeof readAfterWrite>, xs: Step[] = [];
        for (const p of wholes) { hit = readAfterWrite(rest, sym.name, k.name, q => { const w = stepsOf(q); return meets(w, p) && (w.length > p.length || !p.length) || (keyed && !w.length); }); if (hit) { xs = p; break; } }
        if (!hit) continue;
        const fix = this.fixAt(via, k, v.e, kp.x, c, sym.line); if (!fix) continue;
        const [nw, old, fl] = fix, wt = keptPath(hit[0].name, stepsOf(hit[0].path)), wl = hit[1].line ?? -1;
        out.push({ line: sym.line, at: spanOf(v.e), msg: `\`let ${sym.name} = …\` names ${this.keptText(kp, xs0, xs)}, and is read after \`${wt} := …\` (line ${wl}) changed it: a source's list or record is one object wherever it is kept (06 ST-2d). Keep a copy: write \`${nw}\` in place of \`${old}\` (line ${fl})` });
      }
    }
    out.sort((a, b) => a.line - b.line || (a.at?.[0] ?? 0) - (b.at?.[0] ?? 0));
    const said = new Set<string>(), line0 = this.line, at0 = this.at;
    for (const o of out) {
      const fix = o.msg.slice(o.msg.lastIndexOf("Keep a copy: ")); if (said.has(fix)) continue; said.add(fix);
      this.line = o.line; this.at = o.at; this.err("ALIASED_STATE", "ST-2d", o.msg);
    }
    this.line = line0; this.at = at0;
  }
  private argsGiven(a: Sym, i: number) { let ls = this.actionArgs.get(a); if (!ls) this.actionArgs.set(a, (ls = [])); return (ls[i] ??= []); }
  private srcWrites = new Map<Sym, { path: (string | Expr)[]; e: Expr; env: Env; line: number }[]>();
  /** C-3 (2026-11-30): every source of the module, and every call of a JS store's setter (its root, the callbacks that
   *  are handed the draft): what `aliasLinks` reads for one object put under two paths. */
  private allSources: Sym[] = [];
  private storeCalls: { root: Sym; drafts: [number, number[]][]; call: Extract<Expr, { k: "call" }>; env: Env; line: number }[] = [];
  private sourceParts(s: Sym, cl: boolean): Set<string> {
    const out = new Set<string>(); const add = (ps: Iterable<string>, pre = "") => { for (const q of ps) out.add(joinPath(pre, q)); };
    const some = (ps: Iterable<string>) => { for (const q of ps) { if (!this.m2) out.add("?"); else { const i = q.split(".").indexOf("!"); if (i >= 0) out.add(deepCut(`?.${q.split(".").slice(i).join(".")}`)); } } };
    if (s.made) add(this.actionParts(s.made.e, s.made.env, cl));
    for (let round = 0; round < 3; round++) {
      const before = out.size;
      for (const w of this.srcWrites.get(s) ?? []) {
        const keys = w.path.map(k => typeof k === "string" ? k : litKey(k));
        const known = keys.every(k => k !== undefined && !/[.!?*()]/.test(k) && k !== "");
        let ps: Set<string>;
        if (w.e.k === "fn") {                                                // an updater (W-6): what it answers of the value it is given; a statement one writes its draft
          if (w.e.stmts) { some(writtenIn(w.e.stmts).flatMap(x => [...this.actionParts(x, w.env, cl)])); continue; }
          let was: Iterable<string> = out; if (known) for (const k of keys) was = partsAt(was, isIndex(k!) ? "*" : k!); else was = [...out].length ? ["?"] : [];
          ps = this.actionParts(w.e.body, this.closureEnv(w.e, w.env, [[...was]], cl), cl);
        } else { const v = this.actionParts(w.e, w.env, cl); ps = new Set([...v, ...partsAt(v, "()")]); }
        if (known) add(ps, keys.map(k => isIndex(k!) ? "*" : k!).join(".")); else some(ps);
      }
      if (out.size === before) break;
      if (round === 2) some(out);                                            // it still grows: somewhere in it
    }
    return out;
  }
  /** R-io-3d: the parameters of a fn its result can reach — those its body names (a local's expression is its body's). */
  private givesMemo = new Map<Extract<Decl, { k: "fn" }>, number[]>();
  private fnGives(d: Extract<Decl, { k: "fn" }>): number[] {
    let r = this.givesMemo.get(d); if (r) return r;
    const free = new Set<string>(); freeNames(d.tail, new Set(), free); for (const x of d.decls) if (x.k === "eq") freeNames(x.e, new Set(), free);
    r = d.params.flatMap((q, i) => free.has(q.name) ? [i] : []); this.givesMemo.set(d, r); return r;
  }
  /** R-io-3d: a value the module's text does not make — JavaScript's, a prop's, a context's, a source's, the language's:
   *  what it holds is its declaration's to say (R-io-3, MO-10b), and what is not declared is open (03 RG-4c). */
  private opaqueSeen = new Set<Sym>();
  private opaque(e: Expr, env: Env, depth = 0): boolean {
    if (depth > 16) return true;
    switch (e.k) {
      case "id": { const s = env.lookup(e.name); if (!s) return true;
        if (s.kind === "eq" || s.kind === "value") return s.foreign !== undefined || (s.val ? this.opaque(s.val.e, s.val.env, depth + 1) : s.rowOf ? this.opaque(s.rowOf.e, s.rowOf.env, depth + 1) : false);
        if (s.kind === "source" && s.imported) return false;                 // …and one imported, what its signature says
        if (s.kind === "source" && !s.imported && s.made) {                  // R-io-3f: a source is what the module gives it, where every value it is given is the module's
          if (this.opaqueSeen.has(s)) return false; this.opaqueSeen.add(s);
          try { return this.opaque(s.made.e, s.made.env, depth + 1) || (this.srcWrites.get(s) ?? []).some(w => this.opaque(w.e.k === "fn" && !w.e.stmts ? w.e.body : w.e, w.env, depth + 1)); } finally { this.opaqueSeen.delete(s); }
        }
        return s.kind !== "fn" || s.foreign !== undefined; }
      case "member": case "index": return this.opaque(e.o, env, depth + 1);
      case "call": return this.opaque(e.f, env, depth + 1);
      case "peek": case "latest": case "await": return this.opaque(e.e, env, depth + 1);
      case "use": return true;
      default: return false;
    }
  }
  /** R-io-3d: the literals a value is, through the names, fields, items, rows and choices it goes by; undefined where one
   *  of them is not a literal the module writes. */
  private literalsOf(e: Expr, env: Env, depth = 0): { e: Expr; env: Env }[] | undefined {
    if (depth > 16) return undefined;
    const both = (xs: ({ e: Expr; env: Env }[] | undefined)[]) => xs.every(x => x !== undefined) ? xs.flatMap(x => x!) : undefined;
    switch (e.k) {
      case "rec": case "arr": case "fn": return [{ e, env }];
      case "id": { const s = env.lookup(e.name); if (!s || (s.kind !== "eq" && s.kind !== "value")) return undefined;
        if (s.rowOf) { const ls = this.literalsOf(s.rowOf.e, s.rowOf.env, depth + 1); return ls && both(ls.map(l => l.e.k === "arr" && !l.e.items.some(x => x.k === "spread") ? both(l.e.items.map(x => this.literalsOf(x, l.env, depth + 1))) : undefined)); }
        return s.val ? this.literalsOf(s.val.e, s.val.env, depth + 1) : undefined; }
      case "peek": return this.literalsOf(e.e, env, depth + 1);
      case "if": return both([this.literalsOf(e.t, env, depth + 1), this.literalsOf(e.f, env, depth + 1)]);
      case "member": case "index": {
        const k = e.k === "member" ? e.p : litKey(e.i), ls = this.literalsOf(e.o, env, depth + 1); if (!ls) return undefined;
        return both(ls.map(l => {
          if (l.e.k === "rec" && k !== undefined) { if (l.e.fields.some(f => "spread" in f)) return undefined; const f = l.e.fields.findLast(f => !("spread" in f) && f.key === k) as { v: Expr } | undefined; return f && this.literalsOf(f.v, l.env, depth + 1); }
          if (l.e.k === "arr" && !l.e.items.some(x => x.k === "spread")) { if (k === undefined) return both(l.e.items.map(x => this.literalsOf(x, l.env, depth + 1))); const x = isIndex(k) ? l.e.items[Number(k)] : undefined; return x && this.literalsOf(x, l.env, depth + 1); }
          return undefined;
        }));
      }
      default: return undefined;
    }
  }
  /** …the closures of an expression a callee is, where every one is known. */
  private closuresOf(e: Expr, env: Env): { fn: Extract<Expr, { k: "fn" }>; env: Env }[] {
    const ls = this.literalsOf(e, env); return ls && ls.every(l => l.e.k === "fn" && !l.e.stmts) ? ls.map(l => ({ fn: l.e as Extract<Expr, { k: "fn" }>, env: l.env })) : [];
  }
  /** W2 (2026-11-26): the io parts of an item of a list — what a closure given to one of `CALLS_NOW` over it, or a `for`'s
   *  row, is handed. */
  private itemParts(e: Expr, env: Env): Set<string> { return partsAt(this.actionParts(e, env), "*"); }
  /** MO-8j, W2: the paths of a fn's i-th parameter it calls while it runs (`calledPaths`): of a fn of the module from its
   *  body, through the fns it calls (the cycle cut where it closes); of one imported, from its row's `calls(…)`. */
  private calledStack = new Set<Sym>(); private calledMemo = new Map<Sym, Map<number, Set<string>>>();
  private calledOf(f: Sym | undefined, i: number): Set<string> {
    if (!f || f.kind !== "fn") return new Set();
    if (!f.fnDecl) return new Set(f.calls?.[i] ?? []);
    const m = this.calledMemo.get(f)?.get(i); if (m) return m;
    if (this.calledStack.has(f)) return new Set();
    const env = f.declEnv; if (!env) return new Set(); this.calledStack.add(f);
    const r = calledPaths(f.fnDecl, i, n => env.lookup(n)?.kind === "fn", (n, j) => this.calledOf(env.lookup(n), j), c => this.calleeCalls(c, f.fnEnv ?? env));
    this.calledStack.delete(f);
    if (!this.calledStack.size) { let mm = this.calledMemo.get(f); if (!mm) this.calledMemo.set(f, (mm = new Map())); mm.set(i, r); }
    return r;
  }
  /** MO-13i: the parts of what an instantiating fn answers, as far as the names its own body declares and the fns it calls
   *  say: a literal's fields and items, an action, a value made once, and for everything else one reader. */
  private results = new Map<Sym, Result | undefined>();
  private fnResult(f: Sym): Result | undefined {
    if (f.kind !== "fn") return undefined;
    if (!f.fnTail || !f.fnEnv) return f.result;
    if (!f.fnDecls) return undefined;
    if (this.results.has(f)) return this.results.get(f);
    this.results.set(f, undefined);   // a fn that answers its own result is one reader
    const r = this.result(f.fnTail, f.fnEnv, f.fnDecls, new Set(), asksOrKeeps(f.fnTail)); this.results.set(f, r); return r;
  }
  private result(e: Expr, env: Env, own: Set<string>, seen: Set<string>, one = false): Result {
    const leaf = (): Result => { const reader = one || !this.plain(e, env); return { k: "leaf", reader, rows: reader ? [...this.rowsThunk(e, env)()] : [], fails: reader ? [...this.failsThunk(e, env)().cls] : [], actions: this.heldParts(e, env) }; };
    if (one) return leaf();
    const at = (o: Expr, key: string | undefined): Result => { const r = key === undefined ? undefined : this.result(o, env, own, seen); return (r?.k === "rec" ? r.fields.find(f => f[0] === key)?.[1] : r?.k === "arr" ? r.items[Number(key)] : undefined) ?? leaf(); };
    switch (e.k) {
      case "id": {
        const s = env.lookup(e.name); if (s?.kind === "action") return { k: "io" };
        const v = own.has(e.name) && !seen.has(e.name) ? s?.val : undefined; if (!v) return leaf();
        const f = v.e.k === "call" && v.e.f.k === "id" ? env.lookup(v.e.f.name) : undefined;
        let r: Result | undefined;
        if (f?.kind === "fn" && f.instantiating) { r = this.fnResult(f); if (r && v.e.k === "call") r = this.readWith(r, v.e.args.filter((_, i) => f.params?.[i]?.ref), env); }
        else r = this.result(v.e, env, own, new Set([...seen, e.name]));
        return !r || r.k === "leaf" && r.reader ? leaf() : r;
      }
      case "member": return e.opt ? leaf() : at(e.o, e.p);
      case "index": return e.opt ? leaf() : at(e.o, litKey(e.i));
      case "rec": { const keys = e.fields.map(f => "spread" in f ? "" : f.key); if (!keys.length || keys.some(k => !/^[\w$-]+$/.test(k) || k === "__proto__") || new Set(keys).size < keys.length) return leaf(); return { k: "rec", fields: e.fields.map(f => [(f as { key: string }).key, this.result((f as { v: Expr }).v, env, own, seen)]) }; }
      case "arr": if (!e.items.length || e.items.some(x => x.k === "spread")) return leaf(); return { k: "arr", items: e.items.map(x => this.result(x, env, own, seen)) };
      default: return leaf();
    }
  }
  /** A fn's result where it is called: what its `ref` arguments wait for and fail with, its readers may. */
  private readWith(r: Result, args: Expr[], env: Env): Result {
    const rows = new Set(args.flatMap(a => [...this.rowsThunk(a, env)()])), fails = new Set(args.flatMap(a => [...this.failsThunk(a, env)().cls]));
    if (!rows.size && !fails.size) return r;
    const go = (x: Result): Result => x.k === "leaf" ? x.reader ? { ...x, rows: [...new Set([...x.rows, ...rows])], fails: [...new Set([...x.fails, ...fails])] } : x : x.k === "rec" ? { k: "rec", fields: x.fields.map(([k, v]) => [k, go(v)]) } : x.k === "arr" ? { k: "arr", items: x.items.map(go) } : x;
    return go(r);
  }
  /** MO-13i: a value made once: a literal, a closure, a value parameter, a JS name, and what operators make of them. */
  private plain(e: Expr, env: Env): boolean {
    switch (e.k) {
      case "lit": case "fn": return true;
      case "id": { const s = env.lookup(e.name); if (!s) return false;
        if (s.kind === "eq") return (s.foreign === "value" || s.foreign === "fn") && !s.viaField || s.val?.e.k === "fn" || this.constantEq(s);
        return s.kind === "value" && !!s.param || s.kind === "import" || s.kind === "errclass" || s.kind === "fn" && !s.instantiating; }
      case "bin": return this.plain(e.l, env) && this.plain(e.r, env);
      case "un": return this.plain(e.e, env);
      case "if": return this.plain(e.c, env) && this.plain(e.t, env) && this.plain(e.f, env);
      case "tpl": return e.parts.every(p => typeof p === "string" || this.plain(p, env));
      case "arr": return e.items.every(x => x.k !== "spread" && this.plain(x, env));
      case "rec": return e.fields.every(f => !("spread" in f) && this.plain(f.v, env));
      default: return false;
    }
  }
  /** R-io-3: a call of an action that a value carries, in reactive scope — judged once every fn's result is known. */
  /** MO-8j, W2: a call in reactive scope, of what calls an argument (or a path of it) while it runs, given one that holds io
   *  there — from the expression walk and from an instantiating fn's call bound to a name. */
  private ioGiven(e: Extract<Expr, { k: "call" }>, env: Env, inFn: boolean) {
    const f = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
    const method = e.f.k === "member" ? (CALLS_NOW.has(e.f.p) ? e.f.p : undefined) : e.f.k === "id" && !f && lang(env, e.f.name) === "fn" && CALLS_NOW.has(e.f.name) ? e.f.name : undefined;
    // R-io-3d: a callee that is a closure the module writes — by a name, a field or an item of a literal — calls what its body calls
    const own = method === undefined && f?.kind !== "fn" ? this.closuresOf(e.f, env) : [];
    const ownCalls = (c: { fn: Extract<Expr, { k: "fn" }>; env: Env }, i: number) => this.closureCalled(c.fn, c.env, i);
    e.args.forEach((a, i) => {
      const s = a.k === "id" ? env.lookup(a.name) : undefined; const named = !!s?.io || s?.kind === "action" || this.voidMethod(a, env);   // …a part of a declared result that is io (MO-10b)
      const over = method === undefined ? undefined : e.f.k === "member" ? e.f.o : i > 0 ? e.args[0] : undefined;
      const g = method !== undefined && a.k === "id" ? env.lookup(a.name) : undefined;
      const byName = !!over && g?.kind === "fn" && !named;   // `[inc].forEach(run)`: each item is given to run
      let called: Set<string>; let held: () => Iterable<string>;
      const parts = () => { const ps = new Set(this.actionParts(a, env)); if (named) ps.add(""); return ps; };
      if (byName) { called = this.calledOf(g, method === "reduce" ? 1 : 0); held = () => this.itemParts(over!, env); }
      else if (method !== undefined) { if (!named && a.k !== "id" && a.k !== "member" && a.k !== "index") return; called = new Set([""]); held = () => this.actionParts(a, env); }   // …or carried: a part of a record, a handler the component is given (SC-4b)
      else if (f?.kind === "fn") { called = this.calledOf(f, i); held = parts; }
      else if (own.length) { called = new Set(own.flatMap(c => [...ownCalls(c, i)])); held = parts; }
      else return;
      const n = byName ? show(over!) : show(a);
      const tell = (what: string, who: string, as: string, code: string) => { if (inFn) this.err("IO_IN_FN", "R-io-2", `${what}, and ${who}; a fn is pure by definition`); else this.err(code, "IO-2", `${what}, and ${who} while the call runs: it is called in reactive scope (R-io-3)${as} — call it from a handler or an action`); };
      const say = (at: string) => tell(at === "" ? `${n} is io` : at.endsWith("?") ? `${n} may hold io${at === "?" ? "" : ` under \`${at.slice(0, -2)}\``} (R-io-3d)` : `${n} holds io at \`${at}\``, `${show(e.f)}(…) calls it`, at === "" ? `, as \`(x) => ${n}(x)\` would be` : "", named && at === "" && s?.kind !== "action" ? "IO_IN_REACTIVE" : "ACTION_CALLED_IN_OWNED_SCOPE");
      const line = this.line, lat = this.at;
      if (called.size) { if (named && !byName && called.has("")) say(""); else this.later.push(() => { const at = callsHeld(held(), called); if (at !== undefined) { const was = this.line; this.line = line; this.at = lat; say(at); this.line = was; } }); }
    });
    // R-io-3e (2026-11-27): what a call hands on. A caller an argument holds where the callee calls it — a closure or a
    // fn, by name, in a record or a list, through any form — may be handed any part of the call's arguments, and a
    // caller that one hands on in turn: what they call of what they are given, no argument may hold as io
    const line = this.line, lat = this.at;
    const tell = (what: string, who: string) => { const was = this.line; this.line = line; this.at = lat; if (inFn) this.err("IO_IN_FN", "R-io-2", `${what}, and ${who}; a fn is pure by definition`); else this.err("ACTION_CALLED_IN_OWNED_SCOPE", "IO-2", `${what}, and ${who} while the call runs: it is called in reactive scope (R-io-3) — call it from a handler or an action`); this.line = was; };
    const hands = (called: (i: number) => Set<string>, loose: boolean) => {
      const callers = e.args.map(a => callersIn(this.callerParts(a, env))); const active = new Set<string>(); let who = "";
      e.args.forEach((a, i) => { const c = called(i); if (c.size && a.k !== "fn") for (const k of callers[i]) if (callsHeld(loose ? tailsOf([k.at]) : [k.at], c) !== undefined) { active.add(k.calls); who ||= `${show(a)}${k.at === "" ? "" : ` (at \`${k.at}\`)`}`; } });
      if (!active.size) return;
      for (let grew = true; grew;) { grew = false; for (const ks of callers) for (const k of ks) if (!active.has(k.calls) && callsHeld(tailsOf([k.at]), active) !== undefined) { active.add(k.calls); grew = true; } }
      for (const b of e.args) { const at = callsHeld(tailsOf(this.ioParts(b, env)), active); if (at === undefined) continue;
        tell(`${show(b)} holds io`, `${show(e.f)}(…) calls ${who}, a function that calls ${at === "" ? "what it is given" : `\`${at}\` of what it is given`} and may be handed it (R-io-3e)`); return; }
    };
    if (method !== undefined) return;
    if (f?.kind === "fn") { if (f.foreign === undefined) this.later.push(() => hands(i => this.calledOf(f, i), false)); return; }
    if (own.length) { this.later.push(() => hands(i => new Set(own.flatMap(c => [...ownCalls(c, i)])), false)); return; }
    if (e.f.k === "id" && (!f || f.kind === "action" || f.io)) return;   // the language's, an action (refused where it is called)
    // …and a callee no form says the inside of: the callers it holds call what they call, of what the call gives
    this.later.push(() => {
      if (this.opaque(e.f, env)) return;                                 // JavaScript's, a prop's, a context's: its declaration's (MO-10b)
      const plain = e.f.k === "member" && plainMethod(e.f.p);
      const ks = callersIn(this.callerParts(e.f, env)).filter(k => k.at === "" || (k.at === "?" && !plain));
      const exact = new Set(ks.filter(k => k.at === "").map(k => k.calls)), deepC = new Set(ks.filter(k => k.at === "?").map(k => k.calls));
      const param = this.unboundParam(e.f, env); if (param !== undefined && !plain) deepC.add("?");   // a parameter nothing binds: what it is, its caller says
      if (!exact.size && !deepC.size) return;
      for (const a of e.args) { const ps = this.ioParts(a, env); const at = callsHeld(ps, exact) ?? callsHeld(tailsOf(ps), deepC); if (at === undefined) continue;
        tell(`${show(a)} holds io`, param !== undefined && !ks.length ? `${show(e.f)}(…) gives it to what the parameter ${param} is given, which may call it (R-io-3e: what a parameter is called with holds no io)` : `${show(e.f)}(…) is a function that calls ${at === "" || at === "?" ? "what it is given" : `\`${at}\` of what it is given`} (R-io-3e)`); return; }
      const all = new Set([...exact, ...deepC]); hands(() => all, deepC.size > 0);
    });
  }
  /** W-1a (2026-11-27): the parameters a fn of the module changes in place, each with the call that does — a mutating
   *  method on a path of it, or of a name its body binds to a path of it, or a fn of the module given a path of it where that
   *  fn changes its own. Closures in the body are read too (they may run during the call). */
  private mutatedParamsMemo = new Map<Sym, Mut[]>();
  private mutatedParams(t: Sym, seen = new Set<Sym>()): Mut[] {
    const memo = this.mutatedParamsMemo.get(t); if (memo) return memo;
    const fd = t.fnDecl, env = t.declEnv; if (!fd || !env || seen.has(t)) return []; seen.add(t);
    const out = this.mutatesIn(fd.params.map(p => p.name), [fd.decls.flatMap(d => d.k === "eq" ? [d.e] : []), fd.tail], env, seen, fd.decls.flatMap((d): [string, Expr][] => d.k === "eq" ? [[d.name, d.e]] : []));
    if (seen.size === 1) this.mutatedParamsMemo.set(t, out);
    seen.delete(t);
    return out;
  }
  /** AC-4: whether an equation's own expression asks — an `await`, a context, a server fn, or a call the module's text
   *  does not show the inside of (a fn, JavaScript's, a prop's). */
  private asksItself(e: unknown, env: Env, local: Set<string> = new Set(), seen: Set<Sym> = new Set()): boolean {
    const go = (x: unknown): boolean => {
      if (!x || typeof x !== "object") return false;
      if (Array.isArray(x)) return x.some(go);
      const o = x as { k?: string; f?: Expr };
      if (o.k === "await" || o.k === "use" || o.k === "serverfn") return true;
      if (o.k === "call" && o.f) {
        if (o.f.k !== "id") { if (this.opaque(o.f, env)) return true; }
        else if (local.has(o.f.name)) return true;                                           // a parameter's or a local of a fn's body: what it is, the body does not show
        else {
          const t = env.lookup(o.f.name);
          // AC-4 (2026-11-27, the claims hunt): a fn of this module asks where its body does (`shown = pick(ans)` re-asks nothing)
          if (t?.kind === "fn" && t.fnDecl && t.declEnv) { if (!seen.has(t)) { seen.add(t); const fd = t.fnDecl; const loc = new Set<string>([...fd.params.map(p => p.name), ...fd.decls.flatMap(d => "name" in d ? [(d as { name: string }).name] : [])]); if (this.asksItself([fd.decls.flatMap(d => d.k === "eq" ? [d.e] : []), fd.tail], t.declEnv, loc, seen)) return true; } }
          else if (t) return true;
        }
      }
      return Object.values(x).some(go);
    };
    return go(e);
  }
  /** …the questions an equation that asks nothing is computed from: the sources with a question and the equations that
   *  ask, through the equations between. */
  private questionsOf(t: Sym, seen: Set<Sym>): string[] {
    const out: string[] = []; if (seen.has(t) || !t.expr || !t.env) return out; seen.add(t);
    const names = new Set<string>(); freeNames(t.expr, new Set(), names);
    for (const n of names) { const q = t.env.lookup(n); if (!q || q === t) continue;
      if (q.kind === "source" ? q.question : q.kind === "eq" && (q.imported || q.foreign !== undefined || !!q.factory || !q.expr || !q.env || this.asksItself(q.expr, q.env))) { if (!out.includes(n)) out.push(n); }
      else if (q.kind === "eq") for (const m of this.questionsOf(q, seen)) if (!out.includes(m)) out.push(m); }
    return out;
  }
  /** R-io-3e: the parameter a callee is a part of, where nothing says what it is given — a fn's, or a closure's that no
   *  call beside it binds. */
  private unboundParam(f: Expr, env: Env): string | undefined {
    const root = rootOf(f); const s = root === undefined ? undefined : env.lookup(root);
    return s && s.kind === "value" && (s.param || s.ofFn) && !s.val && !s.rowOf && !s.itemSrc && !s.mayGet && !s.actionParts && !s.callParts && !s.jsDraft ? root : undefined;
  }
  /** B3 (2026-11-26): a statement closure written as an item or a field is carried freely, and ends only where a handler
   *  goes. Given anywhere else — a plain attribute or prop, a spread's field that is none, a JavaScript argument its
   *  declaration does not mark `handler` — it is the closure of reactive scope SC-3 refuses, as one written there is. `ok`:
   *  the paths of the value that may hold one. A closure written there itself is SC-3's own. */
  private closureGiven(e: Expr, env: Env, ok: (path: string) => boolean, where: string, word?: { name: string; s: Sym; i: number }) {
    if (e.k === "fn") return;
    const p = [...this.actionParts(e, env, true)].find(p => !ok(p)); if (p === undefined) return;
    // N7-1 (2026-12-02): the word that says it runs later, for the parameter or the options' field that holds it (a record
    // in the record: no row word reaches it)
    // (R9-2, 2026-12-04: an item of a list given there — `[() => { … }]` — is the parameter's: its word is the parameter's
    // own, `source: handler`, which is every item's; a list has no field to name, and `{ 0: handler }` was no row's text)
    const fld = p === "" || /^\d+$/.test(p) ? undefined : p;
    // R9-3 (2026-12-04): a closure that answers a closure that writes has no word of a row; the way through is the helper that makes it
    const part = partAt(e, p);
    const more = word && !p.includes(".") && part && answersCallback(part) ? callbackAnswerHint(word.name) : word && !p.includes(".") ? `. If ${word.name}(…) calls it only later, from an event — a timer, a listener; not while it computes — ${fld === undefined ? "that parameter" : "that field"} is \`handler\` (09 MO-10g)${handlerSpelling(word.name, word.s, word.i, fld)}` : "";
    this.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", `${show(e)} holds a statement closure${p === "" ? "" : ` (\`${p}\`)`}, given ${where}: a closure made in reactive scope is a pure function (SC-3) unless it goes where a handler is taken — an \`on…\` attribute or prop, \`ref\`, a parameter declared \`handler\`${more}`);
  }
  /** MO-10g (2026-11-29): an action — or what holds one: a record of actions, a handler prop handed on — given to a JS
   *  component's prop its declaration types a function without `handler`. The library may call it while it computes, and
   *  an action called in an owned scope is refused by Solid as the write is (`ACTION_CALLED_IN_OWNED_SCOPE`): the same as a
   *  statement closure there, which SC-3 refuses. The crate's `action_given`. */
  private actionGiven(e: Expr, env: Env, tail: string) {
    if (e.k === "fn") return;
    const p = [...this.actionParts(e, env, false)][0]; if (p === undefined) return;
    this.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", `${show(e)} holds an action${p === "" ? "" : ` (\`${p}\`)`}, given ${tail}`);
  }
  /** N7-3 (2026-12-02, the seventh review's b04): a parameter of a callback written in a field of a declared fn's options
   *  record, written through — the field as its row would say that the library gives it its draft (`patch: handler (draft
   *  draft: S, msg: T) => void`), and where that is written. The crate's `draft_field_hint`. */
  private draftFieldHint(t: Sym, pname: string): string | undefined {
    const c = t.ofFn ? this.fieldClosures.get(t.ofFn) : undefined; if (!c || t.ofFn?.k !== "fn") return undefined;
    const j = t.ofFn.params.indexOf(pname); if (j < 0) return undefined;
    const rp = c.s.rowParams?.[c.i]; if (rp?.[1] === undefined) return undefined;
    let ft = fieldTy(rp[1], c.key); if (ft === undefined) return undefined; ft = ft.replace(/^handler\s+/, "");
    const inner = fnParamsText(ft); if (inner === null) return undefined;
    const ps = splitTop(inner, ",").map(x => x.trim()); if (j >= ps.length) return undefined;
    const at = ft.indexOf("=>"); if (at < 0) return undefined;
    const field = `${c.key}: handler (${ps.map((x, q) => q === j && !x.startsWith("draft ") ? `draft ${x}` : x).join(", ")}) ${ft.slice(at)}`;
    const g = c.s.generated ?? c.s.extended;
    return ` — ${pname} is a parameter of the callback written at \`${c.key}\`, given to ${c.name}(…): a field of it is written only when the library declares it a draft (MO-10i), \`${field}\` (${rp[0]}'s field)${g !== undefined ? ` in its row, written whole in rx-types/${g}.d.rx (an \`extend\` row states no type) as the draft has it but for that field` : `, in the record of ${c.name}'s row`}; \`handler\` there says the library calls it later, from an event (MO-10g)`;
  }
  /** Re-check 14's F4 (R-io-5, 2026-12-02): a loader's call — a \`reads\` row that answers a promise — that an expression
   *  closure given to JavaScript answers (its body, or an arm of \`?:\`, \`??\`, \`||\`, \`&&\` in it), as an argument or a
   *  record's field: TanStack's \`queryFn: () => fetchTodo(id)\`. The promise is the library's; it asks the closure again
   *  when it decides (a key that changes, \`invalidateQueries\`, a refetch), as \`refresh\` asks an awaited equation again:
   *  \`reads\` is honest there, as at \`x = await f(…)\`. Round G (re-check 17's C3): and an \`import reads\` that no row
   *  declares (a module of the app's own with no \`.d.rx\`): what it answers is not known, and the word is the author's — a
   *  loader's, where the author hands its call to a library; the only other word offered was \`pure\`, false of a fetch.
   *  The crate's \`mark_handed\`. */
  private handed = new WeakSet<Expr>();
  private markHanded(e: Extract<Expr, { k: "call" }>, env: Env) {
    const s = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
    if (!s || !(s.kind === "import" || (s.kind === "fn" && s.foreign !== undefined)) || s.standin) return;
    const tails = (x: Expr): void => {
      if (x.k === "call") { const t = x.f.k === "id" ? env.lookup(x.f.name) : undefined; if (t?.readsLoader || t?.readsOpen) this.handed.add(x); }
      else if (x.k === "if") { tails(x.t); tails(x.f); }
      else if (x.k === "bin" && (x.op === "??" || x.op === "||" || x.op === "&&")) { tails(x.l); tails(x.r); }
    };
    const put = (x: Expr): void => { if (x.k === "fn" && !x.stmts) tails(x.body); };
    for (const a of e.args) { if (a.k === "fn") put(a); else if (a.k === "rec") for (const f of a.fields) if ("key" in f) put(f.v); }
  }
  /** Re-check 14's F3 (RG-6b, 2026-12-02): Solid's accessor form, \`useQuery(() => ({ … }))\`, given where the row's parameter
   *  is \`ref\` and its type is no function's: .rx passes what is written there as an accessor already, so the library was
   *  handed an accessor of an accessor (TanStack: "Missing queryFn", in both builds). The record is what is written. Known
   *  by what is written (a closure with no parameter that answers a record) and the row (\`ref\`, a type with no \`=>\` at its
   *  top). The crate's \`ref_accessor\`. */
  private refAccessor(e: Extract<Expr, { k: "call" }>, env: Env) {
    const s = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
    if (!s || !s.params || s.foreign === undefined) return;
    e.args.forEach((a, i) => {
      if (!s.params![i]?.ref || a.k !== "fn" || a.params.length || a.stmts || a.body.k !== "rec") return;
      const ty = s.rowParams?.[i]?.[1]; if (ty === undefined || fnTyped(ty)) return;
      const callee = show(e.f), rec = this.srcOf(a.body).replace(/^\(\s*([\s\S]*?)\s*\)$/, "$1").replace(/\s+/g, " ");
      this.err("REF_GIVEN_ACCESSOR", "RG-6b", `${callee}(…)'s ${["1st", "2nd", "3rd"][i] ?? `${i + 1}th`} parameter is \`ref\` in its row: .rx passes what is written there as an accessor already, and reads it again whenever the library calls it — so \`() => …\` hands the library an accessor of an accessor. Write the record, \`${callee}(${rec.length > 160 ? "{ … }" : rec})\`, without \`() =>\` (what it reads is read again when the library asks: Solid's \`${callee}(() => ({ … }))\` is this)`);
    });
  }
  /** B3: a call of JavaScript in reactive scope, given a statement closure where its declaration does not say `handler`. */
  private jsGiven(e: Extract<Expr, { k: "call" }>, s: Sym | undefined, env: Env) {
    if (!s || e.f.k !== "id" || !(s.kind === "import" || (s.kind === "fn" && s.foreign !== undefined)) || s.standin) return;   // MO-6g: a stand-in takes a closure where a handler is taken
    const name = e.f.name;
    e.args.forEach((a, i) => {
      const c = s.cbs?.[i]; if (c?.[0]) return;
      // R9-3 (2026-12-04, re-check 9): an expression closure given here that calls an action — `listen(() => bump())` — is
      // ACTION_CALLED_IN_OWNED_SCOPE where the action is called; its way through is this parameter's word (or the field's),
      // or, for one that answers a closure, the helper that makes that closure. compiler/src/check.rs the same
      const put = (x: Expr, field: string | undefined) => {
        if (x.k !== "fn" || x.stmts) return; const sp = spanOf(x); if (!sp || (field !== undefined && c && fieldMarked(c[1], field))) return;
        this.givenAct.push([sp[0], sp[1], x.body.k === "fn" ? callbackAnswerHint(name) : `. If ${name}(…) calls the closure only later, from an event — a timer, a listener; not while it computes — ${field !== undefined ? "that field" : "that parameter"} is \`handler\` (09 MO-10g)${handlerSpelling(name, s, i, field)}`]);
      };
      if (a.k === "fn") put(a, undefined); else if (a.k === "arr") a.items.forEach(x => put(x, undefined)); else if (a.k === "rec") for (const f of a.fields) if ("key" in f) put(f.v, f.key);
      if (a.k === "fn" && a.stmts && answersCallback(a)) this.givenTail.set(a, `to ${name}(…), JavaScript that may call it while it computes: a closure made in reactive scope is a pure function (SC-3) unless it goes where a handler is taken${callbackAnswerHint(name)}`);
      else if (a.k === "fn" && a.stmts) this.givenTail.set(a, `to ${name}(…), JavaScript that may call it while it computes: a closure made in reactive scope is a pure function (SC-3) unless it goes where a handler is taken. If ${name}(…) calls it only later, from an event — a timer, a listener; not while it computes — that parameter is \`handler\` (09 MO-10g)${handlerSpelling(name, s, i, undefined)}`);
      const ok = (p: string) => p !== "" && !!c && fieldMarked(c[1], p.split(".")[0]);
      this.closureGiven(a, env, ok, `to ${name}(…), JavaScript that may call it while it computes`, { name, s, i });
      // MO-10g (2026-11-29): an action there too, as at a JS component's prop — one mistake, one answer (the second review's
      // N6: a closure was refused where the same callback given as an action was accepted)
      // …where the row types the position as a function the library computes with: a record of handlers handed on to
      // JavaScript whose parameter is `object`, or a named type, is as it was (examples/rx-ui-sdk's `create(primitive,
      // options)`, which the first cut of this refused)
      const pureAt = s.pureCbs?.[i];
      if (pureAt && a.k !== "fn") {
        const closures = this.actionParts(a, env, true);   // (a statement closure there is said above, once)
        const pure = (p: string) => p === "" ? pureAt[0] : fieldMarked(pureAt[1], p.split(".")[0]);
        const p = [...this.actionParts(a, env, false)].find(p => pure(p) && !closures.has(p));
        if (p !== undefined) this.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", `${show(a)} holds an action${p === "" ? "" : ` (\`${p}\`)`}, given to ${name}(…), JavaScript that may call it while it computes: an action called in an owned scope is refused as a write there is (Solid's ACTION_CALLED_IN_OWNED_SCOPE) — it goes where a handler is taken: a parameter or a field of its options that its declaration marks \`handler\` (MO-10g)${p.includes(".") ? "" : handlerSpelling(name, s, i, p === "" ? undefined : p.split(".")[0])}`);
      }
    });
  }
  private carriedAction(e: Extract<Expr, { k: "call" }>, env: Env, say: (deep: boolean) => void) {
    if (e.f.k === "id" && (env.lookup(e.f.name)?.kind === "action" || env.lookup(e.f.name)?.io)) return;
    // R-io-3d (2026-11-27): whatever form the callee is written in; `?` — the value may hold io somewhere, and no form
    // the checker reads says where — is a call of it too, but for a method of plain data (`names.join(…)`)
    const line = this.line, lat = this.at; this.later.push(() => { const ps = this.actionParts(e.f, env); const deep = !ps.has("") && ps.has("?") && !(e.f.k === "member" && plainMethod(e.f.p)); if (ps.has("") || deep) { const was = this.line; this.line = line; this.at = lat; say(deep); this.line = was; } });
  }
  /** SC-4 (2026-11-22): a handler is a function, called when its event happens. An attribute that takes one, given a call
   *  of something that is io — an action, an io import, a setter, a method declared to answer nothing — would make that
   *  call while the view computes, and hand the handler its result: `onClick={save()}` for `onClick={() => { save() }}`.
   *  The arms of a condition are read the same way. */
  private handlerCalled(e: Expr, env: Env, attr: string) {
    if (e.k === "call") {
      let code: string | undefined;
      if (e.f.k === "id") { const s = env.lookup(e.f.name); code = s?.kind === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : s?.io || this.ioMember(e.f, env) !== undefined || this.voidMethod(e.f, env) || this.promiseMethod(e.f, env) ? "IO_IN_REACTIVE" : lang(env, e.f.name) === "log" ? "IO_IN_REACTIVE" : undefined; }
      else if (this.voidMethod(e.f, env)) code = this.providedAction(e.f, env) ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE";
      else if (this.promiseMethod(e.f, env)) code = "IO_IN_REACTIVE";
      else if (this.ioMember(e.f, env) !== undefined) code = "IO_IN_REACTIVE";
      else if (this.unwrittenMethod(e.f, env)) code = "IO_IN_REACTIVE";
      const say = (code: string) => this.err(code, "SC-4", `${attr}={${show(e)}} calls ${show(e.f)}(…) while the view computes, and gives the handler what it answers: a handler is a function, called when its event happens — \`${attr}={() => { ${show(e)} }}\``);
      if (code) say(code); else this.carriedAction(e, env, () => say("ACTION_CALLED_IN_OWNED_SCOPE"));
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
  /** MO-10b (2026-11-28): a `ref` part of a result is read as the value its accessor answers, so a call of it — of the part
   *  read off the result, or of a name bound to it — calls that value: REF_PART_CALLED. (A JavaScript fn that wants the
   *  accessor is given the library's object whole.) */
  /** N8-3 (2026-12-03, re-check 8's R8-1, R8-2): the way through an io call of a JS import, as the message prints it to be
   *  pasted: the import as the program writes it with \`pure\`, the row by its export's name and its kind, in the file that
   *  holds it (the crate's \`io_fix\`). */
  /** (2026-12-02, round D1, from round D2: \`client={new QueryClient()}\`) a class made where its instance is not bound: what
   *  it makes may keep state of its own (a client, a cache), which \`pure\` would say falsely — the message leads with
   *  \`instantiates\` and the binding, and keeps \`pure\` for a value computed from its arguments. The crate's \`io_fix\`. */
  private ioFix(s: Sym, made: boolean, call: Expr): string {
    const base = this.ioFixBase(s, made, call), ia = s.importAs;
    if (!ia || !base || s.draftArgs?.length || !(s.ctorRow || made) || this.boundCalls.get(call) !== undefined || ia.alias.includes(".")) return base;
    const { name, alias, from } = ia, g = s.generated ?? s.extended;
    const row = s.generated === undefined && s.extendRow !== undefined ? mergedRowSay(s, { tail: "instantiates" }) : g !== undefined ? `\`extend class ${name} instantiates\` in rx-types/${g}.d.rx` : s.declaredIn?.includes("node_modules/") ? `\`extend class ${name} instantiates\` in rx-types/${from}.d.rx` : s.declaredIn !== undefined ? `\`instantiates\` at the end of its row, \`export class ${name}(…) … instantiates\`` : undefined;
    if (!row) return base;
    const v = alias[0].toLowerCase() + alias.slice(1);
    return ` — ${alias} is a class: where what it makes keeps state of its own (a client, a cache, a connection), it is made once, where the component is made, and given by its name — ${row}, and \`${v} = new ${alias}(…)\` in the component; where it only computes a value from its arguments (a date, a URL)${base.replace(/^ — /, ", ")}`;
  }
  private ioFixBase(s: Sym, made: boolean, call: Expr): string {
    const ia = s.importAs; if (!ia) return "";
    const { name, alias, from } = ia, kind = s.ctorRow || made ? "class" : "fn";
    // R9-2 (2026-12-04, the corpus property): a fn that changes what it is given (its row's `draft` parameter) is no value to
    // compute, and no row of it is `pure` (MO-10i); a row is printed in its own form, its side with it. The crate's the same
    if (s.draftArgs?.length) return ` — ${name} changes what it is given in place (its row's \`draft\` parameter, MO-10i), so it is no value to compute and no row of it is \`pure\`: call it from a handler or an action, or in a store's setter (\`setX((d) => { ${alias}(d.items) })\`)`;
    const side = s.side === "server" ? "server " : s.side === "client" ? "client " : "";
    // R10-4: a method's row is pure at the import of its object (`import pure i18next from "i18next"`)
    const oName = name.split(".")[0], oAlias = alias.split(".")[0];
    const imp = oName === "default" ? `import pure ${oAlias} from ${JSON.stringify(from)}` : oName === oAlias ? `import pure { ${oName} } from ${JSON.stringify(from)}` : `import pure { ${oName} as ${oAlias} } from ${JSON.stringify(from)}`;
    const atImport = oName === "default" ? `\`${imp}\`, in place of its import` : `\`${imp}\`, with ${oAlias} taken out of the import that names it`;
    const bound = this.boundCalls.get(call);
    if (s.generated !== undefined) {
      const g = s.generated;
      if (bound !== undefined && !this.handed.has(bound)) return ` — its declaration is a draft generated from ${g}'s types, which says no word the code does not prove. What it answers is bound to ${bound}, which is only read, not called or handed on: if the call computes a value from what it is given, say so at the import, ${atImport}, or over the draft, in rx-types/${g}.d.rx, \`extend pure ${kind} ${name}\` — it is then computed again when what it reads changes. \`extend ${kind} ${name} instantiates\` (in rx-types/${g}.d.rx) is for a call that makes what lives with the component, state or an effect: it is called once, where it is bound, and what it answers is not computed again (MO-8l, MO-8y)`;
      if (bound !== undefined) return ` — its declaration is a draft generated from ${g}'s types, which says no word the code does not prove. Here what it answers is bound to a name where the block is made, as what a hook makes is: if it makes what lives with the component (state, an effect, a form), say so in rx-types/${g}.d.rx, \`extend ${kind} ${name} instantiates\` — it is then called once, where it is bound, and what it answers is not computed again; if it only computes a value, say that at the import, ${atImport}, or over the draft, \`extend pure ${kind} ${name}\`, which gives that check up (MO-8l, MO-8y)`;
      return ` — its declaration is a draft generated from ${g}'s types, which never guesses \`pure\`: if calling it writes nothing, and what it answers depends only on what it is given and on what does not change while the page is open (the host's locale and time zone, configuration set where the program starts; not the clock), say so at the import, ${atImport}, or over the draft, in rx-types/${g}.d.rx, \`extend pure ${kind} ${name}\` (MO-8l, MO-8y)`;
    }
    if (s.undeclared !== undefined) { const u = s.undeclared; return ` — ${u} has no declaration, and JavaScript nothing vouches for is io (R-io-4). Its row says what the call is: \`npx rx-declare ${u} --out ${u.startsWith(".") ? `${u.replace(/\.[cm]?[jt]sx?$/, "")}.d.rx` : `rx-types/${u}.d.rx`}\` drafts it from its types (a \`.d.ts\` beside it is TypeScript's, which the checker does not read); there, a part of what it answers that reads a signal is \`ref\` (\`[ref T, (v: T) => void]\`, as \`createSignal\`'s reading — \`() => T\` says only that it is a function) and ${bound !== undefined ? `called where the component is made, as here, the row needs no word: \`export ${kind} ${name}\` is io, and it is called once — \`pure\` is false of a primitive that makes a signal or an effect (guide/libraries.md, *A few lines of your own JavaScript*), and is for a ${kind} that only computes` : `the row is \`export pure ${kind} ${name}\` if calling it writes nothing (guide/libraries.md, *A few lines of your own JavaScript*)`}. Where what it answers is a plain value (a loader, a formatter), ${atImport} says the same`; }   // N7-3 (2026-12-02, the seventh review's b11)
    // N8-3: a row the project's declaration extends: the word goes in that \`extend\` row, which states no type (MO-8y)
    if (s.extended !== undefined && s.extendRow !== undefined) return ` — its row is the draft's, said over by its \`extend\` row in rx-types/${s.extended}.d.rx: where calling it only computes, that row says so — replace it with \`${mergeExtend(s.extendRow, { prefix: "pure" })}\`${bound !== undefined ? `; or, where what it answers lives with the component (state, an effect), with \`${mergeExtend(s.extendRow, { tail: "instantiates" })}\`` : ""} (an export has one \`extend\` row, MO-8y)`;
    if (s.extended !== undefined) return ` — its row is the draft's, said over by its \`extend\` row in rx-types/${s.extended}.d.rx: where calling it only computes, that row says so, \`extend pure ${kind} ${name}\`${bound !== undefined ? `, or \`instantiates\` at its end where what it answers lives with the component (state, an effect), \`extend ${kind} ${name}(…) instantiates\`` : ""} (MO-8y)`;
    const file = s.declaredIn; if (file === undefined) return "";
    const make = bound !== undefined ? `; where what it answers lives with the component (state, an effect), the row ends \`instantiates\` instead, \`export ${side}${kind} ${name}(…) … instantiates\`` : "";
    if (file.includes("node_modules/")) { const shown = file.split("node_modules/").pop(); return ` — its row in ${shown} (the package's own declaration) says it is io: where calling it only computes, say so over it, in rx-types/${from}.d.rx, \`extend pure ${kind} ${name}\`${bound !== undefined ? `, or \`extend ${kind} ${name} instantiates\` for one that makes what lives with the component` : ""} (MO-8y)`; }
    const base = file.split("/").pop(), shown = from.startsWith(".") && from.includes("/") ? `${from.slice(0, from.lastIndexOf("/"))}/${base}` : file.includes("rx-types/") ? `rx-types/${file.slice(file.lastIndexOf("rx-types/") + "rx-types/".length)}` : base;   // (the file as the import names its folder)
    return ` — its row in ${shown} says it is io (\`export ${side}${kind} ${name}\`, as a draft writes a row nothing proves \`pure\`): where calling it only computes, the row is \`export ${side}pure ${kind} ${name}\` — written in ${shown}, since \`pure\` on the import cannot lower a declared row (IMPORT_ROW_MISMATCH, MO-8b)${make}`;
  }
  /** SV-7a (2026-12-03): `new C(…)` where `C` is a JavaScript import, or a member of one (`new L.Map(…)`): its
   *  constructor, called — checked as the call `C(…)` is, by the row's words (io where none is written, R-io-4) */
  private jsMade(f: Expr, env: Env): boolean {
    let r = f; while (r.k === "member") r = r.o;
    if (r.k !== "id") return false;
    const s = env.lookup(r.name); return !!s && this.jsImports.has(s);
  }
  private refCalled(e: Extract<Expr, { k: "call" }>, env: Env) {
    const f = e.f; let what: string | undefined;
    if (f.k === "id") { const s = env.lookup(f.name); if (s?.foreign === "ref" && s.kind !== "fn") what = f.name; }
    else if ((f.k === "member" || f.k === "index") && f.o.k === "id") {
      const sh = env.lookup(f.o.name)?.foreign; const key = f.k === "member" ? f.p : litKey(f.i);
      if (sh && typeof sh === "object" && key !== undefined && ("items" in sh ? sh.items[Number(key)] : sh.fields.find(x => x[0] === key)?.[1]) === "ref") what = f.k === "member" ? `${f.o.name}.${f.p}` : `${f.o.name}[${key}]`;
    }
    if (what) this.err("REF_PART_CALLED", "MO-10b", `${what}() calls a \`ref\` part of a library's result, which .rx reads as the value its accessor answers: write \`${what}\` — the accessor is called where the part is read (a JavaScript fn that takes the accessor is given the library's object whole)`);
  }
  private expr(e: Expr, env: Env, ctx: Ctx, field?: string): void {
    const sp = spanOf(e); if (!sp) { this.exprIn(e, env, ctx, field); return; }
    const was = this.at; this.at = sp;
    try { this.exprIn(e, env, ctx, field); } finally { this.at = was; }
  }
  private exprIn(e: Expr, env: Env, ctx: Ctx, field?: string): void {
    if (e.k === "fn") {
      if (this.updaters.has(e)) { this.exprK(e, env, ctx, field); return; }                // a draft path's updater is applied where it is written: part of the callback, not a closure of its own
      const id = ++this.fnSeq; this.fnStack.push(id); const draftCb = this.draftFns.has(e); if (draftCb) this.draftCbs.push(id);
      try { this.exprK(e, env, ctx, field); } finally { if (draftCb) this.draftCbs.pop(); this.fnStack.pop(); }
      return;
    }
    this.exprK(e, env, ctx, field);
  }
  /** 10 SV-7a (revised 2026-11-29): a built-in where nothing binds its name — `Math.round(x)`, `Number(s)`, `Date.now()`.
   *  A member not on the list is UNBOUND; an io one (the clock, chance, the console) is called from imperative scope only
   *  (IO-2), and a namespace is read only through its members. True where `e` was one (nothing more to walk of it). The
   *  crate's `builtin_use`. */
  private builtinUse(e: Expr, env: Env, ctx: Ctx): boolean {
    // cold start's U3 (2026-12-02): the clock and chance only read, as a \`reads\` call does, and are honest where a \`reads\`
    // call is, made once (R-io-5): \`source today := new Date()\`, a constant of the module's top level
    const quiet = (what: string) => /^(new Date\(\)|Date\(\)|Date\.now|Math\.random)$/.test(what);
    const io = (what: string) => { if (ctx.scope === "imperative") return; if (quiet(what) && this.once(e, ctx)) return; if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${what} is io (${IO_WHY}); a fn is pure by definition`); else this.err("IO_IN_REACTIVE", "IO-2", `${what} is io (${IO_WHY}) and is in reactive scope (R-io-3): its value would differ between the server and the client and from one computation to the next — call it from a handler, an action or an effect's apply block, and keep what it answers in a source${quiet(what) ? ". Read once, as a source's first value (`source t := " + (what === "Date.now" || what === "Math.random" ? what + "()" : what) + "`, written again from a handler where it should change) or a constant of the module's top level, it is honest: nothing waits for it to change (R-io-5)" : ""}`); };
    if (e.k === "member" && e.o.k === "id") {
      const b = builtin(e.o.name, env.lookup(e.o.name)); if (!b) return false;
      const m = Object.hasOwn(b.members, e.p) ? b.members[e.p] : undefined;
      if (m === undefined) this.err("UNBOUND", "SV-7a", builtinMemberMissing(e.o.name, e.p));
      else if (m === "io") io(`${e.o.name}.${e.p}`);
      return true;
    }
    if (e.k === "id") {
      const b = builtin(e.name, env.lookup(e.name)); if (!b) return false;
      if (this.builtinCallees.has(e)) { if (b.call === "io" && !this.builtinMade.has(e)) io(`${e.name}()`); else if (this.builtinMade.has(e)) { if (!this.builtinMade.get(e)) io(`new ${e.name}()`); } else if (b.call === undefined) this.err("UNBOUND", "SV-7a", b.make === "io" ? `${e.name} is made, \`new ${e.name}(…)\` (10 SV-7a)` : `${e.name} is a built-in namespace, not a function: call one of its members — ${Object.keys(b.members).slice(0, 6).join(", ")}… (10 SV-7a)`); }
      else if (!b.value) this.err("UNBOUND", "SV-7a", (!Object.keys(b.members).length ? `${e.name} is a built-in ${b.make ? `made, \`new ${e.name}(…)\`` : `called, \`${e.name}(…)\``}, not a value of its own (10 SV-7a)` : `${e.name} is a built-in read through its members (\`${e.name}.${Object.keys(b.members)[0]}\`), not a value of its own (10 SV-7a)`) + builtinAsValue(e.name));
      return true;
    }
    return false;
  }
  /** 12 SF-5d (2026-12-02): a value only the browser has (\`export client const window: Window\`, \`@reactivescript/std/platform\`)
   *  is read where the browser is and the run is one moment: a handler, an action, an effect's apply block. Anywhere else
   *  its read is io (what it holds changes and tells nothing; the server has none). The crate's \`client_value_read\`. */
  private clientValueRead(name: string, ctx: Ctx) {
    const why = `${name} is the browser's own (\`export client const ${name}\`): what it holds changes without telling anything, and the server has none`;
    if (ctx.inFn) this.err("IO_IN_FN", "SF-5d", `${why}, so reading it is io; a fn is pure by definition — read it in the handler or the effect that calls the fn, and pass the fn what it read`);
    else this.err("IO_IN_REACTIVE", "SF-5d", `${why}, so reading it is io and is in reactive scope (R-io-3): read it in a handler, an action or an effect's apply block (\`effect () { … }\`), and keep what it answers in a source`);
  }
  /** SV-7a: built-ins written as what a call calls; `builtinMade`: written after `new`, with whether the call has arguments. */
  private builtinCallees = new WeakSet<Expr>();
  /** EF-5: a name whose UNBOUND its call said already (\`onCleanup(f)\`, with its own text). */
  private saidUnbound = new WeakSet<Expr>();
  private builtinMade = new WeakMap<Expr, boolean>();
  private exprK(e: Expr, env: Env, ctx: Ctx, field?: string): void {
    const go = (x: Expr) => this.expr(x, env, ctx);
    if ((e.k === "member" || e.k === "id") && this.builtinUse(e, env, ctx)) return;
    switch (e.k) {
      case "lit": return;
      case "id": { if (this.saidUnbound.has(e)) return; { const c = env.lookup(e.name); if (c?.kind === "comp" && c.compRegion?.key) this.escapes.add(c.compRegion.key); }   /* E-5a: a component as a value is applied by JS */ if (this.valueIds.has(e)) return; const s = this.resolve(e.name, env, ctx); if (s) this.draftHere(s, e.name); if (s?.updater && !this.updaterOk.has(e)) this.err("DRAFT_ESCAPES", "MO-10i", `${e.name} is a draft callback (it is given to a function that hands its parameter a library's draft, and writes it): it is used only there, \`setStore(${e.name})\` — called by hand, passed elsewhere or stored, it would be given something that is no draft, or keep one`);   /* MO-10i: a named draft callback is given to what hands it a draft, and used for nothing else */ if (s?.drafts?.length && !this.calleeIds.has(e)) this.err("DRAFT_ESCAPES", "MO-10i", `${e.name} hands its callback a library's draft: it is called by this name, with the callback written in the call (\`${e.name}((d) => { … })\`), and not passed, stored or given another name — a function that travels would be given a callback the checker cannot see; share the change as an action`);   /* MO-10i: such a function is called by its own name, where the callback is written */ if (s?.clientValue && ctx.scope !== "imperative" && !ctx.server) this.clientValueRead(e.name, ctx);   /* SF-5d */ if (s) this.wholeUse(e, env); if (s) this.model.read(s, ctx.scope === "imperative", false, field); if (s?.kind === "comp" && !(field !== undefined && s.factory)) this.err("COMPONENT_AS_VALUE", "RG-4a", `component ${e.name} used as a value: apply it in a view, or pass it where JS takes one: a JS component's prop typed \`Component\` or \`View\` (or, where its type holds components, the record or the array written there), or a JS fn's arguments (MO-11c, MO-11t, MO-11f, MO-11s)`);   /* MO-11m: a made component's properties (`Router.paths`) are values */ if (s?.kind === "context") this.err("CONTEXT_AS_VALUE", "RG-7", `context ${e.name} used as a value: read the nearest provision with \`use ${e.name}\``); return; }
      case "pre": { const s = this.resolve(e.name, env, ctx); if (s) this.model.read(s, ctx.scope === "imperative", true); if (s && (!reactiveKinds.has(s.kind) || s.kind === "props")) this.err("PRE_OF_NON_REACTIVE", "C-2", s.kind === "props" ? `pre of ${e.name}: props are not a value of their own — name the field, \`x = ${e.name}.x\`, and read \`pre x\`` : `pre of ${e.name}, which is not reactive`); if (e.init) go(e.init); return; }
      case "use": { if (ctx.server) this.err("SERVER_CAPTURE", "SF-3", `a server function's body reads \`use ${e.name}\`: a provision is the client's — pass it as an argument`); const c = this.ctxOf(e.name, env); if (c?.ctx!.view && (c.ctx!.view.fn || e !== this.shownUse)) this.err("VIEW_NOT_SHOWN", "RG-4c", `context ${e.name} holds a view, and a view is only shown: ${c.ctx!.view.fn ? `\`<use.${e.name} … />\`` : `\`{use ${e.name}}\``} in a view, where it is made and owned — it is not read as a value, asked, kept, given on or provided again`); if (c) { this.model.read(c, ctx.scope === "imperative"); } if (c && !c.ctx!.dflt) this.uses.push({ region: env.region, name: c.ctx!.key, line: this.line, at: this.at, display: e.name, ...(this.ownCtx.includes(e.name) ? { above: true } : {}) }); return; }
      case "peek": this.model.snap++; go(e.e); this.model.snap--; return;                  // E-5: a snapshot
      case "latest": case "pending": {
        // (re-check 16's M5) `pending? x` of a source that asks nothing: read again once every write and `affects` is known
        if (e.k === "pending") { let r = e.e; while (r.k === "member" || r.k === "index") r = r.o; const t = r.k === "id" ? env.lookup(r.name) : undefined; if (r.k === "id" && t?.kind === "source" && !t.question && !t.imported) this.probedPlain.push({ t, name: r.name, line: this.line, at: spanOf(e) ?? this.at }); }
        const save = this.model.probe; this.model.probe = e.k; go(e.e); this.model.probe = save; return; }   // R-9, R-12: probes
      case "un": this.wholeOk.add(e.e); go(e.e); return;                                  // `!q`, `typeof q`: no field of it is read
      case "spread": go(e.e); return;
      case "omit": {                                                                       // MO-10f: the rest of a result is a value: every field that holds or fails is named beside it
        const x = e.e; const t = x.k === "id" ? env.lookup(x.name) : undefined;
        if (t && (t.held ?? []).every(h => e.keys.some(k => h[0] === k || h[0].startsWith(`${k}.`)))) this.wholeOk.add(x);
        go(x); return;
      }
      case "await":
        this.awaited.add(e.e);                                                               // MO-10b: a promise that is awaited is asked for
        if (ctx.scope === "imperative" && !this.stmtAwaits.has(e)) this.err("AWAIT_IN_EXPRESSION", "AC-1", `\`${show(e)}\` inside an expression of imperative scope: a run suspends only at a statement — bind it first, \`let v = ${show(e)}\` (a \`catch (e) => alt\` may follow it)`);
        // ST-5a (bug 42): a seed is taken once, and a source written `:=` has no question to wait on
        else if (ctx.scope === "reactive" && this.seed && this.fnStack.length === this.seed.depth) this.err("AWAIT_IN_EXPRESSION", "ST-5a", `\`${show(e)}\` in the seed of \`source ${this.seed.name} := …\`: a seed is a snapshot, taken once, with nothing to wait on — write \`source ${this.seed.name} = …\`, a source whose question waits and is asked again when what it reads changes, and which a write overrides`);
        // R-1, 07 §3: an `await` is a flight of the expression it is written in; a closure's and a lifted fn's (E-9) body is computed wherever it is called
        else if (ctx.scope === "reactive" && (ctx.lifted || this.fnStack.length)) this.err("AWAIT_IN_EXPRESSION", "R-1", ctx.lifted && !this.fnStack.length ? `\`${show(e)}\` in a fn that declares nothing: its call is a part of the expression that calls it (E-9), and has no flight of its own — answer the promise and await it at the call (\`fn f(…) => ${show(e.e)}\`, \`x = await f(…)\`), or name the answer in the block, \`r = ${show(e)}\` then \`r\`, with each parameter it follows declared \`ref\`` : `\`${show(e)}\` in a closure of reactive scope: a closure is called where it is called, and has no flight of its own — await in an equation, and use its name`);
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
      case "throw": go(e.e); return;
      case "catch": {
        if (e.e.k !== "await") this.err("CATCH_NOT_ON_AWAIT", "R-f-4", `\`${show(e.e)} catch …\`: a catch follows an \`await\` — its rejection becomes an answer. A failure read from a value belongs to its own section: show it under \`errored fallback(e) { … } { … }\` where it is read`);
        go(e.e); if (e.classes) for (const n of e.classes) this.errClass(n, env, e);
        const inner = new Env(env, env.region); if (e.name) inner.vars.set(e.name, { kind: "value", name: e.name, region: env.region, line: this.line });
        this.expr(e.alt, inner, ctx); return;
      }
      case "bin":                                                                         // MO-10f: comparing a result, or testing it, reads no field of it
        if (e.op === "==" || e.op === "!=" || e.op === "===" || e.op === "!==") { this.wholeOk.add(e.l); this.wholeOk.add(e.r); } else if (e.op === "&&") this.wholeOk.add(e.l);
        go(e.l); go(e.r); return;
      case "if": this.wholeOk.add(e.c); go(e.c); go(e.t); go(e.f); return;
      case "tpl": for (const p of e.parts) if (typeof p !== "string") go(p); return;
      case "member":
        this.wholeOk.add(e.o); this.heldMember(e, env); this.wholeUse(e, env); this.partUse(e, env); if (e.o.k === "id") this.expr(e.o, env, ctx, e.p); else go(e.o); return;
      case "index": this.wholeOk.add(e.o); this.heldMember(e, env); this.wholeUse(e, env); this.partUse(e, env); go(e.o); go(e.i); return;
      // B3 (2026-11-26): a statement closure written as an item of a list or a field of a record is an io value, as an action
      // named there is: carried freely, its body an io scope, and refused where it is called while the view computes (R-io-3)
      case "arr": for (const x of e.items) if (x.k === "fn" && x.stmts) this.callbackFns.add(x); e.items.forEach(go); return;
      case "rec": for (const f of e.fields) if (!("spread" in f) && f.v.k === "fn" && f.v.stmts) this.callbackFns.add(f.v); for (const f of e.fields) go("spread" in f ? f.spread : f.v); return;
      case "call": {
        if (ctx.scope === "reactive") this.markHanded(e, env);
        this.refAccessor(e, env);
        // EF-5 (2026-12-02, rx-remaining B2-4): Solid's \`onCleanup(f)\` in an effect is the apply block's \`return f\`, said with its own text
        // R-f-1 (round H, re-check 18's c08): \`new Error("no item " + str(id))\` — the error class to declare, and this call
        // written with it, its own message (it printed \`throw Failed("…")\`, a template whose argument was the author's to fill)
        if (e.make && e.f.k === "id" && JS_ERRORS.has(e.f.name) && !env.lookup(e.f.name) && !lang(env, e.f.name)) {
          this.saidUnbound.add(e.f);
          const has = env.lookup("Failed")?.kind === "errclass", args = e.args.length ? e.args.map(a => this.srcOf(a)).join(", ") : `"${e.f.name}"`;
          this.err("UNBOUND", "SCOPE", `${e.f.name} is not declared here: a failure in .rx is an error class the program declares (R-f-1)${has ? "" : " — declare one at the module's top, \`error Failed(message: string) => message\`,"} and throw it: write \`Failed(${args})\` in place of \`${this.srcOf(e)}\` (line ${this.line}; its \`message\` is what it says); a \`catch\` or an \`errored\` region that names \`Error\` takes every failure`);
        }
        if (e.f.k === "id" && e.f.name === "onCleanup" && !env.lookup("onCleanup") && !lang(env, "onCleanup") && e.args.length === 1) { this.saidUnbound.add(e.f); this.err("UNBOUND", "EF-5", `onCleanup is not declared here: it is Solid's, and in .rx an effect's cleanup is what its apply block returns, run before its next run and when the effect goes (EF-5) — write \`return ${this.srcOf(e.args[0])}\` as the block's last statement, in place of \`onCleanup(${this.srcOf(e.args[0])})\``); }
        if (e.f.k === "id" && builtin(e.f.name, env.lookup(e.f.name))) { this.builtinCallees.add(e.f); if (e.make) this.builtinMade.set(e.f, e.args.length > 0 && builtin(e.f.name, env.lookup(e.f.name))!.make !== "io"); }   // SV-7a
        if (e.make && !(e.f.k === "id" && builtin(e.f.name, env.lookup(e.f.name))?.make) && !this.jsMade(e.f, env)) { if (!(e.f.k === "id" && !env.lookup(e.f.name) && (stdPlatform(e.f.name) || JS_ERRORS.has(e.f.name)))) this.err("UNBOUND", "SV-7a", madeMsg(show(e.f))); }   /* SV-7f: a class of the platform's — the name's UNBOUND prints its import */
        this.refCalled(e, env);
        this.callMarks(e.f, e.args, env);
        { const s = e.f.k === "id" ? env.lookup(e.f.name) : undefined, o = e.f.k === "member" && e.f.o.k === "id" ? env.lookup(e.f.o.name) : undefined;   // C-3: a store's setter called — read for aliases once every write is known
          const r = s?.drafts?.length ? this.storeRoot(s) : o ? this.storeRoot(o) : undefined, ds = s?.drafts?.length ? s.drafts : r && e.f.k === "member" && Object.prototype.hasOwnProperty.call(r.partDrafts!, e.f.p) ? r.partDrafts![e.f.p] : undefined;
          if (r && ds) this.storeCalls.push({ root: r, drafts: ds, call: e, env, line: this.line }); }
        // MO-8j (2026-11-26): an action or an io value given by name to what calls it while the call runs is called here,
        // as its closure `(x) => name(x)` is: the language's own methods and functions that call what they are given, and a
        // fn of the module whose body calls that parameter. What may keep it (a JavaScript import, a prop) is as it was.
        // W2 (2026-11-26): what holds io, at the paths the callee calls — a fn of the module or one imported calls the
        // paths of its parameter `calledOf` says (through a list, a record, a second fn); a calling method of the language
        // calls the function it is given, and a fn of the module given to it is handed each item of what it runs over
        if (ctx.scope === "reactive") this.ioGiven(e, env, !!ctx.inFn);
        // W-1a (2026-11-22): the value of a source, an equation or a prop is changed by a write, never in place:
        // `rows.push(x)` changes the array every reader holds and tells none of them
        if (e.f.k === "member" && ARRAY_MUTATORS.has(e.f.p) && !this.draftChain(e.f.o, env)) {
          const place = this.inPlace(e.f.o, env), what = place?.what;
          if (what !== undefined && place!.unsaid) this.err("MUTATION_IN_PLACE", "W-1a", `${show(e.f)}(…) would change ${what} in place: nothing says what ${show(e.f.o)} is (no type is written for it, or \`any\`, and its first value is what JavaScript answered), and \`${e.f.p}\` is the Array method that changes a list where it stands — a source holds data, which a write (\`:=\`) changes and tells its readers of: write the new value, \`${show(e.f.o)} := v => ${UPDATED[e.f.p] ?? "…"}\`, in the block that declares the source (and type the source: \`source x: T := …\`). A JavaScript object with a method of this name is named by an equation (\`x = make()\`), not held in a source`);
          else if (what !== undefined) {
            const o = show(e.f.o);
            const turn = this.turnPlace(e.f.o, env);
            const fix = turn ? `${turn.name} is a turn of a loop over ${turn.list}: the row itself, not a copy — write it at the row's place, \`let i = ${turn.list}.findIndex(…); ${turn.list}[i]${turn.rest} := v => ${UPDATED[e.f.p] ?? "…"}\`, in the block that declares the source (or through an action it exports)`
              : what.startsWith("a row of ") ? `${o} is the row itself (what \`find\` and \`at\` answer, what a method's callback is handed, and what a copy of the list — a spread, \`filter\`, \`slice\`, \`Array.from\`, \`Object.values\` — still holds), not a copy: write it at the row's place, \`let i = xs.findIndex(…); xs[i].field := v => ${UPDATED[e.f.p] ?? "…"}\` (W-6: an updater of a path), in the block that declares the source (or through an action it exports)`
              : e.f.p === "sort" ? `\`${o}.toSorted(…)\` gives a sorted copy` : e.f.p === "reverse" ? `\`${o}.toReversed()\` gives a reversed copy` : e.f.p === "splice" ? `\`${o}.toSpliced(…)\` gives a changed copy` : `write the new value, \`${o} := v => ${UPDATED[e.f.p] ?? "…"}\`, in the block that declares the source (or through an action it exports)`;   // (2026-12-01, the sixth review's N6-10: it named \`xs\` whatever the source was)
            this.err("MUTATION_IN_PLACE", "W-1a", `${show(e.f)}(…) changes ${what} in place: the value of a source, an equation or a prop is changed by a write (\`:=\`), which tells its readers — a change in place tells none, and changes what every other reader of it holds; ${fix}`);
          }
        }
        // W-1a (2026-11-29): a Map, a Set or a Date by its declared type (the language has no `new`: such a value comes from
        // JavaScript, typed) is changed by its methods behind every reader — Solid's store wraps records and arrays, not
        // them (`isWrappable`). A draft's path has no type the checker reads (a library's draft is its generic T)
        if (e.f.k === "member") { const b = this.builtinOf(e.f.o, env) ?? (BUILTIN_MUTATORS.Date.includes(e.f.p) && this.unsaid(e.f.o, env) ? "Date" : undefined); if (b && BUILTIN_MUTATORS[b].includes(e.f.p)) {
          const what = this.reactivePlace(e.f.o, env);
          if (what !== undefined) this.err("MUTATION_IN_PLACE", "W-1a", `${show(e.f)}(…) changes ${what} in place: a ${b} is changed by its methods, which tell no reader — Solid tracks a store's records and arrays, not what is inside a ${b} — write a new value (\`x := copied(x, …)\`, from a JS fn that answers a new ${b}), or hold it as a list or a record`);
        } }
        // W-1a (2026-11-27, the apps hunt): a fn of the module whose body changes a parameter in place (`ys.sort(…)`, through a
        // name for it or another fn that does) changes what it is given: given the value of a source, an equation or a prop,
        // that is the change in place a write would have told (`sorted = sortedCopy(xs)` showed xs unsorted, and sorted too)
        if (e.f.k === "id") { const t = env.lookup(e.f.name); if (t?.kind === "fn" && t.fnDecl && t.declEnv) for (const [i, how, below] of this.mutatedParams(t)) {
          const a = e.args[i]; if (!a || a.k === "spread" || this.draftChain(a, env)) continue;
          const what = this.inPlace(pathExpr(a, below), env)?.what;
          if (what !== undefined) this.err("MUTATION_IN_PLACE", "W-1a", `${e.f.name}(…) changes ${what} in place: its body calls \`${how}\` on what it is given — the value of a source, an equation or a prop is changed by a write (\`:=\`), which tells its readers; a change in place tells none, and changes what every other reader holds: take a copy in the fn (\`toSorted\`, \`toReversed\`, \`toSpliced\`, \`[...xs]\`)`);
        } }
        // W-1a (2026-11-30): …and a closure of the module, under whatever names it (a local, a field of a record written out, an
        // arm of a choice): `let add = (xs) => { xs.push(1) }; add(todos)` was accepted, and the push lost
        if (!(e.f.k === "id" && env.lookup(e.f.name)?.kind === "fn")) for (const c of this.calleesOf(e.f, env, undefined, 0) ?? []) if (c.fn && !c.ov) for (const [i, how, below] of this.closureMutates(c.fn, c.env)) {
          const a = e.args[i + Math.max(c.skip ?? 0, 0)]; if (!a || a.k === "spread" || c.skip === -1 || this.draftChain(a, env)) continue;
          const what = this.inPlace(pathExpr(a, below), env)?.what;
          if (what !== undefined) this.err("MUTATION_IN_PLACE", "W-1a", `${show(e.f)}(…) changes ${what} in place: the closure it calls does \`${how}\` on what it is given — the value of a source, an equation or a prop is changed by a write (\`:=\`), which tells its readers; a change in place tells none, and changes what every other reader holds: give it a copy (\`[...xs]\`) and write what it made, or take a copy in the closure (\`toSorted\`, \`toReversed\`, \`toSpliced\`, \`[...xs]\`)`);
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
        if (ctx.scope !== "imperative" && this.voidMethod(e.f, env)) {
          if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${show(e.f)}(…) is io (its declaration says it answers nothing: it is called for what it does); a fn is pure by definition`);
          else if (this.providedAction(e.f, env)) this.err("ACTION_CALLED_IN_OWNED_SCOPE", "IO-2", `${show(e.f)}(…) is an action (what the context provides there), called in reactive scope (R-io-3): it would run, and write, while the view computes — call it from a handler or an action`);
          else { const d = this.draftedIo(e.f, env); this.err("IO_IN_REACTIVE", "IO-2", `${show(e.f)}(…) is io and is called in reactive scope (R-io-3): ${d ? `its declaration is a draft generated from ${d[0]}'s types, which marks a function a call answers \`io\` unless the code shows it only computes (MO-8v) — where it only computes, write ${d[1]}'s row in rx-types/${d[0]}.d.rx with that \`io\` taken out, which is read over the draft (MO-8y); otherwise call it from a handler or an action` : "its declaration says it answers nothing (`() => void`, or marks it `io`), so it is called for what it does — from a handler or an action"}`); }
        }
        // MO-8y (2026-11-29): a function of a result whose type the row names and does not write out is JavaScript nothing
        // vouches for, as any undeclared one is (R-io-4)
        if (ctx.scope !== "imperative" && !this.awaited.has(e) && !this.voidMethod(e.f, env) && !this.promiseMethod(e.f, env)) { const u = this.unwrittenMethod(e.f, env); if (u) {
          if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${show(e.f)}(…) is io (a function of ${u[0]}, a JS result whose declaration marks it \`io\`, or names the result's type and not what its functions do, 09 MO-8y); a fn is pure by definition`);
          else this.err("IO_IN_REACTIVE", "IO-2", `${show(e.f)}(…) is io and is called in reactive scope (R-io-3): it is a function of ${u[0]}, a JS result whose declaration marks it \`io\`, or names the result's type and the fields that hold or fail and not what its functions do (09 MO-8y, R-io-4) — call it from a handler or an action; one that only computes is declared in the row, written whole (\`export fn …: { …; ${u[1]}: () => T }\`)`);
        } }
        // …and one that answers a promise starts work: not awaited, nothing waits for it and the view reads a promise
        if (ctx.scope !== "imperative" && !this.awaited.has(e) && !this.voidMethod(e.f, env) && this.promiseMethod(e.f, env)) {
          if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${show(e.f)}(…) is io (its declaration says it answers a promise: calling it starts work); a fn is pure by definition`);
          else this.err("IO_IN_REACTIVE", "IO-2", `${show(e.f)}(…) is io and is called in reactive scope (R-io-3): its declaration says it answers a promise, so calling it starts work, here on every computation, with nothing waiting for it — call it from a handler or an action; if it only asks, \`await\` it`);
        }
        // R-io-3: …and an action that a value carries (a fn's result, a record of this module's) is one wherever it is called
        // SC-4b: a handler the component is given (`props.onPick`, `props.ref`) is called when its event happens
        const given = ctx.scope !== "imperative" && !this.voidMethod(e.f, env) && this.handlerProp(e.f, env);
        if (given) this.err(ctx.inFn ? "IO_IN_FN" : "IO_IN_REACTIVE", ctx.inFn ? "R-io-2" : "IO-2", `${show(e.f)}(…) is a handler the component is given (SC-4b), called in reactive scope (R-io-3): where the component is applied its closure may write, so it would write while the view computes — call it from a handler or an action, or give it on to an element (\`onClick={${show(e.f)}}\`)`);
        if (ctx.scope !== "imperative" && !given && !this.voidMethod(e.f, env)) this.carriedAction(e, env, deep => { const callee = e.f.k === "if" || e.f.k === "bin" || e.f.k === "catch" || e.f.k === "await" ? `(${show(e.f)})` : show(e.f); const what = deep ? `may be io (it is made from a value that holds an action or a statement closure, by a form that does not say where it went: R-io-3d)` : undefined;
          if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${callee}(…) ${what ?? "is io (an action)"}; a fn is pure by definition`);
          else this.err("ACTION_CALLED_IN_OWNED_SCOPE", "IO-2", `${callee}(…) ${what ? `${what}, and is` : "is an action,"} called in reactive scope (R-io-3): it would run, and write, while the view computes — call it from a handler or an action`); });
        // MO-8t: a method of an io import, with no row of its own, is io as its object is
        { const of = ctx.scope !== "imperative" && !this.voidMethod(e.f, env) && !this.promiseMethod(e.f, env) ? this.ioMember(e.f, env) : undefined;
          const ro = of !== undefined ? this.importOf((e.f as { o: Expr }).o, env)?.s : undefined;   // MO-15f: a method of a `reads` import reads too
          if (of !== undefined && ro?.reads) { if (!this.once(e, ctx)) this.readsRefusal(ro, show(e.f), ctx, e); }
          else if (of !== undefined) {
            if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${show(e.f)}(…) is io (a method of ${of}, which no row says is \`pure\`); a fn is pure by definition`);
            else this.err("IO_IN_REACTIVE", "IO-2", `${show(e.f)}(…) is io and is called in reactive scope (R-io-3): it is a method of ${of}, which is io (an import with no declaration, or a declared \`fn\`), and no row says it is \`pure\` — call it from a handler or an action; if it only reads, ${this.memberFix(e.f, env, of)} (MO-8t)`);
          } }
        if (e.f.k === "id" && lang(env, e.f.name) === "until") {                  // AC-6: `until(() => p)`, a function of the language (Solid's until)
          if (ctx.scope === "reactive") this.err("IO_IN_REACTIVE", "AC-6", "until(…) waits for the world to confirm a condition: it is called from imperative scope (an action or a handler), and awaited");
          const p = e.args[0];
          if (e.args.length !== 1 || !p || p.k !== "fn" || p.params.length) { this.err("UNTIL_PREDICATE", "AC-6", "until takes a predicate, `until(() => e)`: a value would be read once and never change"); e.args.forEach(go); return; }
          this.expr(p, env, { scope: "reactive", server: ctx.server });                         // the predicate is reactive scope: it reads, tracked; it does not write
          return;
        }
        if (e.f.k === "id" && ["onSettled", "onFlush"].includes(lang(env, e.f.name)!)) {   // EF-7, EF-8: Solid's onSettled / onFlush, functions of the language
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
          // MO-15f (R-io-5): a call that writes nothing and reads what may change is honest where it is asked once
          if (ctx.scope === "reactive" && s?.reads && !this.once(e, ctx)) this.readsRefusal(s, `${e.make ? "new " : ""}${e.f.name}`, ctx, e);
          else if (ctx.scope === "reactive" && (s?.io || lang(env, e.f.name) === "log") && !s?.reads) {
            const nw = e.make ? "new " : "";
            if (ctx.inFn) this.err("IO_IN_FN", "R-io-2", `${nw}${e.f.name}(…) is io; a fn is pure by definition${s && (this.jsImports.has(s) || s.importAs) ? this.ioFix(s, !!e.make, e) : ""}`);   // (R10-4's B, 2026-12-05: a method's row, `toaster.show`, is the import's too)
            else {
              let gen = s ? this.ioFix(s, !!e.make, e) : "";
              // R9-3: inside a closure given to a JS fn, the innermost one's way through
              const sp = spanOf(e);
              if (s?.kind === "action" && !gen && sp) { const at = this.givenAct.filter(([a, b]) => a <= sp[0] && sp[1] <= b).sort((x, y) => (x[1] - x[0]) - (y[1] - y[0]))[0]; if (at) gen = at[2]; }
              this.err(s?.kind === "action" ? "ACTION_CALLED_IN_OWNED_SCOPE" : "IO_IN_REACTIVE", "IO-2", `${nw}${e.f.name}(…) is io and is called in reactive scope (R-io-3)${s?.ioVia ? ` — its server body calls ${s.ioVia}${this.serverIoFix(s.ioVia, e.f.name, env)}` : ""}${gen}${s && s.kind !== "action" && this.once(e, ctx) ? this.readsHint(s, e) : ""}`);
            }
            // (2026-12-01, the sixth review's a08) the components it is given: what is above them is not followed
            if (!ctx.inFn && s?.kind !== "action") { const comps: string[] = []; const walk = (x: Expr): void => { if (x.k === "id") { if (env.lookup(x.name)?.kind === "comp" && !comps.includes(x.name)) comps.push(x.name); } else if (x.k === "rec") { for (const f of x.fields) walk("spread" in f ? f.spread : f.v); } else if (x.k === "arr") x.items.forEach(walk); else if (x.k === "call") x.args.forEach(walk); else if (x.k === "spread") walk(x.e); }; e.args.forEach(walk); for (const c of comps) if (!this.ioComps.has(c)) this.ioComps.set(c, [e.f.name, this.line]); }
          }
          if (s?.side === "client" && ctx.scope === "reactive" && !ctx.server && !this.awaitedCalls.has(e)) this.err("CLIENT_NOT_AWAITED", "SF-5b", `${e.f.name}(…) is \`client\` JS: in reactive scope it is awaited — a client question, asked once the browser has the page (SV-7b) — never called for its value now`);
          if (s?.generated && ctx.scope === "imperative" ? s.makes && !this.refCalls.has(e) : s?.kind === "fn" && s.instantiating) this.err("INSTANTIATION_NOT_BOUND", "E-9", `${e.f.name}(…) ${s?.kind === "fn" && s.fnDecl ? instantiatesWhy(s.fnDecl) : "declares state or reads a context"}: bind it, \`x = ${e.make ? "new " : ""}${e.f.name}(…)\` (RG-6)`);
          if (s?.kind === "comp") this.err("COMPONENT_AS_VALUE", "RG-4a", `component ${e.f.name} called as a function: apply it in a view`);
          if (s?.kind === "action") { e.args.forEach((a, i) => this.argsGiven(s, i).push({ e: a, env })); }   // R-io-3f
          this.markCallbacks(e.args, s?.cbs);
          if (ctx.scope === "reactive") this.jsGiven(e, s, env);   // B3
          this.spreadArgs(e, s, env);   // AC-1f, R10-3
          if (s?.kind === "action" && s.arity !== undefined && (e.args.length > s.arity || e.args.length < (s.arityMin ?? s.arity))) this.err("ARGUMENT_COUNT", "AC-1f", `${e.f.name} takes ${s.arityMin !== undefined ? `${s.arityMin} to ${s.arity} arguments` : s.arity === 0 ? "no arguments" : s.arity === 1 ? "1 argument" : `${s.arity} arguments`} and is called with ${e.args.length}: an action's parameters are its whole input — pass each one, and nothing it does not declare`);
          this.model.call(s);
          if (s && (s.kind === "import" || (s.kind === "fn" && s.foreign !== undefined)) && s.foreign !== "comp") this.unplaced(e, env, s);   // MO-11s, MO-11u
        }
        go(e.f); e.args.forEach(go); return;
      }
      case "fn": {
        const inner = new Env(env, env.region); const drafts = this.draftFns.get(e); const srcs = this.fnSrcs.get(e) ?? [];
        const rows = drafts ? undefined : this.rowFns.get(e);
        e.params.forEach((p, j) => inner.vars.set(p, { kind: "value", name: p, region: env.region, line: this.line, srcs: [...srcs], ofFn: e, ...(drafts?.includes(j) ? { jsDraft: true, draftFn: this.fnStack[this.fnStack.length - 1] } : {}), ...(rows?.ks.includes(j) ? { turnOf: { e: rows.e, env: rows.env } } : {}), ...(j === 0 && !drafts && this.accFns.has(e) ? { accOf: this.accFns.get(e)! } : !drafts && !rows?.ks.includes(j) && this.rxGiven.has(e) && !(j === 0 && this.accFns.has(e)) ? { givenRx: true as const } : {}) }));   // MO-10k: what the parameter may be given; MO-10i
        { const it = this.itemOf.get(e); const p = it && e.params[it.k]; if (it && p !== undefined) inner.vars.get(p)!.itemSrc = { e: it.e, env: it.env };   // W2: it holds what an item of the list holds (read once every write is known)
          const h = this.handedOf.get(e); if (h) e.params.forEach((q, j) => { if (!(it && j === it.k) && (h.only === undefined || h.only === j)) inner.vars.get(q)!.mayGet = h.srcs; }); }   // W2: an item of what a calling method runs over
        if (e.stmts) {
          if (ctx.scope === "reactive" && !this.callbackFns.has(e)) { this.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", this.jsProp?.e === e ? `a statement-bodied closure given ${this.jsProp.tail}` : this.givenTail.has(e) ? `a statement-bodied closure given ${this.givenTail.get(e)}` : `a statement-bodied closure in reactive scope (SC-3: a closure created here is a pure function)${actionSpelling(e.params, e.ptypes, env)}`); return; }
          const why = ctx.server ? null : inferredAction(e.stmts);                          // AC-1b: an arrow that guesses, or writes and awaits, is an action
          this.stmts(e.stmts, inner, { scope: "imperative", server: ctx.server, inAction: !!why });
          if (why) this.actions.push({ name: `inferred here (AC-1b: ${triggerText(why)})`, body: e.stmts, env: inner, line: this.line, at: this.at, params: e.params });
          if (!ctx.server) this.runChecks(e.stmts, inner, !!why, e.params, !!why, this.runScope(inner));
          if (!why && !ctx.server && stmtsAwait(e.stmts)) this.awaitThenCall(e, inner);   // AC-1m
          if (!ctx.server) this.lateCallbacks(e.stmts, inner, n => inner.vars.get(n)?.ofFn === e);   // AC-1n
          return;
        }
        // MO-10g (R9-3, 2026-12-04): an expression closure where a handler is taken (`listen(() => bump())`, `cb: handler`)
        // is imperative scope, as a statement-bodied one there is: the action it calls was refused (ACTION_CALLED_IN_OWNED_SCOPE)
        this.expr(e.body, inner, { scope: this.callbackFns.has(e) ? "imperative" : ctx.scope, inFn: ctx.inFn, server: ctx.server });
        if (!ctx.server && (this.callbackFns.has(e) || ctx.scope === "imperative")) this.lateCallbacks([{ k: "expr", e: e.body }], inner, n => inner.vars.get(n)?.ofFn === e, false, true);   // AC-1n: `() => load().then(…)`, a handler with no braces (re-check 16)
        return;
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

  /** 06 AC-1n (2026-12-02, re-check 15's F-A): a closure a handler or an action gives to what calls it later — a promise's
   *  \`.then\`/\`.catch\`/\`.finally\`, a JS fn's parameter (or option field) declared \`handler\` — and that writes a source
   *  plainly is refused: its write lands when the call comes back, in the order the calls come back, and no run orders it
   *  (the handler is no action, AC-1b; the callback is no run), so of two clicks the older answer can show (p03, p41). A
   *  promise's callback is the run's own steps after an \`await\`: printed so, \`let r = await load(…); shown := r\`,
   *  where AC-1l orders it. A library's callback may be called many times (a listener), so no run's order fits it: the
   *  call is awaited as a promise whose \`res\` is the callback (\`await new Promise((res) => f(…, res))\`), and the
   *  functional write (W-6, every call's lands) is printed for a listener. Of a \`handler\` callback only a write of what
   *  it is called with is refused (a listener's constant is no answer). A listener (\`listener(…)\`), a timer, a
   *  functional write and a guess are not this. The crate's \`late_callbacks\`. */
  /** the actions a message printed: each a name of its own, and none the scope has (re-check 16's M2) */
  private lateNames = new Map<string, number>();
  private lateName(k: string, env: Env): string { for (;;) { const n = (this.lateNames.get(k) ?? 0) + 1; this.lateNames.set(k, n); const name = n === 1 ? k : `${k}${n}`; if (!env.lookup(name)) return name; } }
  private lateCallbacks(body: Stmt[], env: Env, given: (name: string) => boolean = () => false, declared = false, bare = false) {
    type Fn = Extract<Expr, { k: "fn" }>; type Call = Extract<Expr, { k: "call" }>;
    const plainWrites = (ss: Stmt[], params: string[]): Extract<Stmt, { k: "write" }>[] => ss.flatMap((x): Extract<Stmt, { k: "write" }>[] =>
      x.k === "write" ? (!params.includes(x.target.name) && x.e.k !== "fn" && (x.target.ctx || env.lookup(x.target.name)?.kind === "source") ? [x] : [])
      : x.k === "sif" ? [...plainWrites(x.t, params), ...plainWrites(x.f, params)] : x.k === "for" ? plainWrites(x.body, params)
      : x.k === "try" ? [...plainWrites(x.body, params), ...plainWrites(x.handler ?? [], params), ...plainWrites(x.fin ?? [], params)] : []);
    const inner = (fn: Fn): string => { const t = this.srcOf(fn), a = t.indexOf("=>"); const b = a < 0 ? t : t.slice(a + 2).trim(); return b.startsWith("{") && b.endsWith("}") ? b.slice(1, -1).trim() : b; };
    // the closures this body binds (`let done = (r) => { … }`), and every name it binds: what a printed action cannot see
    const locals = new Map<string, Fn>(), bound = new Set<string>();
    const bind = (ss: Stmt[]) => { for (const x of ss) { if (x.k === "let") { bound.add(x.name); if (x.e.k === "fn") locals.set(x.name, x.e); } else if (x.k === "sif") { bind(x.t); bind(x.f); } else if (x.k === "for") bind(x.body); else if (x.k === "try") { bind(x.body); bind(x.handler ?? []); bind(x.fin ?? []); } } };
    bind(body);
    // (re-check 16's F2) what a call calls, where calling it late is a write nothing orders: an action, a function given
    // (a prop's, a context's, a parameter), a closure that writes — of the component, or one this body binds
    const callsIn = (e: Expr, out: Call[] = []): Call[] => { if (e.k === "fn") return out; if (e.k === "call") out.push(e); for (const x of subExprs(e)) callsIn(x, out); return out; };
    const stmtCalls = (ss: Stmt[], out: Call[] = []): Call[] => { for (const x of ss) {
      if (x.k === "expr" || x.k === "let" || x.k === "write" || x.k === "optimistic" || x.k === "throw") callsIn(x.e, out); else if (x.k === "return") { if (x.e) callsIn(x.e, out); }
      else if (x.k === "sif") { callsIn(x.c, out); stmtCalls(x.t, out); stmtCalls(x.f, out); } else if (x.k === "for") { callsIn(x.e, out); stmtCalls(x.body, out); }
      else if (x.k === "try") { stmtCalls(x.body, out); stmtCalls(x.handler ?? [], out); stmtCalls(x.fin ?? [], out); } } return out; };
    const fnCalls = (fn: Fn): Call[] => fn.stmts ? stmtCalls(fn.stmts) : callsIn(fn.body);
    const lateCallee = (f: Expr, depth = 0): { who: string; local: boolean } | undefined => {
      if (f.k === "id" && locals.has(f.name)) { const c = locals.get(f.name)!; return depth < 4 && ((c.stmts && plainWrites(c.stmts, c.params).length > 0) || fnCalls(c).some(x => lateCallee(x.f, depth + 1))) ? { who: `${f.name}, a closure that writes`, local: true } : undefined; }
      // (a declared action's parameter; a closure's is not read as one: `new Promise((res) => after(…, res))` hands on its own)
      if (f.k === "id" && declared && given(f.name)) return { who: `${f.name}, a function it is given`, local: false };
      const who = this.givenCallee(f, env, f); return who ? { who, local: false } : undefined;
    };
    // a callback: what it writes itself, and what it calls that writes (`reads`: only a call given what the callback is called with)
    const lateOf = (a: Expr, reads?: (x: Expr) => boolean): { w?: Extract<Stmt, { k: "write" }>; call?: Call; who?: string; local: boolean } | undefined => {
      if (a.k === "fn") {
        const w = a.stmts ? plainWrites(a.stmts, a.params).find(x => !reads || reads(x.e)) : undefined; if (w) return { w, local: true };
        for (const c of fnCalls(a)) { if (reads && !c.args.some(reads)) continue; const l = lateCallee(c.f); if (l) return { call: c, who: l.who, local: l.local }; }
        return undefined;
      }
      if (a.k !== "id" && a.k !== "member") return undefined;
      const l = lateCallee(a); return l ? { who: l.who, local: l.local } : undefined;
    };
    const fresh = (base: string, text: string) => { let n = base; for (let i = 2; new RegExp(`(?<![\\w$.])${n}(?![\\w$])`).test(text) || env.lookup(n); i++) n = `${base}${i}`; return n; };
    // a callback's steps where the run awaits: a closure's own, or the call of what was given by its name
    const steps = (a: Expr | undefined, arg: string | undefined): { p?: string; text: string } => !a ? { text: "" } : a.k === "fn" ? { p: a.params[0], text: a.stmts ? inner(a) : this.srcOf(a.body) } : { p: arg, text: `${this.srcOf(a)}(${arg ?? ""})` };
    /** where the awaited form goes: in the handler where it then writes itself (an action, AC-1b) or calls only its own
     *  closures; as a declared action where it calls what was given or an action (AC-1m: a closure that awaits and
     *  writes nothing itself is numbered by nothing) */
    const place = (fix: string, chain: string, lates: { w?: unknown; local: boolean }[], line: number, ac = ""): string | undefined => {
      if (declared || lates.some(l => l.w) || lates.every(l => l.local)) return `in the handler, where the run that started last writes${ac}: write \`${bare ? `{ ${fix} }` : fix}\` in place of \`${chain}\``;
      if ([...bound].some(n => new RegExp(`(?<![\\w$.])${n.replace(/[$]/g, "\\$")}(?![\\w$])`).test(fix))) return undefined;
      if ((fix.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []).some(n => given(n))) return undefined;   // (…nor what the handler is given: its event)
      const name = this.lateName("awaited", env);
      return `in an action, whose runs are numbered (AC-1l): write \`action ${name}() { ${fix} }\` beside the declarations of the block this is in (the component's, or a \`for\`'s), and \`${name}()\` in place of \`${chain}\``;
    };
    // (M1) the plain writes of this list before the statement: held until the body ends once it awaits (AC-1c)
    const before = (list: Stmt[], at: Stmt): string => declared ? "" : list.slice(0, list.indexOf(at)).filter((x): x is Extract<Stmt, { k: "write" }> => x.k === "write" && plainWrites([x], []).length > 0).map(x => { const t = spanOf(x); const s = t ? this.src.slice(t[0], t[1]).trim().replace(/;$/, "") : undefined; return s ? `, and \`onFlush(() => { ${s} })\` in place of \`${s}\` (a write before the \`await\` is held until the handler ends, AC-1c; \`onFlush\` lands it now)` : ""; }).join("");
    const said = new Set<Expr>();
    let stmtRoot: Expr | undefined, stmtAt: { list: Stmt[]; s: Stmt } | undefined;
    const visit = (e: Expr): void => {
      if (e.k === "fn") return;   // (a closure's own body is read where it is checked)
      if (e.k === "call") {
        const f = e.f;
        if (f.k === "member" && (f.p === "then" || f.p === "catch" || f.p === "finally") && !said.has(e)) {
          // the chain, from what answers the promise: `p.then(ok)`, `p.then(ok).catch(ce)`, `p.then(ok, ce)`, `….finally(fin)`
          const links: Call[] = []; let recv: Expr = e;
          while (recv.k === "call" && recv.f.k === "member" && (recv.f.p === "then" || recv.f.p === "catch" || recv.f.p === "finally")) { links.unshift(recv); said.add(recv); recv = recv.f.o; }
          const lates = links.flatMap(l => l.args.map(a => lateOf(a))).filter(x => !!x);
          if (lates.length) {
            const m = (l: Call) => (l.f as Extract<Expr, { k: "member" }>).p;
            const shape = links.map(m).join(" ");
            let fix: string | undefined;
            if (/^(then)?( ?catch)?( ?finally)?$/.test(shape) && links.every(l => l.args.length <= (m(l) === "then" ? 2 : 1) && l.args.every(a => a.k === "fn" || a.k === "id" || a.k === "member"))) {
              const th = links.find(l => m(l) === "then"), ca = links.find(l => m(l) === "catch"), fi = links.find(l => m(l) === "finally");
              const all = this.srcOf(e), ok = steps(th?.args[0], th?.args[0] && th.args[0].k !== "fn" ? fresh("r", all) : undefined), ce = steps(ca?.args[0] ?? th?.args[1], fresh("e", all)), fin = steps(fi?.args[0], undefined);
              fix = `try { ${ok.p ? `let ${ok.p} = ` : ""}await ${this.srcOf(recv)}${ok.text ? `; ${ok.text}` : ""} } catch (${ce.p ?? "e"}) { ${ce.text} }${fi ? ` finally { ${fin.text} }` : ""}`.replace(/\{\s+\}/g, "{ }");
            }
            const l0 = lates[0], line = stmtAt?.s.line ?? this.line;
            const where = fix ? place(fix, this.srcOf(e), lates, line) : undefined;
            const what = l0.w ? `\`${l0.w.target.name} := …\` is written` : `\`${this.srcOf(l0.call?.f ?? links.flatMap(l => l.args).find(a => lateOf(a) === undefined ? false : true)!)}(…)\` is called (${l0.who})`;
            const lm = m(links.find(l => l.args.some(a => !!lateOf(a)))!);
            const was = this.at; this.at = (l0.w ? spanOf(l0.w.e) : spanOf(l0.call)) ?? spanOf(e) ?? this.at;
            this.err("LATE_CALLBACK_WRITE", "AC-1n", `${what} in a promise's \`.${lm}\` callback: ${l0.w ? "it" : "what it writes"} lands when the promise settles, in the order the promises settle, and nothing orders it — the handler that made it is no action (AC-1b) — so of two clicks the older answer can show (AC-1l: the run that started last writes). Await it${where ? ` ${where}${stmtAt && stmtRoot === e && where.startsWith("in the handler") ? before(stmtAt.list, stmtAt.s) : ""}` : ` in an action, where the run that started last writes — \`let r = await …\` in place of \`.then(r => …)\`, in \`action name(…) { … }\` given what these steps read of the handler`} (statements after it then run after the answer: move above it what must not wait)`);
            this.at = was;
          }
        }
        if (f.k === "id") {
          const sym = env.lookup(f.name);
          if (sym?.cbs) e.args.forEach((a0, i) => {
            const c = sym.cbs![i]; if (!c || sym.listens?.some(l => l[0] === i)) return;
            const a = a0.k === "spread" ? a0.e : a0;
            const cbs: [Expr, string][] = [];
            if (c[0] && (a.k === "fn" || a.k === "id" || a.k === "member")) cbs.push([a, `${f.name}(…)`]);
            if (a.k === "rec") for (const fl of a.fields) if ("key" in fl && c[1].includes(fl.key) && (fl.v.k === "fn" || fl.v.k === "id" || fl.v.k === "member")) cbs.push([fl.v, `${f.name}(…)'s \`${fl.key}\``]);
            for (const [cb, where] of cbs) {
              // (what the call answers, written: a write of what the callback is called with — a listener's constant is no answer)
              const ps = cb.k === "fn" ? cb.params : [];
              const reads = (x: Expr): boolean => x.k === "id" ? ps.includes(x.name) : subExprs(x).some(reads);
              const late = lateOf(cb, cb.k === "fn" ? reads : undefined); if (!late) continue;
              // the call awaited where it is a statement: the callback is the promise's \`res\`, its first parameter the answer
              // (typed as the row types it: a promise's value is said where it is held, 07 §2)
              const rowTy = c[0] ? /^\s*(?:handler\s*)?\(\s*[\w$]+\??\s*:\s*([^,)]+?)\s*[,)]/.exec(sym.rowParams?.[i]?.[1] ?? "")?.[1] : undefined;
              const ty = (cb.k === "fn" ? cb.ptypes?.[0] : undefined) ?? rowTy;
              const call = this.srcOf(e), cbText = this.srcOf(cb), line = stmtAt?.s.line ?? this.line;
              const st = steps(cb, cb.k === "fn" ? undefined : fresh("v", call)), p0 = st.p;
              const awaited = stmtRoot === e && ps.length <= 1 && (p0 === undefined || ty !== undefined) && call.includes(cbText)
                ? `try { ${p0 !== undefined ? `let ${p0}: ${ty!.trim()} = ` : ""}await new Promise((res) => ${call.replace(cbText, "res")}); ${st.text} } catch (e) { }` : undefined;
              const placed = awaited ? place(awaited, call, [late], line, " (AC-1l)") : undefined;
              const imp = env.lookup("Promise") ? "" : ` (with \`import { Promise } from "@reactivescript/std/platform"\`)`;
              const was = this.at; this.at = (late.w ? spanOf(late.w.e) : spanOf(late.call)) ?? spanOf(cb) ?? this.at;
              if (late.w) {
                const w = late.w, v0 = this.srcOf(w.e), self = !w.target.path.length && !w.target.ctx && new RegExp(`(?<![\\w$.])${w.target.name.replace(/[$]/g, "\\$")}(?![\\w$])`).test(v0), v = self ? v0.replace(new RegExp(`(?<![\\w$.])${w.target.name.replace(/[$]/g, "\\$")}(?![\\w$])`, "g"), "cur") : v0, path = `${w.target.ctx ? "use " : ""}${w.target.name}${w.target.path.map(q => typeof q === "string" ? `.${q}` : `[${this.srcOf(q)}]`).join("")}`;
                this.err("LATE_CALLBACK_WRITE", "AC-1n", `\`${path} := …\` is written in the callback given to ${where}, which its declaration says runs later (\`handler\`): it lands when ${f.name} calls it, in the order the calls come back, and nothing orders it — the handler that gave it is no action (AC-1b) — so of two clicks the older answer can show. ${placed ? `Await it ${placed}${imp} (statements after it then run after the answer: move above it what must not wait). Where ${f.name} calls it many times (a listener), write it functionally instead` : `Write it functionally`}, \`${path} := ${self ? "cur" : "_"} => ${v}\` in place of \`${path} := ${v0}\` (W-6): every call's write lands, and the last to come back shows${placed ? "" : `; for the last click to show, call what answers a promise and await it in the handler (\`let r = await …; ${path} := r\`, AC-1l)`}`);
              } else {
                const callee = this.srcOf(late.call?.f ?? cb);
                this.err("LATE_CALLBACK_WRITE", "AC-1n", `\`${callee}(…)\` is called (${late.who}) ${cb.k === "fn" ? "in" : "as"} the callback given to ${where}, which its declaration says runs later (\`handler\`): what it writes lands when ${f.name} calls it, in the order the calls come back, and nothing orders it — the handler that gave it is no action (AC-1b) — so of two clicks the older answer can show. ${placed ? `Await it ${placed}${imp} (statements after it then run after the answer: move above it what must not wait). Where ${f.name} calls it many times (a listener), what ${callee} writes is written functionally instead (\`x := cur => …\`, W-6)` : `Call what answers a promise and await it in an action (\`let r = await …; ${callee}(r)\`, AC-1l), or, where ${f.name} calls it many times (a listener), write what ${callee} writes functionally (\`x := cur => …\`, W-6)`}`);
              }
              this.at = was;
            }
          });
        }
      }
      for (const x of subExprs(e)) visit(x);
    };
    const walk = (ss: Stmt[]) => { for (const x of ss) {
      if (x.k === "expr" || x.k === "let" || x.k === "write" || x.k === "optimistic" || x.k === "throw") { if (x.k === "write" || x.k === "optimistic") x.target.path.forEach(p => typeof p !== "string" && visit(p)); stmtRoot = x.k === "expr" ? x.e : undefined; stmtAt = { list: ss, s: x }; visit(x.e); stmtRoot = undefined; stmtAt = undefined; }
      else if (x.k === "return") { if (x.e) visit(x.e); }
      else if (x.k === "sif") { visit(x.c); walk(x.t); walk(x.f); }
      else if (x.k === "for") { visit(x.e); walk(x.body); }
      else if (x.k === "try") { walk(x.body); walk(x.handler ?? []); walk(x.fin ?? []); }
    } };
    walk(body);
  }
  /** 06 AC-1m (2026-12-02, round D1): a closure that awaits and writes nothing itself is no action (AC-1b), so its runs are
   *  not numbered (AC-1l): what it calls after its \`await\` that writes — an action, or a function it was given (a prop's, a
   *  context's, a parameter, a closure of the component that writes) — lands in the order the runs end, and an older
   *  answer can stay. Refused, with the closure's own steps printed as an action. The crate's \`await_then_call\`. */
  private awaitThenCall(fn: Extract<Expr, { k: "fn" }>, env: Env) {
    for (const c of awaitOrder(fn.stmts!).calls) {
      if (!c.after) continue;
      const who = this.givenCallee(c.e.f, env, fn); if (!who) continue;
      const text = this.srcOf(fn), arrow = text.indexOf("=>");
      const ps = arrow < 0 ? "()" : text.slice(0, arrow).trim(), params = ps.startsWith("(") ? ps : `(${ps})`;
      const body = arrow < 0 ? "{ … }" : text.slice(arrow + 2).trim();
      const was = this.at; this.at = spanOf(c.e) ?? this.at;
      const why = `after its \`await\` this closure calls ${who}, and it writes nothing itself: so it is no action (AC-1b), its runs are not numbered (AC-1l), and when two are out at once (a second click before the first answers) the older one's call can come last, and what it gives stays`;
      // (round G: an action's form for every callee — a prop's or a context's function called from a declared action is
      // ordered across the component's instances, round F measured; the template it printed did not paste)
      { const name = this.lateName("handle", env); this.err("AWAIT_THEN_CALL", "AC-1m", `${why}. Make its steps an action, whose runs are numbered — \`action ${name}${params} ${body}\` beside it, and \`${params} => ${name}(${fn.params.join(", ")})\` where the closure is`); }
      this.at = was; return;
    }
  }
  /** 06 AC-1m (2026-12-02, round D1): a source written after an \`await\` by runs of two families — two declared actions, an
   *  action and the handlers (which are numbered together, F1), an inline \`action { … }\` and either — is refused: the run
   *  that started last writes only among the runs of one family (AC-1l), so the older answer of one can land after the
   *  newer of the other. What a run's helper action writes, called after its \`await\`, is the run's. The crate's
   *  \`two_async_writers\`. */
  private twoAsyncWriters() {
    const fam = (a: { name: string; line: number }) => a.name.startsWith("inferred here") ? ["handlers", "a handler"] : a.name === "(inline)" ? [`(inline)@${a.line}`, "an `action { … }` block"] : [`${a.name}@${a.line}`, `the action ${a.name}`];
    const declared = new Map<Sym, (typeof this.actions)[number]>();
    for (const a of this.actions) if (!a.name.startsWith("inferred here") && a.name !== "(inline)") { const sy = a.env.parent?.lookup(a.name); if (sy?.kind === "action") declared.set(sy, a); }
    const writers = new Map<Sym, { fam: string; who: string; path: string[]; a: (typeof this.actions)[number] }[]>(); const said = new Set<Sym>();
    // the places AC-1l orders: a plain write (not functional, not a guess) of a whole source or of a path of written-out keys
    const fixed = (w: Extract<Stmt, { k: "write" | "optimistic" }>): string[] | undefined => {
      if (w.k !== "write" || w.target.ctx || w.e.k === "fn") return undefined;
      const out: string[] = []; for (const p of w.target.path) { if (typeof p === "string") out.push(p); else if (p.k === "lit" && (typeof p.v === "string" || typeof p.v === "number")) out.push(String(p.v)); else return undefined; }
      return out;
    };
    const note = (w: Extract<Stmt, { k: "write" | "optimistic" }>, env: Env, f: string[], at: [number, number] | undefined, line: number, a: (typeof this.actions)[number]) => {
      const path = fixed(w), src = env.lookup(w.target.name), name = w.target.name; if (!path || src?.kind !== "source" || said.has(src)) return;
      const ws = writers.get(src) ?? []; if (!writers.has(src)) writers.set(src, ws);
      const first = ws.find(x => x.fam !== f[0] && x.path.every((k, i) => i >= path.length || path[i] === k));
      ws.push({ fam: f[0], who: f[1], path, a });
      if (!first) return;
      said.add(src); this.line = line; this.at = at;
      this.err("TWO_ASYNC_WRITERS", "AC-1m", `${name} is written after an \`await\` by ${first.who} and by ${f[1]}: when a run of each is out at once (a click on one before the other answers), the one that started first can land last, and what it wrote stays — the run that started last writes among the runs of one action (AC-1l), and these are two. Write ${name} after an \`await\` in one action, which both call with what tells them apart: ${this.oneAction(name, first.a, a) ?? ((fn) => `\`action load${name[0].toUpperCase()}${name.slice(1)}(which: string) { … }\`${fn ? ` — or, where whichever answer lands last may show (an error's message, a log), write it functionally in each, a write no run orders (W-6): ${fn}` : ""}`)(this.functionalBoth(name, [first.a, a]))}`);
    };
    for (const a of this.actions) {
      const f = fam(a), { calls, writes } = awaitOrder(a.body);
      for (const w of writes) if (w.after) note(w.s, a.env, f, spanOf(w.s), a.line, a);
      const seen = new Set<Sym>();
      const helper = (sy: Sym | undefined, at: [number, number] | undefined) => {
        const h = sy && declared.get(sy); if (!h || seen.has(sy!)) return; seen.add(sy!);
        const o = awaitOrder(h.body);
        for (const w of o.writes) note(w.s, h.env, f, at, a.line, a);
        for (const c of o.calls) if (c.e.f.k === "id") helper(h.env.lookup(c.e.f.name), at);
      };
      for (const c of calls) if (c.after && c.e.f.k === "id") helper(a.env.lookup(c.e.f.name), spanOf(c.e));
    }
  }
  /** Round G (re-check 17's c05): TWO_ASYNC_WRITERS's other paste, where no one action is printed — every plain write of the
   *  source after an \`await\` in the two, written functionally (\`failure := _ => e.message\`; one that reads the source
   *  reads the updater's parameter), as diagnostics.md's fix for async.md §3's "write the error both ways". Undefined
   *  where one writes a path or its text is not at hand. The crate's \`functional_both\`. */
  private functionalBoth(name: string, as: (typeof this.actions)[number][]): string | undefined {
    const out: string[] = [];
    for (const a of as) for (const w of awaitOrder(a.body).writes) {
      if (!w.after || w.s.k !== "write" || w.s.target.ctx || w.s.target.name !== name || w.s.e.k === "fn") continue;
      if (w.s.target.path.length) return undefined;
      const sp = spanOf(w.s), ep = spanOf(w.s.e); if (!sp || !ep || !this.src) return undefined;
      const was = this.src.slice(sp[0], sp[1]), v = this.src.slice(ep[0], ep[1]);
      const now = functionalFix(name, w.s.e, this.src) ?? `${name} := _ => ${w.s.e.k === "rec" ? `(${v})` : v}`;
      out.push(`\`${now}\` in place of \`${was}\` (line ${this.src.slice(0, sp[0]).split("\n").length})`);
    }
    return out.length ? out.join(", ") : undefined;
  }
  /** Re-check 15 (C2, 2026-12-02): TWO_ASYNC_WRITERS's one action, ready to paste — where the two are declared actions with
   *  no parameter whose bodies differ only in literals, those become its parameters, and each call is printed with its own.
   *  The crate's \`one_action\`. */
  private oneAction(name: string, a1: (typeof this.actions)[number], a2: (typeof this.actions)[number]): string | undefined {
    const decl = (a: typeof a1) => a.name !== "(inline)" && !a.name.startsWith("inferred here") && a.env.parent?.lookup(a.name)?.arity === 0;
    // (re-check 16's M3) …or one is a handler that takes nothing: its steps become the call
    const handler = (a: typeof a1) => a.name.startsWith("inferred here") && a.params?.length === 0;
    if (!(decl(a1) || handler(a1)) || !(decl(a2) || handler(a2)) || !a1.body.length || !a2.body.length) return undefined;
    const text = (a: typeof a1) => { const x = spanOf(a.body[0] as object), y = spanOf(a.body[a.body.length - 1] as object); return x && y ? [x[0], this.src.slice(x[0], y[1])] as const : undefined; };
    const t1 = text(a1), t2 = text(a2); if (!t1 || !t2) return undefined;
    const k1 = lexLits(t1[1]), k2 = lexLits(t2[1]); if (k1.length !== k2.length) return undefined;
    const params: [string, string, string][] = [], at: [number, number, number][] = [];
    for (let i = 0; i < k1.length; i++) {
      const [x, y] = [k1[i], k2[i]]; if (x.t === y.t) continue;
      if (x.kind === "id" || x.kind !== y.kind) return undefined;
      let j = params.findIndex(p => p[1] === x.t && p[2] === y.t); if (j < 0) { params.push([x.kind === "str" ? "string" : "number", x.t, y.t]); j = params.length - 1; }
      at.push([x.at, x.at + x.t.length, j]);
    }
    if (!params.length) return undefined;
    const ps = params.map((p, i) => `v${i + 1}`);
    let body = t1[1]; for (const [s0, e0, j] of [...at].reverse()) body = body.slice(0, s0) + ps[j] + body.slice(e0);
    const one = `load${name[0].toUpperCase()}${name.slice(1)}`;
    const gone = [a1, a2].filter(decl).map(a => a.name);
    const call = (a: typeof a1, t: string, k: 1 | 2) => decl(a) ? `\`${one}(${params.map(p => p[k]).join(", ")})\` where \`${a.name}()\` is called` : `\`${one}(${params.map(p => p[k]).join(", ")})\` in place of the handler's steps \`${t.trim()}\``;
    return `\`action ${one}(${params.map((p, i) => `${ps[i]}: ${p[0]}`).join(", ")}) { ${body.trim()} }\` ${gone.length === 2 ? `in place of the actions ${gone[0]} and ${gone[1]}` : gone.length === 1 ? `in place of the action ${gone[0]}` : "beside the declarations"}, and ${call(a1, t1[1], 1)}, ${call(a2, t2[1], 2)}`;
  }
  /** AC-1m: what a call calls, where it is no step of the closure's own that writes nothing — an action, a parameter, a
   *  prop's or a context's function, a closure of the component that writes. */
  private givenCallee(f: Expr, env: Env, fn: Expr, depth = 0): string | undefined {
    if (depth > 6) return undefined;
    // (round G, re-check 17's F2) a member of what was given or of a record the module writes out — `p.put(r)` of a
    // context's value, `props.api.put(r)`, the component's own `api.put(r)`: read back to where the value comes from
    if (f.k === "member") return this.memberCallee(f.o, f.p, this.srcOf(f), env, fn, depth);
    if (f.k !== "id") return undefined;
    const s = env.lookup(f.name); if (!s) return undefined;
    if (s.kind === "action") return `the action ${f.name}`;
    if (s.ofFn === fn) return `${f.name}, a function it is given`;
    if (s.kind === "eq" || s.kind === "value") {
      const v = s.eqExpr ?? s.val;
      if (v?.e.k === "use") return `${f.name}, a context's function`;
      if (v?.e.k === "member") return this.memberCallee(v.e.o, v.e.p, f.name, v.env, fn, depth);   // (`{ put } = use panel` is `put = $$1.put`)
      if (v?.e.k === "fn" && v.e.stmts && awaitOrder(v.e.stmts).writes.length) return `${f.name}, a closure that writes`;
    }
    return undefined;
  }
  /** (Round G) `o.p` called, named `text`: a prop's or a context's function where `o` is a prop or a context's value, or a
   *  field below one (but a method of plain data that only reads, `props.items.join(…)`); the field's own callee where `o` is
   *  a record the module writes out. */
  private memberCallee(o: Expr, p: string, text: string, env: Env, fn: Expr, depth: number): string | undefined {
    const from = this.originOf(o, env, depth + 1);
    if (from === "prop") return READ_ONLY_METHODS.has(p) && !(o.k === "id" && env.lookup(o.name)?.kind === "props") ? undefined : `${text}, a prop's function`;
    if (from === "ctx") return READ_ONLY_METHODS.has(p) ? undefined : `${text}, a context's function`;
    if (from && typeof from === "object") {
      const fld = [...from.fields].reverse().find((x): x is { key: string; v: Expr } => !("spread" in x) && x.key === p); if (!fld) return undefined;
      if (fld.v.k === "fn") return fld.v.stmts && awaitOrder(fld.v.stmts).writes.length ? `${text}, a closure that writes` : undefined;
      return this.givenCallee(fld.v, from.env, fn, depth + 1);
    }
    return undefined;
  }
  /** (Round G) where a value comes from, read back through the names that hold it: a prop (or a field of one), a context's
   *  value (or a field of one), or a record the module writes out. */
  private originOf(e: Expr, env: Env, depth: number): "prop" | "ctx" | { fields: Extract<Expr, { k: "rec" }>["fields"]; env: Env } | undefined {
    if (depth > 6) return undefined;
    if (e.k === "use") return "ctx";
    if (e.k === "rec") return { fields: e.fields, env };
    if (e.k === "id") {
      const s = env.lookup(e.name); if (!s) return undefined;
      if (s.kind === "props") return "prop";
      const v = (s.kind === "eq" || s.kind === "value") ? s.eqExpr ?? s.val : undefined;
      return v ? this.originOf(v.e, v.env, depth + 1) : undefined;
    }
    if (e.k === "member") {
      const from = this.originOf(e.o, env, depth + 1);
      if (from === "prop" || from === "ctx") return from;
      if (from && typeof from === "object") { const fld = [...from.fields].reverse().find((x): x is { key: string; v: Expr } => !("spread" in x) && x.key === e.p); return fld ? this.originOf(fld.v, from.env, depth + 1) : undefined; }
    }
    return undefined;
  }
  /** AC-1h, AC-1d: what a run of `env` asks of its names — the actions that outlast a call, what one that settles writes, and
   *  what an equation is computed from. */
  private runScope(env: Env): RunOpts {
    return {
      isAction: n => { const t = env.lookup(n); return t?.kind === "action" && t.outlasts !== false; },
      staleOf: n => { const t = env.lookup(n); return t?.kind === "action" && t.outlasts === false ? t.staleWrites : undefined; },
      eqDeps: n => { const t = env.lookup(n); return t?.kind === "eq" ? this.eqDepsOf(t) : undefined; },
    };
  }
  /** AC-1h, AC-1d (2026-11-27): the sources an equation is computed from, at their paths, through the equations it reads. */
  private eqDepsOf(t: Sym, seen = new Set<Sym>()): { k: string; path: string[] }[] {
    if (t.eqDeps) return t.eqDeps;
    if (!t.eqExpr || seen.has(t)) return [];
    seen.add(t); const out: { k: string; path: string[] }[] = [];
    for (const d of exprDeps(t.eqExpr.e)) {
      const u = t.eqExpr.env.lookup(d.k); if (!u) continue;
      if (u.kind === "source") { if (!out.some(o => o.k === d.k && o.path.join(".") === d.path.join("."))) out.push(d); }
      else if (u.kind === "eq") for (const o of this.eqDepsOf(u, seen)) if (!out.some(x => x.k === o.k && x.path.join(".") === o.path.join("."))) out.push(o);
    }
    return t.eqDeps = out;
  }
  /** AC-1c, AC-1d, AC-1e over one imperative run (ref/src/infer.ts). */
  private runChecks(stmts: Stmt[], env: Env, action: boolean, bound: string[], inferred = false, opts: RunOpts = {}) {
    const line0 = this.line, at0 = this.at;
    for (const f of runFindings(stmts, action, bound, inferred, { whole: n => { const t = env.lookup(n); return !!t && !!this.heldWhole(t); }, ...opts })) {   // (ST-1, R10-1: a path into what a source holds whole is no write of it)
      this.onNode(f.sp, line0, at0);   // spec/99 *Where a diagnostic is* (2026-11-29): on the read, the write or the call it is about, on its line
      if (f.code === "STALE_CAPTURE") { this.err("STALE_CAPTURE", "AC-1g", `${f.name} := … after an \`await\` writes ${f.via}, which is not the server's: ${f.name} is the server's answer, and after the \`await\` it takes only what the server answered, plain arguments (an id, a title, an index) and its own value at the write (\`${f.name} := rs => …\`, finding rows there by id). A row passed in, or read from a source before the \`await\` or after it, is what the screen showed, and may be stale by now (a rename accepted, a reload, an earlier write declined, a write another action holds) — when the answer alone doesn't say where a row is now, re-ask the answers it left and joined (\`refresh\`)`); continue; }
      if (f.code === "HELD_WRITE" && f.via === "declared") this.advise("UNSEEN_WRITE", "AC-1c", `${f.name} := … comes before an \`await\` in an action, whose writes land together when its body ends (AC-1), and the action writes ${f.name} again after the \`await\` on every way to its end (after the \`await\`, or in a \`finally\`): the screen never shows this value. To show it while the work runs, write it in its own instant, \`onFlush(() => { ${f.name} := … })\` (EF-8); for a flag that is true while the action runs, drop the source and read \`pending? x\` of a source the action \`affects\` (\`affects x\`, AC-5)`);
      else if (f.code === "HELD_WRITE") this.err("HELD_WRITE", "AC-1c", `${f.name} := … comes before an \`await\` in a body that is an action because it writes and awaits (AC-1b), so it is held until the body ends (AC-1): for state that shows while the work runs, \`guess ${f.name} := …\` (a source with a question, ST-5c); for a reset that lands now, \`onFlush(() => { ${f.name} := … })\` (EF-8); to hold it on purpose, declare the action (\`action name() { … }\`); or write it after the \`await\``);
      else if (f.code === "STALE_NEXT_READ" && f.after !== undefined) this.err("STALE_NEXT_READ", "AC-1h", afterAwaitMsg(f.name, f.after ? functionalFix(f.name, f.after, this.src) : undefined));
      else if (f.code === "STALE_NEXT_READ") this.err("STALE_NEXT_READ", "AC-1h", `${f.name} := … ${f.at ? `(${f.at}) ` : ""}is computed from ${f.name}, and it is held: ${f.via ? `this run calls ${f.via}, so its writes join that action's change` : "an action holds its writes"} until the change settles (AC-1). Until then the next run reads the committed ${f.name}, not this write, and computes the same value again (a counter mints one id twice). For the next run to build on the held value while the screen waits, read it with \`latest ${f.name}\` (R-9), or write functionally (\`${f.name} := v => …\`, W-6) when this run doesn't need the value; for the write to show now, give it its own instant, \`onFlush(() => { ${f.name} := … })\` (EF-8)`);
      else if (f.code === "STALE_WRITE_BACK") this.err("STALE_WRITE_BACK", "AC-1e", `${f.name} := … after an \`await\` is computed from ${f.name} as it was read before that \`await\`: whatever changed ${f.name} in between (another action, a reload) is overwritten — write functionally (\`${f.name} := v => …\`, W-6), which applies to ${f.name} as it stands at the write, or guess it (\`guess\`, AC-3) and let the answer replace the guess`);
      else this.err("STALE_OWN_READ", "AC-1d", `${f.at ? `${f.at} is computed from ${f.name}, and it` : f.name} is read after this change wrote ${f.at ? f.name : "it"}: the read sees the committed value, not the write (W-4) — keep the value you wrote in a local (\`let v = …; ${f.name} := v\`) and read that, or write functionally (\`${f.name} := v => …\`, W-6)${f.via === "key" ? " (a computed key is told apart from one this change wrote only where it is a parameter plus a number, \`i + 1\`, or plus a parameter whose type has no 0, \`by: -1 | 1\`)" : ""}`);
    }
    this.line = line0; this.at = at0;
    // AC-3 (2026-11-22): a guess lives over the hold of what its action waits for
    if (action) {
      const g = guessFacts(stmts, n => ["log", "onSettled", "onFlush"].includes(lang(env, n)!)); const line0 = this.line;
      if (g.holdless) { const n = g.holdless.name; this.line = g.holdless.line ?? line0; this.at = spanOf(g.at); this.err("GUESS_OUTSIDE_HOLD", "AC-3", `guess ${n} := … in a run that starts nothing to wait for (no \`await\`, no \`refresh\` or \`affects\`, no write, no call that could): the hold it would live over ends with the run, so the guess is taken back in the instant it is made and nothing shows — a guess is for what the run is about to await (\`guess ${n} := …; await save(…)\`); if this is ${n}'s new value, write it (\`${n} := …\`)`); }
      if (g.late) this.advice.push({ code: "GUESS_AFTER_AWAIT", rule: "AC-3", line: g.late.line ?? line0, ...(() => { const was = this.line; this.line = g.late!.line ?? line0; const at = this.place(spanOf(g.at)); this.line = was; return at; })(), msg: `guess ${g.late.name} := … is written after \`await ${g.late.awaited}\`: nothing shows until that answers — a guess is what the run shows while it waits, so write it before the \`await\` it is a guess about`, ...(this.opts.file ? { file: this.opts.file } : {}) });
      this.line = line0;
    }
  }

  // ---- imperative scope (SC-2) ----
  /** AC-1: the awaits a run suspends at — a statement's whole expression (`await e`, `let v = await e`), with its catch. */
  private stmtAwaits = new WeakSet<Expr>();
  private stmts(ss: Stmt[], env0: Env, ctx: Ctx) {
    const env = new Env(env0, env0.region);
    const asked: { first: string; bound: Set<string>; io: boolean }[] = [];   // 99, advice (ASYNC_WATERFALL): the questions this run awaited and was not advised to move, each with the locals bound since and whether its fn is io
    const line0 = this.line, at0 = this.at;                                             // a statement's diagnostics are placed on its own line; what follows the block, where it was
    for (const [at, s] of ss.entries()) {
      if (s.line !== undefined) { this.line = s.line; this.at = spanOf(s); }
      if (s.k === "let" || s.k === "expr") {
        const t = s.e.k === "catch" ? s.e.e : s.e;
        if (t.k === "await") {
          // a question: a declared JS fn awaited for what it answers — a `pure` one, or an io one whose answer the
          // statement binds. An io call awaited for nothing (`await save(a)`) is a command, and so is anything else
          // awaited: what follows may need what it did, and the order is the run's
          const q = t.e; const f = q.k === "call" && q.f.k === "id" ? env.lookup(q.f.name) : undefined;
          const io = f?.kind === "import" ? !!f.io : undefined;
          if (io !== undefined && (!io || s.k === "let")) {
            const names = new Set<string>(); freeNames(q, new Set(), names);
            // once for a question: the first one before it whose answer it does not read; told to move, it holds up
            // none of those after it
            const first = asked.find(a => ![...names].some(n => a.bound.has(n.replace(/^pre:/, ""))));
            if (first) {
              const unless = io || first.io ? " (they are declared io: unless one needs what the other did, which only a `pure` declaration rules out)" : "";
              this.advice.push({ code: "ASYNC_WATERFALL", rule: "R-pending", line: this.line, ...this.place(spanOf(t)), msg: `\`await ${show(q)}\` reads nothing that \`await ${first.first}\` answered: asked one after the other, the second waits for the first for nothing${unless} — ask both first and await them together (a JS helper over \`Promise.all\`: \`let [a, b] = await all([f(…), g(…)])\`), or make each an equation (\`a = await f(…)\`), which Solid asks side by side`, ...(this.opts.file ? { file: this.opts.file } : {}) });
            } else asked.push({ first: show(q), bound: new Set(), io });
          } else asked.length = 0;
        }
      }
      if (s.k === "let") for (const a of asked) a.bound.add(s.name);
      // EF-5a (2026-11-22): a call that answers what undoes it (`onShortcut(…): () => void`), with that dropped — the
      // statement's value, or a local that some path through the rest of the block never names
      if ((s.k === "let" || s.k === "expr") && s.e.k === "call" && s.e.f.k === "id" && env.lookup(s.e.f.name)?.disposer !== undefined) {
        let why: string | undefined = "the call is a statement, and what it answers is dropped";
        if (s.k === "let") {
          const used = new Set<string>(); freeNamesStmts(ss.slice(at + 1), new Set(), used);
          const paths = disposerPaths(ss.slice(at + 1), s.name, false);
          why = !used.has(s.name) ? `\`${s.name}\` is never used after it is bound`
            : paths.left || (paths.ends && !paths.named) ? `\`${s.name}\` is not used on every path after it is bound (a branch that is not taken, an early \`return\`, another name for it that is never used: the run ends there without it)`
            : undefined;
        }
        if (why !== undefined) { const n = s.e.f.name; this.advise("DISPOSER_DROPPED", "EF-5a", `${n}(…) answers what undoes it (its declaration: \`${env.lookup(n)!.disposer}\`), and ${why}: what it set up — a listener, a subscription, a timer — then outlives the component — keep it and call it when the region ends: in \`effect () { let stop = ${n}(…); return () => { stop() } }\`, or from the handler that ends it`); }
      }
      if (s.k === "let" || s.k === "expr") { const t = s.e.k === "catch" ? s.e.e : s.e; if (t.k === "await") this.stmtAwaits.add(t); }
      switch (s.k) {
        case "let": {
          const updater = this.updaterPositions(s.name, s.line ?? -1, s.e, env);                           // MO-10i: a named draft callback
          this.expr(s.e, env, ctx);
          if (env.vars.has(s.name)) this.err("DUPLICATE_DECLARATION", "E-7", `${s.name} is declared twice in one block: a \`let\` names one value — give the second another name`);   // JavaScript's let is one name per block (ref/mutants F10: both emitters wrote two `let v$x`)
          const sym: Sym = { kind: "value", name: s.name, region: env.region, line: this.line, captures: this.stored(s.e, env), retCaptures: this.stored(s.e, env, new Set(), true), val: { e: s.e, env }, ...(updater ? { updater } : {}), letOf: { fn: this.fnStack[this.fnStack.length - 1] ?? 0, scalar: s.type !== undefined ? tyScalar(s.type) : scalarInit(s.e, env) } };   // MO-10k; W-1c
          if (s.e.k !== "lit" && s.e.k !== "fn" && s.e.k !== "tpl") { const adds = new Map<string, OvAdd[]>(); this.collectAdds(ss.slice(at + 1), env, undefined, adds); const a = adds.get(s.name); if (a) sym.adds = a; }   // W-1a: what the rest of the block puts into it
          env.vars.set(s.name, sym);
          this.letSites.push({ sym, rest: ss.slice(at + 1) });   // 06 ST-2d
          break;
        }
        case "expr": this.expr(s.e, env, ctx); break;
        case "throw": this.expr(s.e, env, ctx); break;
        case "return": if (s.e) this.expr(s.e, env, ctx); break;
        case "for": {                                                                        // 07 §5: a loop over what `e` holds now; its variable is a constant of each turn
          this.expr(s.e, env, ctx);
          const lenv = new Env(env, env.region); const d = this.draftPlace(s.e, env);       // MO-10i: a turn of a loop over a path of a draft is a place of that draft
          lenv.vars.set(s.name, { kind: "value", name: s.name, region: env.region, line: this.line, srcs: [{ e: s.e, env }], ...(d ? { jsDraft: true, draftFn: d.draftFn } : { turnOf: { e: s.e, env } }) });   // MO-10k; W-1a: a turn is a row of what it loops over, not a copy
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
          if (s.k === "write" && !s.target.path.length && !s.target.ctx && env.lookup(s.target.name)?.letOf) { this.localWrite(s, env.lookup(s.target.name)!, env, ctx); break; }   // W-1c: a local written again
          if (s.e.k === "fn" && !s.target.path.length && env.lookup(s.target.name)?.kind === "source") this.writeFns.set(s.e, { name: s.target.name, env });   // W-1a: a functional write's function is given the slot's value: it answers the next one, and does not change the one it is given
          if (ctx.server) {                                                                  // SF-4: return the value; the action that awaited the call writes it
            this.err("SERVER_WRITE", "SF-4", `a server function writes ${s.target.ctx ? "use " : ""}${s.target.name}: return the value, and write it in the action that awaited the call (\`let r = await f(…); ${s.target.name} := r\`)`);
            s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx)); this.expr(s.e, env, ctx); break;
          }
          let target: Sym | undefined;
          if (s.target.ctx) {
            const c = this.ctxOf(s.target.name, env);
            if (c) { this.model.write(c, s.k, s.target.path.length > 0); this.uses.push({ region: env.region, name: c.ctx!.key, line: this.line, at: this.at, display: s.target.name }); if (!c.ctx!.source) this.err("WRITE_TO_NON_SOURCE", "O-4", `context ${s.target.name} is read beneath its provision: call an action it provides that writes it`); }
          }
          else {
            target = this.resolve(s.target.name, env, ctx);
            if (!target && (lang(env, s.target.name) === "fn" || lang(env, s.target.name) === "log")) this.err("WRITE_TO_NON_SOURCE", "W-1", `${s.target.name} is a function of the language: only sources are written — declare a source of another name, \`source ${s.target.name}2 := …\``);   // ref/mutants F11: the compilers refused it (`len is not a source`), the checker said nothing
            { const whole = target && s.target.path.length ? this.heldWhole(target) : undefined;   // ST-1, R10-1 (2026-12-05): a path into what the runtime holds whole is no write of the source
              if (whole) { this.err("WRITE_TO_NON_SOURCE", "ST-1", wholeWriteMsg(s.target.name, s.target.path, s.e, whole, x => this.srcOf(x))); s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx)); this.expr(s.e, env, ctx); break; } }
            if (target?.kind === "source") { let ws = this.srcWrites.get(target); if (!ws) this.srcWrites.set(target, (ws = [])); ws.push({ path: s.target.path, e: s.e, env, line: this.line }); }   // R-io-3f
            if (ctx.inAction && s.k === "write" && target?.kind === "source") this.actionWritten.add(target);   // R-11: an action holds its writes until its body returns
            if (target?.jsDraft && s.k === "write" && s.target.path.length) {                  // MO-10i: a path of a library's draft: the library's write, not a source's
              this.draftHere(target, s.target.name);
              if (s.e.k === "fn" && !s.e.stmts && s.e.params.length === 1) this.updaters.add(s.e);   // W-6: an updater is applied in place, as this statement
              s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx)); this.expr(s.e, env, ctx); break;
            }
            this.model.write(target, s.k, s.target.path.length > 0); if (target) this.changed.add(target);   // E-5a
            const guessable = s.k === "optimistic" && target?.kind === "eq" && !!target.eqDecl && !target.param && !target.imported;   // AC-3: a guess may sit over an equation (Solid's createOptimistic(fn)); it is not a write of the truth
            if (guessable && target!.eqDecl!.deferred) this.err("GUESS_ON_DEFERRED", "AC-3", `${s.target.name} is deferred: its value is a lagging copy (V-16), so nothing would confirm a guess on it — guess the equation it lags`);
            else if (guessable) {}
            else if (target && target.kind !== "source") this.err("WRITE_TO_NON_SOURCE", "W-1", `${s.target.name} is ${target.kind === "eq" ? "an equation" : target.kind === "props" ? "props" : `a ${target.kind}`}: only sources are written${target.jsDraft ? " — a library's draft is written along its paths (`" + s.target.name + ".field := …`), or the callback returns the new value (MO-10i)" : target.kind === "value" && target.val && this.draftChain(target.val.e, target.val.env) ? ` — ${s.target.name} is a copy of what \`${show(target.val.e)}\` read from the draft (a read of a draft that is kept is a copy, MO-10i), so a write to it would change nothing: write the place — \`let i = ….findIndex(…); ….[i].field := …\` — or the row in a loop, \`for (const row of …) { if (…) { row.field := … } }\`` : target.kind === "value" && s.target.path.length && this.turnPlace({ k: "id", name: s.target.name }, env) ? ((tp) => ` — ${s.target.name} is a turn of a loop over ${tp.list}, the row as the loop reads it: write it at the row's place, \`let i = ${tp.list}.findIndex(…); ${tp.list}[i]${s.target.path.map(p => typeof p === "string" ? `.${p}` : `[${show(p)}]`).join("")} := …\`, in the block that declares the source (or through an action it exports)`)(this.turnPlace({ k: "id", name: s.target.name }, env)!) : target.kind === "value" && s.target.path.length && s.target.name.startsWith("$") ? ` — ${s.target.name} is the value of the effect's input, and a property of an element or of a JavaScript object (a media element's \`currentTime\`, \`scrollTop\`, an input's \`value\`) is no state of the program's: it is ${setterText(s.target.name, s.target.path, s.e, "any", x => this.srcOf(x))}` : target.kind === "value" && s.target.path.length && this.draftFieldHint(target, s.target.name) !== undefined ? this.draftFieldHint(target, s.target.name)! : target.kind === "value" && s.target.path.length ? ` — a field of a callback's parameter is written only when the library declares it a draft, \`(draft state: T) => void\` (MO-10i); a property of an element or of a JavaScript object (a media element's \`currentTime\`, \`scrollTop\`, an input's \`value\`) is no state of the program's: it is ${setterText(s.target.name, s.target.path, s.e, "any", x => this.srcOf(x))}` : target.kind === "props" || target.kind === "value" || target.param ? " — a source is written only in the region that declares it: have its owner pass an action that writes it (O-4)" : ""}`);
            else if (target?.imported) this.err("WRITE_TO_NON_SOURCE", "MO-2", `${s.target.name} is a source of ${target.imported}, so it is no source here: a module boundary is a value boundary — write it through an action ${target.imported} exports`);
          }
          if (s.k === "optimistic") {
            if (!ctx.inAction) this.err("GUESS_OUTSIDE_HOLD", "AC-3", "a guess outside an action: it needs a hold to live in — an apply block is never an action (its return is the cleanup, EF-5): declare one, `action save(v) { guess … }`, and call it from the block");
          }
          s.target.path.forEach(p => typeof p !== "string" && this.expr(p, env, ctx));
          this.expr(s.e, env, ctx);
          { const line = this.line, lat = this.at; this.later.push(() => { this.line = line; this.at = lat; this.escape(s, target, env); }); }   // O-3: after every fn's result is known
          break;
        }
        case "refresh": case "affects": case "action": if (ctx.server) { this.err("SERVER_CAPTURE", "SF-3", `\`${s.k}${s.k === "action" ? " { … }" : ` ${(s as { name: string }).name}`}\` in a server function's body: it is the client's (do it in the action that awaited the call)`); break; }
          if (s.k === "action") { this.comp("action", env, { name: "(inline)" }, () => this.stmts(s.body, env, { scope: "imperative", inAction: true })); this.actions.push({ name: "(inline)", body: s.body, env, line: this.line, at: this.at }); this.runChecks(s.body, env, true, []); this.lateCallbacks(s.body, env); break; }
          if (s.k === "affects") { const t = this.resolve(s.name, env, ctx); this.model.write(t, "affects"); if (t) { this.changed.add(t); this.affectsSaid.add(t); } if (t && !reactiveKinds.has(t.kind)) this.err("INVALID_AFFECTS_TARGET", "AC-5", `${s.name} is not reactive`); break; }
          { const t = this.resolve(s.name, env, ctx); this.model.write(t, "refresh"); if (t) this.changed.add(t); if (t && !(t.kind === "eq" || (t.kind === "source" && t.question))) this.err("INVALID_REFRESH_TARGET", "AC-4", `${s.name} has no question to re-ask`);
            else if ((t?.kind === "eq" || t?.kind === "source") && !t.imported && t.foreign === undefined && !t.factory && t.expr && t.env && !this.asksItself(t.expr, t.env)) {
              // AC-4 (2026-11-27): an equation that asks nothing itself re-asks nothing — the question is the one it reads
              const from = this.questionsOf(t, new Set());
              const say = () => this.err("INVALID_REFRESH_TARGET", "AC-4", from.length ? `${s.name} asks nothing itself: it is computed from ${from.join(", ")}, which ${from.length > 1 ? "ask" : "asks"} — \`refresh ${from[0]}\` re-asks it, and ${s.name} follows` : `${s.name} has no question to re-ask: it awaits nothing, and reads nothing that does`);
              // a source with a question too (2026-11-27, the claims hunt: `source issues = ans == null ? [] : ans`) — where nothing
              // writes or guesses it: a refresh also drops a write's override, and over a written one that is what it does
              if (t.kind === "source") { const t0 = t, line = this.line, lat = this.at; this.later.push(() => { if (!(this.srcWrites.get(t0)?.length)) { const was = this.line; this.line = line; this.at = lat; say(); this.line = was; } }); }
              else say();
            }
            break; }
        case "sif": this.wholeOk.add(s.c); this.expr(s.c, env, ctx); this.stmts(s.t, env, ctx); this.stmts(s.f, env, ctx); break;   // MO-10f: a condition reads no field
        case "try": {
          this.stmts(s.body, env, ctx);
          if (s.catchClasses) for (const n of s.catchClasses) this.errClass(n, env, s);
          if (s.handler) { const h = new Env(env, env.region); if (s.catchName) h.vars.set(s.catchName, { kind: "value", name: s.catchName, region: env.region, line: this.line, thrown: { es: thrownIn(s.body), env } }); this.stmts(s.handler, h, ctx); }
          if (s.fin) this.stmts(s.fin, env, ctx);
          break;
        }
      }
    }
    this.line = line0; this.at = at0;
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
        const caps = res ? s.retCaptures ?? s.captures : s.captures; if (caps) out.push(...caps);
        if (s.kind === "props") out.push({ kind: "props", name: s.name, region: s.region, line: s.line, propOf: { comp: s.region, field: "*" }, ...(s.viewOf ? { viewOf: s.viewOf } : {}) });
        if (s.kind === "eq" && s.expr && s.env && !seen.has(s)) { seen.add(s); out.push(...this.stored(s.expr, s.env, seen, res)); }
        return;
      }
      if (x.k === "member" && x.o.k === "id") { const s = env.lookup(x.o.name); if (s?.kind === "props") { out.push({ kind: "props", name: `${s.name}.${x.p}`, region: s.region, line: s.line, propOf: { comp: s.region, field: x.p }, ...(s.viewOf ? { viewOf: s.viewOf } : {}) }); return; } }
      if (x.k === "call") {
        const f = x.f.k === "id" ? env.lookup(x.f.name) : undefined;
        if (x.f.k === "id" && lang(env, x.f.name) === "fn") { x.args.forEach(a => walk(a, res || a.k === "fn")); return; }   // a prelude function applies the closures it is given
        if (f?.kind === "fn" && f.fnTail && f.fnEnv && !seen.has(f)) {
          seen.add(f); const R = f.fnEnv.region; let inst: Sym | null = null;
          for (const c of this.stored(f.fnTail, f.fnEnv, seen, res)) {
            let r: Region | null = c.region; while (r && r !== R) r = r.parent;
            if (f.instantiating && r && !c.propOf) out.push(inst ??= { kind: "eq", name: `an instance of ${f.name}`, region: env.region, line: this.line });
            else out.push(c);
          }
          seen.delete(f);
        }
        walk(x.f, true); x.args.forEach(a => walk(a, false));                                // the callee is applied; what it returns may be an argument
        return;
      }
      for (const v of Object.values(x as object)) {
        if (Array.isArray(v)) v.forEach(y => { if (y && typeof y === "object") { if ("k" in y) walk(y as Expr, res); else if ("v" in y) walk((y as { v: Expr }).v, res); else if ("spread" in y) walk((y as { spread: Expr }).spread, res); } });
        else if (v && typeof v === "object" && "k" in (v as object)) walk(v as Expr, res);
      }
    };
    walk(e, result); return out;
  }
  /** W-1c (2026-11-29): `n := e` where `n` is a `let` of imperative scope — a local written again, no state. It is written
   *  by its own block's statements (a loop's body, an `if`'s arm), not from a closure made in it; it holds a primitive, by
   *  its type or its first value, which TypeScript then holds every write to (a primitive holds nothing a source holds, so
   *  no reading of what it holds — MUTATION_IN_PLACE's, a draft's — has to follow it); and it is written its new value,
   *  not an updater (W-6 is a source's). The crate's `local_write`. */
  /** ST-1, R10-1 (2026-12-05, the tenth re-check): a source the runtime holds whole — a signal, not a store, whose path
   *  writer throws ("a path write to an atomic source"): its written type names an element, another object of the
   *  platform's, a value JavaScript makes with methods of its own or a class a row declares (`wholeObject`); or, for
   *  `source x := e`, its first value is no record and no list — `null`, a number, a string, `new C(…)` — which is what the
   *  runtime decides it by (`plainData`, ST-1). `undefined` where neither says so: a call's answer, a name's value, a
   *  record or a list. */
  /** AC-1f, R10-3 (2026-12-05, re-check 10): a spread argument (`Math.max(...xs)`, `new SortAll(...lists)`) gives as many
   *  arguments as its list holds, at places the checker does not see. It is taken where nothing is checked place by place —
   *  a built-in, a JavaScript function or method, a class a JavaScript import gives, a closure — and what JavaScript is
   *  given is lent item by item (the runtime's `k*`); it is refused where a place has a rule of its own: a fn of the language
   *  (its parameters are its own), an action (its arguments are counted), a server function, a function of the language,
   *  a call that makes something where it is written (RG-6), and a row whose parameters from the spread's place on carry a
   *  word (a callback, `ref`, `draft`). */
  private spreadArgs(e: Extract<Expr, { k: "call" }>, s: Sym | undefined, env: Env) {
    const at = e.args.findIndex(a => a.k === "spread"); if (at < 0) return;
    const name = e.f.k === "id" ? e.f.name : show(e.f);
    const why = s?.kind === "fn" && s.fnDecl ? `${name} is a fn of the language, whose parameters are its own`
      : s?.kind === "action" ? `${name} is an action, whose arguments are counted`
      : s?.kind === "server" ? `${name} is a server function, whose arguments are sent one by one`
      : !s && e.f.k === "id" && lang(env, e.f.name) ? `${name} is a function of the language`
      : s?.instantiating ? `${name}(…) makes something where it is called (RG-6), and its row says how each argument is given`
      : s && ((s.params ?? []).some((p, i) => i >= at && p.ref) || (s.cbs ?? []).some((c, i) => i >= at && !!c) || (s.draftArgs ?? []).some(i => i >= at)) ? `${name}'s row gives a parameter from the spread's place on a word of its own (a callback, \`ref\`, \`draft\`), which is checked argument by argument`
      : undefined;
    if (!why) return;
    const lead = e.args.slice(0, at).map(a => this.srcOf(a)), list = this.srcOf((e.args[at] as Extract<Expr, { k: "spread" }>).e);
    this.err("ARGUMENT_COUNT", "AC-1f", `${e.make ? "new " : ""}${name}(${at ? "…, " : ""}...${list}): a spread gives as many arguments as the list holds, at places this call cannot check — ${why}: write the arguments out, \`${e.make ? "new " : ""}${name}(${[...lead, `${list}[0]`, `${list}[1]`].join(", ")})\`, or give the list itself to a parameter that takes one`);
  }
  /** The text an expression is written as, in the module's source (`show` where it has no place there): what a message prints
   *  to be pasted. */
  srcOf(x: Expr): string { const sp = spanOf(x); return sp && this.src ? this.src.slice(sp[0], sp[1]) : show(x); }
  heldWhole(t: Sym): Whole | undefined {
    if (t.kind !== "source" || t.jsDraft || t.imported || !t.made) return undefined;
    const { e, ty, env } = t.made;
    const cls = (n: string) => { const s = env.lookup(n); return !!s && this.jsImports.has(s) && !!s.ctorRow; };
    const clsFrom = (n: string) => { const s = env.lookup(n); return s?.importAs ? `import(${JSON.stringify(s.importAs.from)}).${s.importAs.name}` : n; };
    const obj = ty ? wholeObject(ty, cls) : undefined;
    const bare = ty ? tyMembers(ty, true).join(" | ") : undefined;
    if (obj) return { obj, ty: cls(obj) ? bare!.replace(new RegExp(`\\b${obj.replace(/\$/g, "\\$")}\\b`), clsFrom(obj)) : bare! };
    if (t.question) return undefined;
    if (e.k === "call" && e.make && e.f.k === "id") return { obj: e.f.name, ty: cls(e.f.name) ? clsFrom(e.f.name) : e.f.name };
    const first = e.k === "lit" ? (e.v === null ? "null" : e.v === undefined ? "undefined" : typeof e.v === "string" ? "a string" : typeof e.v === "number" || typeof e.v === "bigint" ? "a number" : typeof e.v === "boolean" ? "a boolean" : "a regular expression")
      : e.k === "id" && e.name === "undefined" ? "undefined" : e.k === "tpl" ? "a string" : e.k === "un" || (e.k === "bin" && !["&&", "||", "??"].includes(e.op)) ? "a number or a boolean" : undefined;
    if (!first) return undefined;
    const ms = bare ? splitTop(bare, "|").map(x => x.trim()) : [];
    const recordish = (m: string) => m.startsWith("{") || /\[\]$/.test(m) || /^(Readonly)?Array</.test(m) || /^(Record|Partial|Required|Readonly|Pick|Omit)</.test(m) || (/^[A-Za-z_$][\w$]*$/.test(m) && /^\s*(\{|[\s\S]*\[\]\s*$)/.test(this.types.get(m) ?? ""));
    return { first, ...(ms.length && ms.every(recordish) ? { record: true } : {}), ...(bare ? { ty: bare } : {}) };
  }
  private localWrite(s: Extract<Stmt, { k: "write" }>, t: Sym, env: Env, ctx: Ctx) {
    const n = s.target.name;
    if (t.letOf!.fn !== (this.fnStack[this.fnStack.length - 1] ?? 0)) this.err("WRITE_TO_NON_SOURCE", "W-1c", `${n} is a local of the block around this closure: a local is written by its own block's statements — a loop's body, an \`if\`'s arm — and not from a closure made there, which may run after the block has ended (\`for (const x of xs) { ${n} := … }\` in the block writes it)`);
    else if (!t.letOf!.scalar) this.err("WRITE_TO_NON_SOURCE", "W-1c", `${n} is written again, so it holds a primitive — a number, a string, a boolean — as its type or its first value says (\`let ${n} = 0\`, \`let ${n}: string | null = null\`): a list or a record a local holds may be a source's own, and writing the local another one would hide what changes it — make a new one where it is needed (\`let next = [...xs, x]\`), or keep it in a source`);
    else if (s.e.k === "fn") this.err("WRITE_TO_NON_SOURCE", "W-1c", `${n} := (…) => …: a local is written its new value (\`${n} := ${n} + 1\`) — the updater form is a source's (W-6)`);
    this.expr(s.e, env, ctx);
  }
  private escape(s: Extract<Stmt, { k: "write" | "optimistic" }>, target: Sym | undefined, env: Env) {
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
    for (const c of captured) if (c.propOf && tDepth < c.propOf.comp.depth) if (c.viewOf) this.viewStores.push({ ...c.viewOf, field: c.propOf.field, line: this.line, at: this.at }); else this.retain(c.propOf.comp, c.propOf.field, prov !== null ? `p:${prov}` : `d:${tDepth}`);   // checked where the component is applied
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
          if (leak) { this.line = a.line; this.at = spanOf(x.e); this.err("REGION_ESCAPE", "O-3", `<${a.tag} ${x.field === "*" ? "{...…}" : `${x.field}={…}`}>: the closure passed captures ${leak.name} (declared in a region that ends sooner), and ${a.tag} stores ${x.field === "*" ? "a field of it" : x.field} (itself, or through a component it passes it to) where it outlives it`); }
          for (const c of cap) if (c.propOf && limit < c.propOf.comp.depth) { if (c.viewOf) { const at = { ...c.viewOf, field: c.propOf.field, line: a.line, at: spanOf(x.e) }; if (!this.viewStores.some(v => v.comp === at.comp && v.view === at.view && v.field === at.field && v.line === at.line)) this.viewStores.push(at); } else if (this.retain(c.propOf.comp, c.propOf.field, t)) changed = true; }
        }
      }
    }
  }
  /** O-3: what a view stores of what it is shown with. A closure there is the component's, which ends before where it is stored. */
  private viewsStored() {
    for (const v of this.viewStores) if (v.field === "*" || !this.viewValue(v.comp, v.view, v.field)) { this.line = v.line; this.at = v.at; this.err("REGION_ESCAPE", "O-3", `what ${v.comp.name} shows its view with${v.field === "*" ? "" : ` (${v.field})`} may hold a closure of ${v.comp.name}'s, and is stored where it outlives it: store a value made of it, or let ${v.comp.name} store it`); }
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
  /** RG-4c: `<props.f a={e} />`, the component's view shown there. The arguments are read there, as far as what they wait on
   *  and fail with goes (nothing of it is in a signature); the view's own readers go up from there, as `{props.children}`'s. */
  private showView(m: Extract<Markup, { k: "el" }>, c: Sym, view: string, env: Env) {
    const R = c.compRegion!, how = this.shownBy(c)!.get(view)!; const bad = (msg: string) => this.err("VIEW_FN_MISPLACED", "RG-4c", msg);
    if (env.region.component !== R) bad(`<${m.tag}> is shown in ${c.name}'s own view, not in a component declared inside it: give that one a view of its own, \`{view (s) { <${m.tag} … /> }}\``);
    if (m.children.some(x => x.k !== "text" || x.s.trim())) bad(`<${m.tag}> is given nothing between its tags: what the view shows is what it was written with`);
    if (how.optional && !how.mixed) { let r: Region | null = env.region; while (r && this.asked.get(r) !== view) r = r === R ? null : r.parent; if (!r) bad(`${c.name}'s ${view} is optional: show it where it is there, \`{if ${m.tag} { <${m.tag} … /> }}\``); }
    const handles = (n: string) => n !== "ref" && isHandler(n);
    this.componentValues(m, env);
    for (const a of m.attrs) {
      if (a.name === "children") { bad(`<${m.tag} children={…}>: a view is shown with fields of another name`); continue; }
      if (handles(a.name)) this.handlerCalled(a.e, env, a.name);
      this.comp(handles(a.name) ? "handler" : "prop", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: handles(a.name) ? "imperative" : "reactive" }));
      if (!handles(a.name)) { this.keep(a.e, env); this.readers.push({ region: env.region, e: a.e, env, line: this.line }); }
    }
    this.shownAt.push({ region: env.region, comp: R, view });
    const key = `${R.id}:${view}`; let at = this.placed.get(key); if (!at) this.placed.set(key, at = []);
    at.push(m.attrs.map(a => ({ field: a.name === "..." ? "*" : a.name, e: a.e, env })));
  }
  /** RG-4c: `<use.item a={e} />`, the view a context holds, shown there with what the context's type says. Its
   *  arguments are read there; the view's own readers go up from there, then from the block that provides it. */
  private showCarried(m: Extract<Markup, { k: "el" }>, name: string, env: Env) {
    const c = this.ctxOf(name, env); const bad = (msg: string) => this.err("VIEW_FN_MISPLACED", "RG-4c", msg);
    if (!c?.ctx!.view?.fn) { bad(`<${m.tag} … /> shows the view a context holds: ${name} is ${c ? `declared ${c.ctx!.ty ?? "with no type"}` : "no context"} — a context that holds a view with a parameter is \`context ${name}: (row: T) => View\` (one of no parameter is shown \`{use ${name}}\`)`); return; }
    if (m.children.some(x => x.k !== "text" || x.s.trim())) bad(`<${m.tag}> is given nothing between its tags: what the view shows is what it was written with`);
    this.model.read(c, false); if (!c.ctx!.dflt) this.uses.push({ region: env.region, name: c.ctx!.key, line: this.line, at: this.at, display: name });
    const handles = (n: string) => n !== "ref" && isHandler(n);
    for (const a of m.attrs) {
      if (a.name === "children") { bad(`<${m.tag} children={…}>: a view is shown with fields of another name`); continue; }
      if (handles(a.name)) this.handlerCalled(a.e, env, a.name);
      this.comp(handles(a.name) ? "handler" : "prop", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: handles(a.name) ? "imperative" : "reactive" }));
      if (!handles(a.name)) { this.keep(a.e, env); this.readers.push({ region: env.region, e: a.e, env, line: this.line }); }
    }
    const key = c.ctx!.key, attrs = m.attrs.map(a => ({ field: a.name === "..." ? "*" : a.name, e: a.e, env }));
    this.later.push(() => { for (const p of this.carriedFns) if (p.key === key) {         // every provision of it in the module: each view may be the one shown here
      this.shownAt.push({ region: env.region, comp: p.comp.compRegion!, view: p.view, from: p.block });
      const k = `${p.comp.compRegion!.id}:${p.view}`; let at = this.placed.get(k); if (!at) this.placed.set(k, at = []); at.push(attrs);
    } });
  }
  private markup(ms: Markup[], env: Env, viewRoot = false) {
    let styles = 0;
    for (const m of ms) {
      if (m.line) { this.line = m.line; this.at = this.tagAt(m); }
      switch (m.k) {
        case "text": break;
        case "style":                                                                         // 07 §6b CSS-1
          if (!viewRoot) this.err("STYLE_PLACEMENT", "CSS-1", "a <style> is written at the top level of a component's view (or the program's): it scopes that whole view, branches and loops included — move it there");
          else if (++styles > 1) this.err("STYLE_PLACEMENT", "CSS-1", "a second <style> in one view: a view has one stylesheet");
          break;
        case "read": this.readEnv.set(m, env);
          if (m.e.k === "id") { const s = env.lookup(m.e.name); if (s ? !!s.fnDecl : lang(env, m.e.name) === "fn") this.err("FN_SHOWN", "RG-4e", fnShown(m.e.name)); }   // RG-4e: a function shown is called by Solid as an accessor, with no argument (ref/mutants F13)
          if (this.throughReads.has(m)) { this.readers.push({ region: env.region, e: m.e, env, line: this.line }); break; }   // MO-14f: no expression of the program's
          this.comp("reader", env, { at: "{…}" }, () => { const was = this.shownUse; this.shownUse = m.e.k === "use" ? m.e : null; try { this.expr(m.e, env, { scope: "reactive" }); } finally { this.shownUse = was; } }); this.keep(m.e, env); this.readers.push({ region: env.region, e: m.e, env, line: this.line }); break;
        case "el": {
          for (const a of m.attrs) if (a.name === "ref") for (const x of a.e.k === "arr" ? a.e.items : [a.e]) this.refCalls.add(x);
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag);
            const head = env.lookup(m.tag.split(".")[0]); const standin = !!head && madeOfStandin(head);   // MO-6g: a stand-in is a component of any props, and so is a member of one (`<Thing.Part>`)
            if ((!s || s.kind !== "comp") && !standin) { this.err("UNKNOWN_COMPONENT", "RG-4a", s?.kind === "import" ? unknownJsComponent(m.tag, s.undeclared, !!s.noRow) : `<${m.tag}> is not a component declared here`); }
            // MO-10f (2026-11-22): a result with held fields, or a record of them, is given whole to a prop whose type says
            // those fields hold or fail (at least as the result's do): the component reads them as such, each read checked
            { const ph = s?.compRegion ? this.propHeld.get(s.compRegion) : undefined;
              if (ph) for (const a of m.attrs) {
                const given = this.heldUnder(a.e, env); if (!given.length) continue;
                if (given.every(([p, holds, fails]) => ph.some(([q, qh, qf]) => q === `${a.name}.${p}` && (qh || !holds) && fails.every(c => qf.includes(c) || qf.includes("Error"))))) this.wholeOk.add(a.e);
              } }
            const values = this.componentValues(m, env, true);
            const args = m.attrs.filter(a => !values.has(a));
            const handles = (n: string) => { const d = s?.compRegion?.sig?.props[n]; const own = s?.compRegion && !s.compRegion.sig && s.comp?.propsType !== undefined ? tyStep(fieldRows(s.comp.propsType).text, { field: n }) : undefined;
              return !!d?.callback || (!d?.pure && !tyAnswersValue(own) && isHandler(n) && (n !== "ref" || (!!s?.compRegion && !s.compRegion.sig?.js))); };   // SC-4b: `ref`, on a component written in .rx; a prop typed to answer a value is no handler   // MO-10g: a JS component's prop typed as a function is what its declaration says (`handler`, or pure), whatever its name; an untyped `on…` prop keeps SC-4. `ref` is a handler on an element only (07 §4): on a component, a handler only when declared one
            const jsDecl = s?.compRegion ? this.jsDecl.get(s.compRegion) : undefined;
            for (const a of args) {
              // MO-10g (2026-11-29): a prop its declaration types a function without `handler` — said so, with the word
              const unmarked = jsDecl && !handles(a.name) && a.name !== "..." && s?.compRegion?.sig?.props[a.name]?.pure ? handlerMissing(m.tag, a.name, jsDecl.file, jsDecl.drafted, s?.importAs && !s.importAs.name.includes(".") && (jsDecl.drafted || s.declaredIn?.includes("node_modules/")) ? { name: s.importAs.name, from: s.importAs.from } : undefined, ((ia, at) => { if (!ia || ia.name.includes(".") || !at || jsDecl.drafted || at.includes("node_modules/")) return undefined; const row = (this.opts.declarations?.get(at) ?? []).find(y => y.kind === "comp" && y.name === ia.name); const p = row?.kind === "comp" ? row.props.find(q => q.name === a.name) : undefined; return p ? { name: ia.name, file: rowFile(at, ia.from), head: `${a.name}${p.optional ? "?" : ""}:` } : undefined; })(s?.importAs, s?.declaredIn)) : undefined;
              if (!handles(a.name)) { this.closureGiven(a.e, env, a.name === "..." ? (p => p !== "" && handles(p.split(".")[0])) : (p => p !== ""), a.name === "..." ? `in a spread on <${m.tag}>` : `to <${m.tag} ${a.name}>`);   /* B3 */ if (unmarked) this.actionGiven(a.e, env, unmarked); }
              if (handles(a.name)) this.handlerCalled(a.e, env, a.name);
              const was = this.jsProp; this.jsProp = unmarked ? { e: a.e, tail: unmarked } : null;
              this.comp(handles(a.name) ? "handler" : "prop", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: handles(a.name) ? "imperative" : "reactive" }));
              this.jsProp = was;
              if (!handles(a.name)) this.keep(a.e, env); }   // R-2: an argument is read where the component reads it
            if (s?.kind === "comp") {
              s.compRegion!.appSites.push(env.region);
              this.apps.push({ comp: s.compRegion!, site: env.region, line: this.line, at: this.tagAt(m), tag: m.tag, args: args.filter(a => !handles(a.name)).map(a => ({ field: a.name === "..." ? "*" : a.name, e: a.e, env })), passed: args.map(a => ({ field: a.name === "..." ? "*" : a.name, e: a.e, env })) });   // a spread is every field: "*"   // R-2: passing is not reading — checked where the component reads it
              for (const a of args) if (handles(a.name) && a.e.k === "fn") this.compHandlers.push({ attrs: m.attrs, h: a.e, env, region: env.region, line: this.line, what: `<${m.tag}> ${a.name}`, comp: s.compRegion! });   // R-8: a callback prop runs on the child's click
              const kids = this.region(env.region, "children", { provParent: s.compRegion!, name: m.tag });              // RG-4c: children are named by the caller, owned where the component reads them
              kids.kids = { comp: s.compRegion!, site: env.region };
              if (s.compRegion!.hostKey) this.hostSites.push({ key: s.compRegion!.hostKey, comp: s.compRegion!, region: kids });   // MO-11u
              const sigProps = s.compRegion!.sig?.props;
              for (const x of m.children) if (x.k === "mview" && x.prop) {                     // MO-11k: a named render prop
                if (!sigProps?.[x.prop]?.render && !this.shownBy(s)?.has(x.prop) && !(s?.comp && declaresViewFn(s.comp.propsType, this.types, x.prop, s.comp.tparams))) this.err("VIEW_FN_MISPLACED", "MO-11k", `<${m.tag}> declares no render prop ${x.prop} (a prop typed as a function giving a View)`);
                this.viewFns.add(x);                                                           // reported once; its body is still checked
              }
              if (sigProps?.children?.render) {                                               // MO-11k: children are one view lambda
                const real = m.children.filter(x => !(x.k === "text" && !x.s.trim()) && !(x.k === "mview" && x.prop));
                const leftOut = !real.length && !!sigProps.children.renderOptional;             // an optional render prop left out is the component's own rendering (`<Select.Listbox />`)
                if (!leftOut && (real.length !== 1 || real[0].k !== "mview")) this.err("VIEW_FN_EXPECTED", "MO-11k", `<${m.tag}>'s children are a function of what it renders: write them as \`{view (item) { … }}\``);
                for (const x of real) if (x.k === "mview") this.viewFns.add(x);
              }
              const takes = this.shownBy(s); const apart = new Set<Markup>();                  // RG-4c: an .rx component that shows views it is given
              if (takes) {
                const real = m.children.filter(x => !(x.k === "text" && !x.s.trim()) && !(x.k === "mview" && x.prop));
                const many = (v: Extract<Markup, { k: "mview" }>) => { if (v.params.length > 1) this.expectsView(m.tag, v.prop); };
                const ch = takes.get("children");
                if (ch) {
                  const one = real.length === 1 && real[0].k === "mview" ? real[0] : undefined;
                  if (m.attrs.some(a => a.name === "children") || (!ch.mixed && !one && (real.length || !ch.optional))) this.expectsView(m.tag);
                  if (one) { this.viewFns.add(one); this.viewFor.set(one, { comp: s, view: "children" }); many(one); }
                }
                for (const x of m.children) if (x.k === "mview" && x.prop && takes.has(x.prop)) {
                  if (x.prop === "children") { apart.add(x); this.expectsView(m.tag); continue; }
                  many(x); this.viewFor.set(x, { comp: s, view: x.prop }); apart.add(x);
                  const at = this.region(env.region, "children", { provParent: s.compRegion!, name: m.tag }); at.kids = { comp: s.compRegion!, site: env.region, view: x.prop };
                  this.markup([x], new Env(env, at));
                }
                for (const [f, v] of takes) if (f !== "children" && !v.mixed) {
                  const a = m.attrs.find(a => a.name === f), n = m.children.filter(x => x.k === "mview" && x.prop === f).length;
                  if (a || n > 1 || (!n && (!v.optional || m.attrs.some(x => x.name === "..." && this.mayGive(x.e, f, env))))) this.expectsView(m.tag, f);
                }
              }
              if (s.factory?.fn) for (const x of m.children) if (x.k === "mview" && !x.prop && !this.viewFns.has(x)) this.viewNotes.set(x, viewMadeBy(m.tag, s.factory.fn, s.factory.nests));   // MO-11k: what to write instead
              this.markup([...m.children.filter(x => !apart.has(x)), ...this.throughChildren(m, s, env), ...values.values()], new Env(env, kids));
              if (s.factory && !this.expanding.markup.has(s)) { this.expanding.markup.add(s); this.markup(this.factoryTree(s, m.line, this.tagAt(m) ?? null), new Env(s.factory.env, kids)); this.expanding.markup.delete(s); }   // MO-11f: named where the factory was called
            } else if (!standin && head?.kind === "import") this.markup(m.children, env);   // an undeclared JS component: the program means it, its declaration is missing — its children are checked as under a component that provides nothing, as a draft declaration with no word says
            else { const at = this.region(env.region, "children", { name: m.tag }); at.opaque = true; if (env.region.component) this.opaqueKids.push({ kids: at, comp: env.region.component }); this.markup(m.children, new Env(env, at)); }   // MO-6g (ref/mutants M2): what a component that is not known provides and catches is not known either: the mistake is said once, at the tag or the import
            break;
          }
          { const c = this.shows(m.tag, env); if (c) { this.showView(m, c.comp, c.view, env); break; } }
          { const u = usedIn(m.tag); if (u !== undefined) { this.showCarried(m, u, env); break; } }
          { const dot = m.tag.indexOf("."); if (dot > 0) { const head = m.tag.slice(0, dot), h = env.lookup(head); if (h) this.err("UNKNOWN_COMPONENT", "MO-11q", h.kind !== "import" && !m.tag.slice(dot + 1).includes(".") ? memberTagLocal(m.tag, n => !!env.lookup(n)) : memberTagLowercase(m.tag)); } }   // N7-3: a value made here is handed back by a JS module
          for (const a of m.attrs) { if (!isHandler(a.name)) this.closureGiven(a.e, env, a.name === "..." ? (p => p !== "" && isHandler(p.split(".")[0])) : (p => p !== ""), a.name === "..." ? `in a spread on <${m.tag}>` : `to <${m.tag} ${a.name}>`);   /* B3 */ if (isHandler(a.name) && a.name !== "ref") this.handlerCalled(a.e, env, a.name); this.comp(isHandler(a.name) ? "handler" : "reader", env, { at: `${m.tag} ${a.name}` }, () => this.expr(a.e, env, { scope: isHandler(a.name) ? "imperative" : "reactive" })); if (!isHandler(a.name)) this.keep(a.e, env); if (!isHandler(a.name)) this.readers.push({ region: env.region, e: a.e, env, line: this.line }); else this.handlers.push({ attrs: m.attrs, kids: m.children, h: a.e, env, region: env.region, line: this.line, what: `<${m.tag}> ${a.name}` }); }
          this.markup(m.children, env);
          break;
        }
        case "mif": {
          this.wholeOk.add(m.c);                                                             // MO-10f: a condition reads no field
          this.comp("reader", env, { at: "if" }, () => this.expr(m.c, env, { scope: "reactive" })); this.keep(m.c, env); this.readers.push({ region: env.region, e: m.c, env, line: this.line });
          { const then = this.region(env.region, "then"); if (m.c.k === "member" && m.c.o.k === "id" && this.shows(`${m.c.o.name}.${m.c.p}`, env)) this.asked.set(then, m.c.p); this.block(m.tDecls, m.t, new Env(env, then), { scope: "reactive" }); }
          this.block(m.fDecls, m.f, new Env(env, this.region(env.region, "else")), { scope: "reactive" });
          break;
        }
        case "mview": {                                                                     // MO-11k: a render prop's body, owned where the component calls it
          if (!this.viewFns.has(m)) { this.err("VIEW_FN_MISPLACED", "MO-11k", "a `view (…) { … }` is the only child of a component that takes one: a JS component whose declaration types `children` as a function giving a View, or an .rx component that shows its `children`, typed so, as `<props.children … />` (a named one, `view cell (s) { … }`, its `cell`)" + (this.viewNotes.get(m) ?? "")); break; }
          const r = this.region(env.region, "for"); const inner = new Env(env, r);
          const host = this.viewFor.get(m); const type = host && this.shownBy(host.comp)?.get(host.view)?.param; if (type !== undefined) this.propsTy.set(r, fieldRows(type).text);
          for (const p of m.params) inner.vars.set(p, host ? { kind: "props", name: p, region: r, line: this.line, viewOf: host } : { kind: "value", name: p, region: r, line: this.line, handed: true });   // what the component passes: a value per call
          this.block(m.decls, m.body, inner, { scope: "reactive" });
          break;
        }
        case "mfor": {
          this.comp("reader", env, { at: "for" }, () => this.expr(m.xs, env, { scope: "reactive" })); this.keep(m.xs, env); this.readers.push({ region: env.region, e: m.xs, env, line: this.line });
          const src = m.xs.k === "id" ? env.lookup(m.xs.name) : undefined;
          if ((src?.mapsRecords && src.eqExpr && ownMap(src.eqExpr.e, src.eqExpr.env)) || (mapsIntoRecords(m.xs) && ownMap(m.xs, env))) this.err("UNSTABLE_LIST_IDENTITY", "ST-4b", `for ${m.name} in …: the rows are rebuilt as fresh records on every change — declare a key (\`x key id = …\`)`);
          const r = this.region(env.region, "for"); const inner = new Env(env, r);
          inner.vars.set(m.name, { kind: "value", name: m.name, region: r, line: this.line, rowOf: { e: m.xs, env } });   // RG-2b: the row binding is a constant
          if (m.index !== undefined) inner.vars.set(m.index, { kind: "value", name: m.index, region: r, line: this.line });   // RG-2b: the row's index, an equation the row reads; nothing writes it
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
          if (m.classes) for (const n of m.classes) this.errClass(n, env, m);
          const body = this.region(env.region, "errored"); body.catches = catchOf(m.classes);                 // R-f-4: the boundary discharges its classes for its content
          this.block(m.decls, m.body, new Env(env, body), { scope: "reactive" });
          if (m.classes?.length && !m.classes.includes("Panic") && !m.decls.length) {                           // R-f-4a: DEAD_TYPED_BOUNDARY
            const inner = coveringCatchAll(m.body);
            if (inner !== null) { this.line = m.line ?? this.line; this.at = this.nameIn(spanOf(m), m.classes[0]); this.err("DEAD_TYPED_BOUNDARY", "R-f-4a", `errored fallback(e: ${m.classes.join(" | ")}) can show nothing: the catch-all boundary inside it${inner ? ` (line ${inner})` : ""} takes every failure of its content first, and its fallback cannot fail — put the typed boundary inside the catch-all, or give the catch-all the classes it is for`); }
          }
          break;
        }
      }
    }
  }

  /** MO-11c: a component passed to a JS component's `Component` prop — checked as applied, with no arguments, among the
   *  application's children (DV-24). */
  private componentValues(m: Extract<Markup, { k: "el" }>, env: Env, placed = false): Map<unknown, Markup> {   // placed: each value on its name where it is given (spec/99), for the walk that says what it lets out
    const out = new Map<unknown, Markup>();
    const one = (e: Expr, name: string): Markup => placed ? this.valueAt(e, m.line, name) : this.applied([name], m.line)[0];
    const sig = env.lookup(m.tag)?.compRegion?.sig;
    const views = env.lookup(m.tag)?.compRegion ? this.viewProps.get(env.lookup(m.tag)!.compRegion!) : undefined;   // MO-11t: and the components given by name to its props typed `View`, each applied there with no arguments
    const isComp = (e: Expr): e is Extract<Expr, { k: "id" }> => e.k === "id" && /^[A-Z]/.test(e.name) && env.lookup(e.name)?.kind === "comp";
    const escapes = (name: string) => { const k = env.lookup(name)!.compRegion?.key; if (k) this.escapes.add(k); };   // E-5a: a JS component applies it
    for (const a of m.attrs) {
      if ((sig?.props[a.name]?.component || views?.has(a.name)) && isComp(a.e)) { out.set(a, one(a.e, a.e.name)); escapes(a.e.name); continue; }
      // MO-11c (2026-11-24): a prop whose type holds a `Component` in a record or an array (`builtins={{ Heading }}`,
      // `tabs={[First, Second]}`) — each component in the literal is a value there, applied as a direct one is
      if (!sig?.props[a.name]?.components) continue;
      // MO-11c (2026-11-25): … or the name of an equation bound to such a literal, read as the literal
      if (a.e.k === "id") { const t = env.lookup(a.e.name)?.lit; if (t && t.ids.every(x => env.lookup(x.name) === t.env.lookup(x.name))) { t.sites.add(a.e); for (const x of t.ids) { out.set(x, one(a.e, x.name)); escapes(x.name); } } continue; }
      const walk = (e: Expr) => {
        if (isComp(e)) { this.valueIds.add(e); out.set(e, one(e, e.name)); escapes(e.name); }
        else if (e.k === "rec") { for (const x of e.fields) if (!("spread" in x)) walk(x.v); }
        else if (e.k === "arr") { for (const x of e.items) if (x.k !== "spread") walk(x); }
      };
      if (a.e.k === "rec" || a.e.k === "arr") walk(a.e);
    }
    return out;
  }
  /** MO-11c (2026-11-25): an equation whose right side is a record or array literal with components in it
   *  (`builtins = { Heading }`) is read as that literal where it is given, by name, to a JS component's prop whose type
   *  holds components. The components in it are values on that condition, held at the end of the module (litCheck). */
  private idCounts = new Map<string, number>();
  private lits: Sym[] = [];
  private litBinding(made: Sym, d: Extract<Decl, { k: "eq" }>, env: Env) {
    const ids: Extract<Expr, { k: "id" }>[] = [];
    const walk = (e: Expr) => {
      if (e.k === "id") { if (/^[A-Z]/.test(e.name) && env.lookup(e.name)?.kind === "comp" && !this.valueIds.has(e)) ids.push(e); }
      else if (e.k === "rec") { for (const x of e.fields) if (!("spread" in x)) walk(x.v); }
      else if (e.k === "arr") { for (const x of e.items) if (x.k !== "spread") walk(x); }
    };
    walk(d.e); if (!ids.length) return;
    for (const x of ids) this.valueIds.add(x);
    made.lit = { ids, env, line: d.line, sites: new Set(), exported: !!d.exported };
    this.lits.push(made);
  }
  /** Every mention of the name is such a prop, it is given to one, and it is not exported. A mention is the name's by its
   *  scope (`scopeFacts`: counted over the module's tree, so one the walk does not resolve — a callee, a path — counts
   *  against it; a sibling component's local of the same name is another binding, and does not). */
  private litCheck() {
    for (const s of this.lits) {
      const t = s.lit!; const n = this.idCounts.get(`${s.name}@${t.line}`) ?? 0;
      if (!t.exported && t.sites.size > 0 && n === t.sites.size) continue;
      this.line = t.line;
      const why = t.exported ? "it is exported, and a signature says nothing of the components a value holds" : t.sites.size === 0 ? "it is given to no such prop" : "it is also read elsewhere";
      for (const x of t.ids) this.err("COMPONENT_AS_VALUE", "RG-4a", `component ${x.name} used as a value: ${s.name} holds it, and a name bound to a record or an array of components is read as that literal only where every mention of the name is the whole value of a JS component's prop whose type holds components (\`<Markdown builtins={${s.name}} />\`) — ${why} (MO-11c)`);
    }
  }
  private viewProps = new Map<Region, Set<string>>();   // MO-11t: a JS component's props that take a view (typed `View`, not `children`)
  /** MO-10f: each component's prop interfaces, found before any view is walked. */
  private propInterfaces(decls: Decl[], env: Env) {
    const comps = decls.flatMap(d => d.k === "component" ? [d] : []);
    for (const d of comps) {
      const R = env.lookup(d.name)?.compRegion; if (!R || d.propsType === undefined) continue;
      const held = (fieldRows(d.propsType).held ?? []).filter(h => h[0].includes("."));
      if (held.length) this.propHeld.set(R, held);
    }
  }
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
  /** MO-11c: `<C />` for each component value, as the checks see it. */
  private applied(tags: string[], line?: number): Markup[] { return tags.map(tag => ({ k: "el", tag, attrs: [], children: [], line }) as Markup); }
  /** `<C />` for a component value, placed (spec/99 *Where a diagnostic is*): on `sp`, said on `line`. */
  private appliedAt(tag: string, line: number | undefined, sp: [number, number] | undefined): Markup { const m = { k: "el", tag, attrs: [], children: [], line } as Markup; if (sp) SPANS.set(m, sp); return m; }
  /** A value as it is written — its name in a call, a declaration's tree: applied on its name, on its line. */
  private valueAt(e: Expr, line: number | undefined, name = (e as { name: string }).name): Markup { const sp = spanOf(e); const t = this.trimmed(sp); return this.appliedAt(name, t && this.pos ? this.pos(t[0]).line : line, sp); }
  /** MO-11f: the factories being expanded, per walk (a factory may be given itself; C-1 reports that cycle). */
  private expanding = { markup: new Set<Sym>(), content: new Set<Sym>(), shape: new Set<Sym>() };

  /** MO-11f: the components in a factory call's arguments — anywhere inside its record and array literals, and the arguments of
   *  JS calls among them (MO-11g). */
  private valueIds = new Set<Expr>();
  private factoryValues(s: Sym): string[] {
    const f = s.factory!; if (f.values) return f.values;
    return f.values = this.given(f.args, f.env, handsOn).map(e => e.name);
  }

  /** MO-11r: the components among a call's arguments, each a value there — anywhere inside their record and array
   *  literals, and the arguments of the JS calls among them: for a factory (MO-11f) those that hand on what they are
   *  given (MO-11g); for a fn that renders them itself (MO-11s, MO-11u) any, but a component a call inside has taken. */
  private given(args: Expr[], env: Env, on: (g: Sym) => boolean, free = false): Extract<Expr, { k: "id" }>[] {
    const out: Extract<Expr, { k: "id" }>[] = [];
    const walk = (e: Expr) => {
      if (e.k === "id" && /^[A-Z]/.test(e.name) && env.lookup(e.name)?.kind === "comp" && !(free && this.valueIds.has(e))) { this.valueIds.add(e); out.push(e); }   // a value is applied by its tag, so it is capitalised as one
      else if (e.k === "rec") { for (const x of e.fields) if (!("spread" in x)) walk(x.v); }
      else if (e.k === "arr") { for (const x of e.items) if (x.k !== "spread") walk(x); }
      else if (e.k === "call" && e.f.k === "id") { const g = env.lookup(e.f.name); if (g && on(g)) e.args.forEach(walk); }
    };
    args.forEach(walk);
    return out;
  }
  /** MO-11s: components given to a JS fn that says nothing of where it renders them (no factory, or no declaration
   *  at all) — as values in its arguments, their record and array literals and the
   *  JS calls among them — are checked as the most cautious placement allows: applied under a root of their own, at any
   *  time, so nothing above the call (errored, loading, provide) is credited to them. */
  private unplaced(call: Extract<Expr, { k: "call" }>, env: Env, f?: Sym) {
    const out = this.given(call.args, env, g => g.kind === "import" || (g.kind === "fn" && g.foreign !== undefined), true);
    const h = f?.rendersIn;
    // MO-14h: a component the host's view places is rendered where the view says (MO-14d). The fn's row says beneath an
    // application of H; where the declaration says the host renders through H, the view says where beneath it — the
    // component is checked there, in the host's view, and not side by side with the others here
    if (h && this.opts.under?.has(h.key) && this.opts.placed) { const placed = this.opts.placed; const keyOf = (n: string) => env.lookup(n)?.compRegion?.key; for (let i = out.length - 1; i >= 0; i--) { const k = keyOf(out[i].name); if (k !== undefined && placed.has(k)) out.splice(i, 1); } }
    if (!out.length) return;
    const line = this.line;   // spec/99: each value is applied on its name in the call (its line); a renders(H) call's finding is the call's
    if (!h) { const r = this.rootOf(); if (f && madeOfStandin(f)) r.opaque = true; this.markup(out.map(e => this.valueAt(e, line)), new Env(env, r)); this.line = line; return; }   // MO-6g (ref/mutants M1): where a stand-in renders what it is given is not known: nothing escapes that root
    // MO-11u: `renders(H)` — the components are rendered later, beneath an application of H. They are applied under a root
    // that stands for H's children; what they let out of it is judged at every application of H in the program
    const root = this.region(null, "root", { component: true, name: h.name });
    this.markup(out.map(e => this.valueAt(e, line)), new Env(env, root)); this.line = line;
    this.hostedCalls.push({ host: h.key, name: h.name, fn: f!.name, root, line, at: this.place(spanOf(call)), credit: h.credit });
  }
  private hostedCalls: { host: string; name: string; fn: string; root: Region; line: number; at: { col?: number; end?: { line: number; col: number } }; credit: string[] }[] = [];   // MO-11u
  private hostSites: { key: string; comp: Region; region: Region }[] = [];   // MO-11u: each application of a component a fn `renders(…)` beneath — its children's region
  hosted: Hosted[] = []; hosts: Record<string, HostSite[]> = {};   // MO-11u: what the walk found of them, resolved (the module's signature)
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
  private nested = new Map<string, { name: string; env: Env; line: number; kids: string; at: Expr[]; sp?: [number, number] }>();   // sp: what NESTED_NOT_RENDERED is placed on
  private opaqueKids: { kids: Region; comp: Region }[] = [];   // MO-6g: the children's region of a component that is not known, and the component whose view applies it (ref/mutants M1): it may render that component's children, inside it, where nothing escapes   // MO-11i: the components a factory's records nest others in
  /** `app`: the application's tag, where the markup walk places what the factory's values let out (spec/99 *Where a
   *  diagnostic is*): a value is rendered where the factory's component is applied — or, in a host's view, which is applied by
   *  no text, on its name in the declaration's tree. */
  private factoryTree(s: Sym, line?: number, app?: [number, number] | null): Markup[] {
    const f = s.factory!; this.factoryValues(s); const n = f.nests;
    const isValue = (e: Expr): e is Extract<Expr, { k: "id" }> => e.k === "id" && this.valueIds.has(e);
    const one = (e: Extract<Expr, { k: "id" }>): Markup => app === undefined ? this.applied([e.name], line)[0] : this.opts.file?.endsWith(".host.rx") ? this.valueAt(e, line) : this.appliedAt(e.name, line, app ?? undefined);
    const walk = (e: Expr): Markup[] => {
      if (isValue(e)) return [one(e)];
      if (e.k === "arr") return e.items.flatMap(x => x.k === "spread" ? [] : walk(x));
      if (e.k === "call") return e.f.k === "id" && (() => { const g = f.env.lookup(e.f.name); return !!g && handsOn(g); })() ? e.args.flatMap(walk) : [];
      if (e.k !== "rec") return [];
      const kv = (name: string) => e.fields.find(x => !("spread" in x) && x.key === name) as { key: string; v: Expr } | undefined;
      const host = n ? kv(n.inside) : undefined; const kids = n ? kv(n.kids) : undefined;
      if (!host || !isValue(host.v)) return e.fields.flatMap(x => "spread" in x ? [] : walk(x.v));
      const el = one(host.v) as Extract<Markup, { k: "el" }>;
      el.children = kids ? walk(kids.v) : [];
      if (el.children.length && app !== undefined) { const at = el.line ?? line; const key = `${host.v.name}@${at ?? 0}`; const was = this.nested.get(key); this.nested.set(key, { name: host.v.name, env: f.env, line: at ?? this.line, kids: was?.kids ?? n!.kids, at: [...(was?.at ?? []), host.v], sp: was ? was.sp : spanOf(el) }); }
      return [el, ...e.fields.flatMap(x => "spread" in x || x === host || x === kids ? [] : walk(x.v))];
    };
    return f.args.flatMap(walk);
  }

  // ---- SV-7d: the content model across templates ----
  private viewUsesMemo = new Map<Sym, ViewUses>();
  /** RG-4c: where a component shows each view it is given, and gives it on. */
  private usesOf(c: Sym): ViewUses | undefined { if (!c.comp) return undefined; let u = this.viewUsesMemo.get(c); if (!u) this.viewUsesMemo.set(c, u = viewUses(c.comp, this.types, new Set(this.shownBy(c)?.keys() ?? []), undefined, n => !!c.compEnv?.lookup(n)?.ctx?.view)); return u; }
  /** RG-4c: `use item` of a context that holds a view, shown. */
  private viewShown(e: Expr, env: Env): { key: string; dflt: boolean } | undefined { const c = e.k === "use" ? env.lookup(e.name)?.ctx : undefined; return c?.view ? { key: c.key, dflt: c.dflt || this.textGiven.has(c.key) } : undefined; }   // dflt: it may hold text (its default, or a value it is given)
  /** RG-4c: what an application gives to the props its component provides to a context that holds a view (the
   *  component's shape says `f-at … use:<key>`): each is shown wherever that context is shown beneath. `own`: a view of
   *  the component being walked, given on (`places`); `content`: markup written here; `text`: a value. */
  private carriersOf(m: Extract<Markup, { k: "el" }>, s: Sym, S: Shape, env: Env, places?: Map<unknown, string[]>): Carrier[] {
    const out: Carrier[] = [];
    const add = (f: string, key: string) => {
      const given = (fs: string[] | undefined) => { for (const g of fs ?? []) out.push({ key, own: g }); return !!fs?.length; };
      if (f === "children") {
        const content = m.children.filter(x => !this.viewElsewhere(s, x) && (x.k !== "text" || !!x.s.trim()));
        if (content.length) { if (!given(places?.get(m))) out.push({ key, content, env }); return; }
      } else {
        const x = m.children.find(x => this.viewElsewhere(s, x) === f); if (x) { out.push({ key, content: [x], env }); return; }
        const a = [...m.attrs].reverse().find(a => a.name === f || a.name === "...");
        if (a && a.name === f) { if (!given(places?.get(a))) out.push({ key, text: true }); return; }
      }
      for (const a of m.attrs) if (a.name === "..." && places?.get(a)?.includes(f)) out.push({ key, own: f });   // a spread gives it on under its own name
    };
    for (const ch of S.childrenAt) { const k = carriedBy(ch); if (k !== undefined) add("children", k); }
    for (const [f, chains] of Object.entries(S.viewsAt ?? {}).sort(([a], [b]) => a < b ? -1 : 1)) if (!f.startsWith(USE)) for (const ch of chains) { const k = carriedBy(ch); if (k !== undefined) add(f, k); }
    return out;
  }
  private ccCarried: Carrier[] = []; private ccDepth = new Map<Markup[], number>(); private ccQuiet = 0;
  /** SV-7d (round G, re-check 17's c06): the edit that puts a <table>'s rows in a <tbody>, as the browser's parser does —
   *  printed where every child of the table is a row (through \`if\` and \`for\`) and its tags are as written. The crate's
   *  \`tbody_fix\`. */
  private ccTbody: string | undefined;
  private tbodyFix(m: Extract<Markup, { k: "el" }>): string | undefined {
    const rows = (ms: Markup[]): boolean => ms.every(x => x.k === "text" ? !x.s.trim() : x.k === "el" ? (x.tag === "" ? rows(x.children) : x.tag === "tr") : x.k === "mif" ? rows(x.t) && rows(x.f) : x.k === "mfor" ? rows(x.body) : false);
    const sp = spanOf(m), src = this.src; if (!sp || !src || !rows(m.children) || !src.slice(sp[0], sp[1]).endsWith("</table>")) return undefined;
    let depth = 0, q = "", i = sp[0];
    for (; i < sp[1]; i++) { const ch = src[i]; if (q) { if (ch === q) q = ""; continue; } if (ch === "\"" || ch === "'") q = ch; else if (ch === "{") depth++; else if (ch === "}") depth--; else if (ch === ">" && depth === 0) break; }
    if (i >= sp[1] || src[i - 1] === "/") return undefined;
    const open = src.slice(sp[0], i + 1);
    return `write \`${open}<tbody>\` in place of \`${open}\`, and \`</tbody></table>\` in place of its \`</table>\``;
  }
  private ccIds = new Map<Markup, number>(); private ccSeen = new Set<string>();
  /** What a carrier holds, by a name: the markup (by its first node), text, or a view of the component given on. */
  private ccId(x: Carrier): string { return x.content ? `c${x.content.length ? this.ccIds.get(x.content[0]) ?? (this.ccIds.set(x.content[0], this.ccIds.size), this.ccIds.size - 1) : ""}` : x.text ? "t" : `o${x.own}`; }
  /** … and, where a view is checked: markup given to a provider around this place is placed here. */
  private shownCheck(key: string, anc: string[]) {
    const quiet = this.ccQuiet; this.ccQuiet = 0;
    try { for (const c of this.ccCarried) if (c.key === key) {
      if (c.text) { const why = misnested(anc, "#text"); if (why) this.errOn(this.ccAt, "CONTENT_MODEL", "SV-7d", `the text a context is given inside <${anc[anc.length - 1]}>: the browser's HTML parser ${why}, so the served page is not the tree the client builds`); }
      else if (c.content && (this.ccDepth.get(c.content) ?? 0) < 2) { const line = this.line;
        // what was placed here once, under these ancestors and these providers, is placed: nested providers of one
        // context, each of whose views shows the context again, were walked once for every path through them
        const id = (x: Carrier) => this.ccId(x);
        const seen = `${id(c)}|${anc.join(">")}|${this.ccCarried.map(x => `${x.key}=${id(x)}`).join(",")}|${quiet}`; if (this.ccSeen.has(seen)) continue; this.ccSeen.add(seen); this.ccDepth.set(c.content, (this.ccDepth.get(c.content) ?? 0) + 1); try { this.contentCheck(c.content, c.env!, anc); } finally { this.ccDepth.set(c.content, this.ccDepth.get(c.content)! - 1); this.line = line; } }
    } } finally { this.ccQuiet = quiet; }
  }
  private shapes = new Map<Sym, Shape | null>();   // null: being computed (a recursive component contributes nothing more)
  /** What a component contributes where it is applied (content.ts Shape): from its signature, or its body. */
  private shape(c: Sym): Shape {
    if (c.compRegion?.sig) return c.compRegion.sig.shape ?? EMPTY_SHAPE;
    if (this.shapes.has(c)) return this.shapes.get(c) ?? EMPTY_SHAPE;
    if (!c.comp || !c.compEnv) return EMPTY_SHAPE;
    this.shapes.set(c, null);
    const sh: Shape = { roots: [], closesP: false, a: false, form: false, childrenAt: [] }; const roots = new Set<string>();
    const places = this.usesOf(c)?.at;                                                    // RG-4c: a view is placed where it is shown, under whatever name, and where the component it is given on to shows it
    const put = (f: string, anc: string[]) => { if (f === "children") sh.childrenAt.push(anc); else ((sh.viewsAt ??= {})[f] ??= []).push(anc); };
    // RG-4c: a context that holds a view is shown here. Whatever provides it above this component shows its view at
    // this place (`use:<key>-at …`); what is given to a provider written around it in this view is shown here: a view
    // of this component given on is placed here, markup written here is part of this component's tree
    const carried: Carrier[] = []; const depth = new Map<Markup[], number>(); const walked = new Set<string>();
    const shownAt =(key: string, at: string[], scoped: boolean, dflt = false) => {
      ((sh.viewsAt ??= {})[USE + key] ??= []).push(at);
      if (dflt && !at.length) roots.add("#text");                                          // its default is a value: text
      for (const c of carried) if (c.key === key) {
        if (c.own !== undefined) put(c.own, at);
        else if (c.content && (depth.get(c.content) ?? 0) < 2) {
          // what was placed here once (these ancestors, these providers around) is placed: nested providers of one
          // context, each of whose views shows the context again, were walked once for every path through them. (A
          // view that shows itself through a context is followed twice, as before; which of its turns is the one
          // kept no longer depends on the path.)
          const state = `${this.ccId(c)}|${at.join(">")}|${scoped}|${carried.map(x => `${x.key}=${this.ccId(x)}`).join(",")}`;
          if (walked.has(state)) continue; walked.add(state);
          depth.set(c.content, (depth.get(c.content) ?? 0) + 1); try { if (at.includes("body")) links(c.content, at, c.env!); else walk(c.content, at, scoped || at.some(t => P_SCOPE.has(t)), c.env!); } finally { depth.set(c.content, depth.get(c.content)! - 1); } }
        else if (c.text && !at.length) roots.add("#text");
      }
    };
    // … in a portal: its body is not at this component's place (nothing of it is in the component's roots or flags), but
    // a context shown there is shown there: `<Portal><Listbox /></Portal>`
    const links = (ms: Markup[], anc: string[], env: Env) => {
      for (const m of ms) switch (m.k) {
        case "read": { const k = this.viewShown(m.e, env); if (k) shownAt(k.key, anc, true, k.dflt); break; }
        case "el": {
          if (m.tag === "") { links(m.children, anc, env); break; }
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag); if (s?.kind !== "comp") break; const S = this.shape(s);
            const cs = this.carriersOf(m, s, S, env, places); carried.push(...cs);
            try { for (const [k, chains] of Object.entries(S.viewsAt ?? {}).sort(([a], [b]) => a < b ? -1 : 1)) if (k.startsWith(USE)) for (const at of chains) shownAt(k.slice(USE.length), [...anc, ...at], true);
              for (const ch of S.childrenAt) if (carriedBy(ch) === undefined) links(m.children.filter(x => !this.viewElsewhere(s, x)), [...anc, ...ch], env);
              for (const x of m.children) { const f = this.viewElsewhere(s, x); for (const at of f === undefined ? [] : S.viewsAt?.[f] ?? []) if (carriedBy(at) === undefined) links([x], [...anc, ...at], env); }
            } finally { carried.length -= cs.length; }
            break;
          }
          if (this.shows(m.tag, env)) break;
          { const u = usedIn(m.tag), k = u === undefined ? undefined : env.lookup(u)?.ctx; if (u !== undefined) { if (k?.view) shownAt(k.key, anc, true); break; } }
          links(m.children, [...anc, m.tag], env); break;
        }
        case "mif": links(m.t, anc, env); links(m.f, anc, env); break;
        case "mfor": case "mview": case "portal": links(m.body, m.k === "portal" ? ["body"] : anc, env); break;
        case "loading": case "errored": links(m.fallback, anc, env); links(m.body, anc, env); break;
      }
    };
    const walk = (ms: Markup[], anc: string[], scoped: boolean, env: Env) => {
      for (const m of ms) switch (m.k) {
        case "text": if (!anc.length) roots.add("#text"); break;
        case "read": { const fs = places?.get(m); if (fs) for (const f of fs) put(f, anc); else if (this.readsChildren(m.e, env)) sh.childrenAt.push(anc); else { const k = this.viewShown(m.e, env); if (k) shownAt(k.key, anc, scoped, k.dflt); else if (!anc.length && this.showsText(m, env)) roots.add("#text"); } break; }   // a value shown is its text
        case "el": {
          if (m.tag === "") { walk(m.children, anc, scoped, env); break; }
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag); if (s?.kind !== "comp") break; const S = this.shape(s);
            if (this.isThrough(s) && this.propsNameOf(env) !== undefined) { if (s.compRegion?.js) sh.childrenAt.push(anc); else for (const at of S.childrenAt) sh.childrenAt.push([...anc, ...at]); }   // MO-14f: the component's children, rendered where it applies the host's own — or, through an `.rx` component that does, where that one places its own
            if (!anc.length) S.roots.forEach(r => roots.add(r));
            if (S.closesP && !scoped) sh.closesP = true; if (S.a) sh.a = true; if (S.form) sh.form = true;
            const cs = this.carriersOf(m, s, S, env, places); carried.push(...cs);        // RG-4c: what this application gives to a context that holds a view: shown wherever that context is, beneath it
            try { for (const [k, chains] of Object.entries(S.viewsAt ?? {}).sort(([a], [b]) => a < b ? -1 : 1)) if (k.startsWith(USE)) for (const at of chains) shownAt(k.slice(USE.length), [...anc, ...at], scoped || at.some(t => P_SCOPE.has(t)));
            for (const ch of S.childrenAt) {                                               // the caller's children, where that component puts them
              if (carriedBy(ch) !== undefined) continue;
              const sc = scoped || ch.some(t => P_SCOPE.has(t));
              walk([...m.children.filter(x => !this.viewElsewhere(s, x)), ...this.componentValues(m, env).values()], [...anc, ...ch], sc, env);
              if (s.factory && !this.expanding.shape.has(s)) { this.expanding.shape.add(s); walk(this.factoryTree(s, m.line), [...anc, ...ch], sc, s.factory.env); this.expanding.shape.delete(s); }
            }
            for (const x of m.children) { const f = this.viewElsewhere(s, x); for (const at of f === undefined ? [] : S.viewsAt?.[f] ?? []) if (carriedBy(at) === undefined) walk([x], [...anc, ...at], scoped || at.some(t => P_SCOPE.has(t)), env); }
            for (const a of m.attrs) { const fs = places?.get(a); if (fs) for (const f of fs) { const to = a.name === "..." ? f : a.name; if (to === "children" && m.children.some(x => x.k !== "text" || x.s.trim())) continue; for (const at of (to === "children" ? S.childrenAt : S.viewsAt?.[to]) ?? []) put(f, [...anc, ...at]); } }   // a view given on as an argument, or by a spread: where that component shows it
            { const fs = places?.get(m); if (fs) for (const f of fs) for (const at of S.childrenAt) if (carriedBy(at) !== undefined) put(f, [...anc, ...at]); }   // … or as content, to a component that provides it to a context
            } finally { carried.length -= cs.length; }
            break;
          }
          { const c = this.shows(m.tag, env); if (c) { if (c.view === "children") sh.childrenAt.push(anc); else ((sh.viewsAt ??= {})[c.view] ??= []).push(anc); break; } }
          { const u = usedIn(m.tag), k = u === undefined ? undefined : env.lookup(u)?.ctx; if (u !== undefined) { if (k?.view) shownAt(k.key, anc, scoped); break; } }
          if (!anc.length) roots.add(m.tag);
          if (P_CLOSERS.has(m.tag) && !scoped) sh.closesP = true; if (m.tag === "a") sh.a = true; if (m.tag === "form") sh.form = true;
          walk(m.children, [...anc, m.tag], scoped || P_SCOPE.has(m.tag), env); break;
        }
        case "mif": walk(m.t, anc, scoped, env); walk(m.f, anc, scoped, env); break;
        case "mfor": case "mview": walk(m.body, anc, scoped, env); break;
        case "loading": case "errored": walk(m.fallback, anc, scoped, env); walk(m.body, anc, scoped, env); break;
        case "portal": links(m.body, ["body"], env); break;
      }
    };
    if (places) for (const [k, fs] of places) if ((k as Decl).k === "provide") { const key = c.compEnv.lookup((k as { name: string }).name)?.ctx?.key; if (key !== undefined) for (const f of fs) { put(f, [USE + key]); carried.push({ key, own: f }); } }   // RG-4c: a view of this component provided to a context: shown wherever that context is, beneath
    for (const p of this.carriedFns) if (p.comp === c) { put(p.view, [USE + p.key]); carried.push({ key: p.key, own: p.view }); }   // … and one with a parameter
    walk(c.comp.view, [], false, c.compEnv);
    if (sh.viewsAt) sh.viewsAt = Object.fromEntries(Object.entries(sh.viewsAt).sort(([a], [b]) => a < b ? -1 : 1));   // in the order a signature prints them
    sh.roots = [...roots]; this.shapes.set(c, sh); return sh;
  }
  /** MO-14f: in a host's view, a JS component the host renders through (`<Outlet />`, the router's own component in the
   *  app's entry), applied in a component's view, renders that component's children there — the records the host's view
   *  nests in it — as `{props.children}` written among its own children would. One reader per application, made once. */
  private throughReads = new Map<Markup, Markup>();
  private propsNameOf(env: Env): string | undefined {
    const c = env.region.component; if (!c) return undefined;
    for (let e: Env | null = env; e; e = e.parent) for (const [n, v] of e.vars) if (v.kind === "props" && v.region === c) return n;
    return undefined;
  }
  /** MO-14f (2026-11-25): the components of this module, declared at its top, whose view applies a component the host
   *  renders through — the host's own, or an `.rx` component that applies one, at any depth. Such a component renders its
   *  applier's children where the host's component is: `Root` applies `<Frame />`, which applies `<Outlet />`. Read off
   *  the module's tree before it is walked (a component may be applied above its declaration); a tag that a component
   *  declared inside the view also names is left out. */
  private throughNames = new Set<string>();
  private throughPre(p: Program) {
    if (!this.opts.through?.size) return;
    const from = new Set<string>();
    for (const d of p.decls) if (d.k === "import") for (const { name, alias } of d.names) {
      if (d.resolved) { const x = this.opts.sigs?.get(d.resolved)?.exports.get(name); if (x?.kind === "comp" && x.sig.through) from.add(alias); }
      else if (d.declared && this.opts.through.has(`${d.declared}#${name}`)) from.add(alias);
    }
    const comps = p.decls.flatMap(d => d.k === "component" ? [d] : []);
    const tags = new Map<string, Set<string>>();
    for (const d of comps) {
      const applied = new Set<string>(); const inner = new Set<string>();
      const walk = (v: unknown) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (!v || typeof v !== "object") return;
        const o = v as { k?: string; tag?: string; name?: string };
        if (o.k === "el" && typeof o.tag === "string" && /^[A-Z]/.test(o.tag)) applied.add(o.tag);
        if (o.k === "component" && typeof o.name === "string") inner.add(o.name);
        Object.values(v).forEach(walk);
      };
      walk(d.decls); walk(d.view);
      for (const n of inner) applied.delete(n);
      tags.set(d.name, applied);
    }
    for (let grew = true; grew;) { grew = false; for (const d of comps) if (!this.throughNames.has(d.name) && !from.has(d.name) && [...tags.get(d.name)!].some(t => from.has(t) || this.throughNames.has(t))) { this.throughNames.add(d.name); grew = true; } }
  }
  private isThrough(s: Sym): boolean { return !!s.through || (s.kind === "comp" && this.throughNames.has(s.name) && this.rootEnv?.vars.get(s.name) === s); }
  private throughChildren(m: Markup, s: Sym, env: Env): Markup[] {
    if (!this.isThrough(s)) return [];
    const name = this.propsNameOf(env); if (name === undefined) return [];
    let r = [...this.throughReads.entries()].find(([, at]) => at === m)?.[0];
    if (!r) { r = { k: "read", e: { k: "member", o: { k: "id", name }, p: "children" }, line: m.line } as Markup; this.throughReads.set(r, m); }
    return [r];
  }
  /** RG-4c: a view of another name, which a component shows where it says, not among its children. */
  private viewElsewhere(s: Sym, x: Markup): string | undefined { return x.k === "mview" && x.prop && this.shownBy(s)?.has(x.prop) ? x.prop : undefined; }
  /** Whether a spread may give that field: a value there is no view, and is shown as one. Where neither the record as it is
   *  written nor a type says it does not, it may. `path`: what of `e` is spread, the last step first. */
  private mayGive(e: Expr, f: string, env: Env, path: TStep[] = [], depth = 0): boolean {
    if (depth > 16) return true;
    const of = (x: Expr, p = path, en = env) => this.mayGive(x, f, en, p, depth + 1);
    const typed = (t: string | undefined) => { for (let i = path.length - 1; i >= 0 && t !== undefined; i--) t = tyStep(t, path[i]); const fs = t === undefined ? undefined : tyFields(t); return fs && fs.some(([k]) => k === f || k.startsWith("[")); };
    const last = path[path.length - 1], rest = path.slice(0, -1);
    switch (e.k) {
      case "rec":
        if (!last) return e.fields.some(x => "spread" in x ? of(x.spread) : x.key === f);
        if (typeof last === "object") { for (const x of [...e.fields].reverse()) { if ("spread" in x) return true; if (x.key === last.field) return of(x.v, rest); } return false; }
        break;
      case "arr": if (last === "elem") return e.items.some(x => x.k === "spread" || of(x, rest)); break;
      case "omit": if (!last) return !e.keys.includes(f) && of(e.e); break;
      case "if": return of(e.t) || of(e.f);
      case "bin": if (e.op === "??" || e.op === "||" || e.op === "&&") return of(e.l) || of(e.r); break;
      case "peek": case "latest": return of(e.e);
      case "lit": return false;
      case "member": return of(e.o, [...path, { field: e.p }]);
      case "index": return of(e.o, [...path, "elem"]);
      case "id": {
        const s = env.lookup(e.name); if (!s) return true;
        if (s.kind === "props") { const t = this.propsTy.get(s.region); return (t === undefined ? undefined : typed(expandType(t, this.types))) ?? true; }
        if (s.rowOf) return of(s.rowOf.e, [...path, "elem"], s.rowOf.env);
        if (s.made) return s.made.ty !== undefined ? typed(expandType(s.made.ty, this.types)) ?? true : of(s.made.e, path, s.made.env);
      }
    }
    return typed(this.declTy(e, env)) ?? true;
  }
  private expectsView(tag: string, view?: string) { this.err("VIEW_FN_EXPECTED", "RG-4c", `<${tag}> shows its ${view ?? "children"} with what it knows, as one view with one parameter: write ${view === undefined ? "them" : "it"} as \`{view ${view === undefined ? "" : `${view} `}(s) { … }}\`, \`s.x\` for what it passes as \`x\``); }
  /** The places of the views of the component a scope is in (`ViewUses.at`). */
  private placesOf(env: Env): Map<unknown, string[]> | undefined { const c = env.region.component && this.compSyms.get(env.region.component); return c ? this.usesOf(c)?.at : undefined; }
  /** SV-7d: a read that shows a value, which is its text: not a view the component was given (under whatever name), nor
   *  one a context holds, nor a field of the props or of a view's parameter that is declared a view or whose type is not read. */
  private readEnv = new Map<Markup, Env>();   // the scope a read is written in: a view's parameter, a loop's variable, a block's names
  private showsText(m: Extract<Markup, { k: "read" }>, env: Env): boolean {
    env = this.readEnv.get(m) ?? env;
    if (this.placesOf(env)?.get(m) || this.readsChildren(m.e, env) || this.viewShown(m.e, env)) return false;
    const e = m.e, p = e.k === "member" && e.o.k === "id" ? env.lookup(e.o.name) : e.k === "id" ? env.lookup(e.name) : undefined;
    // L7 (2026-11-26): a call of JavaScript its declaration says answers a view is no text, as a JS component is not
    if (e.k === "call" && e.f.k === "id") { const f = env.lookup(e.f.name); if (f?.kind === "import" && f.retIo !== undefined && isViewType(f.retIo.trim())) return false; }
    if (p?.kind !== "props") return true;
    if (e.k !== "member") return false;
    const c = p.viewOf ? undefined : this.compSyms.get(p.region)?.comp;
    return takesView(p.viewOf ? this.shownBy(p.viewOf.comp)?.get(p.viewOf.view)?.param : c?.propsType, this.types, e.p, c?.tparams) === false;
  }
  private readsChildren(e: Expr, env: Env) { return e.k === "member" && e.p === "children" && e.o.k === "id" && env.lookup(e.o.name)?.kind === "props"; }
  /** SV-7d: every element, text and component root of a view against the elements open above it (in this view; a view's
   *  root is an unknown place), and a component's caller's children where that component places them. */
  private contentCheck(ms: Markup[], env: Env, anc: string[]) {
    const report = (what: string, why: string | null) => { if (why && !this.ccQuiet) this.errOn(this.ccAt, "CONTENT_MODEL", "SV-7d", `${what} inside <${anc[anc.length - 1]}>: the browser's HTML parser ${why}, so the served page is not the tree the client builds${anc[anc.length - 1] === "table" && what === "<tr>" && this.ccTbody ? ` — put the rows in a <tbody>: ${this.ccTbody}` : ""}`); };
    const cc0 = this.ccAt;
    for (const m of ms) {
      if (m.line) { this.line = m.line; this.at = this.tagAt(m); }
      if (spanOf(m)) this.ccAt = this.tagAt(m);   // (markup a factory's tree makes has no place: what it holds is placed where the factory's view is applied)
      switch (m.k) {
        case "text": if (m.s.trim()) report("text", misnested(anc, "#text")); break;
        case "read": { const k = this.viewShown(m.e, env); if (k) { if (k.dflt) report(`the text ${(m.e as { name: string }).name} may hold (its default, or a value it is given)`, misnested(anc, "#text")); this.shownCheck(k.key, anc); } else if (this.showsText(m, env)) report("the text of the value shown here, `{…}`,", misnested(anc, "#text")); break; }   // RG-4c: a context that holds a view, shown: what is given to a provider around this place
        case "el": {
          if (m.tag === "") { this.contentCheck(m.children, env, anc); break; }
          if (/^[A-Z]/.test(m.tag)) {
            const s = env.lookup(m.tag); if (s?.kind !== "comp") break; const S = this.shape(s);
            for (const r of S.roots) report(r === "#text" ? `<${m.tag}>'s text` : `<${r}>, the root of <${m.tag}>,`, misnested(anc, r));
            report(`<${m.tag}>`, misnestedInside(anc, S));
            const cs = this.carriersOf(m, s, S, env, this.placesOf(env)); this.ccCarried.push(...cs);
            try { for (const [k, chains] of Object.entries(S.viewsAt ?? {}).sort(([a], [b]) => a < b ? -1 : 1)) if (k.startsWith(USE)) for (const at of chains) this.shownCheck(k.slice(USE.length), [...anc, ...at]);
            for (const ch of S.childrenAt) {
              if (carriedBy(ch) !== undefined) continue;
              this.contentCheck([...m.children.filter(x => !this.viewElsewhere(s, x)), ...this.componentValues(m, env).values()], env, [...anc, ...ch]);
              if (s.factory && !this.expanding.content.has(s)) { this.expanding.content.add(s); this.contentCheck(this.factoryTree(s, m.line), s.factory.env, [...anc, ...ch]); this.expanding.content.delete(s); }
            }
            for (const x of m.children) { const f = this.viewElsewhere(s, x); for (const at of f === undefined ? [] : S.viewsAt?.[f] ?? []) if (carriedBy(at) === undefined) this.contentCheck([x], env, [...anc, ...at]); }
            } finally { this.ccCarried.length -= cs.length; }
            break;
          }
          if (this.shows(m.tag, env)) break;
          { const u = usedIn(m.tag), k = u === undefined ? undefined : env.lookup(u)?.ctx; if (u !== undefined) { if (k?.view) this.shownCheck(k.key, anc); break; } }
          report(`<${m.tag}>`, misnested(anc, m.tag));
          { const was = this.ccTbody; this.ccTbody = m.tag === "table" ? this.tbodyFix(m) : undefined; try { this.contentCheck(m.children, env, [...anc, m.tag]); } finally { this.ccTbody = was; } } break;
        }
        case "mif": this.contentCheck(m.t, env, anc); this.contentCheck(m.f, env, anc); break;
        case "portal": if (this.ccCarried.length) { this.ccQuiet++; try { this.contentCheck(m.body, env, ["body"]); } finally { this.ccQuiet--; } } break;   // RG-4c: its own check is made once, apart (RG-8); here, only what a context shows in it of what is given around this place
        case "mfor": case "mview": this.contentCheck(m.body, env, anc); break;
        case "loading": case "errored": this.contentCheck(m.fallback, env, anc); this.contentCheck(m.body, env, anc); break;
      }
    }
    this.ccAt = cc0;
  }

  // ---- R-f: failures ----
  /** (a name's failures are read with no context under way: what is kept of a name is never cut short by who asked first) */
  private failsThunk(e: Expr, env: Env): () => Fails {
    let cache: Fails | null = null; let busy = false;
    return () => { if (cache) return cache; if (busy) return noFails(); busy = true; const from = this.useBusy; this.useBusy = new Set(); const f = this.failsOf(e, env, false, new Map()); this.useBusy = from; busy = false; cache = f; return f; };
  }
  /** R-f-2/3/4: the failures an expression's evaluation can produce. `imp`: imperative scope, where closures are not run now.
   *  `bound`: catch bindings in scope and what they caught (for a rethrow). */
  private useBusy = new Set<string>();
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
        if (this.useBusy.has(c.key)) return out;                                          // `provide c = use c`: a provision that reads its own context adds nothing to it
        this.useBusy.add(c.key); try { for (const p of this.provisions) if (p.key === c.key) { const f = this.failsOf(p.e, p.env, false, new Map()); addF(out, p.block ? { cls: f.cls, props: f.props.map(pr => pr.from ? pr : { ...pr, from: p.block }) } : f); } } finally { this.useBusy.delete(c.key); } return out;
      }
      case "await": go(e.e); if (e.init) go(e.init); for (const c of this.rejects(e.e, env, new Set())) out.cls.add(c); return out;
      case "throw": go(e.e); out.cls.add(this.classOf(e.e, env, bound)); return out;
      case "catch": {
        const inner = this.failsOf(e.e, env, imp, bound); const c = catchOf(e.classes);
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
        this.heldFails(e, env, bound, out);   // MO-10l: the call that makes an accessor that fails
        if (e.f.k === "id" && !bound.has(e.f.name)) {
          const s = env.lookup(e.f.name);
          if (s?.kind === "fn" && s.failsT) addF(out, s.failsT());
          else if (s && s.kind !== "errclass" && s.kind !== "import" && s.kind !== "action" && s.kind !== "server") go(e.f);
        } else go(e.f);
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
        if (e.f.k === "id" && lang(env, e.f.name) === "until") { const p = e.args[0]; return p?.k === "fn" && !p.stmts ? new Set(this.failsOf(p.body, env, false, new Map()).cls) : new Set(); }   // AC-6: until rejects with what its predicate fails with
        if (r.k === "id") {
          const s = env.lookup(r.name);
          if (s && madeOfStandin(s)) return new Set();                                      // MO-6g: a stand-in fails nothing, nor does what is made of one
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
  private classOf(e: Expr, env: Env, bound: Map<string, Set<string>>): string {
    if (e.k === "call" && e.f.k === "id") { const s = env.lookup(e.f.name); if (s?.kind === "errclass" || s?.kind === "import") return e.f.name; }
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
            const c = catchOf(s.catchClasses);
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
    type Item = { cls: string; line: number; what: string; at?: [number, number] };   // at: what it is about (the reader, the application), its diagnostic's anchor
    type Req = { name: string; line: number; what: string; at?: [number, number] };
    const readerF = this.readers.map(r => ({ ...r, f: this.failsOf(r.e, r.env, false, new Map()) }));
    const firstMemo = new Map<Sym, boolean>();
    const firstHeld = (e: Expr, env: Env) => !!this.opts.spa && this.firstAbsent(e, env, undefined, firstMemo, new Set());   // CN-3d: what the first load surely waits on
    for (const r of this.readers) if (this.rowsThunk(r.e, r.env)().has("client") || firstHeld(r.e, r.env)) this.uses.push({ region: r.region, name: HOLD, line: r.line, at: spanOf(r.e), display: show(r.e) });   // SV-7b
    // RG-6a: a fn's `use` reads above the region of each call of it, so what it needs is a `use` there (MO-12b for a JS
    // hook) — in another fn, that fn's own need; in a component or a view, one like any
    { const own: Use[] = this.uses.splice(0);
      const fnAt = (R: Region): { fn: Sym; provides: Set<string> } | null => { const provides = new Set<string>(); for (let r: Region | null = R; r; r = r.parent) { for (const p of r.provides) provides.add(p); if (r.fn) return { fn: r.fn, provides }; if (r.isComponentRoot) return null; } return null; };
      const asked = new Map<Sym, Set<string>>();
      const ask = (u: Use): boolean => { const at = fnAt(u.region); if (!at) { if (!this.uses.some(x => x.region === u.region && x.name === u.name && x.line === u.line)) this.uses.push(u); return false; } if (at.provides.has(u.name)) return false; const s = asked.get(at.fn) ?? asked.set(at.fn, new Set()).get(at.fn)!; if (s.has(u.name)) return false; s.add(u.name); return true; };
      for (const u of own) ask(u);
      for (let more = true; more;) { more = false; for (const c of this.hookCalls) for (const k of [...(c.fn.needs ?? []), ...(asked.get(c.fn) ?? [])]) if (ask({ region: c.region, name: k, line: c.line, at: c.at, display: k === HOLD ? c.display : `${keyName(k)} (in ${c.display})` })) more = true; }
      for (const [f, ks] of asked) f.needs = [...ks].sort(); }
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
        if (r.opaque) local.push({ f: "all", p: "all" }); else if (r.catches || r.provides.size) local.push({ f: r.catches, p: r.provides.size ? r.provides : undefined });
        if (r.kids) { for (const p of PF(r.kids.comp, r.kids.view ?? "children")) if (p.term === null) for (const q of routes(r.kids.site)) out.push([...local, ...p.chain, ...q]); break; }
        if (r.isComponentRoot || !r.parent) { out = [local]; break; }
      }
      out = dedupe(out); rBusy.delete(R); rMemo.set(R, out); return out;
    };
    this.routesOf = routes;
    // PF: where a component's prop field goes once read — up to its root, or out of an action
    // (`via(want)`: where the occurrence is the whole of the props spread on a component, `<Root {...props} />`, a field
    // of them goes where that component's field of the same name goes — its children are Root's children)
    const occ: { comp: Region; field: string; pre: Step[]; via: (want?: string) => PFEntry[]; into?: Region }[] = [];
    for (const r of readerF) for (const pr of r.f.props) occ.push({ comp: pr.comp, field: pr.field, pre: pre(pr.pre), via: () => routes(r.region).flatMap(q => pr.from ? routes(pr.from).map(q2 => ({ chain: [...q, ...q2], term: null })) : [{ chain: q, term: null }]) });   // RG-4c: a view shown through a context: up from where it is shown to that component's root, then from the block that provides it (which is above every such place)
    for (const x of this.opaqueKids) occ.push({ comp: x.comp, field: "children", pre: [], via: () => routes(x.kids).map(q => ({ chain: q, term: null })) });   // MO-6g (ref/mutants M1): a component that is not known may render the children of the one that applies it
    for (const x of this.shownAt) occ.push({ comp: x.comp, field: x.view, pre: [], via: () => routes(x.region).flatMap(q => x.from ? routes(x.from).map(q2 => ({ chain: [...q, ...q2], term: null })) : [{ chain: q, term: null }]) });   // RG-4c
    for (const a of argF) for (const pr of a.f.props) occ.push({ comp: pr.comp, field: pr.field, pre: pre(pr.pre), ...(pr.field === "*" && a.field === "*" ? { into: a.app.comp } : {}), via: want => PF(a.app.comp, pr.field === "*" && a.field === "*" && want !== undefined ? want : a.field).flatMap(p => p.term ? [p] : routes(a.app.site).map(q => ({ chain: [...p.chain, ...q], term: null }))) });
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
      for (const o of occ) if (o.comp === G && (o.field === field || o.field === "*" || field === "*")) for (const v of o.via(o.field === "*" ? field : undefined)) out.push({ chain: [...o.pre, ...v.chain], term: v.term });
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
      for (const r of readerF) if (compOf(r.region) === C) for (const cls of r.f.cls) if (routes(r.region).some(q => escF(q, cls))) pushF({ cls, line: r.line, at: spanOf(r.e), what: show(r.e) });
      for (const u of this.uses) if (compOf(u.region) === C) if (routes(u.region).some(q => (u.above ? escAbove : escP)(q, u.name))) pushR({ name: u.name, line: u.line, at: u.at, what: u.name === HOLD ? `a reader of ${u.display}` : `use ${u.display}` });
      for (const a of argR) if (compOf(a.app.site) === C) for (const p of PF(a.app.comp, a.field)) if (!p.term && routes(a.app.site).some(q => escP([...p.chain, ...q], HOLD))) { pushR({ name: HOLD, line: a.app.line, at: a.app.at, what: `<${a.app.tag} ${a.field === "*" ? "{...…}" : `${a.field}={…}`}>, read in ${a.app.tag},` }); break; }   // SV-7b through a prop
      for (const a of this.apps) if (compOf(a.site) === C) {
        const e = esc(a.comp);
        for (const it of e.fails) if (routes(a.site).some(q => escF(q, it.cls))) pushF({ ...it, line: it.line < 0 ? a.line : it.line, at: it.line < 0 ? a.at : it.at, what: `${it.what} (in <${a.tag}>)` });
        for (const it of e.reqs) if (routes(a.site).some(q => escP(q, it.name))) pushR({ ...it, line: it.line < 0 ? a.line : it.line, at: it.line < 0 ? a.at : it.at, what: `${it.what} (in <${a.tag}>)` });
      }
      for (const a of argF) if (compOf(a.app.site) === C) for (const cls of a.f.cls) for (const p of PF(a.app.comp, a.field)) {
        if (p.term) { if (escF(p.chain, cls)) { this.line = a.app.line; this.at = a.app.at; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", `action ${p.term.name} in <${a.app.tag}> reads props.${a.field}, which can fail with ${cls} here (line ${a.app.line}), and does not catch it`); } continue; }
        if (routes(a.app.site).some(q => escF([...p.chain, ...q], cls))) { pushF({ cls, line: a.app.line, at: a.app.at, what: `<${a.app.tag} ${a.field === "*" ? "{...…}" : `${a.field}={…}`}>` }); break; }
      }
      const res = { fails, reqs }; escBusy.delete(C); escMemo.set(C, res); return res;
    };
    const top = esc(null);
    // MO-11i: a record's children are nested in its component — which renders them among its own children, or nowhere (by line, then where it is written: a tree is met in whatever order it is asked for)
    const written = new Map<unknown, number>();
    if (this.nested.size) { const walk = (x: unknown): void => { if (!x || typeof x !== "object") return; if ((x as { k?: string }).k === "id" && !written.has(x)) written.set(x, written.size); for (const v of Object.values(x)) walk(v); }; walk([this.program?.decls, this.program?.view]); }
    const place = (n: { at: Expr[] }) => Math.min(...n.at.map(e => written.get(e) ?? Infinity));
    for (const n of [...this.nested.values()].sort((a, b) => a.line - b.line || place(a) - place(b) || 0)) { const c = n.env.lookup(n.name)?.compRegion; if (!c || PF(c, "children").some(p => p.term === null)) continue; this.line = n.line; this.at = n.sp; this.err("NESTED_NOT_RENDERED", "MO-11i", `${n.name} is given the components under its record's \`${n.kids}\`, to render among its own children, and renders none: they would never show, and nothing above them is checked — render them where they go, \`{props.children}\` in ${n.name}'s view${(this.opts.file ?? "").endsWith(".host.rx") ? " (or, where the layout applies a component of the host's own that renders them — a router's outlet — import that component in the host's declaration, MO-14f)" : ""}`); }
    for (const it of top.fails) { this.line = it.line; this.at = it.at; const wrap = holeWrap(this.src, it.at, it.cls), around = wrap ? undefined : markupWrap(this.src ?? "", this.program, it.at, it.cls); this.err("UNHANDLED_FAILURE", "R-f-5", `a reader of ${it.what} can fail with ${it.cls} and no catch or errored boundary above it discharges ${it.cls} — show it where it is read: ${wrap ? `write \`${wrap[1]}\` in place of \`${wrap[0]}\`` : around ?? `\`errored fallback(e${it.cls === "Error" ? "" : `: ${it.cls}`}) { … } { … }\` around the reader`} (or \`await … catch (e) => …\` at the await, to make the rejection an answer)${this.nestsHint(it.what)}`); }
    for (const it of top.reqs) { this.line = it.line; this.at = it.at; if (it.name === HOLD && this.opts.spa) { this.err("ASYNC_OUTSIDE_LOADING_BOUNDARY", "CN-3d", `${it.what} reads what can have no value yet (a first load${/^a reader of (pending\?|latest) /.test(it.what) ? ": a probe of it waits for a first answer too" : ""}), and no \`loading\` region above it holds it on some path that renders it: in a client-only build the first load would show nothing until it answers — put it under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`). Later answers are transitions and need no region`); continue; } if (it.name === HOLD) { this.err("CLIENT_QUESTION_UNHELD", "SV-7b", `${it.what} awaits \`client\` JS, and no \`loading\` region above it holds it on any path that renders it: the server never asks a client question, so it could never finish this page — put the reader under \`loading fallback { … } { … }\`, or give the await a first paint (\`await f() -> v\`)`); continue; } const gc = /\(in <([^>]+)>\)/.exec(it.what)?.[1], gi = gc !== undefined ? this.ioComps.get(gc) : undefined, g = gi ? [gc!, gi[0], gi[1]] as const : undefined; const lp = g ? undefined : this.libraryProvider(it.name, it.what); this.err("CONTEXT_NOT_FOUND", "RG-7b", `${it.what}: no provision of ${keyName(it.name)} (declared in ${it.name.split("#")[0].split("/").pop()}) above this region on any path that renders it${lp ? lp : g ? ` — <${g[0]}> is given to ${g[1]}(…) (line ${g[2]}), which is io here: a component a call is given is followed to where what it answers is rendered only through a call known to be pure — if ${g[1]} only builds what it is given (a table of routes), \`import pure { ${g[1]} }\`, the fix of its IO_IN_REACTIVE, lets the checker see what is above <${g[0]}>` : this.opts.hosted ? "" : UNHOSTED}`); }
    this.twoAsyncWriters();   // AC-1m
    // (2026-12-02, rx-remaining: a handler's own message — no caller awaits a handler, so there is no caller's \`try\` to print)
    for (const a of actF) if (a.f.cls.size && a.name.startsWith("inferred here")) { this.line = a.line; this.at = a.at; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", `this handler is an action (${a.name.slice(15, -1)}) and can fail with ${[...a.f.cls].join(", ")}, which it does not catch: nothing awaits a handler, so the failure would reach no one — put the steps that can fail in a \`try\` of its body, and show the failure in a source: \`try { … } catch (e) { error := e.message }\``); }
    else for (const a of actF) if (a.f.cls.size) { this.line = a.line; this.at = a.at; this.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", `action ${a.name} can fail with ${[...a.f.cls].join(", ")} and does not catch it: a handler cannot (it does not await the action) — \`try { … } catch (e) { … }\` in the body. Where a caller is to show the failure (a sign-in that shows its error), an awaited action fails with nothing (R-f-6): the step that can fail goes in the caller's own \`try\`, and the action is given what it answered (\`try { let v = await load(…); ${a.name}(v) } catch (e) { error := e.message }\`) — or the action catches and writes the failure into a source the caller shows`); }
    // MO-3: the summaries an importing module checks against
    const meet = (a: Catch, b: Catch): Catch => a === "all" ? b : b === "all" ? a : new Set([...a].filter(x => b.has(x)));
    const along = (chain: Step[], which: "f" | "p"): Catch => { const out = new Set<string>(); for (const st of chain) { const c = st[which]; if (c === "all") return "all"; if (c) for (const x of c) out.add(x); } return out; };
    // MO-11u: where the components a fn `renders(H)` is given are rendered — every application of H, as seen from the root
    // of the component it is written in (through the components that component is applied in, by their own lists)
    const siteKey = (x: HostSite) => `${ck(x.f)}~${ck(x.p)}`;
    const sMemo = new Map<Region | null, Map<string, HostSite[]>>(); const sBusy = new Set<Region | null>();
    const sitesOf = (C: Region | null): Map<string, HostSite[]> => {
      if (C?.sig) return new Map(Object.entries(C.sig.hosts ?? {}));
      if (sMemo.has(C)) return sMemo.get(C)!; if (sBusy.has(C)) return new Map(); sBusy.add(C);
      const out = new Map<string, HostSite[]>();
      const add = (k: string, chain: Step[]) => { const x = { f: along(chain, "f"), p: along(chain, "p") }; const xs = out.get(k) ?? []; if (!xs.some(y => siteKey(y) === siteKey(x))) xs.push(x); out.set(k, xs); };
      for (const h of this.hostSites) if (compOf(h.region) === C) for (const q of routes(h.region)) add(h.key, [{ p: new Set(h.comp.sig?.requires ?? []) }, ...q]);   // what H itself uses is above what it renders
      for (const a of this.apps) if (compOf(a.site) === C) for (const [k, xs] of sitesOf(a.comp)) for (const x of xs) for (const q of routes(a.site)) add(k, [{ f: x.f, p: x.p }, ...q]);
      sBusy.delete(C); sMemo.set(C, out); return out;
    };
    const record = (m: Map<string, HostSite[]>): Record<string, HostSite[]> => Object.fromEntries([...m].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, xs]) => [k, [...xs].sort((a, b) => siteKey(a) < siteKey(b) ? -1 : siteKey(a) > siteKey(b) ? 1 : 0)]));
    this.hosts = record(sitesOf(null));
    this.hosted = this.hostedCalls.map(c => {
      const e = esc(c.root);
      // the hosts those components apply themselves, seen from their root: what H itself uses and provides is above them too
      const inner = record(new Map([...sitesOf(c.root)].map(([k, xs]) => [k, xs.map(x => ({ f: x.f, p: x.p === "all" ? "all" as const : new Set([...x.p, ...c.credit]) }))])));
      return { host: c.host, name: c.name, fn: c.fn, line: c.line, ...c.at, fails: [...new Set(e.fails.map(i => i.cls))].sort(), requires: [...new Set(e.reqs.map(r => r.name))].filter(k => !c.credit.includes(k)).sort(), ...(Object.keys(inner).length ? { inner } : {}) };
    });
    // the fields a component's summary names: those it reads, and those of a component its whole props are spread on
    const fieldsOf = (G: Region, seen = new Set<Region>()): Set<string> => {
      if (G.sig) return new Set(Object.keys(G.sig.props)); if (seen.has(G)) return new Set(); seen.add(G);
      const out = new Set<string>();
      for (const o of occ) if (o.comp === G) { out.add(o.field); if (o.into) for (const f of fieldsOf(o.into, seen)) out.add(f); }
      return out;
    };
    this.compSig = (G: Region): CompSig => {
      const own = new Set(occ.filter(o => o.comp === G).map(o => o.field)), fields = fieldsOf(G);
      const props: CompSig["props"] = {};
      for (const f of fields) {
        const es = PF(G, f); let df: Catch = "all", dp: Catch = "all", da: Catch | null = null; let an = ""; let rendered = false;
        for (const e of es) { if (e.term) { da = da === null ? along(e.chain, "f") : meet(da, along(e.chain, "f")); an = e.term.name; } else { rendered = true; df = meet(df, along(e.chain, "f")); dp = meet(dp, along(e.chain, "p")); } }
        const pure = isHandler(f) && tyAnswersValue(((t?: string) => t === undefined ? undefined : tyStep(t, { field: f }))(this.propsTy.get(G)));   // SC-4b
        props[f] = { f: df, p: dp, rendered, ...(pure ? { pure: true } : {}), ...(da !== null ? { action: { f: da, name: an } } : {}), ...this.viewSig(G, f), ...((() => { const ts = (this.propHeld.get(G) ?? []).flatMap(([p, h, c]) => p.startsWith(`${f}.`) ? [[p.slice(f.length + 1), h, c] as [string, boolean, string[]]] : []); return ts.length ? { takes: ts } : {}; })()) };
      }
      // a field that came with a spread is named where it goes somewhere the spread as a whole does not
      { const k = (x: CompSig["props"][string]) => `${ck(x.f)}~${ck(x.p)}~${x.rendered}~${!!x.pure}~${x.action ? `${ck(x.action.f)}${x.action.name}` : ""}`; const all = props["*"];
        for (const f of fields) if (!own.has(f) && all && k(props[f]) === k(all) && !props[f].view && !props[f].takes) delete props[f]; }
      const e = esc(G);
      const file = (this.opts.file ?? "main.rx").split("/").pop();
      const cs = this.compSyms.get(G);
      const st = this.retains.get(G); const stored: Record<string, string[]> = {};
      if (st) for (const [f, ts] of st) stored[f] = [...new Set([...ts].map(t => t.startsWith("d:") ? "module" : t.slice(2)))].sort();   // an exported component's outside is its module
      const hosts = record(sitesOf(G));
      return { own: e.fails.map(i => ({ cls: i.cls, what: i.what, at: `${file}:${i.line}` })), requires: [...new Set(e.reqs.map(r => r.name))], props, shape: cs ? this.shape(cs) : EMPTY_SHAPE, ...(st ? { stored } : {}), ...(Object.keys(hosts).length ? { hosts } : {}) };
    };
  }
  private viewSig(G: Region, f: string): { view?: CompSig["props"][string]["view"] } {
    const c = this.compSyms.get(G), v = c && this.shownBy(c)?.get(f); if (!v) return {};
    const t = v.param === undefined ? undefined : oneLine(v.param);
    const given = [...new Set((this.placed.get(`${G.id}:${f}`) ?? []).flat().map(x => x.field))];
    return { view: { optional: v.optional, mixed: v.mixed, values: ((safe: string[]) => given.includes("*") ? safe.length === given.length ? ["*"] : safe.filter(x => x !== "*") : safe)(given.filter(x => this.viewValue(c, f, x)).sort()), ...(t !== undefined ? printedType(t) : {}) } };
  }
  compSig: ((G: Region) => CompSig) | null = null;
}

// ---- MO-10k: a declared result's type, read as the closed set of what its value answers ----
/** One step down a declared type: a field, what a call of it answers, an element of it. */
export type TStep = { field: string } | "call" | "elem";
/** The type text without what does not change what it answers: outer parentheses, `readonly`, the function words. */
/** MO-10b: a function type its row marks `io`. */
function tyIo(t: string): boolean { return /^io\s+\(/.test(t.trim()); }
export function tyClean(t: string): string {
  t = t.trim();
  for (;;) {
    const before = t;
    for (const w of ["readonly ", "handler "]) if (t.startsWith(w)) t = t.slice(w.length).trim();
    if (tyIo(t)) t = t.slice(2).trim();
    if (t.startsWith("(") && t.endsWith(")") && closes(t, 0) === t.length) t = t.slice(1, -1).trim();
    if (t === before) return t;
  }
}
/** A union's members; `null` and `undefined` dropped when `present` (a read of a field that is there). */
function tyMembers(t: string, present: boolean): string[] { return splitTop(tyClean(t), "|").map(tyClean).filter(m => !(present && (m === "null" || m === "undefined"))); }
/** RG-4c: a type in a printed signature, a string's literal as `string`; none: not a record written out. */
function printedType(t: string): { type?: string } {
  const out = t.replace(/(["'`])(?:\\[^]|(?!\1)[^\\])*\1/g, "string");
  return ((out.startsWith("{") && closes(out, 0) === out.length) || (fnText(out) && /=>\s*View$/.test(out))) && !out.includes("/") ? { type: out } : {};   // a record; a view's type (RG-4c: `(r: T) => View`, which an importer's props may name)
}
/** A record type's fields, as written: `{ a: T; b?: (x: U) => V }`. */
export function tyFields(t: string): [string, string][] | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; t = ms[0];
  if (!(t.startsWith("{") && t.endsWith("}") && t.length >= 2)) return undefined;
  return members(t.slice(1, -1)).flatMap(f => { const m = tyMethod(f); if (m) return [m]; const i = f.indexOf(":"); if (i < 0) return []; const k = f.slice(0, i).trim().replace(/^readonly\s+/, "").replace(/\?$/, "").replace(/^["']|["']$/g, ""); return [[k, f.slice(i + 1).trim()] as [string, string]]; });
}
/** MO-8t (2026-11-25): a member of a record type written as a method, `navigate(to: string): Promise<void>` — the field it
 *  is, `navigate: (to: string) => Promise<void>`. It was read as a field named `navigate(to` and told nothing. */
function tyMethod(f: string): [string, string] | undefined {
  const m = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*|"[^"]*"|'[^']*')\??\s*(?=[(<])/.exec(f); if (!m) return undefined;
  let at = m[0].length;
  if (f[at] === "<") { let depth = 0; for (; at < f.length; at++) { if (f[at] === "<") depth++; else if (f[at] === ">" && f[at - 1] !== "=") { if (--depth === 0) { at++; break; } } } while (f[at] === " ") at++; }
  if (f[at] !== "(") return undefined;
  const end = closes(f, at); if (end === undefined) return undefined;
  const rest = f.slice(end).trim(); if (!rest.startsWith(":")) return undefined;
  return [m[1].replace(/^["']|["']$/g, ""), `${f.slice(at, end)} => ${rest.slice(1).trim()}`];
}
/** The declared type one step down, where the text says it: a field of a record type, the result of a function type, the
 *  element of an array type. Undefined: the declaration does not say (`any`, a named type, a union of several). */
export function tyStep(t: string, s: TStep): string | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; t = ms[0];
  if (s === "call") { if (!t.startsWith("(")) return undefined; const end = closes(t, 0); if (end === undefined) return undefined; const rest = t.slice(end).trim(); return rest.startsWith("=>") ? rest.slice(2).trim() : undefined; }
  if (s === "elem") { if (t.endsWith("[]")) return t.slice(0, -2).trim(); for (const w of ["Array<", "ReadonlyArray<"]) if (t.startsWith(w)) return t.endsWith(">") ? t.slice(w.length, -1).trim() : undefined; return undefined; }
  return tyFields(t)?.find(f => f[0] === s.field)?.[1];
}
/** SC-4b: a function type that, as written, answers a value — one a component calls for what it answers. A prop of
 *  that type is no handler, whatever its name (`onSettled: (x: number) => string`): pure, as any closure made in reactive
 *  scope is. A type that does not say (`any`, a named type) leaves the name to say. */
export function tyAnswersValue(t: string | undefined): boolean {
  if (t === undefined) return false;
  // what the function type answers, as it is written: all that follows its `=>` (a union there is the result's — `(v) =>
  // string | number` was read as answering nothing, 2026-11-29), and of a union of function types (`((v) => void) |
  // undefined`), what each answers
  const rs = tyFnResults(t);
  if (rs.length) return rs.some(r => !tyNothing(r));
  const r = tyStep(t, "call"); if (r === undefined) return false;
  return !tyNothing(tyClean(r));
}
function tyFnResults(t0: string): string[] {
  const t = t0.trim(); if (!t.startsWith("(")) return [];
  const end = closes(t, 0); if (end === undefined) return [];
  const rest = t.slice(end).trim();
  if (rest.startsWith("=>")) return [rest.slice(2).trim()];
  // `(…)` is a member in parentheses: each member of the union, by itself
  const ms = splitTop(t, "|");
  if (ms.length === 1) return rest === "" ? tyFnResults(t.slice(1, end - 1)) : [];
  return ms.flatMap(tyFnResults);
}
/** MO-10g (2026-11-29): a result that is nothing to compute with — `void`, `undefined`, `unknown`, `any`, `never`, a
 *  promise of one (a handler that may be async: what is awaited is that it is done), a union of those, or a union with
 *  `void` (`boolean | void`: the function may answer nothing). The crate's `ty_nothing`. */
function tyNothing(r0: string): boolean {
  let r = r0.trim();
  if (r.startsWith("(") && closes(r, 0) === r.length) r = r.slice(1, -1).trim();
  if (["void", "any", "unknown", "undefined", "never"].includes(r)) return true;
  const ms = splitTop(r, "|");
  if (ms.length > 1) return ms.every(tyNothing) || ms.some(m => m.trim() === "void" || m.trim() === "Promise<void>");   // (`T | undefined` is a value that may be absent — a validator's message; `T | void` says the function may answer nothing)
  for (const p of ["Promise<", "PromiseLike<"]) if (r.startsWith(p) && r.endsWith(">")) return tyNothing(r.slice(p.length, -1));
  return false;
}
/** MO-10g (2026-11-29; 2026-12-02, the seventh review's N7-1): where a declared fn's row types a callback the library may
 *  call while it computes, by parameter: the parameter itself a function with no `handler`, and the fields of an options
 *  record it writes that are functions with no `handler` — a field carries its word exactly as a parameter does (until
 *  2026-12-02 a field typed to answer nothing was a handler with no word, as a JS component's prop is). What an action may not be given to; a position the row does not type as a function (`options: object`, a named
 *  type's field) says nothing, and takes what it is given. The crate's `pure_callbacks`. */
export function pureCallbacks(ptypes: (string | undefined)[] | undefined, cbs: ([boolean, string[]] | null)[] | undefined): ([boolean, string[]] | null)[] {
  return (ptypes ?? []).map((t0, i) => {
    if (t0 === undefined) return null;
    const t = t0.trim(), marked = cbs?.[i] ?? null;
    const whole = fnType(t) && !marked?.[0]; const fields: string[] = [];
    for (const seg0 of splitTop(t, "&")) {
      const seg = seg0.trim(); if (!(seg.length >= 2 && seg.startsWith("{") && seg.endsWith("}"))) continue;
      for (const f of members(seg.slice(1, -1))) {
        const m = memberSplit(f); if (!m || (m[0].includes("(") && !m[0].trim().startsWith("["))) continue;
        const name = memberKey(m[0]), ty = m[1].trim();
        if (fnType(ty) && !(marked && fieldMarked(marked[1], name))) fields.push(name);
      }
      // N8-2: an index signature's reading is every field's the record does not name
      if (fields.includes(EVERY_FIELD)) for (const f of members(seg.slice(1, -1))) { const m = memberSplit(f); if (m && !m[0].trim().startsWith("[")) { const n = fieldName(m[0]); if (!fields.includes(n)) fields.push(`!${n}`); } }
    }
    return whole || fields.length ? [whole, fields] as [boolean, string[]] : null;
  });
}
/** MO-10b: an item of a tuple type, as written: `[A, b: B]` at 1 is `B`. */
function tyItem(t: string, k: number): string | undefined {
  const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; let x = ms[0].replace(/^readonly\s+/, "");
  if (!(x.startsWith("[") && x.endsWith("]"))) return undefined;
  const it = splitTop(x.slice(1, -1), ",")[k]; return it === undefined || it.startsWith("...") ? undefined : it.replace(/^[A-Za-z_$][\w$]*\??\s*:\s*/, "").trim();
}
/** Whether a type, as written, is an array's: `T[]`, `Array<T>`, a tuple. */
/** W-1a: `Map<…>`, `Set<…>`, `WeakMap<…>`, `WeakSet<…>` or `Date`, alone (with `null`/`undefined`): its name. */
function tyBuiltin(t: string): string | undefined { const ms = tyMembers(t, true); if (ms.length !== 1) return undefined; const m = /^(Map|Set|WeakMap|WeakSet)</.exec(ms[0]); return m ? m[1] : ms[0] === "Date" ? "Date" : undefined; }
function tyList(t: string): boolean { const ms = tyMembers(t, true); return ms.length === 1 && (ms[0].endsWith("[]") || /^(Readonly)?Array</.test(ms[0]) || (ms[0].startsWith("[") && ms[0].endsWith("]"))); }
/** W-1c (2026-11-29): a `let`'s first value is a primitive, as TypeScript types it: a literal (not `null`), a template, an
 *  operator that answers one (not `&&`, `||`, `??`, which answer an operand), a function of the language that answers one,
 *  or a built-in that does (`Number(s)`, `Math.max(…)`, `Date.now()`, `JSON.stringify(…)`). The crate's `scalar_init`. */
export function scalarInit(e: Expr, env: Env): boolean {
  switch (e.k) {
    case "lit": return e.v !== null && e.v !== undefined && typeof e.v !== "object";
    case "tpl": case "un": return true;
    case "bin": return !["&&", "||", "??"].includes(e.op);
    case "call": {
      if (e.make) return false;
      const f = e.f;
      if (f.k === "id") return scalar(f.name, env.lookup(f.name)) || ["Number", "String", "Boolean", "parseInt", "parseFloat", "isNaN", "isFinite"].includes(f.name) && !!builtin(f.name, env.lookup(f.name));
      if (f.k === "member" && f.o.k === "id" && builtin(f.o.name, env.lookup(f.o.name))) return ["Math", "Number", "String"].includes(f.o.name) || SCALAR_STATICS.has(`${f.o.name}.${f.p}`);
      return false;
    }
    default: return false;
  }
}
const SCALAR_STATICS = new Set(["Date.now", "Date.parse", "Date.UTC", "JSON.stringify", "Array.isArray", "Object.is", "Object.hasOwn", "Object.isFrozen", "Object.isSealed", "Object.isExtensible"]);
/** Whether a declared type is a primitive's — `string`, `number`, `boolean`, `bigint`, `null`, `undefined`, `void`, a
 *  literal, or a union of those: a value of it holds nothing. */
export function tyScalar(t: string): boolean {
  const ms = tyMembers(t, false);
  return ms.length > 0 && ms.every(m => ["string", "number", "boolean", "bigint", "null", "undefined", "void", "never", "true", "false"].includes(m) || /^-*[\d.]*\d[\d.]*$/.test(m) || (m.length >= 2 && ((m.startsWith('"') && m.endsWith('"')) || (m.startsWith("'") && m.endsWith("'"))) && !/["']/.test(m.slice(1, -1))));
}
/** Whether a declared result is a function that takes nothing and answers nothing, `() => void`: what undoes a call. */
export function tyDisposer(t: string): boolean { const c = tyClean(t); const r = tyStep(c, "call"); return c.startsWith("()") && r !== undefined && tyClean(r) === "void"; }
/** The names under which a record result holds what ends it (`{ unsubscribe: () => void }`): an observable's
 *  subscription, a disposable, an observer, a timer. */
export const ENDINGS = ["unsubscribe", "dispose", "destroy", "disconnect", "stop", "cancel", "close"];
/** EF-5a: what a declared result says of undoing the call, as the type to quote: `() => void` — written out, behind a
 *  type alias its declaration file declares (`alias`: `export type Unsub = () => void`), or TypeScript's own
 *  `VoidFunction` — or a record with such a function under a name of an ending (`{ unsubscribe: () => void }`). */
export function tyUndoes(t: string, alias: (name: string) => string | undefined): string | undefined {
  const named = (t: string) => {
    let c = tyClean(t);
    for (let i = 0; i < 8 && /^[A-Za-z0-9_$]+$/.test(c); i++) { const x = c === "VoidFunction" ? "() => void" : alias(c); if (x === undefined) break; c = tyClean(x); }
    return c;
  };
  const c = named(t);
  if (tyDisposer(c)) return "() => void";
  const f = tyFields(c)?.find(([k, v]) => ENDINGS.includes(k) && tyDisposer(named(v)));
  return f ? `{ ${f[0]}: () => void }` : undefined;
}
/** What a declared alias stands for, from its text (`type Unsub = () => void`); undefined for an interface (a method
 *  signature is not a field's type) and for one that takes type parameters. */
export function aliasText(text: string): string | undefined {
  const m = /^\s*type\s+([A-Za-z0-9_$]+)\s*=([\s\S]*)$/.exec(text);
  return m ? m[2].trim() : undefined;
}
/** EF-5a: the paths through the rest of a block a disposer was bound in. `left`: a `return` reached without `name`
 *  having been named; `named`: it has been named on every path that reaches the end; `ends`: the end is reachable. A
 *  statement names it when one of its own expressions does (a closure that calls it later keeps it); another name for
 *  it (`let t = stop`) names it when that name is kept the same way; a failure's path is not one the block chose. */
function disposerPaths(ss: Stmt[], name: string, named: boolean): { left: boolean; named: boolean; ends: boolean } {
  const m = (e: Expr) => { const o = new Set<string>(); freeNames(e, new Set(), o); return o.has(name); };
  let left = false;
  for (let i = 0; i < ss.length; i++) {
    const s = ss[i];
    switch (s.k) {
      case "let":
        if (s.e.k === "id" && s.e.name === name) { const r = disposerPaths(ss.slice(i + 1), s.name, false); if (!r.left && (r.named || !r.ends)) named = true; }
        else if (m(s.e)) named = true;
        break;
      case "write": case "optimistic": if (m(s.e) || s.target.path.some(p => typeof p !== "string" && m(p))) named = true; break;
      case "expr": if (m(s.e)) named = true; break;
      case "throw": return { left, named: true, ends: false };
      case "return": if (s.e && m(s.e)) named = true; return { left: left || !named, named, ends: false };
      case "refresh": case "affects": break;
      case "action": { const r = disposerPaths(s.body, name, named); left ||= r.left; if (!r.ends) return { left, named: true, ends: false }; named = r.named; break; }
      case "sif": {
        if (m(s.c)) named = true;
        const a = disposerPaths(s.t, name, named), b = disposerPaths(s.f, name, named);
        left ||= a.left || b.left;
        if (!a.ends && !b.ends) return { left, named: true, ends: false };
        named = a.ends && b.ends ? a.named && b.named : a.ends ? a.named : b.named;
        break;
      }
      case "for": if (m(s.e)) named = true; left ||= disposerPaths(s.body, name, named).left; break;   // the body may not run
      case "try": {
        // a `finally` runs on every path; a failure may come before anything in the body
        let finNames = false; if (s.fin) { const o = new Set<string>(); freeNamesStmts(s.fin, new Set(), o); finNames = o.has(name); }
        const start = named || finNames;
        const a = disposerPaths(s.body, name, start); left ||= a.left;
        let ends = a.ends, n = a.named;
        if (s.handler) { const b = disposerPaths(s.handler, name, start); left ||= b.left; ends = a.ends || b.ends; n = a.ends && b.ends ? a.named && b.named : a.ends ? a.named : b.ends ? b.named : true; }
        if (!ends) return { left, named: true, ends: false };
        named = n || finNames;
        break;
      }
    }
  }
  return { left, named, ends: true };
}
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

/** R-f-4a: whether a boundary's content is wholly taken by a catch-all inside it — untyped `errored`s whose fallback cannot
 *  fail, markup that cannot fail, and plain elements with literal attributes around them: the line of the first such
 *  catch-all (0 where it has none), or null where there is none, or anything else stands in the content. */
function coveringCatchAll(ms: Markup[]): number | null {
  let inner: number | null = null;
  for (const m of ms) {
    if (staticMarkup([m])) continue;
    if (m.k === "errored" && !m.classes && staticMarkup(m.fallback)) { inner ??= m.line ?? 0; continue; }
    if (m.k === "el" && plainTag(m.tag) && m.attrs.every(a => a.e.k === "lit")) { const c = coveringCatchAll(m.children); if (c === null) return null; inner ??= c; continue; }
    return null;
  }
  return inner;
}
/** R-f-4a: markup that cannot fail — text, a literal read, plain elements with literal attributes around more of it. */
function staticMarkup(ms: Markup[]): boolean {
  return ms.every(m => m.k === "text" || m.k === "style" || (m.k === "read" && m.e.k === "lit") || (m.k === "el" && plainTag(m.tag) && m.attrs.every(a => a.e.k === "lit") && staticMarkup(m.children)));
}
function plainTag(t: string): boolean { return /^[a-z][a-z0-9-]*$/.test(t); }

/** RG-7b, MO-14 (2026-11-29): what CONTEXT_NOT_FOUND adds where no host declaration is above the module — a page a
 *  router renders is applied by no `.rx` module, so nothing says what is above it until `host.d.rx` does (newcomer test
 *  2, entry 6: the provision was there, around `<Router />`). The crate's `UNHOSTED`. */
const UNHOSTED = " — if JavaScript renders this component (a router's page), nothing here says what is above it: a host declaration does, `host.d.rx` beside the routes (09 MO-14), derived by `npx rx-declare --host --routes <routes folder> <root .rx>` once the router's own module has a declaration (`npx rx-declare ./src/router.ts --out src/router.d.rx`)";
/** MO-10g (2026-11-29): a declared JS component's function-typed prop is a handler — the library's to call, outside the
 *  static graph (08 CN-3b) — unless its declaration says `pure`, or types it to answer a value (SC-4b: a function called
 *  for what it answers, a formatter, a render's helper). `handler` says it outright. The crate's `js_prop_handles`. */
export function jsPropHandles(p: { callback?: boolean; pure?: boolean; pureWord?: boolean; type?: string }): boolean {
  return !!p.callback || (!!p.pure && !p.pureWord && !tyAnswersValue(p.type));
}
/** MO-10g (2026-11-29): what a write or an action given to a JS component's prop the library calls while it computes is
 *  told: why the prop is one, and the word that says otherwise. The crate's `handler_missing`. */
function handlerMissing(tag: string, prop: string, file: string, drafted: boolean, over?: { name: string; from: string }, own?: { name: string; file: string; head: string }): string {
  // (re-check 10's B, 2026-12-05: over a draft or a package's own declaration, the word is said in the project's `extend`
  // row — a component's props' words, MO-8y — printed whole; it said "a copy of the row", which no one could paste)
  const copy = over ? `, over its declaration in rx-types/${over.from}.d.rx: \`extend component ${over.name}(props: { ${prop}: handler })\` (MO-8y: the row below keeps its types; \`rx-verify\` holds the word where it runs)` : own ? ` — write \`handler\` after \`${own.head}\` in the record of props, in ${own.name}'s row, in ${own.file}` : drafted ? ", in a copy of the row in the project's rx-types/ (a drafted declaration under node_modules/.rx-types is written again; `rx-verify` holds the word where it runs)" : "";
  return `to <${tag} ${prop}>, which ${file} marks \`pure\` or types as a function that answers a value: one the library calls while it computes, where a write or an action is refused (SC-3, SC-4b; Solid's REACTIVE_WRITE_IN_OWNED_SCOPE, ACTION_CALLED_IN_OWNED_SCOPE). If it calls \`${prop}\` only from an event or after one, as the DOM calls a handler, say so in the declaration — \`${prop}: handler (…) => …\`${copy} (MO-10g)`;
}

/** E-10 (2026-12-01, the sixth review's N6-6, a11): a record written at the call whose field is the state read —
 *  `useFloating({ open: open, … })` — where the library reads that field each time it needs it, the getter that reads it
 *  live is JavaScript's to write: the helper, its row and the call. The crate's `getter_hint`. */
function getterHint(a: Expr, read: string, fname: string): string {
  if (a.k !== "rec") return "";
  const f = a.fields.find(f => !("spread" in f) && f.v.k === "id" && f.v.name === read) as { key: string } | undefined; if (!f) return "";
  const k = f.key, cap = k[0].toUpperCase() + k.slice(1);
  return ` — where the library reads the field ${k} each time it needs it (an options record read lazily, as a getter is), the getter is JavaScript's to write: a helper in a \`.js\` module, \`export const with${cap} = (${k}, rest) => ({ get ${k}() { return ${k}() }, ...rest })\`, declared \`export pure fn with${cap}(ref ${k}: T, rest: …): …\`, and \`${fname}(with${cap}(${read}, { … }))\``;
}

/** Re-check 13's b08 (2026-12-02): a built-in handed to JavaScript as a value (`setInterval` to a timer primitive) — the
 *  module of the app's that hands it, pasted as printed. The crate's `builtin_as_value`. */
function builtinAsValue(g: string): string {
  return ` — to give it to JavaScript as a value (a timer function a primitive takes), export it from a module of the app's: \`export const ${g}_ = ${g}\` in ./builtins.js, with its type for TypeScript in ./builtins.d.ts, \`export declare const ${g}_: typeof ${g}\`; then \`import { ${g}_ } from "./builtins.js"\` and give ${g}_`;
}
