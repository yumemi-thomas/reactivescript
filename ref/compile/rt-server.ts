import { awaitRun } from "./answers.ts";
// The server runtime (10-server): the same `__rt` API the compiled modules call (ref/compile/rt.ts), over solid-js 2.0's
// server build. What runs on the server is what the mount needs — equations, source initializers, awaits, the view —
// and nothing an instant after it would (SV-2): effects, actions and handlers do not run. The view renders to HTML
// that `renderToStream` streams, a boundary at a time. Every call mirrors rt-web.ts's (the browser runtime): the same
// solid-js primitives in the same order, so each owner, element and hole takes the id the client will look for (SV-3). A failure of a declared class (R-f-1, MO-8) is marked safe and goes
// to the client as it is; anything else that reaches a boundary — a panic, or a JS rejection of plain `Error` — goes as
// Solid's generic error (SV-5).
import { primsSolid } from "./prims-solid.ts";
import { leaves } from "./leaves.ts";
import { loopLimit, type EffectPlace } from "./loop.ts";
import { compiledAs } from "./format.ts";
import { Portal as WebPortal } from "@solidjs/web";
import { getObserver, DEV } from "solid-js";
import { provideRequestEvent } from "@solidjs/web/storage";
import { Show, For, Loading, Errored, createComponent, createSignal, createMemo, createEffect, createOptimistic, createOptimisticStore, createStore, createProjection, createDeferred, untrack, latest, isPending, deep, NotReadyError, getOwner, runWithOwner, createOwner, getNextChildId, runInServerComponentScope, omit, createRoot, onCleanup } from "solid-js";
import { renderToStream, markSafeError, generateHydrationScript, getRequestEvent } from "@solidjs/web";
let warnedCopies = false;   // once per process
const warnedFields = new Set<string>();   // SV-5a: a declared field an instance came without, once per class and field
import { $PROXY, $RECORD } from "@solidjs/signals";
/** A store's proxy (a store, an optimistic store, a projection, or a record or list inside one), not a merge or omit view:
 *  the proxy answers `$PROXY` with itself and has no view record. (Until Solid #4906 this was `v[$TARGET] !== undefined`;
 *  the thin engine answers `$TARGET` with nothing, for every proxy — the same answers on both engines, checked.) */
const isStore = (v: any): boolean => v !== null && typeof v === "object" && v[$PROXY] === v && v[$RECORD] === undefined;
import { scopeEvent, currentRender, type Own, type Ev, type Render } from "./solid-internals.ts";

// 05 H-9 / Solid D-23: `isPending(fn)` judges the reads fn makes, never its return value, so `pending? x` over a structured
// value (a store, a keyed projection) reads its keys — Solid's "whole-store questions are asked through reads"
const readWhole = (v: unknown) => { if (v !== null && typeof v === "object") Reflect.ownKeys(v); return v; };
/** `latest x` (R-12) of a store is its whole value, read inside `latest` and handed out as a snapshot: a later read of a
 *  field outside `latest` would be a tracked read of the store (found by desk9-rx-7: `len(latest rows)` held a `loading on`). */
const latestWhole = (v: unknown) => v !== null && typeof v === "object" && isStore(v) ? deep(v) : v;
export type Acc = () => unknown;
export type Writer = { set: (v: unknown) => void; path: (keys: (string | number)[], v: unknown) => void; guess: (v: unknown, keys?: (string | number)[]) => void };
export type Entry = { get?: Acc; w?: Writer; value?: unknown };
export { generateHydrationScript };

// ---------------------------------------------------------------- values (as rt.ts)
export const ERR = { toString: () => "#error" }; export const PENDING_MARK = { toString: () => "#pending" };
export const fmt = (v: unknown): string => v === ERR ? "#error" : v === PENDING_MARK ? "#pending" : v === undefined ? "undefined" : typeof v === "string" ? v : typeof v === "bigint" ? String(v) : JSON.stringify(v);
/** A view: an ssr() result, a function (a hole), or an array of views mixed with compiled JSX's static strings. */
const isNode = (v: unknown): boolean => typeof v === "function" || (typeof v === "object" && v !== null && "t" in (v as object));
const isView = (v: unknown): boolean => isNode(v) || (Array.isArray(v) && (v.length === 0 || (v.every(x => x == null || typeof x === "string" || isView(x)) && v.some(x => x != null && typeof x !== "string"))));
/** Take the ids a client-side owner the server has no counterpart for would take (rt-web.ts creates it; the server need not). */
const reserve = (n = 1) => { const o = getOwner() as any; if (o?.id != null) for (let i = 0; i < n; i++) getNextChildId(o); };
const onServer = (what: string) => () => { throw new Error(`SV-2: ${what} does not run on the server`); };

// ---------------------------------------------------------------- failures (R-f; SV-5: a failure is safe to send)
type ErrorClass = ((...args: unknown[]) => Error) & { cls: new (...args: unknown[]) => Error; errorClass: string };
function errorClass(name: string, params: string[], message: (...args: unknown[]) => unknown, id?: string): ErrorClass {
  const C = class extends Error { constructor(...args: unknown[]) { super(""); this.name = name; params.forEach((p, i) => { (this as unknown as Record<string, unknown>)[p] = args[i]; }); this.message = String(untrack(() => message(...args))); if (id) (this as unknown as { $class: string }).$class = id; markSafeError(this); } };
  Object.defineProperty(C, "name", { value: name }); Object.defineProperty(C, "declared", { value: true });
  const f = ((...args: unknown[]) => new C(...args)) as ErrorClass; f.cls = C; f.errorClass = name; (f as { $class?: string }).$class = id; return f;
}
const PANIC = { panic: true } as const;
const isA = (err: unknown, classes: unknown[] | undefined): boolean => !classes || classes.includes(PANIC) || classes.some(c => { const k = (c as { cls?: unknown })?.cls ?? c; return typeof k === "function" && err instanceof (k as new () => unknown); });
/** The server renders once: an errored read throws where it is read, so a catch is an ordinary try around the read. (The
 *  client's is an error boundary: its ids are reserved.) */
function catchAcc(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): () => unknown {
  reserve(2);   // a client error boundary takes two ids
  return () => { try { return f(); } catch (err) { if (err instanceof NotReadyError || !match(err)) throw err; return alt(err); } };
}
function tryCatch(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): unknown {
  try { return f(); } catch (err) { if (err instanceof NotReadyError || !match(err)) throw err; return alt(err); }
}
/** As the client's: with no observer the read is a snapshot (04 R-8) and the client builds no boundary, so no ids. */
function catchRead(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): unknown {
  return getObserver() ? catchAcc(f, match, alt)() : tryCatch(f, match, alt);
}

