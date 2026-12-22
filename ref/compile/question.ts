// ST-4a / ST-5. With root writes only, keep the question's signal (and
// optimistic signal) for holds, first paint, refresh and probes. Reconcile
// the values it shows in a projection. In particular, after a re-ask lands
// under a guess, latest must still read the displayed guess (S-latest-reask).
import { createSignal, createOptimistic, createProjection } from "solid-js";

type Read = () => unknown;
export const projected = new WeakMap<object, Read>();

export function keyedQuestion(fn: (prev: unknown) => unknown, opts: { loadingValue?: unknown } | undefined,
    optimistic: boolean, key: string, record: boolean | undefined, check: (v: unknown) => void) {
  const [truth, set] = createSignal(fn as any, opts as any);
  const [read, guess] = optimistic ? createOptimistic(() => truth()) : [truth, () => { throw Error("unmarked guess"); }];
  const view = createProjection(() => {
    const v = read();
    check(v);
    return v as any;
  }, (record ? {} : []) as any, { key } as any);
  const get = () => view;
  projected.set(view, read as Read);
  projected.set(get, read as Read);
  return { get, truth: truth as Read, set: set as (v: unknown) => void, guess: guess as (v: unknown) => void };
}
