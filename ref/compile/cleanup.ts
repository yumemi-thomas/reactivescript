// EF-5a. A call whose declaration says `cleanup` answers what undoes it. Who undoes it is decided when the call happens, not
// where it is written: a setup belongs to its owner, what an effect's apply block acquires to the run it happens in (through
// `forEach`, a local closure, a JS helper that calls back), and the rest to the program.
// The slot is reserved before calling: a synchronous unmount can happen inside, before we have the actual release.
export type Scope = "setup" | "manual";
export function acquisitions(own: (release: () => void) => void, collect: (release: () => void) => unknown) {
  return function acquire(make: () => (() => void) | undefined, scope?: Scope) {
    let ended = false, release: (() => void) | undefined;
    function once() {
      if (ended) return;
      ended = true;
      const run = release;
      release = undefined;
      run?.();
    }
    if (scope === "setup") own(once);
    else if (!scope) collect(once);
    const result = make();
    if (result == null) return; // optional call
    if (typeof result !== "function") throw TypeError("EF-5a: cleanup call must return a release function");
    if (ended) result();
    else release = result;
    return once;
  };
}

// The run acquiring now: an effect's apply block. Nested applications restore the one around them; work that outlives the
// run (an action, an async handler, what it schedules) is started outside it.
let active: (() => void)[] | undefined;
/** A host gives its registration to the effect's run around it; `false` where there is none. */
export function onEffectCleanup(release: () => void): boolean { return !!active?.push(release); }
export function collecting<T>(into: (() => void)[] | undefined, run: () => T): T {
  const outer = active;
  active = into;
  try { return run(); } finally { active = outer; }
}
/** Undo, newest first, every one whatever fails. `failure`: what ended the run already, reported with them. */
export function drain(stack: (() => void)[], call: (release: () => void) => void, failure: unknown[] = []): void {
  const errors = [...failure];
  collecting(undefined, () => { while (stack.length) try { call(stack.pop()!); } catch (error) { errors.push(error); } });
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, `${errors.length} errors as an effect's run ended: ${errors.map(e => e instanceof Error ? e.message : String(e)).join("; ")}`);
}
