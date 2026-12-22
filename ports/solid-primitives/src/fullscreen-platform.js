import { createSignal, createEffect, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";
import { listen } from "./event-platform.js";

export function bind(element, choose) {
  return [options => element.requestFullscreen(choose(options)), () => document.exitFullscreen()];
}
const noop = () => {};
const resolved = () => Promise.resolve();

export function observe(target, options, exitOnCleanup, active, choose) {
  if (isServer) return { enter: resolved, exit: resolved, isActive: () => false };
  const { exitOnCleanup: _, ...defaults } = options ?? {};
  const read = typeof target === "function" ? target : () => target;
  const connect = element => element && bind(element, override => choose(defaults, override));
  const initial = read();
  let controls = connect(initial);
  const [isActive, set] = createSignal(active(initial), { ownedWrite: true });
  onCleanup(listen(document, "fullscreenchange", () => set(active(read()))));
  if (typeof target === "function") createEffect(read, element => {
    controls = connect(element);
    set(active(element));
  }, { transparent: true });
  onCleanup(() => {
    if (exitOnCleanup && isActive()) document.exitFullscreen();
  });
  return {
    enter: override => controls?.[0](override) ?? resolved(),
    exit: () => controls?.[1]() ?? resolved(),
    isActive,
  };
}

export function directive(options, active) {
  if (isServer) return noop;
  let release = noop;
  onCleanup(() => release());
  return element => {
    release();
    const [enter, exit] = bind(element, () => options);
    release = listen(element, "click", () => active(element) ? exit() : enter());
  };
}
