// R-1 / 07 §3 ("`await` may appear anywhere in an expression; the compiler lifts each one to its own flight"): the awaits of an
// equation that are not its result, each with the conditions under which the equation reaches it (E-11: an arm not selected is
// not demanded, so its flight is not asked). The oracle and the compiler hoist each into its own async node, asked only while
// its guards hold; the equation reads that node where the `await` was.
import { freeNames, freeNamesStmts } from "./names.ts";
import { first } from "./locals.ts";
import type { Expr, Markup, Stmt } from "./ast.ts";

/** R-io-5b (2026-12-21): the callee of `await Promise.all(…)` over asks written in it (`asksTogether`), one name to all that
 *  reads it: a pure function that waits for the promises it is given and answers their answers. */
export const PROMISE_ALL = "Promise.all";
/** The asks of `Promise.all(…)`: a list literal of calls, or `xs.map(x => ask(x))`, one ask for each item. The crate's
 *  `asks_together`. */
export function asksTogether(list: Expr): { each: Expr[] } | { map: Expr; by: Expr } | undefined {
  if (list.k === "arr") return list.items.length && list.items.every(x => x.k === "call") ? { each: list.items } : undefined;
  if (list.k !== "call" || list.f.k !== "member" || list.f.p !== "map" || list.args.length !== 1) return;
  const by = list.args[0];
  return by.k === "id" || by.k === "fn" && !by.stmts && !by.rest && by.body.k === "call" ? { map: list, by } : undefined;
}

export type Guard = { e: Expr; neg?: boolean; nullish?: boolean };
export type Hoisted = { node: Extract<Expr, { k: "await" }> | Extract<Expr, { k: "call" }>; guards: Guard[] };
export type HoistedCatch = { node: Extract<Expr, { k: "catch" }>; guards: Guard[] };

/** `tail = false`: every await of `root` — a reader of a view, an effect's input or a provision, whose expression is not an
 *  equation's own memo, so even its result-position `await` is a flight of its own (07 §3). */
/** `later`: the calls that answer later (the checker's, 07 §3: a `fn` whose own body awaits, an import whose value is
 *  pending). Each is lifted as an `await` of it would be: its own flight wherever it is not the equation's result. */
export function nonTailAwaits(root: Expr, tail = true, later?: ReadonlySet<Expr>): Hoisted[] {
  const out: Hoisted[] = [];
  const walk = (x: Expr, tail: boolean, g: Guard[]): void => {
    // innermost first: an operand's own flight is made before the one that reads it (`{load(load(id))}`, 2026-12-13: the
    // outer memo was made first and called `load` with the inner call's promise)
    if (x.k === "call" && later?.has(x)) { walk(x.f, false, g); for (const a of x.args) walk(a.k === "spread" ? a.e : a, false, g); if (!tail) out.push({ node: x, guards: g }); return; }
    switch (x.k) {
      case "await": {
        // R-io-5b: the asks given to `Promise.all`, or mapped for a JS function that waits for them, are this flight's, not one
        // each and not a value of their own: what they are asked with may wait
        const ask = x.e, all = ask.k === "call" && ask.f.k === "id" && ask.f.name === PROMISE_ALL;
        const asked = (a: Expr): Expr[] => { const s = asksTogether(a); return !s ? [] : "map" in s ? [s.map] : all ? s.each : []; };
        if (ask.k !== "call" || !ask.args.some(a => asked(a).length)) walk(ask, false, g);
        else {
          walk(ask.f, false, g);
          for (const a of ask.args) {
            const each = asked(a);
            if (!each.length) walk(a.k === "spread" ? a.e : a, false, g);
            for (const y of each) if (y.k === "call") for (const c of [y.f, ...y.args]) walk(c.k === "spread" ? c.e : c, false, g);
          }
        }
        if (x.init) walk(x.init, false, g); if (!tail) out.push({ node: x, guards: g }); return;
      }
      case "if": walk(x.c, false, g); walk(x.t, tail, [...g, { e: x.c }]); walk(x.f, tail, [...g, { e: x.c, neg: true }]); return;
      case "bin":
        walk(x.l, false, g);
        if (x.op === "&&") walk(x.r, false, [...g, { e: x.l }]);
        else if (x.op === "||") walk(x.r, false, [...g, { e: x.l, neg: true }]);
        else if (x.op === "??") walk(x.r, false, [...g, { e: x.l, nullish: true }]);
        else walk(x.r, false, g);
        return;
      case "catch": walk(x.e, tail, g); walk(x.alt, false, g); return;
      case "fn": case "draft": return;                                  // a closure's body runs later; a draft's statements are its own
      default:
        for (const v of Object.values(x as object)) {
          if (Array.isArray(v)) v.forEach(y => { if (y && typeof y === "object") { if ("k" in y) walk(y as Expr, false, g); else if ("v" in y) walk((y as { v: Expr }).v, false, g); else if ("spread" in y) walk((y as { spread: Expr }).spread, false, g); } });
          else if (v && typeof v === "object" && "k" in (v as object)) walk(v as Expr, false, g);
        }
    }
  };
  walk(root, tail, []);
  return out;
}

/** 07 §3: the expressions a region's own view reads — readers, attributes (not handlers), `if` conditions, `for` collections,
 *  `loading on(…)` and fallbacks, `portal to(…)` — but not its sub-regions', which are hoisted where they are set up. Their
 *  awaits are hoisted with `nonTailAwaits(e, false)`. An `errored` fallback binds its error, so it stays out. */
