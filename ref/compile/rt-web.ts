// The browser runtime (10-server SV-3): the `__rt` API of ref/compile/rt.ts over solid-js's DOM build, so a compiled
// program can mount on a page — or hydrate one the server runtime (rt-server.ts) streamed. Views are JSX that Solid's
// compiler lowers (compile/jsx.ts, generate "dom", hydratable); what remains here is the reactive lowering, which must
// create the same owners in the same order as rt-server.ts so each takes the same hydration id on both sides.
import { word as wordCheck, applying, pureOf, equation, reasking, PRE_ASKED, type WordHost } from "./words.ts";
import { primsSolid } from "./prims-solid.ts";
import { ownAttrs } from "./own.ts";
import { standing } from "./standing.ts";
import { leaves, plainAt, held, hold } from "./leaves.ts";
import { breaker, loopLimit, type EffectPlace } from "./loop.ts";
import { over, applyRuns, runs, gate, newKey, ownedBy, type Key } from "./answers.ts";
import { keep } from "./kept.ts";
import { compiledAs } from "./format.ts";
import { Portal as WebPortal, assign, effect as webEffect, readShallow } from "@solidjs/web";
import { getObserver, DEV } from "solid-js";
import {
  createSignal, createMemo, createEffect, createOptimistic, createOptimisticStore, createStore, createProjection, createDeferred, createErrorBoundary, createContext,
  Show, For, Loading, Errored, createComponent,
  flush, untrack, latest, isPending, action, refresh, affects, until, onSettled, onFlush, onCleanup, NotReadyError, getOwner, isDisposed, runWithOwner, createOwner, sharedConfig, omit, reconcile, createRoot,
} from "solid-js";
// (11 CP-4b, 2026-12-02: what Solid's public package exports is taken from it — `snapshot`, `deep`; what it does not is
// Solid's internal API, named here: a context read and set on a named owner (`provide`, `use`: the public way, a Provider
// component, would add owners and move hydration ids), and the store proxy's marks that tell a store from a view of one)
import { snapshot, deep } from "solid-js";
import { getContext, setContext, $PROXY, $RECORD } from "@solidjs/signals";
/** A store's proxy (a store, an optimistic store, a projection, or a record or list inside one), not a merge or omit view:
 *  the proxy answers `$PROXY` with itself and has no view record. (Until Solid #4906 this was `v[$TARGET] !== undefined`;
 *  the thin engine answers `$TARGET` with nothing, for every proxy — the same answers on both engines, checked.) */
const isStore = (v: any): boolean => v !== null && typeof v === "object" && v[$PROXY] === v && v[$RECORD] === undefined;
import { render } from "@solidjs/web";
import { topOwner } from "./solid-internals.ts";
import { devOf, seeded, seededQuestion, site, row } from "./rt-dev.ts";
/** 14 DEV-3a: the dev server's hot boundary around a program's entry (rt-dev.ts). */
export { hot } from "./rt-dev.ts";

// 05 H-9 / Solid D-23: `isPending(fn)` judges the reads fn makes, never its return value, so `pending? x` over a structured
// value (a store, a keyed projection) reads its keys — Solid's "whole-store questions are asked through reads"
const readWhole = (v: unknown) => { if (v !== null && typeof v === "object") Reflect.ownKeys(v); return v; };
/** 06 AC-1j: an action's argument as it is at the call — a store's value as Solid's `snapshot` gives it (untracked, with
 *  its guesses; no later write reaches it), and a list or a plain record that holds a store rebuilt around its snapshot;
 *  anything else is itself, so a value keeps its identity (a row removed by identity, S-region-7). */
const calledWith = (v: unknown, seen = new Set<unknown>()): unknown => {
  if (v === null || typeof v !== "object" || seen.has(v)) return v;
  if (isStore(v)) { held.add(v); return untrack(() => snapshot(v)); }   // (W-1a: the store moves before its next root write, F-C)
  const p = Object.getPrototypeOf(v); if (!Array.isArray(v) && p !== Object.prototype && p !== null) return v;
  seen.add(v); let changed = false;
  const at = (x: unknown) => { const y = calledWith(x, seen); if (y !== x) changed = true; return y; };
  const out = Array.isArray(v) ? v.map(at) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, at(x)]));
  return changed ? out : v;
};
/** `latest x` (R-12) of a store is its whole value, read inside `latest` and handed out as a snapshot: a later read of a
 *  field outside `latest` would be a tracked read of the store (found by desk9-rx-7: `len(latest rows)` held a `loading on`). */
/** A store's whole value, copied by reading through the store (so a guess still in flight shows, as R-12 asks of
 *  `latest`); Solid's `deep(v)` serves the landed frame and would drop the guess (found by desk9-rx-7). */
const readCopy = (v: unknown): unknown => v === null || typeof v !== "object" ? v : Array.isArray(v) ? v.map(readCopy) : Object.fromEntries(Object.keys(v).map(k => [k, readCopy((v as any)[k])]));
const isPlain = (v: object) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === Array.prototype || p === null; };
/** EF-2: what an effect's input is — a store whole, as a snapshot, wherever the input holds one (`{ tags: tags, n: n }`, a
 *  list of rows): its contents are what is compared. A getter (a JS result's parts, `lazy`) is not read. */
const inputWhole = (v: unknown, seen = new Set<unknown>()): unknown => {
  if (v === null || typeof v !== "object") return v;
  if (isStore(v)) return readCopy(v);
  if (!isPlain(v) || seen.has(v)) return v;
  seen.add(v); let out: any = v;
  for (const k of Object.keys(v)) { const d = Object.getOwnPropertyDescriptor(v, k)!; if (d.get || d.value === null || typeof d.value !== "object") continue; const w = inputWhole(d.value, seen); if (w !== d.value) { if (out === v) out = Array.isArray(v) ? [...v] : { ...v }; out[k] = w; } }
  return out;
};
/** ST-2a, C-2: the whole of a source or a projection — one store, whose root a write or an answer replaces where it stands, and
 *  whose insides a path write changes. What an equation keeps of one (`[...(pre seen -> []), tags]`, a companion's last
 *  value) is a copy of it as it is now, read whole, so that a change inside is a change of it. */
const roots = new WeakSet<object>();
const byPosition = new WeakSet<object>();                                 // the roots a write replaces by position: a source with no key (ST-4a)
const unkeyed = (v: unknown): unknown => v !== null && typeof v === "object" && byPosition.has(v) ? whole(v) : v;
const rooted = <T extends object>(s: T): T => { roots.add(s); return s; };
const copiedFrom = new WeakMap<object, object>();                        // a copy, and the store's own value it was made of
const whole = (v: any, seen = new Map<object, unknown>()): unknown => {
  if (v === null || typeof v !== "object" || !isStore(v)) return v;
  if (seen.has(v)) return seen.get(v);
  const out: any = Array.isArray(v) ? [] : {}; seen.set(v, out); copiedFrom.set(out, v);
  for (const k of Object.keys(v)) out[k] = whole(v[k], seen);
  return out;
};
const kept = (v: unknown): unknown => v !== null && typeof v === "object" && roots.has(v) ? whole(v) : v;
/** C-2: a kept copy, with what has not changed since as the store's own value (a row of `pre rows` is the row, while it is what it was). */
const asItWas = (c: any, at = new Map<object, unknown>()): unknown => {
  const live: any = c !== null && typeof c === "object" ? copiedFrom.get(c) : undefined; if (live === undefined) return c;
  if (at.has(c)) return at.get(c);
  at.set(c, live);
  const keys = Object.keys(c), now: any = {}; let same = !roots.has(live) && Object.keys(live).length === keys.length;
  for (const k of keys) { now[k] = asItWas(c[k], at); if (!Object.is(now[k], live[k])) same = false; }
  if (same) return live;
  const out: any = Array.isArray(c) ? Object.assign([], now) : now; at.set(c, out);
  return out;
};
const latestWhole = (v: unknown) => v !== null && typeof v === "object" && isStore(v) ? readCopy(v) : v;
/** EF-2: effect inputs compare as values: arrays and plain objects (a store's snapshot) by their contents. */
const sameInput = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const pa = Object.getPrototypeOf(a), plain = (p: unknown) => p === Object.prototype || p === null || p === Array.prototype;
  if (pa !== Object.getPrototypeOf(b) || !plain(pa)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && sameInput((a as any)[k], (b as any)[k]));
};
export { flush };
export type Acc = () => unknown;
export type Writer = { set: (v: unknown) => void; path: (keys: (string | number)[], v: unknown) => void; guess: (v: unknown, keys?: (string | number)[]) => void };
export type Entry = { get?: Acc; w?: Writer; value?: unknown };
/** A signal of `init`. `createSignal(f)` of a function is Solid's derived signal, so a source that begins as a function (a
 *  value like any other) is a signal of a box: a plain signal still, written and held as one is. */
const boxOf = new WeakMap<Acc, Acc>();
const signalOf = (init: unknown): [Acc, (v: unknown) => void] => {
  if (typeof init !== "function") return createSignal<unknown>(init) as never;
  const [box, set] = createSignal<{ v: unknown }>({ v: init }, { equals: (a, b) => a.v === b.v });
  const get = () => box().v; boxOf.set(get, box);
  return [get, v => { set(b => ({ v: typeof v === "function" ? v(b.v) : v })); }];
};
/** ST-1 (2026-11-29, the second review’s N3): what a store holds — a record or a list, Solid’s own `isWrappable`. Anything else
 *  (a Date, a Map, a Set, an instance of a class) is a value like a number: held in the signal slot as it is, and
 *  replaced whole. A store’s root is a proxy, and a method of such an object called on one throws ("this is not a Date object"). */
const plainData = (v: unknown): v is object => { if (v === null || typeof v !== "object") return false; if (Array.isArray(v)) return true; const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };
/** W-6 for a source whose first value was an array or a record (ST-1: a store behind a signal slot): an updater is given the
 *  slot as it stands, which is not the store once something else was written (`null`), and what it answers is stored,
 *  whatever it is. `replace` puts an object in the store; `edit` runs an updater on it. */
const rootOf = (v: any): unknown => untrack(() => Array.isArray(v) ? [...v] : { ...v });
const rootSet = (store: () => unknown, set: (v: (at: unknown) => unknown) => void, replace: (v: object) => void, edit: (f: (d: unknown) => unknown) => void, move: () => void) => {
  // (DV-33: Solid's root write handed another store's proxy takes that store's object as it was made, not what was written to it since: its root read through it — the rows are the same, a proxy below the root is read right)
  const put = (v: unknown) => { leaves(v); if (v === store()) return; if (isStore(v)) v = rootOf(v); if (plainData(v)) { move(); replace(v); set(store); } else set(() => v); };
  return (v: unknown) => {
    if (typeof v !== "function") return put(v);
    let at: unknown; set(p => (at = p));
    if (at !== store()) return put(v(at));
    let other: { v: unknown } | undefined;
    move(); edit(d => { let r = leaves(v(d)); if (isStore(r) && r !== d) r = rootOf(r); if (r === undefined || plainData(r)) return r; other = { v: r }; });
    set(() => other ? other.v : store());
  };
};

// ---------------------------------------------------------------- values
export const ERR = { toString: () => "#error" }; export const PENDING_MARK = { toString: () => "#pending" };
export const fmt = (v: unknown): string => v === ERR ? "#error" : v === PENDING_MARK ? "#pending" : v === undefined ? "undefined" : typeof v === "string" ? v : typeof v === "bigint" ? String(v) : JSON.stringify(v);
/** `==` through a store (ST-2): a store's proxy is its record's one identity, so two proxies compare as they are; a proxy
 *  and a plain object compare by the store's own value, which is that object while nothing below it was written. */
const storeEq = (a: unknown, b: unknown): boolean => a === b || (isStore(a) !== isStore(b) && (isStore(a) ? snapshot(a) === b : a === snapshot(b)));
/** A view: a DOM node, a function (a hole, a control-flow accessor), or an array of views — which compiled JSX mixes with
 *  its static strings. An array of strings alone is a value. */
const isNode = (v: unknown): boolean => typeof v === "function" || (typeof v === "object" && v !== null && "nodeType" in (v as object));
const isView = (v: unknown): boolean => isNode(v) || (Array.isArray(v) && (v.length === 0 || (v.every(x => x == null || typeof x === "string" || isView(x)) && v.some(x => x != null && typeof x !== "string"))));

// ---------------------------------------------------------------- failures (R-f; a copy of ref/src/failure.ts — this file is served alone)
type ErrorClass = ((...args: unknown[]) => Error) & { cls: new (...args: unknown[]) => Error; errorClass: string };
function errorClass(name: string, params: string[], message: (...args: unknown[]) => unknown, id?: string): ErrorClass {
  const C = class extends Error { constructor(...args: unknown[]) { super(""); this.name = name; params.forEach((p, i) => { (this as unknown as Record<string, unknown>)[p] = args[i]; }); this.message = String(untrack(() => message(...args))); if (id) (this as unknown as { $class: string }).$class = id; } };
  Object.defineProperty(C, "name", { value: name }); Object.defineProperty(C, "declared", { value: true });
  const f = ((...args: unknown[]) => new C(...args)) as ErrorClass; f.cls = C; f.errorClass = name; (f as { $class?: string }).$class = id; return f;
}
const PANIC = { panic: true } as const;   // R-f-10: statically discharges nothing; at run time takes whatever reaches it
/** SV-5a: a failure the server sent arrives as a plain `Error` carrying its declaration's identity (`$class`); the first
 *  test against that class gives it back its class. */
