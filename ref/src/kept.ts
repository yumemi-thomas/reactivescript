// SC-2d (2026-12-16): which values an imperative run holds past the moment it took them. A store's value is read through a
// proxy that follows the store, so a local or a parameter read after an `await`, or by a closure that runs later, would
// show what another click has written since; SC-2 makes it the value as it was. The emitters and the interpreters copy
// those values, and only those, where they are taken (compile/keep.ts): a read before the `await` costs nothing.
// A callback `map` or `forEach` runs is read as the code around it: what it names is kept if its own `await`, a closure
// or an inline action in it reads it. Mirrored by compiler/src/kept.rs.
import type { Expr, Stmt } from "./ast.ts";
import { freeNames } from "./names.ts";
import { stmtAwait, WALKS } from "./infer.ts";
import { first } from "./locals.ts";

/** `params`: the run's parameters to keep as it starts; `sites`: each `let` whose value is kept, each `for` whose list is;
 *  `fns`: the parameters an expression-bodied closure keeps as it is called (a statement-bodied one is a run of its own). */
export type Kept = { params: Set<string>; sites: Set<Stmt>; fns: Map<Expr, Set<string>>; late: Late[]; handed: Handed[]; deep?: boolean };   // deep (CP-9b): the walk stopped at `WALKS` blocks, and the body is refused
/** SC-2e (2026-12-17): a closure the run hands to a call that may run it later, with the names the run binds where it makes
 *  it: `true` for a value the run took (a parameter, a `let` of data, a loop's element), `false` for a function or a
 *  constant. */
export type Handed = { f: Expr; taken: Map<string, boolean> };
/** SC-2e: an expression run after an `await` of its run, and the names the run binds around it. */
export type Late = { e: Expr; bound: Set<string> };
/** A closure given to one of these runs before the call answers. */
const RUNS = new Set(["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some", "sort", "toSorted"]);
/** The prelude's functions that do (`filter(xs, f)`), where no declaration takes the name. */
const PRELUDE_RUNS = new Set(["every", "filter", "indexOf", "map"]);
/** An expression that makes a primitive or a closure: there is nothing to copy. */
export function flat(e: Expr): boolean {
  switch (e.k) {
    case "lit": case "tpl": case "fn": case "pending": return true;
    case "un": return true;
    case "bin": return e.op !== "??" && e.op !== "||" && e.op !== "&&" || flat(e.l) && flat(e.r);
    case "if": return flat(e.t) && flat(e.f);
    default: return false;
  }
}

type Fn = Extract<Expr, { k: "fn" }>;
type Bound = { name: string; site: Stmt | null; fn?: Fn };     // fn: a parameter of a closure in the run
type State = { scope: Map<string, Bound>; old: Set<Bound>; waited?: boolean; dead?: boolean };   // old: what was bound before the last `await`; dead: no path goes on from here (each returned or threw)

/** `declared`: whether a name is declared around the run (one of the prelude's may be). `waited`: whether the run's caller
 *  had waited (SC-2e). */