// ---------------------------------------------------------------- the wire (12 SF-6; a copy of ref/src/failure.ts's)
function wireCopy(v: unknown, where: string, fail: (msg: string) => never): unknown {
  if (v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map((x, i) => wireCopy(x, `${where}[${i}]`, fail));
  if (typeof v === "object") { const proto = Object.getPrototypeOf(v); if (proto === Object.prototype || proto === null) { const o: Record<string, unknown> = {}; for (const k of Object.keys(v as object)) o[k] = wireCopy((v as Record<string, unknown>)[k], `${where}.${k}`, fail); return o; } }
  return fail(`${where} is ${typeof v === "function" ? "a function" : `an instance of ${(v as object).constructor?.name ?? "a class"}`}, which the wire cannot carry: send data`);
}
const wireFailure = (err: unknown): unknown => err instanceof Error && (err.constructor as { declared?: boolean }).declared ? err : new Error("Internal Server Error");

// ---------------------------------------------------------------- flights (the harness's async)
/** As rt.ts's Flight. A rejection is sent as it is only when its class is declared (SV-5): `errorClass` marks those. */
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

// ---------------------------------------------------------------- one request (SV-4: module state is per request)
type Owner = ReturnType<typeof getOwner>;
type Ctx = { name: string; id: symbol; dflt: (() => unknown) | null; owner: Owner; dv: Entry | null };

/** `request`: the request this app renders (SV-4: one app per request). Libraries that locate a server render by Solid's
 *  request event (`@solidjs/router` reads the page's URL from it) see this one; without it, a placeholder for `/`. */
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
  if (isStore(v)) { const d = ownCopy(deep(v), new Map()); seen.set(v, d); if (found && d !== null && typeof d === "object") found.push([d as object, at]); return d; }   // (Solid's server build: `deep` is the value, and nothing subscribes)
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
    if (c === undefined) { if (s.cut && !cutSaid.has(to)) { cutSaid.add(to); console.warn(`${to}(…) was lent a value larger than a development build checks (${LENT_DEPTH} levels, ${LENT_NODES} entries): a change it makes in place below that is not seen, and would be lost (MO-10i)`); } continue; }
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
  if (!shots.length) return f(...args);
  const r = f(...args);
  lendChecked(to, kinds, shots, false);
  return r;
}
/** SV-7a (2026-12-03): `new C(…)` of a class a JavaScript import gives — its constructor is lent what it is given, as a
 *  JS fn is (what it keeps is the plain value it was given, made again when what it was made from changes) */