/** SV-5a for a JS module's error class (`export error C` in a `.d.rx`), imported as the class itself: its identity is its
 *  declaration, which the compiler writes (`jsClass(C, "people.d.rx#NotFound")`), the same on the server and the client. */
const jsClassIds = new WeakMap<object, string>();
const jsClassById = new Map<string, object>();   // the same, by identity: the class an arriving error is given back
const isA = (err: unknown, classes: unknown[] | undefined): boolean => !classes || classes.includes(PANIC) || classes.some(c => {
  const k = (c as { cls?: unknown })?.cls ?? c; if (typeof k !== "function") return false;
  if (err instanceof (k as new () => unknown)) return true;
  const id = (c as { $class?: string }).$class ?? jsClassIds.get(k);
  const sent = err && typeof err === "object" ? err as { $class?: string; $classes?: string[] } : undefined;
  if (id && sent && (sent.$class === id || sent.$classes?.includes(id))) {
    // given back its own class when this program declares it (a subclass of k), else k: a `Base` boundary catches a `Child`
    const own = sent.$class !== undefined ? jsClassById.get(sent.$class) as { prototype: object } | undefined : undefined;
    Object.setPrototypeOf(err, own && (own === k || own.prototype instanceof (k as new () => unknown)) ? own.prototype : (k as { prototype: object }).prototype);
    return true;
  }
  return false;
});
/** `e catch (x: C) => alt`, reactive: an error boundary around the read whose fallback is the value (Solid: an errored read
 *  reaches the nearest boundary even inside a JS `try`). The fallback reads the failure, so a change of class re-decides it;
 *  another class is thrown from the fallback to the boundary above (R-f-4). */
function catchAcc(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): () => unknown {
  return untrack(() => createErrorBoundary(() => readWhole(f()), (err: () => unknown) => { const e0 = err(); if (!match(e0)) throw e0; return alt(e0); }));
}
/** Imperative scope: an ordinary try. */
function tryCatch(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): unknown {
  try { return f(); } catch (err) { if (err instanceof NotReadyError || !match(err)) throw err; return alt(err); }
}
/** `e catch (x: C) => alt` read where it was written. In reactive scope it is `catchAcc`'s boundary. Read with no observer —
 *  a component `fn` called from a handler — it is a snapshot (04 R-8): the committed value, or `alt` on a matching failure
 *  (R-f-7), as `tryCatch`; a fresh boundary there would have no committed value while a question is out (S-catch-snapshot). */
function catchRead(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): unknown {
  return getObserver() ? catchAcc(f, match, alt)() : tryCatch(f, match, alt);
}
const NO_PROVISION: Entry = {};

// ---------------------------------------------------------------- the wire (12 SF-6; a copy of ref/src/failure.ts's)
function wireCopy(v: unknown, where: string, fail: (msg: string) => never): unknown {
  if (v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map((x, i) => wireCopy(x, `${where}[${i}]`, fail));
  if (typeof v === "object") { const proto = Object.getPrototypeOf(v); if (proto === Object.prototype || proto === null) { const o: Record<string, unknown> = {}; for (const k of Object.keys(v as object)) o[k] = wireCopy((v as Record<string, unknown>)[k], `${where}.${k}`, fail); return o; } }
  return fail(`${where} is ${typeof v === "function" ? "a function" : `an instance of ${(v as object).constructor?.name ?? "a class"}`}, which the wire cannot carry: send data`);
}
/** SV-5a: a failure crosses as itself when its class is declared — a `.rx` error class, or a JS one its `.d.rx` declares
 *  (`jsClass`, below: up its prototype chain) — and as `Internal Server Error` otherwise. */
const wireFailure = (err: unknown): unknown => {
  if (!(err instanceof Error)) return new Error("Internal Server Error");
  if ((err.constructor as { declared?: boolean }).declared) return err;
  for (let p = Object.getPrototypeOf(err); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) if (jsClassIds.has(p.constructor)) return err;
  return new Error("Internal Server Error");
};

// ---------------------------------------------------------------- flights (the scenario harness's async)
/** A controllable flight: an async iterable (a stream — each resolve is a landing) that actions await through `first`. */
export class Flight {
  key: string; first: Promise<unknown>; private settleFirst!: (v: unknown) => void; private rejectFirst!: (e: unknown) => void;
  private queue: { v?: unknown; e?: unknown }[] = []; private waiters: ((x: { v?: unknown; e?: unknown }) => void)[] = []; private started = false;
  constructor(key: string) { this.key = key; this.first = new Promise((r, j) => { this.settleFirst = r; this.rejectFirst = j; }); this.first.catch(() => {}); }
  private push(x: { v?: unknown; e?: unknown }) { const w = this.waiters.shift(); if (w) w(x); else this.queue.push(x); }
  resolve(v: unknown) { if (!this.started) { this.started = true; this.settleFirst(v); } this.push({ v }); }
  reject(e: unknown) { if (!this.started) { this.started = true; this.rejectFirst(e); } this.push({ e }); }
  [Symbol.asyncIterator]() {
    const next = (): Promise<IteratorResult<unknown>> => new Promise((res, rej) => { const take = (x: { v?: unknown; e?: unknown }) => { if ("e" in x) rej(x.e); else res({ value: x.v, done: false }); }; const q = this.queue.shift(); if (q) take(q); else this.waiters.push(take); });
    return { next, return: async () => ({ value: undefined, done: true as const }) };
  }
}

// ---------------------------------------------------------------- one app instance
/** MO-10i: a copy of what a draft holds: arrays, plain objects, Maps and Sets are copied through — what a store or a
 *  draft library hands out as live parts of its state; anything else (a primitive, a function, a Date, an instance of a
 *  class) is the value itself. A value met twice is copied once, so a cycle ends. */
function copyOf(v: any, seen: Map<object, unknown>): unknown {
  if (v === null || typeof v !== "object") return v;
  const had = seen.get(v); if (had !== undefined) return had;
  if (Array.isArray(v)) { const out: unknown[] = []; seen.set(v, out); for (let i = 0; i < v.length; i++) out[i] = copyOf(v[i], seen); return out; }
  if (v instanceof Map) { const out = new Map<unknown, unknown>(); seen.set(v, out); for (const [k, x] of v) out.set(copyOf(k, seen), copyOf(x, seen)); return out; }
  if (v instanceof Set) { const out = new Set<unknown>(); seen.set(v, out); for (const x of v) out.add(copyOf(x, seen)); return out; }
  // an iterator over a draft (`d.items.values()`, `d.map.entries()`) would hand out live parts as it is read: it is run
  // to its end now, and what is kept is an iterator over copies
  if (typeof v.next === "function" && typeof v[Symbol.iterator] === "function") { const xs: unknown[] = []; for (const x of v as Iterable<unknown>) xs.push(copyOf(x, seen)); return xs[Symbol.iterator](); }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return v;
  const out: Record<string, unknown> = {}; seen.set(v, out); for (const k of Object.keys(v)) out[k] = copyOf(v[k], seen); return out;
}
/** MO-10i (2026-11-30, the fourth review's N4-3; the fifth review's N5-1): a call that hands JavaScript what it is lent —
 *  a JS fn's (`lentCall`), a method of a JavaScript object's (`lentOn`) — is the call itself: the callee is given
 *  values, not a guard around them, so what it answers is what it was given (`same(row)`, a `find`), and what clones
 *  (`structuredClone`, `postMessage`, IndexedDB, `history.pushState`) clones them. What each argument is (`kinds`, a letter an argument, the compiler's: it reads where the value comes from, not
 *  how it is spelled): "s" a source's value or a prop's, as written; "e" a value made from the state — an equation's, a
 *  row, a local, `xs.map((t) => t)`, a call's answer that may hold what it was given; "l" a list or a record written at
 *  the call around such values (`{ type, items }`); "d" a copy of a draft; "-" given as it is (a function, a literal,
 *  what JavaScript made). Each of "s", "e", "l" is given as its plain value, in both builds (`plainOf`): every store it
 *  holds, anywhere in a list or a record, is a copy of Solid's plain value of that store — so a record around a source
 *  clones, as the source does, and what the callee changes of it is its own. In a development build (Solid's `DEV`)
 *  what each lent argument holds is read before the call
 *  (arrays, plain records, Maps and Sets, a Date's time, `LENT_DEPTH` deep and `LENT_NODES` entries in all) and again
 *  when it returns; a change is the callee's mistake — it would be lost (Solid drops a change made in place,
 *  STORE_WRITE_OUTSIDE_SETTER; a copy's is the copy's) or would change what an equation answers behind its back — so
 *  what was read is put back and an error is thrown, naming the callee, the argument, the place, and the write to make
 *  instead. A list or a record written at the call ("l") is the call's own: a change to it is none, what it holds is
 *  read. Where the check meets its bound with more to read, it says so, once a callee (a change below it is not seen). A
 *  change made after the call returns (a value kept, changed by a timer) is not seen, and is the copy's. In production,
 *  the plain values and the call. */
const LENT_DEPTH = 16, LENT_NODES = 10_000;
type Shot = Map<object, { at: string; was: unknown[] }>;
/** `cut`: the bound was met where there was more to read. */
type Shots = { shot: Shot; cut: boolean };
const ordinal = (i: number) => ["first", "second", "third", "fourth", "fifth"][i] ?? `${i + 1}th`;
const step = (v: unknown, k: unknown) => Array.isArray(v) ? `[${String(k)}]` : v instanceof Map || v instanceof Set ? ".…" : /^[A-Za-z_$][\w$]*$/.test(String(k)) ? `.${String(k)}` : `[${JSON.stringify(k)}]`;
/** MO-10i, lending (2026-12-01; known limit R10): a list's and a plain record's copy, all the way down — an accessor
 *  kept as it is defined, anything else (a Date, a Map, an instance of a class, a DOM node) itself. A value met twice is
 *  copied once, so what was one object under two paths is one in the copy, and a cycle ends. */
function ownCopy(v: unknown, seen: Map<object, unknown>): unknown {
  if (v === null || typeof v !== "object") return v;
  const had = seen.get(v); if (had !== undefined) return had;
  // (a list's copy is its `slice`, so a hole stays one; what is no object is not walked — most of a row is primitives)
  if (Array.isArray(v)) { const out: unknown[] = v.slice(); seen.set(v, out); for (let i = 0; i < out.length; i++) { const x = out[i]; if (x !== null && typeof x === "object") out[i] = ownCopy(x, seen); } return out; }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return v;
  const out: Record<string, unknown> = proto === null ? Object.create(null) : {}; seen.set(v, out);
  const keys = Object.keys(v);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], d = Object.getOwnPropertyDescriptor(v, k)!;
    if (!("value" in d)) { Object.defineProperty(out, k, d); continue; }   // an accessor: defined on the copy, not called
    const x = d.value; out[k] = x !== null && typeof x === "object" ? ownCopy(x, seen) : x;
  }
  return out;
}
/** N5-1: the plain value of what a value holds — a store (anywhere in a list or a plain record) is a copy of Solid's
 *  plain value of it; a list or a plain record that holds one is copied around it; anything else (a primitive, a
 *  function, a Date, a Map, an instance of a class, a DOM node, a library's object) is the value itself. A value met
 *  twice is walked once, so a cycle ends. `found` (the sixth review's N6-3): where it is given, each store's plain value
 *  is put there, with the path it was met at — what of the value is the store's own data.
 *  Lending, step 1 (2026-12-01; known limit R10). Solid's plain value is `deep(store)` where a computation is tracking
 *  the call (an equation over a JS fn, a view's hole: the walk is what subscribes it to every row) and `snapshot(store)`
 *  where nothing tracks (a handler, an action, an effect's apply, a component's body): the same value without the walk
 *  that subscribes. Either is the store's own objects wherever nothing was written since (Solid's contract), so what is
 *  handed over is a copy of it (`ownCopy`), in both builds: a change the callee makes in place — in the call or later,
 *  to what it kept — lands in its copy and never in the store's data behind the store's signals. (Measured, 09 MO-10i:
 *  a handler's lend, copy included, costs half of what `deep` alone did; where a computation tracks, the copy adds a
 *  quarter to it.) A development build still reads what was lent before the call and after, and a change is its error:
 *  it would be lost. */
