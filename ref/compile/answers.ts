// 06 AC-1l (2026-12-02, re-check 12's N12-1): an answer is written by the run that asked last. Two runs of one action (a
// search per keystroke) or two runs of one effect's apply (each handing a callback out) are open at once, and the older
// answer can land last. A write of a whole source whose value is an answer — a `let` of an `await`, a field of one, or a
// callback's parameter in an apply (the emitters mark it: `__rt.over`) — lands only if no later run of the same action
// (or the same effect) has written that source; otherwise it is the older question's answer, and it is dropped, as an
// equation's older answer is (R-4). A write that reads the source itself (`n := n + 1`, `xs := [...xs, x]`) is no answer
// and lands as before, as does every write of another run, of a path, or a guess.

type Run = { k: object; n: number };
/** The run of an action whose body is running now (set around each step of its generator). */
let current: Run | null = null;
/** An apply's run, by the inputs it was given (`$p`, an array each run makes afresh). */
const applies = new WeakMap<object, Run>();
/** By action or effect: by source written, the latest run that wrote it. */
const wrote = new WeakMap<object, WeakMap<object, number>>();

/** `__rt.over(w, v, $p?)`: `w.set(v)`, unless a later run of the same action or apply wrote `w` already. */
export function over(w: { set: (v: unknown) => void }, v: unknown, p?: object): void {
  const r = p ? applies.get(p) : current;
  if (r) {
    let by = wrote.get(r.k); if (!by) wrote.set(r.k, by = new WeakMap());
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

/** An action's generator, each step of each run marked as that run's. */
export function runs<A extends unknown[]>(gen: (...a: A) => Generator<unknown, unknown, unknown>): (...a: A) => Generator<unknown, unknown, unknown> {
  const k = {}; let n = 0;
  return function* (...a: A) {
    const me: Run = { k, n: ++n }, it = gen(...a);
    let input: unknown, failed = false, step: IteratorResult<unknown, unknown> | undefined;
    try {
      for (;;) {
        const was = current; current = me;
        try { step = failed ? it.throw(input) : it.next(input); } finally { current = was; }
        if (step.done) return step.value;
        try { input = yield step.value; failed = false; } catch (e) { input = e; failed = true; }
      }
    } finally { if (step && !step.done) it.return(undefined); }
  };
}
