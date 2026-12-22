import { createSignal, onCleanup, runWithOwner, untrack } from "solid-js";
import { isServer } from "@solidjs/web";
import { sharedConfig } from "solid-js/internal";
import { ReactiveCollection } from "./set-platform.js";
import { share } from "./singleton-owner.js";

export const { ceil, floor } = Math;
const noop = () => {}, stopped = () => false;
function loop(request, cancel, callback, repeat) {
  if (isServer) return [stopped, noop, noop];
  let ticket = null;
  const [running, set] = createSignal(false, { ownedWrite: true });
  const step = time => {
    ticket = request(step);
    runWithOwner(null, () => callback(time));
  };
  const start = () => {
    if (ticket !== null) return;
    ticket = request(repeat ? step : callback);
    set(true);
  };
  const stop = () => {
    if (ticket !== null) cancel(ticket);
    ticket = null;
    set(false);
  };
  onCleanup(stop);
  return [running, start, stop];
}
export const frame = fn => loop(cb => requestAnimationFrame(cb), id => cancelAnimationFrame(id), fn, true);
export const scheduled = (request, cancel) => fn => loop(request, cancel, fn, false);
export function callbacks(items) {
  const collection = new ReactiveCollection(items);
  return [(...args) => collection.forEach(fn => fn(...args)), collection];
}

function globalFactory() {
  if (isServer) return () => [stopped, noop, noop, stopped, noop, noop];
  const [dispatch, collection] = callbacks([]);
  const [running, start, stop] = frame(dispatch);
  return (callback, auto) => {
    const entry = time => callback(time);
    const add = () => untrack(() => {
      collection.add(entry);
      if (typeof auto === "function" ? auto() : auto) start();
    });
    const remove = () => untrack(() => {
      if (collection.delete(entry) && collection.size === 0) stop();
    });
    onCleanup(remove);
    return [() => collection.has(entry), add, remove, running, start, stop];
  };
}
const shared = share(globalFactory);
export const globalLoop = () => isServer || sharedConfig.hydrating ? globalFactory() : shared();

export function throttle(callback, step) {
  if (isServer) return callback;
  let previous = { last: 0, missed: 0 };
  return stamp => {
    const next = step(previous, stamp);
    if (next !== previous) {
      previous = next;
      callback(stamp);
    }
  };
}
export function counter(step, reached) {
  const [ms, write] = createSignal(0);
  let first;
  const reset = () => { first = undefined; };
  const [running, start, stop] = frame(throttle(time => {
    first ??= time;
    const elapsed = time - first;
    write(elapsed);
    if (reached(elapsed)) reset();
  }, step));
  start();
  return Object.assign(ms, { reset, running, start, stop });
}
