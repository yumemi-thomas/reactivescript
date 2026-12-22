// The scenario harness's questions are flights, not promises: `Promise.all([…])` in a compiled module asks each for its
// first answer, as `__rt.awaited` does. The runners call this; no shipped module does.
export function flightsInAll(Flight: new (...a: never[]) => { first: Promise<unknown> }) {
  const all = Promise.all;
  Promise.all = ((xs: Iterable<unknown>) => all.call(Promise, [...xs].map(x => x instanceof Flight ? x.first : x))) as typeof Promise.all;
}
