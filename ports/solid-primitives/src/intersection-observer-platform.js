import { onEffectCleanup } from "@reactivescript/runtime";
import { createEffect, createStore, runWithOwner, DEV, NotReadyError } from "solid-js";
import { isServer } from "@solidjs/web";
export { NotReadyError };

export function observe(el, instance) {
  if (DEV && el instanceof HTMLElement && el.style.display === "contents") {
    console.warn(
      `[@solid-primitives/intersection-observer] IntersectionObserver is not able to observe elements with 'display: "contents"' style:`,
      el,
    );
  }
  instance.observe(el);
}

// Only individual additions join an apply. The initial set and the
// diff-based observer retain their existing aggregate ownership.
const registrations = new WeakMap();
export function attach(el, io, aggregate = false) {
  let slots = registrations.get(io);
  if (!slots) registrations.set(io, slots = new WeakMap());
  let slot = slots.get(el);
  if (!slot) {
    observe(el, io);
    slots.set(el, slot = { count: 0, persistent: false });
  }
  slot.count++;
  if (aggregate || !onEffectCleanup(() => {
    if (registrations.get(io) === slots && slots.get(el) === slot && --slot.count === 0 && !slot.persistent) detach(el, io);
  })) slot.persistent = true;
}
export function detach(el, io) {
  registrations.get(io)?.delete(el);
  io.unobserve(el);
}
export function disconnect(io) {
  registrations.delete(io);
  io.disconnect();
}

export function instance(callback, options, elements = []) {
  if (isServer) return {};
  const io = new IntersectionObserver(callback, options);
  for (const el of elements) attach(el, io, true);
  return io;
}

export function entryStore() {
  if (isServer) return { entries: [], record() {}, isVisible: () => false };
  const [entries, setEntries] = createStore([]);
  const indexMap = new WeakMap();
  let nextIdx = 0;
  const ioCallback = (newEntries) => {
    for (const entry of newEntries) {
      let idx = indexMap.get(entry.target);
      if (idx === undefined) {
        idx = nextIdx++;
        indexMap.set(entry.target, idx);
      }
      const frozen = Object.freeze({ ...entry });
      runWithOwner(null, () => {
        setEntries((draft) => {
          draft[idx] = frozen;
          if (idx >= draft.length) draft.length = idx + 1;
        });
      });
    }
  };
  const isVisible = (el) => {
    const idx = indexMap.get(el);
    if (idx === undefined || !entries[idx])
      throw new NotReadyError("Element has not yet been observed");
    return entries[idx].isIntersecting;
  };
  return { entries, record: ioCallback, isVisible };
}

// Normalize the three overloaded argument lists and support curried element refs.
export function viewport(make, access) {
  const makeIntersectionObserver = (...args) => make(...args)();
  function createViewportObserver(...a) {
    if (isServer) {
      return [() => undefined, { start: () => undefined, stop: () => undefined }];
    }
    let initial = [];
    let options = {};
    if (Array.isArray(a[0]) || a[0] instanceof Function) {
      if (a[1] instanceof Function) {
        initial = access(a[0]).map((el) => [el, a[1]]);
        options = a[2];
      } else {
        initial = access(a[0]);
        options = a[1];
      }
    } else options = a[0];
    const callbacks = new WeakMap();
    const onChange = (entries, instance2) =>
      entries.forEach((entry) => {
        const cb = callbacks.get(entry.target)?.(entry, instance2);
        cb instanceof Function && cb(entry, instance2);
      });
    const { add, remove, stop, instance } = makeIntersectionObserver([], onChange, options);
    const addEntry = (elOrCallback, callback) => {
      if (elOrCallback instanceof Element) {
        add(elOrCallback);
        callbacks.set(elOrCallback, callback);
      } else {
        return (el) => {
          add(el);
          callbacks.set(el, elOrCallback);
        };
      }
    };
    const removeEntry = (el) => {
      callbacks.delete(el);
      remove(el);
    };
    const start = () => initial.forEach(([el, cb]) => addEntry(el, cb));
    createEffect(
      () => {},
      () => {
        start();
      },
    );
    return [addEntry, { remove: removeEntry, start, stop, instance }];
  }
  return createViewportObserver;
}

export function decorate(access, extract, compute) {
  return setter => () => {
    if (isServer) return () => false;
    const apply = access(setter);
    let previous;
    return (entry, ctx) => {
      const extra = compute(entry, previous);
      previous = extract(entry);
      return apply(entry, { ...ctx, ...extra });
    };
  };
}
export { instance as replaceObserver };