export function viewReaders(ms: Markup[]): Expr[] {
  return ms.flatMap((m): Expr[] => {
    switch (m.k) {
      case "read": return [m.e];
      case "el": return [...m.attrs.filter(a => !(/^on[A-Z:]/.test(a.name) || a.name === "ref")).map(a => a.e), ...viewReaders(m.children)];
      case "mif": return [m.c];
      case "mfor": return [m.xs];
      case "mview": return [];
      case "loading": return [...(m.on ? [m.on] : []), ...viewReaders(m.fallback)];
      case "portal": return m.to ? [m.to] : [];
      default: return [];
    }
  });
}

/** R-f-4 inside an equation: each `x catch alt` that is not the equation's result and holds no `await` — the compiler gives it
 *  one boundary of its own, made once beside the equation, not a new boundary on every run of the equation's memo. Its guards
 *  are the conditions under which the equation reaches it. Closures and drafts keep theirs. */
export function innerCatches(root: Expr, later?: ReadonlySet<Expr>): HoistedCatch[] {
  const out: HoistedCatch[] = [];
  const hasAwait = (x: unknown): boolean => { if (!x || typeof x !== "object") return false; if (Array.isArray(x)) return x.some(hasAwait); const o = x as Record<string, unknown>; if (o.k === "fn") return false; if (o.k === "await" || o.k === "pre" || later?.has(o as Expr)) return true; return Object.values(o).some(hasAwait); };
  const walk = (x: Expr, root: boolean, g: Guard[]): void => {
    switch (x.k) {
      case "catch": if (root) { walk(x.e, false, g); walk(x.alt, false, g); } else if (!hasAwait(x)) out.push({ node: x, guards: g }); return;
      case "if": walk(x.c, false, g); walk(x.t, false, [...g, { e: x.c }]); walk(x.f, false, [...g, { e: x.c, neg: true }]); return;
      case "bin":
        walk(x.l, false, g);
        if (x.op === "&&") walk(x.r, false, [...g, { e: x.l }]);
        else if (x.op === "||") walk(x.r, false, [...g, { e: x.l, neg: true }]);
        else if (x.op === "??") walk(x.r, false, [...g, { e: x.l, nullish: true }]);
        else walk(x.r, false, g);
        return;
      case "fn": case "draft": case "await": case "pre": return;
      default:
        for (const v of Object.values(x as object)) {
          if (Array.isArray(v)) v.forEach(y => { if (y && typeof y === "object") { if ("k" in y) walk(y as Expr, false, g); else if ("v" in y) walk((y as { v: Expr }).v, false, g); else if ("spread" in y) walk((y as { spread: Expr }).spread, false, g); } });
          else if (v && typeof v === "object" && "k" in (v as object)) walk(v as Expr, false, g);
        }
    }
  };
  walk(root, true, []);
  return out;
}

/** AC-1o: the answers a body that awaits holds. By binding, not by name: each `let b = e`, and each `b = e` given it later
 *  (07 §5a), where every use of `b` is a statement's own `await b` (with or without `catch`, or returned) in the same body.
 *  The set holds each such `e`, to own, and each awaited `b`, to consume. Any other use (passed on, stored, compared, read
 *  in a closure) leaves the binding plain JavaScript. A nested `action { … }` is a body of its own. The crate's
 *  `held_answers`. */
export function heldAnswers(body: Stmt[]): Set<Expr> {
  type Held = { inits: Expr[]; reads: Expr[]; escapes: boolean };
  const all: Held[] = [], none = new Set<string>();
  const block = (ss: Stmt[], outer: Map<string, Held>, shadow?: string): void => {
    const env = new Map(outer); if (shadow !== undefined) env.delete(shadow);
    for (const s of ss) {
      const uses = new Set<string>();
      const top = s.k === "let" ? first(s.e) : s.k === "expr" || s.k === "return" ? s.e : undefined;
      const a = top?.k === "catch" ? top.e : top;
      if (s.k === "sif") { freeNames(s.c, none, uses); block(s.t, env); block(s.f, env); }
      else if (s.k === "for") { freeNames(s.e, none, uses); block(s.body, env, s.name); }
      else if (s.k === "try") { block(s.body, env); if (s.handler) block(s.handler, env, s.catchName); if (s.fin) block(s.fin, env); }
      else if (a?.k === "await" && a.e.k === "id") {
        env.get(a.e.name)?.reads.push(a.e);
        if (a.init) freeNames(a.init, none, uses);
        if (top!.k === "catch") freeNames(top!.alt, new Set(top!.name ? [top!.name] : []), uses);
      }
      else if (top) freeNames(top, none, uses);
      else freeNamesStmts([s], none, uses);
      for (const n of uses) { const b = env.get(n); if (b) b.escapes = true; }
      if (s.k === "let") { const b: Held = { inits: a!.k === "await" ? [] : [s.e], reads: [], escapes: false }; all.push(b); env.set(s.name, b); }
      else if (s.k === "expr" && s.to !== undefined && a!.k !== "await") env.get(s.to)?.inits.push(s.e);
    }
  };
  block(body, new Map());
  return new Set(all.flatMap(b => b.escapes || !b.reads.length || !b.inits.length ? [] : [...b.inits, ...b.reads]));
}
