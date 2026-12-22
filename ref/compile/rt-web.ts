// The browser runtime (10-server SV-3): the `__rt` API of ref/compile/rt.ts over solid-js's DOM build, so a compiled
// program can mount on a page — or hydrate one the server runtime (rt-server.ts) streamed. Views are JSX that Solid's
// compiler lowers (compile/jsx.ts, generate "dom", hydratable); what remains here is the reactive lowering, which must
// create the same owners in the same order as rt-server.ts so each takes the same hydration id on both sides.
export { onEffectCleanup } from "./cleanup.ts";
import { onCleanup } from "solid-js";
import { guardedFlush, guardedSettled, ownChange, registerEffect } from "./effect.ts";
import { sliced, marked, task } from "./commit.ts";
import { voided } from "./voided.ts";
import { keeper } from "./keep.ts";
import { eventTarget } from "./event.ts";
import { acquisitions, collecting, onEffectCleanup } from "./cleanup.ts";
import { scalars } from "./scalars.ts";
import { local, localRecord } from "./local.ts";
import { ABI, refuseOlder } from "./abi.ts";
import { rootWrite, pathWrite, guessInto, duplicateKeys } from "./store.ts";
import { keyedQuestion, projected } from "./question.ts";
import { componentKey } from "./key.ts";
import { shown } from "./shown.ts";
import { watched } from "./panic.ts";
import { renderPrefix } from "./render-id.ts";
import { primsSolid } from "./prims-solid.ts";
import { setupFirst } from "./setup-first.ts";
import { Portal as WebPortal } from "@solidjs/web";
import { getObserver, DEV, sharedConfig } from "solid-js";
import { createErrorBoundary } from "solid-js/internal";
import {
  createSignal, createMemo, mapArray, createEffect, createRenderEffect, createOwner, createOptimistic, createOptimisticStore, createStore, createProjection, createDeferred, createContext,
  Show, For, Loading, Errored, createComponent,
  flush, untrack, latest, isPending, action, refresh, affects, until, onSettled, onFlush, NotReadyError, getOwner, runWithOwner, omit,
} from "solid-js";
import { getContext, setContext, setSnapshotCapture, snapshot, deep } from "@solidjs/signals";
import { hydrate, render } from "@solidjs/web";

// Snapshot capture belongs to Solid, so nested synchronous host calls
// (including another app's) must leave restoration to the outermost one.
let inModuleHost = false;

// 05 H-9 / Solid D-23: `isPending(fn)` judges the reads fn makes, never its return value, so `pending? x` over a structured
// value (a store, a keyed projection) reads its keys — Solid's "whole-store questions are asked through reads"
const readWhole = (v: unknown) => { if (v !== null && typeof v === "object") Reflect.ownKeys(v); return v; };
/** `latest x` (R-12) of a store is its whole value, read inside `latest` and handed out as a snapshot: a later read of a
 *  field outside `latest` would be a tracked read of the store (found by desk9-rx-7: `len(latest rows)` held a `loading on`). */
/** A store's whole value, copied by reading through the store (so a guess still in flight shows, as R-12 asks of
 *  `latest`); Solid's `deep(v)` serves the landed frame and would drop the guess (found by desk9-rx-7). */
const readCopy = (v: unknown): unknown => v === null || typeof v !== "object" ? v : Array.isArray(v) ? v.map(readCopy) : Object.fromEntries(Object.keys(v).map(k => [k, readCopy((v as any)[k])]));
// snapshot leaves plain values alone. Read through the proxy for tracking and optimism.
const latestWhole = (v: unknown) => {
  const read = projected.get(v as object);
  return read ? read() : snapshot(v) !== v ? readCopy(v) : v;
};
export { flush };
export type Acc = () => unknown;
export type Writer = { set: (v: unknown) => void; path: (keys: (string | number)[], v: unknown) => void; guess: (v: unknown, keys?: (string | number)[]) => void };
export type Entry = { get?: Acc; w?: Writer; value?: unknown };

// ---------------------------------------------------------------- values
export const ERR = { toString: () => "#error" }; export const PENDING_MARK = { toString: () => "#pending" };
export const fmt = (v: unknown): string => v === ERR ? "#error" : v === PENDING_MARK ? "#pending" : v === undefined ? "undefined" : typeof v === "string" ? v : JSON.stringify(v);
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
 *  reaches the nearest boundary even inside a JS `try`). The fallback is decided when read, so a change of class re-decides it. */
/** `truth`: an equation's own memo under the boundary (`x = await … catch …`), which `refresh x` re-asks (AC-4). */
const catchTruth = new WeakMap<() => unknown, () => unknown>();
function catchAcc(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown, truth?: () => unknown): () => unknown {
  const acc = untrack(() => createErrorBoundary(() => readWhole(f()), (err: () => unknown) => new Fallback(() => { const e0 = err(); return match(e0) ? alt(e0) : new Forward(e0); })));
  const read = () => unwrapFallback(acc());
  if (truth) catchTruth.set(read, truth);
  return read;
}
/** Imperative scope: an ordinary try. */
function tryCatch(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): unknown {
  try { return f(); } catch (err) { if (err instanceof NotReadyError || !match(err)) throw err; return alt(err); }
}
/** `e catch (x: C) => alt` read where it was written. In reactive scope it is `catchAcc`'s boundary. Read with no observer —
 *  a component `fn` called from a handler — it is a snapshot (04 R-8): the committed value, or `alt` on a matching failure
 *  (R-f-7), as `tryCatch`; a fresh boundary there would have no committed value while a question is out (S-catch-snapshot). */
