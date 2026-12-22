import { isPending, onSettled, NotReadyError, onCleanup, createSignal, createTrackedEffect, untrack } from "solid-js";
import { isServer } from "@solidjs/web";
export { isPending, onSettled, NotReadyError };
export const unlimited = Infinity;
export const stateOf = event => event.target.readyState;
export function delay(run, ms) {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
}

// Subscribe synchronously, outside tracking except for the URL itself. The tracked effect takes a hydration id, so the
// server takes it too (Solid's server effect never runs), or every later key on the page misses.
export function watchUrl(read, start, stop) {
  if (isServer) {
    createTrackedEffect(() => {});
    return;
  }
  let previous = untrack(read);
  start(previous);
  createTrackedEffect(() => {
    const next = read();
    if (next !== previous) {
      previous = next;
      untrack(() => start(next));
    }
  });
  onCleanup(stop);
}

// Solid needs a derived signal to expose pending reads to isPending / onSettled. The derived signal takes a hydration
// id, so the server makes one too (its value is the initial one), or every later key on the page misses.
export function channel(initial, message) {
  if (isServer) {
    const [value] = createSignal(() => initial);
    return {
      read() {
        const current = value();
        if (current === undefined) throw new NotReadyError(message);
        return current;
      },
      send() {}, fail() {}, clear() {},
    };
  }
  const empty = Symbol();
  const [raw, write] = createSignal(initial === undefined ? empty : initial, { ownedWrite: true });
  const [error, fail] = createSignal(undefined, { ownedWrite: true });
  const [read] = createSignal(() => {
    if (error() !== undefined) throw error();
    const value = raw();
    if (value === empty) throw new NotReadyError(message);
    return value;
  });
  return {
    read,
    send(value) { write(() => value); },
    fail(event) { fail(() => event); },
    clear() { write(empty); fail(undefined); },
  };
}

export const makeSSE = (url, options = {}) => {
  const source = new EventSource(url, { withCredentials: options.withCredentials });
  if (options.onOpen) source.addEventListener("open", options.onOpen);
  if (options.onMessage) source.addEventListener("message", options.onMessage);
  if (options.onError) source.addEventListener("error", options.onError);
  if (options.events) {
    for (const [name, handler] of Object.entries(options.events))
      source.addEventListener(name, handler);
  }
  const cleanup = () => {
    source.close();
    if (options.onOpen) source.removeEventListener("open", options.onOpen);
    if (options.onMessage) source.removeEventListener("message", options.onMessage);
    if (options.onError) source.removeEventListener("error", options.onError);
    if (options.events) {
      for (const [name, handler] of Object.entries(options.events))
        source.removeEventListener(name, handler);
    }
  };
  return [source, cleanup];
};

export const iterable = decodeMessage => (url, options = {}) => ({
  [Symbol.asyncIterator]() {
    const queue = [];
    let notify;
    let done = false;
    let terminalErr;
    const sourceFn = options.source ?? makeSSE;
    const [, cleanup] = sourceFn(String(url), {
      withCredentials: options.withCredentials,
      onOpen: options.onOpen,
      onError: (e) => {
        const es = e.target;
        if (es.readyState === 2) {
          terminalErr = e;
          done = true;
          notify?.();
          notify = undefined;
        }
        options.onError?.(e);
      },
      onMessage: (e) => {
        const value = decodeMessage(options, e.data);
        queue.push(value);
        notify?.();
        notify = undefined;
      },
      events: options.events,
    });
    return {
      async next() {
        while (!done && queue.length === 0) {
          await new Promise((r) => {
            notify = r;
          });
        }
        if (queue.length > 0) return { value: queue.shift(), done: false };
        if (terminalErr) throw terminalErr;
        return { value: undefined, done: true };
      },
      return() {
        done = true;
        notify?.();
        notify = undefined;
        cleanup();
        return Promise.resolve({ value: undefined, done: true });
      },
      throw(err) {
        done = true;
        cleanup();
        return Promise.reject(err);
      },
    };
  },
});

export function consume(stream, send, fail) {
  const iter = stream[Symbol.asyncIterator]();
  async function read() {
    try {
      let result = await iter.next();
      while (!result.done) {
        send(result.value);
        result = await iter.next();
      }
    } catch (e) { fail(e); }
  }
  void read();
  return () => iter.return?.();
}
