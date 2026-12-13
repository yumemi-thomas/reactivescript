// 06 AC-1l: order a write by the run that started the work. Within one outer run, order helpers by call.
type Stamp = { root: number; start: number };
const newer = (a: Stamp, b: Stamp) => a.root > b.root || (a.root === b.root && a.start > b.start);
export type Key = { latest?: Stamp; wrote: WeakMap<object, Map<string, { keys: unknown[]; stamp: Stamp }>> };
type Run = { k: Key; stamp: Stamp; up: Run | null; after: boolean; fam?: Key };
let current: Run | null = null;
export const newKey = (): Key => ({ wrote: new WeakMap() });
/** An apply's run, by the inputs it was given (`$p`, an array each run makes afresh). */
const applies = new WeakMap<object, { k: object; n: number }>();
/** By effect: by source written, the latest run that wrote it. */
const applyWrote = new WeakMap<object, WeakMap<object, number>>();

/** The latest writer's start for each place. An unnumbered write starts where it is made. */
let clock = 0;
const lastBy = new WeakMap<object, Map<string, { keys: unknown[]; start: number }>>();
const noteWrite = (w: object, keys: unknown[], start: number) => {
  let by = lastBy.get(w); if (!by) lastBy.set(w, by = new Map());
  const at = keys.map(String).join("\u0000"), x = by.get(at); if (!x || x.start < start) by.set(at, { keys, start });
};
const overlaps = (a: unknown[], b: unknown[]): boolean => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (String(a[i]) !== String(b[i])) return false; return true; };
/** `onFlush` and `onSettled` writes are counted for the run that registered them. */
let lending: Run | null = null;
export const ownedBy = <F extends (...a: never[]) => unknown>(f: F): F => { const by = current; return (by ? (...a: Parameters<F>) => { const was = lending; lending = by; try { return f(...a); } finally { lending = was; } } : f) as F; };
export function dropped(w: object, keys: unknown[], fixed: boolean, functional: boolean): boolean {
  if (!current) { noteWrite(w, keys, lending?.stamp.root ?? ++clock); return false; }
  const root = current.stamp.root;
  if (!functional) for (let r: Run | null = current; r; r = r.up) {
    if (!r.after) continue;
    for (const x of lastBy.get(w)?.values() ?? []) if (x.start > root && overlaps(x.keys, keys)) return true;
    if (fixed && r.k.latest && newer(r.k.latest, r.stamp)) return true;
    for (const k of [r.k, r.fam]) {
      for (const x of k?.wrote.get(w)?.values() ?? []) if (newer(x.stamp, r.stamp) && overlaps(x.keys, keys)) return true;
    }
  }
  noteWrite(w, keys, root);
  const at = keys.map(String).join("\u0000");
  for (let r: Run | null = current; r; r = r.up) for (const k of [r.k, r.fam]) {
    if (!k) continue;
    let by = k.wrote.get(w); if (!by) k.wrote.set(w, by = new Map());
    const x = by.get(at); if (!x || newer(r.stamp, x.stamp)) by.set(at, { keys, stamp: r.stamp });
  }
  return false;
}
type Writer = { set: (v: unknown) => void; path: (keys: (string | number)[], v: unknown) => void; guess: (v: unknown, keys?: (string | number)[]) => void };
/** A source's writer, its writes judged by the run that makes them (`path`'s third argument: its keys are written out). */
/** `dropped`, once a program has made an action (`runs`): a write made where no action's run is current always lands
 *  (`dropped` says false with no run current), so a program with no action ships no judge (11 CP-4b, 2026-12-02). */
let judge: typeof dropped | undefined;
export function gate<W extends Writer>(w: W): W {
  const g = { ...w } as W & { path: (keys: (string | number)[], v: unknown, fixed?: boolean) => void };
  g.set = (v: unknown) => { if (!judge?.(g, [], true, typeof v === "function")) w.set(v); };
  g.path = (keys: (string | number)[], v: unknown, fixed?: boolean) => { if (!judge?.(g, keys, !!fixed, typeof v === "function")) w.path(keys, v); };
  return g;
}

/** `__rt.over(w, v, $p)`: in a callback an effect's apply hands out, `w.set(v)` unless a later run of the same apply
 *  wrote `w` already with what its own callback was called with (round A's rule, unchanged). */
export function over(w: { set: (v: unknown) => void }, v: unknown, p?: object): void {
  const r = p ? applies.get(p) : undefined;
  if (r) {
    let by = applyWrote.get(r.k); if (!by) applyWrote.set(r.k, by = new WeakMap());
    const last = by.get(w);
    if (last !== undefined && last > r.n) return;
    by.set(w, r.n);
  }
  w.set(v);
}

/** An effect's runs: `run(vals)` numbers the inputs it hands the apply. */
export function applyRuns(): (vals: unknown[]) => void {
  const k = {}; let n = 0;
  return vals => { applies.set(vals, { k, n: ++n }); };
}

/** An imperative generator, with each step marked as its run. Each closure has its own key, and handlers also share an app key. */
export function runs<A extends unknown[]>(gen: (...a: A) => Generator<unknown, unknown, unknown>, k: Key = newKey(), fam?: Key): (...a: A) => Generator<unknown, unknown, unknown> {
  judge = dropped;
  return function* (...a: A) {
    const start = ++clock, stamp = { root: current?.stamp.root ?? start, start };
    if (!k.latest || newer(stamp, k.latest)) k.latest = stamp;
    const me: Run = { k, stamp, up: current, after: false, fam }, it = gen(...a);
    let input: unknown, failed = false, step: IteratorResult<unknown, unknown> | undefined;
    try {
      for (;;) {
        const was = current; current = me;
        try { step = failed ? it.throw(input) : it.next(input); } finally { current = was; }
        if (step.done) return step.value;
        try { input = yield step.value; failed = false; } catch (e) { input = e; failed = true; }
        me.after = true;
      }
    } finally { if (step && !step.done) it.return(undefined); }
  };
}

/** Run the generator with the same promise and rejection semantics as an async arrow. */
export async function awaitRun<T>(it: Generator<unknown, T, unknown>): Promise<T> {
  let step = it.next();
  while (!step.done) {
    let value: unknown;
    try { value = await step.value; }
    catch (error) { step = it.throw(error); continue; }
    step = it.next(value);
  }
  return step.value;
}
