import { createSignal, getObserver } from "solid-js";

// A static store keeps unobserved fields synchronous, including a read made
// during onSettled. Allocate a Solid signal on each field's first tracked read.
export function fields(initial) {
  const value = {};
  const writes = new Map();
  for (let [name, current] of Object.entries(initial)) {
    let signal;
    Object.defineProperty(value, name, {
      enumerable: true,
      get() {
        if (!signal && getObserver()) signal = createSignal(current, { ownedWrite: true });
        return signal ? signal[0]() : current;
      },
    });
    writes.set(name, (next, updater) => {
      if (signal) signal[1](updater ? next : () => next);
      else current = updater && typeof next === "function" ? next(current) : next;
    });
  }
  return {
    value,
    set(next) {
      for (const [key, write] of writes) write(next[key]);
    },
    update(key, next, updater = false) {
      writes.get(key)?.(next, updater);
    },
  };
}