function lentNew(c: new (...xs: unknown[]) => unknown, to: string, kinds: string, ...args: unknown[]): unknown {
  kinds = spreadKinds(kinds, args.length);
  const shots = lendArgs(kinds, args);
  const r = new c(...args);
  if (shots.length) lendChecked(to, kinds, shots, false);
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
  if (shots.length) lendChecked(to, kinds, shots, true);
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
    if (shots.length) lendChecked(to, kinds, shots, false);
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
/** MO-8c, CP-4c: a development build's word, once an import, on a call of `./api` that nothing answers — the app was given no `api`. */
const unanswered = new Set<string>();
function noApi(name: string) {
  if (unanswered.has(name)) return; unanswered.add(name);
  console.error(`[reactivescript] ${name}(…), imported from "./api", will never answer: "./api" is the app's injected API, not a file (a ./api.js or ./api.ts beside the module is not read), and this app was given none. Give it one, createApp({ api: { ${name} } }) (a whole module: import * as api from "./api.js"; createApp({ api })), or import a module of your own by another spelling, "./api.js" for one.`);
}
/** RG-4c: the question "was a view given" being asked, if one is: shared by every copy of the runtime on the page. */
const ASK: { on: { owner: unknown } | null } = ((globalThis as any)[Symbol.for("rx.ask")] ??= { on: null });
/** A view that is written: made where it is read. While it is only asked for (by the computation that asks: a memo of
 *  a JavaScript host in between holds what it reads, so there it is made) it answers its own maker, which says that it
 *  was given and makes nothing — and which JavaScript that keeps what it read (`cached ??= props.children`) can show
 *  later: a function is a child, made where it is shown. A JavaScript host that gives an .rx component a view it would
 *  rather not have made to answer offers it so: `get icon() { return slot(() => <Icon />) }`. */
export function slot<T>(make: () => T): T {
  const a = ASK.on; if (!a) return make();
  ASK.on = null;
  try { return getOwner() !== a.owner ? make() : make as T; } finally { ASK.on = a; }
}
// ---------------------------------------------------------------- the app, and the helpers compiled modules import
// 11 CP-4b (2026-12-02): as rt-web.ts — a compiled module imports its helpers by name and is handed the app, whose own
// are its module instances (an app is a request, SV-4), its prelude, the requests one arguments' question stands on
// (SF-2b), the JS error classes its program declares (SV-5a: what may cross), its options. The helpers that read them
// take the app first; every helper has the browser's name and parameters, so one compiled text runs on both.
/** The equation being computed (its name), while it is: the flights it asks are its own (`lastKey`). Set and restored
 *  around a synchronous call, so one at a time whatever the apps. */
let currentEq: string | null = null;
const named = <T extends (...a: any[]) => unknown>(name: string | null, fn: T): T => (name ? ((...a: unknown[]) => { const was = currentEq; currentEq = name; try { return fn(...a); } finally { currentEq = was; } }) as T : fn);
const flight = (app: ServerApp, key: string) => { let f = app.flights.get(key); if (!f) { f = new Flight(key); app.flights.set(key, f); } if (currentEq) app.lastKey.set(currentEq, key); return f; };
// SF-2b: one request per arguments while it stands: the last computation that asked it takes the answer with it
const askers = new WeakMap<Flight, number>();
const asked = (app: ServerApp, key: string, f: Flight) => {
  askers.set(f, (askers.get(f) ?? 0) + 1);
  onCleanup(() => queueMicrotask(() => { const n = askers.get(f)! - 1; askers.set(f, n); if (n === 0 && app.flights.get(key) === f) app.flights.delete(key); }));
  return f;
};
const ro = (get: Acc): [Acc, Writer] => [get, { set: onServer("a write"), path: onServer("a write"), guess: onServer("a write") }];

function makeApp(opts: { api?: Record<string, (...a: any[]) => unknown>; conformance?: boolean; request?: Request; /** C-3c: the browser's (an effect's apply does not run here): taken, so one set of options serves both sides */ effectLoopLimit?: number } = {}) {
  loopLimit(opts.effectLoopLimit);
  // SV-4 (2026-11-27, the apps hunt): Solid reads the request event as a Fetch API Request (`headers.get`); Node's own request
  // crashed the render deep inside Solid (`headers.get is not a function`)
  if (opts.request !== undefined && typeof (opts.request as { headers?: { get?: unknown } })?.headers?.get !== "function")
    throw new TypeError("createApp({ request }): request is a Fetch API Request (`new Request(url, { headers })`) — Node's http request is not one: `new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers: Object.entries(req.headers).flatMap(([k, v]) => [v].flat().map(x => [k, String(x)])) })`");
  const log: string[] = [];
  const jsClassIds = new Map<unknown, string>();   // SV-5a: a declared JS error class the program imports, by its declaration (`jsClass`)
  const jsClassFields = new Map<unknown, string[]>();   // SV-5a: the fields its declaration says are sent (`export error C(status)`)
  const app = {
    opts,
    log, flights: new Map<string, Flight>(), lastKey: new Map<string, string>(), asyncError: null as unknown,
    registry: new Map<string, Entry[]>(),
    modules: new Map<unknown, Record<string, unknown>>(),
    declared: [] as unknown[],
    jsErrors: new Map<string, unknown>(),   // MO-8: one class per declared JS error, per app
    jsClassIds, jsClassFields,
    serverSeq: 0, classSeq: 0,
    /** Render `view` as a stream: `write` receives each chunk, `end` the close. */
    /** One request (a request event, as Solid's integrations provide one — a server function called during the render runs
     *  in it, SF-2b). */
    stream(view: () => unknown, sink0: { write: (s: string) => void; end: () => void }) {
      // the shell carries hydration keys; one with markup and none means the compiled templates read another copy of
      // Solid than this runtime renders with (a bundler that inlined one of them): nothing would hydrate. The copy that
      // matters is solid-js's, which holds the render's hydration context: two @solidjs/web over one solid-js still key
      // (runtime/test.mjs renders both ways)
      let first = true;
      const sink = { end: () => sink0.end(), write: (c: string) => { if (first) { first = false; if (!process.env.SV_SCOPE && /<[a-z][^>]*>/i.test(c) && !/\b_hk=/.test(c) && !warnedCopies) { warnedCopies = true; console.warn("[reactivescript] the server's first chunk has markup but no hydration keys, so the client may not be able to hydrate it (markup a page renders on purpose without keys, or keys in a later chunk, would show this too). If hydration fails, check for two copies of Solid: the compiled modules and @reactivescript/runtime may load different copies (solid-js, and with it @solidjs/web) — keep Solid, the runtime and libraries that render all external to the server build, or all bundled together"); } } sink0.write(c); } };
      return provideRequestEvent({ request: opts.request ?? new Request("http://127.0.0.1/"), locals: { [REQUEST_APP]: app, [HOST_APP]: app } }, () => renderToStream((process.env.SV_SCOPE ? () => runInServerComponentScope(view) : view) as never).pipe(sink as never)); },

    B: {
      len: (x: unknown) => (Array.isArray(x) || typeof x === "string") ? x.length : (typeof x === "object" && x) ? Object.keys(x).length : 0,
      str: (x: unknown) => fmt(x),
      map: (xs: unknown[], f: (x: unknown, i: number) => unknown) => xs.map(f),
      filter: (xs: unknown[], f: (x: unknown) => unknown) => xs.filter(f),
      sum: (xs: number[]) => xs.reduce((a, b) => a + b, 0),
      every: (xs: unknown[], f: (x: unknown) => unknown) => xs.every(f),
      indexOf: (xs: unknown[], f: (x: unknown) => unknown) => xs.findIndex(f),
      fail: (msg: string) => { throw Object.assign(new Error(msg), { panic: true }); },
      fetch: (key: string) => opts.api?.fetch ? opts.api.fetch(key) : flight(app as ServerApp, String(key)),
      log: (...a: unknown[]) => { const said = a.map(fmt); if (opts.conformance) log.push(`log(${said.join(", ")})`); else if (DEV) console.log(...said); },   // CP-4c: a development build prints it; a runner reads `app.log`
    } as Record<string, any>,
    /** SV-5a: what is sent for `err`, if it is an instance of a JS error class this app's program declares: a copy of it,
     *  of its class (so a typed boundary and `instanceof` still hold on the server), with its message, its declaration's
     *  identity and the fields its declaration names, marked safe to send. Solid serializes an error with every field it
     *  holds (a library's `cause`, a response's headers, the stack), so the library's own instance is never the one sent.
     *  Undefined when nothing declares its class: it is redacted (SV-5b). */
    markSendable(err: unknown): Error | undefined {
      if (!err || typeof err !== "object") return undefined;
      // the nearest declared class up its prototype chain names it, whatever order the program registered its classes in;
      // the declared classes above that one go with it, so a client boundary typed with a base class matches it too
      // a field by its name, with the class that declares it and whether its row lets it be absent (`code?`); the
      // nearest class's row decides for a field several declare
      const ids: string[] = []; const fields = new Map<string, { by: string; optional: boolean }>();
      for (let p = Object.getPrototypeOf(err); p && p !== Object.prototype; p = Object.getPrototypeOf(p))
        for (const [k, i] of jsClassIds) if ((k as { prototype?: unknown }).prototype === p && !ids.includes(i)) {
          ids.push(i);
          for (const f0 of jsClassFields.get(k) ?? []) { const optional = f0.endsWith("?"); const f = optional ? f0.slice(0, -1) : f0; if (!fields.has(f)) fields.set(f, { by: i, optional }); }
        }
      if (!ids.length) return undefined;
      if ((err as { $class?: string }).$class === ids[0] && SENT.has(err)) return err as Error;   // already the copy
      const e = err as Error & Record<string, unknown>;
      const sent = Object.create(Object.getPrototypeOf(err)) as Error & Record<string, unknown>;
      Object.defineProperty(sent, "message", { value: String(e.message ?? ""), writable: true, configurable: true });
      Object.defineProperty(sent, "name", { value: e.name, writable: true, configurable: true });
      for (const [f, { by, optional }] of fields) {
        if (f === "stack" || f === "cause") continue;
        // its own data property, as the instance read it: the copy's prototype is the class's, where an accessor of
        // that name (`get status()`) would refuse an assignment, or run a setter
        if (f in e) Object.defineProperty(sent, f, { value: e[f], writable: true, enumerable: true, configurable: true });
        // the declaration says every instance has the field and this one does not: the client would read `undefined`
        // where its type says a value. The failure is still sent, as its class; the server says so, once
        else if (!optional && !warnedFields.has(`${by}\0${f}`)) {
          warnedFields.add(`${by}\0${f}`);
          console.warn(`[reactivescript] ${by} declares the field ${f}, but an instance thrown has none: it is sent without it, and the client reads undefined. Set it where the error is made, or declare it optional, \`${f}?\` (SV-5a)`);
        }
      }
      Object.defineProperty(sent, "$class", { value: ids[0], writable: true, enumerable: true, configurable: true });
      if (ids.length > 1) Object.defineProperty(sent, "$classes", { value: ids, writable: true, enumerable: true, configurable: true });
      SENT.add(sent);
      markSafeError(sent);
      return sent;
    },
  };
  return app;
}
export type ServerApp = ReturnType<typeof makeApp>;
/** The app's prelude (11 CP-4b, 2026-12-02: a module that reads it asks for it, `rt$prelude(__app)`; rt-web.ts makes it
 *  then, so a browser program that reads none ships none of it). */
export const prelude = (app: ServerApp): Record<string, any> => app.B;

/** MO-8: a class a `.d.rx` declares — a failure the server sends as it is (SV-5). */
function $jsError(app: ServerApp, name: string) { if (app.jsErrors.has(name)) return app.jsErrors.get(name); const C = (app.opts.api?.[name] as unknown) ?? errorClass(name, ["message"], (m?: unknown) => m ?? name, `${name}#${app.classSeq++}`); app.declared.push(C); app.jsErrors.set(name, C); return C; }
/** A JS function's promise: a rejection with a declared class is marked safe to send; any other is redacted (SV-5). */
const $api = (app: ServerApp, name: string) => {
  if (!app.opts.api) return (...a: unknown[]) => { if (DEV && !app.opts.conformance) noApi(name); return flight(app, `${name}:${a.map(fmt).join(",")}`); };
  const f = app.opts.api[name] ?? (() => { throw new Error(`./api has no ${name}`); });
  return (...a: unknown[]) => { const r = f(...a); return r && typeof (r as PromiseLike<unknown>).then === "function" ? Promise.resolve(r).catch(e => { if (isA(e, app.declared)) markSafeError(e); throw e; }) : r; };
};
/** MO-10: the scenario prelude's `./prims` — Solid primitives, as a library writes them (`ref/compile/prims-solid.ts`). */
const $prim = (name: string) => primsSolid({ createSignal: createSignal as any, createMemo: createMemo as any })[name] ?? (() => { throw new Error(`./prims has no ${name}`); });

function $reg(app: ServerApp, name: string, e: Entry) { if (!app.opts.conformance) return; let l = app.registry.get(name); if (!l) app.registry.set(name, (l = [])); l.push(e); }
/** SV-5a: a JS module's error class, declared in its `.d.rx` (`export error C`, or `export error C(status, code?)` to
 *  send those fields too; `code?` may be absent from an instance): `id` is that declaration. */
function $jsClass<T>(app: ServerApp, C: T, id: string, fields?: string[]): T {
  if (!app.jsClassIds.has(C)) { app.jsClassIds.set(C, id); if (fields?.length) app.jsClassFields.set(C, fields); }
  return C;
}
function $dget(app: ServerApp, name: string, _live = false, own?: unknown) { if (own !== undefined && !app.registry.get(name)?.length) return own; const e = $lookup(app, name); return e.get ? $snapshot(e.get) : e.value; }
function $lookup(app: ServerApp, name: string): Entry { const l = app.registry.get(name); if (!l?.length) { if (app.jsErrors.has(name)) return { value: app.jsErrors.get(name) }; throw new Error(`unbound ${name}`); } return l[l.length - 1]; }   // a server function's request has its module's error classes, not the page's registry
const $dset = (_app: ServerApp, ..._a: unknown[]): never => { throw new Error("SV-2: a handler's write does not run on the server"); };   // (the harness writes only in the browser)

// ---- declarations: the same primitives, from the server build. Writes do not happen on the server (SV-2). ----
function $source(name: string, init: unknown, guessed = false, _key?: string): [Acc, Writer] {   // guessed: the client's optimistic layer over the writable (AC-3), so the owner trees (and hydration keys) match
  void name;
  if (typeof init === "object" && init !== null) { const [store] = createStore(leaves(init) as any); const [get] = createSignal<unknown>(store); if (guessed) { const [view] = (createOptimisticStore as any)(() => get(), Array.isArray(init) ? [] : {}); return ro(() => view); } return ro(get as Acc); }
  const get: Acc = typeof init === "function" ? () => init : createSignal(init)[0] as Acc;   // Solid's createSignal(f) is a derived signal, which takes an id of its own: a source that begins as a function is a plain one on both sides
  if (guessed) { const [view] = createOptimistic(() => (get as Acc)()); return ro(view as Acc); } return ro(get as Acc);
}
type Mode = { optimistic: boolean; structured: boolean; derived?: boolean; record?: boolean; plain?: boolean };
/** 11 CP-4b (step 2): the browser's `signalSource` and `storeSource` (rt-web.ts), as `source` makes each here. */
function $signalSource(_name: string, init: unknown): [Acc, Writer] { return ro(createSignal(init)[0] as Acc); }
function $storeSource(_name: string, init: unknown, _key?: string): [Acc, Writer] { const [store] = createStore(leaves(init) as any); const [get] = createSignal<unknown>(store); return ro(get as Acc); }
const qHead = (name: string, compute: (prev: unknown) => unknown, key?: string) => { const fn = named(name, compute); const derive = (draft: any) => { const r = fn(draft); if (r instanceof Flight || r instanceof Promise) return (async () => landDraft(draft, r instanceof Flight ? await r.first : await r, key))(); return landDraft(draft, r, key); }; return { fn, derive }; };
/** 11 CP-4b (step 2): a question source of the kind the compiler names (rt-web.ts), as `question` makes each here. */
function $questionLayered(name: string, compute: (prev: unknown) => unknown, _o: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] { const { derive } = qHead(name, compute, key); const seed = () => (key && !mode.record ? [] : {}); const [truth] = (createStore as any)(derive, seed(), key ? { key } : undefined); const [view] = (createOptimisticStore as any)(() => truth, seed(), key ? { key } : undefined); return ro(() => view); }
function $questionGuessedStore(name: string, compute: (prev: unknown) => unknown, _o: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] { const { derive } = qHead(name, compute, key); const [store] = (createOptimisticStore as any)(derive, key && !mode.record ? [] : {}, key ? { key } : undefined); return ro(() => store); }
function $questionDerived(name: string, compute: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, _mode: Mode, key?: string): [Acc, Writer] { const { fn } = qHead(name, compute, key); const [get] = createOptimistic(fn as any, o as any); return ro(get as Acc); }
function $questionGuessed(name: string, compute: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, _mode: Mode, key?: string): [Acc, Writer] { const { fn } = qHead(name, compute, key); const [truth] = createSignal(fn as any, o as any); const [get] = createOptimistic(() => (truth as Acc)()); return ro(get as Acc); }
function $questionStore(name: string, compute: (prev: unknown) => unknown, _o: { loadingValue?: unknown } | undefined, _mode: Mode, key?: string): [Acc, Writer] {
  const { fn } = qHead(name, compute, key);
  const [store] = (createStore as any)(async (draft: Record<string, unknown>) => { const r = fn(draft); const v = r instanceof Flight ? await r.first : await r; if (v && typeof v === "object") { for (const k of Object.keys(draft)) if (!(k in (v as object))) delete draft[k]; Object.assign(draft, v); } }, {});
  return ro(() => store);
}
function $questionSignal(name: string, compute: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, _mode: Mode, key?: string): [Acc, Writer] { const { fn } = qHead(name, compute, key); const [get] = createSignal(fn as any, o as any); return ro(get as Acc); }
function $question(name: string, compute: (prev: unknown) => unknown, o: { loadingValue?: unknown } | undefined, mode: Mode, key?: string): [Acc, Writer] {
  const fn = named(name, compute);
  const derive = (draft: any) => { const r = fn(draft); if (r instanceof Flight || r instanceof Promise) return (async () => landDraft(draft, r instanceof Flight ? await r.first : await r, key))(); return landDraft(draft, r, key); };
  if (mode.optimistic && mode.structured && mode.plain && !mode.derived) { const seed = () => (key && !mode.record ? [] : {}); const [truth] = (createStore as any)(derive, seed(), key ? { key } : undefined); const [view] = (createOptimisticStore as any)(() => truth, seed(), key ? { key } : undefined); return ro(() => view); }   // AC-3 over a plain-written question: the client's layer over the truth, so the owner trees (and hydration keys) match. (Until 2026-11-27 the server showed the truth and made the layer for its owner slot only: Solid's server ran a projection's fn at once and one over a pending store threw NotReadyError out of the component, solidjs/solid#5097, then stopped following its source when hydrated, #5146 — fixed in 2.0.4, which the runtime's peer range now asks for)
  if (mode.optimistic && mode.structured) { const [store] = (createOptimisticStore as any)(derive, key && !mode.record ? [] : {}, key ? { key } : undefined); return ro(() => store); }
  if (mode.optimistic && mode.derived) { const [get] = createOptimistic(fn as any, o as any); return ro(get as Acc); }   // AC-3 over an equation: the client's createOptimistic(fn), so the owner trees (and hydration keys) match
  if (mode.optimistic) { const [truth] = createSignal(fn as any, o as any); const [get] = createOptimistic(() => (truth as Acc)()); return ro(get as Acc); }
  if (mode.structured) {
    const [store] = (createStore as any)(async (draft: Record<string, unknown>) => { const r = fn(draft); const v = r instanceof Flight ? await r.first : await r; if (v && typeof v === "object") { for (const k of Object.keys(draft)) if (!(k in (v as object))) delete draft[k]; Object.assign(draft, v); } }, {});
    return ro(() => store);
  }
  const [get] = createSignal(fn as any, o as any); return ro(get as Acc);
}
const $memo = (name: string | null, fn: (prev: unknown) => unknown, o?: { loadingValue?: unknown }): Acc => createMemo(named(name, fn) as any, o as any) as Acc;
/** R-f-5, MO-10f: a JS fn's record or tuple result as a value whose parts are read where they are read — a getter
 *  per part on the result (`refs`: the parts that are accessors, called) — so reading one part reads no other. */
// MO-10f: a function part is the library's method bound to its object (its `this`), the same function on every read
const $lazy = (r: any, keys: (string | number)[], refs: (string | number)[]): Acc => { const o: any = keys.length && typeof keys[0] === "number" ? [] : {}; const bound = new Map<string | number, [unknown, unknown]>(); for (const k of keys) Object.defineProperty(o, k, { get: () => { if (refs.includes(k)) return r[k](); const v = r[k]; if (typeof v !== "function") return v; let b = bound.get(k); if (!b || b[0] !== v) bound.set(k, b = [v, v.bind(r)]); return b[1]; }, enumerable: true }); return () => o; };
/** MO-10i (ruled 2026-11-22): a read of a library's draft is a copy — what `.rx` holds of a draft is never the
 *  library's own object, which it may take back when its callback returns (`copyOf`). */
const $copy = (v: unknown): unknown => copyOf(v, new Map());
/** 09 MO-15a: the server checks no word (its build applies no effect, and a wrong word is the client's to show) */
const $word = <T>(_app: ServerApp, f: T): T => f;
const $deferred = (name: string, fn: (prev: unknown) => unknown, o?: { loadingValue?: unknown }): Acc => createDeferred(named(name, fn) as any, o as any) as Acc;
// a failure of the list is thrown where the list is read, as a memo's is: the projection is made at once, and a failure
// it read there escaped where the list is declared — a module's top level, beside no boundary (ref/mutants F12)
const $keyed = (name: string, key: string, fn: () => unknown, record = false): Acc => { const src = createMemo(named(name, () => leaves(fn())) as any); let failed: { e: unknown } | undefined; const p = createProjection(() => { try { const v = (src as Acc)(); failed = undefined; return v as any; } catch (e) { if (e instanceof NotReadyError) throw e; failed = { e }; return (record ? {} : []) as any; } }, (record ? {} : []) as any, { key } as any); return () => { if (failed) throw failed.e; return p; }; };
const $draft = (seed: unknown, body: (d: any) => void): Acc => { const p = createProjection(body as any, seed as any); return () => p; };
const $pre = (get: Acc): Acc => { const m = createMemo((st: any) => ({ cur: get(), prev: st ? st.cur : undefined })); return () => (m() as { prev: unknown }).prev; };
const $kept = (v: unknown): unknown => v;   // nothing is written here (SV-2): a kept value stays what it was
const $firstPaint = (f: () => unknown) => ({ loadingValue: untrack(f) });
/** SV-2: the apply half runs on the client, after hydration. The compute half is reactive scope — Solid's server runs it;
 *  an input's failure is an answer (E-12), not a server error. */
function $effect(_app: ServerApp, _n: number, inputs: () => unknown[], _apply: (p: unknown[]) => unknown, _at?: EffectPlace) {   // C-3c: no apply runs on the server (SV-2), so there is no run to count: the place is the browser's to say
  createEffect((() => { try { return inputs(); } catch (e) { if (e instanceof NotReadyError) throw e; return ERR; } }) as any, { effect() {}, error() {} } as any);
}
function $action(_app: ServerApp, _gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>, _k?: unknown) { return onServer("an action"); }
function $inferred(_app: ServerApp, f: (...a: unknown[]) => () => Generator<unknown, unknown, unknown>, numberOnly = false) {
  return numberOnly ? (...a: unknown[]) => awaitRun(f(...a)()) : onServer("an action");
}
/** AC-1l: no action and no apply runs on the server: a plain write. */
const $over = (w: { set: (v: unknown) => void }, v: unknown) => w.set(v);
function $now(_app: ServerApp, _fn: (...a: unknown[]) => unknown) { return onServer("an action"); }
/** SV-5a: a JS promise that rejects with a declared JS error class (imported by the program) is sent as it is, carrying
 *  its class's identity; the side branch only marks it, before Solid serializes it, and changes nothing else. */
const $awaited = (app: ServerApp, v: unknown) => {
  if (v instanceof Flight) return v.first;
  // a rejection of a declared class rejects on with what is sent for it (`markSendable`); anything else as it was
  if (app.jsClassIds.size && v && typeof (v as PromiseLike<unknown>).then === "function") return Promise.resolve(v).then(x => x, (err: unknown) => { throw app.markSendable(err) ?? err; });
  return v;
};
/** `x = await f() catch (e: C) => alt` (R-f-4): a matching rejection lands `alt` as the answer; others reject on. */
// R-f-4a: a rejection a `catch` takes is the await's answer — as the failure, marked; the catch's own answer is computed
// by the reader of the await (`caught`), outside it, where it reads its sources as any expression does
const $settle = (f: () => unknown, match: (err: unknown) => boolean) => { let p: unknown; try { p = f(); } catch (err) { if (err instanceof NotReadyError || !match(err)) throw err; return { __rxCaught: err }; } return p && typeof (p as Promise<unknown>).then === "function" ? (p as Promise<unknown>).then(v => v, err => { if (match(err)) return { __rxCaught: err }; throw err; }) : p; };
const $caught = (v: unknown, alt: (err: unknown) => unknown) => v !== null && typeof v === "object" && "__rxCaught" in (v as object) ? alt((v as { __rxCaught: unknown }).__rxCaught) : v;
/** CSS-2: a dynamic class with the view's scope class after it. */
const $scopedClass = (v: unknown, hash: string) => v == null || v === false || v === "" ? hash : `${v} ${hash}`;
/** R-11a: an attribute that reads ahead is a reader of its own in the browser (rt-web.ts `own`, the element's `ref`,
 *  which the server does not run); the server writes its value where the attribute was written (`served`). */
const $own = (_userRef: unknown, ..._attrs: [string, () => unknown][]) => undefined;
const $served = (f: () => unknown): unknown => f();
/** SV-7b: a client question — not asked on the server; the browser asks it once hydrated (Solid's \`ssrSource: "client"\`). */
const $clientQuestion = (o?: { loadingValue?: unknown }) => ({ ...(o ?? {}), ssrSource: "client" });
/** 12 SF-2: a server fn as the client calls it — every call a flight. Asked in reactive scope it is a question, one
 *  flight per arguments, as a JS import's; in imperative scope each call is a new request. \`fn\` is the module-level
 *  \`"use server"\` function (SF-7a): the body in place, or — once Solid's \`transformDirectives\` has made it a reference
 *  — a request to the server. */
function $serverRef(app: ServerApp, name: string, fn: (...a: unknown[]) => Promise<unknown>) {
  return (...args: unknown[]) => {
    const key = `${name}:${args.map(fmt).join(",")}`;
    const question = !!getObserver();
    if (question && app.flights.has(key)) return asked(app, key, app.flights.get(key)!);
    const fl = question ? flight(app, key) : new Flight(`${key}#${app.serverSeq++}`);
    // the app a body run in place belongs to: it reads it once, at its start, while this call is on the stack (12 SF-7a)
    let p: Promise<unknown>; const was = inPlace; inPlace = app; try { p = Promise.resolve(fn(...args)); } catch (e) { p = Promise.reject(e); } finally { inPlace = was; }
    p.then(v => fl.resolve(v), e => fl.reject(e));
    return question ? asked(app, key, fl) : fl;
  };
}
/** 12 SF-1d (2026-11-29): a wrapped server fn is the function its wrapper answered, as JavaScript sees it — its own
 *  members (a router cache's \`key\` and \`keyFor\`, \`GET\`'s \`id\` and \`url\`) and its own call: the wrapper's cache
 *  and what that cache reads (its version, which \`revalidate\` bumps) are the wrapper's, so no flight of the runtime's
 *  stands in front of it (serverRef's keeps the first answer while it is asked, and the wrapper was never called again:
 *  a revalidation refetched once, then nothing). The call only says which app a body run in place belongs to. */
function $serverWrap(app: ServerApp, _name: string, fn: (...a: unknown[]) => unknown) {
  return new Proxy(fn, { apply: (t, self, args) => { const was = inPlace; inPlace = app; try { return Reflect.apply(t, self, args); } finally { inPlace = was; } } });
}
/** SF-6: a server fn's body (a generator, as an action's), driven by promises — not by an action: it is no change of
 *  the client's — behind a wire that copies arguments and result and lets only declared failures through. */
function $serverCall(app: ServerApp, name: string, gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>, args: unknown[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // SF-6a: what the wire cannot carry is the program's error, named alike in a development and a production build
    // (sent as it is — its message names the fn and the value's path, nothing of the data — and said on the server)
    const fail = (msg: string): never => { const e = new Error(`WIRE_VALUE: ${name}: ${msg}`); markSafeError(e); console.error(`[reactivescript] ${e.message} (12 SF-6a)`); throw e; };
    let g: Generator<unknown, unknown, unknown>;
    try { g = gen(...args.map((a, i) => wireCopy(a, `argument ${i + 1}`, fail))); } catch (e) { reject(e); return; }
    const step = (input: unknown, thrown: boolean) => {
      const was = currentEq; currentEq = null; let r: IteratorResult<unknown, unknown>;   // the body's flights are not the asking equation's
      try { r = untrack(() => thrown ? g.throw(input) : g.next(input)); } catch (e) { reject(app.markSendable(e) ?? wireFailure(e)); return; } finally { currentEq = was; }   // SV-5a: a declared JS class crosses as itself, as a `.rx` one does
      if (r.done) { try { resolve(wireCopy(r.value, "its result", fail)); } catch (e) { reject(e); } return; }
      Promise.resolve(r.value).then(v => step(v, false), e => step(e, true));
    };
    step(undefined, false);
  });
}
function $hoisted(_app: ServerApp, _name: string, _get: Acc) {}
const $refresh = (_app: ServerApp, ..._a: unknown[]) => onServer("refresh")();
const $affects = onServer("affects");
const $onSettled = onServer("onSettled");                                       // EF-7: imperative scope only, and no imperative run happens here (SV-2a)
const $onFlush = onServer("onFlush");                                           // EF-8
const $until = onServer("until");                                               // AC-6: an action's, and no action runs here
const $preOr = (v: unknown, init: () => unknown) => v === undefined ? init() : v;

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
function $module(app: ServerApp, key: unknown, factory: (app: unknown) => Record<string, unknown>) { let m = app.modules.get(key); if (!m) { compiledAs(typeof key === "function" ? key : factory); m = factory(app); app.modules.set(key, m); } return m; }
// ---- context (RG-7): the server build's owner context, keyed by the declaration ----
const $owner = () => getOwner();
function $context(name: string, dflt: (() => unknown) | null): Ctx { return { name, id: Symbol(name), dflt, owner: getOwner(), dv: dflt ? { get: createMemo(dflt as any, { lazy: true } as any) as Acc } : null }; }   // lazy: a default is read where a part asks for it, so it may name what the module declares after the context (as the oracle and the interpreter have it)
// (a component runs under an owner. None here means the component was rendered by another copy of Solid than the one
// this runtime imports: a dev server that bundles the app with its development build of Solid and leaves the runtime
// to Node, which loads its own. Said in words: the bare failure was "Cannot read properties of null")
function $provide(c: Ctx, e: Entry) { const o = getOwner() as any; if (!o) throw new Error(`[reactivescript] provide ${c.name}: no owner. A component is rendered by one copy of Solid and @reactivescript/runtime runs on another — under a dev server, the app's modules on Vite's and the runtime on Node's. Solid's Vite plugin loads the runtime with the app's Solid when it finds it from the app's package.json: list @reactivescript/compiler there (the runtime is its dependency), or the runtime itself, or add @reactivescript/runtime to ssr.noExternal (11 CP-4a)`); o._context = { ...o._context, [c.id]: e }; }
function $use(c: Ctx, owner: Owner): Entry {
  let e = ((owner ?? getOwner()) as any)?._context?.[c.id];
  if (e) return e;
  if (c.dv) return c.dv;
  throw new Error(`RG-7b: no provision for ${c.name}`);
}
/** RG-7b: what is above a block for a context it is about to provide (`provide c = … use c …` reads it): asked
 *  before the provision is there; a context nothing provides above, with no default, fails where it is read. */