function plainOf(v: unknown, seen: Map<object, unknown>, found?: [object, string][], at = ""): unknown {
  if (v === null || typeof v !== "object") return v;
  if (seen.has(v)) return seen.get(v);
  if (isStore(v)) { const d = ownCopy(getObserver() ? deep(v) : snapshot(v), new Map()); seen.set(v, d); if (found && d !== null && typeof d === "object") found.push([d as object, at]); return d; }
  if (Array.isArray(v)) {
    seen.set(v, v); let out: unknown[] | undefined;
    for (let i = 0; i < v.length; i++) { const x = v[i], y = plainOf(x, seen, found, `${at}[${i}]`); if (y !== x) { if (!out) { out = v.slice(); seen.set(v, out); } out[i] = y; } }
    return out ?? v;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return v;
  seen.set(v, v); let out: Record<string, unknown> | undefined;
  for (const k of Object.keys(v)) {
    const d = Object.getOwnPropertyDescriptor(v, k); if (!d || !("value" in d)) continue;
    const y = plainOf(d.value, seen, found, `${at}${step(v, k)}`); if (y !== d.value) { if (!out) { out = { ...(v as Record<string, unknown>) }; seen.set(v, out); } out[k] = y; }
  }
  return out ?? v;
}
/** What an object holds, as the check compares it: an array's length and items, a record's own keys and values (an
 *  accessor's getter, not called), a Map's keys and values, a Set's values, a Date's time; undefined for anything else
 *  (an instance of a class: itself, not read). */
function entriesOf(v: any): unknown[] | undefined {
  if (Array.isArray(v)) { const out: unknown[] = [v.length]; for (let i = 0; i < v.length; i++) out.push(v[i]); return out; }
  if (v instanceof Map) { const out: unknown[] = []; for (const [k, x] of v) out.push(k, x); return out; }
  if (v instanceof Set) return [...v];
  if (v instanceof Date) return [v.getTime()];
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const out: unknown[] = [];
  for (const k of Object.keys(v)) { const d = Object.getOwnPropertyDescriptor(v, k); out.push(k, d && "value" in d ? d.value : d?.get); }
  return out;
}
/** …put back as it was read (an accessor is left as it is). */
function restore(shot: Shot): void {
  for (const [v, { was }] of shot) {
    if (Array.isArray(v)) { v.length = was[0] as number; for (let i = 1; i < was.length; i++) v[i - 1] = was[i]; continue; }
    if (v instanceof Map) { v.clear(); for (let i = 0; i < was.length; i += 2) v.set(was[i], was[i + 1]); continue; }
    if (v instanceof Set) { v.clear(); for (const x of was) v.add(x); continue; }
    if (v instanceof Date) { v.setTime(was[0] as number); continue; }
    const keys = new Set(was.filter((_, i) => i % 2 === 0) as string[]);
    for (const k of Object.keys(v)) if (!keys.has(k)) delete (v as Record<string, unknown>)[k];
    for (let i = 0; i < was.length; i += 2) { const k = was[i] as string, d = Object.getOwnPropertyDescriptor(v, k); if (!d || "value" in d) (v as Record<string, unknown>)[k] = was[i + 1]; }
  }
}
function shoot(v: unknown, at: string, s: Shots, budget: { n: number }, depth: number): void {
  if (v === null || typeof v !== "object" || s.shot.has(v)) return;
  if (depth > LENT_DEPTH || budget.n <= 0) { if (entriesOf(v)?.length) s.cut = true; return; }
  const was = entriesOf(v); if (!was) return;
  budget.n -= was.length + 1;
  s.shot.set(v, { at, was });
  if (v instanceof Date) return;
  if (Array.isArray(v)) for (let i = 1; i < was.length; i++) shoot(was[i], `${at}${step(v, i - 1)}`, s, budget, depth + 1);
  else if (v instanceof Set) for (const x of was) shoot(x, `${at}${step(v, 0)}`, s, budget, depth + 1);
  else for (let i = 0; i < was.length; i += 2) { shoot(was[i], `${at}${step(v, was[i])}`, s, budget, depth + 1); shoot(was[i + 1], `${at}${step(v, was[i])}`, s, budget, depth + 1); }
}
const swap = (a: unknown, b: unknown): string => a !== null && typeof a === "object" && b !== null && typeof b === "object" ? "another object put there" : `${brief(a)} → ${brief(b)}`;
const brief = (x: unknown): string => { if (typeof x === "function") return "a function"; if (x !== null && typeof x === "object") return Array.isArray(x) ? "a list" : "a record"; try { const s = JSON.stringify(x) ?? String(x); return s.length > 40 ? `${s.slice(0, 37)}…` : s; } catch { return String(x); } };
const iso = (t: unknown): string => Number.isNaN(t) ? "an invalid date" : new Date(t as number).toISOString();
/** The first change to what was read before the call: where (a path below the argument, "" for itself), and what. */
function changed(shot: Shot): [string, string] | undefined {
  for (const [v, { at, was }] of shot) {
    const now = entriesOf(v)!;
    if (now.length === was.length && now.every((x, i) => Object.is(x, was[i]))) continue;
    if (v instanceof Date) return [at, `its time, ${iso(was[0])} → ${iso(now[0])}: a Date changed in place`];
    if (Array.isArray(v)) { if (now[0] !== was[0]) return [at, `its length ${was[0]} → ${now[0]}`]; const i = now.findIndex((x, j) => j > 0 && !Object.is(x, was[j])); return [`${at}[${i - 1}]`, swap(was[i], now[i])]; }
    if (v instanceof Map || v instanceof Set) return [at, `its entries, ${v instanceof Map ? was.length / 2 : was.length} → ${v.size}`];
    const keys = (xs: unknown[]) => xs.filter((_, i) => i % 2 === 0) as string[], before = keys(was), after = keys(now);
    const gone = before.find(k => !after.includes(k)); if (gone !== undefined) return [`${at}.${gone}`, "deleted"];
    const k = after.find(k => !before.includes(k) || !Object.is(now[after.indexOf(k) * 2 + 1], was[before.indexOf(k) * 2 + 1]))!;
    return [`${at}.${k}`, before.includes(k) ? swap(was[before.indexOf(k) * 2 + 1], now[after.indexOf(k) * 2 + 1]) : "added"];
  }
  return undefined;
}
/** The callees whose check met its bound, told once each. */
const cutSaid = new Set<string>();
/** What each argument is given (in place in `args`), and in a development build what it held before the call. A list or
 *  a record written at the call ("l") is the call's own, and so is every list or record written in it (the sixth
 *  review's N6-3: `send({ rows: todos, opts: {} })`, whose callee fills in `opts`, was refused in development and ran in
 *  production): of it only what it holds of a store is read — each store's plain value, where it was met. */
/** R10-3 (2026-12-05): a spread argument's items (`f(...xs)`) are each lent as the list is — the compiler's `k*` is the
 *  letter `k` for every argument from the spread's place on. */
const spreadKinds = (kinds: string, n: number): string => kinds.endsWith("*") ? kinds.slice(0, -2) + kinds[kinds.length - 2].repeat(Math.max(0, n - (kinds.length - 2))) : kinds;
/** Part A of the honest-words round (2026-12-01): "o", a `let` local the handler made to be filled — a list or a record
 *  written where it is declared (`let v = [...xs]`, `{ ...st }`) or a list's copy (`xs.slice()`), and never written
 *  again (the compiler's): what the development guard's message prints, `let v = [...xs]; f(v); xs := v`. It is the
 *  handler's own, so it is given as itself — what the callee changes of it is what the next write reads — and what it
 *  holds of a store is put in it, in place, as its own copy (`plainOf`), so a change to a row is the local's too. No
 *  development check: nothing in it is the state's. A value that is not such a container (a store, a class's
 *  instance) is lent as "e" is. */
function ownIn(v: unknown, seen: Map<object, unknown>): boolean {
  if (v === null || typeof v !== "object" || isStore(v)) return false;
  if (Array.isArray(v)) { seen.set(v, v); for (let i = 0; i < v.length; i++) { const x = v[i], y = plainOf(x, seen); if (y !== x) v[i] = y; } return true; }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return false;
  seen.set(v, v);
  for (const k of Object.keys(v)) { const d = Object.getOwnPropertyDescriptor(v, k); if (!d || !("value" in d) || !d.writable) continue; const y = plainOf(d.value, seen); if (y !== d.value) (v as Record<string, unknown>)[k] = y; }
  return true;
}
function lendArgs(kinds: string, args: unknown[]): [number, Shots][] {
  const seen = new Map<object, unknown>(), found: [object, string][][] = [], own: boolean[] = [];
  for (let i = 0; i < kinds.length && i < args.length; i++) { let k = kinds[i]; if (k === "o") { if (ownIn(args[i], seen)) { own[i] = true; continue; } k = "e"; } if (k === "s" || k === "e" || k === "l") { const f: [object, string][] = []; args[i] = plainOf(args[i], seen, DEV && k === "l" ? f : undefined); found[i] = f; } }
  if (!DEV) return [];
  const shots: [number, Shots][] = [];
  for (let i = 0; i < kinds.length && i < args.length; i++) {
    if (kinds[i] === "-" || own[i] || args[i] === null || typeof args[i] !== "object") continue;
    const s: Shots = { shot: new Map(), cut: false }, budget = { n: LENT_NODES };
    if (kinds[i] === "l") for (const [v, at] of found[i] ?? []) shoot(v, at, s, budget, 0);
    else shoot(args[i], "", s, budget, 0);
    if (s.shot.size || s.cut) shots.push([i, s]);
  }
  return shots;
}
/** After the call: the first change to what an argument was lent is put back and refused (MO-10i). `method`: a method's
 *  — no .d.rx row of its own to mark `draft`. `given`: what the callee was given, where it is not its arguments (a list
 *  method's callback is given the list's rows). */
function lendChecked(to: string, kinds: string, shots: [number, Shots][], method: boolean, given?: string, note = ""): void {
  for (const [i, s] of shots) {
    const c = changed(s.shot);
    if (c === undefined) { if (s.cut && !cutSaid.has(to)) { cutSaid.add(to); console.warn(`${to}(…) was lent a value larger than a development build checks (${LENT_DEPTH} levels, ${LENT_NODES} entries): a change it makes in place below that is not seen, and would be lost (MO-10i)`); } if ("sed".includes(kinds[i]) && !getOwner()) keep(s.shot.keys().next().value, to, i, kinds[i]); continue; }   // N12-2: a call made where nothing is owned (a handler, an action, a timer) is read again after the page's next events; one made where a component or a computation is made gives a library what it makes its own state of (an \`instantiates\` hook's first value, a class's)
    for (const [, x] of shots) restore(x.shot);
    const what = `${to}(…) changed what it was given — ${given ?? `its ${ordinal(i)} argument`}${c[0] ? `, at ${c[0]}` : ""} (${c[1]})`;
    const declare = method ? "" : `, or declare that parameter \`draft\` in its .d.rx (\`export fn ${to}(draft list: …)\`) and call it in a write's updater`;
    throw new Error(kinds[i] === "s"
      ? `${what}: the value of a source (or a prop), which changes only by a write, \`:=\` — Solid drops a change made in place (STORE_WRITE_OUTSIDE_SETTER), so it would be lost. If ${to} is meant to change it, give it a copy and write what it made (\`let v = [...xs]; ${to}(v); xs := v\`)${declare} (MO-10i)${note}`
      : kinds[i] === "d"
        ? `${what}: a copy of a draft, so the change would be lost. If ${to} is meant to change the draft in place, declare that parameter \`draft\` in its .d.rx (\`export fn ${to}(draft list: …)\`), and it is given the draft itself; if it needs a value of its own to change, pass one (\`${to}([...d.items])\`). (MO-10i)`
        : `${what}: a value made from the program's state (an equation's, a row of a source, or a list or a record that holds one), which changes only by a write, \`:=\` — a change made in place is lost, or changes what an equation answers behind its back. If ${to} is meant to change it, give it a copy and write what it made (\`let v = [...xs]; ${to}(v); xs := v\`)${declare} (MO-10i)${note}`);
  }
}
function lentCall(f: (...xs: unknown[]) => unknown, to: string, kinds: string, ...args: unknown[]): unknown {
  kinds = spreadKinds(kinds, args.length);
  const shots = lendArgs(kinds, args);
  if (!DEV || !shots.length) return f(...args);
  const r = f(...args);
  lendChecked(to, kinds, shots, false, undefined, pureOf(f));
  return r;
}
/** SV-7a (2026-12-03): `new C(…)` of a class a JavaScript import gives — its constructor is lent what it is given, as a
 *  JS fn is (what it keeps is the plain value it was given, made again when what it was made from changes) */
function lentNew(c: new (...xs: unknown[]) => unknown, to: string, kinds: string, ...args: unknown[]): unknown {
  kinds = spreadKinds(kinds, args.length);
  const shots = lendArgs(kinds, args);
  const r = new c(...args);
  if (DEV && shots.length) lendChecked(to, kinds, shots, false);
  return r;
}
/** N5-1: a method of an object, `o.m(…)` (`how` has "?": `o?.m(…)`; `key` may be computed, `fns[i](…)`). `how` has "v"
 *  where the receiver may be a value of the state: a primitive, a list, a plain record or a store is the language's own
 *  (`xs.indexOf(row)`, `s.includes(q)`), and what its method is given is given as it is; any other object is
 *  JavaScript's. */
function lentOn(o: any, key: string | number, how: string, to: string, kinds: string, ...args: unknown[]): unknown {
  kinds = spreadKinds(kinds, args.length);
  if (o == null && how.includes("?")) return undefined;
  const f = o[key];
  if (how.includes("v") && (o === null || typeof o !== "object" || Array.isArray(o) || isStore(o) || Object.getPrototypeOf(o) === Object.prototype || Object.getPrototypeOf(o) === null)) return f.apply(o, args);
  const shots = lendArgs(kinds, args);
  const r = f.apply(o, args);
  if (DEV && shots.length) lendChecked(to, kinds, shots, true);
  return r;
}
/** MO-10i (2026-12-01, the sixth review's N6-2): a JavaScript function used as a value — given to a `.rx` fn, a `.rx`
 *  component's prop, kept in a name, picked by `?:` — is lent what it is called with, wherever it is called from: what it
 *  is given is given as Solid's plain value, in both builds, and in a development build what it holds of a store is read
 *  before and after (as a list or a record written at a call is, "l": the callee's own values are not the state's). The
 *  same function is lent by the same function (a listener added with it is removed with it). */
const lentFns = new WeakMap<object, unknown>();
function lendFn<T>(f: T, to: string): T {
  if (typeof f !== "function") return f;
  const had = lentFns.get(f); if (had !== undefined) return had as T;
  const g = function (this: unknown, ...args: unknown[]): unknown {
    const kinds = "l".repeat(args.length), shots = lendArgs(kinds, args);
    const r = (f as (...xs: unknown[]) => unknown).apply(this, args);
    if (DEV && shots.length) lendChecked(to, kinds, shots, false);
    return r;
  };
  lentFns.set(f, g); lentFns.set(g, g);
  return g as T;
}
/** N6-2: a list's own method given a JavaScript function (`kinds` has "f" at its place: `todos.map(format)`,
 *  `rows.forEach(save)`, `xs.toSorted(byDate)`): the method runs on the list as it is — what it answers holds the list's
 *  own rows — and the function is given, for each row of the list (and for the list), its plain value, made once for
 *  the call (`plainOf`: `deep` of the store, which reads all of it). In a development build the plain rows are read
 *  before and after, as an argument is. A receiver that is no list is JavaScript's, and the function is lent as a value
 *  (`lendFn`). */
function lendEach(o: any, key: string, how: string, to: string, kinds: string, ...args: unknown[]): unknown {
  kinds = spreadKinds(kinds, args.length);
  if (o == null && how.includes("?")) return undefined;
  const m = o[key];
  if (!(Array.isArray(o) || isStore(o))) { for (let i = 0; i < kinds.length && i < args.length; i++) if (kinds[i] === "f") args[i] = lendFn(args[i], to); return m.apply(o, args); }
  const plain = plainOf(o, new Map()) as unknown[], rows = new Map<unknown, unknown>([[o, plain]]);
  if (plain !== o) for (let i = 0; i < plain.length; i++) { const x = o[i]; if (x !== plain[i] && x !== null && typeof x === "object") rows.set(x, plain[i]); }
  for (let i = 0; i < kinds.length && i < args.length; i++) {
    const f = args[i]; if (kinds[i] !== "f" || typeof f !== "function") continue;
    args[i] = function (this: unknown, ...a: unknown[]): unknown { for (let j = 0; j < a.length; j++) { const x = a[j]; if (x !== null && typeof x === "object" && rows.has(x)) a[j] = rows.get(x); } return (f as (...xs: unknown[]) => unknown).apply(this, a); };
  }
  if (!DEV) return m.apply(o, args);
  const s: Shots = { shot: new Map(), cut: false }; shoot(plain, "", s, { n: LENT_NODES }, 0);
  const r = m.apply(o, args);
  lendChecked(to, "e", [[0, s]], false, "the rows it was called with");
  return r;
}
/** 06 ST-4d, where only a run can know it (2026-11-24): in a development build (Solid's `DEV`), the rows a keyed list is
 *  given are read for two with one key, and the list is named on the console — once for a list and a key. The checker
 *  refuses rows written out with one key (`DUPLICATE_KEY`, bin S); a key a click or an answer computes is the data's, and
 *  Solid's own development build says nothing of it: the list then shows one row's state for both, or drops one.
 *  Reported, not refused: the program goes on as its production build does (a keyed answer from a backend is not the
 *  program's to make unique), and the report is the one place it is said. */
const reportedKeys = new Set<string>();
function oneKeyEach(name: string, key: string | undefined, rows: unknown): void {
  if (!DEV || key === undefined || !Array.isArray(rows)) return;
  const seen = new Set<unknown>();
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    const k = (row as Record<string, unknown>)[key]; if (k === undefined || k === null) continue;
    if (!seen.has(k)) { seen.add(k); continue; }
    const id = `${name}\0${key}\0${String(k)}`; if (reportedKeys.has(id)) return; reportedKeys.add(id);
    console.error(`DUPLICATE_KEY [ST-4d] ${name} is keyed by ${key}, and two of the rows it was given have ${key}: ${JSON.stringify(k)} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. These keys were computed as the program ran (the checker refuses rows written out with one key): give each row its own key where the rows are made. (Reported in a development build only.)`);
    return;
  }
}
/** MO-8c, CP-4c: a development build's word, once an import, on a call of `./api` that nothing answers — the app was given no `api`. */
const unanswered = new Set<string>();
function noApi(name: string) {
  if (unanswered.has(name)) return; unanswered.add(name);
  console.error(`[reactivescript] ${name}(…), imported from "./api", will never answer: "./api" is the app's injected API, not a file (a ./api.js or ./api.ts beside the module is not read), and this app was given none. Give it one, createApp({ api: { ${name} } }) (a whole module: import * as api from "./api.js"; createApp({ api })), or import a module of your own by another spelling, "./api.js" for one.`);
}
/** RG-4c: the question "was a view given" being asked, if one is: shared by every copy of the runtime on the page. */
let ask0: { on: { owner: unknown } | null } | undefined;
const askOf = (): { on: { owner: unknown } | null } => ask0 ??= ((globalThis as any)[Symbol.for("rx.ask")] ??= { on: null });
/** A view that is written: made where it is read. While it is only asked for (by the computation that asks: a memo of
 *  a JavaScript host in between holds what it reads, so there it is made) it answers its own maker, which says that it
 *  was given and makes nothing — and which JavaScript that keeps what it read (`cached ??= props.children`) can show
 *  later: a function is a child, made where it is shown. A JavaScript host that gives an .rx component a view it would
 *  rather not have made to answer offers it so: `get icon() { return slot(() => <Icon />) }`. */
