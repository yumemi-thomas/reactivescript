// Native DOM boundaries for the .rx key state machines. Programmatic event
// dispatch can happen inside a Solid root. Only the host listener is external.
import { createMemo, createSignal, getOwner, onCleanup, runWithOwner, untrack } from "solid-js";
import { share } from "./singleton-owner.js";
import { isServer } from "@solidjs/web";

const access = x => typeof x === "function" ? x() : x;
export const rawKey = e => typeof e.key === "string" ? e.key : "";
export const flag = value => isServer ? undefined : access(value);
export const ownDocument = getter => isServer ? undefined : getter?.() ?? document;
export const prevent = e => e.preventDefault();
export function target(e) {
  const el = e.composedPath?.()[0] ?? e.target;
  if (el?.nodeType !== 1) return { tag: "", inputType: "", editable: false };
  const type = typeof el.type === "string" ? el.type : el.getAttribute?.("type");
  return {
    tag: typeof el.tagName === "string" ? el.tagName.toUpperCase() : "",
    inputType: typeof type === "string" ? type.toLowerCase() : "",
    editable: !!el.isContentEditable,
  };
}

function listen(target, name, handler, capture = false) {
  const listener = event => runWithOwner(null, () => handler(event));
  target.addEventListener(name, listener, capture);
  return () => target.removeEventListener(name, listener, capture);
}
export const bindDown = (doc, handler) => listen(doc, "keydown", handler);
export function intercept(enabled, handler) {
  if (!isServer && enabled) onCleanup(bindDown(window, handler));
}

// Capture keyup even when propagation is stopped or focus left the scope.
function observe(scope, notify) {
  let last;
  const release = event => {
    if (scope && event === last) return;
    last = event;
    notify(event);
  };
  const clear = () => notify(null);
  const off = [
    bindDown(scope ?? window, notify),
    listen(window, "keyup", release, true),
    listen(window, "blur", clear),
    listen(window, "contextmenu", e => { if (!e.defaultPrevented) clear(); }),
  ];
  if (scope && scope !== window) off.push(listen(scope, "keyup", release, true));
  if (scope) off.push(listen(scope, "focusout", e => {
    if (scope.nodeType && e.relatedTarget?.nodeType && !scope.contains(e.relatedTarget)) clear();
  }));
  return () => off.forEach(remove => remove());
}

export const eventStream = share(() => {
  const [read, write] = createSignal(null);
  const timers = new Set();
  onCleanup(bindDown(window, event => {
    write(event);
    const id = setTimeout(() => { timers.delete(id); write(null); }, 0);
    timers.add(id);
  }));
  onCleanup(() => timers.forEach(clearTimeout));
  return read;
}, null);

export const keyStream = share((state, advance) => {
  const [read, write] = createSignal(state.held);
  onCleanup(observe(undefined, event => {
    state = advance(state, event, false);
    write(state.held);
  }));
  return read;
}, []);

export const singleStream = share((initial, advance, select) => {
  const read = keyStream(initial, advance);
  let previous = untrack(read);
  return createMemo(() => {
    const current = read();
    const result = select(previous, current);
    previous = current;
    return result;
  });
}, null);

export const sequenceStream = share((initial, advance, append) => {
  const read = keyStream(initial, advance);
  return createMemo(previous => append(previous ?? [], read()));
}, []);

export const stringKeys = keys => typeof keys === "string";

// Shortcut decisions must take effect before dispatchEvent returns. Keep the
// reducer's result synchronously, independently of Solid's next flush.
export function ordered(listen, state, step, callback) {
  if (isServer || !listen) return;
  onCleanup(observe(undefined, event => {
    const result = step(state, event);
    state = result.state;
    if (result.prevent) event.preventDefault();
    if (result.fire) callback(event);
  }));
}

function attach(scope, initial, normalize, advance, choose) {
  let state = initial;
  let detach;
  const entries = [];
  function update(e) {
    const next = advance(state, e, true);
    if (next === state) return;
    state = next;
    if (!next.held.length) for (const entry of entries) entry.fired = false;
    if (e?.type !== "keydown") return;
    const winner = choose(state, e, entries);
    if (!winner) return;
    winner.fired = true;
    if (winner.def.preventDefault !== false) e.preventDefault();
    winner.def.handler(e);
  }
  function clear() {
    entries.length = 0;
    detach?.();
    detach = undefined;
    state = initial;
  }
  function register(def) {
    if (isServer) return () => {};
    const keys = normalize(def.keys);
    if (!keys.length) return () => {};
    const entry = { keys, def, fired: false };
    entries.unshift(entry);
    detach ??= observe(scope, update);
    return () => {
      const index = entries.indexOf(entry);
      if (index < 0) return;
      entries.splice(index, 1);
      if (!entries.length) clear();
    };
  }
  return { register, clear };
}

export function registry(...config) {
  const api = attach(...config);
  if (!isServer && getOwner()) onCleanup(api.clear);
  return api;
}

export function bindings(shortcuts, scope) {
  if (isServer) return { defs: [], scope: undefined };
  const table = access(shortcuts);
  const defs = Array.isArray(table) ? table : Object.entries(table ?? {}).map(([keys, value]) =>
    typeof value === "function" ? { keys, handler: value } : { ...value, keys });
  return { defs, scope: access(scope) };
}

export function bindMany(defs, ...config) {
  const api = attach(...config);
  for (const def of defs) api.register(def);
  return api.clear;
}