function $above(c: Ctx, owner: Owner): () => unknown {
  let e: Entry; try { e = $use(c, owner); } catch (err) { return () => { throw err; }; }
  return () => e.get ? e.get() : e.value;
}
function $useGet(c: Ctx, owner: Owner) { const e = $use(c, owner); return e.get ? e.get() : e.value; }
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
function $inst<T>(f: () => T): T { return (getOwner() ? runWithOwner(createOwner(), () => untrack(f)) : untrack(f)) as T; }   // (MO-10a, RG-6a: as rt-web.ts) with no owner above there is none to make one under: what needs one (`provide`) says so, as where two copies of Solid are loaded (CP-4a)

function $snapshot(get: Acc) { return untrack(get); }   // H-10: the committed value; R-8a: of a value that has never had one it throws, as `latest` does (R-12; Solid F-9: nothing to serve) — it handed Solid's pending mark on, and `got := x + "!"` wrote `#pending!`
const $errorClass = (app: ServerApp, name: string, params: string[], message: (...args: unknown[]) => unknown, id?: string) => errorClass(name, params, message, id ?? `${name}#${app.classSeq++}`);   // a declaration's identity, sent with its failures (SV-5a): the compiler's (`module#Name`), the same on both sides
const $catchMemo = (f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown, _truth?: unknown) => catchAcc(f, match, alt);   // (rt.ts: `truth` is what `refresh` re-asks, a client's word)
/** 14 DEV-1c: a development build's source, created under its key and shape; the server build is never a development build (DEV-1a): the call alone. */
const $key = <T,>(_app: ServerApp, _k: string, _shape: string, f: () => T): T => f();
const $site = <C,>(_k: string, c: C): C => c, $row = (_item: unknown): void => {};   // 14 DEV-8a, b: the component; nothing
const $throw = (e: unknown): never => { throw e; };
const $eq = (a: unknown, b: unknown) => a === b;
const $latest = (f: () => unknown) => latest(() => latestWhole(f()));
const $isPending = (f: () => unknown) => isPending(() => readWhole(f()));