export function slot<T>(make: () => T): T {
  const ASK = askOf(), a = ASK.on; if (!a) return make();
  ASK.on = null;
  try { return getOwner() !== a.owner ? make() : make as T; } finally { ASK.on = a; }
}
/** C-3c: where the breaker says its error — the page's `error` event, as an uncaught error is reported (what an app's
 *  error monitoring listens to, and the console). Nothing is thrown: a throw in Solid's effect phase is the effect's own
 *  failure, a boundary's to show, and the run that was not made has none. */
const loopSaid = (e: Error): void => { if (typeof reportError === "function") reportError(e); else console.error(e); };
/** 09 MO-15a: what the development checks of a row's words read, and where they say a false one. */
const WORD_HOST: WordHost = { dev: !!DEV, owned: () => getOwner() !== null, tracking: () => getObserver() !== null, said: loopSaid, store: isStore, untrack, observer: getObserver, owner: getOwner, disposed: o => isDisposed(o as any), root: f => createRoot(dispose => { try { return f(); } finally { dispose(); } }), cleanup: f => { onCleanup(f); } };
// ---------------------------------------------------------------- the app, and the helpers compiled modules import
// 11 CP-4b (2026-12-02, the runtime study's step 1): a compiled module imports each helper it calls by name
// (`import { source as rt$source } from "@reactivescript/runtime"`), and is handed the app — `main(__app)`,
// `module(__app)` — only for what is the app's own: its module instances (09 MO-1b; an app is a request on the server),
// its prelude (`prelude(app)`), the requests one arguments' question stands on (SF-2b), its declared error classes, where an
// action's panic is put (`asyncError`), its options and the dev server's handle. The helpers that read them take the
// app first (`action(__app, gen)`); the others read nothing of it. What is keyed by an accessor or a flight (a question's
// truth and reset, a store's accessor, the hoisted awaits an equation claimed) is keyed by an object only one app made,
// so it is the runtime's, as `roots` and `copiedFrom` are.
const resetOf = new WeakMap<Acc, () => void>();                             // ST-5: a question source's write, dropped by its own `refresh` (AC-4)
const truthOf = new WeakMap<Acc, Acc>();                                    // an optimistic signal-form source: its guess layer -> its question
const storeAccs = new WeakSet<object>();
const hoistedOf = new WeakMap<Acc, Acc[]>();
/** The equation being computed (its name), while it is: the flights it asks are its own (`lastKey`, what `refresh`
 *  forgets). Set and restored around a synchronous call, so one at a time whatever the apps. */
let currentEq: string | null = null;
const named = <T extends (...a: any[]) => unknown>(name: string | null, fn: T): T => (name ? ((...a: unknown[]) => { const was = currentEq; currentEq = name; try { return fn(...a); } finally { currentEq = was; } }) as T : fn);
// During hydration Solid runs a compute under `subFetch` to learn its inputs, with `fetch` and `Promise` mocked, and keeps
// the server's answer (SV-3b). A flight asked there is that trace, not a question: it is not registered.
const tracing = () => { let ran = false; new Promise(() => { ran = true; }); return !ran; };
const flight = (app: App, key: string) => { if (tracing()) return new Flight(key); let f = app.flights.get(key); if (!f) { f = new Flight(key); app.flights.set(key, f); } if (currentEq) app.lastKey.set(currentEq, key); return f; };
// SF-2b: one request per arguments while it stands: the last computation that asked it takes the answer with it
const askers = new WeakMap<Flight, number>();
const asked = (app: App, key: string, f: Flight) => {
  askers.set(f, (askers.get(f) ?? 0) + 1);
  onCleanup(() => queueMicrotask(() => { const n = askers.get(f)! - 1; askers.set(f, n); if (n === 0 && app.flights.get(key) === f) app.flights.delete(key); }));
  return f;
};
/** 11 CP-4b (2026-12-02): Solid's `hydrate`, as a build that hydrates hands it on — its `main`'s module registers it
 *  (ref/compile/jsx.ts `HYDRATES`, the crate's `lower_view`) — so that a client-only build, whose views are lowered
 *  without hydration, ships `render` alone: `mount` names no `hydrate` of its own. */
let hydrateWith: ((view: () => unknown, root: unknown) => unknown) | null = null;
export function hydrates(h: (view: never, root: never) => unknown): void { hydrateWith = h as typeof hydrateWith; }
const hydrateOf = () => hydrateWith ?? (() => { throw new Error("mount(view, true): a client-only build does not hydrate"); });
type Ctx = { name: string; ctx: ReturnType<typeof createContext<Entry | undefined>>; dflt: (() => unknown) | null; owner: ReturnType<typeof getOwner>; dv: Entry | null };

function makeApp(opts: { root: any; api?: Record<string, (...a: any[]) => unknown>; conformance?: boolean; /** C-3c: how many times one effect's apply may run in one turn of the page (1000) */ effectLoopLimit?: number }) {
  loopLimit(opts?.effectLoopLimit);
  const modules = new Map<unknown, Record<string, unknown>>();
  const log: string[] = [];
  const app = {
    root: opts.root,
    opts,
    log, flights: new Map<string, Flight>(), lastKey: new Map<string, string>(), asyncError: null as unknown,
    /** 09 MO-1b: the app's instance of each module, by its factory's key */
    modules,
    /** 14 DEV-2, DEV-3: keys, and hot replacement's carry; DEV-3: the hot boundary's handle on this app (`hot`) */
    hot: (DEV ? devOf(modules) : undefined) as ReturnType<typeof devOf>,   // (production: none; what reads it is behind DEV)
    // An equation's hoisted awaits, re-asked with it by `refresh`. They are emitted just before the equation and claimed
    // by its accessor when it registers, so a refresh reaches only its own instance's (never a disposed mount's).
    hoistedBy: new Map<string, Acc[]>(),
    registry: new Map<string, Entry[]>(),
    jsErrors: new Map<string, unknown>(),   // MO-8: one class per declared JS error, per app
    serverSeq: 0, classSeq: 0,
    /** Mount `view` on the root: build it, or (SV-3) adopt the page the server streamed into it. */
    mount(view: () => unknown, hydrating = false) { return hydrating ? hydrateOf()(view, app.root) : render(view as never, app.root); },
    /** the prelude, made when a module first asks for it (`prelude`) */
    B: undefined as Record<string, any> | undefined,
  };
  return app;
}
export type App = ReturnType<typeof makeApp>;
/** The app's prelude: what `import pure { … } from "./prelude"` and the built-in names refer to. 11 CP-4b (2026-12-02):
 *  made when a module first asks (`const __B = rt$prelude(__app)`, printed only in a module that reads it), so that a
 *  program that reads none ships none of it — `fetch` and the flights behind it. */
