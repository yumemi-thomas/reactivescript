import { createSignal, createEffect, createRenderEffect, onSettled } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";
import { derived } from "./static-platform.js";
import { share } from "./singleton-owner.js";
import { listen } from "./event-platform.js";

export const absolute = Math.abs;
export const getStyle = node => window.getComputedStyle(node);
export const root = () => isServer ? {} : document.scrollingElement ?? document.documentElement;
export const hostOf = node => node._$host ?? node.parentElement;
export const windowTarget = target => target instanceof Window;

export function listenPosition(target, read, throttle) {
  if (isServer) return () => {};
  let frame;
  const run = () => { frame = undefined; read(); };
  const handler = throttle ? () => { frame ??= requestAnimationFrame(run); } : run;
  const off = listen(target, "scroll", handler, { passive: true });
  return () => {
    off();
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
}
function track(target, throttle, measure) {
  const accessor = typeof target === "function", hydrating = sharedConfig.hydrating;
  const read = () => isServer ? undefined : accessor ? target() : target ?? window;
  const [tick, setTick] = createSignal(0, { ownedWrite: true });
  const refresh = () => { setTick(n => n + 1); };
  const position = derived(() => measure(tick() === 0 && hydrating ? undefined : read()));
  // onSettled takes a hydration id on both sides: the server takes the one a hydrating browser will (its callback never
  // runs there), or every later key on the page misses.
  if (isServer || accessor || hydrating) onSettled(isServer ? () => {} : refresh);
  const effect = accessor ? createEffect : createRenderEffect;
  effect(read, node => node && listenPosition(node, refresh, throttle));
  return position;
}
const global = share(track), frames = share(track);
export const scrollState = (target, throttle, shared, measure) =>
  (shared && !isServer && !sharedConfig.hydrating ? throttle ? frames : global : track)(target, throttle, measure);

// A registry scoped to the document shares the topmost lock and the original
// style values across duplicate package copies.
function registry() {
  const key = Symbol.for("@rx-ports/solid-primitives/scroll");
  return document[key] ??= { stack: createSignal([], { ownedWrite: true }), users: 0 };
}
function hide(state, options) {
  const el = document.documentElement, style = el.style;
  const width = window.innerWidth - el.clientWidth;
  const x = window.scrollX, y = window.scrollY;
  if (state.users++ === 0) {
    const saved = new Map();
    const set = (name, value) => {
      saved.set(name, [style.getPropertyValue(name), style.getPropertyPriority(name)]);
      style.setProperty(name, value);
    };
    set("overflow", "hidden");
    if (options.shift && width > 0) {
      const name = options.mode === "padding" ? "padding-right" : "margin-right";
      const base = getStyle(el).getPropertyValue(name) || "0px";
      set(name, `calc(${base} + ${width}px)`);
      set("--scrollbar-width", width + "px");
    }
    state.restore = () => {
      for (const [key, [value, priority]] of saved) {
        if (value) style.setProperty(key, value, priority);
        else style.removeProperty(key);
      }
      if (!style.length) el.removeAttribute("style");
      if (options.restore && width > 0) window.scrollTo(x, y);
    };
  }
  return () => {
    if (!--state.users) { state.restore(); state.restore = undefined; }
  };
}
function prevent(wrapper, zoom, direction, blocked) {
  let startX = 0, startY = 0, axis;
  const cancel = (event, yes) => { if (yes && event.cancelable) event.preventDefault(); };
  const wheel = e => cancel(e, blocked(e.target, wrapper, direction(e.deltaX, e.deltaY)));
  const begin = e => {
    const touch = e.changedTouches[0];
    startX = touch?.clientX ?? 0;
    startY = touch?.clientY ?? 0;
    axis = undefined;
  };
  const move = e => {
    if (e.touches.length === 2) return cancel(e, !zoom);
    if (e.target.type === "range") return;
    const touch = e.changedTouches[0];
    axis ??= direction(startX - (touch?.clientX ?? 0), startY - (touch?.clientY ?? 0));
    cancel(e, blocked(e.target, wrapper, axis));
  };
  const off = [["wheel", wheel], ["touchstart", begin], ["touchmove", move]]
    .map(([type, fn]) => listen(document, type, fn, { passive: false }));
  return () => off.forEach(release => release());
}
export function lock(direction, blocked) {
  const state = isServer ? undefined : registry(), id = Symbol();
  return {
    active: () => state?.stack[0]().at(-1) === id,
    push() {
      const write = state.stack[1];
      write(ids => [...ids, id]);
      return () => { write(ids => ids.filter(item => item !== id)); };
    },
    hide: options => hide(state, options),
    prevent: (element, zoom) => prevent(element, zoom, direction, blocked),
  };
}