// ---- views: compiled JSX (compile/jsx.ts, generate "ssr", hydratable) does the rest ----
// a value is formatted, a view is inserted. The text is escaped by the compiled view, which wraps every hole in Solid's
// `escape` (strings, and the strings of a list): escaping here as well showed `a < b` as `a &lt; b` (2026-11-24)
const $show = (v: unknown) => v == null || typeof v === "boolean" ? undefined : isView(v) ? v : fmt(v);   // JSX's: `undefined`, `null` and a boolean show nothing (2026-11-29)
/** RG-4c: a view a component was given, shown with what it knows. `plain`: plain content is taken as well, shown as it is, and a function of no parameter is a thunk, as JSX has it. */
function $view(c: unknown, f: (view: unknown) => unknown, plain?: boolean) { return typeof c === "function" && (!plain || c.length) ? f(c) : $kids(c); }
/** RG-4c: whether a view was given, asked without making it (rt-web.ts). */
function $ask<T>(f: () => T): T { const was = ASK.on; ASK.on = { owner: getOwner() }; try { return f(); } finally { ASK.on = was; } }
/** `{props.part}` of a prop declared `View`: one that was not given shows nothing. */
const $opt = (v: unknown) => v === undefined ? v : isView(v) ? v : fmt(v);
/** `{props.children}`: a component's children — a view, a list of views and strings (what JSX and a JS library pass), or a value to show. */
const $kids = (v: unknown) => v == null || typeof v === "boolean" || Array.isArray(v) || isView(v) ? v : fmt(v);
/** A failure of another class passes to the boundary above (R-f-4): a rethrow from the fallback, as on the client. */
function $TypedErrored(props: { classes: unknown[]; fallback: (err: Acc) => unknown; children: unknown }) {
  const out = createComponent(Errored as any, {
    fallback: (err: Acc) => { const ok = createMemo(() => isA(err(), props.classes)); if (!ok()) throw err(); return props.fallback(err); },
    get children() { return props.children; },
  });
  return out;
}
export {
  $jsError as jsError, $api as api, $prim as prim, $reg as reg, $jsClass as jsClass, $lookup as lookup, $dget as dget, $dset as dset,
  $source as source, $question as question, $memo as memo, $lazy as lazy, $copy as copy, lentCall as lent, $word as word, lentNew, lentOn, lendFn, lendEach,
  $deferred as deferred, $keyed as keyed, $draft as draft, $pre as pre, $kept as kept, $firstPaint as firstPaint, $effect as effect, $action as action, $inferred as inferred,
  $now as now, $awaited as awaited, $over as over, $settle as settle, $caught as caught, WebPortal as Portal, $scopedClass as scopedClass, $own as own, $served as served,
  $clientQuestion as clientQuestion, $serverRef as serverRef, $serverWrap as serverWrap, $serverCall as serverCall, $hoisted as hoisted, $until as until,
  $onSettled as onSettled, $onFlush as onFlush, $refresh as refresh, $affects as affects, $preOr as preOr, $result as result, $parts as parts, $module as module,
  $owner as owner, $context as context, $provide as provide, $use as use, $above as above, $useGet as useGet, runWithOwner, $names as names, $inst as inst,
  $snapshot as snapshot, $errorClass as errorClass, isA, PANIC, tryCatch, catchRead, $catchMemo as catchMemo, $key as key, $site as site, $row as row, $throw as throw,
  $eq as eq, untrack, omit, $latest as latest, $isPending as isPending, $show as show, $view as view, $ask as ask, $opt as opt, $kids as kids,
  $questionLayered as questionLayered, $questionGuessedStore as questionGuessedStore, $questionDerived as questionDerived, $questionGuessed as questionGuessed, $questionStore as questionStore, $questionSignal as questionSignal,
  $signalSource as signalSource, $storeSource as storeSource,
  $TypedErrored as TypedErrored,
};
type AppOpts = NonNullable<Parameters<typeof makeApp>[0]>;
const HOST_APP = Symbol.for("reactivescript.app");            // the request's app, in its event's locals
const REQUEST_APP = Symbol.for("reactivescript.request-app");   // the app whose stream this request event is
/** The apps the runtime made for JavaScript (`pageApp`), with the options each was made with: the first `createApp` of
 *  the same request is that app (MO-13g). */
