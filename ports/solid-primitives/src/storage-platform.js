import {
  action, createSignal, createUniqueId, DEV, getOwner, latest, NotReadyError,
  onCleanup, onFlush, onSettled, reconcile, runWithOwner, snapshot, untrack,
} from "solid-js";
import { isServer } from "@solidjs/web";

export { array, clearable, configurable, cookies, dateText, fromObject, object, own, pairs, plain, storageGroup } from "./storage-methods.js";

export const seed = initial => createSignal(initial, { ownedWrite: true });
export function managed([current, set, , dispose]) {
  if (getOwner()) onCleanup(dispose);
  return { current, set, dispose };
}
const location = () => globalThis.location?.href;
function listen(target, name, handler) {
  const receive = event => runWithOwner(null, () => handler(event));
  target.addEventListener(name, receive);
  return () => target.removeEventListener(name, receive);
}
export function channel(kind, target, warn, url, valid) {
  const socket = kind === "ws";
  return [
    subscriber => {
      if (kind === "storage") return listen(window, "storage", subscriber);
      return listen(target ?? window, "message", event => {
        if (!socket) return subscriber(event.data);
        try {
          const data = JSON.parse(event.data);
          if (valid(data)) subscriber(data);
        } catch (error) {
          if (warn ?? DEV) console.warn(error);
        }
      });
    },
    (key, newValue) => {
      if (kind === "storage") return;
      const data = { key, newValue, timeStamp: Date.now(), url: url ?? location() };
      if (socket) target.send(JSON.stringify(data));
      else (target ?? window).postMessage(data, globalThis.location?.origin);
    },
  ];
}
export function syncGroup(apis) {
  return [
    subscriber => {
      const cleanups = apis.map(([subscribe]) => subscribe(subscriber));
      return () => cleanups.forEach(remove => remove?.());
    },
    (name, value) => apis.forEach(([, send]) => send(name, value)),
  ];
}

function defaultStorage() {
  if (isServer) return;
  try { return globalThis.localStorage; } catch { return undefined; }
}
export function persisted(pair, options, policy) {
  const storage = options.storage ?? defaultStorage();
  const key = options.name || "storage-" + createUniqueId();
  const apply = options.action?.(pair);
  const setter = apply ? action(apply) : pair[1];
  if (!storage) return [pair[0], setter, null, () => {}];
  const signal = typeof pair[0] === "function";
  const get = signal ? pair[0] : () => snapshot(pair[0]);
  const encode = options.serialize ?? JSON.stringify;
  const decode = options.deserialize ?? JSON.parse;
  const params = options.storageOptions;
  const initial = storage.getItem(key, params);
  let defaults;
  if (options.merge) {
    try { defaults = policy.clone(untrack(get)); }
    catch (error) { if (!(error instanceof NotReadyError)) throw error; }
  }
  let pristine = true;
  let timer;
  let disposed = false;
  function restore(text, defer = false) {
    let value;
    try {
      const stored = decode(text);
      value = typeof options.merge === "function"
        ? options.merge(stored, policy.clone(defaults))
        : options.merge ? policy.merge(defaults, stored) : stored;
      if (!signal && (value === null || typeof value !== "object")) {
        throw new TypeError('a store cannot be restored from the ' + (value === null ? "null" : typeof value) + ' stored under "' + key + '"');
      }
    } catch (error) {
      if (DEV) console.warn(error);
      return;
    }
    const writeValue = () => { setter(signal ? () => value : reconcile(value, () => true)); };
    if (defer) onSettled(() => { if (pristine && !disposed) writeValue(); });
    else writeValue();
  }
  function initialize(text) {
    if (pristine && text && !disposed) restore(text);
  }
  if (initial instanceof Promise) initial.then(initialize);
  else if (initial && options.hydrated) timer = setTimeout(() => initialize(initial), 45);
  // Validate immediately. Apply a render-time restore in Solid's permitted
  // write phase without detaching a caller-provided setter from its owner.
  else if (initial && getOwner() && !isServer) restore(initial, true);
  else initialize(initial);

  const unsubscribe = options.sync?.[0](data => {
    if (disposed || !policy.accept(data, key, isServer ? undefined : location())) return;
    if (data.newValue === encode(untrack(get))) return;
    pristine = false;
    restore(data.newValue);
  });
  function save(value) {
    const text = policy.remove(value) ? null : encode(value);
    if (text === null) storage.removeItem(key, params);
    else storage.setItem(key, text, params);
    options.sync?.[1](key, text);
  }
  const persist = () => save(untrack(() => latest(get)));
  let queued = false;
  function write(next) {
    return untrack(() => {
      const result = setter(next);
      pristine = false;
      if (result instanceof Promise) {
        persist();
        return result.then(
          async value => { await Promise.resolve(); persist(); return value; },
          error => { persist(); throw error; },
        );
      }
      if (signal) save(result);
      else if (!queued) {
        queued = true;
        onFlush(() => { queued = false; persist(); });
      }
      return result;
    });
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    unsubscribe?.();
  }
  return [pair[0], write, initial, dispose];
}
