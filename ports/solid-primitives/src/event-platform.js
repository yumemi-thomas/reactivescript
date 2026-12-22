import { createEffect, createOwner, createRenderEffect, createSignal, getOwner, onCleanup, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

const noop = () => {};
const access = value => typeof value === "function" ? value() : value;
export function list(input) {
  const value = access(input);
  return Array.isArray(value) ? value : [value];
}
export const entries = input => Object.entries(input).filter(([, callback]) => typeof callback === "function");
export const host = kind => isServer ? undefined : kind === "window" ? window : document;

// Native listener identity matters. Multiple subscriptions to the same function
// with equal capture flags are a single EventTarget registration.
const listeners = new WeakMap();
export function listen(target, type, callback, options) {
  if (!target?.addEventListener) return noop;
  let listener = listeners.get(callback);
  if (!listener) {
    listener = event => runWithOwner(null, () => callback(event));
    listeners.set(callback, listener);
  }
  target.addEventListener(type, listener, options);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    target.removeEventListener?.(type, listener, options);
  };
}
function own(dispose) {
  if (getOwner()) onCleanup(dispose);
  return dispose;
}
export const immediate = (...args) => own(listen(...args));
export function grouped(target, props) {
  if (target) for (const [name, fn] of props) immediate(target, name, fn);
}

export function subscribe(target, compute, handlers, options) {
  if (isServer) {
    for (const _ of handlers) createOwner();
    return;
  }
  // A constant target listens before the first flush. Ref accessors are
  // evaluated after mount, when the DOM node exists.
  const effect = typeof target === "function" ? createEffect : createRenderEffect;
  for (const [name, handler] of handlers) {
    effect(() => compute(name), pairs => {
      const remove = pairs.map(([el, type]) => listen(el, type, handler, options));
      return () => remove.forEach(clear => clear());
    });
  }
}

export function directive(input, props) {
  if (props !== undefined) {
    createEffect(props, args => listen(input, ...args));
    return;
  }
  if (isServer) return noop;
  const [read, set] = createSignal(undefined, { ownedWrite: true });
  createEffect(() => [read(), access(input)], ([node, args]) => node && listen(node, ...args), { transparent: true });
  return node => { set(node); };
}

export function stack(target, resolve) {
  if (isServer) return [() => noop, noop];
  const removals = new Set();
  const clear = own(() => {
    for (const remove of removals) remove();
    removals.clear();
  });
  return [(name, callback, options) => {
    const remove = listen(target, name, callback, resolve(options));
    removals.add(remove);
    return own(() => { removals.delete(remove); remove(); });
  }, clear];
}