const madeForJs = new WeakMap<ServerApp, AppOpts>();
/** The apps of renders outside a request, each by its render's identity (Solid's hydration writer: one object for
 *  each call of renderToString or renderToStream, never reused), so an app goes with its render. */
const renderApps = new WeakMap<object, ServerApp>();
/** The render the caller is in, and the request's event where there is one: the request scope's, else the one an
 *  integration put on the caller's own render (where the scope does not follow an await). */
function whereAmI(): { render: Render | undefined; ev: Ev | undefined } { const render = currentRender(); return { render, ev: scopeEvent() ?? render?.event }; }

const nowhere = () => { const { render, ev } = whereAmI(); return !render && !ev; };

/** MO-13g: what a request's app keeps for the request. The modules JavaScript instantiates in it are under `owner`, a
 *  root of the runtime's own that no render owns — two renders of one request read the same live state, and the first
 *  to end takes nothing with it. Each render of the request that uses the app holds it open (`renders`), as does a
 *  host that asked (`holdRequest`); when the last hold goes, the state is released at the end of that turn of the event
 *  loop (a render that follows at once takes it over), and a use after that is refused. Solid's request event has no
 *  end to listen for; a request nothing held is released with its event, by the garbage collector. */
type RequestState = { owner: Own | null; dispose: (() => void) | null; holds: number; renders: Set<object>; timer: ReturnType<typeof setTimeout> | null; released: boolean };
const requestStates = new WeakMap<ServerApp, RequestState>();
function stateOf(app: ServerApp): RequestState {
  let s = requestStates.get(app);
  if (!s) requestStates.set(app, s = { owner: null, dispose: null, holds: 0, renders: new Set(), timer: null, released: false });
  return s;
}
const RELEASED = (what: string) => `${what} was used in a request whose state has been released: every render of the request that used it had ended, and a turn of the event loop passed with none open. What it would read now is disposed, so it is refused. Start the later render before the earlier one ends, or in the same turn; or hold the request's state across the gap: const release = holdRequest() where the request begins (inside provideRequestEvent), release() when it is answered (MO-13g)`;
function hold(s: RequestState): () => void {
  s.holds++; if (s.timer !== null) { clearTimeout(s.timer); s.timer = null; }
  let done = false;
  return () => {
    if (done) return; done = true;
    if (--s.holds > 0 || s.released || s.timer !== null) return;
    s.timer = setTimeout(() => { s.timer = null; if (s.holds === 0) release(s); }, 0);
  };
}
function release(s: RequestState) {
  if (s.released) return;
  s.released = true; const d = s.dispose; s.dispose = null; s.owner = null; s.renders.clear();
  d?.();
}
/** The request's app is used under `render`: that render holds the request's state until it ends. */
function heldBy(s: RequestState, render: Render | undefined) {
  if (!render || s.renders.has(render.key)) return;
  s.renders.add(render.key);
  const let_go = hold(s);
  runWithOwner(render.root as never, () => onCleanup(() => { s.renders.delete(render.key); let_go(); }));
}
/** The owner a request's modules are rooted under, made at the first of them. */
function requestOwner(s: RequestState): Own {
  if (!s.owner) runWithOwner(null, () => createRoot(dispose => { s.owner = getOwner() as Own; s.dispose = dispose; }));
  return s.owner!;
}
/** MO-13g: keeps the state of the request being answered (the request event's) until the function it returns is
 *  called, whatever renders start and end meanwhile: for a host that renders twice in one request with an await
 *  between (a head, then the page). Outside a request event there is nothing to hold, and it throws. */