function catchRead(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): unknown {
  return setup.reading() ? catchAcc(f, match, alt)() : tryCatch(f, match, alt);
}
class Fallback { get: () => unknown; constructor(g: () => unknown) { this.get = g; } }
/** E-4/E-5: a seed with a `peek` in it (`seed` below), read by a memo of its own (`seeding`). */
/** E-4: a waiting setup call's arguments, read once (setup-first.ts); `peek` as the emitted code calls it (`__rt.untrack`). */
type Made = Acc & { ref?: Acc };
const setup = setupFirst({ createMemo: createMemo as never, createOwner: createOwner as never, getObserver, getOwner, pending: e => e instanceof NotReadyError, runWithOwner: runWithOwner as never, untrack: untrack as never });
class Seeding { f: () => unknown; constructor(f: () => unknown) { this.f = f; } }
function unwrapFallback(v0: unknown): unknown { let v = v0; if (v instanceof Fallback) v = v.get(); if (v instanceof Forward) throw (v as Forward).err; return v; }
const NO_PROVISION: Entry = {};
class Forward { err: unknown; constructor(e: unknown) { this.err = e; } }

// ---------------------------------------------------------------- the wire (12 SF-6; a copy of ref/src/failure.ts's)
function wireCopy(v: unknown, where: string, fail: (msg: string) => never): unknown {
  if (v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map((x, i) => wireCopy(x, `${where}[${i}]`, fail));
  if (typeof v === "object") { const proto = Object.getPrototypeOf(v); if (proto === Object.prototype || proto === null) { const o: Record<string, unknown> = {}; for (const k of Object.keys(v as object)) o[k] = wireCopy((v as Record<string, unknown>)[k], `${where}.${k}`, fail); return o; } }
  return fail(`${where} is ${typeof v === "function" ? "a function" : `an instance of ${(v as object).constructor?.name ?? "a class"}`}, which the wire cannot carry: send data`);
}
const wireFailure = (err: unknown): unknown => err instanceof Error && (err.constructor as { declared?: boolean }).declared ? err : new Error("Internal Server Error");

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
/** MO-10i (2026-11-22): what a JS fn is lent of a draft: a copy — and in a development build (Solid's `DEV`) one that
 *  refuses to be changed, saying why. A change made to it would be made to the copy, and lost without a word. */
function lent(v: unknown, to: string): unknown {
  if (!DEV || v === null || typeof v !== "object") return v;
  const refuse = (): never => { throw new Error(`${to}(…) changed what it was given: a copy of a draft, so the change would be lost. If ${to} is meant to change the draft in place, declare that parameter \`draft\` in its .d.rx (\`export fn ${to}(draft list: …)\`), and it is given the draft itself; if it needs a value of its own to change, pass one (\`${to}([...d.items])\`). (MO-10i)`); };
  const seen = new WeakMap<object, unknown>();
  const wrap = (x: any): any => {
    if (x === null || typeof x !== "object") return x;
    const proto = Object.getPrototypeOf(x);
    if (!Array.isArray(x) && proto !== Object.prototype && proto !== null) return x;   // a Map, a Set, an iterator, an instance of a class: itself
    let p = seen.get(x); if (p) return p;
    p = new Proxy(x, { get: (t, k, r) => wrap(Reflect.get(t, k, r)), set: refuse, deleteProperty: refuse, defineProperty: refuse, setPrototypeOf: refuse });
    seen.set(x, p); return p;
  };
  return wrap(v);
}
export function createApp(opts: {
  root: any;
  /** Hydration key prefix for this root. Use the same prefix on the server. */
  renderId?: string;
  conformance?: boolean;
  api?: Record<string, (...a: any[]) => unknown>;
}) {
  const renderId = renderPrefix(opts.renderId);
  const flights = new Map<string, Flight>();
  const lastKey = new Map<string, string>();
  const truthOf = new WeakMap<Acc, Acc>();                                  // an optimistic signal-form source: its guess layer -> its question
  const registry = new Map<string, Entry[]>();
  const contexts = new Map<string, ReturnType<typeof createContext<Entry | undefined>>>();
  const storeAccs = new WeakSet<object>();
  const modules = new Map<unknown, Record<string, unknown>>();
  // An equation's hoisted awaits, re-asked with it by `refresh`. They are emitted just before the equation and claimed
  // by its accessor when it registers, so a refresh reaches only its own instance's (never a disposed mount's).
  const hoistedBy = new Map<string, Acc[]>();
  const hoistedOf = new WeakMap<Acc, Acc[]>();
  const log: string[] = [];
  let currentEq: string | null = null; let serverSeq = 0; let classSeq = 0;
  const jsErrors = new Map<string, unknown>();   // MO-8: one class per declared JS error, per app
  type Ctx = { name: string; ctx: ReturnType<typeof createContext<Entry | undefined>>; dflt: (() => unknown) | null; owner: ReturnType<typeof getOwner>; dv: Entry | null };
  // During hydration Solid runs a compute under `subFetch` to learn its inputs, with `fetch` and `Promise` mocked, and keeps
  // the server's answer (SV-3b). A flight asked there is that trace, not a question: it is not registered.
  const tracing = () => { let ran = false; new Promise(() => { ran = true; }); return !ran; };
  const flight = (key: string) => { if (tracing()) return new Flight(key); let f = flights.get(key); if (!f) { f = new Flight(key); flights.set(key, f); } if (currentEq) lastKey.set(currentEq, key); return f; };
  const named = <T extends (...a: any[]) => unknown>(name: string | null, fn: T): T => (name ? ((...a: unknown[]) => { const was = currentEq; currentEq = name; try { return fn(...a); } finally { currentEq = was; } }) as T : fn);

  /** E-4/E-5: a source whose seed peeks (`seed`, which the emitters call for a seed with a `peek` in it). The seed is
   *  read by a memo of its own, made where the source is declared. Solid creates a component before the data it is
   *  handed has landed (an ancestor's `await` with no loading region between them), and a pending read in the
   *  component's body marks the computation creating it pending even when caught (CAUGHT_REACTIVE_READ): the boundary
   *  above the ancestor re-ran it from scratch, re-asking the ancestor's question, and never showed it (f22). In a memo
   *  of its own the read waits as any read does; the source is made from the memo's answer, under its component, by
   *  its first reader, which holds until the data lands (E-5: a region mounted by the frame its data lands in seeds
   *  from that data). A plain write before that is the source's first value. Solid's dev-only strict read (an
   *  untracked read of a pending value in a component body) is the case handled here, so it is off for the seed. */
  const seeding = (name: string, f: () => unknown, guessed: boolean, key: string | undefined): [Acc, Writer] => {
    const owner = getOwner();
    const first = createMemo(() => (untrack as (f: () => unknown, label?: unknown) => unknown)(f, false)) as Acc;
    let real: [Acc, Writer] | null = null;
    const make = (v: unknown) => (real ??= runWithOwner(owner, () => app.source(name, v, guessed, key)) as [Acc, Writer]);
    const ready = () => real ?? make(first());
    return [(() => ready()[0]()) as Acc, {
      set: v => { if (!real && typeof v !== "function") make(v); else ready()[1].set(v); },
      path: (keys, v) => ready()[1].path(keys, v),
      guess: (v, keys) => ready()[1].guess(v, keys),
    }];
  };

  const app = {
    root: opts.root,
    log, flights, lastKey, asyncError: null as unknown,
    /** Mount `view` on the root: build it, or (SV-3) adopt the page the server streamed into it. */
    mount(view: () => unknown, hydrating = false) {
      const options = { renderId };
      // CP-4e: the root names its app, for a JS host's call into an .rx module's functions under it
      const rooted = () => { setContext(APP, app); return view(); };
      const dispose = hydrating ? hydrate(rooted as never, app.root, options) : render(rooted as never, app.root, undefined, options);
      // Solid clears the container on disposal. A repeated call could erase a later mount.
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        dispose();
      };
    },

    // the prelude: what `import pure { … } from "./prelude"` and the built-in names refer to
    eventTarget,
    acquire: acquisitions(f => { if (getOwner()) onCleanup(f); }, onEffectCleanup),
    detached: (f: () => unknown) => runWithOwner(null, f),
    abi: ABI,   // CP-4f
    b: {
      ...scalars,
      len: (x: unknown) => (Array.isArray(x) || typeof x === "string") ? x.length : (typeof x === "object" && x) ? Object.keys(x).length : 0,
      str: (x: unknown) => fmt(x),
      map: (xs: unknown[], f: (x: unknown, i: number) => unknown) => xs.map(f),
      filter: (xs: unknown[], f: (x: unknown) => unknown) => xs.filter(f),
      sum: (xs: number[]) => xs.reduce((a, b) => a + b, 0),
      every: (xs: unknown[], f: (x: unknown) => unknown) => xs.every(f),
      indexOf: (xs: unknown[], f: (x: unknown) => unknown) => xs.findIndex(f),
      fail: (msg: string) => { throw Object.assign(new Error(msg), { panic: true }); },   // R-f-3: a JS throw — a panic, not in the failure row
      fetch: (key: string) => opts.api?.fetch ? opts.api.fetch(key) : flight(String(key)),
      log: (...a: unknown[]) => { log.push(`log(${a.map(fmt).join(", ")})`); },
    } as Record<string, any>,
    /** `import pure { f } from "./api"`: every function is a flight keyed by its name and formatted arguments. */
    /** MO-8: a class `api.d.rx` declares as an error: the real module's, or (in the harness) a stand-in `C(message)`. */
    jsError: (name: string) => jsErrors.get(name) ?? (jsErrors.set(name, (opts.api?.[name] as unknown) ?? errorClass(name, ["message"], (m?: unknown) => m ?? name, `${name}#${classSeq++}`)), jsErrors.get(name)),
    api: (name: string) => opts.api ? (opts.api[name] ?? (() => { throw new Error(`./api has no ${name}`); })) : (...a: unknown[]) => flight(`${name}:${a.map(fmt).join(",")}`),
    /** MO-10: the scenario prelude's `./prims` — Solid primitives, as a library writes them (`ref/compile/prims-solid.ts`). */
    prim: (name: string) => primsSolid({ createSignal: createSignal as any, createMemo: createMemo as any })[name] ?? (() => { throw new Error(`./prims has no ${name}`); }),

    // ---- the scenario harness's view of names (handler rows reach any live binding by name) ----
    reg(name: string, e: Entry) {
      // A scenario drives bindings by name. App and library instances live
      // only as long as their Solid owner, even with an older compiler.
      if (opts.conformance) {
        let entries = registry.get(name);
        if (!entries) registry.set(name, (entries = []));
        entries.push(e);
      }
      const h = hoistedBy.get(name);
      if (h && e.get) { hoistedOf.set(e.get, h); hoistedBy.delete(name); }
    },
    /** SV-5a: a JS module's error class, declared in its `.d.rx`: `id` is that declaration (as rt-server.ts). */
    // the fields an error class's declaration names are the server's to choose (SV-5a): nothing to do with them here
    jsClass<T>(C: T, id: string, _fields?: string[]): T { if (typeof C === "function" && !jsClassIds.has(C as object)) { jsClassIds.set(C as object, id); if (!jsClassById.has(id)) jsClassById.set(id, C as object); } return C; },
    lookup(name: string): Entry { const l = registry.get(name); if (!l?.length) throw new Error(`unbound ${name}`); for (let i = l.length - 1; i >= 0; i--) if (l[i].w) return l[i]; return l[l.length - 1]; },
    dget(name: string, live = false) { const e = app.lookup(name); return e.get ? (live ? e.get() : app.snapshot(e.get)) : e.value; },   // live: inside a probe (R-12), the read itself
    dset(name: string, keys: (string | number)[], v: unknown, guess = false) { const w = app.lookup(name).w; if (!w) throw new Error(`W-1: write to non-source ${name}`); if (guess) w.guess(v, keys); else if (keys.length) w.path(keys, v); else w.set(v); },

    // ---- declarations ----
    /** `source x := e`: atomic → a signal; structured → a store behind a signal slot, so the root can be replaced (ST-1, ST-2a). */
    /** With a guess written to it (AC-3), the writable is the truth and an optimistic layer derives from it: plain writes
     *  go to the truth, guesses to the layer, and each guess ends when its action's hold commits, showing the truth then. */
    /** ST-4a: `source xs key id := …` — a new value written to it is reconciled by its key: a row whose key is kept
     *  keeps its identity (and what is declared in its row's region), wherever the new list puts it. */
    source(name: string, init: unknown, guessed = false, key?: string): [Acc, Writer] {
      if (init instanceof Seeding) return seeding(name, init.f, guessed, key);
      if (typeof init === "object" && init !== null) {
        if (key !== undefined) duplicateKeys(name, key, init);
        const [store, setStore] = createStore(init as any); const [get, set] = createSignal<unknown>(store);
        const write = rootWrite(setStore, name, key);
        const w: Writer = {
          set: v => {
            if (typeof v === "function" || (typeof v === "object" && v !== null)) {
              write(v);
              set(store);
            } else set(v);
          },
          path: pathWrite(setStore),
          guess: () => { throw new Error("a guess on a := source that the compiler did not mark as guessed"); },
        };
        if (guessed) {                                                    // createOptimisticStore(() => truth) over createStore(v)
          // A chain aliases the truth's proxies. Give the keyed view its own
          // rows so a guessed replacement can reconcile without changing truth.
          const [view, setView] = (createOptimisticStore as any)(() => key ? deep(get()) : get(), Array.isArray(init) ? [] : {}, key ? { key } : undefined);
          const acc = () => view; storeAccs.add(acc);
          return [acc, { ...w, guess: guessInto(setView, name, key) }];
        }
        return [get, w];
      }
      // ST-1: a function is a value here too — Solid's createSignal(f) is a signal computed by f, so it is given one
      const [get, set] = typeof init === "function" ? createSignal(() => init) : createSignal(init);
      if (guessed) {                                                      // createOptimistic(() => truth()) over createSignal(v)
        const [view, setGuess] = createOptimistic(() => get());
        return [view as Acc, { set: set as (v: unknown) => void, path: () => { throw new Error("a path write to an atomic source"); }, guess: setGuess as any }];
      }
      return [get, { set: set as (v: unknown) => void, path: () => { throw new Error("a path write to an atomic source"); }, guess: () => { throw new Error("a guess on a := source that the compiler did not mark as guessed"); } }];
    },
    /** `source x = e` (ST-5): createSignal(fn); with a guess written to it, a createOptimistic layer over that truth (AC-3);
     *  written or probed by path, createStore(fn, {}) whose derive writes its draft. */
    question(name: string, compute: (prev: unknown) => unknown, opts: { loadingValue?: unknown } | undefined, mode: { optimistic: boolean; structured: boolean; derived?: boolean; record?: boolean; plain?: boolean }, key?: string): [Acc, Writer] {
      const fn = named(name, compute);
      const derive = (draft: any) => { const r = fn(draft); if (r instanceof Flight || r instanceof Promise) return (async () => landDraft(draft, r instanceof Flight ? await r.first : await r, key, name))(); return landDraft(draft, r, key, name); };
      const seed = () => key && !mode.record ? [] : {};
      if (key && !mode.structured) {
        const { get, truth, set, guess } = keyedQuestion(fn, opts, mode.optimistic, key, mode.record, v => duplicateKeys(name, key, v));
        truthOf.set(get, truth);
        return [get, { set, guess, path: () => { throw new Error("unmarked path write"); } }];
      }
      if (mode.optimistic && mode.structured && mode.plain && !mode.derived) {   // AC-3 with plain writes too: createOptimisticStore(() => truth) over createStore(fn) — writes go to the truth, guesses to the layer
        const [truth, setTruth] = (createStore as any)(derive, seed(), key ? { key } : undefined);
        const tacc = () => truth; storeAccs.add(tacc);
        const [view, setView] = (createOptimisticStore as any)(() => key ? deep(truth) : truth, seed(), key ? { key } : undefined);
        const get = () => view; storeAccs.add(get); truthOf.set(get, tacc);   // AC-4: `refresh x` re-asks the truth
        return [get, { set: rootWrite(setTruth, name, key), path: pathWrite(setTruth), guess: guessInto(setView, name, key) }];
      }
      if (mode.optimistic && mode.structured) {                        // AC-3 path targets: createOptimisticStore(fn, seed) — the derive writes its draft; the setter guesses per key
        const [store, setStore] = (createOptimisticStore as any)(derive, seed(), key ? { key } : undefined);
        const get = () => store; storeAccs.add(get);
        const plain = () => { throw new Error("a plain write to an equation"); };
        return [get, { set: plain, path: plain, guess: guessInto(setStore, name, key) }];
      }
      if (mode.optimistic && mode.derived) {                             // AC-3 over an equation: createOptimistic(fn), whose setter only guesses
        const plain = () => { throw new Error("a plain write to an equation"); };
        const [get, setGuess] = createOptimistic(fn as any, opts as any);
        return [get as Acc, { set: plain, path: plain, guess: setGuess as any }];
      }
      if (mode.optimistic) {
        const [truth, setTruth] = createSignal(fn as any, opts as any);
        const [get, setGuess] = createOptimistic(() => truth());
        truthOf.set(get as Acc, truth as Acc);                            // AC-4: `refresh x` re-asks the truth, not the guess layer over it
        return [get, { set: setTruth as any, path: () => { throw new Error("optimistic path writes are not lowered yet"); }, guess: setGuess as any }];
      }
      if (key) {
        const [store, setStore] = (createStore as any)(derive, seed(), { key });
        const get = () => store; storeAccs.add(get);
        return [get, { set: rootWrite(setStore, name, key), path: pathWrite(setStore), guess: () => { throw new Error("unmarked guess"); } }];
      }
      if (mode.structured) {
        const [store, setStore] = (createStore as any)(async (draft: Record<string, unknown>) => { const r = fn(draft); const v = r instanceof Flight ? await r.first : await r; if (v && typeof v === "object") { for (const k of Object.keys(draft)) if (!(k in (v as object))) delete draft[k]; Object.assign(draft, v); } }, {});
        const get = () => store; storeAccs.add(get);
        return [get, { set: () => { throw new Error("a root write to a derived store is not lowered yet"); }, path: pathWrite(setStore), guess: () => { throw new Error("optimistic over a structured question source is not lowered yet"); } }];
      }
      const [get, set] = createSignal(fn as any, opts as any);
      return [get, { set: set as any, path: () => { throw new Error("a path write to an atomic source"); }, guess: () => { throw new Error("GUESS_NO_QUESTION"); } }];
    },
    memo: (name: string | null, fn: (prev: unknown) => unknown, opts?: { loadingValue?: unknown }): Acc => {
      return createMemo(named(name, fn) as any, opts as any) as Acc;
    },
    /** R-f-5, MO-10f: a JS fn's record or tuple result as a value whose parts are read where they are read — a getter
     *  per part on the result (`refs`: the parts that are accessors, called) — so reading one part reads no other. */
    /** E-9b: a `ref` parameter's argument — a getter, kept, or a value (from a JS caller), read as a constant. */
    local, localRecord,
    refArg: (p: unknown): Acc => typeof p === "function" ? p as Acc : () => p,
    lazy: (r: any, keys: (string | number)[], refs: (string | number)[]): Acc => { const o: any = keys.length && typeof keys[0] === "number" ? [] : {}; for (const k of keys) Object.defineProperty(o, k, { get: () => refs.includes(k) ? r[k]() : r[k], enumerable: true }); return () => o; },
    /** MO-10i (ruled 2026-11-22): a read of a library's draft is a copy — what `.rx` holds of a draft is never the
     *  library's own object, which it may take back when its callback returns (`copyOf`). */
    copy: (v: unknown): unknown => copyOf(v, new Map()),
    lend: (v: unknown, to: string): unknown => lent(copyOf(v, new Map()), to),
    deferred: (name: string, fn: (prev: unknown) => unknown, opts?: { loadingValue?: unknown }): Acc => createDeferred(named(name, fn) as any, opts as any) as Acc,
    /** `x key k = e` (ST-4): a keyed projection. */
    /** RG-2d: \`x = for y in xs { … }\` — a row (an owner) per element of xs, by identity (Solid's \`mapArray\`, as \`<For>\`);
     *  \`row\` instantiates it and answers the row's accessor. The list is the rows' current values. */
    rows: (name: string, list: () => unknown, row: (e: unknown) => Acc): Acc => { const m = mapArray(list as any, (e: unknown) => row(e)); return createMemo(named(name, () => (m() as Acc[]).map(a => a())) as any) as Acc; },
    keyed: (name: string, key: string, fn: () => unknown, record = false): Acc => { const src = createMemo(named(name, () => { const v = fn(); if (!record) duplicateKeys(name, key, v); return v; }) as any); const p = createProjection(() => (src as Acc)() as any, (record ? {} : []) as any, { key } as any); const acc = () => p; truthOf.set(acc, src as Acc); return acc; },   // AC-4: `refresh rows` re-asks the memo under the projection   // the answer is a memo (sync, or the tail await's); the projection reconciles it by key
    /** `x = draft(pre x -> seed) { … }` (ST-3). */
    draft: (seed: unknown, body: (d: any) => void): Acc => { const p = createProjection(body as any, seed as any); return () => p; },
    /** `pre y` of another node (C-2): a companion memo carrying (current, previous), owned where `y` is declared. */
    pre: (get: Acc): Acc => { const m = createMemo((st: any) => ({ cur: get(), prev: st ? st.cur : undefined })); return () => (m() as { prev: unknown }).prev; },
    firstPaint: (f: () => unknown) => ({ loadingValue: untrack(f) }),
    effectChanges(_n: number, inputs: () => unknown[], apply: (p: unknown[]) => unknown) {
      registerEffect(createEffect, () => inputs().map(latestWhole), apply, true);
    },
    effect(_n: number, inputs: () => unknown[], apply: (p: unknown[]) => unknown) {
      registerEffect(createEffect, () => inputs().map(latestWhole), apply, false);
    },
    /** `action f(…) { … }` (AC-1): a generator; a statement-level `await` is a hold-safe yield. */
    task(gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>) {
      return task(gen);
    },
    action(gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>, rejects?: boolean) {
      const run = sliced(action, gen, ownChange);   // AC-1m: Solid's action() per slice, split at an await of a commit-settled promise
      // G7 (R-f-6): an action that declares `rejects(…)` hands a declared failure to its caller's promise, which the
      // checker makes the caller handle (REJECTION_DROPPED); any other failure is the app's (a panic)
      if (rejects) return run;
      return (...a: unknown[]) => watched(run(...a), e => { app.asyncError = e; });
    },
    /** EF-7c: a function handed by name (an action, a bound closure, a callback received) to a declared JS parameter whose
     *  callback answers exactly `void`: its twin, which passes `this` and every argument and answers nothing. One twin per
     *  function, so a host that registers and later unregisters it (both positions declared `void`) sees the same one. */
    voided,
    awaited: (v: unknown) => v instanceof Flight ? v.first : v,
    /** `x = await f() catch (e: C) => alt` (R-f-4): a matching rejection lands `alt` as the answer; others reject on. */
    settle: (p: unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown) => p && typeof (p as Promise<unknown>).then === "function" ? marked(p, (p as Promise<unknown>).then(v => v, err => { if (match(err)) return alt(err); throw err; })) : p,
    /** RG-8: Solid's Portal — client-only: the server renders nothing for it, the browser renders it once it has the page. */
    Portal: WebPortal,
    /** CSS-2: a dynamic class with the view's scope class after it. */
    scopedClass: (v: unknown, hash: string) => v == null || v === false || v === "" ? hash : `${v} ${hash}`,
    /** SV-7b: a client question — not asked on the server; the browser asks it once hydrated (Solid's \`ssrSource: "client"\`). */
    clientQuestion: (o?: { loadingValue?: unknown }) => ({ ...(o ?? {}), ssrSource: "client" }),
    /** 12 SF-2: a server fn as the client calls it — every call a flight. Asked in reactive scope it is a question, one
     *  flight per arguments, as a JS import's; in imperative scope each call is a new request. \`fn\` is the module-level
     *  \`"use server"\` function (SF-7a): the body in place, or — once Solid's \`transformDirectives\` has made it a reference
     *  — a request to the server. */
    serverRef(name: string, fn: (...a: unknown[]) => Promise<unknown>) {
      return (...args: unknown[]) => {
        const key = `${name}:${args.map(fmt).join(",")}`;
        const question = setup.reading();
        if (question && flights.has(key)) return flights.get(key)!;
        const fl = question ? flight(key) : new Flight(`${key}#${serverSeq++}`);
        (globalThis as { __rx_app?: unknown }).__rx_app = app;   // the app a body run in place belongs to (it reads it once, at its start)
        let p: Promise<unknown>; try { p = Promise.resolve(fn(...args)); } catch (e) { p = Promise.reject(e); }
        p.then(v => fl.resolve(v), e => fl.reject(e));
        return fl;
      };
    },
    /** SF-6: a server fn's body (a generator, as an action's), driven by promises — not by an action: it is no change of
     *  the client's — behind a wire that copies arguments and result and lets only declared failures through. */
    serverCall(name: string, gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>, args: unknown[]): Promise<unknown> {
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
    },
    hoisted(name: string, get: Acc) { let l = hoistedBy.get(name); if (!l) hoistedBy.set(name, (l = [])); l.push(get); },
    until: (p: () => unknown) => until(p),                                   // AC-6
    // EF-7: the callback is a run whose value is ignored (`onSettled(() => save(x))` answers the action's promise).
    // Solid's unowned onSettled takes any non-undefined return for a cleanup and throws SETTLED_CLEANUP_UNOWNED in
    // development. Only a function stays a cleanup — the checker refuses the written shapes; a function a call
    // answers reaches Solid's own report.
    onSettled: (f: () => unknown) => guardedSettled(onSettled, f),   // C-3: guarded as an effect's run is
    onFlush: guardedFlush(onFlush),                                 // EF-8
    refresh(name: string, get0: Acc) { const get = (catchTruth.get(get0) ?? get0) as Acc; const key = lastKey.get(name); if (key) flights.delete(key); for (const h of hoistedOf.get(get) ?? []) refresh(h as any); const t = truthOf.get(get) ?? get; refresh((storeAccs.has(t) ? t() : t) as any); },
    affects: (get0: Acc) => { const get = (catchTruth.get(get0) ?? get0) as Acc; affects((storeAccs.has(get) ? get() : projected.get(get) ?? get) as any); },   // an equation under a catch: its memo, as `refresh`   // a structured source's accessor wraps its store: Solid takes the store (#50), as `refresh` above
    preOr: (v: unknown, init: () => unknown) => v === undefined ? init() : v,

    // ---- modules (09 MO-1): a dependency's factory runs once per app; its exports are shared by every importer ----
    module(key: unknown, factory: (rt: unknown) => Record<string, unknown>) { let m = modules.get(key); if (!m) { m = factory(app); modules.set(key, m); } return m; },
    /** MO-10, R-f (2026-12-14): a JS host's call at module setup (`router = createRouter(…)` at an `.rx` module's top level).
     *  An app's module state is its mount's, so this runs inside `hydrate()`'s pass, where Solid snapshots each signal a
     *  primitive makes at its first value and serves readers in the pass that snapshot. A host that makes a signal and
     *  primes it from transferred state in the same call (a write) was read at its unprimed value: R-f, where a router
     *  saw no resolved location and loaded each match again. A JS module's top level runs before `hydrate()`, where
     *  nothing is captured, so the call runs with capture off, as Solid applies a transferred value itself
     *  (`store-hydration`). Only the call: its arguments are made before it, and what the call made is captured from
     *  its next write on (a later write still holds its pre-write value from the pass), as is everything RX makes after
     *  it. The owner is the app's, so ids and disposal are unchanged. Capture is on whenever the page hydrates and
     *  hydration is not over; after it, Solid may mark a late pass hydrating with capture off, and it is left so. */
    moduleHost<T>(f: (...a: unknown[]) => T, args: unknown[]): T {
      if (inModuleHost || !sharedConfig.hydrating || !(sharedConfig as { isHydrationInProgress?: () => boolean }).isHydrationInProgress?.()) return f(...args);
      setSnapshotCapture(false);
      inModuleHost = true;
      try { return f(...args); } finally { inModuleHost = false; setSnapshotCapture(true); }
    },
    // ---- context (RG-7) ----
    // RG-7b: isolate provisions and retry a suspended setup at this owner.
    // Normal reads during setup must not subscribe the whole component.
    providerScope: (body: () => unknown): Acc => createMemo(() => untrack(body), { transparent: true }) as Acc,
    owner: () => getOwner(),
    /** `context x: T = d` (RG-7): the declaration is the identity; `d`, if any, is evaluated once, owned where it is declared. */
    /** `context x: T = d` (RG-7): the declaration is the identity (a sentinel default: absence is ours to decide); `d` is
     *  evaluated once, owned where it is declared — created now, so it takes its id there on both sides (SV-3). */
    context(name: string, dflt: (() => unknown) | null): Ctx { return { name, ctx: createContext<Entry | undefined>(NO_PROVISION, { name }), dflt, owner: getOwner(), dv: dflt ? { get: createMemo(dflt as any) as Acc } : null }; },
    provide(c: Ctx, e: Entry) { setContext(c.ctx, e); },
    use(c: Ctx, owner: ReturnType<typeof getOwner>): Entry {
      const e = getContext(c.ctx, owner ?? undefined); if (e && e !== NO_PROVISION) return e;
      if (c.dv) return c.dv;
      throw new Error(`RG-7b: no provision for ${c.name}`);
    },
    useGet(c: Ctx, owner: ReturnType<typeof getOwner>) { const e = app.use(c, owner); return e.get ? e.get() : e.value; },
    runWithOwner,

    // ---- reads ----
    /** An imperative read sees σ (H-10): a pending value is a value; a snapshot of an error throws it (R-f-7). */
    snapshot(get: Acc) { try { return untrack(get); } catch (e) { if (e instanceof NotReadyError) return PENDING_MARK; throw e; } },
    /** SC-2d: a value the run keeps past this moment (keep.ts). */
    keep: keeper(snapshot as never),
    /** RG-2e: a component's `key`, refused when it is no primitive. */
    key: componentKey,
    // ---- failures (R-f) ----
    errorClass: (name: string, params: string[], message: (...args: unknown[]) => unknown) => errorClass(name, params, message, `${name}#${classSeq++}`),   // a declaration's identity: the same on both sides (SV-5a)
    isA, PANIC, catchMemo: catchAcc, tryCatch, catchRead,
    throw: (e: unknown): never => { throw e; },
    eq: (a: unknown, b: unknown) => a === b || snapshot(a) === snapshot(b),
    /** MO-10h: a `signal` parameter's argument: a Solid signal of the value, which the library is handed. */
    signal: (v: unknown) => createSignal(v as never) as unknown,
    /** E-4: `source x := e`'s seed when it peeks: read by a memo of its own (`seeding`, f22). */
    seed: (f: () => unknown): unknown => new Seeding(f),
    /** E-4 (2026-12-14): `x = f(…)` over a declared primitive whose value argument peeks: the arguments are read by a
     *  memo of their own, as a peeking seed is (`seeding`), and the instance made from its answer by its first reader,
     *  under its component and untracked (f22: a peek of a prop still pending in an ancestor's `await`). */
    /** E-4 (2026-12-14): a view below setup calls that wait (`instance`), in a computation of its own that reads them
     *  first: until they are made it holds as any view read does, and the view is then made once, untracked (f22). */
    after: (waits: Acc[], view: () => unknown): Acc => createMemo(() => { for (const w of waits) w(); return untrack(view); }) as Acc,
    instance: (args: () => unknown[], make: (a: unknown[]) => unknown): Acc => {
      // (2026-12-16) host code may call a package factory where nothing owns what it makes (an effect's callback, a click):
      // Solid refuses a computation there, and nothing would dispose it, so the call is made as it is written, and by its
      // accessor again only if it found a value missing
      if (!getOwner()) {
        let made = false, real: unknown;
        const ready = () => { if (!made) { real = untrack(() => make(args())); made = true; } return real; };
        try { ready(); } catch (e) { if (!(e instanceof NotReadyError)) throw e; }
        return ready as Acc;
      }
      const owner = createOwner();   // its own owner, made here: its place among the component's children (and its hydration id) does not depend on who reads it first
      // (2026-12-15, third review) the arguments evaluated once, as written, by a memo that waits for what they read (their
      // peeks included) until it answers, and not again (setup-first.ts): no separate list of pending reads, no second evaluation
      const first = setup.first(args) as () => unknown[];
      let made = false, real: unknown;
      // (2026-12-15, soundness round) a call that fails as it is made is made once: its failure is kept and thrown to every
      // later reader (before, the server's late attempt and the view's read each made it). A pending read in it is retried.
      let failed: { e: unknown } | undefined;
      const ready = () => {
        if (made) return real;
        if (failed) throw failed.e;
        const a = first();
        try { real = runWithOwner(owner, () => untrack(() => make(a))); made = true; (ready as Made).ref = real as Acc; }
        catch (e) { if (!(e instanceof NotReadyError)) failed = { e }; throw e; }
        return real;
      };
      // made as the component is set up when its arguments are there (a setup call made for its effects is read by no one):
      // the read is this effect's, so a value with none yet holds the effect, not the component's setup
      createRenderEffect(() => { ready(); }, () => {});
      return ready as Acc;
    },
    /** E-4 (2026-12-16): an instance's `ref` result: the accessor the call gave when it was made as the component was set
     *  up, and until then one that reads it through the instance. */
    made: (inst: Acc): Acc => (inst as Made).ref ?? (() => (inst() as Acc)()),
    untrack: setup.peek, omit, latest: (f: () => unknown) => latest(() => latestWhole(f())), isPending: (f: () => unknown) => isPending(() => readWhole(f())),
    fmt,

    // ---- views: compiled JSX (compile/jsx.ts, generate "dom") does the rest ----
    show: (v: unknown) => isView(v) ? v : fmt(v),
    /** 10 SV-7c: a development build's checked `insert` (above); DOM output wires it as each module starts. */
    hole,
    /** An `errored` boundary's fallback, its owner marked so the hydration check leaves its texts alone (SV-5b). */
    // keeps the fallback's arity: Solid's `Errored` reports a failure whose fallback takes no argument as unhandled
    fallback: <F extends (...a: any[]) => unknown>(f: F): F => Object.defineProperty((...a: unknown[]) => { if (DEV && getOwner()) setContext(IN_FALLBACK as never, true as never); return f(...a); }, "length", { value: f.length }) as unknown as F,
    Shown: shown(keeper(snapshot as never)),
    /** `errored fallback(e: A | B)`: a failure of another class passes to the boundary above (R-f-4) — the fallback hands it out
     *  and a memo throws it there (a rethrow from the fallback itself did not recover until solidjs/solid#4277: ref/oracle/repros/dv7-rethrow.mjs). */
    TypedErrored(props: { classes: unknown[]; fallback: (err: Acc) => unknown; children: unknown }) {
      const classes = props.classes;
      const out = createComponent(Errored as any, {
        fallback: (err: Acc) => {
          const owner = getOwner(); const ok = createMemo(() => isA(err(), classes)); let shown: unknown = null;
          return new Fallback(() => ok() ? (shown ??= runWithOwner(owner, () => props.fallback(err))) : new Forward(err()));
        },
        get children() { return props.children; },
      });
      return createMemo(() => unwrapFallback(typeof out === "function" ? (out as Acc)() : out));
    },
  };
  refuseOlder(app);
  return app;
}
export type App = ReturnType<typeof createApp>;

