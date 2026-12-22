import { createEffect, createSignal, getOwner, onCleanup, onSettled } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";
import { listen } from "./event-platform.js";
import { fields } from "./fields.js";
import { derived } from "./static-platform.js";
import { share } from "./singleton-owner.js";

export const scroll = () => ({ x: window.scrollX, y: window.scrollY });
const noop = () => {};
const passive = { passive: true };
function own(clear) {
  if (getOwner()) onCleanup(clear);
  return clear;
}
function moves(target, emit, rules) {
  if (isServer) return noop;
  target ??= window;
  const mouse = e => emit(rules.mouse(e));
  const touch = e => {
    const value = rules.touch(e);
    if (value) emit(value);
  };
  const off = [listen(target, "mousemove", mouse, passive), listen(target, "dragover", mouse, passive)];
  if (rules.useTouch) {
    off.push(listen(target, "touchstart", touch, passive));
    if (rules.follow) off.push(listen(target, "touchmove", touch, passive));
  }
  return () => off.forEach(fn => fn());
}
function enter(target, emit, rules) {
  if (isServer) return noop;
  target ??= window;
  let state = rules.initial;
  const update = event => {
    state = rules.next(state, event);
    emit(state.mouse || state.touch);
  };
  const events = ["mouseover", "mouseout", "mousemove"];
  if (rules.useTouch) events.push("touchstart", "touchend");
  const off = events.map(name => listen(target, name, update, { ...passive, once: name === "mousemove" }));
  return () => off.forEach(fn => fn());
}
export const movement = (...args) => own(moves(...args));
export const inside = (...args) => own(enter(...args));
function position(target, initial, rules) {
  if (isServer) {
    // The effect a browser makes for an accessor target takes a hydration id; the server takes it too.
    if (typeof target === "function") createEffect(target, noop);
    return initial;
  }
  const state = fields(initial);
  function attach(node) {
    const off = moves(node, pos => {
      for (const [key, value] of Object.entries(pos)) state.update(key, value);
    }, rules);
    const leave = enter(node, next => state.update("isInside", next), rules);
    return () => { off(); leave(); };
  }
  if (typeof target === "function") createEffect(target, attach);
  else own(attach(target));
  return state.value;
}
const sharedPoint = share(position);
export const point = (shared, ...args) =>
  shared && !isServer && !sharedConfig.hydrating ? sharedPoint(...args) : position(...args);

export function relative(element, read, fallback, compute) {
  // The server makes the same owners a hydrating browser makes (onSettled and the memos each take a hydration id), or
  // every later key on the page misses; its answer is the fallback. The callback's body is a block: a returned value
  // is a cleanup to Solid.
  const accessor = typeof element === "function";
  const [waiting, set] = createSignal(isServer || !!sharedConfig.hydrating, { equals: false });
  if (isServer || accessor || sharedConfig.hydrating) onSettled(() => { if (!isServer) set(false); });
  return derived(() => {
    if (waiting()) return fallback;
    const node = accessor ? element() : element;
    if (!node) return fallback;
    const { x, y } = read();
    return compute(x, y, node);
  });
}