export function prelude(app: App): Record<string, any> {
  const opts = app.opts, log = app.log;
  return app.B ??= {
    len: (x: unknown) => (Array.isArray(x) || typeof x === "string") ? x.length : (typeof x === "object" && x) ? Object.keys(x).length : 0,
    str: (x: unknown) => fmt(x),
    map: (xs: unknown[], f: (x: unknown, i: number) => unknown) => xs.map(f),
    filter: (xs: unknown[], f: (x: unknown) => unknown) => xs.filter(f),
    sum: (xs: number[]) => xs.reduce((a, b) => a + b, 0),
    every: (xs: unknown[], f: (x: unknown) => unknown) => xs.every(f),
    indexOf: (xs: unknown[], f: (x: unknown) => unknown) => xs.findIndex(f),
    fail: (msg: string) => { throw Object.assign(new Error(msg), { panic: true }); },   // R-f-3: a JS throw — a panic, not in the failure row
    fetch: (key: string) => opts.api?.fetch ? opts.api.fetch(key) : flight(app, String(key)),
    log: (...a: unknown[]) => { const said = a.map(fmt); if (opts.conformance) log.push(`log(${said.join(", ")})`); else if (DEV) console.log(...said); },   // CP-4c: a development build prints it; a runner reads `app.log`
  };
}

/** MO-8: a class `api.d.rx` declares as an error: the real module's, or (in the harness) a stand-in `C(message)`. */
const $jsError = (app: App, name: string) => app.jsErrors.get(name) ?? (app.jsErrors.set(name, (app.opts.api?.[name] as unknown) ?? errorClass(name, ["message"], (m?: unknown) => m ?? name, `${name}#${app.classSeq++}`)), app.jsErrors.get(name));
/** `import pure { f } from "./api"`: every function is a flight keyed by its name and formatted arguments. */
const $api = (app: App, name: string) => app.opts.api ? (app.opts.api[name] ?? (() => { throw new Error(`./api has no ${name}`); })) : (...a: unknown[]) => { if (DEV && !app.opts.conformance) noApi(name); return flight(app, `${name}:${a.map(fmt).join(",")}`); };
/** MO-10: the scenario prelude's `./prims` — Solid primitives, as a library writes them (`ref/compile/prims-solid.ts`). */
const $prim = (name: string) => primsSolid({ createSignal: createSignal as any, createMemo: createMemo as any })[name] ?? (() => { throw new Error(`./prims has no ${name}`); });

// ---- the scenario harness's view of names (handler rows reach any live binding by name) ----
// (only a conformance app has that view: the table keeps every binding of every instance, so an app has none)
function $reg(app: App, name: string, e: Entry) {
  if (app.opts.conformance) { let l = app.registry.get(name); if (!l) app.registry.set(name, (l = [])); l.push(e); }
  const h = app.hoistedBy.get(name); if (h) { if (e.get) hoistedOf.set(e.get, h); app.hoistedBy.delete(name); }
}
/** SV-5a: a JS module's error class, declared in its `.d.rx`: `id` is that declaration (as rt-server.ts). */
// the fields an error class's declaration names are the server's to choose (SV-5a): nothing to do with them here
function $jsClass<T>(_app: App, C: T, id: string, _fields?: string[]): T { if (!jsClassIds.has(C as object)) { jsClassIds.set(C as object, id); if (!jsClassById.has(id)) jsClassById.set(id, C as object); } return C; }
function $lookup(app: App, name: string): Entry { const l = app.registry.get(name); if (!l?.length) throw new Error(`unbound ${name}`); for (let i = l.length - 1; i >= 0; i--) if (l[i].w) return l[i]; return l[l.length - 1]; }
function $dget(app: App, name: string, live = false, own?: unknown) { if (own !== undefined && !app.registry.get(name)?.length) return own; const e = $lookup(app, name); return e.get ? (live ? e.get() : $snapshot(e.get)) : e.value; }   // live: inside a probe (R-12), the read itself
function $dset(app: App, name: string, keys: (string | number)[], v: unknown, guess = false) { const w = $lookup(app, name).w; if (!w) throw new Error(`W-1: write to non-source ${name}`); if (guess) w.guess(v, keys); else if (keys.length) w.path(keys, v); else w.set(v); }

// ---- declarations ----
/** `source x := e`: atomic → a signal; structured → a store behind a signal slot, so the root can be replaced (ST-1, ST-2a). */
/** With a guess written to it (AC-3), the writable is the truth and an optimistic layer derives from it: plain writes
 *  go to the truth, guesses to the layer, and each guess ends when its action's hold commits, showing the truth then. */
/** ST-4a: `source xs key id := …` — a new value written to it is reconciled by its key: a row whose key is kept
 *  keeps its identity (and what is declared in its row's region), wherever the new list puts it. */
function $source(name: string, init: unknown, guessed = false, key?: string): [Acc, Writer] { const [g, w] = source0(name, init, guessed, key); return [g, gate(w)]; }   // AC-1l: every write judged by the run that makes it
/** ST-1, ST-2a: a source that holds a record or a list: a store behind a signal slot, so the root can be replaced. */
function storeOf(name: string, init: unknown, key: string | undefined): [Acc, Writer] {
  let [store, setStore] = createStore(init as any); rooted(store as object); if (key === undefined) byPosition.add(store as object); const [get, set] = createSignal<unknown>(store);
  // W-1a (re-check 15's F-C): a root held elsewhere is left as it is; the source moves to a store whose root is a copy
  const move = () => { if (key !== undefined || !held.has(store as object)) return; [store, setStore] = createStore((Array.isArray(store) ? [...store] : { ...store }) as any); rooted(store as object); if (key === undefined) byPosition.add(store as object); };
  // ST-4a with a held root: the rows a key keeps are written where they are (what holds them sees it, as the interpreter's
  // reconcile does), and the source moves to a root of its own that holds those same rows
  const keyedMove = (v: unknown): boolean => {
    if (!Array.isArray(v) || !Array.isArray(store)) return false;
    const old = store as any[], at = new Map<unknown, number>();
    old.forEach((r, i) => { const k = r !== null && typeof r === "object" ? r[key!] : undefined; if (k !== undefined && !at.has(k)) at.set(k, i); });
    const kept = v.map(e => { const k = e !== null && typeof e === "object" && !Array.isArray(e) ? (e as any)[key!] : undefined; const i = k === undefined ? undefined : at.get(k); if (i !== undefined) at.delete(k); return i; });
    setStore((d: any) => { kept.forEach((i, j) => { if (i !== undefined) (reconcile as any)(v[j], key)(d[i]); }); });
    [store, setStore] = createStore(v.map((e, j) => kept[j] !== undefined ? old[kept[j]!] : e) as any); rooted(store as object);
    return true;
  };
  const heldKeyed = () => key !== undefined && held.has(store as object);
  const keyedEdit = (f: (d: unknown) => unknown) => { let r: unknown; setStore(((d: unknown) => { r = f(d); }) as any); if (r !== undefined && r !== null && typeof r === "object" && !isStore(r)) keyedMove(r); };
  const w: Writer = {
    // (ST-4d in development: the rows an updater answers, or leaves in its draft, and the rows a write gives)
    set: rootSet(() => store, set as never,
      v => { oneKeyEach(name, key, v); if (heldKeyed() && keyedMove(v)) return; setStore(key !== undefined ? (reconcile as any)(v, key) as any : () => v as any); },
      f => heldKeyed() ? keyedEdit(f) : setStore((key !== undefined ? (d: unknown) => { const r = f(d); if (DEV) oneKeyEach(name, key, r === undefined ? d : r); if (r === undefined || r === d || typeof r !== "object" || r === null) return r; (reconcile as any)(r, key)(d); } : f) as any), move),   // ST-4a: what an updater answers is reconciled by the key, as a written value is
    path: pathWrite(f => setStore(f as any)),
    guess: () => { throw new Error("a guess on a := source that the compiler did not mark as guessed"); },
  };
  return [get, w];
}
const atomicOnly = { path: () => { throw new Error("a path write to an atomic source"); }, guess: () => { throw new Error("a guess on a := source that the compiler did not mark as guessed"); } };
/** 11 CP-4b (2026-12-02, the runtime study's step 2): what `source` makes, where the compiler knows it from the first
 *  value as written in a production build, so that a program imports only the primitives its sources need — a store
 *  engine only where a source holds a record or a list. `signalSource`: a primitive literal, no guess, no key (a signal,
 *  as `source` makes of it); `storeSource`: a list or record literal, no guess (a store behind a signal slot, as
 *  `source`). Anything else, a guess, and a development build (whose carried value may be of another shape, 14 DEV-3c)
 *  is `source`. */
function $signalSource(_name: string, init: unknown): [Acc, Writer] { const [get, set] = createSignal<unknown>(init); return [get as Acc, gate({ set: set as (v: unknown) => void, ...atomicOnly })]; }   // (a primitive written out is not a function: `signalOf`'s box is not needed)
function $storeSource(name: string, init: unknown, key?: string): [Acc, Writer] { oneKeyEach(name, key, init); leaves(init); const [g, w] = storeOf(name, init, key); return [g, gate(w)]; }
function source0(name: string, init: unknown, guessed = false, key?: string): [Acc, Writer] {
  init = seeded(init);                                                // 14 DEV-3c: a value carried across a hot replacement
  oneKeyEach(name, key, init);
  if (plainData(leaves(init))) {
    const [get, w] = storeOf(name, init, key);
    if (guessed) {                                                    // createOptimisticStore(() => truth) over createStore(v)
      const [view, setView] = (createOptimisticStore as any)(() => get(), Array.isArray(init) ? [] : {}); rooted(view); if (key === undefined) byPosition.add(view);
      const acc = () => view; storeAccs.add(acc);
      return [acc, { ...w, guess: guessInto(setView) }];
    }
    return [get, w];
  }
  const made = init !== null && typeof init === "object" && !plainData(init);   // K-1: an object JavaScript made, written by path (heldPath)
  const [get, set] = made ? createSignal<unknown>(init, { equals: false }) as unknown as [Acc, (v: unknown) => void] : signalOf(init);
  if (guessed) {                                                      // createOptimistic(() => truth()) over createSignal(v)
    const [view, setGuess] = createOptimistic(() => get());
    return [view as Acc, { set: set as (v: unknown) => void, path: () => { throw new Error("a path write to an atomic source"); }, guess: setGuess as any }];
  }
  return [get, { set: set as (v: unknown) => void, path: made ? heldPath(get, set) : () => { throw new Error("a path write to an atomic source"); }, guess: () => { throw new Error("a guess on a := source that the compiler did not mark as guessed"); } }];
}
type Mode = { optimistic: boolean; structured: boolean; derived?: boolean; record?: boolean; plain?: boolean };
/** `source x = e` (ST-5): createSignal(fn); with a guess written to it, a createOptimistic layer over that truth (AC-3);
 *  written or probed by path, createStore(fn, {}) whose derive writes its draft. */
