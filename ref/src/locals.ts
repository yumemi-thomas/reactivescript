// 07 §5a, §5b (2026-12-21): the locals of a body, settled as it is read, so that every check after the parser sees forms
// it already knows. The crate's `locals.rs` is the same code.
//
// - `x = e` of a `let x` of the same body is a statement that evaluates `e` (`Stmt.to` names the local, for the emitters
//   and the interpreter). What the local may hold is then every value it is given, so its `let` says so:
//   `LATER ? e0 : e1`, whose first arm is the value it starts with and whose other arms are the later ones, with the
//   locals those read bound around them (`((r) => r.id)(…)`). Nothing visits the later arms where they stand; what
//   follows a value does.
// - A block that only computes a value (`const`, `if … return`, `return`) is that value: an application and conditionals.
import { nothing, type Expr, type Stmt } from "./ast.ts";
import { exprsIn, freeNames } from "./names.ts";

/** The condition of a `let`'s value whose later arms are what the local is given afterwards. */
const LATER = "·later";
/** How many assignments one body may make: each arm repeats the locals it reads. */
const MAX_ASSIGNMENTS = 24;
type Let = Extract<Stmt, { k: "let" }>;

/** The value a `let` starts with. */
export const first = (e: Expr): Expr => e.k === "if" && e.c.k === "lit" && e.c.v === LATER ? e.t : e;
const none = (): Expr => ({ k: "lit", v: undefined });
const apply = (name: string, type: string | undefined, e: Expr, body: Expr): Expr =>
  ({ k: "call", f: { k: "fn", params: [name], body, ...(type !== undefined && { ptypes: [type] }) }, args: [e] });

/** Whether `e` waits (an `await` in a closure is the closure's). */
const waits = (e: Expr): boolean => e.k === "await" || e.k !== "fn" && e.k !== "serverfn" && exprsIn(e).some(waits);
/** The one written `let x = await …`, of a local that changes: the statement after `ss[i]` holds what it waits for. */
export const waited = (ss: Stmt[], i: number): Extract<Stmt, { k: "expr" }> | undefined => {
  const s = ss[i], n = ss[i + 1];
  return s.k === "let" && first(s.e) !== s.e && nothing(first(s.e)) && n?.k === "expr" && n.to === s.name && n.line === s.line && waits(n.e) ? n : undefined;
};
/** A function is written here: what a local may hold is then a closure, which the checks place where it is written. */
function writtenFn(e: Expr): boolean {
  switch (e.k) {
    case "fn": case "serverfn": return true;
    // what a call answers is followed by the checks; its arguments are not what the local holds
    case "call": return e.f.k === "fn" && (e.args.some(writtenFn) || writtenFn(e.f.body));
    case "if": return writtenFn(e.t) || writtenFn(e.f);
    case "bin": return ["??", "||", "&&"].includes(e.op) && (writtenFn(e.l) || writtenFn(e.r));
    case "arr": case "rec": case "spread": case "catch": return exprsIn(e).some(writtenFn);
  }
  return false;
}

/** What is wrong, and where. */
export type Bad = { bad: "const" | "fn"; name: string; at: number } | { bad: "many"; at: number };
/** A name of the body: a `let`, a `for`'s, or a `catch`'s. */
type Bound = Let | Extract<Stmt, { k: "for" }> | undefined;
type Frame = [string, Bound];

