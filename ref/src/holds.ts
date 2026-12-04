// W-1a (round H, re-check 18's F1): which `let` locals hold what they name across a change of the state.
import type { Stmt } from "./ast.ts";

/** Whether a `let` local is read after its body may have changed the state — a later statement reads it after a write,
 *  an `await` or a call of a name (an action) — or one statement that is not a plain write both changes the state and
 *  reads it. Such a local is held (`__rt.hold`; the interpreter's `keptElsewhere`), as one that names a whole source is,
 *  so that the write leaves what it holds as it was (the value it was bound to: 02 H-10). One read before any change
 *  (`let t = xs.find(…); xs := xs.map(…)`) holds nothing: the row stays the list's own, its region kept. The crate's
 *  `hints::read_after_change`. */
export function readAfterChange(ss: Stmt[], name: string): boolean {
  const any = (v: unknown, f: (n: { k?: string; [k: string]: unknown }) => boolean): boolean => {
    if (v === null || typeof v !== "object") return false;
    if (Array.isArray(v)) return v.some(x => any(x, f));
    return f(v as { k?: string }) || Object.values(v).some(x => any(x, f));
  };
  const mentions = (s: Stmt) => any(s, n => (n.k === "id" || n.k === "pre") && n.name === name);
  const changes = (s: Stmt) => any(s, n => n.k === "write" || n.k === "optimistic" || n.k === "await" || (n.k === "call" && (n.f as { k?: string } | undefined)?.k === "id"));
  let after = false;
  for (const s of ss) {
    const reads = mentions(s);
    if (reads && after) return true;
    if (changes(s)) { if (reads && s.k !== "write") return true; after = true; }
  }
  return false;
}