function $question(name: string, compute: (prev: unknown) => unknown, opts: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] { const [g, w] = question0(name, compute, opts, mode, key); return [g, gate(w)]; }   // AC-1l
/** The parts every kind of question source begins with (ST-5, AC-3). */
function qHead(name: string, compute: (prev: unknown) => unknown, opts0: { loadingValue?: unknown } | undefined, mode: Mode, key?: string) {
  const opts = seededQuestion(opts0, mode.structured);                      // 14 DEV-3c: a carried answer, shown while it asks again
  const fn = named(name, compute);
  const land = (draft: any, v: unknown) => { oneKeyEach(name, key, v); return landDraft(draft, v, key); };   // ST-4d in development: a keyed answer's rows
  const derive = (draft: any) => { const r = fn(draft); if (r instanceof Flight || r instanceof Promise) return (async () => land(draft, r instanceof Flight ? await r.first : await r))(); return land(draft, r); };
  const seed = () => key && !mode.record ? [] : {};
  return { opts, fn, derive, seed };
}
function qLayered(name: string, compute: (prev: unknown) => unknown, opts0: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const { opts, fn, derive, seed } = qHead(name, compute, opts0, mode, key); void opts; void fn; void derive; void seed;
  const [truth, setTruth] = (createStore as any)(derive, seed(), key ? { key } : undefined); rooted(truth);
  const tacc = () => truth; storeAccs.add(tacc);
  const [view, setView] = (createOptimisticStore as any)(() => truth, seed(), key ? { key } : undefined); rooted(view);
  const get = () => view; storeAccs.add(get); truthOf.set(get, tacc);   // AC-4: `refresh x` re-asks the truth
  return [get, { set: v => setTruth((d: any) => typeof v === "function" ? (v as (x: unknown) => unknown)(d) : v), path: pathWrite(setTruth), guess: guessInto(setView) }];
}
function qGuessedStore(name: string, compute: (prev: unknown) => unknown, opts0: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const { opts, fn, derive, seed } = qHead(name, compute, opts0, mode, key); void opts; void fn; void derive; void seed;
  const [store, setStore] = (createOptimisticStore as any)(derive, seed(), key ? { key } : undefined); rooted(store);
  const get = () => store; storeAccs.add(get);
  const plain = () => { throw new Error("a plain write to an equation"); };
  return [get, { set: plain, path: plain, guess: guessInto(setStore) }];
}
function qDerived(name: string, compute: (prev: unknown) => unknown, opts0: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const { opts, fn, derive, seed } = qHead(name, compute, opts0, mode, key); void opts; void fn; void derive; void seed;
  const plain = () => { throw new Error("a plain write to an equation"); };
  const [get, setGuess] = createOptimistic(fn as any, opts as any);
  return [get as Acc, { set: plain, path: plain, guess: setGuess as any }];
}
function qGuessed(name: string, compute: (prev: unknown) => unknown, opts0: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const { opts, fn, derive, seed } = qHead(name, compute, opts0, mode, key); void opts; void fn; void derive; void seed;
  const st = standing(fn);                                         // ST-5: a write stands until the question's value changes
  const [truth, setTruth0] = createSignal(st.compute as any, opts as any);
  const setTruth = (v: unknown) => { st.wrote(); return (setTruth0 as any)(v); };
  const [get, setGuess] = createOptimistic(() => truth());
  truthOf.set(get as Acc, truth as Acc);                            // AC-4: `refresh x` re-asks the truth, not the guess layer over it
  resetOf.set(get as Acc, st.reset);
  return [get, { set: setTruth as any, path: () => { throw new Error("optimistic path writes are not lowered yet"); }, guess: setGuess as any }];
}
function qStore(name: string, compute: (prev: unknown) => unknown, opts0: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const { opts, fn, derive, seed } = qHead(name, compute, opts0, mode, key); void opts; void fn; void derive; void seed;
  const [store, setStore] = (createStore as any)(async (draft: Record<string, unknown>) => { const r = fn(draft); const v = r instanceof Flight ? await r.first : await r; if (v && typeof v === "object") { for (const k of Object.keys(draft)) if (!(k in (v as object))) delete draft[k]; Object.assign(draft, leaves(v)); } }, {}); rooted(store); rooted(store);
  const get = () => store; storeAccs.add(get);
  return [get, { set: () => { throw new Error("a root write to a derived store is not lowered yet"); }, path: (keys, v) => setStore((d: any) => { let o = d; for (const k of keys.slice(0, -1)) o = o[k]; const last = keys[keys.length - 1]; o[last] = typeof v === "function" ? (v as (x: unknown) => unknown)(o[last]) : v; }), guess: () => { throw new Error("optimistic over a structured question source is not lowered yet"); } }];
}
function qSignal(name: string, compute: (prev: unknown) => unknown, opts0: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const { opts, fn, derive, seed } = qHead(name, compute, opts0, mode, key); void opts; void fn; void derive; void seed;
  const st = standing(fn);                                           // ST-5: a write stands until the question's value changes
  const [get, set0] = createSignal(st.compute as any, opts as any);
  const set = (v: unknown) => { st.wrote(); return (set0 as any)(v); };
  resetOf.set(get as Acc, st.reset);
  return [get, { set: set as any, path: () => { throw new Error("a path write to an atomic source"); }, guess: () => { throw new Error("GUESS_NO_QUESTION"); } }];
}
function question0(name: string, compute: (prev: unknown) => unknown, opts: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const q = mode.optimistic && mode.structured && mode.plain && !mode.derived ? qLayered : mode.optimistic && mode.structured ? qGuessedStore : mode.optimistic && mode.derived ? qDerived : mode.optimistic ? qGuessed : mode.structured ? qStore : qSignal;
  return q(name, compute, opts, mode, key);
}
/** 11 CP-4b (2026-12-02, step 2): a question source of the kind the compiler knows from its flags (`mode`), as
 *  `question` would make it, so that a program imports only that kind's primitives (`question` keeps choosing). */
function $questionLayered(n: string, c: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, m: Mode, k?: string): [Acc, Writer] { const [g, w] = qLayered(n, c, o, m, k); return [g, gate(w)]; }
function $questionGuessedStore(n: string, c: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, m: Mode, k?: string): [Acc, Writer] { const [g, w] = qGuessedStore(n, c, o, m, k); return [g, gate(w)]; }
function $questionDerived(n: string, c: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, m: Mode, k?: string): [Acc, Writer] { const [g, w] = qDerived(n, c, o, m, k); return [g, gate(w)]; }
function $questionGuessed(n: string, c: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, m: Mode, k?: string): [Acc, Writer] { const [g, w] = qGuessed(n, c, o, m, k); return [g, gate(w)]; }
function $questionStore(n: string, c: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, m: Mode, k?: string): [Acc, Writer] { const [g, w] = qStore(n, c, o, m, k); return [g, gate(w)]; }
function $questionSignal(n: string, c: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, m: Mode, k?: string): [Acc, Writer] { const [g, w] = qSignal(n, c, o, m, k); return [g, gate(w)]; }
// MO-15d: in a development build an equation is watched for the claimed \`pure\` calls it rests on, and asked again
const $memo = (name: string | null, fn: (prev: unknown) => unknown, opts?: { loadingValue?: unknown }): Acc => { if (!DEV) return createMemo(named(name, fn) as any, opts as any) as Acc; const e = equation(WORD_HOST, name, fn); const acc = createMemo(named(name, e.fn) as any, opts as any) as Acc; e.made(acc); return acc; };
/** R-f-5, MO-10f: a JS fn's record or tuple result as a value whose parts are read where they are read — a getter
 *  per part on the result (`refs`: the parts that are accessors, called) — so reading one part reads no other. */
// MO-10f: a function part is the library's method bound to its object (its `this`), the same function on every read
const $lazy = (r: any, keys: (string | number)[], refs: (string | number)[]): Acc => { const o: any = keys.length && typeof keys[0] === "number" ? [] : {}; const bound = new Map<string | number, [unknown, unknown]>(); for (const k of keys) Object.defineProperty(o, k, { get: () => { if (refs.includes(k)) return r[k](); const v = r[k]; if (typeof v !== "function") return v; let b = bound.get(k); if (!b || b[0] !== v) bound.set(k, b = [v, v.bind(r)]); return b[1]; }, enumerable: true }); return () => o; };
/** MO-10i (ruled 2026-11-22): a read of a library's draft is a copy — what `.rx` holds of a draft is never the
 *  library's own object, which it may take back when its callback returns (`copyOf`). */
const $copy = (v: unknown): unknown => copyOf(v, new Map());
/** 09 MO-15a: a JS fn whose row says a word the checkers believe — checked in a development build (words.ts) */
const $word = <T>(_app: App, f: T, name: string, row: string, words: string): T => DEV ? wordCheck(WORD_HOST, f, name, row, words) : f;   // MO-15a: checked in a development build only
const $deferred = (name: string, fn: (prev: unknown) => unknown, opts?: { loadingValue?: unknown }): Acc => createDeferred(named(name, fn) as any, opts as any) as Acc;
/** `x key k = e` (ST-4): a keyed projection. */
const $keyed = (name: string, key: string, fn: () => unknown, record = false): Acc => { const src = createMemo(named(name, () => { const rows = leaves(unkeyed(fn())); oneKeyEach(name, key, rows); return rows; }) as any); const p = createProjection(() => (src as Acc)() as any, (record ? {} : []) as any, { key } as any); rooted(p as object); const acc = () => p; storeAccs.add(acc); truthOf.set(acc, src as Acc); return acc; };   // AC-4: `refresh rows` re-asks the memo under the projection   // the answer is a memo (sync, or the tail await's); the projection reconciles it by key
/** `x = draft(pre x -> seed) { … }` (ST-3). */
const $draft = (seed: unknown, body: (d: any) => void): Acc => { const p = createProjection(body as any, seed as any); rooted(p as object); const acc = () => p; storeAccs.add(acc); return acc; };   // `affects` takes the projection (as a store's accessor)
/** `pre y` of another node (C-2): a companion memo carrying (current, previous), owned where `y` is declared. */
const $pre = (get: Acc): Acc => { const m = createMemo((st: any) => ({ cur: kept(get()), prev: st ? asItWas(st.cur) : undefined })); return () => (m() as { prev: unknown }).prev; };
const $firstPaint = (f: () => unknown) => ({ loadingValue: untrack(f) });
/** `effect (…) { … }`: compute, then apply; fires on a differing value (EF-2); an input that failed doesn't fire it (EF-2a: the failure shows where it's read), and the next answer does; a store enters whole, as a snapshot. */
function $effect(app: App, n: number, inputs: () => unknown[], apply: (p: unknown[]) => unknown, at?: EffectPlace) {
  let last: unknown[] | null = null, node: ReturnType<typeof getOwner> = null, cleanup: (() => void) | undefined;
  // EF-5: the cleanup runs before the next run of the block and when the region ends. Solid calls what the last
  // apply answered whenever an input is computed again, so a pass that fires nothing hands it back, not run.
  const undo = () => { const c = cleanup; cleanup = undefined; c?.(); };
  const ended = () => { if (!node || isDisposed(node)) undo(); };
  const numbered = applyRuns();   // AC-1l: each run's inputs say which run a callback it hands out belongs to
  const run = (vals: unknown[]) => { last = vals; numbered(vals); undo(); applying.n++; let r: unknown; try { r = apply(vals); } finally { applying.n--; } cleanup = typeof r === "function" ? r as () => void : undefined; };
  // C-3c: the apply's runs are counted in each turn of the page, in both builds. The run past the limit is not made
  // (its inputs are kept as the last received, so the run it is owed in the next turn is for what they are then)
  const stop = breaker(loopLimit(app.opts.effectLoopLimit), at, apply, sameInput, () => { if (node && !isDisposed(node) && last) run(last); }, loopSaid, !!DEV);
  createEffect((() => { node = getOwner(); return inputs().map(v => inputWhole(v)); }) as any, { effect: (vals: unknown[]) => {
    if (!last || last.length !== vals.length || !vals.every((v, i) => sameInput(v, last![i]))) { if (stop(vals, last)) last = vals; else run(vals); }
    return cleanup && ended;
  }, error: () => { last = null; } } as any);
}
/** `action f(…) { … }` (AC-1): a generator; a statement-level `await` is a hold-safe yield. */
function $action(app: App, gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>, k?: Key, fam?: Key) {
  const run = action(runs(gen, k, fam) as any) as (...a: unknown[]) => Promise<unknown>;   // AC-1l: each run's writes are its own, numbered by the action's key
  return (...a: unknown[]) => { const p = run(...a.map(x => calledWith(x))); p.catch(e => { app.asyncError = e; }); return p; };
}
/** By app, the key every handler that is an action shares (AC-1l rule (a), re-check 14's F1). */
const handlersOf = new WeakMap<App, Key>();
/** AC-1b, AC-1l: a handler that is an action — one key per closure made for rule (b) (a later run of the same closure has
 *  started), and the app's key of every such handler for rule (a) (a handler's run that started later wrote the place
 *  already): \`(e) => action(__app, function* () { … })()\`. */
function $inferred(app: App, f: (...a: unknown[]) => () => Generator<unknown, unknown, unknown>): (...a: unknown[]) => Promise<unknown> {
  const k = newKey(); let fam = handlersOf.get(app); if (!fam) handlersOf.set(app, fam = newKey());
  return (...a: unknown[]) => $action(app, f(...a), k, fam)();
}
/** \`action f(…): T { … }\` (AC-1i, B10): an action that answers at the call never waits — its body runs
 *  as a handler's, and what it answers is the call's value. A panic ends it as it ends an action (DV-2): the app's. */
function $now(app: App, fn: (...a: unknown[]) => unknown) {
  return (...a: unknown[]) => { try { return fn(...a); } catch (e) { app.asyncError = e; return undefined; } };
}
const $awaited = (_app: App, v: unknown) => v instanceof Flight ? v.first : v;
/** `x = await f() catch (e: C) => alt` (R-f-4): a matching rejection lands `alt` as the answer; others reject on. */
// R-f-4a: a rejection a `catch` takes is the await's answer — as the failure, marked; the catch's own answer is computed
// by the reader of the await (`caught`), outside it, where it reads its sources as any expression does
const $settle = (f: () => unknown, match: (err: unknown) => boolean) => { let p: unknown; try { p = f(); } catch (err) { if (err instanceof NotReadyError || !match(err)) throw err; return { __rxCaught: err }; } return p && typeof (p as Promise<unknown>).then === "function" ? (p as Promise<unknown>).then(v => v, err => { if (match(err)) return { __rxCaught: err }; throw err; }) : p; };
const $caught = (v: unknown, alt: (err: unknown) => unknown) => v !== null && typeof v === "object" && "__rxCaught" in (v as object) ? alt((v as { __rxCaught: unknown }).__rxCaught) : v;
/** CSS-2: a dynamic class with the view's scope class after it. */
const $scopedClass = (v: unknown, hash: string) => v == null || v === false || v === "" ? hash : `${v} ${hash}`;
/** R-11a: an attribute that reads ahead is a reader of its own (rt.ts `own`): one render effect per such attribute, set as
 *  Solid's spread sets one (`assign`: a class, a style, a property, an attribute). `served`: the browser leaves it to `own`. */
