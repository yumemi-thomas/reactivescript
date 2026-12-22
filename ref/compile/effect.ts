import { createSignal, flush, getOwner, onSettled, runWithOwner, untrack } from "@solidjs/signals";
import { collecting, drain } from "./cleanup.ts";

/** EF-2: effect inputs compare as values: arrays and plain objects (a store's snapshot) by their contents. */
const sameInput = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const pa = Object.getPrototypeOf(a), plain = (p: unknown) => p === Object.prototype || p === null || p === Array.prototype;
  if (pa !== Object.getPrototypeOf(b) || !plain(pa)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && sameInput((a as any)[k], (b as any)[k]));
};

/** DV-35: an action launched while effects run (an apply block, its cleanup, an `onSettled` callback) leaves its
 *  transaction open in Solid, and the next write in the page, however unrelated, is then held until the action ends. A
 *  write nobody reads makes Solid finish that transaction at once. A handler's launch needs none: Solid flushes it there,
 *  and the extra write would only be one more held write for its diagnostics to name. */
let effects = 0;
export function inEffects<T>(f: () => T): T { effects++; try { return f(); } finally { effects--; } }
export const ownChange = () => { if (effects > 0) createSignal(0, { name: "rx:DV-35" } as never)[1](1); };

type Compute = () => unknown[];
type Observe = (compute: Compute, handlers: { effect(values: unknown[]): void; error(): void }) => void;

const undo = (stack: (() => void)[], failure?: unknown[]) => inEffects(() => drain(stack, release => runWithOwner(null, release), failure));

// C-3 at run time. Microtasks can schedule another flush forever, and the page freezes. A count cannot tell such a loop
// from a burst of messages, a WebSocket replay or a long chain of cached `await`s. So nothing is refused for counting alone.
//
// The guarded runs are an effect's apply, an `onFlush` and an `onSettled` callback, of any component: a keyed child that
// remakes its own effect is the same work, and so is a loop that never leaves one flush. After 1,000 of them and a second
// with no task of the browser's, the guarded runs that follow are not run at once: each waits for a task of its own, an
// effect once with its latest inputs (`throttled`). The browser then answers between them, and a finite burst finishes.
// The tasks come in pairs posted together, `runDeferred` and `closeWindow`: what starts between them was started by the drained runs
// themselves, as nothing queued earlier can come between. A loop restarts itself in every such window; work coming from
// outside does not. A second of windows each restarting is a loop: the runs then waiting fail with REACTIVE_FEEDBACK,
// where their own errors would go (an effect's to its `<Errored>`, else the page halts), and the others go on.
const LIMIT = 1000, FREEZE = 1000, STOP = 1000;
const FEEDBACK = "REACTIVE_FEEDBACK: effects or callbacks kept restarting one another, through over 1000 updates in a second without the browser getting a turn and then for over a second of turns. Check effect inputs, onFlush, onSettled and callbacks that write their own inputs (C-3).";
type Item = { queued: boolean; run(): void; fail(error: Error): void };
type Scheduler = { postTask?(f: () => void, o?: object): Promise<void> };
let runs = 0, since = 0, asked = false;
let throttled = false, queue: Item[] = [], posted = false, watching = false, restarted = false, strikes = 0, struck = 0, stopping = false;
/** The browser's next ordinary turn: a timer and a message, queued as the page's own timers, fetch answers and messages
 *  are, both run. A burst that keeps a task queue full delays them as it delays the page's other work, and that is what
 *  the guard counts. Engines starve different queues — Chromium every ordinary task behind a burst, Firefox its timers
 *  behind a WebSocket's frames, WebKit its network answers behind messages while its timers go first — so one kind alone
 *  misses some. (2026-12-17, remaining fixes) It was a `postTask` at "user-blocking" priority, which jumps every queue:
 *  the guard saw turns while the page's timers waited behind a whole burst (≈2.7 s for 3,000 updates at 1 ms in Chromium)
 *  and never paced it; a timer alone let WebKit's fetches wait 3 s (eval/results/remaining-fixes-2026-12-17, `resp2.mjs`). */
