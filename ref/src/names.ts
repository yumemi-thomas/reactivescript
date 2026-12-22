// The free names of expressions, statements and declarations. The crate's `visit.rs` `free_names`.
import type { Decl, Expr, Stmt } from "./ast.ts";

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
/** O-3: the names a fn's own declarations and result mention from outside it (its parameters and declarations bound). */
export function freeNamesDecls(decls: Decl[], tail: Expr, bound0: Set<string>, out: Set<string>): void {
  const bound = new Set(bound0);
  for (const d of decls) if (d.k === "source" || d.k === "eq" || d.k === "fn" || d.k === "action") bound.add(d.name);
  for (const d of decls) {
    if (d.k === "source") freeNames(d.init, bound, out);
    else if (d.k === "eq" || d.k === "provide") freeNames(d.e, bound, out);
    else if (d.k === "action") freeNamesStmts(d.body, new Set([...bound, ...d.params]), out);
    else if (d.k === "effect") { d.inputs.forEach(e => freeNames(e, bound, out)); freeNamesStmts(d.body, bound, out); }
    else if (d.k === "fn") freeNamesDecls(d.decls, d.tail, new Set([...bound, ...d.params.map(p => p.name)]), out);
  }
  freeNames(tail, bound, out);
}
export function freeNamesStmts(ss: Stmt[], bound0: Set<string>, out: Set<string>): void {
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
/** The expressions directly in `e`: no computed key, and not what is in a block of it. The crate's `Expr::exprs`. */
export function exprsIn(e: Expr): Expr[] {
  switch (e.k) {
    case "rec": return e.fields.map(f => "spread" in f ? f.spread : f.v);
    case "tpl": return e.parts.filter(p => typeof p !== "string");
    case "draft": return [e.seed];
    case "arr": return e.items;
    case "call": return [e.f, ...e.args];
    default: return Object.values(e).filter(v => v && typeof v === "object" && "k" in v) as Expr[];
  }
}
