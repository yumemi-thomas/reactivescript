// E-4 (2026-12-15, runtime-first): which setup calls may be made in place. Shared by the reference emitter (compile/emit.ts)
// and the oracle (oracle/lower.ts); the crate's copy is compiler/src/emit.rs (`note_settled`, `proven_settled`,
// `settled_under`, `settled_name`), kept in parity by the scenarios S-seed-peek-setup-* and ref/crate.ts --lower.
//
// A setup call (`box = makeBox(peek(a()))`) is made by `__rt.instance` — its arguments evaluated once, as written, by a
// memo that waits for what they read (compile/setup-first.ts) — unless every value argument is *proven settled*. That is
// a closure property, not a list of shapes: an expression is settled when it holds no `await` and no context read (`use`)
// anywhere, closures' bodies included, and every name it mentions freely is settled. A block's settled names are a least
// fixpoint: an equation, a source's seed, a local `fn` (its tail and own declarations, its parameters and locals shadowing)
// all of whose mentions are settled, a JS import declared `pure` (a declared fact: a pure function answers from its
// arguments alone, so it cannot call back into what it was handed before) and an action (its reads are snapshots, which
// answer a pending value rather than wait for it). A prop, a parameter, an `.rx` import, a component, a context, an instance and any other JS name are never settled. Being wrong in that direction costs
// a memo, never a call. The analysis it replaces (2026-12-14/15) listed the shapes through which a pending read may be
// reached — aliases, record fields, choices, local callers — and missed the rest (`factory()()`, `factory().get()`,
// `o.get.call(null)`), which made the call in the component's body, where the pending read held it for good (f22).
import { BUILTINS } from "./prelude.ts";
import type { Expr, Decl } from "./ast.ts";
import { freeNames } from "./names.ts";

/** A block's frame as the analysis sees it: its bound names, its settled names, the names it declares, and the enclosing frame. */
export type PendFrame = { vars: Map<string, unknown>; settled: Set<string>; declared: Set<string>; parent: PendFrame | null };

const declName = (d: Decl): string | undefined => "name" in d && typeof (d as { name?: unknown }).name === "string" ? (d as { name: string }).name : undefined;

/** The block's settled names, to a least fixpoint (emit.rs `note_settled`). */
export function noteSettled(decls: Decl[], env: PendFrame): void {
  for (const d of decls) {
    const n = declName(d); if (n !== undefined) env.declared.add(n);
    if (d.k === "action") env.settled.add(d.name);   // calling it reads by snapshots (σ, H-10), which answer a pending value rather than wait for it
    if (d.k === "import" && !d.typeOnly) for (const { name, alias } of d.names) {
      env.declared.add(alias);
      if (!d.resolved && (d.pure || d.declaredPure?.includes(name))) env.settled.add(alias);
    }
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const d of decls) {
      let ok: boolean;
      if (d.k === "eq") ok = env.settled.has(d.name) || provenSettled(d.e, env);
      else if (d.k === "source") ok = env.settled.has(d.name) || provenSettled(d.init, env);
      else if (d.k === "fn") {
        if (env.settled.has(d.name)) continue;
        const bound = new Set([...d.params.map(p => p.name), ...d.decls.flatMap(x => { const n = declName(x); return n === undefined ? [] : [n]; })]);
        ok = [d.tail, ...d.decls.flatMap(x => x.k === "eq" ? [x.e] : x.k === "source" ? [x.init] : [])].every(x => settledUnder(x, env, bound))
          && d.decls.every(x => x.k === "eq" || x.k === "source");
      } else continue;
      if (ok && !env.settled.has(d.name)) { env.settled.add(d.name); grew = true; }
    }
  }
}
/** Whether evaluating `e` where it stands, and calling anything reachable from what it answers, reads nothing that may still
 *  be pending (emit.rs `proven_settled`). */
export const provenSettled = (e: Expr, env: PendFrame): boolean => settledUnder(e, env, new Set());
function waits(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  if (Array.isArray(e)) return e.some(waits);
  const x = e as { k?: string };
  if (x.k === "await" || x.k === "use") return true;
  return Object.values(x).some(waits);
}
function settledUnder(e: Expr, env: PendFrame, bound: Set<string>): boolean {
  if (waits(e)) return false;
  const names = new Set<string>(); freeNames(e, bound, names);
  return [...names].every(n => settledName(env, n.replace(/^pre:/, "")));
}
/** A name, as bound where it is read, proven settled; an unbound name is a builtin of the prelude or a JS global (not known). */
function settledName(env: PendFrame, n: string): boolean {
  for (let f: PendFrame | null = env; f; f = f.parent) {
    if (f.settled.has(n)) return true;
    if (f.declared.has(n) || f.vars.has(n)) return false;
  }
  return BUILTINS.has(n);
}
