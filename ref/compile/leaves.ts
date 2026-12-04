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
import { markRaw, untrack, createStore, snapshot, reconcile, DEV } from "solid-js";
import { $PROXY } from "@solidjs/signals";

const seen = new WeakSet<object>();
/** W-1a, ST-2a (re-check 15's F-C, 2026-12-02): the stores a value holds where it is kept — in what a store is given, in
 *  a local, in an action's argument. A source's store is one object for its life and a root write changes it in place,
 *  where the language's root write replaces the root: what kept the old root (an undo history, `let before = items`)
 *  saw the new value. A source whose root store is held here is moved to a fresh store before its next root write
 *  (`storeOf`); a path write still changes the object every holder shares, as ST-2 says (S-region-3). */
export const held = new WeakSet<object>();
/** (`anyHeld`: whether anything was ever held — a program that keeps nothing pays nothing for it) */
let anyHeld = false;
export const mark = (v: object): void => { anyHeld = true; held.add(v); };
const isProxy = (x: object): boolean => (x as { [$PROXY]?: unknown })[$PROXY] === x;
/** A guessed source's view (AC-3): an optimistic store derived from the truth, one object for the source's life that no
 *  write moves. What keeps it — a history, a local — keeps its value as it is now instead (Solid's `snapshot`: the
 *  truth's own records where no guess stands over them, which are then held as any store's are). Round E listed this
 *  as open ("a guessed source whose root is kept is not moved"); re-check 16's F1 measured it on a keyed list. */
export const views = new WeakSet<object>();
const kept = <T>(v: T): T => v !== null && typeof v === "object" && views.has(v) ? untrack(() => snapshot(v)) : v;
/** W-1a, ST-4a (re-check 16's F1, 2026-12-03): a store's record or list kept somewhere else, with all it holds — a keyed
 *  write changes none of it where it is (`apart`). `again`: what was put below a held record since is read too. */
/** (round H: what `holdAll` marked with all it holds — `mark` alone, of a local's or an argument's root, marks the root only) */
const heldWhole = new WeakSet<object>();
export function holdAll(p: object, again: boolean): void {
  if (!isProxy(p) || (!again && heldWhole.has(p))) return;
  mark(p); heldWhole.add(p);
  for (const x of Array.isArray(p) ? p : Object.values(p)) if (x !== null && typeof x === "object") holdAll(x, again);
}
/** Whether a record or a list is the store's own — its rows first (what `rows.map(…)` hands back), then, only where
 *  something else was met, all it holds at any depth: what a source is given back of its own is not kept elsewhere
 *  (`todos := todos.filter(…)`), and costs one look at each row. */
export function treeOf(root: () => object): (x: object) => boolean {
  let top: Set<unknown> | undefined, all: Set<object> | undefined;
  const walk = (x: object) => { if (!isProxy(x) || all!.has(x)) return; all!.add(x); for (const y of Array.isArray(x) ? x : Object.values(x)) if (y !== null && typeof y === "object") walk(y); };
  return x => (top ??= untrack(() => { const r = root(); return new Set<unknown>(Array.isArray(r) ? r : Object.values(r)); })).has(x) || (all ?? untrack(() => { all = new Set(); walk(root()); return all; })).has(x);
}
/** `v`, with every instance of a class it holds (in its records and lists, at any depth) marked as a leaf of the stores,
 *  and every store's record or list in it held (`own`: but those of the keyed store it is written to; `false`: none — a
 *  projection's answer is derived, not kept). */
export function leaves<T>(v: T, own?: ((x: object) => boolean) | false): T {
  if (own !== false) v = kept(v);
  if (v !== null && typeof v === "object") scan(v, own);
  return v;
}
/** W-1a, ST-4a (re-check 16's F1): before a keyed write reconciles `v` into the draft `d` — a record or a list of the
 *  store that is held elsewhere (an undo history, another source, a local that names the list) and that the write would
 *  change is not changed where it is: the store takes the written one in its place, and what held the old one keeps it
 *  as it was. Rows are paired as Solid's `reconcile(v, key)` pairs them: by the key, at any depth; with no key, by place. */
