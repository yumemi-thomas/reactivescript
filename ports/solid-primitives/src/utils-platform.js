import { createSignal, DEV, getOwner, onCleanup, onSettled, untrack } from "solid-js";
import { sharedConfig } from "solid-js/internal";

export const server = typeof window === "undefined";
export const development = !server && !!DEV;
export const instance = (value, ctor) => value instanceof ctor || !!value && value.constructor === ctor;
export const array = Array.isArray;
export const identical = Object.is;
export const objectKeys = Object.keys;
export const pairs = Object.entries;
export const decode = JSON.parse;
export const numeric = Number;
export const accessor = value => typeof value === "function" ? value : () => value;
export const invoke = (fn, args) => typeof fn === "function" ? fn(...args) : fn;
export const chainOf = (callbacks, reverse) => (...args) => {
  for (const fn of reverse ? [...callbacks].reverse() : callbacks) if (fn) fn(...args);
};
export const guard = (transform, fallback) => value => {
  try { return transform(value); } catch { return fallback; }
};
export const shared = (key, factory) => globalThis[Symbol.for(key)] ??= factory();
export const hostOf = node => node._$host ?? node.parentElement;

export function generator() {
  const tag = Math.random().toString(36).slice(2, 8);
  let id = 0;
  return () => [Date.now(), ++id, tag].map(value => value.toString(36)).join("-");
}
export function cleanup(fn) {
  if (getOwner()) onCleanup(fn);
  return fn;
}
export function stack() {
  let items = [];
  const clear = () => { items = []; };
  return {
    clear,
    push: (...callbacks) => { items.push(...callbacks); },
    execute(...args) {
      items.forEach(cb => cb(...args));
      clear();
    },
  };
}
export function coalesce(fn) {
  let latest;
  cleanup(() => { latest = undefined; });
  return (...args) => {
    if (!latest) queueMicrotask(() => {
      const saved = latest;
      latest = undefined;
      if (saved) fn(...saved);
    });
    latest = args;
  };
}
export function frame(fn, count) {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(count > 1 ? () => frame(fn, count - 1) : fn);
}
export function deferred(read, fn, initial) {
  let last, first = true;
  return previous => {
    const input = read();
    const result = first ? initial : untrack(() => fn(input, last, previous));
    last = input;
    first = false;
    return result;
  };
}

// These two factories reserve the same hydration slots on each target.
export function writable(value, options) {
  const pair = createSignal(value, options);
  if (!server) return pair;
  return [() => value, next => value = typeof next === "function" ? next(value) : next];
}
export const hydrating = () => !!sharedConfig.hydrating;
// onSettled takes a hydration id on both sides, so a caller passes `update` on the server too whenever a hydrating
// browser will (its callback never writes there), or every later key on the page misses.
export function signal(initial, update, options) {
  const pair = createSignal(initial, options);
  if (update) onSettled(() => { if (!server) pair[1](update); });
  return pair;
}