const $own = (userRef: unknown, ...attrs: [string, () => unknown][]) => ownAttrs<Element>(userRef, attrs, (name, f, set) => webEffect(name === "class" || name === "style" ? () => readShallow(f()) : f, set), (el, name, v, prev) => { assign(el, { [name]: v } as any, true, { [name]: prev } as any); });
const $served = (_f: () => unknown): unknown => undefined;
/** SV-7b: a client question — not asked on the server; the browser asks it once hydrated (Solid's \`ssrSource: "client"\`). */
const $clientQuestion = (o?: { loadingValue?: unknown }) => ({ ...(o ?? {}), ssrSource: "client" });
/** 12 SF-2: a server fn as the client calls it — every call a flight. Asked in reactive scope it is a question, one
 *  flight per arguments, as a JS import's; in imperative scope each call is a new request. \`fn\` is the module-level
 *  \`"use server"\` function (SF-7a): the body in place, or — once Solid's \`transformDirectives\` has made it a reference
 *  — a request to the server. */
function $serverRef(app: App, name: string, fn: (...a: unknown[]) => Promise<unknown>) {
  return (...args: unknown[]) => {
    const key = `${name}:${args.map(fmt).join(",")}`;
    const question = !!getObserver();
    if (question && app.flights.has(key)) return asked(app, key, app.flights.get(key)!);
    const fl = question ? flight(app, key) : new Flight(`${key}#${app.serverSeq++}`);
    // the app a body run in place belongs to: it reads it once, at its start, while this call is on the stack (12 SF-7a)
    const g0 = globalThis as { __rx_app?: unknown }; const was = g0.__rx_app;
    let p: Promise<unknown>; g0.__rx_app = app; try { p = Promise.resolve(fn(...args)); } catch (e) { p = Promise.reject(e); } finally { g0.__rx_app = was; }
    p.then(v => fl.resolve(v), e => fl.reject(e));
    return question ? asked(app, key, fl) : fl;
  };
}
/** 12 SF-1d (2026-11-29): a wrapped server fn is the function its wrapper answered, as JavaScript sees it — its own
 *  members (a router cache's \`key\` and \`keyFor\`, \`GET\`'s \`id\` and \`url\`) and its own call: the wrapper's cache
 *  and what that cache reads (its version, which \`revalidate\` bumps) are the wrapper's, so no flight of the runtime's
 *  stands in front of it (serverRef's keeps the first answer while it is asked, and the wrapper was never called again:
 *  a revalidation refetched once, then nothing). The call only says which app a body run in place belongs to. */
function $serverWrap(app: App, _name: string, fn: (...a: unknown[]) => unknown) {
  return new Proxy(fn, { apply: (t, self, args) => { const g0 = globalThis as { __rx_app?: unknown }; const was = g0.__rx_app; g0.__rx_app = app; try { return Reflect.apply(t, self, args); } finally { g0.__rx_app = was; } } });
}
/** SF-6: a server fn's body (a generator, as an action's), driven by promises — not by an action: it is no change of
 *  the client's — behind a wire that copies arguments and result and lets only declared failures through. */
function $serverCall(_app: App, name: string, gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>, args: unknown[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const fail = (msg: string): never => { throw new Error(`WIRE_VALUE: ${name}: ${msg}`); };
    let g: Generator<unknown, unknown, unknown>;
    try { g = gen(...args.map((a, i) => wireCopy(a, `argument ${i + 1}`, fail))); } catch (e) { reject(e); return; }
    const step = (input: unknown, thrown: boolean) => {
      const was = currentEq; currentEq = null; let r: IteratorResult<unknown, unknown>;   // the body's flights are not the asking equation's
      try { r = untrack(() => thrown ? g.throw(input) : g.next(input)); } catch (e) { reject(wireFailure(e)); return; } finally { currentEq = was; }
      if (r.done) { try { resolve(wireCopy(r.value, "its result", fail)); } catch (e) { reject(e); } return; }
      Promise.resolve(r.value).then(v => step(v, false), e => step(e, true));
    };
    step(undefined, false);
  });
}
function $hoisted(app: App, name: string, get: Acc) { let l = app.hoistedBy.get(name); if (!l) app.hoistedBy.set(name, (l = [])); l.push(get); }
const $until = (p: () => unknown) => until(p);                                   // AC-6
const $onSettled = (f: () => void) => onSettled(ownedBy(f));                    // EF-7 (AC-1l (c): what it writes is the run's that registered it)
const $onFlush = (f: () => void) => onFlush(ownedBy(f));                        // EF-8
function $refresh(app: App, name: string, get: Acc) { resetOf.get(get)?.(); const key = app.lastKey.get(name); if (key) app.flights.delete(key); for (const h of hoistedOf.get(get) ?? []) refresh(h as any); const t = truthOf.get(get) ?? get; refresh((storeAccs.has(t) ? t() : t) as any); }
const $affects = (get: Acc) => affects((storeAccs.has(get) ? get() : boxOf.get(get) ?? get) as any);   // a structured source's accessor wraps its store: Solid takes the store (#50), as `refresh` above
const $preOr = (v: unknown, init: () => unknown) => { if (DEV && reasking.n) throw PRE_ASKED; return v === undefined ? init() : v; };   // (MO-15d: an equation that reads its own previous value is not asked again)

// ---- what a fn answers (09 MO-13i): JavaScript's call of it (`self`) is handed its parts, made once, and no equation
// over them; `.rx`'s, the accessor it always was, with the parts beside it for a fn that hands them on ----
function $result(self: unknown, whole: () => Acc, parts: () => unknown): unknown {
  if (self === JS_CALL) return parts();
  const a = whole(); const o = getOwner(); let made: { v: unknown } | undefined;
  if (!PARTS.has(a)) PARTS.set(a, () => (made ??= { v: runWithOwner(o, parts) }).v);
  return a;
}
function $parts(a: Acc, name: string): any {
  const p = PARTS.get(a); if (p) return p();
  throw new Error(`${name}: its package was compiled by an older version of ReactiveScript, which hands out no parts: build it again (09 MO-13i)`);
}
// ---- modules (09 MO-1): a dependency's factory runs once per app; its exports are shared by every importer ----
// CP-4b (2026-11-24): a factory the dev server's plugin named (`__rxKey`: the module's path and its text's hash) is
// keyed by that name. A dev server serves one module under several URLs — a timestamp for each hot update, and Vite 8
// writes the query of a module it marks `?import` in two orders (`?t=…&import&rx-dep` from an importer whose cached
// code it patches, `?import&t=…&rx-dep` from one it compiles again) — so the browser evaluates the file twice, and two
// factories are two instances: a context declared in the module was two contexts, and a page read `no provision`
// for one the app's entry provides (RG-7b). The same file with the same text is one module; an edited one is another.
function $module(app: App, key: unknown, factory: (app: unknown) => Record<string, unknown>) { const k = (typeof key === "function" && (key as { __rxKey?: string }).__rxKey) || key; let m = app.modules.get(k); if (!m) { compiledAs(typeof key === "function" ? key : factory); m = factory(app); app.modules.set(k, m); if (DEV) app.hot.made(k); } return m; }
// ---- context (RG-7) ----
const $owner = getOwner;
/** `context x: T = d` (RG-7): the declaration is the identity (a sentinel default: absence is ours to decide); `d` is
 *  evaluated once, owned where it is declared — created now, so it takes its id there on both sides (SV-3). */
function $context(name: string, dflt: (() => unknown) | null): Ctx { return { name, ctx: createContext<Entry | undefined>(NO_PROVISION, name), dflt, owner: getOwner(), dv: dflt ? { get: createMemo(dflt as any, { lazy: true } as any) as Acc } : null }; }   // lazy: a default is read where a part asks for it, so it may name what the module declares after the context (as the oracle and the interpreter have it)
function $provide(c: Ctx, e: Entry) { setContext(c.ctx, e); }
function $use(c: Ctx, owner: ReturnType<typeof getOwner>): Entry {
  let e = getContext(c.ctx, owner ?? undefined);
  if (e && e !== NO_PROVISION) return e;
  if (c.dv) return c.dv;
  throw new Error(`RG-7b: no provision for ${c.name}`);
}
/** RG-7b: what is above a block for a context it is about to provide (`provide c = … use c …` reads it): asked
 *  before the provision is there; a context nothing provides above, with no default, fails where it is read. */
function $above(c: Ctx, owner: ReturnType<typeof getOwner>): () => unknown {
  let e: Entry; try { e = $use(c, owner); } catch (err) { return () => { throw err; }; }
  return () => e.get ? e.get() : e.value;
}
function $useGet(c: Ctx, owner: ReturnType<typeof getOwner>) { const e = $use(c, owner); return e.get ? e.get() : e.value; }
/** MO-10a, RG-6a (2026-11-23): a declared JS primitive is called in an owner of its own, under the place it is
 *  written. To that place it is one child, on the server and in the browser, whatever it makes inside — so a
 *  library whose server path makes fewer effects than its browser path (`if (isServer) return …`, before the
 *  `onSettled` the browser runs) no longer moves the hydration keys of everything written after it. Its cleanups
 *  are that owner's, disposed with the region. And it is called outside tracking, as a call that is made once is
 *  (E-9): what the library reads of a `ref` argument while it is being made is a read it means to make once, which
 *  Solid's development build otherwise reports against the component (STRICT_READ_UNTRACKED) — in `.rx` an
 *  element ref is a source, so `createFullscreen(el)` passes a signal where a `.tsx` author passes `() => el`. */
/** E-9b: a call of a fn that names values read in several places, or in a closure: each is evaluated when it is read, and
 *  once for the call and the observer that reads it. `apart`, and every read when the call is over, evaluates it again. */
function $names(of: ((get: (i: number) => unknown, apart: (i: number) => unknown) => unknown)[], result: (get: (i: number) => unknown, apart: (i: number) => unknown) => unknown): unknown {
  let live = true; const at: unknown[] = [], vals: unknown[] = [];
  const apart = (i: number): unknown => of[i](apart, apart);
  const get = (i: number): unknown => {
    const o = getObserver(); if (live && i in vals && at[i] === o) return vals[i];
    const v = of[i](get, apart); if (live) { at[i] = o; vals[i] = v; } return v;
  };
  try { return result(get, apart); } finally { live = false; }
}
function $inst<T>(f: () => T): T { return (getOwner() ? runWithOwner(createOwner(), () => untrack(f)) : untrack(f)) as T; }   // with no owner above there is none to make one under: what needs one (`provide`) says so, as where two copies of Solid are loaded (CP-4a)

// ---- reads ----
/** An imperative read sees σ (H-10): a pending value is a value; a snapshot of an error throws it (R-f-7). */
const $snapshot: (get: Acc) => unknown = untrack;   // H-10: the committed value; R-8a: of a value that has never had one it throws, as `latest` does (R-12; Solid F-9: nothing to serve) — it handed Solid's pending mark on, and `got := x + "!"` wrote `#pending!`
// ---- failures (R-f) ----
const $errorClass = (app: App, name: string, params: string[], message: (...args: unknown[]) => unknown, id?: string) => errorClass(name, params, message, id ?? `${name}#${app.classSeq++}`);   // a declaration's identity: the compiler's (`module#Name`), the same on both sides (SV-5a)
/** R-f-4 over a tail await: the boundary an equation is read through; `truth`, the inner memo that asks — what `refresh` re-asks (AC-4) */
const $catchMemo = (f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown, truth?: Acc) => { const acc = catchAcc(f, match, alt) as Acc; if (truth) truthOf.set(acc, truth); return acc; };
/** 14 DEV-1b: a development build's source, created under its key and shape (rt-dev.ts) */
const $key = <T,>(app: App, k: string, shape: string, f: () => T): T => DEV ? app.hot.key(k, shape, f) : f();
const $throw = (e: unknown): never => { throw e; };
const $latest = (f: () => unknown) => latest(() => latestWhole(f()));
const $isPending = (f: () => unknown) => isPending(() => readWhole(f()));

// ---- views: compiled JSX (compile/jsx.ts, generate "dom") does the rest ----
const $show = (v: unknown) => v == null || typeof v === "boolean" ? undefined : isView(v) ? v : fmt(v);   // JSX's: `undefined`, `null` and a boolean show nothing (2026-11-29)
/** RG-4c: a view a component was given, shown with what it knows. `plain`: plain content is taken as well, shown as it is, and a function of no parameter is a thunk, as JSX has it. */
function $view(c: unknown, f: (view: unknown) => unknown, plain?: boolean) { return typeof c === "function" && (!plain || c.length) ? f(c) : $kids(c); }
/** RG-4c: whether a view was given, asked without making it. The argument is read as it was written, and while it
 *  is, what would make a view (`slot`: content, a component given by name) stands for itself: a view given on
 *  through any number of components, a spread, a rest or a default asks its giver, a choice follows its branch
 *  (its condition is read here, and tracked), and a value answers as JavaScript has it (`0`, `""`, `undefined`).
 *  A JavaScript host's getter is read, as Solid's `props.children ? … : …` reads it; one that would rather not be
 *  made offers `slot` itself. */