export function apart(d: any, v: any, key: string, split: boolean | "dry" = false): boolean {
  if (!anyHeld || d === v || v === null || typeof v !== "object" || !isProxy(d) || Array.isArray(d) !== Array.isArray(v)) return false;
  let any = false;
  const pair = (o: any, e: any): boolean => {
    if (o === e || o === null || e === null || typeof o !== "object" || typeof e !== "object" || !isProxy(o) || Array.isArray(o) !== Array.isArray(e)) return false;
    if (!held.has(o)) { if (apart(o, e, key, split)) any = true; return false; }
    if (!differs(o, e)) return false;
    if (split !== "dry") holdAll(o, true);
    any = true; return true;
  };
  // (`split`: a development build's first batch empties the place, and the reconcile after it fills it — `keyedPut`)
  // (\`split\`: a development build's first batch puts a stub in the place — its key alone, so reconcile pairs it as it
  // pairs the row — and the reconcile after it fills it: \`keyedPut\`)
  const stub = (e: any) => Array.isArray(e) ? [] : e[key] !== undefined ? { [key]: e[key] } : {};
  // (\`"dry"\`: whether the write would split, nothing written — \`keyedPut\`)
  if (!Array.isArray(d)) { for (const k of Object.keys(v)) if (pair(d[k], v[k]) && split !== "dry") d[k] = split ? stub(v[k]) : v[k]; return any; }
  let at: Map<unknown, number> | undefined;
  for (let j = 0; j < v.length; j++) {
    const e = v[j]; if (e === null || typeof e !== "object") continue;
    let i: number | undefined = j;
    if (!Array.isArray(e) && e[key] !== undefined) {
      if (!at) { at = new Map(); for (let n = 0; n < d.length; n++) { const k = d[n]?.[key]; if (k !== undefined && !at.has(k)) at.set(k, n); } }
      i = at.get(e[key]); if (i !== undefined) at.delete(e[key]);
    } else if (!Array.isArray(e) && d[j]?.[key] !== undefined) i = undefined;
    if (i !== undefined && pair(d[i], e) && split !== "dry") d[i] = split ? stub(e) : e;
  }
  return any;
}
/** Round G (re-check 17): Solid's development build counts, after each batch of a store's setter, the containers it
 *  replaced with a fresh one whose leaves are mostly the same, and warns (IMMUTABLE_UPDATE_IN_STORE) that the container
 *  should be changed in place. The runtime replaces on purpose: a held row is left as it was (W-1a, ST-4a, \`apart\`), and
 *  a path written whole is given a new value (W-6) — changing either in place is what W-1a forbids, so the advice is one an
 *  author cannot follow. In a development build the place is emptied in a batch of its own and filled in the next — a
 *  path with \`null\`, a held row with a stub of its key alone (the census counts no copy where a side is \`null\` or holds
 *  fewer than two leaves, and reconcile pairs the stub as it pairs the row); both are made in the one write, and nothing reads between
 *  them (readers run at the flush). A production build, which counts nothing, writes once. Every runtime writes a keyed
 *  source and a path through these. */
/** Round H (re-check 18's F5): what a keyed write reconciles, with each record or list of another store in it copied as
 *  plain data — a restore of a history's copies (\`ings := past[past.length - 1]\`) handed Solid's \`reconcile\` the
 *  history's rows, which it put in place of the list's own rows of the same key (a fresh container: IMMUTABLE_UPDATE_IN_STORE
 *  and UNSTABLE_LIST_IDENTITY in development, every row's region made again, the two stores sharing the rows). Copied, they
 *  are reconciled into the list's own rows, a field at a time, as any written value is (06 ST-4a). What is the list's own
 *  (\`todos := todos.filter(…)\`) is given as it is, and so is what JavaScript made (ST-1). */
