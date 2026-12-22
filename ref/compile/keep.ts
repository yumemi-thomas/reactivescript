// SC-2d (2026-12-16): a value a run keeps past the moment it took it (src/kept.ts says which). Plain data is what it was:
// what a store hands out is a proxy that follows the store, so it is copied, every record of it, whether or not anything has
// been written: a kept record is never the store's, and `==` and `indexOf` say so the first time they run, not once a row
// has been edited (2026-12-16; the checker says where one is compared, KEPT_IDENTITY). What is not plain data is kept as it
// is, and stays live: an instance of a class, a Map, a Date, a node, and an object that holds a function or a getter of its
// own (a form, a query's result, a library's handle) — a copy of one would come apart from what its methods work on.

const plain = (v: object): boolean => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };
/** Whether an object holds behaviour: a function or a getter of its own. */
const acts = (v: object): boolean => Reflect.ownKeys(v).some(k => { const d = Reflect.getOwnPropertyDescriptor(v, k); return !!d && (!!d.get || typeof d.value === "function"); });
const LIVE = {};
/** A copy of plain data, every record its own; LIVE if a record in it holds behaviour. `seen` ends a cycle. */
function own(v: any, seen: Map<object, unknown>): unknown {
  if (v === null || typeof v !== "object") return v;
  const was = seen.get(v); if (was !== undefined) return was;
  if (Array.isArray(v)) {
    const out: unknown[] = []; seen.set(v, out);
    for (let i = 0; i < v.length; i++) { const x = v[i], c = x !== null && typeof x === "object" ? own(x, seen) : x; if (c === LIVE) return LIVE; out[i] = c; }
    return out;
  }
  if (!plain(v)) return v;                                             // kept as it is, in a copy too
  const out: any = Object.getPrototypeOf(v) ? {} : Object.create(null); seen.set(v, out);
  for (const k of Object.keys(v)) {
    const d = Object.getOwnPropertyDescriptor(v, k)!; if (d.get || typeof d.value === "function") return LIVE;
    const x = d.value, c = x !== null && typeof x === "object" ? own(x, seen) : x; if (c === LIVE) return LIVE;
    out[k] = c;
  }
  return out;
}
/** `snapshot`: Solid's — the plain value of a store's proxy; anything else as it is. A plain value that holds no proxy is
 *  answered itself: nothing is copied for a literal, a server's answer, a `map`'s list. */
export const keeper = (snapshot: (v: any) => unknown) => {
  const holds = (v: unknown, seen: Set<object>): boolean => {
    if (v === null || typeof v !== "object" || seen.has(v)) return false;
    seen.add(v);
    const list = Array.isArray(v);
    if (!list && !plain(v)) return false;
    if (snapshot(v) !== v) return true;
    if (list) return v.some(x => holds(x, seen));
    return !acts(v) && Object.values(v).some(x => holds(x, seen));
  };
  const copy = (v: unknown, seen: Map<object, unknown>, s?: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v)) return seen.get(v);
    const list = Array.isArray(v);
    if (!list && !plain(v)) return v;
    s ??= snapshot(v);
    if (s !== v) { const c = own(s, new Map()); if (c !== LIVE) { seen.set(v, c); return c; } }
    if (!list && acts(v)) return v;
    // a container of the program's own (`{ row, at }`, `rows.filter(…)`), or a store's value with behaviour somewhere in it
    const out: any = list ? [] : Object.create(Object.getPrototypeOf(v)); seen.set(v, out);
    for (const k of list ? v.keys() : Object.keys(v)) out[k] = copy((v as any)[k], seen);
    return out;
  };
  return (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    const s = snapshot(v);
    return s !== v ? copy(v, new Map(), s) : holds(v, new Set()) ? copy(v, new Map(), v) : v;
  };
};
/** The interpreter's values are changed in place, so plain data is copied whether or not it is a store's. `itself` says
 *  which records are the program's own: a copy of one stands for it (`same`). */
const origin = new WeakMap<object, object>();
const root = (v: unknown): unknown => { while (v !== null && typeof v === "object" && origin.has(v)) v = origin.get(v)!; return v; };
export const same = (a: unknown, b: unknown): boolean => a === b || root(a) === root(b);
export function copyData(v: unknown, stores: () => Set<object>): unknown {
  let of: Set<object> | undefined; const inStore = (v: object) => (of ??= stores()).has(v);
  const holds = (v: unknown, seen: Set<object>): boolean => {
    if (v === null || typeof v !== "object" || seen.has(v)) return false;
    seen.add(v);
    const list = Array.isArray(v);
    if (!list && (!plain(v) || acts(v))) return false;
    return inStore(v) || (list ? v : Object.values(v)).some(x => holds(x, seen));
  };
  const copy = (v: unknown, seen: Map<object, unknown>, stands: boolean): unknown => {
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v)) return seen.get(v);
    const list = Array.isArray(v);
    if (!list && (!plain(v) || acts(v))) return v;
    const out: any = list ? [] : Object.create(Object.getPrototypeOf(v)); seen.set(v, out); if (stands) origin.set(out, v);
    for (const k of list ? v.keys() : Object.keys(v)) out[k] = copy((v as any)[k], seen, stands);
    return out;
  };
  return v === null || typeof v !== "object" ? v : copy(v, new Map(), !holds(v, new Set()));
}
