// AC-1p (2026-12-22, upstream #128): a value an action sets while it works and puts back before it ends. An action's writes
// show when it ends (AC-1), so nothing that reads the value plainly ever shows it. The crate's compiler/src/check/transient.rs.
import type { Expr, Stmt } from "./ast.ts";
import { exprsIn } from "./names.ts";

export const waits = (e: Expr): boolean => e.k !== "fn" && e.k !== "serverfn" && (e.k === "await" || exprsIn(e).some(waits));
/** Whether evaluating `e` may leave the body by a failure: an `await` without a `catch` of every class, a `throw`. */
const leaves = (e: Expr): boolean => {
  if (e.k === "fn" || e.k === "serverfn") return false;
  if (e.k === "catch" && !e.classes) return leaves(e.alt) || exprsIn(e.e).some(leaves);
  return e.k === "await" || e.k === "throw" || exprsIn(e).some(leaves);
};
const BACK = 1, AWAY = 2;   // what a path has last written: the value the source starts with (or nothing), another

const asked = (e: Expr): Expr[] => e.k === "fn" || e.k === "serverfn" ? [] : [...e.k === "await" ? [e.e] : [], ...exprsIn(e).flatMap(asked)];
/** How a body leaves the source `name`, which starts with `seed` and is only written literals. `seen`: the writes met.
 *  `plain`: whether waiting for this shows nothing of what the action holds. */
export function putBack(body: Stmt[], name: string, seed: unknown, seen: Set<Stmt>, plain: (e: Expr) => boolean): { held: boolean; back: boolean } {
  let held = false, shown = false;
  type Ends = { on: number; done: number; failed: number };
  const block = (ss: Stmt[], on: number): Ends => {
    let done = 0, failed = 0;
    const look = (e: Expr) => { if (on & AWAY && waits(e)) { held = true; if (!asked(e).every(plain)) shown = true; } if (leaves(e)) failed |= on; };
    const inner = (x: Ends) => { done |= x.done; failed |= x.failed; return x.on; };
    for (const s of ss) switch (s.k) {
      case "write": if (s.target.name === name && !s.target.ctx) { seen.add(s); if (on) on = s.e.k === "lit" && s.e.v === seed ? BACK : AWAY; } break;
      case "let": case "expr": look(s.e); break;
      case "return": if (s.e) look(s.e); done |= on; on = 0; break;
      case "throw": failed |= on; on = 0; break;
      case "sif": look(s.c); { const t = inner(block(s.t, on)), f = inner(block(s.f, on)); on = t | f; } break;
      case "for": look(s.e); for (let turn = 0; turn < 2; turn++) on |= inner(block(s.body, on)); break;
      case "try": {
        const b = block(s.body, on), h = s.handler ? block(s.handler, b.failed) : { on: 0, done: 0, failed: b.failed };
        const ends: Ends = { on: b.on | h.on, done: b.done | h.done, failed: h.failed | (s.catchClasses ? b.failed : 0) };
        if (!s.fin) { on = inner(ends); break; }
        on = inner(block(s.fin, ends.on)); const d = block(s.fin, ends.done), f = block(s.fin, ends.failed);
        done |= d.on | d.done | f.done; failed |= f.on | f.failed | d.failed; break;
      }
    }
    return { on, done, failed };
  };
  const { on, done, failed } = block(body, BACK);
  return { held, back: !shown && !((on | done | failed) & AWAY) };
}