export function holdRequest(): () => void {
  const ev = scopeEvent();
  if (!ev) throw new Error(`holdRequest() was called outside a request: it holds the state of Solid's request event, so call it inside provideRequestEvent({ request, locals: {} }, () => …) from "@solidjs/web/storage" (MO-13g)`);
  const s = stateOf(pageApp("holdRequest()"));
  if (s.released) throw new Error(RELEASED("holdRequest()"));
  return hold(s);
}
/** MO-13g: the app a JS importer's use of an `.rx` module belongs to — the request's (the app that streams it, the first
 *  `createApp` made inside it, else one made here and kept in the event's locals); outside a request, the render's: one
 *  per call of renderToString or renderToStream, gone with it. Never the process's. */
function pageApp(what: string): ServerApp {
  const { render, ev } = whereAmI();
  if (ev) {
    const l = (ev.locals ??= {}); let a = l[HOST_APP] as ServerApp | undefined;
    if (!a) { const o: AppOpts = { request: ev.request }; a = makeApp(o); madeForJs.set(a, o); l[HOST_APP] = a; }
    const s = stateOf(a);
    if (s.released) throw new Error(RELEASED(what));
    heldBy(s, render);
    return a;
  }
  if (!render) throw new Error(`${what} was used on the server outside a render and outside a request, so there is no page its module's state could belong to (it is never the process's: every request would share it). Use it while a Solid render runs (renderToString, renderToStream: the state is that render's), or inside Solid's request event (provideRequestEvent({ request, locals: {} }, () => …) from "@solidjs/web/storage": the state is that request's)${what.startsWith("an .rx component") ? ", or pass the app: components(pages, createApp({ request })) (CP-4d)" : " (MO-13e)"}`);
  let a = renderApps.get(render.key);
  if (!a) renderApps.set(render.key, a = makeApp());
  return a;
}
/** An app: a request (SV-4). Made inside a request's event it is that request's app, the one every JS importer of an
 *  `.rx` module finds (MO-13g); where the runtime had already made one for such an importer, it is that app. */
export function createApp(opts: AppOpts = {}): ServerApp {
  const ev = scopeEvent();
  const had = ev?.locals?.[HOST_APP] as ServerApp | undefined;
  if (had && madeForJs.has(had)) { Object.assign(madeForJs.get(had)!, opts); madeForJs.delete(had); return had; }
  const app = makeApp(opts);
  if (ev && !had) (ev.locals ??= {})[HOST_APP] = app;
  return app;
}
/** 12 SF-7a: the app a server function's body runs in (`globalThis.__rx_app`, which the compiled body reads once, at its
 *  start). Called in place (`serverRef`, during a render, or where nothing turned the body into a request), the caller's
 *  app; answering a request to the function, the request's (`pageApp`: the one its event holds, else one made for that
 *  request and kept in its event), never another request's or the last render's. Outside a request and a render it
 *  throws: a body there would have no request to answer. */
