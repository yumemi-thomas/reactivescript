// AC-1o (upstream #126, #131): a body that awaits owns the answers it holds. `let b = ask()` that the body later awaits is
// observed as it is bound, so a rejection that lands before its `await` is not a global unhandled rejection: `await b catch …`
// still receives it where it is consumed. When the body ends (a `return`, a throw, or its last statement) without consuming
// `b`, a rejection of `b`, now or later, is reported, so an abandoned failure is never silent.

/** `answer`: the promise a held value settles as (a flight's first answer); `report`: where an unconsumed rejection goes. */
export function holds(answer: (v: unknown) => unknown, report: (e: unknown) => void) {
  const left = new Set<unknown>();   // the held values not consumed yet
  const waits = (p: unknown): p is Promise<unknown> => !!p && typeof (p as Promise<unknown>).then === "function";
  return {
    own<T>(v: T): T { const p = answer(v); if (waits(p)) { p.then(undefined, () => {}); left.add(v); } return v; },
    take<T>(v: T): T { left.delete(v); return v; },
    end() { for (const v of left) (answer(v) as Promise<unknown>).then(undefined, report); left.clear(); },
  };
}
/** Where a page says it: the browser's error event; where there is none (Node), the console. */
export const reported = (e: unknown): void => {
  const g = globalThis as { reportError?: (e: unknown) => void };
  if (typeof g.reportError === "function") g.reportError(e);
  else console.error("[reactivescript] an answer a body asked for failed, and the body ended without awaiting it.", e);
};
/** The line an unconsumed rejection adds to the effect log. */
export const reportLine = (fmt: (v: unknown) => string, e: unknown): string => `reportError(${fmt(e instanceof Error ? e.message : e)})`;
