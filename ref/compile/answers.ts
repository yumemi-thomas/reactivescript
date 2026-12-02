// 06 AC-1l (2026-12-02, re-check 12's N12-1; one rule since round C1, re-check 13's N13-1…N13-3): the run that started
// last writes. Two runs of one action — declared, or a handler that is one (AC-1b) — can be open at once (a search per
// keystroke), and the older one's `await` can settle last. Once a run has passed an `await`, a write it makes is dropped
// when a run of the same action that started after it
//   (a) has written the same place already (a path that overlaps it: the same path, one above it or one below it), or
//   (b) has started at all, and the place is one every run writes: a whole source, or a path of written-out keys
//       (`state.results`) — whatever the value is and however it was computed: an answer, a constant, a `catch` value,
//       what a fn made of it, what a helper action or a closure writes for it.
// A functional write (`x := v => …`, W-6) applies to the value as it stands when it lands, and always lands: it is how a
// count or a list that every run adds to is written (AC-1h refuses the plain spelling after an `await`). A guess is
// display-ahead (H-11) and is not gated. A helper action a run calls runs under it: its writes are dropped when the run
// that called it is (the chain `up`). The writer of every source is gated (`gate`), so a write is judged where it is made,
// not by its spelling. An effect's callbacks keep round A's rule (`over` with `$p`).

/** An action's, or a handler's (made once per closure the program makes): how many runs it has started, and by writer the
 *  places its runs wrote, with the latest run that wrote each. */
export type Key = { latest: number; wrote: WeakMap<object, Map<string, { keys: unknown[]; n: number }>> };
/** A run of a handler that is an action (AC-1b) is also numbered among every such handler's runs in the app (\`fam\`): rule
 *  (a) is judged across all of them — a row's button and another row's, two buttons, a row component's — so the click
 *  that started last writes a place another handler wrote (re-check 14's F1). */
type Run = { k: Key; n: number; up: Run | null; after: boolean; fam?: { k: Key; n: number } };
/** The run of an action whose body is running now (set around each step of its generator). */
let current: Run | null = null;
export const newKey = (): Key => ({ latest: 0, wrote: new WeakMap() });
/** An apply's run, by the inputs it was given (`$p`, an array each run makes afresh). */
const applies = new WeakMap<object, { k: object; n: number }>();
/** By effect: by source written, the latest run that wrote it. */
const applyWrote = new WeakMap<object, WeakMap<object, number>>();

const overlaps = (a: unknown[], b: unknown[]): boolean => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (String(a[i]) !== String(b[i])) return false; return true; };
/** Whether the write of `w` at `keys` made now is dropped (AC-1l); a write that lands is recorded for each run on the chain. */
export function dropped(w: object, keys: unknown[], fixed: boolean, functional: boolean): boolean {
  if (!current) return false;
  if (!functional) for (let r: Run | null = current; r; r = r.up) {
    if (!r.after) continue;
    if (fixed && r.n < r.k.latest) return true;
    const by = r.k.wrote.get(w);
    if (by) for (const x of by.values()) if (x.n > r.n && overlaps(x.keys, keys)) return true;
    const fb = r.fam?.k.wrote.get(w);
    if (fb) for (const x of fb.values()) if (x.n > r.fam!.n && overlaps(x.keys, keys)) return true;
  }
  const at = keys.map(String).join("\u0000");
  for (let r: Run | null = current; r; r = r.up) {
    let by = r.k.wrote.get(w); if (!by) r.k.wrote.set(w, by = new Map());
    const x = by.get(at); if (!x || x.n < r.n) by.set(at, { keys, n: r.n });
    if (r.fam) { let fb = r.fam.k.wrote.get(w); if (!fb) r.fam.k.wrote.set(w, fb = new Map()); const y = fb.get(at); if (!y || y.n < r.fam.n) fb.set(at, { keys, n: r.fam.n }); }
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

/** An action's generator, each step of each run marked as that run's — under the run that called it, if one did. `k`: the
 *  action's key (one per declared action made; one per closure made, for a handler that is an action); `fam`: the app's
 *  key of every handler that is an action, for such a handler. */
export function runs<A extends unknown[]>(gen: (...a: A) => Generator<unknown, unknown, unknown>, k: Key = newKey(), fam?: Key): (...a: A) => Generator<unknown, unknown, unknown> {
  judge = dropped;
  return function* (...a: A) {
    const me: Run = { k, n: ++k.latest, up: current, after: false, ...(fam ? { fam: { k: fam, n: ++fam.latest } } : {}) }, it = gen(...a);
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