/** Settles a body's assignments. Answers the names it assigns that no `let` of it declares, and where. */
export function settle(ss: Stmt[], consts: Set<Stmt>, at: Map<Stmt, number>): { steps: [string, number][] } | Bad {
  if (!at.size) return { steps: [] };
  const frames: Frame[] = [], given: { to: Let; frames: Frame[]; e: Expr }[] = [], steps: [string, number][] = [];
  let bad: Bad | undefined;
  const block = (ss: Stmt[]) => {
    const mark = frames.length;
    for (const s of ss) switch (s.k) {
      case "let": frames.push([s.name, s]); break;
      case "expr": {
        if (s.to === undefined) break;
        const i = at.get(s)!, to = frames.findLast(f => f[0] === s.to);
        if (!to) { steps.push([s.to, i]); break; }
        const l = to[1];
        if (l?.k !== "let") { bad ??= { bad: "const", name: s.to, at: i }; break; }
        if (consts.has(l)) bad ??= { bad: "const", name: s.to, at: i };
        else if (writtenFn(s.e) || writtenFn(l.e)) bad ??= { bad: "fn", name: s.to, at: i };
        else if (given.length >= MAX_ASSIGNMENTS) bad ??= { bad: "many", at: i };
        given.push({ to: l, frames: [...frames], e: s.e });
        break;
      }
      case "sif": block(s.t); block(s.f); break;
      case "for": frames.push([s.name, s]); block(s.body); frames.pop(); break;
      case "try": {
        block(s.body);
        if (s.handler) { const n = frames.length; if (s.catchName !== undefined) frames.push([s.catchName, undefined]); block(s.handler); frames.length = n; }
        if (s.fin) block(s.fin);
      }
    }
    frames.length = mark;
  };
  block(ss);
  if (bad) return bad;
  // what each local is given after it starts, read where its `let` stands
  const memo = new Map<Let, Expr[]>();
  const arms = (l: Let): Expr[] => {
    const known = memo.get(l); if (known) return known;
    const out: Expr[] = [];
    for (const g of given) {
      if (g.to !== l) continue;
      const d = g.frames.findIndex(f => f[1] === l);
      // the answer of a server, or of anything waited for, is new data
      let body = clean(g.e);
      for (let j = g.frames.length - 1; j >= d; j--) {
        // a name bound twice: the inner one is what the assignment reads
        const [name, b] = g.frames[j], free = new Set<string>(); freeNames(body, new Set(), free);
        if (!free.has(name)) continue;
        const v: Expr = !b ? none() : b.k === "for" ? { k: "index", o: clean(b.e), i: { k: "lit", v: 0 } } : j === d ? clean(b.e) : joined(clean(b.e), arms(b).map(clean));
        body = apply(name, undefined, v, body);
      }
      out.push(body);
    }
    memo.set(l, out);
    return out;
  };
  const values = new Map([...new Set(given.map(g => g.to))].map(l => [l, joined(l.e, arms(l))]));
  const put = (ss: Stmt[]) => {
    for (let i = ss.length - 1; i >= 0; i--) {
      const s = ss[i];
      if (s.k === "let") {
        const v = values.get(s); if (!v) continue;
        // `let r = await f()` of a local that changes: bound, then assigned what it waits for
        if (waits(s.e) && v.k === "if") { v.t = none(); ss.splice(i + 1, 0, { k: "expr", e: s.e, to: s.name, ...(s.line !== undefined && { line: s.line }) }); }
        s.e = v;
      }
      else if (s.k === "sif") { put(s.t); put(s.f); }
      else if (s.k === "for") put(s.body);
      else if (s.k === "try") { put(s.body); if (s.handler) put(s.handler); if (s.fin) put(s.fin); }
    }
  };
  put(ss);
  return { steps };
}
const clean = (e: Expr): Expr => waits(e) ? none() : structuredClone(e);   // each use is its own: the checks know an expression by its node
const later = (t: Expr, f: Expr): Expr => ({ k: "if", c: { k: "lit", v: LATER }, t, f });
const joined = (e: Expr, arms: Expr[]): Expr => arms.length ? later(e, arms.reduce((f, t) => later(t, f))) : e;

/** Every way through `ss` ends in an answer. */
function answers(ss: Stmt[]): boolean {
  const s = ss.at(-1);
  return s?.k === "return" ? !!s.e : s?.k === "sif" && answers(s.t) && answers(s.f);
}
/** The value `ss` computes and answers, if it does only that. `tail`: a last expression is the answer, as in a fn's body. */
export function valueOf(ss: Stmt[], tail: boolean): Expr | undefined {
  if (!ss.length) return;
  const [s, ...rest] = ss;
  const step = (name: string, type: string | undefined, e: Expr) => { const body = valueOf(rest, tail); return body && apply(name, type, e, body); };
  if (s.k === "let") return waits(s.e) || first(s.e) !== s.e ? undefined : step(s.name, s.type, s.e);
  if (s.k === "expr") return waits(s.e) ? undefined : s.to !== undefined ? step(s.to, undefined, s.e) : tail && !rest.length ? s.e : undefined;
  if (s.k === "return") return s.e && !rest.length && !waits(s.e) ? s.e : undefined;
  if (s.k !== "sif" || waits(s.c)) return;
  const t = answers(s.t), f = answers(s.f);
  if (!t && !f || t && f && rest.length) return;
  const a = t ? valueOf(s.t, false) : valueOf([...s.t, ...rest], tail), b = a && (f ? valueOf(s.f, false) : valueOf([...s.f, ...rest], tail));
  return a && b && { k: "if", c: s.c, t: a, f: b };
}
/** How deep `valueOf` nests what it answers. */
export const steps = (ss: Stmt[]): number => ss.reduce((n, s) =>
  n + 1 + Math.max(0, ...(s.k === "sif" ? [s.t, s.f] : s.k === "for" || s.k === "action" ? [s.body] : s.k === "try" ? [s.body, s.handler ?? [], s.fin ?? []] : []).map(steps)), 0);
/** The names a block binds with `let`, outside the closures in it. */
export const letNames = (ss: Stmt[], out: Set<string>): void => ss.forEach(s => { if (s.k === "let") out.add(s.name); else if (s.k === "sif") { letNames(s.t, out); letNames(s.f, out); } else if (s.k === "for") letNames(s.body, out); else if (s.k === "try") { letNames(s.body, out); letNames(s.handler ?? [], out); letNames(s.fin ?? [], out); } });