let inPlace: ServerApp | null = null;
let assigned: unknown = undefined;   // a runtime of the browser's in the same process (tests) writes it the old way
export function serverApp(): ServerApp {
  return inPlace ?? (assigned as ServerApp | undefined) ?? pageApp("a server fn's body");
}
// (the global answers nothing where there is no app, rather than throw at whatever reads globals: the compiled body's
// first use of it then fails; `serverApp` says why)
Object.defineProperty(globalThis, "__rx_app", { configurable: true, get: () => { try { return serverApp(); } catch { return undefined; } }, set: (v: unknown) => { assigned = v; } });
const moduleSeq = new WeakMap<object, number>();
/** MO-13h: a module a JS importer instantiates is a root of its own, not under the owner that first used it: in a
 *  request's app, under the request's own owner (`requestOwner`: it lasts as the request does, not as its first render
 *  does); in a render's app, under that render's root owner. Its nodes' ids start from the render's id and the module's
 *  name, the same on both sides wherever the first use is. */
function rooted(factory: (rt: unknown) => Record<string, unknown>, name: string | undefined) {
  return (rt: unknown) => {
    const { render, ev } = whereAmI();
    let parent: Own | null = render?.root ?? null;
    if (ev && ev.locals?.[HOST_APP] === rt) {
      const s = stateOf(rt as ServerApp);
      if (s.released) throw new Error(RELEASED(`the compiled .rx module ${name ?? "of a package"}`));
      parent = requestOwner(s);
    }
    const n = moduleSeq.get(rt as object) ?? 0; moduleSeq.set(rt as object, n + 1);
    return runWithOwner(parent as never, () => createRoot(() => factory(rt), { id: (render?.root.id ?? "") + moduleRootId(name, n) }));
  };
}
/** MO-13i: JavaScript's call of a compiled fn, by its `this` (`.rx` calls it with none); and, for an accessor a fn
 *  answered `.rx`, what makes its parts. */
const JS_CALL = {};
const PARTS = new WeakMap<Acc, () => unknown>();
/** A `ref` parameter given by JavaScript: a function is the accessor, anything else the value. */
const accessor = (v: unknown): Acc => typeof v === "function" ? v as Acc : () => v;
/** An export called by JavaScript; `refs`: which of its parameters are `ref`. */
const callExport = (f: (...a: unknown[]) => unknown, a: unknown[], refs: number[] | undefined) => { if (!refs) return f(...a); a = [...a]; for (const i of refs) a[i] = accessor(a[i]); return f.apply(JS_CALL, a); };
/** The id of a module's root: its name, in the letters a hydration key is written with. */
const moduleRootId = (name: string | undefined, n: number) => name === undefined ? `rx${n}_` : `rx_${name.replace(/[^A-Za-z0-9]/g, c => "_" + c.charCodeAt(0).toString(36))}_`;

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

/** CP-4d: an `.rx` module's components for a JS host (`import pages from "./pages.rx?rx-lib"`; `const { Home } =
 *  components(pages)`): Solid components bound to the request's app (SV-4: module state is per request), or outside a
 *  request to the render's (`pageApp`), or to the app passed (`components(pages, createApp({ request }))`). Outside
 *  both, rendering one throws rather than share one app's module state across unrelated renders. */
export function components<T extends Record<string, unknown>>(factory: (rt: unknown) => T, app?: ServerApp, name?: string): T {
  const made = new Map<string, unknown>();
  // MO-13h, MO-13g (2026-11-23): a module the plugin named is rooted as a package's is — under the request's owner in a
  // request (it lasts as the request does, whichever of its renders ends first), under the render's root otherwise — and
  // its ids are the browser's. Unnamed (a host that hands `components` a factory of its own making), as before.
  const id = name ?? (factory as { __rxName?: string }).__rxName;
  const inst = id === undefined ? factory : rooted(factory as never, id);
  return new Proxy({} as T, { get: (_, k) => typeof k !== "string" ? undefined : made.get(k) ?? (made.set(k, (props: unknown) =>
    (($module(app ?? pageApp("an .rx component imported with ?rx-lib"), factory, inst as never) as Record<string, (p: unknown) => unknown>)[k])(props)), made.get(k)) });
}

/** MO-13e: a compiled `.rx` module as a Solid library for JavaScript (a `.tsx` app): each export as a function of the
 *  page's app (`pageApp`: the request's, else the render's) — a component, a source's or an equation's accessor, a fn,
 *  an action, an error class. The module is instantiated at its first use there, in a root of its own (`rooted`); `name`
 *  is the module's, as `rx-lib` writes it (`<package>/<module>`). An `.rx` program of the same page instantiates the
 *  same factory in the same app (`__rx`, MO-13c): one instance. */
export function library<T extends Record<string, unknown>>(factory: (rt: unknown) => T, name?: string | ServerApp, app?: ServerApp): T {
  return typeof name === "object" ? primitives(factory, undefined, {}, false, name) : primitives(factory, name, {}, false, app);
}
/** MO-13i: `library`, for a module whose exported fns hand out parts or take `ref` parameters (`refs`, by name). `stateless`:
 *  the module holds nothing between two calls, so where nothing renders and no request is answered each call has an app
 *  of its own (MO-13g), shared with nobody.
 *  Its own name, so that a package compiled for this runtime does not link against one that would hand out less. */
export function primitives<T extends Record<string, unknown>>(factory: (rt: unknown) => T, name: string | undefined, refs: Record<string, number[]>, stateless?: boolean, app?: ServerApp): T {
  const made = new Map<string, unknown>();
  const root = rooted(factory, name);
  const inst = (k: string) => stateless && !app && nowhere() ? (compiledAs(factory), factory(makeApp())) as Record<string, any> : $module(app ?? pageApp(`${k}, an export of the compiled .rx module ${name ?? "of a package"},`), factory, root as never) as Record<string, any>;
  return new Proxy({} as T, { get: (_, k) => typeof k !== "string" ? undefined : made.get(k) ?? (made.set(k, Object.defineProperty((...a: unknown[]) => callExport(inst(k)[k], a, refs[k]), Symbol.hasInstance, { value: (e: unknown) => { const c = inst(k)[k]?.cls; return typeof c === "function" && e instanceof c; } })), made.get(k)) });
}
/** SV-5a: the copies `markSendable` made, which are what is sent. */
const SENT = new WeakSet<object>();
/** SV-5a, a library-cache adapter: `fn` with its rejections (and throws) of a JS error class the request's app declares
 *  marked safe to send, before anything else sees them. For a library that serializes a promise itself, as
 *  `@solidjs/router`'s `query` does: `export const getPerson = query(sendErrors(fetchPerson), "person")`. Outside an app's
 *  request, and on the client, it changes nothing. */
export function sendErrors<F extends (...a: any[]) => unknown>(fn: F): F {
  // what is sent for `e` (its sendable copy, SV-5a), or `e` itself where nothing declares its class or no app is asking
  const sendable = (e: unknown) => { const l = (getRequestEvent() as { locals?: Record<PropertyKey, unknown> } | undefined)?.locals; return ((l?.[REQUEST_APP] ?? l?.[HOST_APP]) as { markSendable?: (e: unknown) => unknown } | undefined)?.markSendable?.(e) ?? e; };
  return ((...a: unknown[]) => {
    let r: unknown;
    try { r = fn(...a); } catch (e) { throw sendable(e); }
    return r && typeof (r as PromiseLike<unknown>).then === "function" ? Promise.resolve(r).then(v => v, e => { throw sendable(e); }) : r;
  }) as F;
}
