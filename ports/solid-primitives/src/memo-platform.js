import { createMemo, createReaction, createSignal, getOwner, onCleanup, runWithOwner, untrack } from "solid-js";
import { isServer } from "@solidjs/web";

export function reaction(invalidate, options, ready) {
  if (isServer) return () => {};
  const owner = getOwner();
  let active = true, pending = 0;
  onCleanup(() => { active = false; });
  return track => {
    if (!active) return void untrack(track);
    pending++;
    const run = runWithOwner(owner, () => createReaction(() => {
      if (ready(--pending)) untrack(invalidate);
    }, options));
    run(track);
  };
}

export function computed(calc, previous, options) {
  // Lazy Solid memos allocate the same hydration id on both targets.
  // A plain server closure would shift every subsequent sibling's key.
  return createMemo(() => (previous = calc(previous)), options);
}

const always = { equals: false };
export function observe(sources, select, options, lazy) {
  let index = 0;
  const items = sources.map((source, i) => {
    let changed = true;
    const read = createMemo(() => {
      index = i;
      changed = true;
      return source();
    }, always);
    return { read, take() {
      const result = changed;
      changed = false;
      return result;
    } };
  });
  const run = () => select(items, () => index);
  return lazy ? computed(run, undefined, options) : createMemo(run, options);
}

export function writable(calc, initial, settings) {
  const [manual, write] = createSignal(initial, settings);
  let combined = () => initial;
  const derived = createMemo(calc.length ? () => calc(untrack(combined)) : calc, always);
  return { sources: [manual, derived], bind(read) {
    combined = read;
    return [read, next => write(() => typeof next === "function" ? next(untrack(read)) : next)];
  } };
}

export const bind = (inputs, read) => inputs.bind(read);

export function cache(first, second, third, lookup) {
  const owner = getOwner(), entries = new Map();
  const keyed = typeof second === "function";
  const calc = keyed ? second : first;
  const options = keyed ? third : second;
  const slots = {
    find: key => entries.get(key),
    size: () => entries.size,
    make(key, keep) {
      let previous;
      const read = runWithOwner(owner, () => createMemo(() => (previous = calc(key, previous)), options));
      if (keep) entries.set(key, read);
      return read;
    },
  };
  const get = key => lookup(slots, key, options?.size);
  return keyed ? () => get(first()) : get;
}

export function reducer(dispatch, initial, options) {
  const [read, write] = createSignal(initial, options);
  return [read, (...args) => void write(value => dispatch(value, ...args))];
}