function detach(v: unknown, own: (x: object) => boolean): unknown {
  const plain = (x: unknown): unknown => {
    if (x === null || typeof x !== "object") return x;
    const p = Object.getPrototypeOf(x); if (!Array.isArray(x) && p !== Object.prototype && p !== null) return x;
    return Array.isArray(x) ? x.map(plain) : Object.fromEntries(Object.keys(x).map(k => [k, plain((x as Record<string, unknown>)[k])]));
  };
  const go = (x: unknown): unknown => {
    if (x === null || typeof x !== "object") return x;
    if (isProxy(x)) return own(x) ? x : untrack(() => plain(x));
    const p = Object.getPrototypeOf(x); if (!Array.isArray(x) && p !== Object.prototype && p !== null) return x;
    let out: any = x;
    for (const k of Object.keys(x)) { const y = (x as Record<string, unknown>)[k], z = go(y); if (z !== y) { if (out === x) out = Array.isArray(x) ? [...x] : { ...x }; out[k] = z; } }
    return out;
  };
  return go(v);
}
export const keyedPut = (setStore: (f: (d: any) => unknown) => void, key: string) => (v0: unknown): void => {
  let v = v0, made = false;
  const of = (d: any) => { if (!made) { made = true; v = detach(v0, treeOf(() => d)); } return v; };
  // (round H, re-check 18's F1b: the first batch was made, empty, also where nothing splits, and a development build then
  // wrote in two batches what a production build writes in one — whether it splits is now asked first, writing nothing,
  // and where nothing does, the write is production's, in one batch)
  if (DEV && anyHeld) {
    let split = false;
    setStore(d => { of(d); if ((split = apart(d, v, key, "dry"))) apart(d, v, key, true); else { apart(d, v, key); (reconcile as any)(v, key)(d); } });
    if (split) setStore(d => { (reconcile as any)(v, key)(d); });
    return;
  }
  setStore(d => { of(d); apart(d, v, key); (reconcile as any)(v, key)(d); });
};
/** …what an updater answers, reconciled by the key as a written value is (ST-4a); \`check\`: ST-4d's keys, in development. */
export const keyedUpdate = (setStore: (f: (d: any) => unknown) => void, key: string, check?: (r: unknown) => void) => (f: (d: unknown) => unknown): void => {
  const whole = (r: unknown, d: unknown) => !(r === undefined || r === d || typeof r !== "object" || r === null);
  if (DEV && anyHeld) {
    let r: unknown, split = false;
    setStore(d => { r = f(d); check?.(r === undefined ? d : r); if (!whole(r, d)) return r; r = detach(r, treeOf(() => d)); split = apart(d, r, key, true); if (!split) (reconcile as any)(r, key)(d); });
    if (split) setStore(d => { (reconcile as any)(r, key)(d); });
    return;
  }
  setStore(d => { let r = f(d); check?.(r === undefined ? d : r); if (!whole(r, d)) return r; r = detach(r, treeOf(() => d)); apart(d, r, key); (reconcile as any)(r, key)(d); });
};
/** …and a source with no key written whole (a history, \`future := f => [todos, ...f]\`): in a development build, each record
 *  or list of its root the write puts a different one in place of is emptied first, in a batch of its own (r17's c01). */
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
/** A path written (W-1, W-6): the value, or what an updater answers given the one there.
 *  W-1a (round H, re-check 18's F1): a path write changes no record or list that is held elsewhere — the same rule as a
 *  keyed write's (`apart`), so that a write of any kind (whole, by an updater, at a path, a restore) leaves what another
 *  place holds as it was. The first container on the path that is held (a row an undo history, a `T[] | null` backup, a
 *  selection, another keyed list or a local holds — or, `whole`, every one: the store's root was held, and the source
 *  has moved to a fresh store whose rows are still the holder's) is copied in its place, and so is each below it on the
 *  path, the write made in the copy: the holder keeps the old one. The written row is then a new row (its region is made
 *  again, as a kept row a whole write changes is); a row nothing else holds is written where it is, as before. */