/** 10 SV-7c (2026-12-13): a text hole, checked while the page hydrates. Solid adopts the server's text node for a string
 *  without comparing it (`insertExpression`, `normalize`), so a value computed differently on the two machines would
 *  keep the server's text and say nothing. In a development build (Solid's `DEV`) the compiled modules' `insert` is
 *  this wrapper (`__rt.hole`, wired by compile/jsx.ts and emit.rs in DOM output): the first value a hole's accessor
 *  gives, when Solid would adopt the server's nodes for it (the page is hydrating, the hole's parent is on the page and
 *  being claimed), is compared with the server's text; a difference warns `HYDRATION_MISMATCH` and the page takes the
 *  browser's text. Only a hole whose nodes are all text and whose value is a string or a number is compared: a view is
 *  Solid's structural check. A production build returns Solid's `insert` unchanged. */
type Insert = (parent: Node, accessor: unknown, marker?: Node | null, current?: unknown, options?: unknown) => unknown;
export function hole(insert: Insert): Insert {
  if (!DEV) return insert;
  return (parent, accessor, marker, current, options) => {
    if (typeof accessor !== "function" || !sharedConfig.hydrating) return insert(parent, accessor, marker, current, options);
    const f = accessor as (() => unknown) & { $s?: boolean };
    let first = true;
    const checked = Object.defineProperty(() => {
      const v = f();
      if (first) { first = false; if (!underFallback()) hydratedText(parent, marker ?? undefined, v); }
      return v;
    }, "name", { value: f.name }) as (() => unknown) & { $s?: boolean };
    if (f.$s) checked.$s = true;   // Solid's scoped-hole flag (`scope(…)`)
    return insert(parent, checked, marker, current, options);
  };
}
const RAW_LEADING_NEWLINE = new Set(["pre", "textarea", "listing"]);   // HTML's parser drops their first newline
/** Set on an `errored` boundary's fallback owner (`__rt.fallback`): a failure crosses redacted (SV-5b), so a text the
 *  fallback shows may differ from the server's by design, and is not compared. */