function nextTurn(reached: () => void) {
  let left = 0;
  const one = () => { if (--left === 0) reached(); };
  if (typeof setTimeout === "function") { left++; setTimeout(one, 0); }
  if (typeof MessageChannel === "function") {
    left++;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); one(); };
    port2.postMessage(0);
  }
  if (left === 0) queueMicrotask(reached);
}
/** Two tasks posted together, behind what is queued: nothing posted earlier runs between them. */
function taskPair(first: () => void, second: () => void) {
  const { scheduler } = globalThis as { scheduler?: Scheduler };
  if (scheduler?.postTask) { void scheduler.postTask(first); void scheduler.postTask(second); }
  else if (typeof MessageChannel === "function") {
    const { port1, port2 } = new MessageChannel(); let n = 0;
    port1.onmessage = () => { if (n++ === 0) first(); else { port1.close(); second(); } };
    port2.postMessage(0); port2.postMessage(1);
  } else { setTimeout(first, 0); setTimeout(second, 0); }
}
/** The clock and the browser's tasks; a unit test gives its own (`ref/units.ts`). */
let host = { now: () => performance.now(), boundary: nextTurn, pair: taskPair };
export function feedbackHost(h: Partial<typeof host>) { host = { ...host, ...h }; }
function defer(item: Item) {
  if (watching) restarted = true;
  if (item.queued) return;
  item.queued = true; queue.push(item);
  if (!posted) { posted = true; host.pair(runDeferred, closeWindow); }
}
function runDeferred() {
  posted = false; watching = true; restarted = false;
  const items = queue, fail = stopping; queue = [];
  if (fail) { stopping = throttled = false; strikes = 0; asked = false; }
  const errors: unknown[] = [];
  flush(() => { for (const item of items) { item.queued = false; try { if (fail) item.fail(new Error(FEEDBACK)); else item.run(); } catch (e) { errors.push(e); } } });
  if (errors.length) throw errors.length === 1 ? errors[0] : new AggregateError(errors, errors.length + " errors in deferred runs");
}
function closeWindow() {
  watching = false;
  if (!throttled) return;
  if (restarted) {
    if (strikes++ === 0) struck = host.now();
    if (strikes >= 3 && host.now() - struck >= STOP) stopping = true;
  } else {
    strikes = 0;
    if (!queue.length && !posted) { throttled = false; asked = false; }
  }
}
/** Whether a guarded run goes on now. When it does not, `item` runs in a task of its own (`runDeferred`). */
function admit(item: Item): boolean {
  if (throttled) { defer(item); return false; }
  if (!asked) { asked = true; runs = 0; since = host.now(); host.boundary(() => { asked = false; }); }
  if (++runs > LIMIT && host.now() - since > FREEZE) { throttled = true; defer(item); return false; }
  return true;
}
/** EF-8: `onFlush`, guarded. */
export function guardedFlush(schedule: (f: () => void) => void) {
  return (f: () => void) => {
    const item: Item = { queued: false, run: () => collecting(undefined, f), fail: error => { throw error; } };
    schedule(() => { if (admit(item)) collecting(undefined, f); });
  };
}
/** EF-7: `onSettled`, guarded. A deferred callback is registered again with its owner, so it settles with it. */
export function guardedSettled(settled: typeof onSettled, f: () => unknown) {
  const owner = getOwner();
  const body = () => { const r = inEffects(() => collecting(undefined, f)); return typeof r === "function" ? r as () => void : undefined; };
  const register = (now: boolean, error?: Error) => settled(() => {
    if (error) throw error;
    if (!now && !admit(item)) return undefined;
    return body();
  });
  const item: Item = { queued: false, run: () => runWithOwner(owner, () => register(true)), fail: error => runWithOwner(owner, () => register(true, error)) };
  register(false);
}
/** For tests: the guard as it stands. */
export const feedbackState = () => ({ runs, throttled, strikes, queued: queue.length });

// EF-2, EF-5: Solid cleans up on recomputation, while RX retains the
// registration until a *different* value reaches apply or the owner exits.
// Each renderer supplies its own createEffect, including its hydration rules.
export function registerEffect(observe: Observe, inputs: Compute, apply: (values: unknown[]) => unknown, baseline: boolean) {
  let last: unknown[] | null = null;
  let disposed = false;
  let cleanup: (() => void)[] | undefined;
  let generation = 0, kicked = false, failing: Error | null = null;
  // C-3: a deferred run (`admit`) comes back as a run of the effect, so its errors go where the effect's go
  const [kick, setKick] = createSignal(0, { name: "rx:deferred" } as never);
  const item: Item = { queued: false, run() { kicked = true; setKick(k => k + 1); }, fail(error) { failing = error; setKick(k => k + 1); } };
  function release() {
    const previous = cleanup;
    cleanup = undefined;
    // Disposal can run under another computation. Cleanup is imperative.
    if (previous) undo(previous);
  }
  // The registration belongs to the owner, but teardown can invoke actions.
  // With no owner (host code calling a package factory from a click) there is no exit to release at.
  if (getOwner()) onSettled(() => () => { disposed = true; release(); });
  observe(() => {
    kick();
    const values = inputs();
    // EF-2b: the first write may precede the first flush. Only a successful
    // read establishes the baseline, even if the first input is pending.
    if (baseline) { last = values; baseline = false; }
    return values;
  }, {
    effect(values) {
      if (disposed) return;
      if (failing) { const error = failing; failing = null; release(); throw error; }
      const now = kicked; kicked = false;
      if (last && untrack(() => sameInput(values, last))) return;
      if (!now && !admit(item)) return;
      last = values;
      const current = ++generation;
      release();
      if (disposed || current !== generation) return;
      const acquired: (() => void)[] = [], failure: unknown[] = [];
      try {
        const next = inEffects(() => collecting(acquired, () => apply(values)));
        if (typeof next === "function") acquired.push(next as () => void);
      } catch (error) { failure.push(error); }
      if (failure.length || disposed || current !== generation) undo(acquired, failure);
      else if (acquired.length) cleanup = acquired;
    },
    error() { last = null; }, // EF-2a: recovery runs even for an equal value.
  });
}
