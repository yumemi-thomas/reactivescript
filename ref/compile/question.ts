// ST-4a / ST-5. With root writes only, keep the question's signal (and
// optimistic signal) for holds, first paint, refresh and probes. Reconcile
// the values it shows in a projection. In particular, after a re-ask lands
// under a guess, latest must still read the displayed guess (S-latest-reask).
import { createSignal, createOptimistic, createOptimisticStore, createProjection, createStore, deep, reconcile, snapshot } from "solid-js";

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

/** ST-5: a question written or guessed by path. Its answer is kept under one field of a store, `{ v: answer }`, so the
 *  answer may be of any shape: a store's own root is a record or a list from the start, and what comes back may be a
 *  list, null, or another shape than the first paint's (S-first-paint-paths). */
type Held = { v: unknown };
type Setter = (write: (box: Held) => unknown) => void;
export type AnswerMode = { optimistic: boolean; plain?: boolean; derived?: boolean };

const shape = (v: unknown) => v === null || typeof v !== "object" ? "" : Array.isArray(v) ? "list" : "record";
const plainRecord = (v: object) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };
/** A value the store may hold: never the object the program or the library still has (its rows are shared, and the
 *  store copies those on write). */
const own = (v: unknown): unknown => Array.isArray(v) ? v.slice() : shape(v) && plainRecord(v as object) ? { ...v as object } : v;

/** An answer becomes the held value. A keyed one is returned, and Solid reconciles it by key at any depth (ST-4a).
 *  Any other is assigned field by field, so a field the answer repeats wakes no reader. */
function land(box: Held, v: unknown, key: string | undefined, check: (v: unknown) => void): Held | undefined {
  if (key && shape(v)) { check(v); return { v }; }
  const was = box.v as any;
  if (!shape(v) || shape(v) !== shape(was) || !Array.isArray(v) && !plainRecord(v as object)) { box.v = own(v); return; }
  if (Array.isArray(v)) { was.length = v.length; v.forEach((x, i) => { was[i] = x; }); return; }
  for (const k of Object.keys(was)) if (!(k in (v as object))) delete was[k];
  Object.assign(was, v);
}

const inside = (setStore: Setter, key: string | undefined, check: (v: unknown) => void) => ({
  /** W-6: the updater runs once, inside the setter, against the draft with this change's earlier writes. */
  root: (v: unknown) => setStore(box => {
    const next = typeof v === "function" ? v(box.v) : v;
    if (typeof v === "function" && (next === undefined || next === box.v)) { if (key) check(box.v); return; }   // changed in place
    if (key && shape(next)) { check(next); reconcile({ v: next }, key)(box as any); } else box.v = own(next);
  }),
  path: (keys: (string | number)[], v: unknown) => setStore(box => {
    let o = box.v as any;
    for (const k of keys.slice(0, -1)) o = o[k];
    const last = keys[keys.length - 1];
    o[last] = typeof v === "function" ? v(o[last]) : v;
  }),
});

/** `fn` answers the value, or a promise of it. `store` is what `affects` takes, `truth` what `refresh` takes. */
export function answerStore(fn: (prev: unknown) => unknown, opts: { loadingValue?: unknown } | undefined, mode: AnswerMode,
    key: string | undefined, check: (v: unknown) => void, server = false) {
  const derive = (box: Held) => {
    const r = fn(box.v) as any;
    return typeof r?.then === "function" ? r.then((v: unknown) => land(box, v, key, check)) : land(box, r, key, check);
  };
  // R-7: the first paint is the store's seed, shown until the first answer lands. An unkeyed answer replaces what was
  // painted: no row of the one is a row of the other.
  const options = { key: key ?? ((row: unknown) => row), ...(opts ? { seedLoadingValue: true } : {}) };
  const seed = (): Held => ({ v: opts ? own(snapshot(opts.loadingValue)) : undefined });
  const layered = mode.optimistic && mode.plain && !mode.derived;                       // AC-3 with plain writes too: writes go to the truth, guesses to a layer over it
  const [truth, setTruth] = (mode.optimistic && !layered ? createOptimisticStore : createStore as any)(derive, seed(), options);
  // On the server the layer is made for its owner slot only (hydration keys must match), and the truth is shown: there are
  // no guesses there, and Solid's server runs a layer over a pending store at once, which throws out of the component
  // (solidjs/solid#5097).
  const layer = () => server ? {} : key ? deep(truth) : truth;
  const [over, setGuess] = layered ? (createOptimisticStore as any)(layer, { v: undefined }, key ? { key } : undefined) : [truth, setTruth];
  const store = server ? truth : over;
  const writes = inside(setTruth, key, check), guesses = inside(setGuess, key, check);
  return {
    get: () => store.v, store, truth, ...writes,
    guess: (v: unknown, keys: (string | number)[] = []) => keys.length ? guesses.path(keys, v) : guesses.root(v),
  };
}