export function kept(stmts: Stmt[], params: string[], declared: (name: string) => boolean = () => false, waited = false): Kept {
  const out: Kept = { params: new Set(), sites: new Set(), fns: new Map(), late: [], handed: [] };
  const late = (e: Expr, st: State) => { if (st.waited && !out.late.some(l => l.e === e && l.bound.size === st.scope.size && [...st.scope.keys()].every(n => l.bound.has(n)))) out.late.push({ e, bound: new Set(st.scope.keys()) }); };   // told once, however often a loop is walked
  const called = new Set<Fn>();
  // 07 §5a: each assignment of a local, with the `let` it assigns: what one holds past the moment, the other gave it
  const given: [Stmt, Stmt][] = [];
  const keep = (b: Bound) => {
    if (b.site) out.sites.add(b.site);
    else if (!b.fn) out.params.add(b.name);
    else if (!b.fn.stmts) out.fns.set(b.fn, (out.fns.get(b.fn) ?? new Set()).add(b.name));
  };
  const children = (e: Expr): Expr[] => Object.values(e as object).flatMap(v => (Array.isArray(v) ? v : [v]).flatMap((x): Expr[] => !x || typeof x !== "object" ? [] : "k" in x ? [x as Expr] : "v" in x ? [(x as { v: Expr }).v, ...((x as { computed?: Expr }).computed ? [(x as { computed: Expr }).computed] : [])] : "spread" in x ? [(x as { spread: Expr }).spread] : []));
  /** A closure's body: run where it stands, or (`later`) once everything bound here may have moved on. */
  const enter = (f: Fn, st: State, later: boolean): void => {
    const c = fork(st); if (later) for (const b of c.scope.values()) c.old.add(b);
    for (const p of f.params) bind(c, p, null, f);
    if (f.stmts) run(f.stmts, c); else { late(f.body, c); read(f.body, c); }
  };
  const read = (e: Expr, st: State): void => {
    if (e.k === "id") { const b = st.scope.get(e.name); if (b && st.old.has(b)) keep(b); return; }
    if (e.k === "fn") { enter(e, st, true); return; }
    if (e.k === "serverfn" || e.k === "draft") { const ns = new Set<string>(); freeNames(e, new Set(), ns); for (const n of ns) { const b = st.scope.get(n); if (b) keep(b); } return; }
    const runs = e.k === "call" && (e.f.k === "member" ? RUNS.has(e.f.p) : e.f.k === "id" && PRELUDE_RUNS.has(e.f.name) && !st.scope.has(e.f.name) && !declared(e.f.name));
    if (e.k === "call" && runs) { read(e.f, st); for (const a of e.args) if (a.k === "fn") enter(a, st, false); else read(a, st); return; }
    if (e.k === "call") for (const a of e.args) if (a.k === "fn") {
      const taken = new Map([...st.scope].map(([n, b]) => [n, b.site?.k === "let" ? !flat(b.site.e) : true]));
      if (!out.handed.some(h => h.f === a && h.taken.size === taken.size && [...taken].every(([n, v]) => h.taken.get(n) === v))) out.handed.push({ f: a, taken });
    }
    if (e.k === "call" && e.f.k === "fn") { enter(e.f, st, false); e.args.forEach(a => read(a, st)); return; }   // called where it stands
    if (e.k === "call" && e.f.k === "id" && st.waited) {           // SC-2e: a closure of the run's, called after it waited
      const f = st.scope.get(e.f.name)?.site;
      if (f?.k === "let" && f.e.k === "fn" && !called.has(f.e)) { called.add(f.e); enter(f.e, st, false); }
    }
    for (const x of children(e)) read(x, st);
  };
  const fork = (st: State): State => ({ scope: new Map(st.scope), old: new Set(st.old), waited: st.waited, dead: st.dead });
  const join = (st: State, ...from: State[]) => { for (const f of from) { for (const b of f.old) st.old.add(b); st.waited ||= f.waited; } };
  /** The state after the paths that go on (`dead` when none does). */
  const after = (st: State, ...paths: State[]) => { const on = paths.filter(p => !p.dead); if (!on.length) st.dead = true; join(st, ...on); };
  const bind = (st: State, name: string, site: Stmt | null, fn?: Fn) => { const b: Bound = { name, site, ...(fn && { fn }) }; st.scope.set(name, b); return b; };
  let walks = 0;   // a loop in a loop is walked twice on each of the outer one's turns
  const run = (ss: Stmt[], st: State): void => {
    if (++walks > WALKS) { out.deep = true; return; }
    for (const s of ss) { if (st.dead) break; switch (s.k) {   // 2026-12-17: what follows a `return` or a `throw` is not reached from it
      case "let": case "expr":
        late(first(s.e), st); read(first(s.e), st);
        if (s.to !== undefined) { const l = st.scope.get(s.to)?.site; if (l) given.push([s, l]); }
        if (stmtAwait(s)) { st.waited = true; for (const b of st.scope.values()) st.old.add(b); }
        if (s.k === "let") bind(st, s.name, s);
        break;
      // W-6: a function written to a source is applied at the write
      case "write": case "optimistic": s.target.path.forEach(p => { if (typeof p !== "string") { late(p, st); read(p, st); } }); if (s.e.k === "fn") enter(s.e, st, false); else { late(s.e, st); read(s.e, st); } break;
      case "throw": late(s.e, st); read(s.e, st); st.dead = true; break;
      case "return": if (s.e) { late(s.e, st); read(s.e, st); } st.dead = true; break;
      // only a branch that goes on reaches what follows: `if (c) { await ask(); return }` leaves it unwaited
      case "sif": { late(s.c, st); read(s.c, st); const t = fork(st), f = fork(st); run(s.t, t); run(s.f, f); after(st, t, f); break; }
      // each turn's variable is an element of the list as it was when the loop started: old once a turn has waited
      case "for": {
        late(s.e, st); read(s.e, st); const b = fork(st); const v = bind(b, s.name, s);
        run(s.body, b);
        // a body that always leaves the run has no second turn, and the loop goes on only when it had none
        if (!b.dead && [...b.old].some(x => !st.old.has(x))) { b.old.add(v); run(s.body, b); }
        if (!b.dead) join(st, b);
        break;
      }
      // the handler and `finally` start wherever the body stopped, a branch that returned included; what follows is reached
      // from the body or the handler when it goes on, then through `finally`
      case "try": {
        const b = fork(st); run(s.body, b);
        const any = fork(st); join(any, b); const on = [b];
        if (s.handler) { const h = fork(any); h.dead = false; if (s.catchName) h.scope.delete(s.catchName); run(s.handler, h); join(any, h); on.push(h); }
        const next = fork(st); after(next, ...on);
        if (s.fin) { run(s.fin, any); if (!next.dead) run(s.fin, next); next.dead ||= any.dead; }
        st.waited = next.waited; st.old = next.old; st.dead = next.dead;
        break;
      }
      // an inline action starts now and runs past this run's next statement: its own `await`s age what it names
      case "action": run(s.body, fork(st)); break;
      case "refresh": case "affects": break;
    } }
  };
  const st: State = { scope: new Map(), old: new Set(), waited };
  for (const p of params) bind(st, p, null);
  run(stmts, st);
  for (const [s, l] of given.filter(([, l]) => out.sites.has(l))) out.sites.add(s);
  return out;
}
