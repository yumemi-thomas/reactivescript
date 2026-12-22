import { createDeferred, createSignal, getObserver, getOwner, isEqual, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export const server = isServer;
const idle = !isServer && typeof requestIdleCallback !== "undefined";
export function arm(run, wait, useIdle) {
  if (useIdle && idle) {
    const id = requestIdleCallback(run, { timeout: wait });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, useIdle ? undefined : wait);
  return () => clearTimeout(id);
}

// Timer callbacks share immediate, nonreactive state, even within one flush.
export function cell(initial) {
  let value = initial;
  return { read: () => value, write: next => { value = next; } };
}
export function callable(run, clear) {
  if (!isServer && getOwner()) onCleanup(clear);
  return Object.assign((...args) => run(args), { clear });
}

export function invalidation(schedule, retain) {
  const [track, dirty] = createSignal(undefined, { equals: false, ownedWrite: true });
  let pending = false, listeners = 0;
  const call = schedule(() => {
    pending = true;
    dirty();
  });
  return () => {
    if (!pending) {
      call();
      track();
    }
    if (pending) {
      pending = retain(listeners);
      return true;
    }
    if (getObserver()) {
      listeners++;
      onCleanup(() => listeners--);
    }
    return false;
  };
}

export function deferred(source, trigger, options, decide) {
  if (!options.leading && !options.trailing) throw new Error("at least one of `leading` or `trailing` must be true");
  let first = true, open = false, resolve, latest, cancelMax;
  const reset = () => {
    cancelMax?.();
    cancelMax = resolve = undefined;
  };
  const emit = value => {
    const finish = resolve;
    open = false;
    reset();
    finish?.(value);
  };
  const cleanup = () => {
    open = false;
    reset();
    trigger.clear();
  };
  const read = createDeferred(previous => {
    let value;
    try { value = source(); }
    catch (error) { cleanup(); throw error; }
    if (first || isServer) {
      first = false;
      return value;
    }
    const step = decide(open, isEqual(value, previous));
    if (step.reset) reset();
    if (step.schedule) {
      open = true;
      latest = value;
      if (step.limit !== undefined && !cancelMax) {
        cancelMax = arm(() => {
          trigger.clear();
          emit(latest);
        }, step.limit);
      }
      trigger(emit, value);
    }
    if (step.pending) return new Promise(settle => { resolve = settle; });
    return step.publish ? value : previous;
  });
  if (getOwner()) onCleanup(cleanup);
  return read;
}
export const invoke = (callback, args) => callback(...args);
export const closingTimer = (schedule, finish, wait, trailing) =>
  isServer ? undefined : schedule(trailing ? finish : () => finish(), wait);