const IN_FALLBACK = createContext<boolean>(false);
const underFallback = (): boolean => { try { return getContext(IN_FALLBACK as never) === true; } catch { return false; } };
function hydratedText(parent: Node, marker: Node | undefined, v: unknown): void {
  if (typeof v !== "string" && typeof v !== "number") return;
  const claiming = (sharedConfig as { isClaiming?: () => boolean }).isClaiming;
  if (!sharedConfig.hydrating || (claiming && !claiming()) || !parent.isConnected) return;
  // the hole's nodes: between its `<!--$-->` and its end marker `<!--/-->`, or all of its parent's
  const nodes: Node[] = [];
  if (marker) {
    if (marker.nodeType !== 8 || (marker as Comment).data !== "/" || marker.parentNode !== parent) return;
    let n = marker.previousSibling, depth = 0;
    for (; n; n = n.previousSibling) {
      if (n.nodeType === 8) { const d = (n as Comment).data; if (d === "/") depth++; else if (d === "$") { if (depth === 0) break; depth--; } }
      nodes.unshift(n);
    }
    if (!n) return;
  } else nodes.push(...Array.from(parent.childNodes));
  let text = "";
  for (const n of nodes) { if (n.nodeType !== 3) return; text += (n as Text).data; }
  const want = String(v);
  const parsed = want.replace(/\r\n?/g, "\n").replace(/\0/g, "\uFFFD");   // what HTML's parser makes of the server's text
  if (text === parsed) return;
  if (parsed.startsWith("\n") && text === parsed.slice(1) && RAW_LEADING_NEWLINE.has((parent as Element).localName) && (nodes.length === 0 || parent.firstChild === nodes[0])) return;
  console.warn(`HYDRATION_MISMATCH (10 SV-7c): the server sent the text ${JSON.stringify(text)} where the browser computes ${JSON.stringify(want)}, in <${(parent as Element).localName}>. A value computed on both machines answered differently — a \`pure\` JS call whose answer depends on the machine (a locale, a time zone, the clock, whether there is a window). The page shows the browser's text. What only the browser knows is a client question (\`client\` JS, SV-7b); what the server must agree on can be an argument it receives.`);
  const texts = nodes as Text[];
  if (texts.length) { texts[0].data = want; for (let i = 1; i < texts.length; i++) texts[i].data = ""; }
  else parent.insertBefore(document.createTextNode(want), marker ?? null);
}
function landDraft(draft: any, v: unknown, key: string | undefined, name = ""): unknown {
  if (key && v && typeof v === "object") { duplicateKeys(name, key, v); return v; }
  assignDraft(draft, v);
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
/** CP-4d: an `.rx` module's components for a JS host (`import pages from "./pages.rx?rx-lib"`; `const { Home } =
 *  components(pages)`): Solid components bound to the page's one app, made on first use, or to the app passed. */
let hostApp: ReturnType<typeof createApp> | null = null;
export function components<T extends Record<string, unknown>>(factory: (rt: unknown) => T, app?: ReturnType<typeof createApp>): T {
  const made = new Map<string, unknown>();
  return new Proxy({} as T, { get: (_, k) => typeof k !== "string" ? undefined : made.get(k) ?? (made.set(k, (props: unknown) => {
    const above = appOfOwner();                          // CP-4e: under the app rendering it, as `functions`
    const a = app ?? above ?? (hostApp ??= createApp({ root: null }));
    if (above === undefined) setContext(APP, a);   // CP-4e: what it renders calls the module's functions under this app
    return ((a.module(factory, factory as never) as Record<string, (p: unknown) => unknown>)[k])(props);
  }), made.get(k)) });
}
/** CP-4e (A JS host's call into an `.rx` module's functions): `functions(lib).useParams(opts)` calls the module's
 *  export under the app that is rendering — the one whose mount, or CP-4d component, is an ancestor of the current
 *  owner — so it shares that app's module instance and contexts; with none, the page's one app (as `components`). An
 *  export answers through the module ABI: a function's call is an accessor of its result. For a package's own JS (a
 *  class whose methods are its hooks) over its built factory. */
export function functions<T extends Record<string, unknown>>(factory: (rt: unknown) => T, app?: ReturnType<typeof createApp>): T {
  const made = new Map<string, unknown>();
  return new Proxy({} as T, { get: (_, k) => typeof k !== "string" ? undefined : made.get(k) ?? (made.set(k, (...args: unknown[]) => {
    const a = app ?? appOfOwner() ?? (hostApp ??= createApp({ root: null }));
    return ((a.module(factory, factory as never) as Record<string, (...p: unknown[]) => unknown>)[k])(...args);
  }), made.get(k)) });
}
const APP = createContext<unknown>(undefined);
const appOfOwner = (): ReturnType<typeof createApp> | undefined => { try { return getContext(APP as never) as never; } catch { return undefined; } };
