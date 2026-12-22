import { createEffect, createSignal, DEV, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";
import { listen } from "./event-platform.js";

const noop = () => {};
const options = { ownedWrite: true };
function bind(config, rules, initialize) {
  if (isServer) return;
  function attach(node) {
    if (!node) return;
    const removals = new Set();
    const on = (type, fn) => {
      const stop = listen(node, type, event => {
        if (rules.allowed(config.pointerTypes, event)) fn(event);
      }, { passive: config.passive !== false });
      removals.add(stop);
      return () => { stop(); removals.delete(stop); };
    };
    initialize(on);
    return () => removals.forEach(stop => stop());
  }
  if (typeof config.target === "function") createEffect(config.target, attach);
  else onCleanup(attach(config.target ?? document.body) ?? noop);
}
export function handlers(config, rules) {
  bind(config, rules, on => {
    for (const [key, handler] of Object.entries(config)) {
      if (key.startsWith("on") && typeof handler === "function") on(rules.nameOf(key), handler);
    }
  });
}

// Each enter/down registration has its own pointer ID and release events.
// All the pending sessions are children of the target's subscription.
export function perPointer(config, rules) {
  bind(config, rules, on => {
    const enter = config.onEnter ?? config.onenter, down = config.onDown ?? config.ondown;
    function start(event, callback, inside) {
      const ends = inside ? ["pointerleave"] : ["pointerup", "pointercancel"];
      const remove = [];
      let configuring = true, end;
      const add = (type, fn) => remove.push(on(type, e => {
        if (e.pointerId === event.pointerId) fn(e);
      }));
      const register = type => fn => {
        if (!configuring) {
          if (DEV) console.warn("All listeners need to be added synchronously in the initial event.");
          return;
        }
        if (ends.includes(type)) end = fn;
        else add(type, fn);
      };
      for (const type of ends) add(type, e => {
        try { end?.(e); } finally { remove.forEach(stop => stop()); }
      });
      if (inside) callback(event, new Proxy({}, { get: (_, key) => register(rules.nameOf(key)) }));
      else callback(event, register("pointermove"), register("pointerup"));
      configuring = false;
    }
    if (enter) on("pointerenter", e => start(e, enter, true));
    if (down) on("pointerdown", e => start(e, down, false));
  });
}

function position(config, rules, emit) {
  let current;
  function handle(event) {
    if (!rules.accept(current, event)) return;
    const state = rules.active(event);
    current = state.isActive ? event.pointerId : undefined;
    emit(state);
  }
  handlers({ ...config, onEnter: handle, onMove: handle, onLeave: handle }, rules);
}
export function pointerPositionSignal(config, rules) {
  if (isServer) return rules.initial;
  const [read, set] = createSignal(config.value ?? rules.initial(), options);
  position(config, rules, set);
  return read;
}
export function pointerList(config, rules) {
  if (isServer) return () => [];
  const [list, write] = createSignal([], options);
  perPointer({ ...config, onEnter(event, session) {
    const [read, set] = createSignal(rules.item(event, false), options);
    write(items => [...items, read]);
    const update = e => set(previous => rules.item(e, previous.isDown));
    session.onMove(update);
    session.onDown(update);
    session.onUp(update);
    session.onLeave(() => write(items => items.filter(item => item !== read)));
  } }, rules);
  return list;
}
export function directive(input, read, hover, rules) {
  if (isServer) return read ? undefined : noop;
  const [target, ref] = read ? [() => input, undefined] : createSignal(undefined, options);
  const props = read ? read() : input;
  const callback = typeof props === "function" ? props : props.handler;
  const config = { target, pointerTypes: props.pointerTypes };
  if (hover) {
    const present = new Set();
    handlers({
      ...config,
      onEnter(e) { present.add(e.pointerId); callback(true, target()); },
      onLeave(e) { present.delete(e.pointerId); if (!present.size) callback(false, target()); },
    }, rules);
  } else position(config, rules, value => callback(value, target()));
  return ref;
}
