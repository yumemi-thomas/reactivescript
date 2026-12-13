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
import { markRaw, reconcile, DEV } from "solid-js";
import { $PROXY } from "@solidjs/signals";

const seen = new WeakSet<object>();
const isProxy = (x: object): boolean => (x as { [$PROXY]?: unknown })[$PROXY] === x;
/** `v`, with every instance of a class it holds (in its records and lists, at any depth) marked as a leaf of the stores. */
export function leaves<T>(v: T): T {
  if (v !== null && typeof v === "object") scan(v);
  return v;
}
/** 06 ST-2 (shared, as Solid; Simplify S1, 2026-12-11): a source's structured value is one Solid store for its life, and
 *  every write — whole, by an updater, keyed, along a path — is written into it in place. A keyed source written whole is
 *  Solid's `reconcile(v, key)` (ST-4a); `check`: ST-4d's keys, in development. */
export const keyedPut = (setStore: (f: (d: any) => unknown) => void, key: string) => (v: unknown): void => { setStore((reconcile as any)(v, key)); };
export const keyedUpdate = (setStore: (f: (d: any) => unknown) => void, key: string, check?: (r: unknown) => void) => (f: (d: unknown) => unknown): void => {
  setStore(d => { const r = f(d); check?.(r === undefined ? d : r); if (r === undefined || r === d || typeof r !== "object" || r === null) return r; (reconcile as any)(r, key)(d); });
};
/** Round G (re-check 17): Solid's development build counts, after each batch of a store's setter, the containers it
 *  replaced with a fresh one whose leaves are mostly the same, and warns (IMMUTABLE_UPDATE_IN_STORE) that the container
 *  should be changed in place. A source with no key written whole (a history, `future := f => [copy, ...f]`) and a path
 *  written whole (W-6: `todos[0] := { ...todos[0], text }`) replace on purpose, so the advice is one an author cannot
 *  follow: in a development build the place is emptied in a batch of its own (`null`) and filled in the next — nothing
 *  reads between them (readers run at the flush). A production build, which counts nothing, writes once. */
const emptied = (d: any, r: any): boolean => {
  if (!isProxy(d) || r === null || typeof r !== "object" || Array.isArray(d) !== Array.isArray(r)) return false;
  let any = false;
  for (const k of Object.keys(r)) { const o = d[k], n = r[k]; if (o !== null && typeof o === "object" && n !== null && typeof n === "object" && o !== n) { d[k] = null; any = true; } }
  return any;
};
export const plainPut = (setStore: (f: (d: any) => unknown) => void) => (v: unknown): void => {
  if (DEV) { let split = false; setStore(d => { split = emptied(d, v); }); if (split) { setStore(() => v); return; } }
  setStore(() => v);
};
export const plainUpdate = (setStore: (f: (d: any) => unknown) => void) => (f: (d: unknown) => unknown): void => {
  if (DEV) {
    let r: unknown, split = false;
    setStore(d => { r = f(d); if (r === undefined || r === d || !emptied(d, r)) return r; split = true; return undefined; });
    if (split) setStore(() => r);
    return;
  }
  setStore(f);
};
/** A path written (W-1, W-6): the value, or what an updater answers given the one there; in place, as Solid's. */
export const pathWrite = (setStore: (f: (d: any) => unknown) => void) => (keys: (string | number)[], v: unknown): void => {
  let nv: unknown, split = false; const last = keys[keys.length - 1];
  const at = (d: any) => { let o = d; for (const k of keys.slice(0, -1)) o = o[k]; return o; };
  setStore((d: any) => {
    const o = at(d); plainAt(o, last); const ov = o[last];
    nv = leaves(typeof v === "function" ? (v as (x: unknown) => unknown)(ov) : v);
    if (DEV && ov !== null && typeof ov === "object" && nv !== null && typeof nv === "object" && ov !== nv) { split = true; o[last] = null; } else { o[last] = nv; unproxied(o, last, nv); }
  });
  if (split) setStore((d: any) => { const o = at(d); o[last] = nv; unproxied(o, last, nv); });
};
/** DV-35 (Simplify S1, the sequences fuzzer): Solid's set trap takes a store's proxy given as the value as its raw object
 *  (store/thin.ts `held`), but a proxy inside a fresh record or list it is given stays a proxy in the raw — `xs[0] :=
 *  { ...xs[0], n: 30 }` puts the row's `subs` proxy there — and a later keyed reconcile does not know that slot for the
 *  list it is (`merge`: no target for a proxy), and swaps it whole, so what else holds the list no longer follows. Each
 *  such proxy is written again at its own key, where the set trap takes it as its raw. */
export function unproxied(o: any, k: string | number, v: unknown, seen = new Set<object>()): void {
  if (v === null || typeof v !== "object" || isProxy(v) || seen.has(v)) return;
  const p = Object.getPrototypeOf(v); if (!Array.isArray(v) && p !== Object.prototype && p !== null) return;
  seen.add(v); const at = o[k];
  for (const [kk, x] of Object.entries(v)) if (x !== null && typeof x === "object") { if (isProxy(x)) at[kk] = x; else unproxied(at, kk, x, seen); }
}
function scan(v: object): void {
  if (seen.has(v) || isProxy(v)) return;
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
