// AC-4 (2026-12-23) `refresh f`: every live answer that called f the last time it was asked is asked again. A question's
// memo says so as it runs (`asks(f)(id)`), under the function itself, so the module that refreshes and the ones that ask need
// not know each other: a JavaScript module, and an RX module of an app, has one of each function.
type Run = { node: object; keys: Set<string> };
export function askers($: { getOwner: () => object | null; onCleanup: (f: () => void) => void; refresh: (target: any) => unknown; REFRESH: symbol }) {
  const live = new Map<unknown, Set<Run>>();
  let now: Run | null = null;
  return {
    /** A memo's run: what it calls, it asks. */
    run<T>(fn: () => T): T {
      const was = now, node = $.getOwner(); now = node && { node, keys: new Set() };
      try { return fn(); } finally { now = was; }
    },
    asks<F>(f: F): F {
      if (!now) return f;
      const run = now; let all = live.get(f); if (!all) live.set(f, all = new Set());
      const here = all; if (here.has(run)) return f;
      here.add(run);
      $.onCleanup(() => { here.delete(run); if (!here.size && live.get(f) === here) live.delete(f); });   // each run's own: a later run may start before this one is cleaned up
      return f;
    },
    /** The scenario harness: the flights the run waits for, forgotten when it asks again. */
    key(k: string) { now?.keys.add(k); },
    again(f: unknown, forget?: (key: string) => void) {
      const nodes = new Set<object>();
      for (const r of live.get(f) ?? []) { nodes.add(r.node); if (forget) for (const k of r.keys) forget(k); }
      for (const n of nodes) $.refresh({ [$.REFRESH]: n });
    },
  };
}
