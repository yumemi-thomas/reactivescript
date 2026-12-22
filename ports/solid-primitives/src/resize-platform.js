import { getOwner, onCleanup, onSettled, runWithOwner } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";
import { share } from "./singleton-owner.js";
import { fields } from "./fields.js";

const noop = () => {};
export const browser = () => isServer ? undefined : window;
export const round = Math.round;
export function refs(targets) {
  if (isServer) return [];
  const input = typeof targets === "function" ? targets() : targets;
  return [...new Set((Array.isArray(input) ? input : [input]).filter(Boolean))];
}

export function observer(callback, options) {
  if (isServer) return { observe: noop, unobserve: noop };
  const ro = new ResizeObserver((entries, instance) =>
    runWithOwner(null, () => callback(entries, instance)));
  onCleanup(() => ro.disconnect());
  return {
    observe: element => ro.observe(element, options),
    unobserve: element => ro.unobserve(element),
  };
}

export function observeMany(callback, options, measure, diff) {
  const sizes = new WeakMap();
  const api = observer(entries => {
    for (const entry of entries) {
      const next = measure(entry.contentRect, sizes.get(entry.target));
      if (next) {
        callback(entry.contentRect, entry.target, entry);
        sizes.set(entry.target, next);
      }
    }
  }, options);
  let active = [];
  return targets => {
    const { add, remove } = diff(targets, active);
    remove.forEach(api.unobserve);
    add.forEach(api.observe);
    active = targets;
  };
}


export function listen(visual, frame, read, callback) {
  if (isServer) return noop;
  const target = (visual && window.visualViewport) || window;
  const types = target === window ? ["resize"] : ["resize", "scroll"];
  let id;
  let active = true;
  const notify = () => {
    id = undefined;
    if (active) runWithOwner(null, () => callback(read()));
  };
  const event = () => {
    if (!frame) notify();
    else id ??= requestAnimationFrame(notify);
  };
  for (const type of types) target.addEventListener(type, event);
  const clear = () => {
    if (!active) return;
    active = false;
    if (id !== undefined) cancelAnimationFrame(id);
    for (const type of types) target.removeEventListener(type, event);
  };
  if (getOwner()) onCleanup(clear);
  return clear;
}

function view(visual, frame, initial, read) {
  const hydrating = isServer || sharedConfig.hydrating;
  const state = fields(hydrating ? initial : read());
  if (hydrating) onSettled(() => { state.set(read()); });
  listen(visual, frame, read, state.set);
  return state.value;
}
const sharedWindow = share(view);
const sharedVisual = share(view);
export function viewport(visual, frame, shared, initial, read) {
  if (!shared || isServer || sharedConfig.hydrating) return view(visual, frame, initial, read);
  return (visual ? sharedVisual : sharedWindow)(visual, frame, initial, read);
}

export const current = input => !isServer && typeof input === "function" ? input() : undefined;
export function element(input, read) {
  const accessor = typeof input === "function";
  const state = fields(read(isServer || sharedConfig.hydrating || accessor ? undefined : input));
  const api = observer(([entry]) => state.set(read(entry.target)));
  if (!isServer && !accessor && input) {
    api.observe(input);
    onCleanup(() => api.unobserve(input));
  }
  return {
    size: state.value,
    watch(target) {
      if (!accessor || isServer) return;
      state.set(read(target));
      if (!target) return;
      api.observe(target);
      return () => api.unobserve(target);
    },
  };
}
