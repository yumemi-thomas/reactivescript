// 06 ST-1 (2026-11-30, the third review's R3-4): what a store holds of JavaScript's own making stays what it is. A
// source that holds a record or a list is a Solid store, and Solid's store wraps more than records and lists: an instance
// of a class is wrapped too (`isWrappable`: any object whose tag is `[object Object]`), so its fields were tracked and
// written through a proxy in a field of a record while the same instance at the root of a source was a value replaced
// whole — and a class with a private field (`#cents`), read through the proxy, threw as the page mounted ("Cannot read
// private member … from an object whose class did not declare it"). ST-1 says one thing of both places: anything else
// JavaScript made is a value, held as it is and replaced whole. So every value a store of `.rx` is given — a source's
// first value, a write, what an updater answers, a path's new value, a question's answer, a guess, a projection's rows
// — is read once for such objects, and each is marked raw (Solid's `markRaw`: every store serves it as it is). A Date,
// a Map and a Set are not wrapped by Solid in the first place. What was read is not read again (a list written back
// with one row replaced costs one look at each row), and a store's own proxy is what it already holds.
import { markRaw } from "solid-js";
import { $PROXY } from "@solidjs/signals";

const seen = new WeakSet<object>();
/** W-1a, ST-2a (re-check 15's F-C, 2026-12-02): the stores a value holds where it is kept — in what a store is given, in
 *  a local, in an action's argument. A source's store is one object for its life and a root write changes it in place,
 *  where the language's root write replaces the root: what kept the old root (an undo history, `let before = items`)
 *  saw the new value. A source whose root store is held here is moved to a fresh store before its next root write
 *  (`storeOf`); a path write still changes the object every holder shares, as ST-2 says (S-region-3). */
export const held = new WeakSet<object>();
/** `v`, with every instance of a class it holds (in its records and lists, at any depth) marked as a leaf of the stores. */
export function leaves<T>(v: T): T {
  if (v !== null && typeof v === "object") scan(v);
  return v;
}
/** A value kept where no store holds it (a local, an argument): the stores in it, as `leaves` marks them. */
export function hold<T>(v: T): T {
  if (v !== null && typeof v === "object") { if ((v as { [$PROXY]?: unknown })[$PROXY] === v) held.add(v); else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) for (const x of Array.isArray(v) ? v : Object.values(v)) if (x !== null && typeof x === "object" && (x as { [$PROXY]?: unknown })[$PROXY] === x) held.add(x); }
  return v;
}
function scan(v: object): void {
  if ((v as { [$PROXY]?: unknown })[$PROXY] === v) { held.add(v); return; }
  if (seen.has(v)) return;
  seen.add(v);
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const x = v[i]; if (x !== null && typeof x === "object") scan(x); } return; }
  const p = Object.getPrototypeOf(v);
  if (p === Object.prototype || p === null) { for (const k of Object.keys(v)) { const x = (v as Record<string, unknown>)[k]; if (x !== null && typeof x === "object") scan(x); } return; }
  if (Object.prototype.toString.call(v) === "[object Object]") markRaw(v);
}
/** …and what a path is written into is a record or a list: a value JavaScript made has no path `.rx` writes (ST-1). */
export function plainAt(o: unknown, key: string | number): void {
  if (o === null || typeof o !== "object") return;
  const p = Object.getPrototypeOf(o);
  if (!Array.isArray(o) && p !== Object.prototype && p !== null) throw new Error(`a path write to an atomic value (.${String(key)}): what is held there is no record and no list — it is replaced whole (06 ST-1)`);
}