function $ask<T>(f: () => T): T { const ASK = askOf(), was = ASK.on; ASK.on = { owner: getOwner() }; try { return f(); } finally { ASK.on = was; } }
/** `{props.part}` of a prop declared `View`: one that was not given shows nothing. */
const $opt = (v: unknown) => v === undefined ? v : isView(v) ? v : fmt(v);
/** `{props.children}`: a component's children — a view, a list of views and strings (what JSX and a JS library pass), or a value to show. */
const $kids = (v: unknown) => v == null || typeof v === "boolean" || Array.isArray(v) || isView(v) ? v : fmt(v);
/** `errored fallback(e: A | B)`: a failure of another class passes to the boundary above (R-f-4): the fallback throws it,
 *  and re-decides when the failure changes class. (Until solidjs/solid#4277, 2026-10-26, a boundary that took such a
 *  rethrow did not recover, DV-7, and the fallback handed the failure to a memo around the boundary to throw instead.) */
function $TypedErrored(props: { classes: unknown[]; fallback: (err: Acc) => unknown; children: unknown }) {
  const classes = props.classes;
  const out = createComponent(Errored as any, {
    fallback: (err: Acc) => {
      const ok = createMemo(() => isA(err(), classes)); if (!ok()) throw err(); return props.fallback(err);
    },
    get children() { return props.children; },
  });
  return out;
}
export {
  $jsError as jsError, $api as api, $prim as prim, $reg as reg, $jsClass as jsClass, $lookup as lookup, $dget as dget, $dset as dset,
  $source as source, $question as question, $memo as memo, $lazy as lazy, $copy as copy, lentCall as lent, $word as word, lentNew, lentOn, lendFn, lendEach,
  $deferred as deferred, $keyed as keyed, $draft as draft, $pre as pre, kept, $firstPaint as firstPaint, $effect as effect, $action as action, $inferred as inferred,
  $now as now, $awaited as awaited, over, $settle as settle, $caught as caught, WebPortal as Portal, $scopedClass as scopedClass, $own as own, $served as served,
  $clientQuestion as clientQuestion, $serverRef as serverRef, $serverWrap as serverWrap, $serverCall as serverCall, $hoisted as hoisted, $until as until,
  $onSettled as onSettled, $onFlush as onFlush, $refresh as refresh, $affects as affects, $preOr as preOr, $result as result, $parts as parts, $module as module,
  $owner as owner, $context as context, $provide as provide, $use as use, $above as above, $useGet as useGet, runWithOwner, $names as names, $inst as inst,
  $snapshot as snapshot, hold, $errorClass as errorClass, isA, PANIC, tryCatch, catchRead, $catchMemo as catchMemo, $key as key, site, row, $throw as throw,
  storeEq as eq, untrack, omit, $latest as latest, $isPending as isPending, $show as show, $view as view, $ask as ask, $opt as opt, $kids as kids,
  $questionLayered as questionLayered, $questionGuessedStore as questionGuessedStore, $questionDerived as questionDerived, $questionGuessed as questionGuessed, $questionStore as questionStore, $questionSignal as questionSignal,
  $TypedErrored as TypedErrored,
  $signalSource as signalSource, $storeSource as storeSource,
};
type AppOpts = Parameters<typeof makeApp>[0];
/** MO-13g: the page's app — the first one made in it: the one every JS importer of an `.rx` module is bound to
 *  (`library`, `components`), so a module has one instance in the page however many importers it has, in `.rx` or not. */
let page: App | null = null;
/** The options the page's app was made with, while it is one the runtime made for a JS importer and no `.rx` program
 *  has taken it. */
let madeForJs: AppOpts | null = null;
const pageApp = (): App => page ?? (madeForJs = { root: null }, page = makeApp(madeForJs));
/** An app. The first made in a page is the page's (MO-13g); where the runtime had already made the page's for a JS
 *  importer (a `.tsx` host that used an `.rx` package before the program started), the program's app is that one, so
 *  the two share every module. A second `createApp` is a second app, with instances of its own (09 MO-1b). */
export function createApp(opts: AppOpts): App {
  if (page && madeForJs) { loopLimit(opts?.effectLoopLimit); Object.assign(madeForJs, opts); madeForJs = null; page.root = opts?.root; return page; }
  const app = makeApp(opts);
  page ??= app;
  return app;
}

/** A path write `x.a.b := v` as a store setter's mutation. */
// W-6: a path target applies an updater to the path's value (`xs[i].title := t => `${t}!``), as a root write and a guess do
/** K-1 (re-check 11): a source whose first value is an object JavaScript made — a factory's class instance, which its row
 *  types by an interface that no checker can tell from a record's type, so the write is not refused — is a signal (ST-1),
 *  and a path written into it sets the property on the object it holds, which then counts as changed: what reads the
 *  source reads it again. A record or a list held there later, or no object, throws as any atomic source's path does. */
const heldPath = (get: Acc, set: (v: unknown) => void) => (keys: (string | number)[], v: unknown) => {
  const held = untrack(get);
  if (held === null || typeof held !== "object" || plainData(held)) throw new Error("a path write to an atomic source");
  let o: any = held; for (const k of keys.slice(0, -1)) o = o[k];
  const last = keys[keys.length - 1]; o[last] = typeof v === "function" ? (v as (x: unknown) => unknown)(o[last]) : v;
  set(held);                                                              // (the signal is made with `equals: false`: the same object, changed)
};
const pathWrite = (setStore: (f: (d: any) => unknown) => void) => (keys: (string | number)[], v: unknown) => setStore((d: any) => { let o = d; for (const k of keys.slice(0, -1)) o = o[k]; const last = keys[keys.length - 1]; plainAt(o, last); o[last] = leaves(typeof v === "function" ? (v as (x: unknown) => unknown)(o[last]) : v); });
/** A guess through an optimistic store's setter: per key, or whole — a whole guess is the setter's return, which Solid
 *  diffs shallowly against the view as guesses. */
const guessInto = (setStore: (f: (d: any) => unknown) => void) => (v: unknown, keys: (string | number)[] = []) => setStore((d: any) => { if (keys.length === 0) return leaves(typeof v === "function" ? (v as (x: unknown) => unknown)(d) : v); let o = d; for (const k of keys.slice(0, -1)) o = o[k]; const last = keys[keys.length - 1]; plainAt(o, last); o[last] = leaves(typeof v === "function" ? (v as (x: unknown) => unknown)(o[last]) : v); });

/** A keyed answer is returned from the derive, and Solid reconciles it by key at any depth (ST-4a): a row whose key is
 *  still there keeps its object and takes the new leaves, so an equal answer changes nothing (#51, #64). Any other
 *  answer is assigned to the draft. */
function landDraft(draft: any, v: unknown, key: string | undefined): unknown {
  if (key && v && typeof v === "object") return leaves(v);
  assignDraft(draft, leaves(v));
  return undefined;
}
/** A store draft becomes `v`: keys `v` lacks are removed, the rest assigned (an array's length follows). */
function assignDraft(draft: any, v: unknown) {
  if (!v || typeof v !== "object") return;
  if (Array.isArray(draft) && Array.isArray(v)) { draft.length = v.length; v.forEach((x, i) => { draft[i] = x; }); return; }
  for (const k of Object.keys(draft)) if (!(k in (v as object))) delete draft[k];
  Object.assign(draft, v);
}

/** SV-5a, a library-cache adapter (`sendErrors(fetchPerson)`): on the server it marks a declared JS error class's
 *  instances safe to send; on the client there is nothing to send, so it is `fn`. */
export function sendErrors<F extends (...a: any[]) => unknown>(fn: F): F { return fn; }
/** MO-13g: on the server, keeps a request's state across its renders; in the browser there is no request. */
export function holdRequest(): () => void { throw new Error("holdRequest() holds the state of a request on the server (MO-13g); in the browser the page's state lasts as the page does, and there is nothing to hold"); }
/** CP-4d: an `.rx` module's components for a JS host (`import pages from "./pages.rx?rx-lib"`; `const { Home } =
 *  components(pages)`): Solid components bound to the page's app (`pageApp`), made on first use, or to the app passed. */
export function components<T extends Record<string, unknown>>(factory: (rt: unknown) => T, app?: App, name?: string): T {
  const made = new Map<string, unknown>();
  // MO-13h (2026-11-23): a module the plugin named (`?rx-lib` writes its path into the call, and on the module for a
  // host that calls `components(pages)` itself) is instantiated in a root of its own, as a package's is: its state is
  // the page's, not the first component's that rendered it, and its ids are the server's wherever that first use is
  const id = name ?? (factory as { __rxName?: string }).__rxName;
  const inst = id === undefined ? factory : rootedBy(factory, id);
  return new Proxy({} as T, { get: (_, k) => typeof k !== "string" ? undefined : made.get(k) ?? (made.set(k, (props: unknown) =>
    (($module(app ?? pageApp(), factory, inst as never) as Record<string, (p: unknown) => unknown>)[k])(props)), made.get(k)) });
}

const moduleSeq = new WeakMap<object, number>();
/** MO-13i: JavaScript's call of a compiled fn, by its `this` (`.rx` calls it with none); and, for an accessor a fn
 *  answered `.rx`, what makes its parts. */
const JS_CALL = {};
const PARTS = new WeakMap<Acc, () => unknown>();
/** A `ref` parameter given by JavaScript: a function is the accessor, anything else the value. */
const accessor = (v: unknown): Acc => typeof v === "function" ? v as Acc : () => v;
/** An export called by JavaScript; `refs`: which of its parameters are `ref`. */
const callExport = (f: (...a: unknown[]) => unknown, a: unknown[], refs: number[] | undefined) => { if (!refs) return f(...a); a = [...a]; for (const i of refs) a[i] = accessor(a[i]); return f.apply(JS_CALL, a); };
/** A module instantiated in a root of its own that no owner holds, its id the module's name (MO-13h). */
function rootedBy<T>(factory: (rt: unknown) => T, name: string | undefined) {
  return (rt: unknown) => {
    const top = topOwner();   // the render's root: its id is the render's (`renderId`)
    const n = moduleSeq.get(rt as object) ?? 0; moduleSeq.set(rt as object, n + 1);
    return runWithOwner(null, () => createRoot(() => factory(rt), { id: (top?.id ?? "") + moduleRootId(name, n) }));
  };
}
/** The id of a module's root: its name, in the letters a hydration key is written with (as rt-server.ts). */
const moduleRootId = (name: string | undefined, n: number) => name === undefined ? `rx${n}_` : `rx_${name.replace(/[^A-Za-z0-9]/g, c => "_" + c.charCodeAt(0).toString(36))}_`;
/** MO-13e: a compiled `.rx` module as a Solid library for JavaScript (a `.tsx` app): each export as a function of the
 *  page's app — a component, a source's or an equation's accessor, a fn, an action, an error class (called, it makes
 *  one; `e instanceof C` holds). The module is instantiated at its first use, in a root of its own that no owner
 *  holds (MO-13h): its state is the page's (09 MO-1b), not the first reader's, and is not disposed with it; the root's
 *  id is the module's name (`name`, as `rx-lib` writes it: `<package>/<module>`), so its nodes have the server's ids
 *  wherever the first use is. An `.rx` program of the same page instantiates the same factory in the same app (`__rx`,
 *  MO-13c): one instance. */
export function library<T extends Record<string, unknown>>(factory: (rt: unknown) => T, name?: string | App, app?: App): T {
  return typeof name === "object" ? primitives(factory, undefined, {}, false, name) : primitives(factory, name, {}, false, app);
}
/** MO-13i: `library`, for a module whose exported fns hand out parts or take `ref` parameters (`refs`, by name).
 *  Its own name, so that a package compiled for this runtime does not link against one that would hand out less. */
export function primitives<T extends Record<string, unknown>>(factory: (rt: unknown) => T, name: string | undefined, refs: Record<string, number[]>, _stateless?: boolean, app?: App): T {
  const made = new Map<string, unknown>();
  const rooted = rootedBy(factory, name);
  const inst = () => $module(app ?? pageApp(), factory, rooted as never) as Record<string, any>;
  return new Proxy({} as T, { get: (_, k) => typeof k !== "string" ? undefined : made.get(k) ?? (made.set(k, Object.defineProperty((...a: unknown[]) => callExport(inst()[k], a, refs[k]), Symbol.hasInstance, { value: (e: unknown) => { const c = inst()[k]?.cls; return typeof c === "function" && e instanceof c; } })), made.get(k)) });
}