export const pathWrite = (setStore: (f: (d: any) => unknown) => void, whole = false) => (keys: (string | number)[], v: unknown): void => {
  let nv: unknown, split = false, top = -1, built: any; const last = keys[keys.length - 1];
  const at = (d: any, n: number) => { let o = d; for (const k of keys.slice(0, n)) o = o[k]; return o; };
  const fresh = (c: any) => Array.isArray(c) ? [...c] : { ...c };
  setStore((d: any) => {
    let o = d;
    for (let i = 0; i < keys.length - 1; i++) { const c = o[keys[i]]; if (c !== null && typeof c === "object" && isProxy(c) && (whole || held.has(c))) { top = i; break; } o = c; }
    if (top >= 0) {
      // (the copy along the path, made of what is there now; the write in it)
      // (a copy holds what the old one holds: both reach it now, so all of it is held — `holdAll`)
      built = untrack(() => { holdAll(o[keys[top]], true); return fresh(o[keys[top]]); }); let b = built;
      for (let i = top + 1; i < keys.length - 1; i++) { const x = b[keys[i]]; b = b[keys[i]] = x !== null && typeof x === "object" && (Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype || isProxy(x)) ? untrack(() => fresh(x)) : x; }
      plainAt(b, last); nv = leaves(typeof v === "function" ? (v as (x: unknown) => unknown)(b[last]) : v); b[last] = nv;
      if (DEV) { split = true; o[keys[top]] = null; } else o[keys[top]] = built;
      return;
    }
    plainAt(o, last); const ov = o[last];
    nv = leaves(typeof v === "function" ? (v as (x: unknown) => unknown)(ov) : v);
    if (DEV && ov !== null && typeof ov === "object" && nv !== null && typeof nv === "object" && ov !== nv) { split = true; o[last] = null; } else o[last] = nv;
  });
  if (split) setStore((d: any) => { if (top >= 0) at(d, top)[keys[top]] = built; else at(d, keys.length - 1)[last] = nv; });
};
/** E-6: two values differ by their paths (a record and a list are their contents; anything else is itself). */
function differs(a: any, b: any): boolean {
  if (a === b) return false;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return !Object.is(a, b);
  const arr = Array.isArray(a); if (arr !== Array.isArray(b)) return true;
  if (!arr) { const p = Object.getPrototypeOf(a), q = Object.getPrototypeOf(b); if ((p !== Object.prototype && p !== null) || (q !== Object.prototype && q !== null)) return true; }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length || (arr && a.length !== b.length)) return true;
  for (const k of kb) if (!(k in a) || differs(a[k], b[k])) return true;
  return false;
}
/** W-1a, ST-4a (round G, re-check 17's F1): a source held in a signal — one whose first value is no record and no list
 *  (`source selected: T | null := null`) — written a store's row by itself (`selected := todos[0]`) or inside a record
 *  (`snap := { row: todos[0] }`): what it is written holds that row, as what a store is written does (`leaves`), so the
 *  keyed source's next whole write leaves the row as it was (`apart`). Every runtime's signal-held source writes through
 *  this one function, as the interpreter marks what every write keeps (ref/src/runtime.ts `keptElsewhere`). */
export const heldSet = (set: (v: unknown) => void) => (v: unknown): void => set(typeof v === "function" ? (p: unknown) => keptIn((v as (p: unknown) => unknown)(p)) : keptIn(v));
const keptIn = (v: unknown): unknown => v !== null && typeof v === "object" ? leaves(v) : v;
/** A value kept where no store holds it (a local, an argument): the stores in it, as `leaves` marks them. */
export function hold<T>(v: T): T {
  v = kept(v);
  if (v === null || typeof v !== "object") return v;
  if (isProxy(v)) { mark(v); return v; }
  if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) for (const [k, x0] of Object.entries(v)) { const x = kept(x0); if (x !== x0) (v as Record<string, unknown>)[k] = x; if (x !== null && typeof x === "object" && isProxy(x)) mark(x); }
  return v;
}
function scan(v: object, own?: ((x: object) => boolean) | false): void {
  if (isProxy(v)) { if (own !== false && !heldWhole.has(v) && !(own && own(v))) untrack(() => holdAll(v, false)); return; }
  if (seen.has(v)) {
    // (a record or a list a store already holds, met as itself — an action's argument, a value written to two sources:
    // Solid gives one object one proxy in every store, so it is that store's, kept here too)
    if (own !== false && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype)) scan(createStore(v)[0] as object, own);
    return;
  }
  seen.add(v);
  // (a guessed source's view in what is written: its value as it is now — `kept`)
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { let x = v[i]; if (x !== null && typeof x === "object") { if (own !== false && views.has(x)) v[i] = x = kept(x); scan(x, own); } } return; }
  const p = Object.getPrototypeOf(v);
  if (p === Object.prototype || p === null) { for (const k of Object.keys(v)) { let x = (v as Record<string, unknown>)[k]; if (x !== null && typeof x === "object") { if (own !== false && views.has(x as object)) (v as Record<string, unknown>)[k] = x = kept(x); scan(x as object, own); } } return; }
  if (Object.prototype.toString.call(v) === "[object Object]") markRaw(v);
}
/** …and what a path is written into is a record or a list: a value JavaScript made has no path `.rx` writes (ST-1). */
export function plainAt(o: unknown, key: string | number): void {
  if (o === null || typeof o !== "object") return;
  const p = Object.getPrototypeOf(o);
  if (!Array.isArray(o) && p !== Object.prototype && p !== null) throw new Error(`a path write to an atomic value (.${String(key)}): what is held there is no record and no list — it is replaced whole (06 ST-1)`);
}
